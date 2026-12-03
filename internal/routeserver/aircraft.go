package routeserver

import (
	"context"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"sync"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/aircraft"
)

// AircraftPath is where the EFB app's POST, with FileHeader, makes a
// SkyDemon aircraft profile of the aircraft loaded in the sim, which the
// body tells as aircraft.Sim's JSON. The answer is aircraft.Result's JSON,
// or why not as text.
const AircraftPath = "/aircraft"

// AircraftWait bounds the making of a profile, SimBrief's answer and the
// file written: the EFB app waits longer, as contract_internal_test.go
// checks.
const AircraftWait = 30 * time.Second

// readBodyFor bounds the reading of a request's body: the EFB app sends
// it at once.
const readBodyFor = 5 * time.Second

// AircraftMaker makes and saves the profile of the sim's aircraft s,
// checked by aircraft.Parse, within ctx, and says what it did: an error
// is why not, e.g. a folder that can't be written.
type AircraftMaker func(ctx context.Context, s *aircraft.Sim) (*aircraft.Result, error)

// Why a profile wasn't made.
var (
	// ErrJustCreated: the same aircraft's profile was made less than
	// openEvery ago; ErrBeingCreated: another request makes one now.
	ErrJustCreated  = errors.New("just created")
	ErrBeingCreated = errors.New("being created")
	// ErrTooSoon: one was asked for less than makeEvery ago;
	// ErrTooMany: makesPerHour were asked for in the last hour.
	ErrTooSoon = errors.New("asked a moment ago: try again in a few seconds")
	ErrTooMany = errors.New("too many aircraft asked for in the last hour: try again later")
)

const (
	// makeEvery is how often a profile is asked for at most, of any
	// aircraft, and makesPerHour how many in an hour: any MSFS package
	// can send the request, which writes a file into Documents and may
	// ask SimBrief; a pilot taps far less.
	makeEvery    = 2 * time.Second
	makesPerHour = 30
	// logInvalidEvery is how often a request refused as invalid is
	// logged at most, so that many don't fill the log.
	logInvalidEvery = time.Minute
)

// SetAircraft lets the EFB app's POST to AircraftPath make profiles by
// maker. Call it before serving.
func (s *Server) SetAircraft(maker AircraftMaker) {
	s.aircraft = maker
}

// postsAircraft reports whether r posts to AircraftPath: the only
// request with a body.
func postsAircraft(r *http.Request) bool {
	return r.URL.Path == AircraftPath && r.Method == http.MethodPost
}

// makeAircraft makes a profile for a POST with FileHeader, of the sim's
// aircraft its body tells, and answers what it did as JSON, or why not
// as text: a body that isn't the EFB app's, or that aircraft.Parse
// refuses, 422, logged at most once a minute; the same aircraft again
// within openEvery, while one is made, or more than makeLimiter lets
// through, 429; while the app stops, 503; the maker's error, 500.
func (s *Server) makeAircraft(w http.ResponseWriter, r *http.Request) {
	if r.Header.Get(FileHeader) != "1" {
		http.Error(w, "forbidden", http.StatusForbidden)

		return
	}

	// ServeHTTP set a deadline for it: the server has no read timeout.
	body, err := io.ReadAll(http.MaxBytesReader(w, r.Body, aircraft.MaxRequest))
	if err != nil {
		w.Header().Set("Connection", "close")
		http.Error(w, "the request can't be read", http.StatusBadRequest)

		return
	}

	sim, err := aircraft.Parse(body)
	if err != nil {
		s.refuseInvalid(w, err)

		return
	}

	// No write timeout: SimBrief may take a while, within AircraftWait. A
	// ResponseRecorder has none to lift.
	_ = http.NewResponseController(w).SetWriteDeadline(time.Time{})

	if s.stopping.Load() {
		http.Error(w, ErrStopping.Error(), http.StatusServiceUnavailable)

		return
	}

	key := sha256.Sum256(body)

	err = s.makes.start(key)
	if err != nil {
		http.Error(w, err.Error(), http.StatusTooManyRequests)

		return
	}

	result, err := s.makeProfile(r.Context(), sim, key)
	if err != nil {
		http.Error(w, err.Error(), http.StatusInternalServerError)

		return
	}

	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("X-Content-Type-Options", "nosniff")

	err = json.NewEncoder(w).Encode(result)
	if err != nil {
		s.log.Printf("route: aircraft: send: %v", err)
	}
}

// makeProfile makes the aircraft sim, of the request key, within AircraftWait,
// and ends makeLimiter's start also when the maker panics, which net/http
// recovers from: else no other could be made until the app restarts.
func (s *Server) makeProfile(
	ctx context.Context,
	sim *aircraft.Sim,
	key [sha256.Size]byte,
) (*aircraft.Result, error) {
	made := false

	defer func() { s.makes.done(made, key) }()

	ctx, cancel := context.WithTimeout(ctx, AircraftWait)
	defer cancel()

	result, err := s.aircraft(ctx, sim)
	made = err == nil

	return result, err
}

// refuseInvalid answers a request aircraft.Parse refused with err, 422,
// logged at most once per logInvalidEvery.
func (s *Server) refuseInvalid(w http.ResponseWriter, err error) {
	if s.makes.logInvalid() {
		s.log.Printf("route: aircraft: %v; the next ones for a minute aren't logged", err)
	}

	http.Error(w, err.Error(), http.StatusUnprocessableEntity)
}

// makeLimiter lets one profile be made at a time, one asked for per
// makeEvery and makesPerHour per hour at most, and the same aircraft's
// once per openEvery, as the forms open: a second tap does nothing.
type makeLimiter struct {
	mu sync.Mutex
	// making: one is being made, which the maker should end within
	// AircraftWait, as its context does; made when each request key was
	// made within openEvery, a few at most, as makeEvery spaces them;
	// asked when the last makesPerHour were asked for; loggedAt when an
	// invalid one was logged last.
	making   bool
	made     map[[sha256.Size]byte]time.Time
	asked    []time.Time
	loggedAt time.Time
}

// start notes that a profile of the request key is being made:
// ErrBeingCreated while another is, ErrJustCreated within openEvery of
// one of the same key, ErrTooSoon within makeEvery of any asked for,
// ErrTooMany after makesPerHour in the last hour.
func (l *makeLimiter) start(key [sha256.Size]byte) error {
	l.mu.Lock()
	defer l.mu.Unlock()

	now := time.Now()

	for len(l.asked) > 0 && now.Sub(l.asked[0]) >= time.Hour {
		l.asked = l.asked[1:]
	}

	for k, at := range l.made {
		if now.Sub(at) >= openEvery {
			delete(l.made, k)
		}
	}

	_, justMade := l.made[key]

	switch {
	case l.making:
		return ErrBeingCreated
	case justMade:
		return ErrJustCreated
	case len(l.asked) > 0 && now.Sub(l.asked[len(l.asked)-1]) < makeEvery:
		return ErrTooSoon
	case len(l.asked) >= makesPerHour:
		return ErrTooMany
	}

	l.making = true
	l.asked = append(l.asked, now)

	return nil
}

// done ends start's, and starts openEvery for key if made.
func (l *makeLimiter) done(made bool, key [sha256.Size]byte) {
	l.mu.Lock()
	defer l.mu.Unlock()

	l.making = false

	if made {
		if l.made == nil {
			l.made = map[[sha256.Size]byte]time.Time{}
		}

		l.made[key] = time.Now()
	}
}

// logInvalid reports whether to log a request refused as invalid: not
// within logInvalidEvery of one logged.
func (l *makeLimiter) logInvalid() bool {
	l.mu.Lock()
	defer l.mu.Unlock()

	now := time.Now()
	if !l.loggedAt.IsZero() && now.Sub(l.loggedAt) < logInvalidEvery {
		return false
	}

	l.loggedAt = now

	return true
}

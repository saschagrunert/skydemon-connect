package efbwindow

import (
	"bytes"
	"encoding/json"
	"errors"
	"io"
	"mime"
	"net/http"
	"regexp"
	"slices"
	"time"
)

// tapPath is where the page POSTs a tap on it, see Tap: answered 204 once
// the EFB app fetched it, with the answer to its next hand-over, see
// Handler. One not fetched within tapFor is dropped, and answered so: the
// page says it, and nothing acts that the pilot no longer expects.
const tapPath = "/tap"

const (
	tapFor = 5 * time.Second
	// maxTaps is how many taps wait at most, all windows' together, as
	// many as come within a second: a browser asks one server no more than
	// six things at once, and the page goes on asking what it shows.
	maxTaps = 4
	// maxTap is how large what the page POSTs may be, in bytes: a tap, with
	// its IDs and a route's, or a click on its pin, see pinPath.
	maxTap = 4 << 10
	// tapSeen is how long a tap's ID is known after it came: a browser may
	// send a request again whose connection broke.
	tapSeen = time.Minute
)

// tapID is what the page may name a tap.
var tapID = regexp.MustCompile(`^[0-9a-f-]{8,64}$`)

// tapNames are the taps there are, as the EFB app names them, see
// WINDOW_TAPS in its window.js, which acts on them and checks each: none
// sets a value of the page's own.
func tapNames() []string {
	return []string{
		"answerSimBrief",
		"createAircraft",
		"fileOnVatsim",
		"importSimBrief",
		"loadNewest",
		"openInCharts",
		"openInSkyDemon",
		"pickField",
		"pickFileRoute",
		"planInSimBrief",
		"sendNewest",
		"setUpNow",
		"toggleBug",
		"toggleLoads",
		"toggleNext",
		"toggleRefuel",
		"toggleSetup",
		"tune",
		"useFileRoute",
	}
}

// Tap is a tap on the page in the browser, for the EFB app: ID names it,
// anew for each, Do what it does, of tapNames, Of what it was on where
// there are several, e.g. a frequency, and Seen what the button was drawn
// for, e.g. the route by its ID, as the EFB app handed it over, which does
// nothing where that is another by now.
type Tap struct {
	ID   string `json:"id"`
	Do   string `json:"do"`
	Of   string `json:"of"`
	Seen string `json:"seen"`
}

// Taps is the answer to a hand-over with taps waiting.
type Taps struct {
	Taps []Tap `json:"taps"`
}

// waitingTap is a tap that came at at: fetched is closed once the EFB app
// got it, and over is set once it did, or it was dropped.
type waitingTap struct {
	Tap

	at      time.Time
	fetched chan struct{}
	over    bool
}

// Why a tap isn't taken, each with its status, see tapStatus.
var (
	errNoTap       = errors.New("not a tap on the page")
	errTooManyTaps = errors.New("too many taps wait")
	errNotShown    = errors.New("the EFB app doesn't hand its page over")
	errNotFetched  = errors.New("the EFB app didn't fetch it")
)

// tapStatus is the status of the answer to a tap not taken for err.
func tapStatus(err error) int {
	switch {
	case errors.Is(err, errTooManyTaps):
		return http.StatusTooManyRequests
	case errors.Is(err, errNotShown):
		return http.StatusConflict
	case errors.Is(err, errNotFetched):
		return http.StatusGatewayTimeout
	}

	return http.StatusBadRequest
}

// serveTap answers a tap on the page, let through by refusal, see tapPath.
func (w *Window) serveTap(out http.ResponseWriter, r *http.Request) {
	tap, err := readTap(out, r)
	if err == nil {
		err = w.pass(tap)
	}

	if err != nil {
		http.Error(out, err.Error(), tapStatus(err))

		return
	}

	out.WriteHeader(http.StatusNoContent)
}

// readTap is the tap of r's body: one of tapNames, and nothing else.
func readTap(out http.ResponseWriter, r *http.Request) (Tap, error) {
	var tap Tap

	if !readJSON(out, r, &tap) || !tapID.MatchString(tap.ID) ||
		!slices.Contains(tapNames(), tap.Do) {
		return Tap{}, errNoTap
	}

	return tap, nil
}

// readJSON reads r's body into the struct that value points to, and reports
// whether it is that alone, with nothing unknown in it.
func readJSON(out http.ResponseWriter, r *http.Request, value any) bool {
	// The server gives the whole request a few seconds.
	body, err := io.ReadAll(http.MaxBytesReader(out, r.Body, maxTap))
	if err != nil {
		return false
	}

	dec := json.NewDecoder(bytes.NewReader(body))
	dec.DisallowUnknownFields()

	return dec.Decode(value) == nil && dec.InputOffset() == int64(len(body))
}

// pass has the EFB app get tap, and returns once it did, or why not. One
// sent again waits with the first.
func (w *Window) pass(tap Tap) error {
	t, err := w.queue(tap, time.Now())
	if err != nil {
		return err
	}

	timer := time.NewTimer(time.Until(t.at.Add(tapFor)))
	defer timer.Stop()

	select {
	case <-t.fetched:
		return nil
	case <-timer.C:
	}

	return w.drop(t)
}

// queue has tap wait from now on for the EFB app, whose page must be the
// one shown, or returns the same tap as it came before.
func (w *Window) queue(tap Tap, now time.Time) (*waitingTap, error) {
	w.mu.Lock()
	defer w.mu.Unlock()

	w.taps = slices.DeleteFunc(w.taps, func(t *waitingTap) bool {
		return now.Sub(t.at) >= tapSeen
	})

	many := 0

	for _, t := range w.taps {
		if t.ID == tap.ID {
			return t, nil
		}

		if !t.over || now.Sub(t.at) < time.Second {
			many++
		}
	}

	switch {
	case !w.openLocked(now) || w.newsLocked(now) != newsPage:
		return nil, errNotShown
	case many >= maxTaps:
		return nil, errTooManyTaps
	}

	t := &waitingTap{Tap: tap, at: now, fetched: make(chan struct{})}
	w.taps = append(w.taps, t)

	return t, nil
}

// drop drops t, unless the EFB app fetched it this moment.
func (w *Window) drop(t *waitingTap) error {
	w.mu.Lock()
	defer w.mu.Unlock()

	select {
	case <-t.fetched:
		return nil
	default:
	}

	if !t.over {
		w.cfg.Log.Printf("window: the EFB app didn't fetch a tap in the browser: %s", t.Do)
	}

	t.over = true

	return errNotFetched
}

// fetchLocked is the taps that wait at now, in their order, each fetched
// by it: once, by the EFB app whose page is shown.
func (w *Window) fetchLocked(now time.Time) []Tap {
	var taps []Tap

	for _, t := range w.taps {
		if t.over || now.Sub(t.at) >= tapFor {
			continue
		}

		t.over = true
		close(t.fetched)

		taps = append(taps, t.Tap)
		w.cfg.Log.Printf("window: tapped in the browser: %s", t.Do)
	}

	return taps
}

// refusedPost is refusal's for a tap or a click on the pin: only the page
// itself sends one, as JSON, which another page's form can't.
func refusedPost(r *http.Request) (int, string) {
	kind, _, err := mime.ParseMediaType(r.Header.Get("Content-Type"))

	switch {
	case r.Method != http.MethodPost:
		return http.StatusMethodNotAllowed, "method not allowed"
	case r.Header.Get("Origin") != "http://"+Host:
		return http.StatusForbidden, "forbidden"
	case err != nil || kind != "application/json":
		return http.StatusUnsupportedMediaType, "JSON expected"
	case r.ContentLength > maxTap:
		return http.StatusRequestEntityTooLarge, "too large"
	}

	return 0, ""
}

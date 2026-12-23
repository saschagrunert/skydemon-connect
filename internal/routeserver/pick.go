package routeserver

import (
	"errors"
	"net/http"
	"path/filepath"
	"slices"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/position"
	"github.com/saschagrunert/skydemon-connect/internal/routeserver/formopen"
)

// PickPath is where the EFB app's POST, with FileHeader and without a
// body, picks the route of the newest file handed out, by
// formopen.RouteParam and formopen.RevisionParam, both needed: see
// PickRoute. The answer is 204, or why not as text.
const PickPath = "/pick-route"

const (
	// pickEvery is how often a route may be picked at most, and
	// picksPerHour how often in an hour: any MSFS package can send the
	// request, which has the avionics load or ask about a route; a pilot
	// taps far less. The tray's, the pilot's own, aren't counted.
	pickEvery    = time.Second
	picksPerHour = 60
)

// ErrTooManyPicks is why no route was picked once picksPerHour were in
// the last hour; within pickEvery of the last, pace.ErrTooSoon is.
var ErrTooManyPicks = errors.New(
	"routes were picked too often in the last hour: pick it in the tray menu, or try again later")

// PickRoute hands out the route of the newest file numbered number, from
// 1, of the save revision names, see formopen.RevisionParam, as the pilot
// picked it, for client, as the log says: to the avionics, the EFB app,
// the GTN, the forms and MSFS alike, see source.pick. Or why not, as
// OpenVATSIMRoute.
func (s *Server) PickRoute(client string, number int, revision string) error {
	s.look()

	s.mu.Lock()
	defer s.mu.Unlock()

	_, err := s.newestLocked(number, revision)
	if err != nil {
		return err
	}

	s.src.pick(slices.IndexFunc(s.src.routes, func(r *loaded) bool {
		return r.RouteNumber == number
	}))
	s.log.Printf("route: %s, picked in %s",
		inFile(filepath.Base(s.src.read.path), &s.src.route.Route), client)
	s.nameLocked()

	return nil
}

// pickRoute picks the route handed out for a POST with FileHeader, see
// PickPath, and answers why not as text: without a route number or a
// revision, 400; within pickEvery of the last, or beyond picksPerHour,
// 429; else as the forms, see formopen.Opener.StatusOf.
func (s *Server) pickRoute(w http.ResponseWriter, r *http.Request) {
	number, revision, err := formopen.RouteOf(r.URL.RawQuery)
	if err != nil || number == 0 || revision == "" {
		http.Error(w, formopen.ErrBadRoute.Error(), http.StatusBadRequest)

		return
	}

	_, err = s.picks.Start(pickEvery, picksPerHour, ErrTooManyPicks)
	if err != nil {
		http.Error(w, err.Error(), http.StatusTooManyRequests)

		return
	}

	err = s.PickRoute(clientEFB, number, revision)
	if err != nil {
		status, text := s.forms.StatusOf(err)
		http.Error(w, text, status)

		return
	}

	w.WriteHeader(http.StatusNoContent)
}

// pick serves the route at index i of the file, as the pilot picked it,
// as if saved in SkyDemon now, see serve: so the plugins take it as they
// take any route saved during the flight, loading or sending it at its
// start and asking about it or offering it elsewhere, also one they had
// or the pilot declined before. Another one follows none; the one served
// already keeps the route it follows, and since when it was chosen, as
// its flight may be under way. Neither the aircraft's position nor a
// route a plugin holds chooses another, see choose and adopt, until it
// was flown to its end, see flownToEnd, the file is saved again or
// another is the newest, see first.
func (src *source) pick(i int) {
	now := time.Now()
	src.picked, src.pickedAt, src.landed, src.fresh = true, now, false, false
	src.asSaved = false

	if i != src.chosen {
		src.chosen, src.chosenAt = i, now
		src.follows, src.edited = "", false
	}

	src.serve()
}

// flownToEnd reports whether the aircraft of flight f, ok if there is
// one, flew the route served since it was chosen, and stopped at its end
// for stopFor: its flight is over, see choose. So it is once a new flight
// starts there, after one left sooner, which landed notes.
func (src *source) flownToEnd(f position.Flight, ok bool) bool {
	if !onGround(f, ok) || !atEnd(src.route, f.Sample) {
		return false
	}

	flown := f.AirborneAt.After(src.chosenAt)
	src.landed = src.landed || flown

	return src.landed && (!flown || f.Stopped >= stopFor)
}

// serve serves the route chosen: one picked as saved when it was, see
// pick, also once it was flown, as another save time would be another
// save to the plugins.
func (src *source) serve() {
	src.route = src.routes[src.chosen]

	if !src.pickedAt.IsZero() {
		picked := *src.route
		picked.SavedAt = savedAtMilli(src.pickedAt)
		src.route = &picked
	}
}

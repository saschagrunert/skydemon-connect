package routeserver

import (
	"errors"
	"net/http"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/route"
)

// AskPluginPath is where the EFB app's POST, with FileHeader and without
// a body, has the route plugin of the avionics do what the pilot tapped,
// by DoParam: DoLoad loads the route handed out, which WantedIDParam
// names, DoSetup sets up the cockpit. The answer is 204, once noted for
// the plugin's next request, see route.Wanted, or why not as text.
const (
	AskPluginPath = "/ask-plugin"
	DoParam       = "do"
	WantedIDParam = "id"
	DoLoad        = "load"
	DoSetup       = "setup"
)

const (
	// AskEvery is how often the plugin may be asked at most, and
	// asksPerHour how often in an hour, as picks, see pickEvery: any MSFS
	// package can send the request.
	AskEvery    = time.Second
	asksPerHour = 60
	// wantedFor is how long what the pilot tapped waits for the plugin,
	// which asks every few seconds: later, nobody expects it any more.
	wantedFor = time.Minute
)

// Why the route plugin wasn't asked, see AskPluginPath: too often in the
// last hour, within AskEvery of the last pace.ErrTooSoon; no plugin that
// asks for routes, e.g. as the flight was left; or another route handed
// out by now than the one the page shows.
var (
	ErrTooManyAsks = errors.New(
		"the avionics were asked too often in the last hour: try again later")
	ErrNoPlugin   = errors.New("no avionics ask for routes now")
	ErrOtherRoute = errors.New("another route is the newest by now: tap again")
)

// wanted is what the pilot tapped for the route plugin at at, see
// AskPluginPath.
type wanted struct {
	do *route.Wanted
	at time.Time
}

// askPlugin notes what the pilot tapped for the route plugin, for a POST
// with FileHeader, see AskPluginPath, in place of the same tapped before
// that still waits for it, and answers why not as text: for anything
// else than its two, 400; too soon or too often, 429; without a plugin
// asking, or for another route than the one handed out, 409.
func (s *Server) askPlugin(w http.ResponseWriter, r *http.Request) {
	query := r.URL.Query()
	want := route.Wanted{Do: query.Get(DoParam)}

	switch want.Do {
	case DoLoad:
		want.Route = query.Get(WantedIDParam)
	case DoSetup:
	default:
		http.Error(w, DoParam+" must be "+DoLoad+" or "+DoSetup, http.StatusBadRequest)

		return
	}

	_, err := s.asks.Start(AskEvery, asksPerHour, ErrTooManyAsks)
	if err != nil {
		http.Error(w, err.Error(), http.StatusTooManyRequests)

		return
	}

	err = s.want(&want)
	if err != nil {
		http.Error(w, err.Error(), http.StatusConflict)

		return
	}

	w.WriteHeader(http.StatusNoContent)
}

// want has the route plugin do want with its next request, see
// takeWanted, or tells why not.
func (s *Server) want(want *route.Wanted) error {
	if want.Do == DoLoad {
		s.look()
	}

	s.mu.Lock()
	defer s.mu.Unlock()

	now := time.Now()

	switch {
	case s.avionicsAt.IsZero() || now.Sub(s.avionicsAt) >= G1000Fresh:
		return ErrNoPlugin
	case want.Do == DoLoad && !s.servesLocked(want.Route):
		return ErrOtherRoute
	}

	if s.wants == nil {
		s.wants = make(map[string]wanted)
	}

	s.wants[want.Do] = wanted{do: want, at: now}

	what := "set up the cockpit"
	if want.Do == DoLoad {
		what = "load " + s.routeByIDLocked(want.Route, "")
	}

	name := s.avionics
	if name == avionicsName(clientG1000) {
		name = "G1000"
	}

	s.log.Printf("route: the EFB asked the %s to %s", name, what)

	return nil
}

// servesLocked reports whether the route handed out is the one of ID id.
// Call it with s.mu held.
func (s *Server) servesLocked(id string) bool {
	got := s.src.shown().route

	return got != nil && got.ID == id
}

// takeWanted is what the pilot tapped for the route plugin, for a request
// of client's, nil for nothing: handed to the plugin once, and to none
// once wantedFor passed. Of a load and a set-up that both wait, the load
// goes first, whatever was tapped first, and the set-up with the next
// request: the plugin sets up after its loads, for the route loaded.
func (s *Server) takeWanted(client string) *route.Wanted {
	if avionicsName(client) == "" {
		return nil
	}

	s.mu.Lock()
	defer s.mu.Unlock()

	for _, do := range []string{DoLoad, DoSetup} {
		was, ok := s.wants[do]
		delete(s.wants, do)

		if ok && time.Since(was.at) < wantedFor {
			return was.do
		}
	}

	return nil
}

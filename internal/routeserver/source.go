package routeserver

import (
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/throttle"
)

// source is the newest route file read and the route of it served, see
// look and choose: the server's, with its mu held.
type source struct {
	// read is the file route, or err, is from, and aircraft the state
	// of its aircraft's file then. lookedAt is when the folder was last
	// looked at for it, loadedAt when read was, and retryIn when read is
	// read again after an error, of retries, the waits since it changed.
	read     file
	aircraft aircraftState
	// routes are those of the file read, in its order, nil without; route
	// is the one of them served, routes[chosen], with the names that came,
	// chosen since chosenAt: see choose.
	routes   []*loaded
	route    *loaded
	chosen   int
	chosenAt time.Time
	// follows is the ID of the route that route follows, "" for none: see
	// route.Route.Follows and chooseLocked.
	follows string
	// edited is whether the route served, flown, was saved anew changed
	// where it ends, before the next one was chosen: that one then
	// follows none, see onGroundAgain.
	edited   bool
	err      error
	lookedAt time.Time
	loadedAt time.Time
	retryIn  time.Duration
	retries  throttle.Backoff

	// good is the file last read without an error, and goodRoutes its
	// routes, of which chosen is served, or was before an error: a file
	// saved anew is told from them, also after a load or the folder failed
	// meanwhile, see first.
	good       file
	goodRoutes []*loaded

	// reason is why there is no route, for the plugins, "" with one or
	// none saved yet: see reasonFor.
	reason string
	// held is what the plugins got before the newest file changed and
	// couldn't be loaded, nil otherwise: they get it until the file's
	// first retry fails too, as SkyDemon may still have been writing it.
	held *shown
	// goneAt is when read, of the route served, was found gone, while the
	// newest file was saved before it, zero otherwise: see replaced.
	goneAt time.Time
}

// shown is the route the plugins get, nil without one, and why not: the
// route read, else held's.
func (src *source) shown() shown {
	if src.held != nil {
		return *src.held
	}

	return shown{route: src.route, reason: src.reason, follows: src.follows}
}

// clear forgets the file read, as the folder failed with err, for the
// plugins as reason says.
func (src *source) clear(err error, reason string) {
	src.err, src.routes, src.route, src.read, src.aircraft = err, nil, nil, file{}, aircraftState{}
	src.reason, src.held = reason, nil
}

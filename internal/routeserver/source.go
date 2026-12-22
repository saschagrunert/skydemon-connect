package routeserver

import (
	"errors"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/throttle"
)

// source is the newest route file read and the route of it served, see
// look and choose: the server's, with its mu held.
type source struct {
	// read is the file route, or err, is from, and aircraft the state
	// of its aircraft's file then. lookedAt is when the folder was last
	// looked at for it, loadedAt when read was, and retryIn when read is
	// read again after an error reading the route, its import record
	// or its aircraft. retries gives the waits since the last change.
	read         file
	record       file // SimBrief import record at the last read, see importRecord.
	recordFailed bool
	// info is what the import record had of the routes read, nil while it
	// failed as they were read first, see recordFailedOnly.
	info     *recordInfo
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
	edited bool
	// picked is whether the pilot picked route, until it was flown to its
	// end, and pickedAt when, also after that, zero for one served
	// without: see pick. landed is whether the aircraft was on the ground
	// at its end since, flown: see flownToEnd.
	picked   bool
	pickedAt time.Time
	landed   bool
	// fresh is whether route is the first of the first file read since
	// the server started, also saved anew, chosen neither by the
	// aircraft's position, by a look or as such a save started the file
	// over on the ground, see startOver, nor by a plugin since, nor flown
	// to its end before such a save, see onGroundAgain: see adopt.
	// grounded is whether the aircraft was seen on the ground meanwhile,
	// as a plugin asked or the route was looked for, which keeps fresh
	// there only.
	fresh    bool
	grounded bool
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
	// revision identifies good to the tray and EFB without exposing its path.
	revision string

	// reason is why there is no route, for the plugins, "" with one or
	// none saved yet: see reasonFor.
	reason string
	// held is what the plugins got before the newest file changed and
	// couldn't be loaded, or the folder couldn't be read, nil otherwise:
	// they get it for heldFor since heldAt, as SkyDemon may still have
	// been writing the file, or another program, e.g. OneDrive or a virus
	// scanner, may have held it or the folder for a moment.
	held   *shown
	heldAt time.Time
	// goneAt is when read, of the route served, was found gone, while the
	// newest file was saved before it, zero otherwise: see replaced.
	goneAt time.Time
}

// aircraftFailed reports whether the route read only refers to an
// aircraft that wasn't found as a file couldn't be read: e.g. one read
// while SkyDemon wrote it, or one OneDrive has in the cloud only, offline.
// Neither need change the folder or the file later, see aircraftState, so
// the route is read again, see Server.see.
func (src *source) aircraftFailed() bool {
	return src.err == nil && src.route != nil && src.route.plan.AircraftErr != nil
}

// retryDue reports whether the file read, which didn't change, is to be
// read again now because it, its record or its aircraft couldn't be read.
func (src *source) retryDue() bool {
	return (src.err != nil || src.recordFailed || src.aircraftFailed()) &&
		time.Since(src.loadedAt) >= src.retryIn
}

// nextRetry is how long the file read again, with err, waits to be read
// again: one read at last, whose aircraft may still fail, by waits of its
// own, see retriesOf.
func (src *source) nextRetry(err error) time.Duration {
	if (src.err != nil || src.recordFailed) && err == nil {
		src.retries = retriesOf(nil)
	}

	return src.retries.Next()
}

// shown is the route the plugins get, nil without one, and why not: the
// route read, else held's.
func (src *source) shown() shown {
	if src.held != nil {
		return *src.held
	}

	return shown{
		route: src.route, routes: src.routes, revision: src.revision,
		reason: src.reason, follows: src.follows, picked: src.picked,
	}
}

// clear forgets the file read, as the folder failed with err, for the
// plugins as reason says: they get the route they got before for heldFor
// more, see hold, unless the folder has no routes.
func (src *source) clear(err error, reason string) {
	got, held := src.shown(), src.held

	src.err, src.routes, src.route, src.read, src.aircraft = err, nil, nil, file{}, aircraftState{}
	src.reason, src.held = reason, nil

	if !errors.Is(err, errNoRoutes) && got.route != nil {
		src.hold(got, held)
	}
}

// hold keeps got, what the plugins got before a load or the folder
// failed, for them, see held: from now on, or, as held was already, for
// what is left of heldFor.
func (src *source) hold(got shown, held *shown) {
	switch {
	case held != nil && time.Since(src.heldAt) < heldFor:
		src.held = held
	case held == nil:
		src.held, src.heldAt = &got, time.Now()
	}
}

// expireHeld lets go of what the plugins got before an error once they
// got it for heldFor, see held.
func (src *source) expireHeld() {
	if src.held != nil && time.Since(src.heldAt) >= heldFor {
		src.held = nil
	}
}

// heldFor is how long the plugins get the route they got before a load
// or the folder failed, see source.held: a few of the plugins' retries,
// so that a route waiting at its start, e.g. for the cockpit set-up,
// isn't dropped for a moment's error.
const heldFor = 30 * time.Second

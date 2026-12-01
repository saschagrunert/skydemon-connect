package routeserver

import (
	"path/filepath"
	"slices"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/position"
	"github.com/saschagrunert/skydemon-connect/internal/route"
)

// NearStartNM is how near a route's start the aircraft on the ground is
// at it: where the route plugin loads a route by itself, and the EFB app
// sends one, as their NEAR_START_M, which a test checks, and where the
// server serves the route of a file of several, see choose.
const NearStartNM = 5

// SetFlight lets the server tell which route of a file of several the
// aircraft flies by where the sim's aircraft is, as flight says, with
// whether there is a flight: see choose and firstLocked. Without, the
// first is served. Call it before serving.
func (s *Server) SetFlight(flight func() (position.Flight, bool)) {
	s.mu.Lock()
	defer s.mu.Unlock()

	s.flight = flight
}

// choose is the index of the route of routes the aircraft flies, in
// flight f, ok if there is one, current being the one served since
// since. SkyDemon saves a plan with several landings as one route for
// each flight, which starts where the one before landed: each landing
// makes the next route the one flown.
//
// Only on the ground within NearStartNM of a route's start, slower than
// position.TaxiKnots, so not on a takeoff or landing run nor a touch and
// go, is another route chosen; in flight, elsewhere, without a flight
// and in its Esc menu, which holds its last position, current stays.
// There:
//
//  1. current stays at its own start, unless flown since since, as the
//     aircraft flew after it was chosen: taxiing out, or a flight started
//     again at its start.
//  2. Else the first route after current whose start is there: the next
//     flight, after a landing at the end of current. So round trips go
//     on, A to B and B to A, as do circuits, A to A, before a flight
//     from A.
//  3. Else, flown, current stays: landed at its end, where no later
//     route starts, e.g. a round trip's last landing back at A doesn't
//     go back to the first route while taxiing in.
//  4. Else the first route whose start is there: one before current,
//     for a flight started at its start, or the aircraft moved there.
func choose(routes []*loaded, current int, since time.Time, f position.Flight, ok bool) int {
	s := f.Sample
	if !ok || !f.Live || !s.OnGround || s.GSKnots >= position.TaxiKnots {
		return current
	}

	flown := f.AirborneAt.After(since)
	if !flown && atStart(routes[current], s) {
		return current
	}

	if i, found := firstAtStart(routes, current+1, len(routes), s); found {
		return i
	}

	if flown {
		return current
	}

	if i, found := firstAtStart(routes, 0, current, s); found {
		return i
	}

	return current
}

// firstAtStart is the index of the first of routes from to before to
// whose start the aircraft of s is at, see atStart, and whether there is
// one.
func firstAtStart(routes []*loaded, from, to int, s position.Sample) (int, bool) {
	for i := from; i < to; i++ {
		if atStart(routes[i], s) {
			return i, true
		}
	}

	return 0, false
}

// atStart reports whether the aircraft of s is within NearStartNM of r's
// start.
func atStart(r *loaded, s position.Sample) bool {
	start := r.Points[0]

	return nearStart(position.DistanceM(s.Lat, s.Lon, start.Lat, start.Lon))
}

// atEnd reports whether the aircraft of s is within NearStartNM of r's
// end.
func atEnd(r *loaded, s position.Sample) bool {
	end := r.Points[len(r.Points)-1]

	return nearStart(position.DistanceM(s.Lat, s.Lon, end.Lat, end.Lon))
}

// nearStart reports whether m metres from a route's start are at it,
// within NearStartNM.
func nearStart(m float64) bool { return m <= NearStartNM*position.MetersPerNM }

// chooseLocked serves the route of the file read the aircraft flies, see
// choose, with mu held, and logs a change.
func (s *Server) chooseLocked() {
	if len(s.routes) < 2 || s.flight == nil {
		return
	}

	f, ok := s.flight()

	i := choose(s.routes, s.chosen, s.chosenAt, f, ok)
	if i == s.chosen {
		return
	}

	s.chosen, s.chosenAt = i, time.Now()
	s.route = s.routes[i]

	s.log.Printf("route: %s, as the aircraft is on the ground at its start",
		inFile(filepath.Base(s.read.path), &s.route.Route))
	s.nameLocked()
}

// firstLocked sets the route to serve first of those just read, and
// since when, with mu held. The file read again unchanged, as its
// aircraft or what the local namers name by changed, keeps the route
// served; so does one read again after a failed load or folder. Saved
// anew, the first route is served, as for a new file, choose then telling
// another by the aircraft's position; but see savedAgainLocked.
func (s *Server) firstLocked() {
	if s.good.same(s.read) && len(s.goodRoutes) == len(s.routes) {
		return
	}

	was, since := s.chosen, s.chosenAt
	s.chosen, s.chosenAt = 0, time.Now()

	if s.good.path == s.read.path && was < len(s.goodRoutes) && s.flight != nil {
		s.savedAgainLocked(s.goodRoutes[was], was, since)
	}
}

// savedAgainLocked serves the route of the file saved anew like flown,
// the one served of it before, at index was since since, see like, with
// mu held: in flight, e.g. with a stop added before it; on the ground
// where it starts, e.g. circuits from A and a flight from A, the second
// changed; and where it ends once flown since, e.g. back at A after a
// round trip, still flown, unless the next route starts there, as choose
// has it. Elsewhere on the ground the route the
// aircraft is at is chosen at once, see choose, also in the Esc menu, by
// the last position, so that the route served doesn't change as the
// flight goes on.
func (s *Server) savedAgainLocked(flown *loaded, was int, since time.Time) {
	f, ok := s.flight()
	if !ok {
		return
	}

	i, alike := like(s.routes, flown, was)

	if !f.Sample.OnGround {
		if alike {
			s.chosen = i
		}

		return
	}

	// By the last position, also in the Esc menu.
	f.Live = true
	s.onGroundAgainLocked(f, i, alike, since)
}

// onGroundAgainLocked is savedAgainLocked on the ground, in f, i the
// route like the one served before since since, if alike.
func (s *Server) onGroundAgainLocked(f position.Flight, i int, alike bool, since time.Time) {
	switch {
	// Before its start: a circuit flown ends where it starts.
	case alike && f.AirborneAt.After(since) && atEnd(s.routes[i], f.Sample):
		// As if not saved anew: the next route there, if one starts.
		if s.chosen = choose(s.routes, i, since, f, true); s.chosen == i {
			s.chosenAt = since
		}
	case alike && atStart(s.routes[i], f.Sample):
		s.chosen = i
	default:
		s.chosen = choose(s.routes, 0, s.chosenAt, f, true)
	}
}

// How like a route of a file saved anew is the one flown of it before,
// see like: its start the same, and its end, and all its points.
const (
	unlike = iota
	sameStart
	sameEnds
	samePoints
)

// like is the index of the route of routes most like flown, which was
// the one at index of the file's routes before, and whether one is like
// it at all: it starts where flown does; more so with the same end, most
// with the same points. Of two as like it, the one nearer index, e.g. of
// identical circuits.
func like(routes []*loaded, flown *loaded, index int) (int, bool) {
	best, most := 0, unlike

	for i, r := range routes {
		how := likeness(r.Points, flown.Points)
		if how > most || how == most && how > unlike && abs(i-index) < abs(best-index) {
			best, most = i, how
		}
	}

	return best, most > unlike
}

// likeness is how like the points of a route are those of another, a.
func likeness(p, a []route.Point) int {
	same := func(x, y route.Point) bool { return x.Lat == y.Lat && x.Lon == y.Lon }

	switch {
	case !same(p[0], a[0]):
		return unlike
	case slices.EqualFunc(p, a, same):
		return samePoints
	case same(p[len(p)-1], a[len(a)-1]):
		return sameEnds
	default:
		return sameStart
	}
}

// abs is |n|.
func abs(n int) int { return max(n, -n) }

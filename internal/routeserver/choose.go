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

// stopFor is how long of the sim's time the aircraft must have been on
// the ground below position.TaxiKnots without a break, see
// position.Flight.Stopped, at the start of the next route after landing
// at the end of the one flown, for that flight to count as over: see
// choose. A touch and go or a bounced landing stays faster, and so does a
// go-around after touching down, but for the seconds one that slowed
// below 30 kt takes to be back above them. A stop and go is kept on the
// route flown only while it spends less than this below 30 kt: a light
// aircraft braking from 30 kt and accelerating back to them, at a fifth
// to a tenth of a g, takes 15 to 30 s without standing still, so most
// count as a stop, as taxiing off the runway does: the route from there
// is then the one flown.
const stopFor = 20 * time.Second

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
// since, and whether it is the next one after current, flown, see below.
// SkyDemon saves a plan with several landings as one route for each
// flight, which starts where the one before landed: each landing makes
// the next route the one flown.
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
//     from A. Once current was flown, only after the aircraft stopped
//     there for stopFor, as it may go around until then: current stays
//     meanwhile. Then current+1 is the next one, its flight over.
//  3. Else, flown, current stays: landed at its end, where no later
//     route starts, e.g. a round trip's last landing back at A doesn't
//     go back to the first route while taxiing in.
//  4. Else the first route whose start is there: one before current,
//     for a flight started at its start, or the aircraft moved there.
func choose(
	routes []*loaded, current int, since time.Time, f position.Flight, ok bool,
) (int, bool) {
	s := f.Sample
	if !ok || !f.Live || !s.OnGround || s.GSKnots >= position.TaxiKnots {
		return current, false
	}

	flown := f.AirborneAt.After(since)
	if !flown && atStart(routes[current], s) {
		return current, false
	}

	if i, found := firstAtStart(routes, current+1, len(routes), s); found {
		return laterRoute(i, current, flown, f.Stopped)
	}

	if flown {
		return current, false
	}

	if i, found := firstAtStart(routes, 0, current, s); found {
		return i, false
	}

	return current, false
}

// laterRoute is choose's route i after current, whose start the aircraft is
// at, current flown or not, the aircraft stopped there for stopped, and
// whether it is the next one after current, flown: see rule 2.
func laterRoute(i, current int, flown bool, stopped time.Duration) (int, bool) {
	switch {
	case !flown:
		return i, false
	case stopped < stopFor:
		return current, false
	default:
		return i, i == current+1
	}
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
// choose, with mu held, and logs a change. The next one after the route
// flown follows it, see route.Route.Follows, unless that was saved anew
// changed, see edited; any other follows none.
func (s *Server) chooseLocked() {
	if len(s.routes) < 2 || s.flight == nil {
		return
	}

	f, ok := s.flight()

	i, next := choose(s.routes, s.chosen, s.chosenAt, f, ok)
	if i == s.chosen {
		return
	}

	s.follows = ""
	if next && !s.edited {
		s.follows = s.route.ID
	}

	s.chosen, s.chosenAt, s.edited = i, time.Now(), false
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
// another by the aircraft's position; but see savedAgainLocked. It
// follows none: the route served follows the one before only as
// chooseLocked chose it, and as savedAgainLocked does at the end of the
// route flown.
func (s *Server) firstLocked() {
	if s.good.same(s.read) && len(s.goodRoutes) == len(s.routes) {
		return
	}

	was, since := s.chosen, s.chosenAt
	s.chosen, s.chosenAt, s.follows, s.edited = 0, time.Now(), "", false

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
	s.onGroundAgainLocked(f, flown, i, alike, since)
}

// onGroundAgainLocked is savedAgainLocked on the ground, in f, i the
// route like flown, the one served before since since, if alike.
func (s *Server) onGroundAgainLocked(
	f position.Flight, flown *loaded, i int, alike bool, since time.Time,
) {
	switch {
	// Before its start: a circuit flown ends where it starts.
	case alike && f.AirborneAt.After(since) && atEnd(s.routes[i], f.Sample):
		// As if not saved anew: the next route there, if one starts, and
		// the aircraft stopped, then or later. It follows the route flown
		// only unchanged: the avionics have that one.
		var next bool

		edited := s.routes[i].ID != flown.ID
		if s.chosen, next = choose(s.routes, i, since, f, true); s.chosen == i {
			s.chosenAt, s.edited = since, edited
		} else if next && !edited {
			s.follows = flown.ID
		}
	case alike && atStart(s.routes[i], f.Sample):
		s.chosen = i
	default:
		s.chosen, _ = choose(s.routes, 0, s.chosenAt, f, true)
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

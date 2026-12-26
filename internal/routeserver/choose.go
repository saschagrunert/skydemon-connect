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

// choose is the index of the route of routes the aircraft flies, in
// flight f, ok if there is one, current being the one served since
// since, and whether it is the next one after current, flown, see below.
// SkyDemon saves a plan with several landings as one route for each
// flight, which starts where the one before landed: each landing makes
// the next route the one flown.
//
// Only on the ground within NearStartNM of a route's start, slower than
// position.TaxiKnots, so not on a takeoff or landing run nor a touch and
// go, is another route chosen. In the air, elsewhere or without a
// current position, the route stays as it was.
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
	if !taxiing(f, ok) {
		return current, false
	}

	s := f.Sample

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

// atEnd reports whether the aircraft of s is within NearStartNM of where a
// flight by r may end, as the scripts' endsOf has it: its destination or,
// diverted, its alternate, but one near its start, where it is before the
// flight and on the way from elsewhere.
func atEnd(r *loaded, s position.Sample) bool {
	near := func(lat, lon float64) bool {
		return nearStart(position.DistanceM(s.Lat, s.Lon, lat, lon))
	}

	start, end, alt := r.Points[0], r.Points[len(r.Points)-1], r.plan.Alternate()

	return near(end.Lat, end.Lon) || alt != nil && near(alt.Lat, alt.Lon) &&
		!nearStart(position.DistanceM(start.Lat, start.Lon, alt.Lat, alt.Lon))
}

// nearStart reports whether m metres from a route's start are at it,
// within NearStartNM.
func nearStart(m float64) bool { return m <= NearStartNM*position.MetersPerNM }

// adoptLocked serves the route of the file read that client holds, of ID
// holds, where the server started in flight, or on the ground at that
// route's start or end, see source.adopt, with mu held, and logs a change.
// One client got from this server decides nothing: a plugin holds a route
// once it asked about it, also one the pilot never loads.
func (s *Server) adoptLocked(client, holds string) {
	if len(s.src.routes) < 2 || s.src.route == nil || s.cfg.Flight == nil ||
		s.once.wasServed(client, holds) {
		return
	}

	f, ok := s.cfg.Flight()
	if !s.src.adopt(holds, f, ok) {
		return
	}

	s.log.Printf("route: %s, as %s holds it, %s",
		inFile(filepath.Base(s.src.read.path), &s.src.route.Route), client,
		adoptedWhere(s.src.route, f, ok))
	s.nameLocked()
}

// adoptedWhere says where the aircraft of flight f, ok if there is one,
// was as source.adopt took r, for the log: in flight, or on the ground at
// r's start, else at its end.
func adoptedWhere(r *loaded, f position.Flight, ok bool) string {
	switch {
	case !onGround(f, ok):
		return "started in flight"
	case atStart(r, f.Sample):
		return "at its start"
	default:
		return "at its end"
	}
}

// chooseLocked serves the route of the file read the aircraft flies, see
// source.choose, with mu held, and logs a change.
func (s *Server) chooseLocked() {
	if len(s.src.routes) < 2 || s.cfg.Flight == nil {
		return
	}

	f, ok := s.cfg.Flight()

	// Seen on the ground, the server didn't start in flight, also where no
	// plugin asked there: see deciding.
	s.src.grounded = s.src.grounded || s.src.fresh && onGround(f, ok)

	if !s.src.choose(f, ok) {
		return
	}

	s.log.Printf("route: %s, as the aircraft is on the ground at its start",
		inFile(filepath.Base(s.src.read.path), &s.src.route.Route))
	s.nameLocked()
}

// choose serves the route the aircraft flies in flight f, ok if there is
// one, see choose, and reports whether that is another. The next one
// after the route flown follows it, see route.Route.Follows, unless that
// was saved anew changed, see edited; any other follows none. One the
// pilot picked stays until it was flown to its end, see pick.
func (src *source) choose(f position.Flight, ok bool) bool {
	if src.picked && !src.flownToEnd(f, ok) {
		return false
	}

	src.picked = false

	// Of a file just read, not flown since, the position tells only the
	// first route that starts there: a plugin may hold a later one, see
	// adopt.
	first := src.asSaved && !f.AirborneAt.After(src.chosenAt)

	from := src.from(f, ok)
	i, next := choose(src.routes, from, src.chosenAt, f, ok)

	src.fresh = src.fresh && (first || i == from)
	if i == src.chosen {
		return false
	}

	src.follows = ""
	if next && !src.edited {
		src.follows = src.route.ID
	}

	src.chosen, src.chosenAt, src.asSaved, src.edited = i, time.Now(), false, false
	src.pickedAt = time.Time{}
	src.serve()

	return true
}

// from is the index of the route choose goes on from in flight f, ok if
// there is one: the one served, but where that is only the one selected in
// SkyDemon, see asSaved, and the aircraft gets to a route's start, the
// file's first, so that its position chooses alike whichever was selected,
// from then on. So also after a landing, stopped as for choose's rule 2,
// but at the end of the one served, which it then flew, see flew.
func (src *source) from(f position.Flight, ok bool) int {
	if !src.asSaved || !taxiing(f, ok) {
		return src.chosen
	}

	flown := f.AirborneAt.After(src.chosenAt)
	if flown && f.Stopped < stopFor || src.flew(f, src.chosen) {
		return src.chosen
	}

	if _, found := firstAtStart(src.routes, 0, len(src.routes), f.Sample); !found {
		src.away = true

		return src.chosen
	}

	src.asSaved = false

	if flown {
		// That flight was of none of the routes.
		src.chosenAt = f.AirborneAt
	}

	return 0
}

// flew reports whether the aircraft of f flew the route at index i, the one
// served or, saved anew, the one like it, to its end since it was chosen.
// Not one served only as the one selected in SkyDemon, e.g. the way back,
// where an earlier route starts at that end and the aircraft was seen on
// the ground elsewhere, see away: it came from there to fly that one.
func (src *source) flew(f position.Flight, i int) bool {
	if !f.AirborneAt.After(src.chosenAt) || !atEnd(src.routes[i], f.Sample) {
		return false
	}

	_, earlier := firstAtStart(src.routes, 0, i, f.Sample)

	return !earlier || !src.asSaved || !src.away
}

// adopt serves the route of ID holds, which a plugin holds, see
// HoldsParam, and reports whether that is another: while fresh, the
// aircraft not known to be on the ground, as when the server started in
// flight, e.g. after a crash. It would serve the route selected in
// SkyDemon else, which choose keeps in the air, and which would replace
// the route flown in the avionics and the EFB app. So also before the sim
// sent a position, or placed the aircraft, see position.Flight.Placed,
// which a pause in the air keeps from it: served the selected route then,
// a plugin would hold that one next. Only a route of the file is
// adopted, once: the first plugin to hold one of them decides. On the
// ground, the aircraft's position decides, see choose: but where the
// route held starts there too, taxiing, it is adopted, as where several
// routes start at the same airport, e.g. circuits at A and then a
// flight from A, only the plugin tells the one loaded for the next
// flight from the first. It follows the one before where the aircraft
// is at its end, as choose would have had it after that landing. The
// route held that ends there, taxiing, is adopted too, as the one
// flown, see heldAtEnd: the next look's choose goes on from it to the
// next route after it that starts there. That one follows none, as the
// one adopted wasn't flown since it was chosen: the avionics ask before
// they load it over a flight plan changed with procedures, see
// route.Route.Follows. On the ground a plugin that holds nothing or the
// route served decides nothing, e.g. the EFB app asking before the G1000,
// which holds the next flight's: fresh stays until choose serves another
// route, but for its first of a file not flown since it was read, a plugin
// asks in the air, see deciding, or a save of the file ends it, see
// onGroundAgain.
func (src *source) adopt(holds string, f position.Flight, ok bool) bool {
	i, decides := src.deciding(holds, f, ok)
	if !decides {
		return false
	}

	src.fresh = false

	follows, take := "", true
	if onGround(f, ok) {
		follows, take = src.heldAtStart(i, f.Sample)
		take = take || src.heldAtEnd(i, f.Sample)
	}

	if !take {
		return false
	}

	// Decided, also where it is the one selected in SkyDemon.
	src.asSaved = false

	if i == src.chosen {
		return false
	}

	src.chosen, src.chosenAt, src.follows, src.edited = i, time.Now(), follows, false
	src.serve()

	return true
}

// deciding is the index of the route of ID holds, of the file, and
// whether that request decides adopt's route, in flight f, ok if there
// is one: while fresh, but not on the ground for none or the route
// served. Once a plugin asked on the ground, or a look saw the aircraft
// there, see chooseLocked, the server didn't start in flight: fresh no
// longer once in the air, and none decides until then, e.g. in the
// sim's Esc menu.
func (src *source) deciding(holds string, f position.Flight, ok bool) (int, bool) {
	if !src.fresh {
		return 0, false
	}

	ground := onGround(f, ok)
	if src.grounded && !ground {
		src.fresh = !ok || !f.Live

		return 0, false
	}

	src.grounded = src.grounded || ground

	i := slices.IndexFunc(src.routes, func(r *loaded) bool { return r.ID == holds })

	return i, holds != "" && i >= 0 && (!ground || i != src.chosen)
}

// heldAtStart reports whether adopt takes route i, held, with the
// aircraft of s on the ground: taxiing at its start; and the ID of the
// route it follows then, the one before where s is at its end, "" for
// none.
func (src *source) heldAtStart(i int, s position.Sample) (string, bool) {
	if s.GSKnots >= position.TaxiKnots || !atStart(src.routes[i], s) {
		return "", false
	}

	if i > 0 && atEnd(src.routes[i-1], s) {
		return src.routes[i-1].ID, true
	}

	return "", true
}

// heldAtEnd reports whether adopt takes route i, held, with the aircraft
// of s on the ground, though it doesn't start there, see heldAtStart:
// taxiing at its end, as the route flown. Restarted there before choose
// went on, the server would serve an earlier route that starts there
// else, e.g. back at A the first of a plan from A to B, back to A and on
// to C, which the avionics would load over the one flown, and never the
// third. Adopted, it still doesn't count as flown: see adopt for the
// route served after it. So not where only an earlier one starts there,
// e.g. without the flight to C: choose would go back to that at once, and
// the cockpit be set up twice.
func (src *source) heldAtEnd(i int, s position.Sample) bool {
	_, earlier := firstAtStart(src.routes, 0, i, s)
	_, later := firstAtStart(src.routes, i+1, len(src.routes), s)

	return s.GSKnots < position.TaxiKnots && atEnd(src.routes[i], s) && (later || !earlier)
}

// onGround reports whether the aircraft of flight f, ok if there is one,
// is known to be on the ground: its position live, see choose.
func onGround(f position.Flight, ok bool) bool { return ok && f.Live && f.Sample.OnGround }

// taxiing reports whether it is known to be on the ground slower than
// position.TaxiKnots, see onGround.
func taxiing(f position.Flight, ok bool) bool {
	return onGround(f, ok) && f.Sample.GSKnots < position.TaxiKnots
}

// first sets the route to serve first of those just read, and since
// when, the aircraft where flight, nil for none, says it is. The file
// read again unchanged, as its aircraft or what the local namers name
// by changed, keeps the route served; so does one read again after a
// failed load or folder, and one renamed, moved or copied unchanged,
// see sameFile. Saved anew, the route selected in SkyDemon is served, as
// for a new file, choose then telling another by the aircraft's position;
// but see savedAgain. It follows none: the route served follows the one
// before only as choose chose it, and as savedAgain does at the end of the
// route flown, or at the start of the route served. A route the pilot
// picked is no longer: see pick.
func (src *source) first(flight func() (position.Flight, bool)) {
	if src.sameFile() {
		return
	}

	was := *src
	src.chosen, src.asSaved, src.away = selected(src.routes), len(src.routes) > 1, false
	src.chosenAt, src.follows, src.edited = time.Now(), "", false
	src.picked, src.pickedAt = false, time.Time{}
	// The first file read since the server started, or saved anew before
	// anything chose a route of it: the plugins may hold another of its
	// routes, flown, see adopt. A new file is told by the aircraft's
	// position.
	src.fresh = src.good.path == "" || src.fresh && src.good.path == src.read.path

	if src.good.path == src.read.path && was.chosen < len(src.goodRoutes) && flight != nil {
		if f, ok := flight(); ok {
			src.savedAgain(f, &was)
		}
	}
}

// selected is the index of the one of routes selected in SkyDemon as it
// saved the file, 0 where that one can't be read.
func selected(routes []*loaded) int {
	return max(slices.IndexFunc(routes, func(r *loaded) bool { return r.plan.Selected }), 0)
}

// sameFile reports whether the file read is the one of goodRoutes,
// unchanged, of as many routes; or that under another path, e.g. renamed,
// moved into another folder or its copy, which Windows gives the same
// time: of the same size, time and routes.
func (src *source) sameFile() bool {
	if src.good.same(src.read) {
		return len(src.goodRoutes) == len(src.routes)
	}

	sameID := func(a, b *loaded) bool { return a.ID == b.ID }

	return src.good.size == src.read.size && src.good.mod.Equal(src.read.mod) &&
		slices.EqualFunc(src.goodRoutes, src.routes, sameID)
}

// savedAgain serves the route of the file saved anew like the one served
// of it before, by was, the source as it was, see like, the aircraft
// in flight f: in flight, e.g. with a stop added before it; on the ground
// where it starts, e.g. circuits from A and a flight from A, the second
// changed; and where it ends once flown since, e.g. back at A after a
// round trip, still flown, unless the next route starts there, as choose
// has it. Elsewhere on the ground the route the aircraft is at is chosen
// at once by the last known position, see choose, so that the route
// served doesn't change as the flight goes on. The save decides nothing:
// a route served only as the one selected still is, see asSaved.
func (src *source) savedAgain(f position.Flight, was *source) {
	i, alike := like(src.routes, src.goodRoutes[was.chosen], was.chosen)

	if !f.Sample.OnGround {
		if alike {
			src.chosen, src.asSaved, src.away = i, was.asSaved, was.away
		}

		return
	}

	// A new save can use the last known position.
	f.Live = true
	src.onGroundAgain(f, was, i, alike)
}

// onGroundAgain is savedAgain on the ground, in f, i the route like the
// one served before, by was, if alike. The file is fresh no longer, see
// adopt, where the aircraft flew that route to its end since, or where
// the file starts over by its position, see startOver: only at that
// route's start does it stay as it was.
func (src *source) onGroundAgain(f position.Flight, was *source, i int, alike bool) {
	switch {
	// Before its start: a circuit flown ends where it starts.
	case alike && was.flew(f, i):
		// As if not saved anew: the next route there, if one starts, and
		// the aircraft stopped, then or later. It follows the route flown
		// only unchanged: the avionics have that one.
		var next bool

		// The server saw that flight, so it didn't start after it, and no
		// route a plugin holds is adopted, see adopt: a file of one route
		// until now is still fresh, as nothing chose a route of it.
		src.fresh, src.asSaved = false, false

		flown := src.goodRoutes[was.chosen].ID
		edited := src.routes[i].ID != flown

		if src.chosen, next = choose(src.routes, i, was.chosenAt, f, true); src.chosen == i {
			src.chosenAt, src.edited = was.chosenAt, edited
		} else if next && !edited {
			src.follows = flown
		}
	case alike && atStart(src.routes[i], f.Sample):
		// As if not saved anew: it follows the route it followed while
		// that is the one before it, unchanged, also with itself changed,
		// e.g. at B after A to B, the route from B: the avionics have the
		// route from A.
		src.chosen, src.asSaved, src.follows = i, was.asSaved, src.before(i, was.follows)
	default:
		src.startOver(f)
	}
}

// startOver serves the route of the file saved anew that the aircraft of
// f is at, as at first, see choose: the one selected in SkyDemon, where
// the position chooses no other. Either way the position decided: the file
// is fresh no longer, so that no route a plugin held before the save is
// adopted over that one, see adopt. A route held that ends there would be
// else, see heldAtEnd, also where the first route starts there, which
// would then never be served.
func (src *source) startOver(f position.Flight) {
	from := src.from(f, true)
	src.chosen, _ = choose(src.routes, from, src.chosenAt, f, true)
	src.fresh = false
}

// before is id if it is the ID of the route before the one at index i,
// "" otherwise, also for none.
func (src *source) before(i int, id string) string {
	if id == "" || i == 0 || src.routes[i-1].ID != id {
		return ""
	}

	return id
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

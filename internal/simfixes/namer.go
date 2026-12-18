package simfixes

import (
	"context"
	"fmt"
	"log"
	"slices"
	"strings"
	"sync"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/position"
	"github.com/saschagrunert/skydemon-connect/internal/report"
	"github.com/saschagrunert/skydemon-connect/internal/route"
	"github.com/saschagrunert/skydemon-connect/internal/throttle"
)

// How far the sim's fix may be from SkyDemon's point, as the route
// plugin's facilitiesOf looks for one, which contract_internal_test.go
// checks: so that a point named by a fix is the one the G1000 loads as
// that fix, and the GTN, the EFB app and the forms name it as the G1000
// does.
const (
	// NavaidMatchM is a radio aid's VOR or NDB, as NAVAID_MATCH_M.
	NavaidMatchM = 0.25 * position.MetersPerNM
	// FixMatchM is any other point's waypoint, VOR or NDB, as
	// FIX_MATCH_M: a point is one only where it was placed on it, e.g. an
	// IFR waypoint, or a VFR reporting point the sim knows, published to
	// the second.
	FixMatchM = 0.1 * position.MetersPerNM
	// FixTieM is how much farther a fix of a kind ranked before the
	// nearest may be and be the point's all the same, as FIX_TIE_M: the
	// sim's VOR and a waypoint on it may differ by a little.
	FixTieM = 10
	// listWait is how long Names waits for the sim's lists while MSFS is
	// connected and they haven't all come whole, e.g. as it gives them
	// some seconds after it connected: about as long as the GTN's user
	// waypoints wait for the names.
	listWait = time.Minute
)

// lookup is what a point is looked for as: the kinds, by rank, and how
// far one may be.
type lookup struct {
	kinds   []Kind
	radiusM float64
}

// lookupOf is how p is looked for, and whether it is at all: not an
// aerodrome, which the sim's airports name, nor a town or one of the
// pilot's user waypoints, which stay the pilot's; a radio aid as a VOR or
// an NDB, any other point, e.g. a reporting point or one SkyDemon knows no
// type of, as a waypoint, a VOR or an NDB.
func lookupOf(p *route.Point) (lookup, bool) {
	switch {
	case p.Aerodrome, p.IsOwn():
		return lookup{}, false
	case p.Is(route.TypeRadioAid):
		return lookup{kinds: []Kind{VOR, NDB}, radiusM: NavaidMatchM}, true
	}

	return lookup{kinds: []Kind{Waypoint, VOR, NDB}, radiusM: FixMatchM}, true
}

// found is a fix found near a point, how far, and its kind's rank.
type found struct {
	fix  Fix
	m    float64
	rank int
}

// pick is the fix a point is of those found within its radius: the
// nearest, unless one ranked before it is at most FixTieM farther, as the
// route plugin's pickFix; ok is false without one.
func pick(within []found) (found, bool) {
	if len(within) == 0 {
		return found{}, false
	}

	nearest := slices.MinFunc(within, func(a, b found) int { return compareM(a.m, b.m) })
	ties := slices.DeleteFunc(slices.Clone(within), func(f found) bool {
		return f.m > nearest.m+FixTieM
	})

	return slices.MinFunc(ties, func(a, b found) int {
		if a.rank != b.rank {
			return a.rank - b.rank
		}

		return compareM(a.m, b.m)
	}), true
}

// compareM compares two distances.
func compareM(a, b float64) int {
	switch {
	case a < b:
		return -1
	case a > b:
		return 1
	}

	return 0
}

// match is the fix each of points is, of lists, and how far: see
// lookupOf and pick. A point on the same fix as the point before has
// none, as the route plugin makes it a user waypoint: the avionics would
// make one leg of the two. twins are the waypoints left out of each, see
// twinOf.
func match(points []route.Point, lists [Kinds]*Index) ([]*found, []*Fix) {
	out := make([]*found, len(points))
	twins := make([]*Fix, len(points))

	var before *Fix

	for i := range points {
		look, ok := lookupOf(&points[i])
		if !ok {
			before = nil

			continue
		}

		within, twin := foundNear(&points[i], look, lists)
		twins[i] = twin

		fix, ok := pick(within)
		if !ok {
			before = nil

			continue
		}

		if before == nil || *before != fix.fix {
			out[i] = &fix
		}

		before = &fix.fix
	}

	return out, twins
}

// foundNear are the fixes of each kind of look nearest to p within its
// radius, of the waypoints the nearest that is no twin, see twinOf, and
// the nearest waypoint if it is one, else nil.
func foundNear(p *route.Point, look lookup, lists [Kinds]*Index) ([]found, *Fix) {
	var (
		within []found
		twin   *Fix
		keep   func(*Fix) bool
	)

	for rank, kind := range look.kinds {
		if kind == Waypoint {
			nearest, _, near := lists[kind].Nearest(p.Lat, p.Lon, look.radiusM)
			if near && twinOf(&nearest, lists) {
				twin = &nearest
			}

			keep = func(w *Fix) bool { return !twinOf(w, lists) }
		}

		f, dist, near := lists[kind].NearestOf(p.Lat, p.Lon, look.radiusM, keep)
		if near {
			within = append(within, found{fix: f, m: dist, rank: rank})
		}

		keep = nil
	}

	return within, twin
}

// twinOf reports whether waypoint w is the twin of a VOR or an NDB of
// lists, of its ident within FixTieM of it: the sim's data has a
// waypoint at each, which the route plugin's search leaves out by its
// type, so that the VOR or NDB itself is the point, by its ident a code
// for the forms, and a point on it after another on it is none. The
// SimConnect list has no type: such a waypoint is told by its ident.
func twinOf(w *Fix, lists [Kinds]*Index) bool {
	for _, kind := range []Kind{VOR, NDB} {
		f, _, near := lists[kind].Nearest(w.Lat(), w.Lon(), FixTieM)
		if near && f.Ident() == w.Ident() {
			return true
		}
	}

	return false
}

// nameOf is the name of fix f: its ident, as its name too, and as its
// code where it is an ICAO code, a waypoint's five letters, e.g. UMVEG, or
// a VOR's or NDB's two or three, which VATSIM's form and SimBrief take;
// not one with digits, e.g. a terminal waypoint's, which is the sim's
// only. SimConnect's list has no type to tell an en-route waypoint from a
// terminal or a VFR one of five letters, which goes as a code too. It is
// route.FromSim's, with f as the point's fix, by which the GTN's plan
// names the point, also where another namer's name goes first.
func nameOf(f *Fix) route.Name {
	id := f.Ident()
	name := route.Name{
		Name: id, Ident: id, From: route.FromSim,
		Fix: route.Fix{Ident: id, Lat: f.Lat(), Lon: f.Lon()},
	}

	letters := !strings.ContainsFunc(id, func(r rune) bool { return r < 'A' || r > 'Z' })

	switch {
	case !letters:
	case f.Kind() == Waypoint && len(id) == MaxIdent,
		f.Kind() != Waypoint && len(id) >= 2 && len(id) <= 3:
		name.Code = id
	}

	return name
}

// Namer names a route's points by the sim's fixes a Store holds.
type Namer struct {
	store *Store
	log   *log.Logger
	// connected reports whether MSFS is connected: while it is, Names
	// waits for the lists, see listWait.
	connected func() bool
	// wait is listWait, a test's.
	wait time.Duration
	// none tells once that there are no lists yet.
	none report.Changes

	mu sync.Mutex
	// said are the lines logged last, see logLines.
	said []string
}

// NewNamer returns a namer of the fixes of store that waits for them
// while connected says MSFS is, and logs to l.
func NewNamer(store *Store, connected func() bool, l *log.Logger) *Namer {
	return &Namer{store: store, log: l, connected: connected, wait: listWait}
}

// Kept is Names of the lists held, kept or the sim's, at once.
func (n *Namer) Kept(points []route.Point) []route.Name {
	if !lookedUp(points) {
		return make([]route.Name, len(points))
	}

	lists, _, _ := n.store.Lists()

	return n.names(points, lists)
}

var _ route.Peeker = (*Namer)(nil)

// Peek is Kept for a route that isn't about to be served, e.g. another
// of its file for a form: of the lists held, without logging the names,
// so that the route served is logged as it was. The lists kept on disk
// are read once, as for Kept, if no route asked for them before.
func (n *Namer) Peek(points []route.Point) []route.Name {
	names := make([]route.Name, len(points))
	if !lookedUp(points) {
		return names
	}

	lists, _, _ := n.store.Lists()
	if empty(lists) {
		return names
	}

	matched, _ := match(points, lists)
	for i, f := range matched {
		if f != nil {
			names[i] = nameOf(&f.fix)
		}
	}

	return names
}

// Names is a name for each of points, empty for one that is no fix of
// the sim's, and how long to wait before naming them again: 0 once this
// MSFS session's lists are whole, see Store, else throttle.MinRetry, for
// them to come. While MSFS is connected without any whole lists, it
// waits for them first, up to listWait, or until ctx is done; else it
// answers at once, with the lists kept, if any. Points looked up in
// nothing, e.g. towns alone, wait for nothing.
func (n *Namer) Names(_, ctx context.Context, points []route.Point) ([]route.Name, time.Duration) {
	if !lookedUp(points) {
		return make([]route.Name, len(points)), 0
	}

	lists, whole := n.lists(ctx)
	names := n.names(points, lists)

	if whole || ctx.Err() != nil {
		return names, 0
	}

	return names, throttle.MinRetry
}

// lookedUp reports whether any of points is looked for, see lookupOf.
func lookedUp(points []route.Point) bool {
	return slices.ContainsFunc(points, func(p route.Point) bool {
		_, ok := lookupOf(&p)

		return ok
	})
}

// empty reports whether lists hold no fix.
func empty(lists [Kinds]*Index) bool {
	return !slices.ContainsFunc(lists[:], func(x *Index) bool { return x.Len() > 0 })
}

// Near tells, for each of points that is looked for, see lookupOf, the
// sim's fix of the kinds it is looked for as nearest to it within
// route.NearM, e.g. `nearest sim waypoint "UMVEG" 1.2 km away`, else that
// there is none; "" for a point not looked for, and all without the
// sim's lists. It is for the log of the points left without a name, to
// tune the radii by.
func (n *Namer) Near(points []route.Point) []string {
	out := make([]string, len(points))

	lists, _, _ := n.store.Lists()
	if empty(lists) {
		return out
	}

	for i := range points {
		look, ok := lookupOf(&points[i])
		if !ok {
			continue
		}

		var (
			best  *found
			names []string
		)

		for _, kind := range look.kinds {
			names = append(names, kind.String())

			// A VOR's or NDB's twin among the waypoints is left out, as
			// naming leaves it out, see twinOf: the log tells the VOR.
			var keep func(*Fix) bool
			if kind == Waypoint {
				keep = func(w *Fix) bool { return !twinOf(w, lists) }
			}

			f, m, near := lists[kind].NearestOf(points[i].Lat, points[i].Lon, route.NearM, keep)
			if near && (best == nil || m < best.m) {
				best = &found{fix: f, m: m}
			}
		}

		if best == nil {
			out[i] = fmt.Sprintf(
				"no sim %s within %s",
				orList(names),
				position.DistanceText(route.NearM),
			)

			continue
		}

		out[i] = fmt.Sprintf("nearest sim %s %q %s away", best.fix.Kind(), best.fix.Ident(),
			position.DistanceText(best.m))
	}

	return out
}

// lists are the store's lists, and whether they are the ones to name
// by for good: whole ones of this MSFS session's, see Store.Ended. Until
// they are, those kept go meanwhile, which may differ, e.g. after an
// update of MSFS's data, and the points are named anew once a minute,
// so that MSFS's name them once they came, also MSFS started after the
// route was named; while MSFS is connected without any, it waits for
// them, up to n.wait, or until ctx is done.
func (n *Namer) lists(ctx context.Context) ([Kinds]*Index, bool) {
	timer := time.NewTimer(n.wait)
	defer timer.Stop()

	for {
		changed := n.store.Changed()

		lists, whole, sims := n.store.Lists()
		connected := n.connected != nil && n.connected()

		switch {
		case sims:
			return lists, true
		case !connected, whole:
			return lists, false
		}

		select {
		case <-changed:
		case <-timer.C:
			return lists, false
		case <-ctx.Done():
			return lists, false
		}
	}
}

// names are the names of points by lists, see match, logged unless the
// same lines were logged last: also the same names anew once what they
// say of a fix changed, e.g. a VOR's frequency, which the sim's lists
// have, after the lists kept, which don't.
func (n *Namer) names(points []route.Point, lists [Kinds]*Index) []route.Name {
	if empty(lists) {
		if n.none.Changed("none") {
			n.log.Printf("route: names from the sim's waypoints, VORs and NDBs: MSFS hasn't " +
				"given them yet, which it does once SkyDemonConnect connects")
		}

		return make([]route.Name, len(points))
	}

	n.none.Changed("")

	matched, twins := match(points, lists)
	names := make([]route.Name, len(points))

	for i, f := range matched {
		if f != nil {
			names[i] = nameOf(&f.fix)
		}
	}

	lines := logLines(points, matched, twins)

	n.mu.Lock()
	same := slices.Equal(lines, n.said)
	n.said = lines
	n.mu.Unlock()

	if !same {
		for _, line := range lines {
			n.log.Print(line)
		}
	}

	return names
}

// logLines are the lines that log the points named by the fixes matched,
// what each is and how far it was, and how many, and the waypoints left
// out as twins.
func logLines(points []route.Point, matched []*found, twins []*Fix) []string {
	var (
		lines []string
		named int
	)

	for i, f := range matched {
		if twins[i] != nil {
			lines = append(lines, fmt.Sprintf("route: point %d (%s): the sim's waypoint %q is "+
				"the twin of its VOR or NDB, left out", i+1, points[i].Type, twins[i].Ident()))
		}

		if f == nil {
			continue
		}

		named++

		region := ""
		if r := f.fix.Region(); r != "" {
			region = " (" + r + ")"
		}

		radio := f.fix.Radio()
		if radio != "" {
			radio = ", " + radio
		}

		lines = append(
			lines,
			fmt.Sprintf("route: point %d (%s) is the sim's %s %q%s%s, %.0f m away",
				i+1, points[i].Type, f.fix.Station(), f.fix.Ident(), region, radio, f.m),
		)
	}

	if named > 0 {
		lines = append(lines, fmt.Sprintf("route: names of %d of %d points from the sim's "+
			"waypoints, VORs and NDBs", named, len(points)))
	}

	return lines
}

// orList is words joined by commas and a last "or", e.g. "waypoint, VOR
// or NDB".
func orList(words []string) string {
	switch len(words) {
	case 0:
		return ""
	case 1:
		return words[0]
	}

	return strings.Join(words[:len(words)-1], ", ") + " or " + words[len(words)-1]
}

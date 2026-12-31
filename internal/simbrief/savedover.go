package simbrief

import (
	"bytes"
	"path/filepath"
	"slices"
	"strings"

	"github.com/saschagrunert/skydemon-connect/internal/fileio"
	"github.com/saschagrunert/skydemon-connect/internal/flightplan"
)

// A pilot may import a plan while SkyDemon still has FileName open, with
// a route of before: saving it there puts that route over the plan, see
// Writer.SavedOver.

// before is what FileName held before an import wrote a plan there.
type before struct {
	// Points are the positions of the plan's points, as recorded.Ends, see
	// shortened, and Routes the routes of before, newest first, also those
	// of another plan between the plan's own ends, see recorded.older.
	Points []string `json:"points"`
	Routes []former `json:"routes"`
}

// former is a route of before, the first of its file.
type former struct {
	// SHA256 is of the file as it was, and Name and Points are the
	// route's, as recorded.Name, "" where neither the import nor the
	// record knew it, and before.Points.
	SHA256 string   `json:"sha256"`
	Name   string   `json:"name,omitempty"`
	Points []string `json:"points"`
}

const (
	// maxFormers is how many routes of before the record keeps: those of
	// plans imported in a row while SkyDemon has the first one open.
	maxFormers = 4
	// maxPoints is how many points it keeps of a route, see shortened: more
	// than nearly any plan has, as two plans may differ in the last few
	// alone, and fewer than fill maxRecordFile.
	maxPoints = 100
)

// before is what p is to replace in the file at path, r the record before,
// nil for nothing.
func (r record) before(path string, p *Plan) *before {
	routes := r.formersOf(path, p)
	if len(routes) == 0 {
		return nil
	}

	return &before{Points: pointsOf(p), Routes: routes}
}

// pointsOf are the positions of p's points, see before.Points.
func pointsOf(p *Plan) []string {
	points := make([]string, 0, len(p.Points))

	for _, pt := range p.Points {
		points = append(points, flightplan.Position(pt.Lat, pt.Lon))
	}

	return shortened(points)
}

// positionsOf are the positions of route's points, see before.Points.
func positionsOf(route *flightplan.Route) []string {
	positions := make([]string, 0, len(route.Points))

	for _, pt := range route.Points {
		positions = append(positions, flightplan.Position(pt.Lat, pt.Lon))
	}

	return shortened(positions)
}

// formers are the routes of before e's plan, see before.Routes.
func (e *recorded) formers() []former {
	if e.Before == nil {
		return nil
	}

	return e.Before.Routes
}

// formersOf are before's routes: the one in the file now, but where it is
// p's own already, as the plan is imported again, see owns, then those of
// before that one, which SkyDemon may still have open only while the file
// is as the import wrote it.
func (r record) formersOf(path string, p *Plan) []former {
	b, err := fileio.ReadRegularFileAtMost(path, maxOwnFile)
	if err != nil {
		return nil
	}

	var earlier []former

	entry, _ := r.entryOf(path)
	if entry.SHA256 == sum(b) {
		earlier = entry.formers()
	}

	routes := routesIn(b)
	if len(routes) == 0 {
		return earlier
	}

	points := routes[0].Points
	now := former{SHA256: sum(b), Points: positionsOf(&routes[0])}

	if entry.owns(&routes[0], now.Points, p) {
		return earlier
	}

	from, dest := r.endCode(path, &points[0]), r.endCode(path, &points[len(points)-1])
	if from != "" && dest != "" {
		now.Name = from + "-" + dest
	}

	all := append([]former{now}, earlier...)

	return all[:min(len(all), maxFormers)]
}

// owns reports whether route, by points as recorded, in the file of e, is
// p's own: between its ends, and by no other points, or p itself, changed
// by the pilot, not a plan of before it, see older.
func (e *recorded) owns(route *flightplan.Route, points []string, p *Plan) bool {
	if !joins(route, endsOf(p)) {
		return false
	}

	same := e.Plan != "" && e.Plan == planKey(p) && !e.older(route)

	return same || len(without(points, pointsOf(p))) == 0
}

// shortened is the first of a route's positions and its last, maxPoints at
// most.
func shortened(positions []string) []string {
	if len(positions) <= maxPoints {
		return positions
	}

	return append(slices.Clone(positions[:maxPoints-1]), positions[len(positions)-1])
}

// routesIn are the routes of the .flightplan b, nil for one that can't be
// read.
func routesIn(b []byte) []flightplan.Route {
	routes, _, err := flightplan.ParseRoutes(bytes.NewReader(b), nil)
	if err != nil {
		return nil
	}

	return routes
}

// bothEnds is how many ends a route has, see recorded.Ends.
const bothEnds = 2

// joins reports whether route starts and ends at ends, see near.
func joins(route *flightplan.Route, ends []string) bool {
	return len(ends) == bothEnds && near(&route.Points[0], ends[0]) &&
		near(&route.Points[len(route.Points)-1], ends[1])
}

// passes reports whether route has a point at the position at, see near.
func passes(route *flightplan.Route, at string) bool {
	return slices.ContainsFunc(route.Points, func(pt flightplan.Point) bool {
		return near(&pt, at)
	})
}

// without are those of positions at none of others, see near.
func without(positions, others []string) []string {
	return slices.DeleteFunc(slices.Clone(positions), func(at string) bool {
		return slices.ContainsFunc(others, func(other string) bool { return alike(at, other) })
	})
}

// alike reports whether the positions a and b recorded are one place, see
// near.
func alike(a, b string) bool {
	lat, lon, err := flightplan.ParsePosition(a)

	return err == nil && near(&flightplan.Point{Lat: lat, Lon: lon}, b)
}

// ends are where f starts and ends, as recorded.Ends, nil without points.
func (f *former) ends() []string {
	if len(f.Points) == 0 {
		return nil
	}

	return []string{f.Points[0], f.Points[len(f.Points)-1]}
}

// isIn reports whether b, what plan's file holds now, is the route f of
// before again, not the plan: certainly so as it was, and saved anew where
// its first route goes from and to the same places, none of the file's
// from and to the plan's, and nowhere the plan alone went. Where a change
// of the plan may end up between those places too, see turnsInto, it must
// also go by all points f alone had. So neither the plan changed or
// extended nor another route in its file is.
func (f *former) isIn(b []byte, plan *recorded) bool {
	routes, ends := routesIn(b), f.ends()
	if len(routes) == 0 || !joins(&routes[0], ends) || joins(&routes[0], plan.Ends) {
		return false
	}

	if sum(b) == f.SHA256 {
		return true
	}

	planned := without(plan.Before.Points, f.Points)
	if len(planned) == 0 || slices.ContainsFunc(routes, func(r flightplan.Route) bool {
		return joins(&r, plan.Ends) || slices.ContainsFunc(planned, func(at string) bool {
			return passes(&r, at)
		})
	}) {
		return false
	}

	own := without(f.Points, slices.Concat(plan.Before.Points, ends))

	return !turnsInto(plan.Ends, ends) || len(own) > 0 &&
		!slices.ContainsFunc(own, func(at string) bool { return !passes(&routes[0], at) })
}

// turnsInto reports whether a route between ends becomes one between
// others as the pilot moves its start or its destination alone, e.g. for
// another airfield to fly to from home, or turns it round.
func turnsInto(ends, others []string) bool {
	if len(ends) != bothEnds || len(others) != bothEnds {
		return true
	}

	return alike(ends[0], others[0]) || alike(ends[1], others[1]) ||
		alike(ends[0], others[1]) && alike(ends[1], others[0])
}

// SavedOver is the name of the plan, e.g. "EDDK-EDLN", over which SkyDemon
// saved a route the file at path, FileName, held before the import, see
// former.isIn, by the record at recordPath, or by this writer's last save:
// "" where the plan is there, or anything not certain to be such a route.
// It waits for a Save that runs.
func (w *Writer) SavedOver(path, recordPath string) string {
	if !strings.EqualFold(filepath.Base(path), FileName) {
		return ""
	}

	w.mu.Lock()
	defer w.mu.Unlock()

	name, _ := w.savedOver(path, readRecord(recordPath))

	return name
}

// savedOver is SavedOver by the record r, with the file's SHA-256, with mu
// held.
func (w *Writer) savedOver(path string, r record) (string, string) {
	entry, ok := w.latest(r, path).entryOf(path)
	if !ok || entry.Before == nil {
		return "", ""
	}

	b, err := fileio.ReadRegularFileAtMost(path, maxOwnFile)
	if err != nil || sum(b) == entry.SHA256 || !slices.ContainsFunc(entry.Before.Routes,
		func(f former) bool { return f.isIn(b, &entry) }) {
		return "", ""
	}

	return entry.Name, sum(b)
}

// OldRoute reports whether FileName in SkyDemon's routes folder dir holds
// a route of before the import, see SavedOver, then whether KeepChanges
// has a copy of just that already, the same byte for byte: replacing it
// loses nothing.
func (w *Writer) OldRoute(dir, recordPath string) (bool, bool) {
	w.mu.Lock()
	defer w.mu.Unlock()

	r := readRecord(recordPath)

	name, now := w.savedOver(filepath.Join(dir, FileName), r)
	if name == "" {
		return false, false
	}

	return true, slices.ContainsFunc(r.Files, func(e recorded) bool {
		return e.SHA256 == now && !strings.EqualFold(filepath.Base(e.Path), FileName) &&
			r.matches(e.Path)
	})
}

// latest is r with the file at path as this writer saved it last, if it
// did, also where that couldn't be recorded.
func (w *Writer) latest(r record, path string) record {
	if !fileio.SamePath(w.last.Path, path) {
		return r
	}

	return r.with(w.last)
}

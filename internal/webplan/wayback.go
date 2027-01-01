package webplan

import (
	"bytes"
	"errors"
	"fmt"
	"reflect"
	"regexp"
	"slices"
	"strings"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/flightplan"
	"github.com/saschagrunert/skydemon-connect/internal/prose"
)

// The rest of a route's element that a way back has otherwise.
const (
	startAttr     = "Start"
	startTypeAttr = "StartType"
	toAttr        = "To"
	toTypeAttr    = "ToType"
	timeAttr      = "Time"
)

// The next flight level of the other direction is otherWayFt away, up to
// highFt: those above are farther apart.
const (
	otherWayFt = 1000
	highFt     = 41000
	// highVFRFt is where a VFR flight needs more than below it: most
	// countries' airspace C, a clearance, and oxygen.
	highVFRFt = 10000
)

// Words of a mark.
const (
	markUp        = "up"
	markDown      = "down"
	markCheck     = "check"
	markFeet      = "feet"
	markSID       = "sid"
	markSTAR      = "star"
	markAlternate = "alternate"
	markDirect    = "direct"
	markChanged   = "changed"
	markPasted    = "pasted"
)

// markRE is what tells a way back, a direct line, a changed or a pasted route this
// page made, behind the root's end: SkyDemon never gets it, see unmarked.
var markRE = regexp.MustCompile(
	`^\s*<!-- SkyDemonConnect: (?:way back((?: [a-z]+)*)|(direct line)|(changed route)|pasted route) -->`,
)

// back is what is told of a way back the page made, nil for any other route.
type back struct{ Words []string }

func (b *back) has(word string) bool { return b != nil && slices.Contains(b.Words, word) }

// mark is what the page notes of a file it made, the zero one for any other.
type mark struct {
	// Back is what is told of a way back, nil for any other route.
	Back *back
	// Direct is whether it is a direct line, see quick, Changed whether it is a
	// route changed here, see reroute, and Pasted whether it is made of a text, see
	// paste: also the way back of one.
	Direct, Changed, Pasted bool
}

// way is what m says of a route in a way back's mark, and alone as text, "" for
// one of the pilot's own.
func (m *mark) way() (string, string) {
	switch {
	case m.Direct:
		return markDirect, markDirectLine
	case m.Changed:
		return markChanged, markChangedRoute
	case m.Pasted:
		return markPasted, markPastedRoute
	}

	return "", ""
}

// readMark reads d's mark, and where it ends.
func (d *document) readMark() (mark, int) {
	found := markRE.FindSubmatch(d.text[d.root.To:])
	if found == nil {
		return mark{}, d.root.To
	}

	end := d.root.To + len(found[0])
	if found[1] == nil {
		isDirect, isChanged := found[2] != nil, found[3] != nil

		return mark{
			Back: nil, Direct: isDirect, Changed: isChanged, Pasted: !isDirect && !isChanged,
		}, end
	}

	b := &back{Words: strings.Fields(string(found[1]))}

	return mark{
		Back: b, Direct: b.has(markDirect), Changed: b.has(markChanged),
		Pasted: b.has(markPasted),
	}, end
}

// marked is data, a .flightplan, with text as its mark, in the place of one it
// has.
func marked(data []byte, text string) ([]byte, error) {
	d, err := readDocument(data)
	if err != nil {
		return nil, err
	}

	_, end := d.readMark()

	return d.with([]edit{{From: d.root.To, To: end, Text: text}})
}

// unmarked is data without its mark.
func unmarked(data []byte) ([]byte, error) { return marked(data, "") }

// wayBack answers wayBack: the route as picked the other way around.
func (p *Planner) wayBack(arg WayBackArg) (WayBackFile, []byte, error) {
	picked, err := p.pickOf(arg.Flight, arg.Picks, nil)
	if err != nil {
		return WayBackFile{}, nil, err
	}

	off, err := picked.leavesBack(arg.Departure)
	if err != nil {
		return WayBackFile{}, nil, err
	}

	data, err := picked.reversed(off, p.lineBack(picked))
	if err != nil {
		return WayBackFile{}, nil,
			about(picked.Route.File.Head.Name, problem(ProblemChanged, err.Error()))
	}

	return WayBackFile{Name: picked.backName()}, data, nil
}

// leavesBack is when k's way back leaves where k does at departure, in ms:
// half an hour after it lands in still air. It is the zero time without one,
// or where nobody knows how long k takes.
func (k *pick) leavesBack(departure *int64) (time.Time, error) {
	if departure == nil || k.Craft == nil {
		return time.Time{}, nil
	}

	one, err := sumsOf(k)
	if err != nil || one.Flown == nil {
		return time.Time{}, err
	}

	took := time.Duration(one.Minutes) * time.Minute

	return roundedUp(time.UnixMilli(*departure).Add(took + turnround)).UTC(), nil
}

// backName is what the file of the way back is called.
func (k *pick) backName() string {
	title := k.Route.title(&k.Flight.Head)

	last := k.Route.File.madeName(title)
	if k.Route.simulatorOnly() {
		last += " " + simOnly
	}

	head := &k.Flight.Head
	if head.From.Coded && head.To.Coded {
		return fileName(head.To.ID+"-"+head.From.ID, last, routeExt)
	}

	return fileName(title+" back", last, routeExt)
}

// turning is k's route as picked, with the file's own aircraft and what goes
// with it: another one is picked for the way back, too, as for all of a trip.
func (k *pick) turning() *wanted {
	was := k.Route.Route
	out := &wanted{Route: k.asRoute(), Craft: nil, Alone: k.Route.File.Head.Routes > 1}
	out.Route.Aircraft, out.Route.Loads = was.Aircraft, was.Loads

	if k.otherCraft() {
		out.Route.CruiseProfile = was.CruiseProfile
	}

	return out
}

// reversed is k's file with its route alone in it, the other way around: at
// lineFt, see lineBack, or for 0 at the altitudes of the way there.
func (k *pick) reversed(off time.Time, lineFt int) ([]byte, error) {
	r, w := k.Route, k.turning()

	data, err := r.rewrite(w)
	if err != nil {
		return nil, err
	}

	doc, err := readDocument(data)
	if err != nil {
		return nil, err
	}

	was := w.Route
	want, moved := k.otherWay(was, lineFt)

	c := &change{doc: doc, route: doc.route(w.number(r)), edits: nil}
	if c.route == nil || len(legs(c.route)) != len(want.Points)-1 {
		return nil, errNoRoute
	}

	c.turn(was, want)
	alternates := c.route.all(alternateElement)
	c.remove(alternates)
	c.leave(off)

	_, end := doc.readMark()
	c.edits = append(c.edits, edit{
		From: doc.root.To, To: end,
		Text: "\n<!-- SkyDemonConnect: way back" + k.markOf(moved, len(alternates) > 0) + " -->",
	})

	out, err := doc.with(c.edits)
	if err != nil {
		return nil, err
	}

	want.Departure = off

	return out, r.readsAs(out, want)
}

// markOf are the words of the mark.
func (k *pick) markOf(moved string, hasAlternate bool) string {
	var words []string

	if way, _ := k.Route.File.way(); way != "" {
		words = append(words, way)
	}

	if moved != "" {
		words = append(words, moved)
	}

	if plan := k.Route.File.SimBrief; plan != nil {
		if plan.Procedures.SID != "" {
			words = append(words, markSID)
		}

		if plan.Procedures.STAR != "" {
			words = append(words, markSTAR)
		}
	}

	if hasAlternate {
		words = append(words, markAlternate)
	}

	if len(words) == 0 {
		return ""
	}

	return " " + strings.Join(words, " ")
}

// byOtherWay is by how much the flight levels of was move for the other
// direction, and the mark's word for that: whatever a country has fly at
// which, each leg is flown in just the other direction. They go up, never
// nearer to the ground, but where the aircraft doesn't get there, or VFR
// needs more there.
func (k *pick) byOtherWay(was *flightplan.Route) (int, string) {
	highest, lowest := 0, flightplan.MaxLevelFt

	for _, p := range was.Points[1:] {
		if p.FlightLevel {
			highest, lowest = max(highest, p.LevelFt), min(lowest, p.LevelFt)
		}
	}

	switch {
	case highest == 0 && k.isHigh(was):
		return 0, markFeet
	case highest == 0:
		return 0, ""
	case highest+otherWayFt <= k.mostBack(was.VFR && highest <= highVFRFt):
		return otherWayFt, markUp
	case highest <= highFt && lowest-otherWayFt >= firstFlightLevelFt:
		return -otherWayFt, markDown
	}

	return 0, markCheck
}

// isHigh reports whether a leg of was is where the rule of directions counts
// at any airfield of k: more than 3,000 ft above the ground there.
func (k *pick) isHigh(was *flightplan.Route) bool {
	const freeFt = 3000

	from, to := elevations(k.Flight)

	return slices.ContainsFunc(was.Points, func(p flightplan.Point) bool {
		return p.LevelFt > max(from, to)+freeFt
	})
}

// mostBack is the highest flight level of k's way back, in ft: that of the
// aircraft flown, or, with isLowVFR, below what VFR needs more for.
func (k *pick) mostBack(isLowVFR bool) int {
	most := highFt
	if k.Craft != nil && k.Craft.Plane.Flown.CeilingFt > 0 {
		most = min(most, k.Craft.Plane.Flown.CeilingFt)
	}

	if isLowVFR {
		most = min(most, highVFRFt)
	}

	return most
}

// otherWay is was the other way around, its flight levels those of the other
// direction, see byOtherWay, and the mark's word for these. With lineFt it is
// all at that altitude, which is the other direction's, see lineBack.
func (k *pick) otherWay(was *flightplan.Route, lineFt int) (*flightplan.Route, string) {
	out := *was
	n := len(was.Points)
	out.Points, out.Alternates, out.AlternatesLost = slices.Clone(was.Points), nil, 0
	slices.Reverse(out.Points)

	if lineFt > 0 {
		out.LevelFt, out.FlightLevel = lineFt, false

		for i := range out.Points {
			here := &out.Points[i]
			here.LevelFt, here.FlightLevel, here.LevelAtEnd = lineFt, false, false
		}

		// A route begins at no altitude.
		out.Points[0].LevelFt = 0

		return &out, ""
	}

	higherFt, moved := k.byOtherWay(was)

	// Not as in was: a leg without an altitude there has that of the leg
	// before it, which is behind it now.
	levels, units := k.levels()
	if !hasLevel(k.Route) && k.LevelFt == 0 {
		levels = make([]int, n-1)
	}

	atPoints := k.Route.File.SimBrief != nil
	start := &out.Points[0]
	start.LevelFt, start.FlightLevel, start.LevelAtEnd = 0, false, false

	for i := range n - 1 {
		// The leg to the point is the one on from it there.
		here, leg := &out.Points[i+1], n-2-i //nolint:mnd // the last leg first
		here.FlightLevel = units[leg] == LevelFlightLevel
		here.LevelFt = moveLevel(levels[leg], here.FlightLevel, higherFt)
		// What changed before a point now changes behind it.
		here.LevelAtEnd = i > 0 && levels[leg+1] != levels[leg] &&
			(atPoints || !was.Points[leg+2].LevelAtEnd)
	}

	// One that no leg is flown at may be too low to be moved as they are.
	out.LevelFt = moveLevel(was.LevelFt, was.FlightLevel, higherFt)
	if atPoints {
		// SimBrief has the altitude it begins at as the route's own.
		out.LevelFt, out.FlightLevel = out.Points[1].LevelFt, out.Points[1].FlightLevel
	}

	return &out, moved
}

// moveLevel is a flight level moved by so many ft, where there is one, and
// any other altitude as it is.
func moveLevel(ft int, isFL bool, by int) int {
	if to := ft + by; isFL && to > 0 && to <= flightplan.MaxLevelFt {
		return to
	}

	return ft
}

// turn has c's route begin at its end: each leg's element stays with its
// way, and so with what else SkyDemon has of it.
func (c *change) turn(was, want *flightplan.Route) {
	all := legs(c.route)
	n := len(all)

	if want.LevelFt != was.LevelFt || want.FlightLevel != was.FlightLevel {
		level := flightplan.LevelAttr(want.LevelFt, want.FlightLevel)
		c.set(c.route, levelAttr, level, startTypeAttr)
	}

	last := all[n-1]
	c.set(c.route, startAttr, last.value(toAttr), "")
	c.kind(c.route, startTypeAttr, last.value(toTypeAttr), startAttr)

	for i, place := range all {
		from := all[n-1-i]

		point, typ := c.route.value(startAttr), c.route.value(startTypeAttr)
		if n-1-i > 0 {
			point, typ = all[n-2-i].value(toAttr), all[n-2-i].value(toTypeAttr)
		}

		one := &change{doc: c.doc, route: c.route, edits: nil}
		one.set(from, toAttr, point, "")
		one.kind(from, toTypeAttr, typ, toAttr)
		one.leg(from, want, &want.Points[i+1])

		c.edits = append(c.edits, edit{
			From: place.From, To: place.To, Text: c.doc.changed(from, one.edits),
		})
	}
}

// kind sets the attribute of the name to what a point is, or takes it out
// where that isn't said.
func (c *change) kind(elem *element, name, value, after string) {
	if value == "" {
		c.drop(elem, name)

		return
	}

	c.set(elem, name, value, after)
}

// drop takes elem's attribute of the name out, with the space before it.
func (c *change) drop(elem *element, name string) {
	if a := elem.attr(name); a != nil {
		c.edits = append(c.edits, edit{From: a.Start - 1, To: a.To + 1, Text: ""})
	}
}

// changed is the text of elem with edits made in it.
func (d *document) changed(elem *element, edits []edit) string {
	slices.SortStableFunc(edits, func(a, b edit) int { return a.From - b.From })

	var b strings.Builder

	done := elem.From
	for _, one := range edits {
		b.Write(d.text[done:one.From])
		b.WriteString(one.Text)
		done = one.To
	}

	b.Write(d.text[done:elem.To])

	return b.String()
}

// leave has c's route leave at off, or at no time.
func (c *change) leave(off time.Time) {
	if off.IsZero() {
		c.drop(c.route, timeAttr)

		return
	}

	c.set(c.route, timeAttr, flightplan.TimeAttr(off), "Rules")
}

// readsAs is an error where out, made of r's file with its route alone in it,
// isn't want when it is read again.
func (r *planned) readsAs(out []byte, want *flightplan.Route) error {
	routes, skipped, err := flightplan.ParseRoutes(bytes.NewReader(out), r.folder())
	if err != nil || len(skipped) > 0 || len(routes) != 1 {
		return fmt.Errorf("read again: %w", errors.Join(append(skipped, err, errNotAsAsked)...))
	}

	if !reflect.DeepEqual(pickedOf(&routes[0]), pickedOf(want)) {
		return errNotAsAsked
	}

	return nil
}

// backNote tells what r, a way back the page made, has otherwise than the
// way there: as it was added, so also with another altitude picked since.
func (r *planned) backNote() []told {
	b := r.File.Back
	if b == nil {
		return nil
	}

	var left []string

	for _, one := range []struct{ word, name string }{
		{markSID, "SID"}, {markSTAR, "STAR"}, {markAlternate, "alternate"},
	} {
		if b.has(one.word) {
			left = append(left, one.name)
		}
	}

	without := ""
	if len(left) > 0 {
		without = ", without its " + prose.Listed(left)
	}

	text, check := "", false

	switch {
	case b.has(markUp):
		text = "Added FL10 higher than the way there, for the other direction" + without + "."
	case b.has(markDown):
		text = "Added FL10 lower than the way there, for the other direction" + without +
			": check it against the ground."
		check = true
	case b.has(markCheck):
		text = "Added at the flight levels of the way there" + without +
			": those for the other direction are too high or too low."
		check = true
	case b.has(markFeet):
		text = "Added at the altitudes of the way there" + without +
			": check that they suit this direction."
	case len(left) > 0:
		text = "Added without the " + prose.Listed(left) + " of the way there."
	}

	return noted("", NoteWayBack, text, check)
}

// tellLoads has f, a way back the page made, tell where the way there has
// other loads by now, as one put right in SkyDemon has: f keeps its own.
func (p *Planner) tellLoads(f *flight) {
	made := f.Routes[0]

	var there []*planned

	for _, o := range p.flights {
		if f.isMade() && !o.isMade() && o.goesBack(f) {
			there = append(there, o.Routes...)
		}
	}

	if len(there) == 0 || slices.ContainsFunc(there, func(r *planned) bool {
		return slices.Equal(r.Route.Loads, made.Route.Loads)
	}) {
		return
	}

	made.Notes = append(made.Notes, noted("", NoteWayBack, "The way there has other people, "+
		"baggage or fuel by now. To have them here, too, close this flight and add it again.",
		true)...)
}

// goesBack reports whether next leads from f's end to its start, as a way
// back of it does: also a SimBrief plan or a file made of one.
func (f *flight) goesBack(next *flight) bool {
	a, b := f.Routes[0], next.Routes[0]

	return a.simulatorOnly() == b.simulatorOnly() && near(a.end(), b.start()) &&
		near(b.end(), a.start())
}

// offersBack reports whether a way back of f can be the next flight: where
// its trip ends at its end, or it has none.
func (p *Planner) offersBack(f *flight) bool {
	r := f.Routes[0]
	if f.isMade() || near(r.start(), r.end()) || slices.ContainsFunc(p.flights, f.goesBack) {
		return false
	}

	for i := range p.trips {
		if !slices.Contains(p.trips[i].Head.Flights, f.Head.ID) {
			continue
		}

		last := p.trips[i].Stops[len(p.trips[i].Stops)-1]

		return near(last.Route.end(), r.end())
	}

	return true
}

// waysBack are p's flights that are ways back the page made of others open,
// and these: one whose way there was closed is as any.
func (p *Planner) waysBack() ([]*flight, []*flight) {
	var backs, others []*flight

	for _, f := range p.flights {
		if f.isMade() && slices.ContainsFunc(p.flights, func(o *flight) bool {
			return !o.isMade() && o.goesBack(f)
		}) {
			backs = append(backs, f)
		} else {
			others = append(others, f)
		}
	}

	return backs, others
}

// goingBack are trips with those of backs that go on from their ends, and after
// them the ways there and back of the others in none.
func goingBack(trips []journey, others, backs []*flight, taken map[*flight]bool) []journey {
	for i := range trips {
		trips[i] = journeyOf(withBacks(trips[i].Stops, backs, taken))
	}

	for _, f := range others {
		if taken[f] {
			continue
		}

		stops := withBacks([]stop{{Flight: f, Route: f.Routes[0]}}, backs, taken)
		if len(stops) >= minTrip {
			trips = append(trips, journeyOf(stops))
		}
	}

	return trips
}

// withBacks are stops with those of backs that go on from their end, each of
// a flight among them: it is taken then.
func withBacks(stops []stop, backs []*flight, taken map[*flight]bool) []stop {
	for {
		next := stops[len(stops)-1].Flight.next(backs, func(back *flight) bool {
			return !taken[back] && slices.ContainsFunc(stops, func(s stop) bool {
				return !s.Flight.isMade() && s.Flight.goesBack(back)
			})
		})
		if next == nil {
			return stops
		}

		stops, taken[next] = append(stops, stop{Flight: next, Route: next.Routes[0]}), true
	}
}

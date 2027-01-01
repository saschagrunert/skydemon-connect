package webplan

import (
	"fmt"
	"regexp"
	"slices"
	"strconv"
	"strings"

	"github.com/saschagrunert/skydemon-connect/internal/flightplan"
	"github.com/saschagrunert/skydemon-connect/internal/route"
)

// A changed route is one of the pilot's that goes by other points or at other
// altitudes, as he says in the list of its legs. Its ends stay, so it is another
// route of the same flight, beside the one it is of. It is a file for open, as a
// way back is, with all else of the pilot's file in it. Nobody looked at the
// airspace on its way, which a note says.

// markChangedRoute is behind the root's end of a changed route, see markRE.
const markChangedRoute = "\n<!-- SkyDemonConnect: changed route -->"

// changedName is behind the title in the name of a changed route's file, so that
// it never takes the place of the pilot's own, and changedRE tells a title that
// has it, e.g. of the second one of a flight.
const changedName = "changed"

var changedRE = regexp.MustCompile(` changed(?: \d+)?$`)

// legElement is a leg of SkyDemon's, as flightplan writes one.
const legElement = "RhumbLineRoute"

// sketch answers sketch.
func (p *Planner) sketch(arg RerouteArg) (Sketch, error) {
	picked, err := p.pickOf(arg.Flight, arg.Picks, nil)
	if err != nil {
		return Sketch{}, err
	}

	own := p.routePoints(picked)
	if len(arg.Points) == 0 {
		return p.sketchOf(picked, own, own)
	}

	made, data, err := p.reroute(arg)
	if err != nil {
		return Sketch{}, err
	}

	// As open and regroup have it, but beside what is open.
	f, err := readFile(made.Name, data)
	if err != nil {
		return Sketch{}, err
	}

	all := p.crafts()

	f.Routes = f.routes(all)
	if len(f.Routes) != 1 {
		return Sketch{}, problem(ProblemInternal, "no changed route")
	}

	changed := &flight{Routes: f.Routes}
	p.finish(changed, once(all))

	return p.sketchOf(changed.pick(Picks{
		Altitude: AltitudePlanned, Power: picked.Taken.Power, Route: "",
		Aircraft: picked.Taken.Aircraft, Loads: picked.Taken.Loads,
	}), arg.Points, own)
}

// sketchOf is picked, a route of points, and whether it is own, the one they are of.
func (p *Planner) sketchOf(picked *pick, points, own []RoutePoint) (Sketch, error) {
	s, err := sumsOf(picked)
	if err != nil {
		return Sketch{}, err
	}

	now := p.routePoints(picked)
	for i := range now {
		now[i].Own = points[i].Own
	}

	out := Sketch{
		Points: now, NM: picked.Route.Head.NM, Minutes: nil, Trip: nil,
		Same: slices.EqualFunc(now, own, func(a, b RoutePoint) bool {
			return a.Own != nil && *a.Own == *b.Own && a.LevelFt == b.LevelFt &&
				a.FlightLevel == b.FlightLevel
		}),
	}
	if s.Flown != nil {
		out.Minutes, out.Trip = &s.Minutes, &s.Trip
	}

	return out, nil
}

// routePoints are the points of picked's route at its altitudes, 0 for a route
// without any.
func (p *Planner) routePoints(picked *pick) []RoutePoint {
	r := picked.Route
	points, names := r.Route.Points, p.pointsOf(r)
	along, _ := r.lengths()
	levels, units := picked.levels()
	isLevel := hasLevel(r) || picked.LevelFt > 0

	out := make([]RoutePoint, len(points))
	for i := range points {
		name := &names[i]
		out[i] = RoutePoint{
			Own: &i, Lat: points[i].Lat, Lon: points[i].Lon, Kind: name.Kind,
			ID: name.ID, Coded: name.Coded, Name: name.Name,
			LevelFt: 0, FlightLevel: false, LevelAtEnd: false, NM: 0,
		}

		if i == 0 {
			continue
		}

		out[i].NM = tenth(along[i] - along[i-1])
		if isLevel {
			out[i].LevelFt, out[i].FlightLevel = levels[i-1], units[i-1] == LevelFlightLevel
			out[i].LevelAtEnd = points[i].LevelAtEnd && picked.LevelFt == 0
		}
	}

	return out
}

// reroute answers reroute: the route as picked by other points.
func (p *Planner) reroute(arg RerouteArg) (RerouteFile, []byte, error) {
	picked, err := p.pickOf(arg.Flight, arg.Picks, nil)
	if err != nil {
		return RerouteFile{}, nil, err
	}

	r := picked.Route

	why := r.unfit(arg.Points)
	if why != "" {
		return RerouteFile{}, nil, problem(ProblemBadCall, why)
	}

	data, err := picked.rerouted(arg.Points)
	if err != nil {
		return RerouteFile{}, nil,
			about(r.File.Head.Name, problem(ProblemChanged, err.Error()))
	}

	return RerouteFile{Name: p.changedName(picked)}, data, nil
}

// unfit is why r can't go by points, "" where it can: both of its ends stay, and
// each other point of its own is there once at most. A SimBrief plan is
// SimBrief's to change, with its airways and procedures.
func (r *planned) unfit(points []RoutePoint) string {
	last := len(r.Route.Points) - 1

	switch n := len(points); {
	case r.File.SimBrief != nil:
		return "a SimBrief plan"
	case n < minPoints, n > maxPoints:
		return strconv.Itoa(n) + " points"
	case points[0].Own == nil || *points[0].Own != 0,
		points[n-1].Own == nil || *points[n-1].Own != last:
		return "other ends"
	}

	if why := ownOnce(points, last); why != "" {
		return why
	}

	for i := range points {
		why := points[i].unfit()
		if why != "" {
			return why
		}
	}

	return ""
}

// ownOnce is which of points is of none of the route's, up to last, or there
// twice, "" for none.
func ownOnce(points []RoutePoint, last int) string {
	seen := make([]bool, last+1)

	for i := range points {
		own := points[i].Own
		if own == nil {
			continue
		}

		if *own < 0 || *own > last || seen[*own] {
			return fmt.Sprintf("point %d", *own)
		}

		seen[*own] = true
	}

	return ""
}

// unfit is why p can't be in a file of SkyDemon's, "" where it can.
func (p *RoutePoint) unfit() string {
	if p.LevelFt < 0 || p.LevelFt > flightplan.MaxLevelFt {
		return fmt.Sprintf("at %d ft", p.LevelFt)
	}

	if p.Own != nil {
		return ""
	}

	if typeOf(p.Kind) == "" {
		return "a point of the kind " + string(p.Kind)
	}

	// A position that SkyDemon's file can't have is none.
	_, _, err := flightplan.ParsePosition(flightplan.Position(p.Lat, p.Lon))
	if err != nil {
		return err.Error()
	}

	return ""
}

// typeOf is what SkyDemon calls a kind of point, "" for none it has, see
// pointKind.
func typeOf(kind PointKind) string {
	switch kind {
	case PointAerodrome:
		return route.TypeAerodrome
	case PointRadioAid:
		return route.TypeRadioAid
	case PointReportingPoint:
		return route.TypeReporting
	case PointTown:
		return route.TypeTown
	case PointUserWaypoint:
		return route.TypeUserWaypoint
	case PointWaypoint:
		return route.TypeUnknown
	}

	return ""
}

// filePoint is a point of the kind as flightplan reads it from the file it is put
// into, so as fine as that has its position.
func filePoint(lat, lon float64, kind PointKind) *flightplan.Point {
	lat, lon, _ = flightplan.ParsePosition(flightplan.Position(lat, lon))

	return &flightplan.Point{
		Lat: lat, Lon: lon, Type: typeOf(kind), Aerodrome: kind == PointAerodrome,
	}
}

// rerouted is k's file with its route alone in it, by points.
func (k *pick) rerouted(points []RoutePoint) ([]byte, error) {
	r, w := k.Route, k.turning()

	data, err := r.rewrite(w)
	if err != nil {
		return nil, err
	}

	doc, err := readDocument(data)
	if err != nil {
		return nil, err
	}

	c := &change{doc: doc, route: doc.route(w.number(r)), edits: nil}
	if c.route == nil || len(legs(c.route)) != len(w.Route.Points)-1 {
		return nil, errNoRoute
	}

	want := *w.Route
	want.Alternates = r.alternates(&want)
	want.Points = byPoints(w.Route, points)
	c.legsTo(&want, points)

	data, err = doc.with(c.edits)
	if err != nil {
		return nil, err
	}

	data, err = marked(data, markChangedRoute)
	if err != nil {
		return nil, err
	}

	return data, r.readsAs(data, &want)
}

// byPoints are the points of r as the pilot wants them. A leg without an
// altitude has that of the leg before, the first ones have the first there is,
// and all without one have the route's own.
func byPoints(r *flightplan.Route, points []RoutePoint) []flightplan.Point {
	level, isFL := r.LevelFt, r.FlightLevel

	first := slices.IndexFunc(points[1:], func(p RoutePoint) bool { return p.LevelFt > 0 })
	if first >= 0 {
		level, isFL = points[first+1].LevelFt, points[first+1].FlightLevel
	}

	out := make([]flightplan.Point, len(points))

	for i := range points {
		one := &points[i]
		if one.Own != nil {
			out[i] = r.Points[*one.Own]
		} else {
			out[i] = *filePoint(one.Lat, one.Lon, one.Kind)
		}

		if i == 0 {
			continue
		}

		if one.LevelFt > 0 {
			level, isFL = one.LevelFt, one.FlightLevel
		}

		out[i].LevelFt, out[i].LevelAtEnd = level, one.LevelAtEnd
		// SkyDemon has flight levels in whole hundreds of feet.
		out[i].FlightLevel = isFL && level%feetPerFlightLevel == 0
	}

	return out
}

// legsTo has c's route go by the points of want: each of its own keeps its
// element, and so all else SkyDemon has of it.
func (c *change) legsTo(want *flightplan.Route, points []RoutePoint) {
	all := legs(c.route)
	texts := make([]string, 0, len(points))

	for i := 1; i < len(points); i++ {
		point := &want.Points[i]

		if own := points[i].Own; own != nil {
			elem := all[*own-1]
			one := &change{doc: c.doc, route: c.route, edits: nil}
			one.leg(elem, want, point)
			texts = append(texts, c.doc.changed(elem, one.edits))
		} else {
			texts = append(texts, legText(want, point))
		}
	}

	// As many as there were take their places, and those beyond come after the
	// last.
	n := min(len(all), len(texts))
	for i, elem := range all[:n] {
		text := texts[i]
		if i == n-1 {
			text = strings.Join(texts[i:], c.doc.before(elem))
		}

		c.edits = append(c.edits, edit{From: elem.From, To: elem.To, Text: text})
	}

	c.remove(all[n:])
}

// legText is a leg of want to p as SkyDemon has it.
func legText(want *flightplan.Route, p *flightplan.Point) string {
	level, reached := routeLevel, byStart
	if p.LevelFt != want.LevelFt || p.FlightLevel != want.FlightLevel {
		level = flightplan.LevelAttr(p.LevelFt, p.FlightLevel)
	}

	if p.LevelAtEnd {
		reached = atEnd
	}

	return "<" + legElement + ` To="` + flightplan.Position(p.Lat, p.Lon) +
		`" ToType="` + p.Type + `" ` + levelAttr + `="` + level + `" ` +
		reachedAttr + `="` + reached + `" />`
}

// changedName is what the file of picked's route is called once that is changed: as
// the one of a route that was changed before, whose place it takes, else by a
// name no other open file has.
func (p *Planner) changedName(picked *pick) string {
	file := picked.Route.File
	if file.Changed && file.Back == nil {
		return file.Head.Name
	}

	title := changedRE.ReplaceAllString(picked.Route.title(&picked.Flight.Head), "")

	for n := 1; ; n++ {
		last := changedName
		if n > 1 {
			last += " " + strconv.Itoa(n)
		}

		if picked.Route.simulatorOnly() {
			last += " " + simOnly
		}

		name := fileName(title, last, routeExt)
		if !slices.ContainsFunc(p.files, func(f *opened) bool { return f.Head.Name == name }) {
			return name
		}
	}
}

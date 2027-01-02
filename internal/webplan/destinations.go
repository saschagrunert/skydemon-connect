package webplan

import (
	"cmp"
	"math"
	"slices"
	"strings"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/distances"
	"github.com/saschagrunert/skydemon-connect/internal/flightplan"
	"github.com/saschagrunert/skydemon-connect/internal/position"
	"github.com/saschagrunert/skydemon-connect/internal/route"
)

// Where to fly to from an airfield in a time, by the weather: the airfields with a
// paved runway that is long enough for the aircraft, both to land on and to leave
// again, spread over all that it gets to. Open-Meteo is asked about these, and
// destinationsweather.go ranks them by what it answers. Each is an idea, which the
// page opens as a direct line, see paste: nobody has looked at its airspace, nor at
// who may land there.

const (
	// leastOutMin and mostOutMin are the flying times there may be, in minutes.
	leastOutMin = 15
	mostOutMin  = 4 * minutesPerHour
	// leastPart is how much of the time a flight takes at least, or that back, as who
	// has an hour doesn't want to be there in ten minutes.
	leastPart = 2.0 / 3
	// calmLeast and calmMost are the same in still air, and the most of it, for the
	// airfields to ask about: the wind may bring one nearer, or farther off.
	calmLeast, calmMost = 0.6, 1.15
	// mostAsked is how many airfields are asked about, the departure among them:
	// each counts as three requests, see page/budget.js, and the flight that is
	// picked then asks for its own forecast within the same minute.
	mostAsked = 40
	// mostCells is how many places on the ways there are asked about, for the wind
	// and the sky.
	mostCells = 30
	// reportsFarther is as how much farther from the others an airfield with reports
	// counts, as these tell more of its weather once it is picked.
	reportsFarther = 1.3
	// farthestOutNM is farther than any flight of mostOutMin gets.
	farthestOutNM = 4000
)

// wayLevels are the pressures the wind on the ways there is asked at, in hPa: about
// 2,500, 5,000 and 10,000 ft.
func wayLevels() []int { return []int{925, 850, 700} }

// outing is a search for destinations.
type outing struct {
	*Planner

	Craft   *craft
	Figures *craftFigures
	// From is where it starts, Home that airfield and Point its place.
	From  *place
	Home  Airfield
	Point *flightplan.Point
	// Off is when it leaves, Back when it leaves for home, nil for never, and Most
	// the longest flight each way.
	Off  time.Time
	Back *time.Time
	Most time.Duration
	Now  time.Time
	// TakeoffKg is what it weighs as it leaves, 0 for not known.
	TakeoffKg int
	// Goals are the airfields to ask about.
	Goals []goal
}

// goal is an airfield that may be flown to, with the flight There, and Home from it.
type goal struct {
	Point       *flightplan.Point
	Field       Airfield
	Spot        spot
	There, Home *line
}

// line is a direct line between two airfields as paste would make it, without a file.
type line struct {
	*flight

	// TooHigh is whether the ground on its way asks for more than the aircraft's
	// ceiling, and Lacks the files of the ground that aren't here.
	TooHigh bool
	Lacks   []string
}

// way is the route of l.
func (l *line) way() *planned { return l.Routes[0] }

// destinationsRequest answers destinationsRequest.
func (p *Planner) destinationsRequest(arg DestinationsArg) (DestinationsRequest, error) {
	out := DestinationsRequest{Terrain: []string{}}

	search, why, err := p.outingOf(&arg)
	if err != nil {
		return out, err
	}

	if why != nil {
		out.Why = why

		return out, nil
	}

	lacks := search.fly()
	first, last := search.hours()
	fields := &fieldsRequest{Spots: search.spots(), First: first, Last: last}
	way := search.way()

	out.Terrain = append(out.Terrain, lacks...)
	out.FieldsURL, out.WayURL = new(fields.url()), new(way.url())

	return out, nil
}

// outingOf is the search of arg with its goals, or why there is none, which has no
// search where the airfield isn't known.
func (p *Planner) outingOf(arg *DestinationsArg) (*outing, *DestinationsWhy, error) {
	off, most := time.UnixMilli(arg.Departure).UTC(), time.Duration(arg.Minutes)*time.Minute
	back := timeOf(arg.Back)

	if arg.Minutes < leastOutMin || arg.Minutes > mostOutMin {
		return nil, nil, problem(ProblemBadCall, "minutes")
	}

	if back != nil && back.Before(off.Add(most)) {
		return nil, nil, problem(ProblemBadCall, "back before it is there")
	}

	c, err := p.pastedIn(PasteArg{Text: "", Aircraft: arg.Aircraft, Ready: arg.Ready})
	if err != nil {
		return nil, nil, err
	}

	from := p.leavesFrom(arg.From)
	if from == nil {
		return nil, new(DestinationsFrom), nil
	}

	out := &outing{
		Planner: p, Craft: c, Figures: p.figuresOfCraft(c),
		From: from, Home: p.airfield(from.point()), Point: from.point(),
		Off: off, Back: back, Most: most, Now: time.UnixMilli(arg.Now),
		TakeoffKg: 0, Goals: nil,
	}

	why, err := out.pickGoals()

	return out, why, err
}

// pickGoals has o its goals, or says why there are none.
func (o *outing) pickGoals() (*DestinationsWhy, error) {
	if isBeyond(o.leavesLast(), o.Now) {
		return new(DestinationsAhead), nil
	}

	cruise := cruiseOf(o.Craft.Plane, pickedLast(o.mine.Powers, o.Craft.Plane).Profile)
	if cruise == nil {
		return new(DestinationsCruise), nil
	}

	picked := &pick{Craft: o.Craft, Cruise: cruise}
	perf := picked.performance()

	var err error

	o.Goals, err = o.goals(&perf)
	if err != nil {
		return nil, err
	}

	if len(o.Goals) == 0 {
		return new(DestinationsNone), nil
	}

	return nil, nil //nolint:nilnil // there are some
}

// timeOf is a time in ms, nil for none.
func timeOf(ms *int64) *time.Time {
	if ms == nil {
		return nil
	}

	return new(time.UnixMilli(*ms).UTC())
}

// leavesLast is when the last of the flights leaves.
func (o *outing) leavesLast() time.Time {
	if o.Back != nil {
		return *o.Back
	}

	return o.Off
}

// leavesFrom is the airfield that a text says, by its code or its name, nil for none.
func (p *Planner) leavesFrom(text string) *place {
	read := p.readText(text)
	if p.places == nil || len(read.Points) != 1 || len(read.Unknown) > 0 {
		return nil
	}

	one := &read.Points[0]
	if one.Kind != PointAerodrome {
		return nil
	}

	return p.places.at(one.Lat, one.Lon, PointAerodrome)
}

// goals are the airfields to ask about: each that is open and about as far as the
// aircraft flies, see calmMost, with a paved runway that it lands on and leaves
// again, and of these mostAsked spread as far as they go, one after the other the
// farthest from those before. So each region has some, whose weather tells of those
// beside them.
func (o *outing) goals(perf *route.Performance) ([]goal, error) {
	least, err := o.reach(perf, calmLeast)
	if err != nil {
		return nil, err
	}

	most, err := o.reach(perf, calmMost)
	if err != nil {
		return nil, err
	}

	var (
		out  []goal
		left = o.around(least, most)
		seen = map[spot]bool{spotAt(o.Point): true}
	)

	// The departure is asked about, too.
	for len(left) > 0 && len(out) < mostAsked-1 {
		i := farthestOf(left)
		one := left[i]
		left = slices.Delete(left, i, i+1)
		here := o.goalAt(one.place)

		if seen[here.Spot] {
			continue
		}

		if o.TakeoffKg == 0 {
			o.TakeoffKg, err = o.takeoffKg(here.Point)
			if err != nil {
				return nil, err
			}
		}

		if !o.takes(&here.Field) {
			continue
		}

		seen[here.Spot] = true

		out = append(out, here)

		for k := range left {
			left[k].away(one.place)
		}
	}

	return out, nil
}

func (o *outing) goalAt(one *place) goal {
	point := one.point()

	return goal{
		Point: point, Field: o.airfield(point), Spot: spotAt(point), There: nil, Home: nil,
	}
}

// reach is how far the aircraft gets in a part of the time in still air, in NM, at
// the altitude of a direct line over flat ground.
func (o *outing) reach(perf *route.Performance, part float64) (float64, error) {
	elevation := o.Home.elevation()
	level := cruisingLevel(0, elevation+quickAboveFt, elevation+clearFt, perf.CeilingFt)
	least, most, minutes := 0.0, float64(farthestOutNM), o.Most.Minutes()*part

	for most-least > 1 {
		middle := (least + most) / 2 //nolint:mnd // the half
		legs := []leg{{NM: middle, LevelFt: level, FromStart: false}}

		flight, err := startOf(legs, elevation, elevation, perf)
		if err != nil {
			return 0, err
		}

		if flight.fly(legs, nil).end().Min <= minutes {
			least = middle
		} else {
			most = middle
		}
	}

	return least, nil
}

// remote is an airfield and how far it is from the nearest of those taken, in
// metres, more for one with reports.
type remote struct {
	*place

	M float64
}

// around are the open airfields from least to most NM away, none of them taken.
func (o *outing) around(least, most float64) []remote {
	var out []remote

	home, _ := o.countryAt(o.Point)
	band := o.places.band(o.From.Lat, most*position.MetersPerNM)

	for i := range band {
		one := &band[i]
		if !one.isOpen() {
			continue
		}

		nm := position.DistanceM(o.From.Lat, o.From.Lon, one.Lat, one.Lon) / position.MetersPerNM
		if nm < least || nm > most {
			continue
		}

		if code, _ := o.countryAt(one.point()); code != home && isShutOff(code) {
			continue
		}

		// Of the first all count as far, and one with reports as farther.
		far := remote{place: one, M: math.Inf(1)}
		far.M = far.times() * farthestOutNM * position.MetersPerNM
		out = append(out, far)
	}

	return out
}

// isShutOff reports whether flights from abroad don't get into a country: into
// Ukraine for the war since February 2022, and into Belarus and Russia as most of
// Europe and these have shut their airspace to each other.
func isShutOff(country string) bool {
	return slices.Contains([]string{"BY", "RU", "UA"}, country)
}

func (s *remote) times() float64 {
	if s.Reports {
		return reportsFarther
	}

	return 1
}

// away notes that another airfield is taken.
func (s *remote) away(from *place) {
	s.M = min(s.M, s.times()*position.DistanceM(s.Lat, s.Lon, from.Lat, from.Lon))
}

// farthestOf is which of all is the farthest from those taken.
func farthestOf(all []remote) int {
	out := 0

	for i := range all {
		if all[i].M > all[out].M {
			out = i
		}
	}

	return out
}

// takeoffKg is what the aircraft weighs at the takeoff as a new route has it, 0 for
// not known: the flight to a point is as good as any for that.
func (o *outing) takeoffKg(to *flightplan.Point) (int, error) {
	s, err := sumsOf(o.line(o.Point, to, o.Off).pick(Picks{}))
	if err != nil {
		return 0, err
	}

	kg, _, _ := s.fieldWeights(nil)

	return kg, nil
}

// takes reports whether an airfield has a paved runway with more than is needed, as
// much as advised, to land on and to take off from again, at the weight of the
// takeoff, dry, without a wind and on a hot day: see runwayAt. For an aircraft
// without figures it is as long as the longest one of the departure, and plentyM at
// most.
func (o *outing) takes(field *Airfield) bool {
	least := strip{LengthM: plentyM, Paved: true}

	longest := 0.0
	for _, end := range o.endsOf(&o.Home) {
		longest = max(longest, end.LengthM-end.ThresholdM)
	}

	if longest > 0 {
		least.LengthM = min(least.LengthM, int(longest)/tenM*tenM)
	}

	ends := pavedOf(o.endsOf(field))

	for _, op := range []distances.Op{distances.Landing, distances.Takeoff} {
		best := o.Figures.runwayAt(op, ends, field, o.TakeoffKg, least)
		if best == nil || best.Verdict == distances.Tight {
			return false
		}
	}

	return true
}

// pavedOf are those of ends that are known to be paved.
func pavedOf(ends []distances.End) []distances.End {
	return slices.DeleteFunc(slices.Clone(ends), func(e distances.End) bool {
		return !isPaved(e.Surface)
	})
}

// line is the direct line from one point to another for a departure.
func (o *outing) line(from, to *flightplan.Point, off time.Time) *line {
	r := o.quickRoute(o.Craft, []flightplan.Point{*from, *to})
	r.Departure = off
	levels, lacks := o.quickLevels(r, 0)
	ceiling := o.Craft.Plane.Flown.CeilingFt
	out := &line{flight: nil, TooHigh: ceiling > 0 && levels[0] > ceiling, Lacks: lacks}

	if out.TooHigh {
		levels[0] = ceiling
	}

	r.LevelFt, r.Points[1].LevelFt = levels[0], levels[0]

	file := &opened{Craft: o.Craft, Direct: true}
	way := &planned{File: file, Route: r, Craft: o.Craft}
	way.Head = way.head()

	out.flight = &flight{Routes: []*planned{way}}
	o.finish(out.flight, nil)

	return out
}

// fly has each goal its flights, and gives the files of the ground that these lack.
func (o *outing) fly() []string {
	var all []string

	for i := range o.Goals {
		one := &o.Goals[i]
		one.There = o.line(o.Point, one.Point, o.Off)
		all = append(all, one.There.Lacks...)

		if o.Back != nil {
			one.Home = o.line(one.Point, o.Point, *o.Back)
		}
	}

	slices.Sort(all)

	return slices.Compact(all)
}

// hours are those to ask for: until an hour after the last flight lands.
func (o *outing) hours() (time.Time, time.Time) {
	last := o.leavesLast().Add(o.Most + time.Hour).Truncate(time.Hour)

	return o.Off.Truncate(time.Hour), last.Add(time.Hour)
}

// spots are the places of the departure and the goals as fieldsRequest has them.
func (o *outing) spots() []spot {
	out := make([]spot, 1, len(o.Goals)+1)
	out[0] = spotAt(o.Point)

	for i := range o.Goals {
		out = append(out, o.Goals[i].Spot)
	}

	slices.SortFunc(out, func(a, b spot) int { return compareCorners(corner(a), corner(b)) })

	return out
}

// wayRequest is what is asked for of the ways there: the corners are those of a
// grid of so many Degrees, with the hours and the levels of Of.
type wayRequest struct {
	Degrees int
	Of      request
}

// cellOf is the corner of r's grid that a place is nearest to.
func (r *wayRequest) cellOf(at corner) corner {
	wide := float64(r.Degrees * cornersPerDeg)
	near := func(v int) int { return int(math.Round(float64(v)/wide) * wide) }

	return corner{Lat: near(at.Lat), Lon: near(at.Lon)}
}

// way is the request for the ways to all goals, which are those home, too: on a grid as fine
// as mostCells allow.
func (o *outing) way() *wayRequest {
	first, last := o.hours()
	out := &wayRequest{
		Degrees: 0, Of: request{Corners: nil, Levels: wayLevels(), First: first, Last: last},
	}

	for out.Degrees == 0 || len(out.Of.Corners) > mostCells {
		out.Degrees++
		out.Of.Corners = nil

		for i := range o.Goals {
			for _, one := range o.Goals[i].There.way().pieces() {
				out.Of.Corners = append(out.Of.Corners, out.cellOf(one.At))
			}
		}

		out.Of.Corners = inOrder(out.Of.Corners)
	}

	return out
}

// url is where r is asked for: of one model, as few values as count for one request.
func (r *wayRequest) url() string {
	lats, lons := placesText(r.Of.Corners)
	winds := []string{windSpeed, windDirection, levelHeight}
	values := slices.Grow([]string{groundLow, groundCode}, len(winds)*len(r.Of.Levels))

	for _, value := range winds {
		for _, hPa := range r.Of.Levels {
			values = append(values, value+pressureName(hPa))
		}
	}

	return hourlyURL(lats, lons, "nearest", []string{gfs().Asked}, values, r.Of.First, r.Of.Last)
}

// byScore orders the destinations, the best first.
func byScore(a, b *scored) int {
	return cmp.Or(
		cmp.Compare(a.Score, b.Score), cmp.Compare(b.Minutes, a.Minutes),
		strings.Compare(a.Place.Airfield.ID, b.Place.Airfield.ID),
	)
}

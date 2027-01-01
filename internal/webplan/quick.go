package webplan

import (
	"bytes"
	"errors"
	"fmt"
	"math"
	"slices"
	"strings"

	"github.com/saschagrunert/skydemon-connect/internal/flightplan"
	"github.com/saschagrunert/skydemon-connect/internal/position"
)

// A quick flight is the straight line between two airfields the pilot names
// by their codes, in an aircraft that is here, to see about what it takes
// before SkyDemon has a route. It is a file for open, as a way back is, so
// that all the page has works with it. Nobody planned its way: it leads
// through any airspace, which a note says as long as it is that line.

const (
	// quickAboveFt is the least a quick flight is above its airfields: a
	// usual altitude for a short one, where the ground asks for no more.
	quickAboveFt = 2000
	// dipNM is the longest way that isn't worth going down for between two
	// higher legs: a light aircraft takes about half of it to get down by 2,000
	// ft and up again.
	dipNM = 20
	// sameWayFt is how far apart the VFR cruising levels of a direction are.
	sameWayFt = 2 * levelStepFt
	// halfCircle is where the tracks of the other direction begin, in degrees.
	halfCircle = 180
)

// markDirectLine is behind the root's end of a quick flight, see markRE.
const markDirectLine = "\n<!-- SkyDemonConnect: direct line -->"

// quickName is in the name of a direct line's file, so that it never takes the
// place of the pilot's own route between the two.
const quickName = "direct"

// quickEnds answers quickEnds.
func (p *Planner) quickEnds(arg QuickEndsArg) (QuickEnds, error) {
	out := QuickEnds{}

	from, dest := p.places.ends(arg.From, arg.To)
	if from != nil {
		field := p.airfield(from.point())
		out.From = &field
	}

	if dest != nil {
		field := p.airfield(dest.point())
		out.To = &field
	}

	return out, nil
}

// quick answers quick.
func (p *Planner) quick(arg QuickArg) (QuickFile, []byte, error) {
	c, err := p.craftOf(arg.Aircraft)
	if err != nil {
		return QuickFile{}, nil, err
	}

	from, dest := p.places.ends(arg.From, arg.To)
	if from == nil || dest == nil {
		return QuickFile{}, nil, problem(ProblemGone, "airfields "+arg.From+", "+arg.To)
	}

	if near(from.point(), dest.point()) {
		return QuickFile{}, nil, problem(ProblemBadCall, "too near")
	}

	line := p.quickRoute(c, []flightplan.Point{*from.point(), *dest.point()})

	return p.quickMade(line, c, from.Code+"-"+dest.Code, mark{Direct: true})
}

// quickRoute is a VFR route by points in c, with the power picked last for it.
func (p *Planner) quickRoute(c *craft, points []flightplan.Point) *flightplan.Route {
	r := &flightplan.Route{
		Points: points,
		VFR:    true, AircraftReferred: true, Aircraft: c.Plane.Aircraft,
	}

	if cruise := cruiseOf(c.Plane, pickedLast(p.mine.Powers, c.Plane).Profile); cruise != nil {
		r.CruiseProfile = cruise.Name
	}

	return r
}

// quickMade is the file of r in c, called title, where the page made it as
// kind says. Without an altitude it gets those of quickLevels.
func (p *Planner) quickMade(
	r *flightplan.Route, c *craft, title string, kind mark,
) (QuickFile, []byte, error) {
	var files []string

	if r.LevelFt == 0 {
		var levels []int

		levels, files = p.quickLevels(r, c.Plane.Flown.CeilingFt)
		r.LevelFt = levels[0]

		for i, ft := range levels {
			r.Points[i+1].LevelFt = ft
			// Down only once the higher ground is behind, and up before it.
			r.Points[i+1].LevelAtEnd = i > 0 && ft < levels[i-1]
		}
	}

	last, text := kind.way()

	data, err := quickFile(r, c, text)
	if err != nil {
		return QuickFile{}, nil, problem(ProblemInternal, err.Error())
	}

	if c.Head.SimulatorOnly {
		last += " " + simOnly
	}

	return QuickFile{Name: fileName(title, last, routeExt), Terrain: files}, data, nil
}

// quickFile is r, in c, as a .flightplan with all of c in it and text as its mark:
// so it stays as it is once c is forgotten, and opens where SkyDemon lacks it.
func quickFile(r *flightplan.Route, c *craft, text string) ([]byte, error) {
	data, err := putAircraft(flightplan.FormatRoutes(r), c.XML)
	if err != nil {
		return nil, err
	}

	data, err = marked(data, text)
	if err != nil {
		return nil, err
	}

	routes, skipped, err := flightplan.ParseRoutes(bytes.NewReader(data), nil)
	if err != nil || len(routes) != 1 {
		return nil, fmt.Errorf("read the quick flight: %w",
			errors.Join(append(skipped, err, errNoOneRoute)...))
	}

	return data, nil
}

// quickLevels are the altitudes of the legs of r, which the page makes, in an
// aircraft of the ceiling, 0 for one not known: for each the lowest VFR cruising
// level of its direction, as ICAO has them, that is clearFt above the highest
// ground within terrainWithinNM of it and quickAboveFt above the lower of the
// two airfields, and above the one it begins or ends at. It doesn't go down for
// a short way, see withoutDips. The direction is the true track, as the page has
// no magnetic variation: nearly north or south, the magnetic track, which the
// rule goes by, may ask for the other level, which the docs say. The second are
// the files of the ground it lacks: without them all is above both airfields.
func (p *Planner) quickLevels(r *flightplan.Route, ceilingFt int) ([]int, []string) {
	last := len(r.Points) - 1
	line := &flight{Head: Flight{
		From: p.airfield(&r.Points[0]), To: p.airfield(&r.Points[last]),
	}}
	from, dest := elevations(line)
	way := &planned{Route: r}

	all, files := p.groundBelow(&pick{Flight: line, Route: way})
	ground := legGround(all)
	levels := make([]int, last)

	for leg := range levels {
		field := max(min(from, dest), 0)
		if leg == 0 || ground == nil {
			field = max(field, from)
		}

		if leg == last-1 || ground == nil {
			field = max(field, dest)
		}

		least := field + quickAboveFt
		if ground != nil {
			least = max(least, ground[leg]+clearFt)
		}

		a, b := &r.Points[leg], &r.Points[leg+1]
		_, track := position.RhumbLine(a.Lat, a.Lon, b.Lat, b.Lon)
		levels[leg] = cruisingLevel(track, least, field+clearFt, ceilingFt)
	}

	along, _ := way.lengths()

	return withoutDips(levels, along), files
}

// withoutDips are levels, of legs between the points along the way, without going
// down and up again within dipNM: a leg there is at the highest level of its
// direction that isn't above the lower of the two around.
func withoutDips(levels []int, along []float64) []int {
	out := slices.Clone(levels)

	for before, high := range levels {
		// The highest since, which only a higher one makes a dip of.
		highest := 0

		for after := before + 1; after < len(levels) && highest < high &&
			along[after]-along[before+1] <= dipNM; after++ {
			if levels[after] <= highest {
				continue
			}

			highest = levels[after]

			for leg := before + 1; leg < after; leg++ {
				if up := min(high, highest) - out[leg]; up > 0 {
					out[leg] += up / sameWayFt * sameWayFt
				}
			}
		}
	}

	return out
}

// lineBack is the altitude of the way back of picked where that is a direct
// line still at the level of its own direction: what quickLevels gives the
// other one, in the aircraft flown. 0 is for any other route, whose way back
// keeps its altitudes: also for a line at another altitude, picked now or
// written into its file when it was added or sent, and for one whose ground
// isn't read, as the level below that of the way there may be too low.
func (p *Planner) lineBack(picked *pick) int {
	r := picked.Route
	if !r.File.Direct || !picked.ownLevels() || len(r.Route.Points) != minPoints {
		return 0
	}

	ceiling := 0
	if picked.Craft != nil {
		ceiling = picked.Craft.Plane.Flown.CeilingFt
	}

	there, lacks := p.quickLevels(r.Route, ceiling)
	if len(lacks) > 0 || r.Route.Points[1].LevelFt != there[0] {
		return 0
	}

	back := *r.Route
	back.Points = []flightplan.Point{r.Route.Points[1], r.Route.Points[0]}

	levels, lacks := p.quickLevels(&back, ceiling)
	if len(lacks) > 0 {
		return 0
	}

	return levels[0]
}

// cruisingLevel is the lowest VFR cruising level of a track that isn't below
// least: odd thousands and 500 ft to the east, even ones to the west. Where
// that is above the ceiling, 0 for none, it is the highest one that isn't, but
// not below lowest.
func cruisingLevel(track float64, least, lowest, ceiling int) int {
	const (
		east = levelStepFt + roundFt
		west = sameWayFt + roundFt
	)

	level := east
	if track >= halfCircle {
		level = west
	}

	for level < least {
		level += sameWayFt
	}

	if ceiling <= 0 {
		return level
	}

	for level > ceiling && level-sameWayFt >= lowest {
		level -= sameWayFt
	}

	if level > ceiling {
		// No level of that direction is between the two.
		level = min((lowest+roundFt-1)/roundFt*roundFt, flightplan.MaxLevelFt)
	}

	return level
}

// ends are the airfields of two codes, each nil where there is none. Of
// several with one code, as a few small fields far apart have, it is the two
// nearest to each other.
func (a *places) ends(from, to string) (*place, *place) {
	starts, stops := a.coded(from), a.coded(to)
	if len(starts) == 0 || len(stops) == 0 {
		return first(starts), first(stops)
	}

	best := [2]*place{starts[0], stops[0]}
	least := math.Inf(1)

	for _, start := range starts {
		for _, stop := range stops {
			m := position.DistanceM(start.Lat, start.Lon, stop.Lat, stop.Lon)
			if m < least {
				best, least = [2]*place{start, stop}, m
			}
		}
	}

	return best[0], best[1]
}

// first is the first of all, nil for none.
func first(all []*place) *place {
	if len(all) == 0 {
		return nil
	}

	return all[0]
}

// coded are the airfields of a code, however it is typed, those without runways
// only where no other has it: none for "", and with a nil a.
func (a *places) coded(code string) []*place {
	code = strings.TrimSpace(code)
	if a == nil || code == "" {
		return nil
	}

	var out []*place

	for i := range a.All {
		if one := &a.All[i]; one.Kind == PointAerodrome && strings.EqualFold(one.Code, code) {
			out = append(out, one)
		}
	}

	if slices.ContainsFunc(out, func(one *place) bool { return !one.Small }) {
		out = slices.DeleteFunc(out, func(one *place) bool { return one.Small })
	}

	return out
}

// point is p as a route starts or ends there.
func (p *place) point() *flightplan.Point {
	return &flightplan.Point{Lat: p.Lat, Lon: p.Lon, Type: "Aerodrome", Aerodrome: true}
}

// unseenNote says of r, where the page made its way, that no airspace was minded.
func (r *planned) unseenNote() []told {
	switch {
	case r.File.Direct:
		return noted("", NoteDirect, "Direct line: not planned around airspace.", true)
	case r.File.Changed:
		return noted("", NoteDirect, "Changed here: not planned around airspace.", true)
	case r.File.Pasted:
		return noted("", NoteDirect, "Pasted here: check its airspace.", true)
	}

	return nil
}

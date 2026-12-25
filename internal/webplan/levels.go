package webplan

import (
	"cmp"
	"slices"
	"strconv"

	"github.com/saschagrunert/skydemon-connect/internal/flightplan"
	"github.com/saschagrunert/skydemon-connect/internal/prose"
)

// The altitudes compared: as many below the planned one and above it, each
// levelStepFt apart, or flightLevelStepFt for flight levels, FL20: the next
// one up of the same direction.
const (
	levelsBelow       = 2
	levelsAbove       = 3
	levelStepFt       = 1000
	flightLevelStepFt = 2000
	// feetPerFlightLevel is what FL1 is.
	feetPerFlightLevel = 100
	// firstFlightLevelFt is the lowest altitude picked as a flight level:
	// they start above the transition altitude, which is 5,000 ft in much
	// of Europe and higher elsewhere.
	firstFlightLevelFt = 5000
	// roundFt is what an altitude is rounded up to that no route has.
	roundFt = 500
)

// legLevels are the altitudes of r's legs, in ft, and what each is shown in,
// as r has it. One without keeps the one before, as in the avionics, and the
// first ones have the first there is. A route without any, of f, has the
// lowest compared, see lowest.
func legLevels(f *flight, r *planned) ([]int, []LevelUnit) {
	points := r.Route.Points[1:]
	levels, units := make([]int, len(points)), make([]LevelUnit, len(points))

	level, unit := (lowest(f)+roundFt-1)/roundFt*roundFt, LevelFeet

	first := slices.IndexFunc(points, func(p flightplan.Point) bool { return p.LevelFt > 0 })
	if first >= 0 {
		level, unit = points[first].LevelFt, unitOf(&points[first])
	}

	for i := range points {
		if points[i].LevelFt > 0 {
			level, unit = points[i].LevelFt, unitOf(&points[i])
		}

		levels[i], units[i] = level, unit
	}

	return levels, units
}

// level is the altitude r is planned at, one for all of it, in ft, and what
// it is shown in: the route's own where a leg is flown at it, else its
// highest leg's, as SkyDemon may keep the route's where the pilot changed
// all its legs. 0 without any.
func (r *planned) level() (int, LevelUnit) {
	own := *r.Route
	if !slices.ContainsFunc(own.Points, func(p flightplan.Point) bool {
		return p.LevelFt == own.LevelFt
	}) {
		own.LevelFt = 0
	}

	ft, atFlightLevel := own.PlannedLevel()

	return ft, levelUnit(atFlightLevel)
}

// levelUnit is what an altitude is shown in, a flight level or not.
func levelUnit(atFlightLevel bool) LevelUnit {
	if atFlightLevel {
		return LevelFlightLevel
	}

	return LevelFeet
}

// unitOf is what the altitude of point is shown in.
func unitOf(point *flightplan.Point) LevelUnit { return levelUnit(point.FlightLevel) }

// pickedUnit is what an altitude picked for f is shown and handed over in: a
// flight level only where f is planned at one and there are any so low.
func pickedUnit(f *flight, ft int) LevelUnit {
	return levelUnit(f.Head.Unit == LevelFlightLevel && ft >= firstFlightLevelFt &&
		ft%feetPerFlightLevel == 0)
}

// hasLevel reports whether r has an altitude of its own.
func hasLevel(r *planned) bool {
	return slices.ContainsFunc(
		r.Route.Points,
		func(p flightplan.Point) bool { return p.LevelFt > 0 },
	)
}

// even reports whether levels are one altitude, and evenAt whether r, of f,
// has the altitude on all its legs.
func even(levels []int) bool { return slices.Min(levels) == slices.Max(levels) }

func evenAt(f *flight, r *planned, ft int) bool {
	levels, _ := legLevels(f, r)

	return even(levels) && levels[0] == ft
}

// lowest is the lowest altitude compared for f: clearFt above the higher of
// its fields, as far as their elevations are known, and of the sea.
func lowest(f *flight) int {
	from, to := elevations(f)

	return max(from, to, 0) + clearFt
}

// elevations are those of f's fields, 0 where not known.
func elevations(f *flight) (int, int) {
	return f.Head.From.elevation(), f.Head.To.elevation()
}

// elevation is a's in ft, 0 where not known.
func (a *Airfield) elevation() int {
	if a.ElevationFt == nil {
		return 0
	}

	return min(max(*a.ElevationFt, lowestFt), flightplan.MaxLevelFt)
}

// plainLevels are the altitudes compared for f in the aircraft c, nil for
// one not known: the one planned and those around it, but none below
// lowest nor above the aircraft's ceiling. They are the same for all of f's
// routes, so that one picked stays so with another route. Those of a plan
// of several altitudes are around the one in the middle of its way.
func plainLevels(f *flight, c *craft) []int {
	step, high := f.levelStep(), flightplan.MaxLevelFt
	if c != nil && c.Plane.Flown.CeilingFt > 0 {
		high = c.Plane.Flown.CeilingFt
	}

	out := make([]int, 0, levelsBelow+1+levelsAbove)

	for n := -levelsBelow; n <= levelsAbove; n++ {
		if ft := f.MiddleFt + n*step; ft >= lowest(f) && ft <= high {
			out = append(out, ft)
		}
	}

	return out
}

// levelStep is how far apart the altitudes compared for f are, in ft.
func (f *flight) levelStep() int {
	if f.Head.Unit == LevelFlightLevel {
		return flightLevelStepFt
	}

	return levelStepFt
}

// middleLevel is the altitude in the middle of r: half of the way is flown
// at it or lower.
func middleLevel(f *flight, r *planned) int {
	type part struct {
		ft int
		nm float64
	}

	levels, _ := legLevels(f, r)
	along, _ := r.lengths()
	parts := make([]part, len(levels))

	for i, ft := range levels {
		parts[i] = part{ft: ft, nm: along[i+1] - along[i]}
	}

	slices.SortStableFunc(parts, func(a, b part) int { return cmp.Compare(a.ft, b.ft) })

	at := 0.0

	for _, one := range parts {
		at += one.nm
		if at >= along[len(along)-1]/2 {
			return one.ft
		}
	}

	return parts[len(parts)-1].ft
}

// levelText is an altitude as it is shown, e.g. "6,500 ft" or "FL90": see
// unitOf and pickedUnit.
func levelText(ft int, unit LevelUnit) string {
	if unit == LevelFlightLevel {
		return "FL" + strconv.Itoa(ft/feetPerFlightLevel)
	}

	return feetText(ft)
}

// feetText is e.g. "6,500 ft".
func feetText(ft int) string { return prose.Thousands(ft) + " ft" }

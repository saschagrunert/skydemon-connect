package webplan

import (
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
// it is shown in, see flightplan.Route.PlannedLevel. 0 without any.
func (r *planned) level() (int, LevelUnit) {
	ft, atFlightLevel := r.Route.PlannedLevel()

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

// pickedUnit is what an altitude picked is shown and handed over in, by what
// the one planned is: a flight level only for one, where there are any so low.
func pickedUnit(was LevelUnit, ft int) LevelUnit {
	return levelUnit(was == LevelFlightLevel && ft >= firstFlightLevelFt &&
		ft%feetPerFlightLevel == 0)
}

// hasLevel reports whether r has an altitude of its own.
func hasLevel(r *planned) bool {
	return slices.ContainsFunc(
		r.Route.Points,
		func(p flightplan.Point) bool { return p.LevelFt > 0 },
	)
}

// even reports whether levels are one altitude.
func even(levels []int) bool { return slices.Min(levels) == slices.Max(levels) }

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
	if a == nil || a.ElevationFt == nil {
		return 0
	}

	return min(max(*a.ElevationFt, lowestFt), flightplan.MaxLevelFt)
}

// comparedLevels are the altitudes compared for r of f in the aircraft c, nil
// for one not known: the one f is planned at and those around it, each with
// all of r's legs none below lowest nor above the aircraft's ceiling. They
// have the same places for all of f's routes, so that one picked stays so with
// another route: a route of one altitude is flown at it, one of several is
// moved by as much, see climb. What is only higher than planned isn't too
// low, as steps under an airspace may be.
func comparedLevels(f *flight, r *planned, c *craft) []int {
	step, high := f.levelStep(), flightplan.MaxLevelFt
	if c != nil && c.Plane.Flown.CeilingFt > 0 {
		high = c.Plane.Flown.CeilingFt
	}

	levels, _ := legLevels(f, r)
	low := min(lowest(f), slices.Min(levels))

	if even(levels) {
		low = lowest(f)
	}

	out := make([]int, 0, levelsBelow+1+levelsAbove)

	for n := -levelsBelow; n <= levelsAbove; n++ {
		ft := f.PlannedFt + n*step
		by := ft - f.placeOf(r)

		if slices.Min(levels)+by >= low && slices.Max(levels)+by <= high {
			out = append(out, ft)
		}
	}

	return out
}

// placeOf is where r, as planned, is among the altitudes compared for f: at
// its altitude, or, for one of several, at the one f is planned at.
func (f *flight) placeOf(r *planned) int {
	if levels, _ := legLevels(f, r); even(levels) {
		return levels[0]
	}

	return f.PlannedFt
}

// plannedAt is the altitude f is planned at by its first route, see
// planned.level.
func (f *flight) plannedAt(first *planned) int {
	levels, _ := legLevels(f, first)
	if even(levels) {
		return levels[0]
	}

	ft, _ := first.level()

	return ft
}

// levelStep is how far apart the altitudes compared for f are, in ft.
func (f *flight) levelStep() int {
	if f.Head.Unit == LevelFlightLevel {
		return flightLevelStepFt
	}

	return levelStepFt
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

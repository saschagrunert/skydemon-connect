package webplan

import (
	"errors"
	"math"

	"github.com/saschagrunert/skydemon-connect/internal/flightplan"
	"github.com/saschagrunert/skydemon-connect/internal/route"
)

// The model of a flight, in still air. testdata/golden.json has figures of
// it, worked out by the program of the page's design.
const (
	// stepFt is the altitude a climb or a descent is worked out in steps
	// of, each at the rate and the airspeed of its start.
	stepFt = 10
	// clearFt is how far above a field the counting ends, and the lowest
	// altitude compared: a circuit's.
	clearFt = 1000
	// leastFpm is the rate below which an aircraft climbs no more.
	leastFpm = 10
	// leastKt and leastBurn are below any aircraft's: a slower one, or one
	// that burns less, has no figure there.
	leastKt   = 1
	leastBurn = 0.01
	// lowestFt is below any airfield. The highest is as any altitude's,
	// flightplan.MaxLevelFt.
	lowestFt = -2000
	// placeFt and placeNM are how far apart the places of a climb's or a
	// descent's line are, at least: near enough for it to look bent.
	placeFt = 200
	placeNM = 0.5
	// lostNM is the most of a way that may be left out, see flying.whole,
	// and tinyNM what adding up may be off by.
	lostNM = 0.2
	tinyNM = 1e-9

	minutesPerHour = 60
)

var errNoCruise = errors.New("no cruise with a speed and a burn")

// leg is a leg to fly: its length and its altitude. The change to that is
// done by its start, on the leg before, as far as that is long enough, and
// goes on after it otherwise: SkyDemon's "Change level before this leg
// starts", LevelChange B. With FromStart it begins only there, "Start
// changing level when this leg starts", LevelChange F, see
// route.Point.LevelAtEnd. The first leg's begins at its start either way.
type leg struct {
	NM        float64
	LevelFt   int
	FromStart bool
}

// flown is a flight worked out, before any of it is rounded, its fuel in
// the unit of the performance.
type flown struct {
	// Path is the way from start to end: a place at the end of each leg
	// and of each phase, and between them where the line bends.
	Path []PathPoint
	// Over are the places over the start and the end of each leg.
	Over []PathPoint
	// Climb and Descent are where the first climb ends and the last
	// descent starts: Climb is nil for none, or one that goes over into a
	// descent, Descent the end for none.
	Climb   *PathPoint
	Descent PathPoint
	// Parts are what each phase takes, TopFt the highest it gets, and
	// Reached whether that is the highest of its altitudes.
	Parts   map[Phase]way
	TopFt   float64
	Reached bool
	// MostFt is the highest the aircraft climbs, on any way.
	MostFt float64
}

// end is where the flight ends.
func (f *flown) end() PathPoint { return f.Path[len(f.Path)-1] }

// way is a part of a flight.
type way struct{ NM, Min, Fuel float64 }

func (w way) plus(v way) way  { return way{w.NM + v.NM, w.Min + v.Min, w.Fuel + v.Fuel} }
func (w way) minus(v way) way { return way{w.NM - v.NM, w.Min - v.Min, w.Fuel - v.Fuel} }
func (w way) times(n float64) way {
	return way{w.NM * n, w.Min * n, w.Fuel * n}
}

// slope is an aircraft's climb or descent, added up: Sums are the ways
// between the altitude Base and each stepFt above it, and MostFt the highest
// the aircraft flies. One that isn't counted has none, and takes no way.
type slope struct {
	Base, MostFt float64
	Sums         []way
}

// at is the way between s.Base and an altitude.
func (s *slope) at(altitude float64) way {
	last := len(s.Sums) - 1
	if last < 1 {
		return way{}
	}

	steps := min(max((altitude-s.Base)/stepFt, 0), float64(last))
	i := min(int(steps), last-1)

	return s.Sums[i].plus(s.Sums[i+1].minus(s.Sums[i]).times(steps - float64(i)))
}

// top is the highest altitude of s, where the aircraft climbs no more.
func (s *slope) top() float64 {
	if len(s.Sums) == 0 {
		return s.MostFt
	}

	return min(s.Base+float64(stepFt*(len(s.Sums)-1)), s.MostFt)
}

// mostFt is the highest perf's aircraft flies, its ceiling in SkyDemon where
// it has one: nobody has figures of a climb above it.
func mostFt(perf *route.Performance) float64 {
	if perf.CeilingFt > 0 {
		return float64(perf.CeilingFt)
	}

	return flightplan.MaxLevelFt
}

// climbs reports whether perf has a climb to count: a rate, a speed and a
// burn. descends is the same of the descent.
func climbs(perf *route.Performance) bool {
	return perf.ClimbFpm >= leastFpm && perf.ClimbKIAS >= leastKt &&
		max(perf.ClimbBurn, perf.ClimbBurnCeiling) >= leastBurn
}

func descends(perf *route.Performance) bool {
	return perf.DescentFpm >= leastFpm && perf.DescentKIAS >= leastKt &&
		perf.DescentBurn >= leastBurn
}

// between is the value at an altitude of one that changes evenly from
// atSea to atCeiling: below sea level as at it, and atSea all the way up
// without a ceiling.
func between(atSea, atCeiling float64, ceilingFt int, ft float64) float64 {
	if ceilingFt <= 0 {
		return atSea
	}

	return atSea + (atCeiling-atSea)*max(ft, 0)/float64(ceilingFt)
}

// climbBurn is the burn an hour in the climb at an altitude. Of the two at
// sea level and at the ceiling one alone counts for both.
func climbBurn(perf *route.Performance, altitude float64) float64 {
	sea, ceiling := perf.ClimbBurn, perf.ClimbBurnCeiling
	if sea < leastBurn {
		sea = ceiling
	}

	if ceiling < leastBurn {
		ceiling = sea
	}

	return between(sea, ceiling, perf.CeilingFt, altitude)
}

// tasFactor is how much faster than indicated an aircraft flies at an
// altitude.
func tasFactor(ft float64) float64 { return 1 + flightplan.TASPerFoot*ft }

// climbOf is perf's climb from base to top, or as high as it gets.
func climbOf(perf *route.Performance, base, top float64) slope {
	out := slope{Base: base, MostFt: mostFt(perf), Sums: nil}
	if !climbs(perf) {
		return out
	}

	sum, top := way{}, min(top, out.MostFt)
	out.Sums = append(make([]way, 0, int(max(top-base, 0)/stepFt)+1), sum)

	for altitude := base; altitude < top; altitude += stepFt {
		fpm := between(perf.ClimbFpm, perf.ClimbFpmCeiling, perf.CeilingFt, altitude)
		if fpm < leastFpm {
			break
		}

		minutes := stepFt / fpm
		sum = sum.plus(way{
			NM:   perf.ClimbKIAS * tasFactor(altitude) * minutes / minutesPerHour,
			Min:  minutes,
			Fuel: climbBurn(perf, altitude) * minutes / minutesPerHour,
		})
		out.Sums = append(out.Sums, sum)
	}

	return out
}

// descentOf is perf's descent from top to base.
func descentOf(perf *route.Performance, base, top float64) slope {
	out := slope{Base: base, MostFt: mostFt(perf), Sums: nil}
	if !descends(perf) {
		return out
	}

	sum, minutes := way{}, stepFt/perf.DescentFpm
	out.Sums = append(make([]way, 0, int((top-base)/stepFt)+1), sum)

	for ft := base; ft < top; ft += stepFt {
		// A step down starts at its upper end.
		sum = sum.plus(way{
			NM:   perf.DescentKIAS * tasFactor(ft+stepFt) * minutes / minutesPerHour,
			Min:  minutes,
			Fuel: perf.DescentBurn * minutes / minutesPerHour,
		})
		out.Sums = append(out.Sums, sum)
	}

	return out
}

// flying is a flight while it is worked out.
type flying struct {
	cruise   *flightplan.CruiseProfile
	up, down slope
	// dist is where the route ends and finalFt where the counting does,
	// at is where the flight is.
	dist, finalFt float64
	at            PathPoint
	// climbFt is where the climb it is in started, legNM where the leg.
	climbFt, legNM float64
	// landing is whether it is on the last descent, which goes on through
	// all legs still to come, whatever their altitudes.
	landing bool
	path    []PathPoint
}

// flyLegs works out a flight of the legs between fields of the elevations
// from and dest, ft, by the aircraft's performance with its cruise profile
// put in. An error is of a performance without a cruise.
//
// It climbs from the start's elevation, changes its altitude as the legs
// say, and leaves the last one in time to be clearFt above the end's. Where
// the way is too short for its altitude it climbs until it has to go down
// again. A climb or a descent perf has no figures of takes neither time
// nor fuel nor way.
func flyLegs(legs []leg, from, dest int, perf *route.Performance) (*flown, error) {
	cruise := &flightplan.CruiseProfile{
		Name: perf.Cruise, TrueAirspeed: perf.TrueAirspeed, Entries: perf.Entries,
	}
	if !cruises(cruise) {
		return nil, errNoCruise
	}

	s := startOf(legs, from, dest, perf, cruise)
	out := &flown{Over: append(make([]PathPoint, 0, len(legs)+1), s.at), MostFt: s.up.top()}
	end := 0.0

	for i, one := range legs {
		end += one.NM

		if i+1 < len(legs) && !legs[i+1].FromStart {
			s.flyBefore(end, float64(one.LevelFt), float64(legs[i+1].LevelFt))
		} else {
			s.toward(float64(one.LevelFt), end)
			s.hold(end)
		}

		s.land(end)
		out.Over = append(out.Over, s.at)
		s.legNM = end
	}

	// Without a descent's figures it is still up there.
	if s.at.Ft > s.finalFt {
		s.change(s.finalFt, s.dist)
		out.Over[len(legs)] = s.at
	}

	out.Path = s.path
	out.finish(legs)

	return out, nil
}

// startOf is a flight at its start, see flyLegs.
func startOf(
	legs []leg, from, dest int, perf *route.Performance, cruise *flightplan.CruiseProfile,
) *flying {
	field := func(ft int) float64 {
		return float64(min(max(ft, lowestFt), flightplan.MaxLevelFt))
	}

	start, final := field(from), field(dest)+clearFt
	low, high, dist := min(start, final), max(start, final), 0.0

	for _, one := range legs {
		low, high = min(low, float64(one.LevelFt)), max(high, float64(one.LevelFt))
		dist += one.NM
	}

	// In whole steps from the start, whose climb is then in whole ones.
	base := start - stepFt*math.Ceil((start-low)/stepFt)
	here := PathPoint{NM: 0, Ft: start, Min: 0, Fuel: 0, Phase: PhaseClimb}

	return &flying{
		cruise:  cruise,
		up:      climbOf(perf, base, high),
		down:    descentOf(perf, base, high),
		dist:    dist,
		finalFt: final,
		at:      here,
		climbFt: start,
		legNM:   0,
		landing: false,
		path:    []PathPoint{here},
	}
}

// finish works out all of f but its Path and Over.
func (f *flown) finish(legs []leg) {
	f.Parts = map[Phase]way{}
	f.TopFt = f.Path[0].Ft
	f.Descent = f.end()

	for i, p := range f.Path[1:] {
		before := f.Path[i]
		f.Parts[p.Phase] = f.Parts[p.Phase].plus(
			way{NM: p.NM - before.NM, Min: p.Min - before.Min, Fuel: p.Fuel - before.Fuel})
		f.TopFt = max(f.TopFt, p.Ft)
	}

	highest := 0
	for _, one := range legs {
		highest = max(highest, one.LevelFt)
	}

	f.Reached = f.TopFt >= float64(highest)-tinyNM

	// The last descent starts where the last level part ends, also where a
	// part of the way down was for another leg's altitude.
	for i := len(f.Path) - 1; i > 0 && f.Path[i].Phase == PhaseDescent; i-- {
		f.Descent = f.Path[i-1]
	}

	f.Climb = f.climbEnd(float64(highest))
}

// climbEnd is where f's first climb ends, nil for none, and for one that
// goes over into a descent before it got to the highest altitude.
func (f *flown) climbEnd(highest float64) *PathPoint {
	for i := 1; i < len(f.Path); i++ {
		p := f.Path[i]
		if p.Phase != PhaseClimb || p.Min <= f.Path[i-1].Min {
			continue
		}

		for i+1 < len(f.Path) && f.Path[i+1].Phase == PhaseClimb {
			i++
		}

		if i+1 < len(f.Path) && f.Path[i+1].Phase == PhaseCruise || f.Path[i].Ft >= highest {
			return &f.Path[i]
		}

		return nil
	}

	return nil
}

// between is the way it takes from one altitude to another.
func (s *flying) between(from, to float64) way {
	if to > from {
		return s.up.at(to).minus(s.up.at(from))
	}

	return s.down.at(from).minus(s.down.at(to))
}

// out is the way down from an altitude at the end, none from below it.
func (s *flying) out(ft float64) way { return s.between(max(ft, s.finalFt), s.finalFt) }

// halvings are enough to find an altitude to far less than a foot.
const halvings = 40

// farthest is the altitude nearest to goal, on the way there, that ok
// holds for, as it holds for all before it: from itself where it holds for
// no other.
func farthest(from, goal float64, ok func(ft float64) bool) float64 {
	if ok(goal) {
		return goal
	}

	for range halvings {
		middle := (from + goal) / 2 //nolint:mnd // the half
		if ok(middle) {
			from = middle
		} else {
			goal = middle
		}
	}

	return from
}

// flyBefore flies a leg up to end whose altitude is level, to be at next as
// it ends: it leaves level in time, or before it got there, or goes to next
// at once.
func (s *flying) flyBefore(end, level, next float64) {
	here := s.at.Ft
	level, next = s.reachable(level), s.reachable(next)
	fits := func(ft float64) bool {
		return s.at.NM+s.between(here, ft).NM+s.between(ft, next).NM <= end+tinyNM
	}

	// On the way to next, or as near to it as level lets.
	near := min(max(level, min(here, next)), max(here, next))
	if fits(near) {
		s.toward(farthest(near, level, fits), end)
		s.hold(end - s.between(s.at.Ft, next).NM)
	}

	s.toward(next, end)
	s.hold(end)
}

// reachable is ft, or as high as the aircraft climbs from where it is.
func (s *flying) reachable(ft float64) float64 { return min(ft, max(s.at.Ft, s.up.top())) }

// toward climbs or descends to an altitude, or as far as it gets before
// end. A climb it has no way down from any more ends in the last descent.
func (s *flying) toward(goal, end float64) {
	if s.landing {
		return
	}

	here := s.at
	goal = s.reachable(goal)

	if goal > here.Ft {
		if here.Phase != PhaseClimb {
			s.climbFt = here.Ft
		}

		top := farthest(here.Ft, goal, func(ft float64) bool {
			return here.NM+s.between(here.Ft, ft).NM+s.out(ft).NM <= s.dist+tinyNM
		})

		if top < goal {
			s.landing = s.change(s.whole(top), end)

			return
		}
	}

	s.change(goal, end)
}

// whole is the top of a climb that has to end there, down to a whole step:
// a figure not finer than the climb is worked out in. What that leaves of
// the way isn't counted, see land, so top stays where a step is a long way.
func (s *flying) whole(top float64) float64 {
	below := s.climbFt + stepFt*math.Floor((top-s.climbFt)/stepFt)
	left := s.between(below, below+stepFt).NM + s.between(below+stepFt, below).NM

	if below <= s.at.Ft || left > lostNM {
		return top
	}

	return below
}

// hold flies level until end, or until it is time for the last descent.
func (s *flying) hold(end float64) {
	if s.landing {
		return
	}

	leave := s.dist - s.out(s.at.Ft).NM
	s.landing = leave < end-tinyNM
	end = min(end, leave)

	dist := end - s.at.NM
	if dist <= tinyNM {
		return
	}

	level := int(math.Round(s.at.Ft))
	kt, _ := s.cruise.TrueAirspeedAt(level)
	entry, _ := s.cruise.CruiseAt(level)
	hours := dist / kt

	s.put(PathPoint{
		NM:    end,
		Ft:    s.at.Ft,
		Min:   s.at.Min + hours*minutesPerHour,
		Fuel:  s.at.Fuel + hours*entry.Burn,
		Phase: PhaseCruise,
	})
}

// land goes on with the last descent up to end, if it is on it. Once down
// the rest of the way, less than lostNM, isn't counted.
func (s *flying) land(end float64) {
	if !s.landing || s.at.Ft > s.finalFt && !s.change(s.finalFt, end) || s.at.NM == end {
		return
	}

	// The place over a point stays there.
	if s.at.NM <= s.legNM {
		s.put(s.at)
	}

	s.at.NM = end
	s.path[len(s.path)-1].NM = end
}

// change climbs or descends to an altitude, or as far as it gets before
// end, and reports whether it got there.
func (s *flying) change(goal, end float64) bool {
	from := s.at
	fits := func(ft float64) bool { return from.NM+s.between(from.Ft, ft).NM <= end+tinyNM }

	reached := farthest(from.Ft, goal, fits)
	if reached == from.Ft {
		return goal == from.Ft
	}

	phase, sign := PhaseClimb, 1.0
	if reached < from.Ft {
		phase, sign = PhaseDescent, -1
	}

	place := func(ft float64) PathPoint {
		w := s.between(from.Ft, ft)

		return PathPoint{
			NM: from.NM + w.NM, Ft: ft, Min: from.Min + w.Min, Fuel: from.Fuel + w.Fuel,
			Phase: phase,
		}
	}

	for n := math.Floor(from.Ft*sign/placeFt) + 1; n*placeFt < reached*sign; n++ {
		if p := place(n * placeFt * sign); p.NM-s.at.NM >= placeNM {
			s.put(p)
		}
	}

	last := place(reached)
	if reached != goal || last.NM > end {
		last.NM = max(end, s.at.NM)
	}

	s.put(last)

	return reached == goal
}

// put goes to a place.
func (s *flying) put(p PathPoint) {
	s.at = p
	s.path = append(s.path, p)
}

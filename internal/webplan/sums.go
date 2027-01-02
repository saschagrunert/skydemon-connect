package webplan

import (
	"cmp"
	"math"
	"slices"

	"github.com/saschagrunert/skydemon-connect/internal/route"
)

// pathDecimals is how fine the numbers of a path are, of a NM, a minute or
// a unit of fuel: far finer than drawn, and short in the JSON.
const pathDecimals = 1e4

// sums are the figures of a flight as picked, as they are shown: fuel in
// the flight's unit, to a tenth.
type sums struct {
	Pick *pick
	// Way are the points it is flown by, see planned.way. Levels are the
	// altitudes of the legs between them, in Units, NM how far each point is
	// from the start and Tracks those of the legs to them, see
	// planned.lengths.
	Way        []wayPoint
	Levels     []int
	Units      []LevelUnit
	NM, Tracks []float64
	// Heights are where Levels really are, in ft: a flight level is SunkFt lower
	// than it says at the pressure QNH, nil where nobody knows that, and without a
	// flight level, see sink.
	Heights []int
	QNH     *int
	SunkFt  int
	// Flown is the flight, its fuel in the unit SkyDemon saves, PerSaved
	// of the flight's each. It is nil without a known aircraft, and so all
	// below is 0. It is nil as well where the wind is too strong: then Limit
	// says so, and only Kt, Burn and Weight count of the rest.
	Flown    *flown
	PerSaved float64
	// Air is the wind it is in, and Still the flight without it, both nil in
	// still air.
	Air   *air
	Still *flown
	// Limit is why the flight doesn't get to its highest altitude, nil
	// where it does.
	Limit *Limit

	// Fueled is whether it is known what is in the tanks, see pick.fueled:
	// without it Tanks, Usable, Left and LeftMin are 0.
	Fueled bool
	// Usable less Taxi and Trip is Left, as in the EFB app: the flight
	// starts with the takeoff, on what taxiing has left.
	Tanks, Usable, Taxi, Trip, Left float64
	// Climb, Cruise and Descent add up to Trip.
	Climb, Cruise, Descent float64
	Minutes, LeftMin       int
	// Kt is the true airspeed in cruise at cruiseFt and Burn the burn an
	// hour there.
	Kt   int
	Burn float64
	// Weight is nil where the aircraft has no empty weight, its fuel no
	// known density, or nobody knows how much of it there is.
	Weight *Weight
	// TakeoffKg, FuelKg of it and BurnedKg up to the landing are of Weight,
	// before they are rounded.
	TakeoffKg, FuelKg, BurnedKg float64
	// Balance is nil without a known aircraft, and in too strong a wind.
	Balance *Balance
	// Onward is the flight on to the alternate, nil without one, and Needed
	// the fuel all of it needs, see need.
	Onward *onward
	Needed *Needed
	// Fields are the takeoff and the landings, which only plan fills in: they
	// are the same for all altitudes compared. CrossLimitKt is the pilot's own
	// limit for their crosswind, 0 for none.
	Fields       []PlanField
	CrossLimitKt int
}

// sumsOf works out the flight picked.
func sumsOf(picked *pick) (*sums, error) {
	s := &sums{Pick: picked}
	s.Way = picked.Route.way()
	levels, units := picked.levels()
	s.Levels, s.Units = eachLeg(s.Way, levels), eachLeg(s.Way, units)
	s.NM, s.Tracks = picked.Route.lengths()

	s.sink()

	if picked.Cruise == nil {
		return s, nil
	}

	legs := picked.Route.legs(s.Levels)
	perf := picked.performance()
	from, dest := elevations(picked.Flight)

	flight, err := startOf(legs, from, dest, &perf)
	if err != nil {
		return nil, err
	}

	s.Flown = flight.fly(legs, nil)
	if in := picked.Air; in != nil {
		s.Still, s.Air = s.Flown, in.airOf(picked.Route)
		s.Flown = in.fly(flight, legs, s.Air, s.Still)
		s.sink()
	}

	if !s.Flown.Reached {
		s.Limit = s.limit(flight, legs)
	}

	s.PerSaved = unitsPerSaved(picked.Craft.Plane, picked.Flight.Head.FuelUnit)
	s.round()
	s.weigh()
	s.Balance = s.balance()

	if s.Flown.Slow {
		s.Flown, s.Limit = nil, new(LimitWind)

		if s.Weight != nil {
			s.Weight.LandingKg = nil
		}

		// Its fuel and its landing are those of a flight that gets nowhere.
		s.Balance = nil

		return s, nil
	}

	err = s.need(&perf)
	if err != nil {
		return nil, err
	}

	return s, nil
}

// limit is why s, which doesn't get to its highest altitude, doesn't: only
// for its legs where the flight gets there with all of them at that.
func (s *sums) limit(flight *flying, legs []leg) *Limit {
	highest := slices.Max(s.Levels)
	if float64(highest) > s.Flown.MostFt {
		return new(LimitCeiling)
	}

	alike := make([]leg, len(legs))
	for i, one := range legs {
		alike[i] = leg{NM: one.NM, LevelFt: highest, FromStart: true}
	}

	if flight.fly(alike, s.Air).Reached {
		return new(LimitLeg)
	}

	return new(LimitDistance)
}

// round fills in the figures of s.Flown as they are shown. Each part of a
// sum is rounded so that they add up: what is left by what is usable, taxied
// and burned as shown, and the cruise, else the climb, by the rest of the
// trip.
func (s *sums) round() {
	picked, end := s.Pick, s.Flown.end()

	cruiseFt := s.cruiseFt()
	kt, _ := picked.Cruise.TrueAirspeedAt(cruiseFt)
	entry, _ := picked.Cruise.CruiseAt(cruiseFt)
	s.Kt, s.Burn = whole(kt), entry.Burn*s.PerSaved

	s.Minutes = minutes(end)
	s.Taxi, s.Trip = tenth(picked.taxi()*s.PerSaved), s.burned(end)
	s.Climb, s.Cruise, s.Descent = split(s.path(), s.Trip)

	s.Fueled = picked.fueled()
	if !s.Fueled {
		return
	}

	tanks, usable := picked.fuel()
	s.Tanks, s.Usable = tenth(tanks*s.PerSaved), tenth(usable*s.PerSaved)
	s.Left = tenth(s.Usable - s.Taxi - s.Trip)
	s.LeftMin = lasting(s.Left, usable-picked.taxi()-end.Fuel, entry.Burn)
}

// lasting is how many minutes fuel lasts at a burn an hour, below 0 for what
// is missing: never the other way than left, which is the fuel as shown.
func lasting(left, fuel, burn float64) int {
	minutes := whole(fuel / burn * minutesPerHour)
	if left < 0 {
		return min(minutes, 0)
	}

	return max(minutes, 0)
}

// cruiseFt is the altitude whose airspeed and burn stand for the cruise,
// also of what is left: the planned one, as in the EFB app's endurance, see
// planned.level, or the top of a flight that doesn't get there.
func (s *sums) cruiseFt() int {
	return min(cmp.Or(s.Pick.level(), slices.Max(s.Levels)), whole(s.Flown.TopFt))
}

// atTakeoff is the usable fuel at the takeoff, and leftAt what of it is left
// at a place, both as shown.
func (s *sums) atTakeoff() float64 { return tenth(s.Usable - s.Taxi) }

func (s *sums) leftAt(at PathPoint) float64 { return tenth(s.Usable - s.Taxi - s.burned(at)) }

// split is what of the trip fuel the climb, the cruise and the descent of a
// path burn, as the drawing splits its line: each rounded, and the cruise
// takes the rest, or the first of the others without any.
func split(path []PathPoint, trip float64) (float64, float64, float64) {
	parts := map[Phase]float64{}
	for i := range path[1:] {
		parts[path[i+1].Phase] += path[i+1].Fuel - path[i].Fuel
	}

	climb, cruise := tenth(parts[PhaseClimb]), tenth(parts[PhaseCruise])
	descent := tenth(parts[PhaseDescent])
	rest := &cruise

	switch {
	case cruise > 0:
	case climb > 0:
		rest = &climb
	case descent > 0:
		rest = &descent
	}

	*rest = tenth(*rest + trip - (climb + cruise + descent))

	return climb, cruise, descent
}

// fine is a number as in a path. minutes and burned are when a place is
// reached and what is burned until there, as shown: of the path's numbers,
// so that both round the same way.
func fine(v float64) float64 { return math.Round(v*pathDecimals) / pathDecimals }

func minutes(at PathPoint) int { return whole(fine(at.Min)) }

func (s *sums) burned(at PathPoint) float64 { return tenth(fine(at.Fuel * s.PerSaved)) }

// path is the flight's line, as high as it really is, with its fuel in the
// flight's unit.
func (s *sums) path() []PathPoint {
	out, line := slices.Clone(s.Flown.Path), s.line()

	for i := range out {
		p := &out[i]
		p.NM, p.Ft, p.Min = fine(p.NM), math.Round(line[i]), fine(p.Min)
		p.Fuel = fine(p.Fuel * s.PerSaved)
	}

	return out
}

// weigh works out the weights at the takeoff and the landing: what taxiing
// takes is burned by then, as in the EFB app's takeoff weight.
func (s *sums) weigh() {
	picked := s.Pick
	a := picked.Craft.Plane

	density := kgPerSaved(a)
	if a.EmptyKg <= 0 || density <= 0 || !s.Fueled {
		return
	}

	tanks, _ := picked.fuel()
	tanks = max(tanks-picked.taxi(), 0)

	aboard := slices.DeleteFunc(slices.Clone(picked.Loads), func(l route.Load) bool {
		return !isPayload(l)
	})
	// No more is burned than there is.
	s.FuelKg, s.BurnedKg = tanks*density, min(s.Flown.end().Fuel, tanks)*density
	s.TakeoffKg = a.EmptyKg + s.FuelKg
	parts := []float64{a.EmptyKg, s.FuelKg}

	for _, l := range aboard {
		parts = append(parts, l.Amount)
		s.TakeoffKg += l.Amount
	}

	rounded, takeoff := shares(parts)
	out := &Weight{
		EmptyKg: rounded[0], Loads: nil, FuelKg: rounded[1], TakeoffKg: takeoff,
		MaxKg: positive(a.MaxKg), SimBriefMaxKg: nil,
		LandingKg: new(whole(s.TakeoffKg - s.BurnedKg)),
	}

	for i := range aboard {
		out.Loads = append(out.Loads, Load{
			Name: aboard[i].Name, Kg: rounded[len(rounded)-len(aboard)+i],
		})
	}

	// Another aircraft has another maximum there too.
	if plan := picked.Route.File.SimBrief; plan != nil && picked.ownCraft() {
		out.SimBriefMaxKg = positive(plan.MaxTakeoffKg)
	}

	s.Weight = out
}

// positive is a weight as shown, nil for none.
func positive(kg float64) *int {
	if kg <= 0 {
		return nil
	}

	return new(whole(kg))
}

// empty is where the usable fuel ends before the end, nil where it lasts:
// the start, where taxiing takes it all.
func (s *sums) empty() *Empty {
	if s.Left >= 0 {
		return nil
	}

	_, usable := s.Pick.fuel()
	at := s.Flown.whereBurned(usable - s.Pick.taxi())

	return &Empty{Min: whole(at.Min), ToGo: tenth(s.Flown.end().NM - at.NM)}
}

// whereBurned is the place of f where fuel is burned, its end where that is
// more than it burns: a flight between two points at the same place has only
// one.
func (f *flown) whereBurned(fuel float64) PathPoint {
	path := f.Path
	if len(path) == 1 {
		return path[0]
	}

	i := 1
	for i < len(path)-1 && path[i].Fuel < fuel {
		i++
	}

	return whereBurned(path[i-1], path[i], fuel)
}

// whereBurned is the place between two of a path where fuel is burned.
func whereBurned(a, b PathPoint, fuel float64) PathPoint {
	part := 0.0
	if b.Fuel > a.Fuel {
		part = min(max((fuel-a.Fuel)/(b.Fuel-a.Fuel), 0), 1)
	}

	a.NM += part * (b.NM - a.NM)
	a.Min += part * (b.Min - a.Min)

	return a
}

// fuel is the Fuel of s, nil where nobody knows what is in the tanks.
func (s *sums) fuel() *Fuel {
	if !s.Fueled {
		return nil
	}

	picked := s.Pick
	unit := picked.Flight.Head.FuelUnit
	other := otherUnit(unit)
	litres, kg := sizeOf(unit)
	otherLitres, otherKg := sizeOf(other)

	per := litres / otherLitres
	if kg > 0 {
		per = kg / otherKg
	}

	return &Fuel{
		Unit:         unit,
		Other:        other,
		OtherPerUnit: per,
		From:         picked.FuelFrom,
		Tanks:        s.Tanks,
		Unusable:     tenth(s.Tanks - s.Usable),
		Usable:       s.Usable,
		Taxi:         s.Taxi,
		Trip:         s.Trip,
		Climb:        s.Climb,
		Cruise:       s.Cruise,
		Descent:      s.Descent,
		Left:         s.Left,
		LeftMin:      s.LeftMin,
		Burn:         tenth(s.Burn),
		Empty:        s.empty(),
	}
}

// still are s's figures without the wind, nil where it is in none.
func (s *sums) still() *StillAir {
	if s.Still == nil {
		return nil
	}

	return &StillAir{Minutes: minutes(s.Still.end()), Trip: s.burned(s.Still.end())}
}

// gives is what the wind gives over the ground, in kt: by how much a way is
// faster there than through the air.
func gives(nm, air, minutes float64) int { return whole((nm - air) / minutes * minutesPerHour) }

// wind is the wind on the level parts of s, nil in still air.
func (s *sums) wind() *ChoiceWind {
	if s.Air == nil {
		return nil
	}

	level, through := s.Flown.Parts[PhaseCruise], 0.0
	if level.Min <= 0 {
		return &ChoiceWind{Tail: nil, At: nil}
	}

	var parts [][][4]float64

	for i, next := range s.Flown.Path {
		if next.Phase != PhaseCruise {
			continue
		}

		// Between a climb and a descent it is one part, over any points.
		before := s.Flown.Path[i-1]
		if before.Phase != PhaseCruise {
			parts = append(parts, nil)
		}

		airspeed, _ := s.Pick.Cruise.TrueAirspeedAt(whole(next.Ft))
		part := &parts[len(parts)-1]
		*part = append(*part, s.Air.places(before, next, airspeed)...)
		through += next.Air - before.Air
	}

	return &ChoiceWind{Tail: new(gives(level.NM, through, level.Min)), At: someOf(parts)}
}

// mostPlaces is how many places of a flight ChoiceWind has at most: more
// than the drawing has room for arrows.
const mostPlaces = 40

// someOf are the places of the parts, mostPlaces at most: with more the
// middle one of every few of a part, so that each has one. Where there are
// more parts than that they count as one.
func someOf(parts [][][4]float64) [][4]float64 {
	if len(parts) > mostPlaces {
		parts = [][][4]float64{slices.Concat(parts...)}
	}

	for few := 1; ; few++ {
		var out [][4]float64

		for _, part := range parts {
			for some := range slices.Chunk(part, few) {
				out = append(out, some[len(some)/2])
			}
		}

		if len(out) <= mostPlaces {
			return out
		}
	}
}

// legWind is the wind on the leg to the point i, nil in still air, and for a
// leg that takes no time.
func (s *sums) legWind(i int) *LegWind {
	from, end := s.Flown.Over[i-1], s.Flown.Over[i]

	// One of no length may still take a part of tinyNM.
	minutes := end.Min - from.Min
	if s.Air == nil || fine(minutes) <= 0 {
		return nil
	}

	deg, kt := wind{}.plus(end.Blown.plus(from.Blown, -1), 1/minutes).shown()

	return &LegWind{Tail: gives(end.NM-from.NM, end.Air-from.Air, minutes), From: deg, Kt: kt}
}

// totals are s's figures beside another flight's.
func (s *sums) totals() *Totals {
	out := &Totals{
		Minutes: s.Minutes, Trip: s.Trip, Left: nil, LeftMin: nil, TakeoffKg: nil, Cost: nil,
	}
	if s.Fueled {
		out.Left, out.LeftMin = &s.Left, &s.LeftMin
	}

	if s.Weight != nil {
		out.TakeoffKg = &s.Weight.TakeoffKg
	}

	return out
}

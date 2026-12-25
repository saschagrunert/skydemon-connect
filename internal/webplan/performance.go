package webplan

import (
	"cmp"
	"math"
	"slices"

	"github.com/saschagrunert/skydemon-connect/internal/flightplan"
	"github.com/saschagrunert/skydemon-connect/internal/route"
	"github.com/saschagrunert/skydemon-connect/internal/simbrief"
)

// The altitudes the performance is shown at.
const (
	// ladderStepFt is one step up or down, and pickFt how far those to pick
	// from are apart: SkyDemon has its values at full 1,000 ft, and a flight
	// under VFR is planned 500 ft above them.
	ladderStepFt = 1000
	pickFt       = 500
	// lowestStepFt is the lowest there is, and topFt the highest of an
	// aircraft without a ceiling or a cruise above it.
	lowestStepFt = 500
	topFt        = 10_000

	// hundredNM is the way whose time and fuel are shown.
	hundredNM = 100
	// farPerUnit is from how many NM a unit of fuel on they are told to a
	// tenth, below it to a hundredth.
	farPerUnit = 2
	hundredths = 100
	percent    = 100
)

// ladder are the altitudes to show an aircraft at, from LowFt to HighFt: the
// first one is StartFt, which itself may be above HighFt.
type ladder struct{ StartFt, LowFt, HighFt int }

// ladderOf is the ladder from start of an aircraft that gets as high as top.
func ladderOf(start int, top float64) ladder {
	out := ladder{
		StartFt: start, LowFt: min(start, lowestStepFt),
		HighFt: pickFt * int(math.Floor(top/pickFt)),
	}

	if float64(start) <= top {
		out.HighFt = max(out.HighFt, start)
	}

	// A ceiling below the lowest altitude is none to fly at: there is one.
	out.HighFt = max(out.HighFt, out.LowFt)

	return out
}

// at is the altitude to show for the one wanted, nil for the first one: as
// many steps below it as it is too high by.
func (l ladder) at(want *int) int {
	level := l.StartFt
	if want != nil {
		level = *want
	}

	if over := level - l.HighFt; over > 0 {
		level -= ladderStepFt * ((over + ladderStepFt - 1) / ladderStepFt)
	}

	return max(level, l.LowFt)
}

// around are the steps below and above the one at the altitude, nil at an end.
func (l ladder) around(level int) (*int, *int) {
	var lower, higher *int

	if ft := level - ladderStepFt; ft >= l.LowFt {
		lower = &ft
	}

	if ft := level + ladderStepFt; ft <= l.HighFt {
		higher = &ft
	}

	return lower, higher
}

// levels are the altitudes to pick from, the one shown among them.
func (l ladder) levels(shown int) []int {
	out := []int{l.LowFt, l.at(nil), shown}

	for ft := lowestStepFt; ft <= l.HighFt; ft += pickFt {
		out = append(out, ft)
	}

	slices.Sort(out)

	return slices.Compact(out)
}

// shownUnit is the unit SkyDemon shows a's fuel in, else the one it saves it
// in where the fuel can't be told in that.
func shownUnit(a *flightplan.Aircraft) string {
	unit := cmp.Or(a.FuelShown, flightplan.FuelShownLitres)

	switch {
	case unitsPerSaved(a, unit) > 0:
		return unit
	case a.FuelMass:
		return flightplan.FuelShownKg
	}

	return flightplan.FuelShownLitres
}

// reachFt is the highest a flies: its ceiling, or where its climb ends below
// that, and 0 for one without a ceiling.
func reachFt(a *flightplan.Aircraft) float64 {
	perf := &a.Flown

	switch {
	case perf.CeilingFt <= 0:
		return 0
	case climbs(perf):
		up := climbOf(perf, 0, mostFt(perf))

		return up.top()
	}

	return float64(perf.CeilingFt)
}

// stepTop is the highest altitude to show a at, start one it is planned at.
func stepTop(a *flightplan.Aircraft, start int) float64 {
	if reach := reachFt(a); reach > 0 {
		return reach
	}

	top := max(start, topFt)

	for _, c := range profiles(a) {
		top = max(top, c.Entries[len(c.Entries)-1].LevelFt)
	}

	return float64(top)
}

// performing is an aircraft at an altitude, in still air, its fuel told in
// Unit, of which PerSaved are one SkyDemon saves.
type performing struct {
	Plane    *flightplan.Aircraft
	LevelFt  int
	Unit     string
	PerSaved float64
	// Above is whether the altitude is above the highest it flies.
	Above bool
	// Up and Down are its climb from sea level and its descent to it, each
	// taking nothing where it isn't Climbs or Descends.
	Up, Down         way
	Climbs, Descends bool
	// Fuel is what full tanks have at the takeoff to burn, as SkyDemon saves
	// it, 0 where not known.
	Fuel float64
}

// performingAt is a at an altitude, its fuel in unit, or in the one SkyDemon
// shows it in where it can't be told in that.
func performingAt(a *flightplan.Aircraft, level int, unit string) *performing {
	if unitsPerSaved(a, unit) <= 0 {
		unit = shownUnit(a)
	}

	reach := reachFt(a)
	out := &performing{
		Plane: a, LevelFt: level, Unit: unit, PerSaved: unitsPerSaved(a, unit),
		Above: reach > 0 && float64(level) > reach, Up: way{}, Down: way{},
		Climbs: climbs(&a.Flown), Descends: descends(&a.Flown),
		Fuel: max(usable(a)-a.Flown.TaxiFuel, 0),
	}

	top := float64(level)
	up, down := climbOf(&a.Flown, 0, top), descentOf(&a.Flown, 0, top)
	out.Up, out.Down = up.at(top), down.at(top)

	return out
}

// lacks are what p's figures are without, as SkyDemon has no value for it.
func (p *performing) lacks() []Lack {
	perf := &p.Plane.Flown

	var out []Lack

	for _, one := range []struct {
		what Lack
		is   bool
	}{
		{LackClimb, !p.Climbs},
		{LackDescent, !p.Descends},
		{LackTaxiFuel, perf.TaxiFuel <= 0},
		{LackCeiling, p.Climbs && perf.CeilingFt <= 0},
		{LackCeilingRate, p.Climbs && perf.CeilingFt > 0 && whole(perf.ClimbFpmCeiling) <= 0},
	} {
		if one.is {
			out = append(out, one.what)
		}
	}

	return out
}

// unknownTanks reports whether nobody knows what p's full tanks hold.
func (p *performing) unknownTanks() bool { return usable(p.Plane) <= 0 }

// fuel is an amount of p's as SkyDemon saves it, as shown.
func (p *performing) fuel(saved float64) float64 { return tenth(saved * p.PerSaved) }

// powers are the figures of all, cruise profiles.
func (p *performing) powers(all []*flightplan.CruiseProfile) []PowerFigures {
	out := make([]PowerFigures, len(all))
	for i, c := range all {
		out[i] = p.power(c)
	}

	return out
}

// power are the figures of a cruise profile.
func (p *performing) power(c *flightplan.CruiseProfile) PowerFigures {
	entry, _ := c.CruiseAt(p.LevelFt)
	speed, _ := c.TrueAirspeedAt(p.LevelFt)
	hours := hundredNM / speed

	out := PowerFigures{
		Name: c.Name, Kt: whole(speed), IndicatedKt: nil, Burn: p.fuel(entry.Burn),
		PerUnit: perUnit(speed / (entry.Burn * p.PerSaved)),
		Hundred: Hundred{Min: whole(hours * minutesPerHour), Fuel: p.fuel(hours * entry.Burn)},
		Full:    p.full(speed, entry.Burn), FromFt: nil, TopFt: nil,
	}

	if len(c.Entries) > 1 {
		out.FromFt = new(c.Entries[0].LevelFt)
		out.TopFt = new(c.Entries[len(c.Entries)-1].LevelFt)
	}

	if !c.TrueAirspeed {
		out.IndicatedKt = new(whole(entry.Kt))
	}

	return out
}

// perUnit is how many NM a unit of fuel lasts for, as shown.
func perUnit(nm float64) float64 {
	if nm < farPerUnit {
		return math.Round(nm*hundredths) / hundredths
	}

	return tenth(nm)
}

// full is how long and how far p flies on full tanks: it climbs, cruises at
// the speed and the burn until what is left is for the descent, and
// descends. nil where they don't last for that, or nobody knows their size.
func (p *performing) full(speed, burn float64) *FullTanks {
	left := p.Fuel - p.Up.Fuel - p.Down.Fuel
	if left <= 0 {
		return nil
	}

	hours := left / burn
	all := p.Up.plus(p.Down).plus(way{NM: hours * speed, Min: hours * minutesPerHour, Fuel: left})

	return &FullTanks{Min: whole(all.Min), NM: whole(all.NM)}
}

// climb is p's climb, nil for none, and for one that doesn't get there.
func (p *performing) climb() *ClimbFigures {
	if !p.Climbs || p.Above {
		return nil
	}

	perf := &p.Plane.Flown
	out := &ClimbFigures{
		Min: whole(p.Up.Min), Fuel: p.fuel(p.Up.Fuel), NM: whole(p.Up.NM),
		RateSeaLevel: whole(perf.ClimbFpm), RateCeiling: nil, IndicatedKt: whole(perf.ClimbKIAS),
		BurnSeaLevel: p.fuel(climbBurn(perf, 0)),
		BurnCeiling:  p.fuel(climbBurn(perf, float64(perf.CeilingFt))),
	}

	if perf.CeilingFt > 0 {
		out.RateCeiling = positive(perf.ClimbFpmCeiling)
	}

	return out
}

// descent is p's descent, as climb.
func (p *performing) descent() *DescentFigures {
	if !p.Descends || p.Above {
		return nil
	}

	perf := &p.Plane.Flown

	return &DescentFigures{
		Min: whole(p.Down.Min), Fuel: p.fuel(p.Down.Fuel), NM: whole(p.Down.NM),
		Rate: whole(perf.DescentFpm), IndicatedKt: whole(perf.DescentKIAS),
		Burn: p.fuel(perf.DescentBurn),
	}
}

// gapOf is what a cruise profile that is left out is without, at the lowest
// altitude it is, see gapped.
func gapOf(c *flightplan.CruiseProfile) PowerGap {
	out := PowerGap{Name: c.Name, Without: WithoutBoth, LevelFt: nil}

	for _, entry := range c.Entries {
		noSpeed, noBurn := entry.Kt < leastKt, entry.Burn < leastBurn

		switch {
		case !noSpeed && !noBurn:
			continue
		case !noBurn:
			out.Without = WithoutAirspeed
		case !noSpeed:
			out.Without = WithoutBurn
		}

		if len(c.Entries) > 1 {
			out.LevelFt = &entry.LevelFt
		}

		break
	}

	return out
}

// gapsOf are a's powers that are left out, with why.
func gapsOf(a *flightplan.Aircraft) []PowerGap {
	all := gapped(a)

	out := make([]PowerGap, len(all))
	for i, c := range all {
		out[i] = gapOf(c)
	}

	return out
}

// speedsOf are a's powers with a true airspeed at each altitude, and how
// fast it is at least with the others, as shown. One that only has no burn
// counts too, but one without an airspeed somewhere is as one without
// altitudes.
func speedsOf(a *flightplan.Aircraft) ([]*flightplan.CruiseProfile, int) {
	var levels []*flightplan.CruiseProfile

	slower := 0

	for _, c := range slices.Concat(profiles(a), gapped(a)) {
		if len(c.Entries) > 1 && !slices.ContainsFunc(c.Entries, func(e route.CruiseEntry) bool {
			return e.Kt < leastKt
		}) {
			levels = append(levels, c)

			continue
		}

		// It is as fast as at one of these at least.
		for _, e := range c.Entries {
			speed, _ := c.TrueAirspeedAt(e.LevelFt)
			slower = max(slower, whole(speed))
		}
	}

	return levels, slower
}

// fastest is a's highest true airspeed of all its powers up to where it
// climbs, as shown, and the lowest full ladderStepFt it has it at: nil where
// nobody knows how high that is, and where one without altitudes is faster,
// which nobody knows the best one of.
func fastest(a *flightplan.Aircraft) *Fastest {
	top := reachFt(a)
	if top <= 0 {
		return nil
	}

	var out *Fastest

	levels, slower := speedsOf(a)

	for ft := 0; float64(ft) <= top; ft += ladderStepFt {
		for _, c := range levels {
			speed, _ := c.TrueAirspeedAt(ft)
			if kt := whole(speed); kt >= slower && (out == nil || kt > out.Kt) {
				out = &Fastest{Kt: kt, Power: c.Name, LevelFt: ft}
			}
		}
	}

	return out
}

// performance is what c's aircraft does at the altitude of l nearest to
// want.
func (c *compared) performance(l ladder, want *int) *Performance {
	a, level := c.Plane, l.at(want)
	shown := performingAt(a, level, shownUnit(a))

	lower, higher := l.around(level)
	out := &Performance{
		LevelFt: level, PlannedFt: nil, LevelOf: c.LevelOf,
		LowerFt: lower, HigherFt: higher, LevelsFt: l.levels(level), Unit: shown.Unit,
		Powers: nil, Near: nil, PlannedPower: nil, PowerOf: WhoseNobodys, Gaps: gapsOf(a),
		Lacks: shown.lacks(), Climb: shown.climb(), Descent: shown.descent(),
		CeilingFt: positive(float64(a.Flown.CeilingFt)),
		Fastest:   fastest(a),
		GlideKt:   positive(a.GlideKIAS), GlideRatio: nil,
	}

	if c.LevelOf != WhoseNobodys {
		out.PlannedFt = &c.LevelFt
	}

	if ratio := tenth(a.GlideRatio); ratio > 0 {
		out.GlideRatio = &ratio
	}

	all := profiles(a)
	out.Powers = shown.powers(all)
	flown := middle(all)

	// A plan of another type says nothing of this one.
	if planned := c.planned(); planned != nil && !simbrief.OtherType(c.Plan, a) {
		out.PlannedPower, out.PowerOf = &planned.Name, c.PowerOf
		flown = slices.Index(all, planned)
	}

	near, _ := around(all, flown)
	for _, profile := range near {
		out.Near = append(out.Near, profile.Name)
	}

	return out
}

// holding is what a's tanks hold, as SkyDemon saves it: 0 where one of them
// has no capacity.
func holding(a *flightplan.Aircraft) float64 {
	sum := 0.0

	for i, l := range a.Defaults {
		switch {
		case !l.Fuel:
		case i >= len(a.Capacities) || a.Capacities[i] <= 0:
			return 0
		default:
			sum += a.Capacities[i]
		}
	}

	return sum
}

// usable is what of that can be used.
func usable(a *flightplan.Aircraft) float64 { return max(holding(a)-a.FuelUnusable, 0) }

// tanksOf is what a's fuel is set to.
func tanksOf(a *flightplan.Aircraft) *AircraftTanks {
	reserves := &a.Reserves

	return &AircraftTanks{
		Usable: fuelOf(a, usable(a), ""), Capacity: fuelOf(a, holding(a), ""),
		Unusable: fuelOf(a, a.FuelUnusable, ""), Taxi: fuelOf(a, a.Flown.TaxiFuel, ""),
		Landing:    fuelOf(a, reserves.Landing, ""),
		HoldingMin: whole(reserves.HoldingMinutes), FinalMin: whole(reserves.FinalMinutes),
		ContingencyPercent: tenth(reserves.Contingency * percent),
	}
}

// weightsOf are a's weights and its arms.
func weightsOf(a *flightplan.Aircraft) *AircraftWeights {
	return &AircraftWeights{
		Empty: positive(a.EmptyKg), Maximum: positive(a.MaxKg), Payload: payload(a),
		SeatArms: arms(a, false), TankArms: arms(a, true),
	}
}

// payload is what a may carry with full tanks, in kg: its maximum weight
// less the empty one and the fuel at the takeoff, which is all but what
// taxiing takes, as in sums.weigh. It is below 0 for a full one that is too
// heavy with nobody in it, and nil where any of these isn't known.
func payload(a *flightplan.Aircraft) *int {
	tanks, density := holding(a), kgPerSaved(a)
	if a.MaxKg <= 0 || a.EmptyKg <= 0 || tanks <= 0 || density <= 0 {
		return nil
	}

	return new(whole(a.MaxKg - a.EmptyKg - max(tanks-a.Flown.TaxiFuel, 0)*density))
}

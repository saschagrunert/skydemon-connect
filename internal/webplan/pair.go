package webplan

import (
	"slices"

	"github.com/saschagrunert/skydemon-connect/internal/flightplan"
)

// pairing are two aircraft beside each other at an altitude.
type pairing struct {
	First, Second *performing
	// Powers are the ones to compare them at, each nil for an aircraft
	// without a cruise.
	Powers [2]*flightplan.CruiseProfile
}

// pairLadder are the altitudes to compare c's aircraft and another one at:
// up to where the higher one gets, and up to where they both get.
func (c *compared) pairLadder(other *flightplan.Aircraft) (ladder, ladder) {
	one, two := stepTop(c.Plane, c.LevelFt), stepTop(other, c.LevelFt)

	return ladderOf(c.LevelFt, max(one, two)), ladderOf(c.LevelFt, min(one, two))
}

// pair is second beside c's aircraft, at an altitude and the power of the
// name of c's, or the planned one, else the middle one. The second flies its
// matching one. both are the altitudes the two get to.
func (c *compared) pair(second *craft, level int, both ladder, power string) *AircraftPair {
	unit := shownUnit(c.Plane)
	p := pairing{
		First: performingAt(c.Plane, level, unit), Second: performingAt(second.Plane, level, unit),
		Powers: [2]*flightplan.CruiseProfile{},
	}

	out := &AircraftPair{
		Second: second.Head, SecondLacks: p.Second.lacks(), SecondUnit: p.Second.Unit,
		SecondPowers: p.Second.powers(profiles(second.Plane)),
		SecondGaps:   gapsOf(second.Plane), Power: nil, SecondPower: nil,
		LowerPower: nil, HigherPower: nil, Above: nil, ReachableFt: nil, Rows: nil,
	}
	c.pairPowers(&p, out, power)

	for _, one := range []struct {
		of PairOf
		at *performing
	}{{PairFirst, p.First}, {PairSecond, p.Second}} {
		if one.at.Above {
			most := whole(reachFt(one.at.Plane))
			out.Above = append(out.Above, PairAbove{Of: one.of, MostFt: most})
		}
	}

	ft := both.at(&level)
	if len(out.Above) > 0 && !slices.ContainsFunc(out.Above, func(one PairAbove) bool {
		return ft > one.MostFt
	}) {
		out.ReachableFt = &ft
	}

	out.Rows = p.rows()

	return out
}

// pairPowers are the powers p compares, with those beside the first one's.
func (c *compared) pairPowers(p *pairing, out *AircraftPair, name string) {
	ours, theirs := profiles(p.First.Plane), profiles(p.Second.Plane)

	index := -1

	if len(ours) > 0 {
		planned := c.planned()
		index = slices.IndexFunc(
			ours,
			func(o *flightplan.CruiseProfile) bool { return o.Name == name },
		)

		switch {
		case index >= 0:
		case planned != nil:
			index = slices.Index(ours, planned)
		default:
			index = middle(ours)
		}

		p.Powers[0] = ours[index]
		out.Power = &ours[index].Name
		out.LowerPower, out.HigherPower = beside(ours, index)
	}

	if len(theirs) == 0 {
		return
	}

	i := middle(theirs)
	if index >= 0 {
		i = matching(theirs, ours, index)
	}

	p.Powers[1], out.SecondPower = theirs[i], &theirs[i].Name
}

// beside are the names of the powers before and after the one of all at the
// place, the slower one first, nil at an end.
func beside(all []*flightplan.CruiseProfile, index int) (*string, *string) {
	name := func(i int) *string {
		if i < 0 || i >= len(all) {
			return nil
		}

		return &all[i].Name
	}

	if slowsDown(all) {
		return name(index + 1), name(index - 1)
	}

	return name(index - 1), name(index + 1)
}

// rows are the values of both, without those neither has at any altitude. A
// ceiling that isn't filled in is told where a climb is counted without it.
func (p *pairing) rows() []PairRow {
	first, second := p.First.sides(p.Powers[0]), p.Second.sides(p.Powers[1])

	out := make([]PairRow, 0, len(first))

	for i, one := range first {
		other := second[i]

		counts := one.What == PairCeiling && (p.First.Climbs || p.Second.Climbs)
		if one.never() && other.never() && !counts {
			continue
		}

		out = append(out, PairRow{
			What: one.What, First: one.PairSide, Second: other.PairSide,
			Differences: differences(one.Values, other.Values),
		})
	}

	return out
}

// differences are b less a, value by value, as shown. There is none of how
// far a unit of fuel lasts, as the burn before it has it.
func differences(a, b []Value) []*float64 {
	out := make([]*float64, max(len(a), len(b)))

	for i := range min(len(a), len(b)) {
		one, two := a[i], b[i]
		if one.Number == nil || two.Number == nil || one.Unit != two.Unit || isPerUnit(one.Unit) {
			continue
		}

		out[i] = new(tenth(*two.Number - *one.Number))
	}

	return out
}

// isPerUnit reports whether a unit is of how far one of fuel lasts.
func isPerUnit(unit string) bool { return len(unit) > len(PerNM) && unit[:len(PerNM)] == PerNM }

// side is what an aircraft has of a row.
type side struct {
	PairSide

	What PairWhat
}

// never reports whether s has no values at any altitude.
func (s *side) never() bool { return s.Why == PairNotFilledIn || s.Why == PairNotKnown }

// has is a side with values, and without them why it has none.
func has(what PairWhat, why PairWhy, values ...Value) side {
	if len(values) > 0 {
		why = PairThere
	}

	return side{What: what, Values: values, Why: why}
}

// sides are what p has of all rows, with its cruise profile c, nil for none.
func (p *performing) sides(c *flightplan.CruiseProfile) []side {
	a := p.Plane
	weight := func(kg *int) []Value {
		if kg == nil {
			return nil
		}

		return []Value{numberIn(float64(*kg), UnitKg)}
	}

	return slices.Concat(p.cruiseSides(c), []side{
		p.changeSide(PairClimb, p.Climbs, p.Up),
		p.changeSide(PairDescent, p.Descends, p.Down),
		has(PairCeiling, PairNotFilledIn, wholeOf(float64(a.Flown.CeilingFt), UnitFt)...),
		has(PairUsableFuel, PairNotFilledIn, p.amount(usable(a))...),
		has(PairPayload, PairNotKnown, weight(payload(a))...),
		has(PairEmptyWeight, PairNotFilledIn, weight(positive(a.EmptyKg))...),
		has(PairMaximumWeight, PairNotFilledIn, weight(positive(a.MaxKg))...),
	})
}

// amount is fuel of p's as SkyDemon saves it, none for one that isn't known.
func (p *performing) amount(saved float64) []Value {
	if n := p.fuel(saved); n > 0 {
		return []Value{numberIn(n, p.Unit)}
	}

	return nil
}

// cruiseSides are the rows of p's cruise profile c.
func (p *performing) cruiseSides(c *flightplan.CruiseProfile) []side {
	why, noFull := PairNotFilledIn, PairNotFilledIn

	switch {
	case c == nil:
	case p.unknownTanks():
		why, noFull = PairTooHigh, PairNotKnown
	case p.Above:
		why, noFull = PairTooHigh, PairTooHigh
	default:
		why, noFull = PairTooHigh, PairNotEnough
	}

	if c == nil || p.Above {
		return []side{
			has(PairAirspeed, why), has(PairBurn, why), has(PairHundred, why),
			has(PairFull, noFull),
		}
	}

	figures, full := p.power(c), []Value(nil)

	if figures.Full != nil {
		full = []Value{
			numberIn(
				float64(figures.Full.Min),
				UnitMinutes,
			),
			numberIn(float64(figures.Full.NM), UnitNM),
		}
	}

	return []side{
		has(PairAirspeed, why, append(
			[]Value{numberIn(float64(figures.Kt), UnitKt)}, textValue(c.Name)...)...),
		has(
			PairBurn,
			why,
			numberIn(figures.Burn, p.Unit+PerHour),
			numberIn(figures.PerUnit, PerNM+p.Unit),
		),
		has(
			PairHundred,
			why,
			numberIn(
				float64(figures.Hundred.Min),
				UnitMinutes,
			),
			numberIn(figures.Hundred.Fuel, p.Unit),
		),
		has(PairFull, noFull, full...),
	}
}

// changeSide is the row of a climb or a descent of p's, w, where there is one.
func (p *performing) changeSide(what PairWhat, is bool, w way) side {
	switch {
	case !is:
		return has(what, PairNotFilledIn)
	case p.Above:
		return has(what, PairTooHigh)
	}

	return has(what, PairThere,
		numberIn(float64(whole(w.Min)), UnitMinutes), numberIn(p.fuel(w.Fuel), p.Unit))
}

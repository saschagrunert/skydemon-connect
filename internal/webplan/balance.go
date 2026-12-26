package webplan

import (
	"cmp"
	"slices"

	"github.com/saschagrunert/skydemon-connect/internal/flightplan"
	"github.com/saschagrunert/skydemon-connect/internal/simbrief"
)

// lineParts is into how many parts a line to draw is cut.
const lineParts = 8

// balance is where the flight is in its aircraft's envelope, from the takeoff
// to the landing and on until no fuel is left, with the masses of weigh.
//
// SkyDemon's file doesn't say which tank is emptied first, so the fuel is
// taken from all tanks alike, by what each holds. Whether another order would
// change the verdict is told by the two that move the center of gravity the
// most: the front tanks first, and the rear ones first, from the taxiing on.
func (s *sums) balance() *Balance {
	out := &Balance{State: BalanceUnknown}
	a := s.Pick.Craft.Plane

	limits, what := envelopeOf(a)

	out.Missing = s.unbalanced(what)
	if len(out.Missing) > 0 {
		return out
	}

	filled := s.loading()
	orders := filled.orders()
	loaded := &orders[0]

	out.State, out.Outside = s.judged(limits, orders)
	if out.State == BalanceInside || out.State == BalanceLater {
		out.Room = s.room(limits, loaded)
	}

	out.Envelope = shownEnvelope(a)
	out.Takeoff = loaded.after(0).shown()
	out.Landing = loaded.after(s.BurnedKg).shown()
	out.NoFuel = loaded.after(s.FuelKg).shown()
	out.Path = loaded.line(0, s.BurnedKg)
	out.Rest = loaded.line(s.BurnedKg, s.FuelKg)

	return out
}

// unbalanced is what a balance of s can't be worked out without, what of its
// envelope first, "" for a whole one.
func (s *sums) unbalanced(what MissingWhat) []BalanceMissing {
	picked := s.Pick
	a := picked.Craft.Plane
	bare, armless := withoutArm(a, func(i int) bool { return picked.Loads[i].Amount > 0 })
	left, homeless := picked.withoutPlace()
	seats := picked.seating()

	var out missing

	out.empty(a, what)
	out.add(!s.Fueled, MissingFuel, nil)
	out.add(kgPerSaved(a) <= 0, MissingFuelWeight, nil)
	out.add(armless, MissingArms, bare)
	out.add(!seats.Piloted, MissingPilot, nil)
	out.add(homeless || !seats.Placed, MissingPlaces, left)

	return out
}

// aircraftBalance is a's envelope with the empty aircraft in it, for the
// aircraft's page.
func aircraftBalance(a *flightplan.Aircraft) *AircraftBalance {
	limits, what := envelopeOf(a)
	bare, armless := withoutArm(a, func(int) bool { return true })

	var all missing

	weighed := all.empty(a, what)
	all.add(kgPerSaved(a) <= 0, MissingFuelWeight, nil)
	all.add(armless, MissingArms, bare)

	out := &AircraftBalance{Missing: all, Envelope: nil, Empty: nil}
	if limits != nil {
		out.Envelope = shownEnvelope(a)
	}

	if weighed {
		out.Empty = spot{ArmMM: a.EmptyArmMM, Kg: a.EmptyKg}.shown()
	}

	return out
}

// missing collects what a balance can't be worked out without.
type missing []BalanceMissing

// add notes what, of places, where it is missing.
func (m *missing) add(is bool, what MissingWhat, places []string) {
	if is {
		*m = append(*m, BalanceMissing{What: what, Places: places})
	}
}

// empty notes what is wrong with a's envelope, "" for nothing, and what is
// missing of the empty aircraft, and reports whether that has its weight and
// its arm.
func (m *missing) empty(a *flightplan.Aircraft, what MissingWhat) bool {
	light, armless := whole(a.EmptyKg) <= 0, whole(a.EmptyArmMM) == 0

	m.add(what != "", what, nil)
	m.add(light, MissingEmptyWeight, nil)
	m.add(armless, MissingEmptyArm, nil)

	return !light && !armless
}

// armAt is the arm of a's i-th place, 0 for none, which is also what SkyDemon
// saves where nobody filled it in.
func armAt(a *flightplan.Aircraft, i int) float64 {
	if i >= len(a.ArmsMM) {
		return 0
	}

	return a.ArmsMM[i]
}

// withoutArm are the names of a's places that have no arm, of those that
// count, and whether there are any, also without a name.
func withoutArm(a *flightplan.Aircraft, counts func(i int) bool) ([]string, bool) {
	var out []string

	for i, l := range a.Defaults {
		if whole(armAt(a, i)) == 0 && counts(i) {
			out = append(out, l.Name)
		}
	}

	return named(out), len(out) > 0
}

// withoutPlace are the names of the loads of k's route that its aircraft has
// no place for, or too few places, or none that says it is for them, see
// placed and seated, and whether there are any.
func (k *pick) withoutPlace() ([]string, bool) {
	out := slices.Concat(k.Crowd.Names, k.Crowd.Guessed)

	for _, l := range k.Loads[len(k.Craft.Plane.Defaults):] {
		if l.Amount > 0 {
			out = append(out, l.Name)
		}
	}

	return named(out), len(out) > 0
}

// seating is what the names of an aircraft's places say of who sits there,
// see pick.piloted and pick.placed.
type seating struct{ Piloted, Placed bool }

// seating is that of k. It takes far longer than all else of a balance, and
// is the same for each altitude and power, so its route keeps it.
func (k *pick) seating() seating {
	out, ok := k.Route.Seatings[k.Craft]
	if ok {
		return out
	}

	out = seating{Piloted: k.piloted(), Placed: k.placed()}

	if k.Route.Seatings == nil {
		k.Route.Seatings = map[*craft]seating{}
	}

	k.Route.Seatings[k.Craft] = out

	return out
}

// placed reports whether what SimBrief planned has places of its own in the
// aircraft its plan was loaded into: true for SkyDemon's own routes. A plan
// that was loaded into none, as its aircraft isn't here, has SkyDemon's usual
// loads instead, which are other people.
func (k *pick) placed() bool {
	plan := k.Route.File.SimBrief

	return plan == nil || !plan.Payload.Known ||
		len(k.Route.Route.Loads) > 0 && simbrief.Placed(plan, k.Route.Craft.Plane)
}

// piloted reports whether somebody sits in k's aircraft, and of a SimBrief
// plan also the pilot: SkyDemon saves 0 for everybody where nobody filled in
// the weights.
func (k *pick) piloted() bool {
	plan, c := k.Route.File.SimBrief, k.Route.Craft
	if plan != nil && c != nil && !simbrief.Piloted(plan, c.Plane) {
		return false
	}

	if n, _ := simbrief.Aboard(k.Loads); n > 0 {
		return true
	}

	// The aircraft may name its seats in words that aren't known here, but
	// not where one is the pilot's by its name.
	kinds := simbrief.SeatKinds(k.Loads)
	if slices.Contains(kinds, simbrief.KindPilot) {
		return false
	}

	for i, l := range k.Loads {
		if isPayload(l) && kinds[i] == "" {
			return true
		}
	}

	return false
}

// named are names, each once, without empty ones.
func named(names []string) []string {
	var out []string

	for _, name := range names {
		if name != "" && !slices.Contains(out, name) {
			out = append(out, name)
		}
	}

	return out
}

// spot is a place in an envelope.
type spot struct{ ArmMM, Kg float64 }

// shown is p as it is said, and drawn as the line has it.
func (p spot) shown() *BalancePoint { return &BalancePoint{MM: whole(p.ArmMM), Kg: whole(p.Kg)} }

func (p spot) drawn() ArmAndMass { return ArmAndMass{tenth(p.ArmMM), tenth(p.Kg)} }

// loading is an aircraft as loaded.
type loading struct {
	// Kg is its mass at the takeoff, with the fuel, and Dry its moment about
	// the datum without, in kg mm.
	Kg, Dry float64
	// Tanks are as filled, and emptied one after the other, in this order:
	// TaxiedKg of them until the takeoff, also by flights before without
	// refuelling.
	Tanks    []tank
	TaxiedKg float64
}

// tank is what a tank holds.
type tank struct{ Kg, ArmMM float64 }

// loading is the flight's aircraft, its tanks in SkyDemon's order.
func (s *sums) loading() loading {
	a := s.Pick.Craft.Plane
	out := loading{Kg: s.TakeoffKg, Dry: a.EmptyKg * a.EmptyArmMM, Tanks: nil, TaxiedKg: -s.FuelKg}

	for i := range a.Defaults {
		l := s.Pick.Loads[i]
		if !l.Fuel {
			out.Dry += l.Amount * armAt(a, i)

			continue
		}

		one := tank{Kg: l.Amount * kgPerSaved(a), ArmMM: armAt(a, i)}
		out.Tanks, out.TaxiedKg = append(out.Tanks, one), out.TaxiedKg+one.Kg
	}

	return out
}

// after is where the aircraft is once so many kg of fuel are burned since
// the takeoff.
func (l *loading) after(burnedKg float64) spot {
	moment, left := l.Dry, l.TaxiedKg+burnedKg

	for _, t := range l.Tanks {
		took := min(t.Kg, left)
		moment += (t.Kg - took) * t.ArmMM
		left -= took
	}

	kg := l.Kg - burnedKg

	return spot{ArmMM: moment / kg, Kg: kg}
}

// line is the way between two amounts of fuel burned, to draw it: it bends,
// if by little.
func (l *loading) line(from, to float64) []ArmAndMass {
	out := make([]ArmAndMass, 0, lineParts+1)
	for i := range lineParts + 1 {
		out = append(out, l.after(from+(to-from)*float64(i)/lineParts).drawn())
	}

	return out
}

// mixed is all tanks as one that is emptied from all of them alike.
func mixed(tanks []tank) tank {
	var out tank

	for _, t := range tanks {
		if t.Kg > 0 {
			out.Kg += t.Kg
			out.ArmMM += t.Kg * t.ArmMM
		}
	}

	if out.Kg > 0 {
		out.ArmMM /= out.Kg
	}

	return out
}

// orders are l with its tanks emptied all alike first, which is the way that
// is shown, then from the front to the back, and from the back to the front:
// only the first where these are the same.
func (l *loading) orders() []loading {
	ways := [][]tank{{mixed(l.Tanks)}}

	forth := slices.DeleteFunc(slices.Clone(l.Tanks), func(t tank) bool { return t.Kg <= 0 })
	slices.SortStableFunc(forth, func(a, b tank) int { return cmp.Compare(a.ArmMM, b.ArmMM) })

	if len(forth) > 0 && forth[0].ArmMM != forth[len(forth)-1].ArmMM {
		back := slices.Clone(forth)
		slices.Reverse(back)

		ways = append(ways, forth, back)
	}

	out := make([]loading, 0, len(ways))
	for _, tanks := range ways {
		one := *l
		one.Tanks = tanks
		out = append(out, one)
	}

	return out
}

// judged is how the flight stands to limits, with its tanks emptied in each
// of orders, the first one the shown one, and which of them it is beyond.
// After the landing only what can be used is burned.
func (s *sums) judged(limits *envelope, orders []loading) (BalanceState, []Breach) {
	if all, always := limits.broken(orders, 0, s.BurnedKg); always {
		return BalanceOutside, s.told(all, false)
	} else if len(all) > 0 {
		return BalanceTanks, s.told(all, false)
	}

	_, usable := s.Pick.fuel()
	last := (usable - s.Pick.taxi()) * kgPerSaved(s.Pick.Craft.Plane)

	if all, _ := limits.broken(orders, s.BurnedKg, max(last, s.BurnedKg)); len(all) > 0 {
		return BalanceLater, s.told(all, true)
	}

	return BalanceInside, nil
}

// told are breaches for the page, those of the way shown first, and else the
// first to come first: when each begins, but for later ones, after the
// landing, and what is left in the tanks then.
func (s *sums) told(all []breach, later bool) []Breach {
	slices.SortStableFunc(all, func(a, b breach) int {
		switch {
		case a.Tanks == b.Tanks:
			return cmp.Or(cmp.Compare(a.FromKg, b.FromKg), cmp.Compare(a.Side, b.Side))
		case b.Tanks:
			return -1
		}

		return 1
	})

	out := make([]Breach, 0, len(all))

	for _, b := range all {
		one := Breach{
			Limit: balanceLimit(b.Side), By: b.By, Min: nil, Left: s.leftAfter(b.FromKg),
			Tanks: b.Tanks,
		}
		if !later {
			one.Min = new(s.minuteAfter(b.FromKg))
		}

		out = append(out, one)
	}

	return out
}

// burnedFuel is so many kg of fuel in the unit SkyDemon saves it in.
func (s *sums) burnedFuel(kg float64) float64 { return kg / kgPerSaved(s.Pick.Craft.Plane) }

// leftAfter is the usable fuel left once so many kg are burned, as shown, and
// minuteAfter when that is.
func (s *sums) leftAfter(kg float64) float64 {
	return max(s.leftAt(PathPoint{Fuel: s.burnedFuel(kg)}), 0)
}

func (s *sums) minuteAfter(kg float64) int {
	if kg <= 0 {
		return 0
	}

	return minutes(s.Flown.whereBurned(s.burnedFuel(kg)))
}

// room is how near the flight comes to each of limits up to its landing, the
// nearest first: by its share of the envelope, as mm and kg don't compare. It
// is nearest where it exactly is, not from where the number as shown is the
// least, but at the takeoff where that has the same number.
func (s *sums) room(limits *envelope, loaded *loading) []Margin {
	var when [sides]float64

	takeoff := limits.stand(loaded.after(0))
	nearest := takeoff

	for _, burned := range limits.along(loaded, 0, s.BurnedKg) {
		for side, one := range limits.stand(loaded.after(burned)) {
			if one.By > nearest[side].By {
				nearest[side], when[side] = one, burned
			}
		}
	}

	for side, one := range takeoff {
		if nearest[side].Shown <= one.Shown {
			nearest[side], when[side] = one, 0
		}
	}

	order := []int{sideHeavy, sideLight, sideForward, sideAft}

	share := func(side int) float64 {
		size := limits.WidthMM
		if side == sideHeavy || side == sideLight {
			size = limits.HighestKg - limits.LowestKg
		}

		return float64(-nearest[side].Shown) / size
	}

	slices.SortStableFunc(order, func(a, b int) int { return cmp.Compare(share(a), share(b)) })

	out := make([]Margin, 0, len(order))
	for _, side := range order {
		out = append(out, Margin{
			Limit: balanceLimit(side), By: -nearest[side].Shown, Min: s.minuteAfter(when[side]),
		})
	}

	return out
}

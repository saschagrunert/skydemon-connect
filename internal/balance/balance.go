// Package balance works out where a flight is in its aircraft's weight and
// balance envelope as SkyDemon has it, from the takeoff to the landing and on
// until no fuel is left: for the planner's page and, as a picture with its
// words, for the EFB app. It knows neither files nor plans, only the Flight
// it is given.
package balance

import (
	"cmp"
	"math"
	"slices"

	"github.com/saschagrunert/skydemon-connect/internal/flightplan"
	"github.com/saschagrunert/skydemon-connect/internal/route"
)

// lineParts is into how many parts a line to draw is cut.
const lineParts = 8

// Flight is a flight as its balance goes by it.
type Flight struct {
	Plane *flightplan.Aircraft
	// Loads are the people, the baggage and the fuel at the start, by Plane's
	// places, in its order, then those it has no place for, in SkyDemon's
	// units, see route.Load.
	Loads []route.Load
	// KgPerSaved is the mass of a unit of fuel as SkyDemon saves it, 0 where
	// not known.
	KgPerSaved float64
	// TakeoffKg is the mass at the takeoff, FuelKg what of it is fuel, and
	// BurnedKg what of that is burned up to the landing.
	TakeoffKg, FuelKg, BurnedKg float64
	// UsableKg is what of the fuel at the takeoff can be used, for Later.
	UsableKg float64
	// Fueled is whether it is known what is in the tanks, Piloted whether
	// somebody sits in the aircraft, and Placed whether all others have
	// places of their own there.
	Fueled, Piloted, Placed bool
	// Homeless are the names of the loads without a place, and Unplaced is
	// whether there are any, also without a name.
	Homeless []string
	Unplaced bool
	// MinuteAfter is when so many kg of fuel are burned, in minutes after the
	// takeoff, and LeftAfter the usable fuel left then, in the unit it is
	// shown in.
	MinuteAfter func(kg float64) int
	LeftAfter   func(kg float64) float64
}

// State is whether a flight stays within its aircraft's envelope.
type State string

// The states of a balance.
const (
	Inside  State = "inside"
	Later   State = "later"
	Outside State = "outside"
	Tanks   State = "tanks"
	Unknown State = "unknown"
)

// Balance is where a flight is in its aircraft's envelope as fuel burns.
type Balance struct {
	State    State        `json:"state"`
	Missing  []Missing    `json:"missing"`
	Envelope *Envelope    `json:"envelope"`
	Takeoff  *Point       `json:"takeoff"`
	Landing  *Point       `json:"landing"`
	NoFuel   *Point       `json:"noFuel"`
	Path     []ArmAndMass `json:"path"`
	Rest     []ArmAndMass `json:"rest"`
	Outside  []Breach     `json:"outside"`
	Room     []Margin     `json:"room"`
}

// MissingWhat is what a balance can't be worked out without.
type MissingWhat string

// What may be missing.
const (
	MissingEnvelope     MissingWhat = "envelope"
	MissingEnvelopeType MissingWhat = "envelope-type"
	MissingCorners      MissingWhat = "corners"
	MissingCrossing     MissingWhat = "crossing"
	MissingMaximum      MissingWhat = "maximum"
	MissingEmptyWeight  MissingWhat = "empty-weight"
	MissingEmptyArm     MissingWhat = "empty-arm"
	MissingFuel         MissingWhat = "fuel"
	MissingFuelWeight   MissingWhat = "fuel-weight"
	MissingArms         MissingWhat = "arms"
	MissingPilot        MissingWhat = "pilot"
	MissingPlaces       MissingWhat = "places"
)

// Missing is something a balance can't be worked out without.
type Missing struct {
	What   MissingWhat `json:"what"`
	Places []string    `json:"places"`
}

// Envelope is an aircraft's weight and balance envelope.
type Envelope struct {
	Corners []ArmAndMass `json:"corners"`
	MaxKg   *float64     `json:"maxKg"`
	Lateral bool         `json:"lateral"`
}

// ArmAndMass is a place in an envelope, in mm and kg: a list in the JSON.
type ArmAndMass [2]float64

// Point is a place in an envelope as it is said.
type Point struct {
	MM int `json:"mm"`
	Kg int `json:"kg"`
}

// Limit is a limit of an envelope.
type Limit string

// The limits, by what is wrong beyond them.
const (
	TooForward Limit = "forward"
	TooAft     Limit = "aft"
	TooHeavy   Limit = "heavy"
	TooLight   Limit = "light"
)

// Breach is a limit a flight is beyond.
type Breach struct {
	Limit Limit   `json:"limit"`
	By    int     `json:"by"`
	Min   *int    `json:"min"`
	Left  float64 `json:"left"`
	Tanks bool    `json:"tanks"`
}

// Margin is how far a flight stays from a limit.
type Margin struct {
	Limit Limit `json:"limit"`
	By    int   `json:"by"`
	Min   int   `json:"min"`
}

// AircraftBalance is an aircraft's envelope with the empty aircraft in it.
type AircraftBalance struct {
	Missing  []Missing `json:"missing"`
	Envelope *Envelope `json:"envelope"`
	Empty    *Point    `json:"empty"`
}

// Of is where the flight is in its aircraft's envelope, from the takeoff to
// the landing and on until no fuel is left.
//
// SkyDemon's file doesn't say which tank is emptied first, so the fuel is
// taken from all tanks alike, by what each holds. Whether another order would
// change the verdict is told by the two that move the center of gravity the
// most: the front tanks first, and the rear ones first, from the taxiing on.
func Of(f *Flight) *Balance {
	out := &Balance{State: Unknown}
	a := f.Plane

	limits, what := envelopeOf(a)

	out.Missing = f.unbalanced(what)
	if len(out.Missing) > 0 {
		return out
	}

	filled := f.loading()
	orders := filled.orders()
	loaded := &orders[0]

	out.State, out.Outside = f.judged(limits, orders)
	if out.State == Inside || out.State == Later {
		out.Room = f.room(limits, loaded)
	}

	out.Envelope = shownEnvelope(a)
	out.Takeoff = loaded.after(0).shown()
	out.Landing = loaded.after(f.BurnedKg).shown()
	out.NoFuel = loaded.after(f.FuelKg).shown()
	out.Path = loaded.line(0, f.BurnedKg)
	out.Rest = loaded.line(f.BurnedKg, f.FuelKg)

	return out
}

// unbalanced is what a balance of f can't be worked out without, what of its
// envelope first, "" for a whole one.
func (f *Flight) unbalanced(what MissingWhat) []Missing {
	a := f.Plane
	bare, armless := withoutArm(a, func(i int) bool { return f.Loads[i].Amount > 0 })

	var out missing

	out.empty(a, what)
	out.add(!f.Fueled, MissingFuel, nil)
	out.add(f.KgPerSaved <= 0, MissingFuelWeight, nil)
	out.add(armless, MissingArms, bare)
	out.add(!f.Piloted, MissingPilot, nil)
	out.add(f.Unplaced || !f.Placed, MissingPlaces, named(f.Homeless))

	return out
}

// OfAircraft is a's envelope with the empty aircraft in it, for the planner's
// page of it: with what a unit of its fuel weighs, see Flight.KgPerSaved.
func OfAircraft(a *flightplan.Aircraft, kgPerSaved float64) *AircraftBalance {
	limits, what := envelopeOf(a)
	bare, armless := withoutArm(a, func(int) bool { return true })

	var all missing

	weighed := all.empty(a, what)
	all.add(kgPerSaved <= 0, MissingFuelWeight, nil)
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
type missing []Missing

// add notes what, of places, where it is missing.
func (m *missing) add(is bool, what MissingWhat, places []string) {
	if is {
		*m = append(*m, Missing{What: what, Places: places})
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
func (p spot) shown() *Point { return &Point{MM: whole(p.ArmMM), Kg: whole(p.Kg)} }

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
func (f *Flight) loading() loading {
	a := f.Plane
	out := loading{
		Kg: f.TakeoffKg, Dry: a.EmptyKg * a.EmptyArmMM, Tanks: nil, TaxiedKg: -f.FuelKg,
	}

	for i := range a.Defaults {
		l := f.Loads[i]
		if !l.Fuel {
			out.Dry += l.Amount * armAt(a, i)

			continue
		}

		one := tank{Kg: l.Amount * f.KgPerSaved, ArmMM: armAt(a, i)}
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
func (f *Flight) judged(limits *envelope, orders []loading) (State, []Breach) {
	if all, always := limits.broken(orders, 0, f.BurnedKg); always {
		return Outside, f.told(all, false)
	} else if len(all) > 0 {
		return Tanks, f.told(all, false)
	}

	last := max(f.UsableKg, f.BurnedKg)
	if all, _ := limits.broken(orders, f.BurnedKg, last); len(all) > 0 {
		return Later, f.told(all, true)
	}

	return Inside, nil
}

// told are breaches for the page, those of the way shown first, and else the
// first to come first: when each begins, but for later ones, after the
// landing, and what is left in the tanks then.
func (f *Flight) told(all []breach, later bool) []Breach {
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
			Limit: balanceLimit(b.Side), By: b.By, Min: nil, Left: f.LeftAfter(b.FromKg),
			Tanks: b.Tanks,
		}
		if !later {
			one.Min = new(f.MinuteAfter(b.FromKg))
		}

		out = append(out, one)
	}

	return out
}

// room is how near the flight comes to each of limits up to its landing, the
// nearest first: by its share of the envelope, as mm and kg don't compare.
func (f *Flight) room(limits *envelope, loaded *loading) []Margin {
	nearest, when := limits.closest(loaded, 0, f.BurnedKg)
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
			Limit: balanceLimit(side), By: -nearest[side].Shown, Min: f.MinuteAfter(when[side]),
		})
	}

	return out
}

// closest is where a way comes nearest to each side of e between two amounts
// of fuel burned, or the furthest beyond it, and with how much burned: where
// it exactly does, not from where the number as shown is that, but at the
// start where that has the same number.
func (e *envelope) closest(way *loading, from, until float64) (standing, [sides]float64) {
	start := e.stand(way.after(from))
	nearest := start

	var when [sides]float64
	for side := range when {
		when[side] = from
	}

	for _, burned := range e.along(way, from, until) {
		for side, one := range e.stand(way.after(burned)) {
			if one.By > nearest[side].By {
				nearest[side], when[side] = one, burned
			}
		}
	}

	for side, one := range start {
		if nearest[side].Shown <= one.Shown {
			nearest[side], when[side] = one, from
		}
	}

	return nearest, when
}

// whole and tenth round half up, as the planner does: to a whole number and to
// a tenth.
func whole(v float64) int { return int(math.Floor(v + 0.5)) } //nolint:mnd // the half

func tenth(v float64) float64 { return float64(whole(v*10)) / 10 } //nolint:mnd // tenths

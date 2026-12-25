package webplan

import (
	"fmt"
	"math"
	"slices"
	"strconv"
	"strings"
	"testing"

	"github.com/saschagrunert/skydemon-connect/internal/flightplan"
	"github.com/saschagrunert/skydemon-connect/internal/route"
)

// balanceTest is a made-up flight of an hour: empty 800 kg at 2,400 mm, with
// a pilot of 80 kg at 2,300 mm and 120 kg of fuel at 2,600 mm, of which it
// burns 60 kg. So it takes off with 1,000 kg at 2,416 mm:
//
//	(800 * 2,400 + 80 * 2,300 + 120 * 2,600) / 1,000
//
// It lands with 940 kg at 2,404.3 mm, and has 880 kg at 2,390.9 mm without
// fuel. Its envelope is from 2,300 to 2,500 mm and from 700 to 1,100 kg.
type balanceTest struct {
	Name string
	// Envelope is another one, as SkyDemon has it, MaxKg a maximum weight.
	Envelope string
	MaxKg    float64
	// Tanks are other tanks, Burned what is burned otherwise, and Taxied
	// what is before the takeoff.
	Tanks          []tank
	Burned, Taxied float64
	// Change is what else is otherwise.
	Change func(s *sums)
	Want   string
}

const balanceBox = "2300,700,2300,1100,2500,1100,2500,700"

// sums are the flight's, weighed.
func (tc *balanceTest) sums(t *testing.T) *sums {
	t.Helper()

	envelope, burned, tanks := tc.Envelope, tc.Burned, tc.Tanks
	if envelope == "" {
		envelope = balanceBox
	}

	if burned == 0 {
		burned = 60
	}

	if tanks == nil {
		tanks = []tank{{Kg: 120, ArmMM: 2600}}
	}

	plane := &flightplan.Aircraft{
		FuelMass: true, EmptyKg: 800, EmptyArmMM: 2400, MaxKg: tc.MaxKg,
		Limits: limitsOf(t, envelope), LimitsType: flightplan.LimitsByArm,
		Defaults: []route.Load{{Name: "Pilot", Amount: 80}, {Name: "Rear Seats"}},
		ArmsMM:   []float64{2300, 0},
		Flown:    route.Performance{TaxiFuel: tc.Taxied},
	}

	for _, one := range tanks {
		plane.Defaults = append(
			plane.Defaults,
			route.Load{Name: "Tank", Fuel: true, Amount: one.Kg},
		)
		plane.ArmsMM = append(plane.ArmsMM, one.ArmMM)
	}

	s := &sums{
		Pick: &pick{
			Route: &planned{File: &opened{}},
			Craft: &craft{Plane: plane}, Loads: slices.Clone(plane.Defaults),
		},
		PerSaved: 1, Fueled: true, Usable: 120, Taxi: tc.Taxied,
		Flown: &flown{Path: []PathPoint{{}, {NM: 100, Min: 60, Fuel: burned}}},
	}

	if tc.Change != nil {
		tc.Change(s)
	}

	s.weigh()

	return s
}

// limitsOf are the corners of an envelope as SkyDemon has it.
func limitsOf(t *testing.T, envelope string) []flightplan.Limit {
	t.Helper()

	var out []flightplan.Limit

	for corner := range slices.Chunk(strings.Split(envelope, ","), 2) {
		arm, err := strconv.ParseFloat(corner[0], 64)
		if err != nil {
			t.Fatal(err)
		}

		kg, err := strconv.ParseFloat(corner[1], 64)
		if err != nil {
			t.Fatal(err)
		}

		out = append(out, flightplan.Limit{ArmMM: arm, Kg: kg})
	}

	return out
}

// saidOf is a balance in short: its state, the limits it is outside of as
// "aft 6@0 120", 6 mm from the start on with 120 left, by the tanks where
// the state doesn't say so, and the nearest one otherwise as "heavy 100@0",
// or what is missing.
func saidOf(b *Balance) string {
	out := make([]string, 0, 1+len(b.Missing)+len(b.Outside))
	out = append(out, string(b.State))

	for _, m := range b.Missing {
		one := string(m.What)
		if len(m.Places) > 0 {
			one = fmt.Sprintf("%s %q", m.What, m.Places)
		}

		out = append(out, one)
	}

	for _, one := range b.Outside {
		at := ""
		if one.Min != nil {
			at = strconv.Itoa(*one.Min)
		}

		said := fmt.Sprintf("%s %d@%s %v", one.Limit, one.By, at, one.Left)
		if one.Tanks && b.State != BalanceTanks {
			said += " by the tanks"
		}

		out = append(out, said)
	}

	said := strings.Join(out, ", ")
	if len(b.Room) > 0 {
		said += fmt.Sprintf("; %s %d@%d", b.Room[0].Limit, b.Room[0].By, b.Room[0].Min)
	}

	return said
}

// check compares the balance of tc with what it is to be.
func (tc *balanceTest) check(t *testing.T) {
	t.Helper()

	got := tc.sums(t).balance()
	if said := saidOf(got); said != tc.Want {
		t.Errorf("%s: %s, want %s", tc.Name, said, tc.Want)
	}

	checkBalance(t, tc.Name, got)
}

// checkBalance fails for a balance that contradicts itself.
func checkBalance(tb testing.TB, name string, b *Balance) {
	tb.Helper()

	known := b.State != BalanceUnknown
	if known != (len(b.Missing) == 0) || known != (b.Envelope != nil) ||
		known != (b.Takeoff != nil && b.Landing != nil && b.NoFuel != nil) ||
		known != (len(b.Path) > 1) || known != (len(b.Rest) > 1) {
		tb.Fatalf("%s: %s, but %+v", name, b.State, b)
	}

	if (len(b.Outside) > 0) != (known && b.State != BalanceInside) ||
		(len(b.Room) == int(sides)) != (b.State == BalanceInside || b.State == BalanceLater) {
		tb.Errorf("%s: %s, outside %+v, room %+v", name, b.State, b.Outside, b.Room)
	}

	for i, one := range b.Outside {
		if one.By < 1 || one.Left < 0 || (one.Min == nil) != (b.State == BalanceLater) ||
			!one.Tanks && (b.State == BalanceTanks || i > 0 && b.Outside[i-1].Tanks) ||
			one.Tanks && i == 0 && b.State == BalanceOutside {
			tb.Errorf("%s: %s, outside %+v", name, b.State, b.Outside)
		}
	}

	for _, one := range b.Room {
		if one.By < 0 {
			tb.Errorf("%s: room %+v", name, one)
		}
	}

	if !known {
		return
	}

	for _, one := range []struct {
		at   ArmAndMass
		want *BalancePoint
	}{
		{b.Path[0], b.Takeoff},
		{b.Path[len(b.Path)-1], b.Landing},
		{b.Rest[0], b.Landing},
		{b.Rest[len(b.Rest)-1], b.NoFuel},
	} {
		if math.Abs(one.at[0]-float64(one.want.MM)) > 0.5501 ||
			math.Abs(one.at[1]-float64(one.want.Kg)) > 0.5501 {
			tb.Errorf("%s: drawn at %v, said %+v", name, one.at, *one.want)
		}
	}
}

// The figures worked out by hand, see balanceTest.
func TestBalance(t *testing.T) {
	t.Parallel()

	got := (&balanceTest{MaxKg: 1050.16}).sums(t).balance()

	if *got.Takeoff != (BalancePoint{MM: 2416, Kg: 1000}) ||
		*got.Landing != (BalancePoint{MM: 2404, Kg: 940}) ||
		*got.NoFuel != (BalancePoint{MM: 2391, Kg: 880}) {
		t.Errorf("%+v, %+v, %+v", *got.Takeoff, *got.Landing, *got.NoFuel)
	}

	// Half of the trip fuel burned is 970 kg at 2,410.3 mm.
	if len(got.Path) != 9 || got.Path[0] != (ArmAndMass{2416, 1000}) ||
		got.Path[4] != (ArmAndMass{2410.3, 970}) || got.Path[8] != (ArmAndMass{2404.3, 940}) ||
		got.Rest[8] != (ArmAndMass{2390.9, 880}) {
		t.Errorf("path %v, rest %v", got.Path, got.Rest)
	}

	if got.State != BalanceInside || !slices.Equal(got.Room, []Margin{
		{TooHeavy, 50, 0}, {TooAft, 84, 0}, {TooForward, 104, 60}, {TooLight, 240, 60},
	}) {
		t.Errorf("%s, %+v", got.State, got.Room)
	}

	if *got.Envelope.MaxKg != 1050.2 || got.Envelope.Lateral ||
		!slices.Equal(got.Envelope.Corners, []ArmAndMass{
			{2300, 700}, {2300, 1100}, {2500, 1100}, {2500, 700},
		}) {
		t.Errorf("%+v", *got.Envelope)
	}
}

// Every limit is told with when the flight passes it, and by how much it is
// outside at most.
func TestBalanceLimits(t *testing.T) {
	t.Parallel()

	unusable := func(s *sums) { s.Pick.Craft.Plane.FuelUnusable, s.Usable = 10, 110 }

	for _, tc := range []balanceTest{
		{Name: "inside", Want: "inside; heavy 100@0"},
		{
			Name: "too heavy for the envelope", Envelope: "2300,700,2300,980,2500,980,2500,700",
			Want: "outside, heavy 20@0 120",
		},
		{Name: "above the maximum weight", MaxKg: 990, Want: "outside, heavy 10@0 120"},
		{Name: "at the maximum weight", MaxKg: 1000, Want: "inside; heavy 0@0"},
		{Name: "a maximum above the envelope", MaxKg: 1200, Want: "inside; heavy 100@0"},
		{
			Name: "too light", Envelope: "2300,950,2300,1100,2500,1100,2500,950",
			Want: "outside, light 10@50 70",
		},
		{
			// 1,000 - 31.58 kg are at 2,410 mm.
			Name: "too far forward", Envelope: "2410,700,2410,1100,2500,1100,2500,700",
			Want: "outside, forward 6@32 88.4",
		},
		{
			Name: "too far aft", Envelope: "2300,700,2300,1100,2410,1100,2410,700",
			Want: "outside, aft 6@0 120",
		},
		{
			// Aft at 1,000 kg, but not at the 980 kg that it may weigh.
			Name: "too heavy and too far aft", Envelope: "2300,700,2300,980,2410,980,2500,700",
			Want: "outside, aft 6@0 120, heavy 20@0 120",
		},
		{
			// 80 kg burned are at 2,400 mm.
			Name: "too far forward after the landing", Envelope: "2400,700,2400,1100,2500,1100,2500,700",
			Want: "later, forward 9@ 40; forward 4@60",
		},
		{
			Name: "too light after the landing", Envelope: "2300,890,2300,1100,2500,1100,2500,890",
			Want: "later, light 10@ 10; light 50@60",
		},
		{
			// Inside at the takeoff and at the landing: from 975 to 955 kg it
			// starts at 2,460 mm, and half a kg into that is on the edge.
			Name: "over a hollow",
			Envelope: "2300,700,2300,955,2460,955,2460,975,2300,975," +
				"2300,1100,2500,1100,2500,700",
			Want: "outside, forward 53@26 94.5",
		},
		{
			// 971.2 kg are at 2,410.6 mm, the slanted side at 2,431.1 mm there,
			// and half a kg less is on the level one.
			Name: "over a hollow with a level side",
			Envelope: "2300,700,2300,970.7,2440,970.7,2300,978.7," +
				"2300,1100,2500,1100,2500,700",
			Want: "outside, forward 20@28 91.9",
		},
		{
			// 970 kg are at 2,410.3 mm, 978.7 kg at the 2,412 mm it starts at.
			Name:     "over the point of a hollow",
			Envelope: "2300,700,2420,970,2300,1100,2500,1100,2500,700",
			Want:     "outside, forward 10@21 98.7",
		},
		{
			Name:     "up to the point of a hollow",
			Envelope: "2300,700,2411,970,2300,1100,2500,1100,2500,700",
			Want:     "inside; forward 0@30",
		},
		{
			// From 2,398 to 2,394.7 mm, which is 2,395 mm from 46 minutes on.
			Name: "slowly to a straight limit", Tanks: []tank{{Kg: 120, ArmMM: 2450}},
			Envelope: "2380,700,2380,1100,2500,1100,2500,700", Want: "inside; forward 15@60",
		},
		{
			// From 2,391.4 to 2,391.2 mm: the page shows no difference.
			Name: "hardly to a straight limit", Tanks: []tank{{Kg: 120, ArmMM: 2395}},
			Envelope: "2380,700,2380,1100,2500,1100,2500,700", Want: "inside; forward 11@0",
		},
		{
			Name: "burning more than it has", Burned: 500,
			Envelope: "2300,890,2300,1100,2500,1100,2500,890", Want: "outside, light 10@13 10",
		},
		{
			// The last 10 kg can't be used, so it never weighs less than 890.
			Name: "too light without the unusable fuel", Change: unusable,
			Envelope: "2300,890,2300,1100,2500,1100,2500,890", Want: "inside; light 50@60",
		},
		{
			Name: "too light with the unusable fuel", Change: unusable,
			Envelope: "2300,895,2300,1100,2500,1100,2500,895", Want: "later, light 5@ 5; light 45@60",
		},
		{
			Name: "burning some of the unusable fuel", Change: unusable, Burned: 115,
			Envelope: "2300,890,2300,1100,2500,1100,2500,890", Want: "outside, light 5@57 0",
		},
	} {
		tc.check(t)
	}
}

// Which tank is emptied first matters only where their arms differ: the
// flight then moves by up to 25 mm more to either side.
func TestBalanceTanks(t *testing.T) {
	t.Parallel()

	apart := []tank{{Kg: 60, ArmMM: 3000}, {Kg: 0, ArmMM: 100}, {Kg: 60, ArmMM: 2200}}

	for _, tc := range []balanceTest{
		{Name: "any way", Tanks: apart, Want: "inside; heavy 100@0"},
		{
			// 42.6 kg out of the rear one are at 2,390 mm.
			Name: "the rear one first", Tanks: apart,
			Envelope: "2390,700,2390,1100,2500,1100,2500,700", Want: "tanks, forward 11@43 77.4",
		},
		{
			Name: "the front one first", Tanks: apart,
			Envelope: "2300,700,2300,1100,2425,1100,2425,700", Want: "tanks, aft 5@40 80",
		},
		{
			// Outside from both alike too, from 2,404 mm, but with the front
			// one first it only goes aft.
			Name: "not the front one first", Tanks: apart,
			Envelope: "2408,700,2408,1100,2500,1100,2500,700", Want: "tanks, forward 29@14 106.5",
		},
		{
			Name: "outside any way", Tanks: apart,
			Envelope: "2300,700,2300,1100,2410,1100,2410,700", Want: "outside, aft 6@0 120",
		},
		{
			// 50.4 kg out of the rear one are at 2,385 mm.
			Name: "the rear one first, after the landing", Tanks: apart, Burned: 30,
			Envelope: "2385,700,2385,1100,2500,1100,2500,700",
			Want:     "later, forward 6@ 69.6 by the tanks; forward 25@60",
		},
		{
			// 102.4 kg out of both are at 2,395 mm, and nothing left at 2,390.9
			// mm. With the rear one first it is up to 16 mm.
			Name: "any one first, after the landing", Tanks: apart, Burned: 30,
			Envelope: "2395,700,2395,1100,2500,1100,2500,700",
			Want:     "later, forward 4@ 17.6; forward 15@60",
		},
		{
			// 10 kg out of the front one for the taxiing and 42.6 kg more are at
			// 2,428 mm, and all of its 60 kg at 2,429.8 mm.
			Name: "the front one first, also to taxi", Tanks: apart, Taxied: 10,
			Envelope: "2300,700,2300,1100,2428,1100,2428,700", Want: "tanks, aft 2@43 67.4",
		},
		{
			// 990 kg are at 2,414.1 mm, but at 2,418.2 mm with 10 kg less in the
			// front one only.
			Name: "the front one first, at the takeoff", Tanks: apart, Taxied: 10, Burned: 1,
			Envelope: "2300,700,2300,1100,2417,1100,2417,700", Want: "tanks, aft 1@0 110",
		},
		{
			// It is 1 kg too heavy any way, but too far aft only with the front
			// one first, from 40 kg on.
			Name: "one limit any way, another by the tanks", Tanks: apart, MaxKg: 999,
			Envelope: "2300,700,2300,1100,2425,1100,2425,700",
			Want:     "outside, heavy 1@0 120, aft 5@40 80 by the tanks",
		},
		{
			Name: "of the same arm", Tanks: []tank{{Kg: 60, ArmMM: 2600}, {Kg: 60, ArmMM: 2600}},
			Envelope: "2410,700,2410,1100,2500,1100,2500,700", Want: "outside, forward 6@32 88.4",
		},
	} {
		tc.check(t)
	}
}

// Without what it takes there is no balance, but the reason, and only what
// has something on it needs an arm.
func TestBalanceMissing(t *testing.T) {
	t.Parallel()

	plane := func(change func(a *flightplan.Aircraft)) func(s *sums) {
		return func(s *sums) { change(s.Pick.Craft.Plane) }
	}

	// Nobody on the pilot's seat, but 12 kg on a place of the name.
	pilotless := func(name string) func(s *sums) {
		return func(s *sums) {
			s.Pick.Craft.Plane.ArmsMM[1] = 2600
			s.Pick.Loads[0].Amount, s.Pick.Loads[1] = 0, route.Load{Name: name, Amount: 12}
		}
	}

	for _, tc := range []balanceTest{
		{
			Name:   "no envelope",
			Change: plane(func(a *flightplan.Aircraft) { a.Limits, a.LimitsType = nil, "" }),
			Want:   "unknown, envelope",
		},
		{
			Name:   "one of moments",
			Change: plane(func(a *flightplan.Aircraft) { a.Limits, a.LimitsType = nil, "Moment" }),
			Want:   "unknown, envelope-type",
		},
		{
			Name:   "one not read",
			Change: plane(func(a *flightplan.Aircraft) { a.Limits = nil }), Want: "unknown, corners",
		},
		{Name: "a line", Envelope: "2300,700,2400,900,2500,1100", Want: "unknown, corners"},
		{
			Name: "crossing", Envelope: "2300,700,2500,1100,2300,1100,2500,700",
			Want: "unknown, crossing",
		},
		{Name: "a maximum below it", MaxKg: 690, Want: "unknown, maximum"},
		{
			Name:   "no empty weight",
			Change: plane(func(a *flightplan.Aircraft) { a.EmptyKg = 0 }), Want: "unknown, empty-weight",
		},
		{
			Name:   "no empty arm",
			Change: plane(func(a *flightplan.Aircraft) { a.EmptyArmMM = 0 }), Want: "unknown, empty-arm",
		},
		{
			Name: "no fuel known", Change: func(s *sums) { s.Fueled = false }, Want: "unknown, fuel",
		},
		{
			Name:   "no density",
			Change: plane(func(a *flightplan.Aircraft) { a.FuelMass = false }), Want: "unknown, fuel-weight",
		},
		{
			Name:   "a tank without an arm",
			Change: plane(func(a *flightplan.Aircraft) { a.ArmsMM[2] = 0.2 }), Want: `unknown, arms ["Tank"]`,
		},
		{
			// Two of a name are told once.
			Name: "places without one",
			Change: func(s *sums) {
				s.Pick.Craft.Plane.Defaults[0].Name = "Rear Seats"
				s.Pick.Craft.Plane.ArmsMM = nil
				s.Pick.Loads[1].Amount = 70
			},
			Want: `unknown, arms ["Rear Seats" "Tank"]`,
		},
		{
			Name: "a load without a place",
			Change: func(s *sums) {
				s.Pick.Loads = append(s.Pick.Loads, route.Load{Name: "Dog", Amount: 20},
					route.Load{Name: "Cat"}, route.Load{Amount: 5})
			},
			Want: `unknown, places ["Dog"]`,
		},
		{
			Name:   "a load without a name",
			Change: func(s *sums) { s.Pick.Loads = append(s.Pick.Loads, route.Load{Amount: 5}) },
			Want:   "unknown, places",
		},
		{
			Name: "a place without a name or an arm",
			Change: func(s *sums) {
				s.Pick.Craft.Plane.Defaults[1].Name, s.Pick.Loads[1].Amount = "", 70
			},
			Want: "unknown, arms",
		},
		{
			Name:   "too few places",
			Change: func(s *sums) { s.Pick.Crowd.Names = []string{"Row 1 Left"} },
			Want:   `unknown, places ["Row 1 Left"]`,
		},
		{
			Name:   "a place that may be for something else",
			Change: func(s *sums) { s.Pick.Crowd.Guessed = []string{"Row 1 Left"} },
			Want:   `unknown, places ["Row 1 Left"]`,
		},
		{
			Name:   "nobody aboard",
			Change: func(s *sums) { s.Pick.Loads[0].Amount = 0 }, Want: "unknown, pilot",
		},
		{Name: "only baggage", Change: pilotless("Baggage"), Want: "unknown, pilot"},
		{Name: "something of no kind", Change: pilotless("Oxygen"), Want: "unknown, pilot"},
		{
			// Of a seat in other words, somebody may sit there.
			Name:   "a pilot's seat that doesn't say so",
			Change: func(s *sums) { s.Pick.Loads[0].Name = "Vorne links" },
			Want:   "inside; heavy 100@0",
		},
		{
			Name: "nothing at all",
			Change: func(s *sums) {
				s.Pick.Craft.Plane, s.Pick.Loads, s.Fueled = &flightplan.Aircraft{}, nil, false
			},
			Want: "unknown, envelope, empty-weight, empty-arm, fuel, fuel-weight, pilot",
		},
	} {
		tc.check(t)
	}

	across := balanceTest{Change: plane(func(a *flightplan.Aircraft) { a.Lateral = true })}
	if got := across.sums(t).balance(); got.State != BalanceInside || !got.Envelope.Lateral {
		t.Errorf("with arms across: %s, %+v", got.State, got.Envelope)
	}
}

// An envelope is the same in either direction, from any corner on, closed or
// not, and with corners on its sides.
func TestEnvelopeOf(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		name, corners string
		want          MissingWhat
	}{
		{"open", balanceBox, ""},
		{"closed", balanceBox + ",2300,700", ""},
		{"closed twice", balanceBox + ",2300,700,2300,700", ""},
		{"the other way", "2500,700,2500,1100,2300,1100,2300,700", ""},
		{"from another corner", "2500,1100,2500,700,2300,700,2300,1100", ""},
		{"a corner twice", "2300,700,2300,700,2300,1100,2500,1100,2500,700", ""},
		{"a corner on a side", "2300,700,2300,900,2300,1100,2500,1100,2500,700", ""},
		{"nothing", "", MissingCorners},
		{"two corners", "2300,700,2500,1100", MissingCorners},
		{"two, closed", "2300,700,2500,1100,2300,700", MissingCorners},
		{"one corner", "2300,700,2300,700,2300,700", MissingCorners},
		{"all on a line", "2300,700,2300,800,2300,900,2300,750", MissingCorners},
		{"far too many", balanceBox + strings.Repeat(",2400,700,2401,700", 100), MissingCorners},
		{"crossed", "2300,700,2500,1100,2300,1100,2500,700", MissingCrossing},
		{"crossed by the last side", "2300,700,2300,1100,2500,1100,2200,900", MissingCrossing},
		{"back on a side", "2300,700,2300,1100,2300,900,2500,900", MissingCrossing},
		{"a spike", balanceBox + ",2400,700,2400,600,2400,700", MissingCrossing},
		{"a corner touching a side", "2300,700,2300,1100,2500,1100,2300,900,2500,700", MissingCrossing},
		{"two sides on each other", "2300,700,2300,1100,2500,1100,2500,900,2300,900,2300,800", MissingCrossing},
	} {
		a := &flightplan.Aircraft{LimitsType: flightplan.LimitsByArm}
		if tc.corners != "" {
			a.Limits = limitsOf(t, tc.corners)
		}

		got, what := envelopeOf(a)
		if what != tc.want || (got == nil) != (tc.want != "") {
			t.Errorf("%s: %+v, %q", tc.name, got, what)
		}

		if got == nil {
			continue
		}

		// A maximum weight that leaves nothing of it is of another unit.
		for maxKg, want := range map[float64]MissingWhat{
			600: MissingMaximum, 700: MissingMaximum, 700.04: MissingMaximum, 700.1: "", 1200: "",
		} {
			limited := *a
			limited.MaxKg = maxKg

			envelope, what := envelopeOf(&limited)
			if what != want || (envelope == nil) != (want != "") {
				t.Errorf("%s, at most %v kg: %+v, %q", tc.name, maxKg, envelope, what)
			}
		}

		if got.LowestKg != 700 || got.HighestKg != 1100 || got.MostKg != 1100 ||
			got.WidthMM != 200 {
			t.Errorf("%s: %+v", tc.name, *got)
		}

		for _, kg := range []float64{0, 700, 800, 900, 1100, 2000} {
			if slices.ContainsFunc(
				got.spans(kg),
				func(s span) bool { return s != span{2300, 2500} },
			) {
				t.Errorf("%s: at %v kg %v", tc.name, kg, got.spans(kg))
			}
		}
	}
}

// What is on the edge is inside: half a mm, and at a step half a kg. Above
// and below, whole kg are compared, as beside the weights.
func TestEnvelopeEdges(t *testing.T) {
	t.Parallel()

	// Wider from 900 kg up, and slanted aft: up to 2,525 mm at 800 kg, and
	// to 2,525.1 mm half a kg above.
	limits, _ := envelopeOf(&flightplan.Aircraft{
		LimitsType: flightplan.LimitsByArm, MaxKg: 1090.4,
		Limits: limitsOf(t, "2300,700,2300,900,2200,900,2200,1100,2600,1100,2500,700"),
	})

	for _, tc := range []struct {
		at   spot
		want [sides]int
	}{
		{spot{2400, 800}, [sides]int{-100, -125, -290, -100}},
		{spot{2299.5, 800}, [sides]int{0, -225, -290, -100}},
		{spot{2299.4, 800}, [sides]int{1, -226, -290, -100}},
		{spot{2525.5, 800}, [sides]int{-226, 0, -290, -100}},
		{spot{2525.7, 800}, [sides]int{-226, 1, -290, -100}},
		{spot{2250, 899.5}, [sides]int{-50, -300, -190, -200}},
		{spot{2250, 899.4}, [sides]int{50, -300, -191, -199}},
		{spot{2400, 1090.49}, [sides]int{-200, -198, 0, -390}},
		{spot{2400, 1090.5}, [sides]int{-200, -198, 1, -391}},
		{spot{2400, 699.5}, [sides]int{-100, -100, -390, 0}},
		{spot{2400, 699.4}, [sides]int{-100, -100, -391, 1}},
		{spot{2650, 1200}, [sides]int{-450, 50, 110, -500}},
	} {
		var got [sides]int
		for side, one := range limits.stand(tc.at) {
			got[side] = one.Shown
		}

		if got != tc.want {
			t.Errorf("%+v: %v, want %v", tc.at, got, tc.want)
		}
	}
}

// The balance goes with every pick, and a row is marked as its flight is.
func TestPlanBalance(t *testing.T) {
	t.Parallel()

	const envelope = `Envelope="2400.00,780.000000,2400.00,980.000000,2460.00,1150.000000,` +
		`2550.00,1150.000000,2550.00,780.000000"`

	// It takes off at 2,445.2 mm with 55.4 kg of fuel, and is at 2,444 mm
	// with 48.5 kg left of it, 8.25 L less.
	narrow := []string{envelope, `Envelope="2444,900,2444,1150,2550,1150,2550,900"`}

	const rearRight = `<LoadingPoint Name="Rear Right" LeverArm="1850.00" ` +
		`LeverArmLat="0.00" DefaultValue="0.00" />`

	const pilot, front, nobody = `Weight="80.00"`, `Weight="78.00"`, `Weight="0.00"`

	rows := []string{
		`Name="Row 1 Left" Weight="0.00"`, `Name="Row 1 Left" Weight="60.00"`,
		`Name="Row 1 Right" Weight="0.00"`, `Name="Row 1 Right" Weight="60.00"`,
	}

	for _, tc := range []struct {
		name  string
		files []opening
		picks Picks
		want  string
	}{
		{"as planned", []opening{{Name: exampleFile}}, Picks{}, "inside; forward 20@0"},
		{
			"beyond a limit",
			[]opening{{Name: exampleFile, With: narrow}},
			Picks{},
			"outside, forward 1@23 51.7",
		},
		{
			"with more power",
			[]opening{{Name: exampleFile, With: narrow}},
			Picks{Power: "75 %"},
			"outside, forward 1@21 51.7",
		},
		{
			"another aircraft",
			[]opening{{Name: exampleFile}, {Name: exampleC172}},
			Picks{Aircraft: "D-EYYY"},
			"inside; heavy 85@0",
		},
		{
			"with two more",
			[]opening{{Name: exampleFile, With: rows}, {Name: exampleC172}},
			Picks{},
			"outside, heavy 20@0 60",
		},
		{
			"with two more in another aircraft",
			[]opening{{Name: exampleFile, With: rows}, {Name: exampleC172}},
			Picks{Aircraft: "D-EYYY"},
			"outside, heavy 35@0 105",
		},
		{
			"in another aircraft of fewer places",
			[]opening{{Name: exampleFile, With: rows}, {Name: exampleC172, With: []string{
				rearRight, "",
			}}},
			Picks{Aircraft: "D-EYYY"},
			`unknown, places ["Row 1 Right"]`,
		},
		{
			"in another aircraft with a place that may not be a seat",
			[]opening{{Name: exampleFile, With: rows}, {Name: exampleC172, With: []string{
				`Name="Rear Right"`, `Name="Kofferraum"`,
			}}},
			Picks{Aircraft: "D-EYYY"},
			`unknown, places ["Row 1 Right"]`,
		},
		{
			// Neither the route nor the aircraft has anybody.
			"without weights",
			[]opening{{Name: exampleFile, With: []string{
				pilot, nobody, front, nobody, `Weight="12.00"`, `Weight="0.00"`,
				`DefaultValue="80.00"`, `DefaultValue="0.00"`,
			}}},
			Picks{},
			"unknown, pilot",
		},
		{
			"with baggage only",
			[]opening{{Name: exampleFile, With: []string{pilot, nobody, front, nobody}}},
			Picks{},
			"unknown, pilot",
		},
		{
			"another aircraft without arms",
			[]opening{{Name: exampleFile}, {Name: exampleC172, With: []string{
				`LeverArm="940.00"`, `LeverArm="0.00"`,
			}}},
			Picks{Aircraft: "D-EYYY"},
			`unknown, arms ["Pilot" "Front Passenger"]`,
		},
	} {
		p := openedPlanner(t, tc.files...)
		if tc.picks.Aircraft != "" {
			tc.picks.Aircraft = craftNamed(t, p, tc.picks.Aircraft).Head.ID
		}

		got := planOf(t, p, 0, tc.picks)
		if said := saidOf(got.Balance); said != tc.want {
			t.Errorf("%s: %s, want %s", tc.name, said, tc.want)
		}

		outside := got.Balance.State == BalanceOutside
		if (len(got.Flown.Outside) > 0) != outside || *got.Flown.Balance != got.Balance.State {
			t.Errorf("%s: the row is %s, outside of %+v",
				tc.name, *got.Flown.Balance, got.Flown.Outside)
		}
	}
}

// The rows of a question tell how each flight stands to its limits, and which
// it is outside of, but not where that depends on the tanks.
func TestChoicesOutside(t *testing.T) {
	t.Parallel()

	const arm = `Name="Auxiliary Fuel Tank" LeverArm="2630.00"`

	outside := func(with ...string) string {
		var out []string

		p := openedPlanner(t, opening{Name: exampleFile, With: with}, opening{Name: exampleC172})
		for _, row := range rowsFor(t, p, 0, QuestionAircraft, Picks{}) {
			out = append(out, row.Name+" "+string(*row.Balance))
			for _, one := range row.Outside {
				out = append(out, fmt.Sprintf("%s %d@%d", one.Limit, one.By, *one.Min))
			}
		}

		return strings.Join(out, ", ")
	}

	if got := outside(); got != "D-EXXX inside, D-EYYY inside" {
		t.Errorf("inside: %s", got)
	}

	const across = `Envelope="2400.00,780.000000,2600.00,`
	if got := outside(`Envelope="2400.00,780.000000,2400.00,`, across); got !=
		"D-EXXX unknown, D-EYYY inside" {
		t.Errorf("of lines that cross: %s", got)
	}

	const heavy = `MaximumWeight="1150.000000"`
	if got := outside(
		heavy,
		`MaximumWeight="1045"`,
	); got != "D-EXXX outside, heavy 5@0, D-EYYY inside" {
		t.Errorf("too heavy: %s", got)
	}

	if got := outside(
		arm,
		`Name="Auxiliary Fuel Tank" LeverArm="0.00"`,
	); got != "D-EXXX inside, D-EYYY inside" {
		t.Errorf("an empty tank without an arm: %s", got)
	}

	// 1,112 kg at 2,487.3 mm, and after 11 kg from both tanks at 2,482.9 mm,
	// but at 2,478 mm where those and what the taxiing took are from the rear
	// one.
	tanks := []string{
		arm, `Name="Auxiliary Fuel Tank" LeverArm="3230.00"`,
		`Name="Auxiliary Fuel Tank" Weight="0.00"`, `Name="Auxiliary Fuel Tank" Weight="74.00"`,
		`Envelope="2400.00,780.000000,2400.00,980.000000,2460.00,1150.000000,`,
		`Envelope="2481,780,2481,1150,`,
	}
	if got := outside(tanks...); got != "D-EXXX tanks, D-EYYY inside" {
		t.Errorf("by the tanks: %s", got)
	}

	p := openedPlanner(t, opening{Name: exampleFile, With: tanks})
	if got := planOf(t, p, 0, Picks{}).Balance; got.State != BalanceTanks ||
		len(got.Outside) != 1 || got.Outside[0].Limit != TooForward || got.Outside[0].By != 3 {
		t.Errorf("by the tanks: %s", saidOf(got))
	}
}

// Who sits where is worked out once for each aircraft a route is counted with,
// not again for each altitude and power, as it takes longer than all else.
func TestSeatingKept(t *testing.T) {
	t.Parallel()

	p := openedPlanner(t, opening{Name: exampleFile}, opening{Name: exampleC172})
	for _, question := range []Question{QuestionAltitude, QuestionPower, QuestionAircraft} {
		rowsFor(t, p, 0, question, Picks{})
	}

	from := p.flights[0].Routes[0]
	if len(from.Seatings) != 2 {
		t.Fatalf("kept %d, want one for each of 2 aircraft", len(from.Seatings))
	}

	// What is kept is what is told.
	from.Seatings[from.Craft] = seating{Piloted: false, Placed: true}

	if got := saidOf(planOf(t, p, 0, Picks{}).Balance); !strings.Contains(got, "pilot") {
		t.Errorf("without a pilot by what is kept: %s", got)
	}
}

// People and baggage of a SimBrief plan that have no place in SkyDemon's
// aircraft are put elsewhere, or are others where the plan's own aircraft
// isn't here: its mass goes by them, but no balance. Nor is there one without
// the weight of the pilot, who isn't among the plan's passengers.
func TestSimBriefBalance(t *testing.T) {
	t.Parallel()

	da40, c172 := opening{Name: exampleDA40}, opening{Name: exampleC172}
	empty := opening{Name: exampleDA40, With: []string{
		`DefaultValue="80.00"`, `DefaultValue="0.00"`,
	}}
	four := []string{
		`"pax_count": "1"`, `"pax_count": "3"`, `"payload": "90"`, `"payload": "250"`,
	}

	for _, tc := range []struct {
		name  string
		here  []opening
		other bool
		with  []string
		want  string
	}{
		{"as planned", []opening{da40}, false, nil, "inside; forward 17@0"},
		{
			"too many",
			[]opening{da40},
			false,
			[]string{`"pax_count": "1"`, `"pax_count": "5"`, `"payload": "90"`, `"payload": "410"`},
			"unknown, places",
		},
		{
			"in another aircraft",
			[]opening{da40, c172},
			true, four,
			"outside, heavy 75@0 105",
		},
		{"in another without its own", []opening{c172}, true, four, "unknown, places"},
		{
			// SkyDemon's usual loads are all there is then.
			"without a payload",
			[]opening{c172},
			true,
			[]string{`"pax_count": "1"`, `"pax_count": ""`},
			"inside; forward 112@0",
		},
		{"without the pilot", []opening{empty}, false, nil, "unknown, pilot"},
		{"in another without the pilot", []opening{empty, c172}, true, nil, "unknown, pilot"},
	} {
		p := openedPlanner(t, tc.here...)
		openAnswer(t, p, tc.with...)

		picks := Picks{}
		if tc.other {
			picks.Aircraft = craftNamed(t, p, "D-EYYY").Head.ID
		}

		got := planOf(t, p, 0, picks)
		if said := saidOf(got.Balance); said != tc.want || got.Weight == nil {
			t.Errorf("%s: %s, want %s", tc.name, said, tc.want)
		}
	}
}

// The aircraft's page has the envelope with the empty aircraft in it, each
// also without the other.
func TestAircraftBalance(t *testing.T) {
	t.Parallel()

	const (
		envelope = `EnvelopeType="DatumDistance"`
		empty    = `EmptyArmLon="1010.00"`
	)

	for _, tc := range []struct {
		name     string
		with     []string
		missing  string
		envelope bool
		empty    *BalancePoint
	}{
		{"all of it", nil, "[]", true, &BalancePoint{MM: 1010, Kg: 779}},
		{
			"no envelope of arms",
			[]string{envelope, `EnvelopeType="Moment"`},
			"[{envelope-type []}]", false, &BalancePoint{MM: 1010, Kg: 779},
		},
		{
			"a maximum below the envelope",
			[]string{`MaximumWeight="1111.000000"`, `MaximumWeight="680"`},
			"[{maximum []}]", false, &BalancePoint{MM: 1010, Kg: 779},
		},
		{"no empty arm", []string{empty, `EmptyArmLon="0.00"`}, "[{empty-arm []}]", true, nil},
		{
			"a fuel of no known density",
			[]string{`FuelType="Avgas"`, `FuelType="UL91"`},
			"[{fuel-weight []}]", true, &BalancePoint{MM: 1010, Kg: 779},
		},
		{
			"a place without an arm",
			[]string{`LeverArm="1850.00"`, `LeverArm="0.00"`},
			"[{arms [Rear Left Rear Right]}]", true, &BalancePoint{MM: 1010, Kg: 779},
		},
	} {
		got := aircraftBalance(exampleCraft(t, exampleC172, tc.with...).Plane)
		if fmt.Sprint(got.Missing) != tc.missing || (got.Envelope != nil) != tc.envelope ||
			(got.Empty == nil) != (tc.empty == nil) || got.Empty != nil && *got.Empty != *tc.empty {
			t.Errorf(
				"%s: %+v, envelope %+v, empty %+v",
				tc.name,
				got.Missing,
				got.Envelope,
				got.Empty,
			)
		}
	}
}

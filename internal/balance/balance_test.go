package balance_test

import (
	"math"
	"slices"
	"testing"

	"github.com/saschagrunert/skydemon-connect/internal/balance"
	"github.com/saschagrunert/skydemon-connect/internal/balance/balancetest"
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
	// Tanks are other tanks, Burned what is burned otherwise, Taxied what is
	// before the takeoff, and Unusable what can't be.
	Tanks                    []tank
	Burned, Taxied, Unusable float64
	// Change is what else is otherwise.
	Change func(f *balance.Flight)
	Want   string
}

// tank is what a tank holds, and where it is.
type tank struct{ Kg, ArmMM float64 }

// flight is that of tc, weighed.
func (tc *balanceTest) flight(t *testing.T) *balance.Flight {
	t.Helper()

	envelope, burned, tanks := tc.Envelope, tc.Burned, tc.Tanks
	if envelope == "" {
		envelope = balance.Box
	}

	if burned == 0 {
		burned = 60
	}

	if tanks == nil {
		tanks = []tank{{Kg: 120, ArmMM: 2600}}
	}

	plane := &flightplan.Aircraft{
		FuelMass: true, EmptyKg: 800, EmptyArmMM: 2400, MaxKg: tc.MaxKg,
		Limits: balance.LimitsOf(t, envelope), LimitsType: flightplan.LimitsByArm,
		Defaults: []route.Load{{Name: "Pilot", Amount: 80}, {Name: "Rear Seats"}},
		ArmsMM:   []float64{2300, 0},
	}

	fuel := -tc.Taxied

	for _, one := range tanks {
		plane.Defaults = append(
			plane.Defaults,
			route.Load{Name: "Tank", Fuel: true, Amount: one.Kg},
		)
		plane.ArmsMM = append(plane.ArmsMM, one.ArmMM)
		fuel += one.Kg
	}

	f := &balance.Flight{
		Plane: plane, Loads: slices.Clone(plane.Defaults), KgPerSaved: 1,
		TakeoffKg: 880 + fuel, FuelKg: fuel, BurnedKg: min(burned, fuel),
		UsableKg: fuel - tc.Unusable,
		Fueled:   true, Piloted: true, Placed: true,
		MinuteAfter: func(kg float64) int { return int(min(kg/burned, 1)*60 + 0.5) },
		LeftAfter: func(kg float64) float64 {
			return max(math.Round((fuel-tc.Unusable-kg)*10)/10, 0)
		},
	}

	if tc.Change != nil {
		tc.Change(f)
	}

	return f
}

// check compares the balance of tc with what it is to be.
func (tc *balanceTest) check(t *testing.T) {
	t.Helper()

	got := balance.Of(tc.flight(t))
	if said := balancetest.Said(got); said != tc.Want {
		t.Errorf("%s: %s, want %s", tc.Name, said, tc.Want)
	}

	balancetest.Check(t, tc.Name, got)
}

// The figures worked out by hand, see balanceTest.
func TestBalance(t *testing.T) {
	t.Parallel()

	got := balance.Of((&balanceTest{MaxKg: 1050.16}).flight(t))

	if *got.Takeoff != (balance.Point{MM: 2416, Kg: 1000}) ||
		*got.Landing != (balance.Point{MM: 2404, Kg: 940}) ||
		*got.NoFuel != (balance.Point{MM: 2391, Kg: 880}) {
		t.Errorf("%+v, %+v, %+v", *got.Takeoff, *got.Landing, *got.NoFuel)
	}

	// Half of the trip fuel burned is 970 kg at 2,410.3 mm.
	if len(got.Path) != 9 || got.Path[0] != (balance.ArmAndMass{2416, 1000}) ||
		got.Path[4] != (balance.ArmAndMass{2410.3, 970}) || got.Path[8] != (balance.ArmAndMass{2404.3, 940}) ||
		got.Rest[8] != (balance.ArmAndMass{2390.9, 880}) {
		t.Errorf("path %v, rest %v", got.Path, got.Rest)
	}

	if got.State != balance.Inside || !slices.Equal(got.Room, []balance.Margin{
		{balance.TooHeavy, 50, 0},
		{balance.TooAft, 84, 0},
		{balance.TooForward, 104, 60},
		{balance.TooLight, 240, 60},
	}) {
		t.Errorf("%s, %+v", got.State, got.Room)
	}

	if *got.Envelope.MaxKg != 1050.2 || got.Envelope.Lateral ||
		!slices.Equal(got.Envelope.Corners, []balance.ArmAndMass{
			{2300, 700}, {2300, 1100}, {2500, 1100}, {2500, 700},
		}) {
		t.Errorf("%+v", *got.Envelope)
	}
}

// Every limit is told with when the flight passes it, and by how much it is
// outside at most.
func TestBalanceLimits(t *testing.T) {
	t.Parallel()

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
			Name: "too light without the unusable fuel", Unusable: 10,
			Envelope: "2300,890,2300,1100,2500,1100,2500,890", Want: "inside; light 50@60",
		},
		{
			Name: "too light with the unusable fuel", Unusable: 10,
			Envelope: "2300,895,2300,1100,2500,1100,2500,895", Want: "later, light 5@ 5; light 45@60",
		},
		{
			Name: "burning some of the unusable fuel", Unusable: 10, Burned: 115,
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

	plane := func(change func(a *flightplan.Aircraft)) func(f *balance.Flight) {
		return func(f *balance.Flight) { change(f.Plane) }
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
			Name: "no fuel known", Change: func(f *balance.Flight) { f.Fueled = false }, Want: "unknown, fuel",
		},
		{
			Name:   "no density",
			Change: func(f *balance.Flight) { f.KgPerSaved = 0 }, Want: "unknown, fuel-weight",
		},
		{
			Name:   "a tank without an arm",
			Change: plane(func(a *flightplan.Aircraft) { a.ArmsMM[2] = 0.2 }), Want: `unknown, arms ["Tank"]`,
		},
		{
			// Two of a name are told once.
			Name: "places without one",
			Change: func(f *balance.Flight) {
				f.Plane.Defaults[0].Name = "Rear Seats"
				f.Plane.ArmsMM = nil
				f.Loads[1].Amount = 70
			},
			Want: `unknown, arms ["Rear Seats" "Tank"]`,
		},
		{
			// Two of a name are told once, and one without isn't.
			Name: "loads without a place",
			Change: func(f *balance.Flight) {
				f.Homeless, f.Unplaced = []string{"Dog", "", "Cat", "Dog"}, true
			},
			Want: `unknown, places ["Dog" "Cat"]`,
		},
		{
			Name:   "a load without a name",
			Change: func(f *balance.Flight) { f.Unplaced = true },
			Want:   "unknown, places",
		},
		{
			Name: "a place without a name or an arm",
			Change: func(f *balance.Flight) {
				f.Plane.Defaults[1].Name, f.Loads[1].Amount = "", 70
			},
			Want: "unknown, arms",
		},
		{
			Name: "nothing at all",
			Change: func(f *balance.Flight) {
				*f = balance.Flight{Plane: &flightplan.Aircraft{}, Placed: true}
			},
			Want: "unknown, envelope, empty-weight, empty-arm, fuel, fuel-weight, pilot",
		},
		{
			Name:   "on places of others",
			Change: func(f *balance.Flight) { f.Placed = false }, Want: "unknown, places",
		},
		{
			Name:   "nobody aboard",
			Change: func(f *balance.Flight) { f.Piloted = false }, Want: "unknown, pilot",
		},
	} {
		tc.check(t)
	}

	across := balanceTest{Change: plane(func(a *flightplan.Aircraft) { a.Lateral = true })}
	if got := balance.Of(across.flight(t)); got.State != balance.Inside || !got.Envelope.Lateral {
		t.Errorf("with arms across: %s, %+v", got.State, got.Envelope)
	}
}

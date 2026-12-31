package simbrief

import (
	"encoding/json"
	"fmt"
	"math"
	"slices"
	"strconv"
	"strings"
	"testing"

	"github.com/saschagrunert/skydemon-connect/internal/flightplan"
	"github.com/saschagrunert/skydemon-connect/internal/route"
)

// testPoint is a loading point of a synthetic aircraft: a tank, fuel,
// or a place for payload, with its default and capacity, 0 for none.
type testPoint struct {
	name           string
	fuel           bool
	value, holding float64
}

// testLoadsAircraft is a synthetic aircraft of points, measuring its
// fuel as shown, by mass or not, of kgPerL.
func testLoadsAircraft(
	shown string,
	mass bool,
	kgPerL float64,
	points ...testPoint,
) *flightplan.Aircraft {
	a := &flightplan.Aircraft{
		Name: "Test", Registration: "D-EXYZ", FuelMass: mass, FuelKgPerL: kgPerL,
		FuelShown: shown, EmptyKg: testEmptyKg,
	}

	for _, p := range points {
		a.Defaults = append(a.Defaults, route.Load{Name: p.name, Fuel: p.fuel, Amount: p.value})
		a.Capacities = append(a.Capacities, p.holding)
	}

	return a
}

// testFourSeats are the points of a synthetic four-seater of two baggage
// points, its tank of 200 L.
func testFourSeats() []testPoint {
	return []testPoint{
		{"Tank", true, 200, 200},
		{"Pilot", false, 85, 0},
		{"Front Passenger", false, 0, 0},
		{"Row 1 Left", false, 0, 0},
		{"Row 1 Right", false, 0, 0},
		{"Baggage 1", false, 4, 0},
		{"Baggage 2", false, 0, 0},
	}
}

// testTanks are the points of a synthetic aircraft of an aux tank,
// listed first, and two main tanks, 400 L in all.
func testTanks() []testPoint {
	return []testPoint{
		{"Aux Tank", true, 50, 100},
		{"Left Main", true, 50, 150},
		{"Right Main", true, 50, 150},
		{"Pilot", false, 85, 0},
	}
}

// testEmptyKg is the empty weight of testLoadsAircraft, and testCrewOEW
// SimBrief's of testPayload, with the crew, see crewInOEW.
const (
	testEmptyKg = 700
	testCrewOEW = 780
)

// testFuel and testPayload are a plan's fuel of kg, and payload of n
// passengers of each kg and cargo kg, besides the pilot, as SimBrief's
// empty weight holds the crew.
func testFuel(kg float64) Fuel { return Fuel{Kg: kg, Known: true} }

func testPayload(n int, each, cargo float64) Payload {
	return Payload{
		Passengers: n, PassengerKg: each, CargoKg: cargo, OEWKg: testCrewOEW, Known: true,
		OEWKnown: true,
	}
}

// loadsCase is a case of Loads: of the plan and the aircraft, the
// amounts of the route's loads, to a hundredth, and the text.
type loadsCase struct {
	name    string
	plan    Plan
	a       *flightplan.Aircraft
	amounts []float64
	text    string
}

// checkLoads checks Loads of each case, which leaves the aircraft's
// defaults as they were.
func checkLoads(t *testing.T, cases []loadsCase) {
	t.Helper()

	for i := range cases {
		tc := &cases[i]
		defaults := slices.Clone(tc.a.Defaults)

		loads, text := Loads(&tc.plan, tc.a)
		if got := amountsOf(loads); !slices.Equal(got, tc.amounts) || text != tc.text {
			t.Errorf("%s: %v, want %v\n%q\nwant %q", tc.name, got, tc.amounts, text, tc.text)
		}

		if !slices.Equal(tc.a.Defaults, defaults) {
			t.Errorf("%s: the defaults changed: %+v", tc.name, tc.a.Defaults)
		}
	}
}

// amountsOf are the amounts of loads, to a hundredth, as a route writes
// them.
func amountsOf(loads []route.Load) []float64 {
	out := make([]float64, 0, len(loads))
	for _, l := range loads {
		out = append(out, math.Round(l.Amount*100)/100)
	}

	return out
}

// SimBrief's fuel goes into the tanks, in the units SkyDemon saves,
// the mains first, capped at what they hold, with SkyDemon's default
// where it can't, and the text says which, in SimBrief's units and
// SkyDemon's.
func TestLoadsFuel(t *testing.T) {
	t.Parallel()

	none := testPayload(0, 80, 0)
	tail := ", no passengers besides the pilot, no baggage."

	checkLoads(t, []loadsCase{
		{
			name: "litres, kg",
			plan: Plan{Fuel: testFuel(108), Payload: testPayload(2, 80, 30)},
			a:    testLoadsAircraft("L", false, 0.72, testFourSeats()...),
			// 108 kg at 0.72 kg/L; the pilot's own weight stays.
			amounts: []float64{150, 85, 80, 80, 0, 30, 0},
			text: " Fuel and payload from SimBrief: 108 kg (150 L), 2 passengers of 80 kg " +
				"besides the pilot, 30 kg of baggage.",
		},
		{
			name: "US gallons, lb",
			plan: Plan{
				Fuel: testFuel(300 * kgPerLb), Payload: testPayload(1, 170*kgPerLb, 0),
				Pounds: true,
			},
			a:       testLoadsAircraft("USG", false, 0.72, testFourSeats()...),
			amounts: []float64{189, 85, 77.11, 0, 0, 0, 0},
			text: " Fuel and payload from SimBrief: 300 lb (49.9 US gal), 1 passenger of " +
				"170 lb besides the pilot, no baggage.",
		},
		{
			name:    "imperial gallons",
			plan:    Plan{Fuel: testFuel(72), Payload: none},
			a:       testLoadsAircraft("IG", false, 0.72, testFourSeats()...),
			amounts: []float64{100, 85, 0, 0, 0, 0, 0},
			text:    " Fuel and payload from SimBrief: 72 kg (22 imp gal)" + tail,
		},
		{
			name: "by mass, kg",
			plan: Plan{Fuel: testFuel(125), Payload: testPayload(0, 80, 12.5)},
			a: testLoadsAircraft("kg", true, 0.8, testPoint{"Fuel", true, 100, 200},
				testPoint{"Pilot", false, 85, 0}, testPoint{"Cargo", false, 0, 0}),
			amounts: []float64{125, 85, 12.5},
			text: " Fuel and payload from SimBrief: 125 kg, no passengers besides the " +
				"pilot, 12.5 kg of baggage.",
		},
		{
			name: "by mass, shown in lb",
			plan: Plan{Fuel: testFuel(100), Payload: none},
			a: testLoadsAircraft("lb", true, 0.8, testPoint{"Fuel", true, 100, 200},
				testPoint{"Pilot", false, 85, 0}),
			amounts: []float64{100, 85},
			text:    " Fuel and payload from SimBrief: 100 kg (220.5 lb)" + tail,
		},
		{
			name: "planned in lb, by mass in lb",
			plan: Plan{Fuel: testFuel(100 * kgPerLb), Payload: none, Pounds: true},
			a: testLoadsAircraft("lb", true, 0.8, testPoint{"Fuel", true, 100, 200},
				testPoint{"Pilot", false, 85, 0}),
			amounts: []float64{45.36, 85},
			text:    " Fuel and payload from SimBrief: 100 lb" + tail,
		},
		{
			// The mains first, though listed after; all full, the rest
			// left out.
			name:    "capped",
			plan:    Plan{Fuel: testFuel(360), Payload: none},
			a:       testLoadsAircraft("L", false, 0.72, testTanks()...),
			amounts: []float64{100, 150, 150, 85},
			text: " Fuel and payload from SimBrief: 360 kg (500 L)" + tail +
				" SimBrief's fuel is more than the tanks hold: they are full, 400 L.",
		},
		{
			name:    "mains in part",
			plan:    Plan{Fuel: testFuel(108), Payload: none},
			a:       testLoadsAircraft("L", false, 0.72, testTanks()...),
			amounts: []float64{0, 75, 75, 85},
			text:    " Fuel and payload from SimBrief: 108 kg (150 L)" + tail,
		},
		{
			name: "a tank of no capacity",
			plan: Plan{Fuel: testFuel(360), Payload: none},
			a: testLoadsAircraft("L", false, 0.72, testPoint{"Main", true, 50, 100},
				testPoint{"Tip", true, 50, 0}, testPoint{"Pilot", false, 85, 0}),
			amounts: []float64{100, 400, 85},
			text:    " Fuel and payload from SimBrief: 360 kg (500 L)" + tail,
		},
		{
			// Rounded, the main takes a hair more than all of it.
			name: "none left for a tank of no capacity",
			plan: Plan{Fuel: testFuel(22), Payload: none},
			a: testLoadsAircraft("L", false, 0.84, testPoint{"Main", true, 50, 200},
				testPoint{"Aux", true, 50, 0}, testPoint{"Pilot", false, 85, 0}),
			amounts: []float64{26.19, 0, 85},
			text:    " Fuel and payload from SimBrief: 22 kg (26.2 L)" + tail,
		},
		{
			// Two mains of no capacity share it alike, after none.
			name: "mains of no capacity",
			plan: Plan{Fuel: testFuel(108), Payload: none},
			a: testLoadsAircraft("L", false, 0.72, testPoint{"Aux Tank", true, 50, 100},
				testPoint{"Left Main", true, 50, 0}, testPoint{"Right Main", true, 50, 0},
				testPoint{"Pilot", false, 85, 0}),
			amounts: []float64{0, 75, 75, 85},
			text:    " Fuel and payload from SimBrief: 108 kg (150 L)" + tail,
		},
		{
			// A main of no capacity first takes all of it, the aux of one
			// none.
			name: "a main of no capacity",
			plan: Plan{Fuel: testFuel(360), Payload: none},
			a: testLoadsAircraft("L", false, 0.72, testPoint{"Aux Tank", true, 50, 100},
				testPoint{"Main Tank", true, 50, 0}, testPoint{"Pilot", false, 85, 0}),
			amounts: []float64{0, 500, 85},
			text:    " Fuel and payload from SimBrief: 360 kg (500 L)" + tail,
		},
		{
			name:    "units unread",
			plan:    Plan{UnitsUnread: true},
			a:       testLoadsAircraft("L", false, 0.72, testFourSeats()...),
			amounts: []float64{200, 85, 0, 0, 0, 4, 0},
			text: " Fuel and payload: SkyDemon's defaults, as SimBrief's plan gives them in " +
				"units that can't be read.",
		},
		{
			// A point of no kind keeps its default.
			name: "other points",
			plan: Plan{Fuel: testFuel(7200), Payload: none},
			a: testLoadsAircraft("L", false, 0.72, testPoint{"Fuel", true, 20000, 0},
				testPoint{"Pilot", false, 90, 0}, testPoint{"Ballast", false, 7, 0}),
			amounts: []float64{10000, 90, 7},
			text:    " Fuel and payload from SimBrief: 7,200 kg (10,000 L)" + tail,
		},
		{
			name: "no density",
			plan: Plan{Fuel: testFuel(100), Payload: testPayload(1, 80, 0)},
			a:    testLoadsAircraft("L", false, 0, testFourSeats()...),
			// The default baggage goes: SimBrief's plan has none.
			amounts: []float64{200, 85, 80, 0, 0, 0, 0},
			text: " Fuel: SkyDemon's default, as the fuel of SkyDemon's aircraft has no " +
				"known density. Payload from SimBrief: 1 passenger of 80 kg besides the " +
				"pilot, no baggage.",
		},
		{
			name:    "no tanks",
			plan:    Plan{Fuel: testFuel(72), Payload: none},
			a:       testLoadsAircraft("L", false, 0.72, testPoint{"Pilot", false, 85, 0}),
			amounts: []float64{85},
			text: " Fuel: none, as SkyDemon's aircraft has no tanks. Payload " +
				"from SimBrief: no passengers besides the pilot, no baggage.",
		},
		{
			name:    "neither",
			a:       testLoadsAircraft("L", false, 0.72, testFourSeats()...),
			amounts: []float64{200, 85, 0, 0, 0, 4, 0},
			text:    " Fuel and payload: SkyDemon's defaults, as SimBrief's plan gives neither.",
		},
	})

	// An aircraft without loading points has nothing to load.
	loads, text := Loads(&Plan{Fuel: testFuel(72)}, &flightplan.Aircraft{})
	if loads != nil || text != "" {
		t.Errorf("no points: %+v, %q", loads, text)
	}
}

// SimBrief's passengers sit on the seats, besides the pilot, those left
// over on the last, and its baggage goes onto the baggage points, each
// up to its capacity, the rest on the last, with SkyDemon's defaults
// where the plan gives none, and the text says so.
func TestLoadsPayload(t *testing.T) {
	t.Parallel()

	fuel := testFuel(72)
	head := " Fuel and payload from SimBrief: 72 kg (100 L), "

	checkLoads(t, []loadsCase{
		{
			name:    "no payload",
			plan:    Plan{Fuel: fuel},
			a:       testLoadsAircraft("L", false, 0.72, testFourSeats()...),
			amounts: []float64{100, 85, 0, 0, 0, 4, 0},
			text: " Fuel from SimBrief: 72 kg (100 L). Payload: SkyDemon's defaults, as " +
				"SimBrief's plan gives no payload.",
		},
		{
			name:    "a payload off",
			plan:    Plan{Payload: Payload{Off: true}},
			a:       testLoadsAircraft("L", false, 0.72, testFourSeats()...),
			amounts: []float64{200, 85, 0, 0, 0, 4, 0},
			text: " Fuel: SkyDemon's default, as SimBrief's plan gives no block fuel. " +
				"Payload: SkyDemon's defaults, as SimBrief's payload doesn't add up to its " +
				"passengers and cargo.",
		},
		{
			// The two left over sit on the last seat, to keep the mass.
			name:    "seats overflowing",
			plan:    Plan{Fuel: fuel, Payload: testPayload(5, 80, 0)},
			a:       testLoadsAircraft("L", false, 0.72, testFourSeats()...),
			amounts: []float64{100, 85, 80, 80, 240, 0, 0},
			text: head + "5 passengers of 80 kg besides the pilot, no baggage. 2 " +
				"passengers of SimBrief's have no seat in SkyDemon's aircraft: their weight " +
				"is on Row 1 Right.",
		},
		{
			name: "rows",
			plan: Plan{Fuel: fuel, Payload: testPayload(3, 80, 0)},
			a: testLoadsAircraft("L", false, 0.72, testPoint{"Fuel", true, 200, 200},
				testPoint{"Front seats", false, 90, 0}, testPoint{"Rear seats", false, 0, 0}),
			// The pilot's row keeps the pilot, and seats one besides.
			amounts: []float64{100, 170, 160},
			text:    head + "3 passengers of 80 kg besides the pilot, no baggage.",
		},
		{
			// The front row seats two by SkyDemon's default: the pilot's
			// share of it, 81 kg, and SimBrief's one besides.
			name: "a front row of two",
			plan: Plan{Fuel: fuel, Payload: testPayload(1, 80, 0)},
			a: testLoadsAircraft("L", false, 0.72, testPoint{"Fuel", true, 200, 200},
				testPoint{"Front seats", false, 160, 0}, testPoint{"Rear seats", false, 70, 0}),
			amounts: []float64{100, 161, 0},
			text:    head + "1 passenger of 80 kg besides the pilot, no baggage.",
		},
		{
			name: "only the pilot's seat",
			plan: Plan{Fuel: fuel, Payload: testPayload(1, 80, 0)},
			a: testLoadsAircraft("L", false, 0.72, testPoint{"Fuel", true, 200, 200},
				testPoint{"Pilot", false, 90, 0}),
			amounts: []float64{100, 170},
			text: head + "1 passenger of 80 kg besides the pilot, no baggage. 1 passenger " +
				"of SimBrief's has no seat in SkyDemon's aircraft: the weight is on Pilot.",
		},
		{
			name: "no seats",
			plan: Plan{Fuel: fuel, Payload: testPayload(1, 80, 10)},
			a: testLoadsAircraft("L", false, 0.72, testPoint{"Fuel", true, 200, 200},
				testPoint{"Hold", false, 0, 0}),
			amounts: []float64{100, 10},
			text: head + "1 passenger of 80 kg besides the pilot, 10 kg of baggage. " +
				"SkyDemon's aircraft has no seats: the passengers are left out.",
		},
		{
			// Each baggage point up to its capacity, the rest on the
			// last.
			name: "baggage spread",
			plan: Plan{Fuel: fuel, Payload: testPayload(0, 80, 45)},
			a: testLoadsAircraft("L", false, 0.72, testPoint{"Fuel", true, 200, 200},
				testPoint{"Pilot", false, 90, 0}, testPoint{"Baggage 1", false, 5, 20},
				testPoint{"Baggage 2", false, 0, 10}),
			amounts: []float64{100, 90, 20, 25},
			text: head + "no passengers besides the pilot, 45 kg of baggage. SimBrief's " +
				"baggage is more than the baggage points hold: the rest, 15 kg, is on " +
				"Baggage 2.",
		},
		{
			name: "baggage within",
			plan: Plan{Fuel: fuel, Payload: testPayload(0, 80, 25)},
			a: testLoadsAircraft("L", false, 0.72, append(testTanks(),
				testPoint{"Baggage 1", false, 5, 20}, testPoint{"Baggage 2", false, 0, 10},
				testPoint{"Baggage 3", false, 0, 0})...),
			amounts: []float64{0, 50, 50, 85, 20, 5, 0},
			text:    head + "no passengers besides the pilot, 25 kg of baggage.",
		},
		{
			name: "no baggage point",
			plan: Plan{Fuel: fuel, Payload: testPayload(0, 80, 25)},
			a: testLoadsAircraft("L", false, 0.72, testPoint{"Fuel", true, 200, 200},
				testPoint{"Pilot", false, 90, 0}),
			amounts: []float64{100, 90},
			text: head + "no passengers besides the pilot, 25 kg of baggage. SkyDemon's " +
				"aircraft has no baggage loading point: the baggage is left out.",
		},
		{
			// Of an empty sim: no one in the pilot's seat, nor one
			// named so.
			name: "the pilot's seat",
			plan: Plan{Fuel: fuel, Payload: testPayload(1, 80, 0)},
			a: testLoadsAircraft("L", false, 0.72, testPoint{"Fuel", true, 200, 200},
				testPoint{"Seat 1", false, 0, 0}, testPoint{"Seat 2", false, 0, 0}),
			amounts: []float64{100, 0, 80},
			text: head + "1 passenger of 80 kg besides the pilot, no baggage. SkyDemon's " +
				"aircraft has no seat named the pilot's: Seat 1 is taken as the pilot's. The " +
				"pilot's seat, Seat 1, holds 0 kg: set your weight in SkyDemon.",
		},
	})
}

// Whether everybody and the baggage have a place of their own is told apart
// from what stays as SkyDemon's defaults.
func TestPlaced(t *testing.T) {
	t.Parallel()

	four := testLoadsAircraft("L", false, 0.72, testFourSeats()...)
	seats := testLoadsAircraft("L", false, 0.72, testPoint{"Pilot", false, 90, 0},
		testPoint{"Rear seats", false, 0, 0})
	hold := testLoadsAircraft("L", false, 0.72, testPoint{"Hold", false, 0, 0})

	for name, tc := range map[string]struct {
		payload Payload
		a       *flightplan.Aircraft
		want    bool
	}{
		"all fit":                {testPayload(3, 80, 10), four, true},
		"two more than seats":    {testPayload(5, 80, 0), four, false},
		"a row":                  {testPayload(2, 80, 0), seats, true},
		"more than a row":        {testPayload(3, 80, 0), seats, false},
		"baggage without a hold": {testPayload(1, 80, 10), seats, false},
		"nobody but the pilot":   {testPayload(0, 80, 10), hold, true},
		"no seats":               {testPayload(1, 80, 10), hold, false},
		"no payload":             {Payload{}, seats, true},
		"no places at all":       {testPayload(1, 80, 10), &flightplan.Aircraft{}, true},
	} {
		if got := Placed(&Plan{Payload: tc.payload}, tc.a); got != tc.want {
			t.Errorf("%s: %t", name, got)
		}
	}
}

// A plan has its pilot, but where SkyDemon's weight of the pilot stays, and
// is nobody's.
func TestPiloted(t *testing.T) {
	t.Parallel()

	seats := func(pilot string, kg float64) *flightplan.Aircraft {
		return testLoadsAircraft("L", false, 0.72, testPoint{pilot, false, kg, 0},
			testPoint{"Rear Seats", false, 0, 0})
	}

	crewless := testPayload(1, 80, 10)
	crewless.OEWKg = testEmptyKg

	for name, tc := range map[string]struct {
		payload Payload
		a       *flightplan.Aircraft
		want    bool
	}{
		"the first passenger":        {crewless, seats("Pilot", 0), true},
		"nobody, SkyDemon's pilot":   {testPayload(0, 80, 10), seats("Pilot", 80), true},
		"nobody, no pilot":           {testPayload(0, 80, 10), seats("Pilot", 0), false},
		"besides, SkyDemon's pilot":  {testPayload(1, 80, 10), seats("Pilot", 80), true},
		"besides, no pilot":          {testPayload(1, 80, 10), seats("Pilot", 0), false},
		"besides, no pilot in a row": {testPayload(1, 80, 10), seats("Front Seats", 0), false},
		"no payload":                 {Payload{}, seats("Pilot", 0), true},
		"no places at all":           {testPayload(0, 80, 10), &flightplan.Aircraft{}, true},
	} {
		if got := Piloted(&Plan{Payload: tc.payload}, tc.a); got != tc.want {
			t.Errorf("%s: %t", name, got)
		}
	}
}

// Where SimBrief's empty weight is SkyDemon's, without the crew, or not
// given, its first passenger is the pilot, on the pilot's seat at its
// weight, so that the seats and baggage hold SimBrief's payload; without
// passengers the pilot's seat keeps SkyDemon's weight. From the crew's
// weight more, its passengers are besides the pilot.
func TestLoadsCrew(t *testing.T) {
	t.Parallel()

	solo := func(n int, oew float64, known bool) Plan {
		return Plan{Fuel: testFuel(72), Payload: Payload{
			Passengers: n, PassengerKg: 80, CargoKg: 15, OEWKg: oew, Known: true,
			OEWKnown: known,
		}}
	}
	head := " Fuel and payload from SimBrief: 72 kg (100 L), "
	noOEW := solo(2, 0, false)
	seats := testLoadsAircraft("L", false, 0.72, testFourSeats()...)
	unweighed := testLoadsAircraft("L", false, 0.72, testFourSeats()...)
	unweighed.EmptyKg = 0

	cases := []loadsCase{
		{
			name:    "the pilot alone",
			plan:    solo(1, testEmptyKg+0.4, true),
			a:       seats,
			amounts: []float64{100, 80, 0, 0, 0, 15, 0},
			text:    head + "1 passenger of 80 kg, the pilot, 15 kg of baggage.",
		},
		{
			name:    "the pilot and two",
			plan:    solo(3, testEmptyKg+49, true),
			a:       seats,
			amounts: []float64{100, 80, 80, 80, 0, 15, 0},
			text:    head + "3 passengers of 80 kg, the pilot among them, 15 kg of baggage.",
		},
		{
			name:    "no oew",
			plan:    noOEW,
			a:       seats,
			amounts: []float64{100, 80, 80, 0, 0, 15, 0},
			text: head + "2 passengers of 80 kg, the pilot among them, 15 kg of baggage. " +
				"SimBrief's plan gives no empty weight: its first passenger is taken as the " +
				"pilot.",
		},
		{
			name:    "no empty weight in SkyDemon",
			plan:    solo(2, testCrewOEW, true),
			a:       unweighed,
			amounts: []float64{100, 80, 80, 0, 0, 15, 0},
			text: head + "2 passengers of 80 kg, the pilot among them, 15 kg of baggage. " +
				"SkyDemon's aircraft has no empty weight: SimBrief's first passenger is " +
				"taken as the pilot.",
		},
		{
			// The pilot's row seats the pilot as one of its own.
			name: "rows",
			plan: solo(3, testEmptyKg, true),
			a: testLoadsAircraft("L", false, 0.72, testPoint{"Fuel", true, 200, 200},
				testPoint{"Front seats", false, 90, 0}, testPoint{"Rear seats", false, 0, 0},
				testPoint{"Baggage", false, 0, 0}),
			amounts: []float64{100, 160, 80, 15},
			text:    head + "3 passengers of 80 kg, the pilot among them, 15 kg of baggage.",
		},
		{
			name: "no seat named the pilot's",
			plan: solo(2, testEmptyKg, true),
			a: testLoadsAircraft("L", false, 0.72, testPoint{"Fuel", true, 200, 200},
				testPoint{"Seat 1", false, 0, 0}, testPoint{"Seat 2", false, 0, 0},
				testPoint{"Baggage", false, 0, 0}),
			amounts: []float64{100, 80, 80, 15},
			text: head + "2 passengers of 80 kg, the pilot among them, 15 kg of baggage. " +
				"SkyDemon's aircraft has no seat named the pilot's: Seat 1 is taken as the " +
				"pilot's.",
		},
	}

	checkLoads(t, cases)

	// The seats and baggage hold SimBrief's payload.
	for i := range cases {
		tc := &cases[i]
		loads, _ := Loads(&tc.plan, tc.a)
		total := 0.0

		for _, l := range loads {
			if !l.Fuel {
				total += l.Amount
			}
		}

		pl := tc.plan.Payload
		if want := float64(pl.Passengers)*pl.PassengerKg + pl.CargoKg; total != want {
			t.Errorf("%s: payload %v, want %v", tc.name, total, want)
		}
	}

	// Without passengers, the pilot keeps SkyDemon's weight, which the
	// payload doesn't hold; and from the crew's weight more, the
	// passengers are besides the pilot.
	checkLoads(t, []loadsCase{
		{
			name:    "no one aboard",
			plan:    solo(0, testEmptyKg, true),
			a:       seats,
			amounts: []float64{100, 85, 0, 0, 0, 15, 0},
			text: head + "no passengers, 15 kg of baggage. SimBrief's plan has no one " +
				"aboard: the pilot's seat keeps SkyDemon's weight.",
		},
		{
			name:    "the crew in the empty weight",
			plan:    solo(1, testEmptyKg+crewSlackKg, true),
			a:       seats,
			amounts: []float64{100, 85, 80, 0, 0, 15, 0},
			text:    head + "1 passenger of 80 kg besides the pilot, 15 kg of baggage.",
		},
		{
			name: "no seats",
			plan: solo(1, testEmptyKg, true),
			a: testLoadsAircraft("L", false, 0.72, testPoint{"Fuel", true, 200, 200},
				testPoint{"Hold", false, 0, 0}),
			amounts: []float64{100, 15},
			text: head + "1 passenger of 80 kg, the pilot, 15 kg of baggage. SkyDemon's " +
				"aircraft has no seats: the passengers are left out.",
		},
	})
}

// SimBrief's fuel is usable fuel: the aircraft's unusable fuel goes in
// on top, at most what the tanks hold, and the text says so.
func TestLoadsUnusable(t *testing.T) {
	t.Parallel()

	unusable := func(shown string, mass bool, kg float64) *flightplan.Aircraft {
		a := testLoadsAircraft(shown, mass, 0.72, testPoint{"Fuel", true, 100, 200},
			testPoint{"Pilot", false, 85, 0})
		a.FuelUnusable = kg

		return a
	}
	none := testPayload(0, 80, 0)
	tail := ", no passengers besides the pilot, no baggage."

	checkLoads(t, []loadsCase{
		{
			name:    "litres",
			plan:    Plan{Fuel: testFuel(72), Payload: none},
			a:       unusable("L", false, 10),
			amounts: []float64{110, 85},
			text:    " Fuel and payload from SimBrief: 72 kg (100 L) plus its 10 L unusable" + tail,
		},
		{
			name:    "US gallons",
			plan:    Plan{Fuel: testFuel(72), Payload: none},
			a:       unusable("USG", false, litresPerUSG),
			amounts: []float64{103.79, 85},
			text: " Fuel and payload from SimBrief: 72 kg (26.4 US gal) plus its 1 US gal " +
				"unusable" + tail,
		},
		{
			name:    "by mass",
			plan:    Plan{Fuel: testFuel(125), Payload: none},
			a:       unusable("kg", true, 5),
			amounts: []float64{130, 85},
			text:    " Fuel and payload from SimBrief: 125 kg plus its 5 kg unusable" + tail,
		},
		{
			// Of less than unfitted, none is told, but goes in.
			name:    "a little",
			plan:    Plan{Fuel: testFuel(72), Payload: none},
			a:       unusable("L", false, 0.04),
			amounts: []float64{100.04, 85},
			text:    " Fuel and payload from SimBrief: 72 kg (100 L)" + tail,
		},
		{
			name:    "capped",
			plan:    Plan{Fuel: testFuel(140.4), Payload: none},
			a:       unusable("L", false, 10),
			amounts: []float64{200, 85},
			text: " Fuel and payload from SimBrief: 140.4 kg (195 L) plus its 10 L unusable" +
				tail + " SimBrief's fuel is more than the tanks hold: they are full, 200 L.",
		},
	})
}

// What doesn't fit is told from unfitted on, and the pilot's seat from
// below emptySeatKg on.
func TestLoadsThresholds(t *testing.T) {
	t.Parallel()

	// Fuel of 1 kg/L into a tank of 100 L, cargo onto a hold of 20 kg.
	tank := func(holds ...testPoint) *flightplan.Aircraft {
		return testLoadsAircraft("L", false, 1, append([]testPoint{
			{"Fuel", true, 0, 100}, {"Pilot", false, 85, 0},
		}, holds...)...)
	}
	hold := testPoint{"Baggage", false, 0, 20}
	head := " Fuel and payload from SimBrief: "

	checkLoads(t, []loadsCase{
		{
			name:    "fuel just fits",
			plan:    Plan{Fuel: testFuel(100.04), Payload: testPayload(0, 80, 20.04)},
			a:       tank(hold),
			amounts: []float64{100, 85, 20.04},
			text: head + "100 kg (100 L), no passengers besides the pilot, 20 kg of " +
				"baggage.",
		},
		{
			name:    "fuel just over",
			plan:    Plan{Fuel: testFuel(100.06), Payload: testPayload(0, 80, 20.06)},
			a:       tank(hold),
			amounts: []float64{100, 85, 20.06},
			text: head + "100.1 kg (100.1 L), no passengers besides the pilot, 20.1 kg of " +
				"baggage. SimBrief's fuel is more than the tanks hold: they are full, 100 L. " +
				"SimBrief's baggage is more than the baggage points hold: the rest, 0.1 kg, " +
				"is on Baggage.",
		},
		{
			name:    "no baggage, of a little",
			plan:    Plan{Fuel: testFuel(50), Payload: testPayload(0, 80, 0.04)},
			a:       tank(),
			amounts: []float64{50, 85},
			text:    head + "50 kg (50 L), no passengers besides the pilot, no baggage.",
		},
		{
			name:    "no baggage point, of a little more",
			plan:    Plan{Fuel: testFuel(50), Payload: testPayload(0, 80, 0.06)},
			a:       tank(),
			amounts: []float64{50, 85},
			text: head + "50 kg (50 L), no passengers besides the pilot, 0.1 kg of baggage. " +
				"SkyDemon's aircraft has no baggage loading point: the baggage is left out.",
		},
		{
			name: "a pilot of 1 kg",
			plan: Plan{Fuel: testFuel(50), Payload: testPayload(0, 80, 0)},
			a: testLoadsAircraft("L", false, 1, testPoint{"Fuel", true, 0, 100},
				testPoint{"Pilot", false, 1, 0}),
			amounts: []float64{50, 1},
			text:    head + "50 kg (50 L), no passengers besides the pilot, no baggage.",
		},
		{
			name: "a pilot of less",
			plan: Plan{Fuel: testFuel(50), Payload: testPayload(0, 80, 0)},
			a: testLoadsAircraft("L", false, 1, testPoint{"Fuel", true, 0, 100},
				testPoint{"Pilot", false, 0.99, 0}),
			amounts: []float64{50, 0.99},
			text: head + "50 kg (50 L), no passengers besides the pilot, no baggage. The " +
				"pilot's seat, Pilot, holds 1 kg: set your weight in SkyDemon.",
		},
		{
			// A front row of no pilot by SkyDemon's default, with
			// passengers put on it.
			name: "a front row of no pilot",
			plan: Plan{Fuel: testFuel(50), Payload: testPayload(1, 80, 0)},
			a: testLoadsAircraft("L", false, 1, testPoint{"Fuel", true, 0, 100},
				testPoint{"Front seats", false, 0, 0}),
			amounts: []float64{50, 80},
			text: head + "50 kg (50 L), 1 passenger of 80 kg besides the pilot, no baggage. " +
				"SkyDemon's default has no pilot in Front seats: set your weight in SkyDemon.",
		},
	})
}

// The OFP's fuel and payload are read in kg, in the units it names, the
// payload only whole and adding up to its passengers and cargo, and the
// airframe's maximum takeoff weight.
func TestLoadsOf(t *testing.T) {
	t.Parallel()

	p, err := DecodePlan(readFixture(t, "ofp-ifr.json"))
	if err != nil {
		t.Fatal(err)
	}

	if !p.Pounds || !p.Fuel.Known || math.Abs(p.Fuel.Kg-500*kgPerLb) > 1e-9 ||
		math.Abs(p.Fuel.TaxiKg-20*kgPerLb) > 1e-9 ||
		p.MaxTakeoffKg != 3600*kgPerLb ||
		p.UnitsUnread || p.Payload != (Payload{
		Passengers: 3, PassengerKg: 190 * kgPerLb, CargoKg: 60 * kgPerLb,
		OEWKg: 2400 * kgPerLb, Known: true, OEWKnown: true,
	}) {
		t.Errorf("in lb: %+v, %+v, %v", p.Fuel, p.Payload, p.Pounds)
	}

	// The VFR fixture has none.
	p, err = DecodePlan(readFixture(t, "ofp.json"))
	if err != nil || p.Fuel.Known || p.Payload.Known || p.Pounds {
		t.Errorf("none: %+v, %v", p, err)
	}

	for _, tc := range []struct {
		units, fuel, weights string
		want                 Plan
	}{
		{
			"kgs", `{"plan_ramp":"120"}`,
			`{"oew":"700","pax_count":"1","pax_weight":"80","cargo":"20","payload":"100"}`,
			Plan{Fuel: Fuel{Kg: 120, Known: true}, Payload: Payload{
				Passengers: 1, PassengerKg: 80, CargoKg: 20, OEWKg: 700, Known: true,
				OEWKnown: true,
			}},
		},
		// The structural maximum takeoff weight, not the runway's.
		{"kgs", `{}`, `{"max_tow":"1100","max_tow_struct":"1200"}`, Plan{MaxTakeoffKg: 1200}},
		{"kgs", `{}`, `{"max_tow_struct":"-1200"}`, Plan{}},
		// Without a payload, the passengers and cargo stand.
		{
			" KG ", `{"plan_ramp":120}`, `{"pax_count":0,"pax_weight":80,"cargo":0}`,
			Plan{Fuel: Fuel{Kg: 120, Known: true}, Payload: Payload{
				PassengerKg: 80,
				Known:       true,
			}},
		},
		{
			"kgs", `{"plan_ramp":"120"}`,
			`{"pax_count":"1","pax_weight":"80","cargo":"20","payload":"150"}`,
			Plan{Fuel: Fuel{Kg: 120, Known: true}, Payload: Payload{Off: true}},
		},
		{
			"", `{"plan_ramp":"120"}`, `{"pax_count":"1","pax_weight":"80","cargo":"0"}`,
			Plan{UnitsUnread: true},
		},
		{"stones", `{"plan_ramp":"120"}`, `{}`, Plan{UnitsUnread: true}},
		{"", `{}`, `{"payload":"100"}`, Plan{UnitsUnread: true}},
		{"", `{}`, `{"oew":"700"}`, Plan{}},
		{
			"lb", `{"plan_ramp":"100"}`, `{}`,
			Plan{Fuel: Fuel{Kg: 100 * kgPerLb, Known: true}, Pounds: true},
		},
		{"kg", `{"plan_ramp":"100"}`, `{}`, Plan{Fuel: Fuel{Kg: 100, Known: true}}},
		{
			"kg", `{"plan_ramp":"100","taxi":"6"}`, `{}`,
			Plan{Fuel: Fuel{Kg: 100, TaxiKg: 6, Known: true}},
		},
		{"kg", `{"plan_ramp":"100","taxi":"-6"}`, `{}`, Plan{Fuel: Fuel{Kg: 100, Known: true}}},
		{"kg", `{"taxi":"6"}`, `{}`, Plan{}},
		{"kg", `{"enroute_burn":"11"}`, `{}`, Plan{EnrouteKg: 11}},
		{"lb", `{"enroute_burn":100}`, `{}`, Plan{EnrouteKg: 100 * kgPerLb, Pounds: true}},
		{"stones", `{"enroute_burn":"11"}`, `{}`, Plan{}},
		{"kg", `{"enroute_burn":"-11"}`, `{}`, Plan{}},
		{"lb", `{"alternate_burn":"100"}`, `{}`, Plan{AlternateKg: 100 * kgPerLb, Pounds: true}},
		{"kg", `{"alternate_burn":{}}`, `{}`, Plan{}},
		// The payload within a kg of the passengers and cargo, or 1 % of
		// it, whichever is more.
		{
			"kgs", `{}`, `{"pax_count":"1","pax_weight":"80","cargo":"20","payload":"100.9"}`,
			Plan{Payload: Payload{Passengers: 1, PassengerKg: 80, CargoKg: 20, Known: true}},
		},
		{
			"kgs", `{}`, `{"pax_count":"1","pax_weight":"80","cargo":"20","payload":"101.1"}`,
			Plan{Payload: Payload{Off: true}},
		},
		{
			"kgs", `{}`, `{"pax_count":"10","pax_weight":"80","cargo":"200","payload":"1009"}`,
			Plan{Payload: Payload{Passengers: 10, PassengerKg: 80, CargoKg: 200, Known: true}},
		},
		{
			"kgs", `{}`, `{"pax_count":"10","pax_weight":"80","cargo":"200","payload":"1011"}`,
			Plan{Payload: Payload{Off: true}},
		},
		{"", `{}`, `{"pax_count":"1"}`, Plan{UnitsUnread: true}},
		{"", `{}`, `{}`, Plan{}},
		{"kgs", `{"plan_ramp":"-1"}`, `{"pax_count":"1.5","pax_weight":"80","cargo":"0"}`, Plan{}},
		{"kgs", `{}`, `{"pax_count":"1","pax_weight":{},"cargo":"0"}`, Plan{}},
		{
			"kgs", `{"plan_ramp":"2e6"}`, `{"pax_count":"2000","pax_weight":"80","cargo":"0"}`,
			Plan{},
		},
	} {
		var ofp apiOFP

		err := json.Unmarshal([]byte(`{"params":{"units":"`+tc.units+`"},"fuel":`+tc.fuel+
			`,"weights":`+tc.weights+`}`), &ofp)
		if err != nil {
			t.Fatal(err)
		}

		var got Plan

		loadsOf(&got, &ofp)

		if got.Fuel != tc.want.Fuel || got.Payload != tc.want.Payload ||
			got.UnitsUnread != tc.want.UnitsUnread ||
			got.Pounds != tc.want.Pounds || got.MaxTakeoffKg != tc.want.MaxTakeoffKg ||
			got.EnrouteKg != tc.want.EnrouteKg || got.AlternateKg != tc.want.AlternateKg {
			t.Errorf("%s %s %s: %+v, want %+v", tc.units, tc.fuel, tc.weights, got, tc.want)
		}
	}
}

// A plan made by Plan in SimBrief's link reads back into the tanks and
// the baggage point. The link is the one of the forms' TestSimBriefFuel,
// of 284.15 L of avgas, 10 L of it unusable, and 12 kg of baggage, in
// either units; the OFP is made of it as SimBrief makes it: the block
// fuel minfob, more than SimBrief plans of its own for so short a flight,
// and the cargo the freight given plus the airframe's bags per passenger,
// SimBrief's own weights. So the tanks get SkyDemon's fuel, the unusable
// fuel on top, within the rounding, and the baggage point SkyDemon's
// baggage only where the airframe's bags weigh nothing, else the bags on
// top.
func TestLoadsOfPlanned(t *testing.T) {
	t.Parallel()

	a := testLoadsAircraft("L", false, 0.72, testPoint{"Tank", true, 100, 300},
		testPoint{"Pilot", false, 85, 0}, testPoint{"Front Passenger", false, 0, 0},
		testPoint{"Baggage", false, 0, 0})
	a.FuelUnusable = 10

	for _, tc := range []struct {
		units, minfob, cargo string
		// The airframe's weights, in the units: its empty weight, of a
		// passenger and their bags.
		oew, each, bags float64
		perUnit         float64
	}{
		{"KGS", "0.197", "0.012", testEmptyKg, 79, 0, 1},
		{"KGS", "0.197", "0.012", testEmptyKg, 79, 20, 1},
		{"LBS", "0.435", "0.026", testEmptyKg / kgPerLb, 175, 0, kgPerLb},
		{"LBS", "0.435", "0.026", testEmptyKg / kgPerLb, 175, 44, kgPerLb},
	} {
		// The link's pax, the pilot and a passenger.
		const pax = 2

		minfob, errFuel := strconv.ParseFloat(tc.minfob, 64)
		freight, errCargo := strconv.ParseFloat(tc.cargo, 64)

		if errFuel != nil || errCargo != nil {
			t.Fatal(errFuel, errCargo)
		}

		cargo := freight*1000 + pax*tc.bags

		var ofp apiOFP

		err := json.Unmarshal(fmt.Appendf(nil, `{"params":{"units":%q},`+
			`"fuel":{"plan_ramp":%g},"weights":{"oew":%g,"pax_count":%d,"pax_weight":%g,`+
			`"cargo":%g,"payload":%g}}`, strings.ToLower(tc.units), minfob*1000, tc.oew, pax,
			tc.each, cargo, pax*tc.each+cargo), &ofp)
		if err != nil {
			t.Fatal(err)
		}

		var p Plan

		loadsOf(&p, &ofp)

		loads, text := Loads(&p, a)

		// Half a unit either way, as litres of avgas, and as kg.
		if len(loads) != 4 || math.Abs(loads[0].Amount-284.15) > tc.perUnit/2/0.72 ||
			math.Abs(loads[3].Amount-(12+pax*tc.bags*tc.perUnit)) > tc.perUnit/2 {
			t.Errorf("%s, bags of %g: %+v\n%s", tc.units, tc.bags, loads, text)
		}
	}
}

// The route gets SimBrief's payload and its block fuel, the alternate's in
// it, the first tank's fuel as the planned fuel; the plan's empty weight
// holds the crew, so the passengers are besides the pilot.
func TestFlightPlanLoads(t *testing.T) {
	t.Parallel()

	p, err := DecodePlan(readFixture(t, "ofp-ifr.json"))
	if err != nil || p.Alternate == nil {
		t.Fatalf("%+v, %v", p, err)
	}

	// 500 lb of avgas, the mains first; 3 passengers of 190 lb and 60 lb
	// of cargo.
	a := testLoadsAircraft("USG", false, 0.72,
		testPoint{"Pilot", false, 80, 0}, testPoint{"Mains", true, 150, 300},
		testPoint{"Tips", true, 40, 150}, testPoint{"Seats 3 and 4", false, 0, 0},
		testPoint{"Seats 5 and 6", false, 0, 0}, testPoint{"Baggage", false, 0, 0})
	b := FlightPlan(p, a)

	routes := parsed(t, b)
	if len(routes) != 1 || !slices.Equal(amountsOf(routes[0].Loads),
		[]float64{80, 300, 14.99, 172.37, 86.18, 27.22}) ||
		!strings.Contains(string(b), `Rules="Mixed" PlannedFuel="300.000000">`) {
		t.Fatalf("%+v\n%s", routes, b)
	}

	// The route's tanks differ: PlannedFuel is the first's.
	loads, _ := Loads(p, a)
	if note := PlannedFuelNote(loads); note != "the tanks hold different amounts, so "+
		"PlannedFuel is the first tank's, 300: how SkyDemon takes that is UNCONFIRMED" {
		t.Errorf("note %q", note)
	}

	if note := PlannedFuelNote([]route.Load{
		{Name: "L", Fuel: true, Amount: 50},
		{Name: "R", Fuel: true, Amount: 50.01},
		{Name: "Pilot", Amount: 80},
	}); note != "" {
		t.Errorf("alike: %q", note)
	}
}

// Of the loads the pilot is told only what to check: nothing where all went in
// as SimBrief planned it, what is SkyDemon's own, and what had no room.
func TestLoadsToCheck(t *testing.T) {
	t.Parallel()

	fuel := testFuel(72)

	for _, tc := range []struct {
		name string
		plan Plan
		text string
	}{
		{"all taken", Plan{Fuel: fuel, Payload: testPayload(2, 80, 30)}, ""},
		{
			"no payload",
			Plan{Fuel: fuel},
			" Payload: SkyDemon's defaults, as SimBrief's plan gives no payload.",
		},
		{
			"no fuel",
			Plan{Payload: testPayload(2, 80, 0)},
			" Fuel: SkyDemon's default, as SimBrief's plan gives no block fuel.",
		},
		{
			"seats overflowing",
			Plan{Fuel: fuel, Payload: testPayload(5, 80, 0)},
			" 2 passengers of SimBrief's have no seat in SkyDemon's aircraft: their " +
				"weight is on Row 1 Right.",
		},
	} {
		a := testLoadsAircraft("L", false, 0.72, testFourSeats()...)
		if got := LoadsToCheck(&tc.plan, a); got != tc.text {
			t.Errorf("%s: %q, want %q", tc.name, got, tc.text)
		}
	}

	// Neither: as Loads tells it.
	a := testLoadsAircraft("L", false, 0.72, testFourSeats()...)
	if _, text := Loads(&Plan{}, a); text == "" || LoadsToCheck(&Plan{}, a) != text {
		t.Errorf("none given: %q, want %q", LoadsToCheck(&Plan{}, a), text)
	}

	if got := LoadsToCheck(&Plan{Fuel: fuel}, &flightplan.Aircraft{}); got != "" {
		t.Errorf("without loads: %q", got)
	}
}

package webplan

import (
	"bytes"
	"encoding/json"
	"fmt"
	"math"
	"slices"
	"strings"
	"testing"

	"github.com/saschagrunert/skydemon-connect/internal/flightplan"
	"github.com/saschagrunert/skydemon-connect/internal/route"
)

// testLoads are picks of f's own aircraft: the fuel, nil for the route's, and
// the people and the baggage in the order of its places, none for the
// route's.
func testLoads(f *flight, fuel *float64, weights ...int) *LoadPicks {
	craft := f.Routes[0].Craft
	out := &LoadPicks{
		Name: craft.Head.Name, Registration: craft.Head.Registration, Fuel: fuel, Payload: nil,
	}

	if len(weights) == 0 {
		return out
	}

	out.Payload = f.pick(Picks{}).places()
	for i, one := range weights {
		out.Payload[i].Kg = one
	}

	return out
}

// sameLoads reports whether two routes' loads are the same, in any order, and
// also where one of them leaves out the places with nothing on them.
func sameLoads(a, b []route.Load) bool {
	sorted := func(loads []route.Load) []string {
		var out []string

		for _, l := range loads {
			if l.Amount > 0 {
				out = append(out, fmt.Sprintf("%+v", l))
			}
		}

		slices.Sort(out)

		return out
	}

	return slices.Equal(sorted(a), sorted(b))
}

// said are the picks as they are sent.
func said(t *testing.T, picks *LoadPicks) string {
	t.Helper()

	if picks == nil {
		return "none"
	}

	text, err := json.Marshal(picks)
	if err != nil {
		t.Fatal(err)
	}

	return string(text)
}

// Fuel typed is in the tanks, the main one first, and the rest counts with it.
func TestPickFuel(t *testing.T) {
	t.Parallel()

	noFuel := []string{
		`<LoadingPoint Name="Main Fuel Tank" Weight="74.00" />`,
		`<LoadingPoint Name="Main Fuel Tank" Weight="0.00" />`,
	}

	for _, tc := range []struct {
		name      string
		with      []string
		fuel      float64
		from      FuelFrom
		tanks     float64
		left      float64
		takeoffKg int
		changed   string
		main, aux float64
	}{
		{"less", nil, 50.5, FuelFromPicked, 50.5, 23.4, 1030, "[loads]", 50.5, 0},
		{"both tanks", nil, 100, FuelFromPicked, 100, 72.9, 1072, "[loads]", 77, 23},
		{"full", nil, 154, FuelFromPicked, 154, 126.9, 1117, "[loads]", 77, 77},
		{"more than they hold", nil, 1e9, FuelFromPicked, 154, 126.9, 1117, "[loads]", 77, 77},
		{"none", nil, -5, FuelFromPicked, 0, -21.1, 995, "[loads]", 0, 0},
		{"as it is", nil, 74, FuelFromRoute, 74, 46.9, 1050, "[]", 74, 0},
		{"as it is shown", nil, 74.04, FuelFromRoute, 74, 46.9, 1050, "[]", 74, 0},
		{"the usual, said to be so", noFuel, 148, FuelFromPicked, 148, 120.9, 1112, "[loads]", 74, 74},
	} {
		p := openedPlanner(t, opening{Name: exampleFile, With: tc.with})
		picks := Picks{Loads: testLoads(p.flights[0], &tc.fuel)}
		got := planOf(t, p, 0, picks)

		if got.Fuel.From != tc.from || got.Fuel.Tanks != tc.tanks || got.Fuel.Left != tc.left ||
			got.Weight.TakeoffKg != tc.takeoffKg || fmt.Sprint(got.Changed) != tc.changed ||
			strings.Contains(codes(got.Notes), "fuel") {
			t.Errorf("%s: %v, %+v, %+v, %+v", tc.name, got.Changed, got.Fuel, got.Weight, got.Notes)
		}

		loads := p.flights[0].pick(picks).Loads
		if loads[0].Amount != tc.main || loads[len(loads)-1].Amount != tc.aux {
			t.Errorf("%s: %+v", tc.name, loads)
		}
	}
}

// People and baggage typed are on their places, and the balance, the notes
// and what the maximum weight leaves for fuel count with them.
func TestPickPayload(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		name      string
		kg        []int
		want      string
		takeoffKg int
		most      float64
		pilot     bool
	}{
		// 1,150 kg less 880 of the aircraft, over 0.84 kg/L, and the 8 L of
		// taxiing.
		{"as it is", []int{80, 78, 0, 0, 12}, "none", 1050, 192.9, true},
		{"one more", []int{80, 78, 60, 0, 12}, `{"name":"Diamond DA40D",` +
			`"registration":"D-EXXX","fuel":null,"payload":[` +
			`{"name":"Pilot","kg":80},{"name":"Front Passenger","kg":78},` +
			`{"name":"Row 1 Left","kg":60},{"name":"Row 1 Right","kg":0},` +
			`{"name":"Baggage","kg":12}]}`, 1110, 121.5, true},
		{"too much", []int{100, 100, 90, 90, 40}, "", 1300, -104.7, true},
		{"nobody", []int{0, 0, 0, 0, 0}, "", 880, 395.3, false},
		{"less than nothing", []int{80, 78, -60, 0, 12}, "none", 1050, 192.9, true},
	} {
		p := examplePlanner(t)
		f := p.flights[0]
		got := planOf(t, p, 0, Picks{Loads: testLoads(f, nil, tc.kg...)})

		if text := said(t, got.Picks.Loads); tc.want != "" && text != tc.want {
			t.Errorf("%s: taken as %s", tc.name, text)
		}

		if got.Weight.TakeoffKg != tc.takeoffKg || got.Loading.Most == nil ||
			math.Abs(*got.Loading.Most-tc.most) > 0.05 || *got.Loading.Tanks != 74 ||
			got.Fuel.From != FuelFromRoute {
			t.Errorf("%s: %+v, most %v", tc.name, got.Weight, *got.Loading.Most)
		}

		if pilot := f.pick(got.Picks).piloted(); pilot != tc.pilot {
			t.Errorf("%s: a pilot is %v", tc.name, pilot)
		}
	}
}

// inUnits are the example in each unit a pilot may have its fuel shown in.
func inUnits(tb testing.TB) map[string]*Planner {
	tb.Helper()

	const litres = `FuelMeasurementVolumeType="Litres"`

	return map[string]*Planner{
		"L": examplePlanner(tb),
		"USG": openedPlanner(tb, opening{Name: exampleFile, With: []string{
			litres, `FuelMeasurementVolumeType="USGallons"`,
		}}),
		"lb": openedPlanner(tb, opening{Name: exampleFile, With: inPounds()}),
	}
}

// With the most fuel its weight leaves a flight is at its maximum, not above.
func TestLoadingMost(t *testing.T) {
	t.Parallel()

	for unit, p := range inUnits(t) {
		for weight := 60; weight < 120; weight += 7 {
			loads := testLoads(p.flights[0], nil, 80, 78, weight, 0, 12)
			got := planOf(t, p, 0, Picks{Loads: loads})

			loads.Fuel = got.Loading.Most
			if *loads.Fuel > *got.Loading.Full {
				continue
			}

			got = planOf(t, p, 0, Picks{Loads: loads})
			if got.Weight.TakeoffKg != *got.Weight.MaxKg || *got.Picks.Loads.Fuel != *loads.Fuel {
				t.Errorf("%d kg, %g %s: %+v", weight, *loads.Fuel, unit, got.Weight)
			}
		}
	}
}

// With the least fuel a flight has what it needs, and a tenth less not.
func TestLoadingLeast(t *testing.T) {
	t.Parallel()

	for unit, p := range inUnits(t) {
		for _, altitude := range []string{"", "2500", "7500"} {
			least := *planOf(t, p, 0, Picks{Altitude: altitude}).Loading.Least
			less := tenth(least - 0.1)

			for _, tc := range []struct {
				fuel    float64
				isShort bool
			}{{least, false}, {less, true}} {
				got := planOf(t, p, 0, Picks{
					Altitude: altitude, Loads: testLoads(p.flights[0], &tc.fuel),
				})
				if (got.Flown.Needed.Short != nil) != tc.isShort || got.Fuel.Tanks != tc.fuel {
					t.Errorf("%s: %g %s: %+v", altitude, tc.fuel, unit, got.Flown.Needed)
				}
			}
		}
	}
}

// Another aircraft has the people picked on its own places, and its usual
// fuel: what was typed is of the other's tanks.
func TestPickLoadsOfAnother(t *testing.T) {
	t.Parallel()

	p := examplePlanner(t)
	f := p.flights[0]
	picks := Picks{Aircraft: f.Crafts[1].Head.ID, Loads: testLoads(f, new(50.0), 90, 78, 30, 0, 12)}
	got := planOf(t, p, 0, picks)

	if got.Fuel.From != FuelFromUsual || got.Fuel.Tanks != 112.5 ||
		got.Picks.Loads == nil || got.Picks.Loads.Fuel != nil ||
		!slices.Equal(got.Weight.Loads, []Load{
			{"Pilot", 90}, {"Front Passenger", 78}, {"Rear Left", 30}, {"Baggage", 12},
		}) {
		t.Errorf("%+v, %+v, %s", got.Weight, got.Fuel, said(t, got.Picks.Loads))
	}

	// What is taken is taken again the same, and back in the first aircraft.
	again := planOf(t, p, 0, got.Picks)
	if said(t, again.Picks.Loads) != said(t, got.Picks.Loads) {
		t.Errorf("%s, was %s", said(t, again.Picks.Loads), said(t, got.Picks.Loads))
	}

	picks.Loads = testLoads(f, new(50.0))
	if got = planOf(t, p, 0, picks); got.Picks.Loads != nil || len(got.Changed) != 1 {
		t.Errorf("fuel alone: %v, %s", got.Changed, said(t, got.Picks.Loads))
	}
}

// The file saved is read with what was picked, and named by it.
func TestPickLoadsSaved(t *testing.T) {
	t.Parallel()

	p := examplePlanner(t)
	f := p.flights[0]
	arg := FlightArg{Flight: f.Head.ID, Now: testNow, Picks: Picks{
		Loads: testLoads(f, new(100.0), 80, 78, 30, 0, 12),
	}}

	got, out, err := p.skydemon(arg)
	if err != nil || got.Same || !strings.Contains(got.Name, "100 L, 200 kg aboard") {
		t.Fatalf("%+v, %v", got, err)
	}

	for _, want := range []string{
		// The first tank's, as SkyDemon has it.
		`PlannedFuel="77.000000"`,
		`<LoadingPoint Name="Main Fuel Tank" Weight="77.00" />`,
		`<LoadingPoint Name="Row 1 Left" Weight="30.00" />`,
		`<LoadingPoint Name="Auxiliary Fuel Tank" Weight="23.00" />`,
	} {
		if !bytes.Contains(out, []byte(want)) {
			t.Errorf("no %s in\n%s", want, out)
		}
	}

	routes, _, err := flightplan.ParseRoutes(bytes.NewReader(out), nil)
	if err != nil || len(routes) != 1 || !sameLoads(routes[0].Loads, f.pick(arg.Picks).Loads) {
		t.Errorf("read as %+v, %v", routes, err)
	}
}

// Loads are as they can be: one of a place that the aircraft hasn't counts.
func TestPickLoadsOdd(t *testing.T) {
	t.Parallel()

	p := examplePlanner(t)
	loads := testLoads(p.flights[0], nil, 80)
	loads.Payload = append(loads.Payload, Load{"Ski box", 20}, Load{"Roof", 0})

	got := planOf(t, p, 0, Picks{Loads: loads})
	if got.Weight.TakeoffKg != 1070 || !strings.Contains(said(t, got.Picks.Loads), "Ski box") ||
		strings.Contains(said(t, got.Picks.Loads), "Roof") {
		t.Errorf("%+v, %s", got.Weight, said(t, got.Picks.Loads))
	}

	loads.Payload = []Load{{"Pilot", 1 << 40}}
	if got = planOf(t, p, 0, Picks{Loads: loads}); got.Weight.TakeoffKg > mostKg+2000 {
		t.Errorf("%+v", got.Weight)
	}
}

// A plan of SimBrief's keeps SimBrief's people and fuel: there is nothing to
// load, and what is asked for isn't taken.
func TestLoadsOfSimBrief(t *testing.T) {
	t.Parallel()

	p := openedPlanner(t, opening{Name: exampleDA40})

	_, err := p.openData("", exampleAnswer(t))
	if err != nil {
		t.Fatal(err)
	}

	want := planOf(t, p, 0, Picks{})
	got := planOf(t, p, 0, Picks{Loads: testLoads(p.flights[0], new(20.0), 1)})

	if got.Loading != nil || got.Picks.Loads != nil || got.Fuel.Tanks != want.Fuel.Tanks ||
		got.Weight.TakeoffKg != want.Weight.TakeoffKg {
		t.Errorf("%+v, %+v, %+v", got.Picks, got.Fuel, got.Weight)
	}
}

// Nobody may know what is in the tanks: then the pilot can say so, and people
// alone leave it unknown.
func TestPickFuelNotKnown(t *testing.T) {
	t.Parallel()

	p := openedPlanner(t, opening{Name: exampleFile, With: []string{
		`<LoadingPoint Name="Main Fuel Tank" Weight="74.00" />`,
		`<LoadingPoint Name="Main Fuel Tank" Weight="0.00" />`,
		`DefaultValue="74.00"`, `DefaultValue="0.00"`, `Capacity="77.00"`, `Capacity="0.00"`,
	}})
	f := p.flights[0]

	got := planOf(t, p, 0, Picks{Loads: testLoads(f, nil, 90)})
	if l := got.Loading; !l.HasTanks || l.Tanks != nil || l.Full != nil || got.Fuel != nil {
		t.Errorf("%+v, %+v", l, got.Fuel)
	}

	got = planOf(t, p, 0, Picks{Loads: testLoads(f, new(60.0))})
	if got.Fuel == nil || got.Fuel.Tanks != 60 || got.Fuel.From != FuelFromPicked {
		t.Errorf("%+v, %+v", got.Loading, got.Fuel)
	}
}

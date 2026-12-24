package webplan

import (
	"testing"
)

// The figures of fuel are in the unit the pilot sees it in, those of the
// plan, of a trip and of what is left alike: here the example's of litres in
// US gallons.
func TestFuelInItsUnit(t *testing.T) {
	t.Parallel()

	p := openedPlanner(t, opening{Name: exampleFile, With: inGallons()},
		opening{Name: exampleBack, With: inGallons()})

	got := planOf(t, p, 0, Picks{})
	if f := got.Fuel; f.Unit != "USG" || f.Tanks != 19.5 || f.Taxi != 2.1 || f.Burn != 4.4 ||
		f.Trip != 3.5 || f.LeftMin != 169 {
		t.Errorf("%+v", f)
	}

	if len(p.trips) != 1 {
		t.Fatalf("%d trips", len(p.trips))
	}

	trip, err := p.trip(TripArg{Trip: p.trips[0].Head.ID, Picks: nil})
	if err != nil {
		t.Fatal(err)
	}

	// What is left after both, on one fill of the first's tanks.
	there, back := planOf(t, p, 0, Picks{}).Fuel, planOf(t, p, 1, Picks{}).Fuel

	want := tenth(there.Usable - there.Taxi - there.Trip - back.Taxi - back.Trip)
	if trip.Unit != "USG" || trip.Left == nil || *trip.Left < want-0.11 || *trip.Left > want+0.11 {
		t.Errorf("%+v, want %v left", trip, want)
	}
}

// inGallons has the example's DA40 measure its fuel in US gallons.
func inGallons() []string {
	return []string{
		`FuelMeasurementVolumeType="Litres"`, `FuelMeasurementVolumeType="USGallons"`,
	}
}

// The airspeed and the burn, and SimBrief's level, are those of an altitude
// that is flown, also where the route's own is none of its legs': SkyDemon
// keeps that of a route whose legs were all changed.
func TestLevelOfLegs(t *testing.T) {
	t.Parallel()

	legs := func(route, leg string) []string {
		return []string{
			`Level="4500"`,
			`Level="` + route + `"`,
			`Level="MSL"`,
			`Level="` + leg + `"`,
		}
	}

	for name, tc := range map[string]struct {
		with  []string
		kt    int
		level string
	}{
		"the route's":     {nil, 115, "4,500 ft"},
		"the legs' lower": {legs("9500", "2500"), 113, "2,500 ft"},
		"the legs' own":   {legs("2500", "9500"), 120, "9,500 ft"},
		"one of them": {
			[]string{
				`Level="4500"`, `Level="9500"`, `ToType="RadioAid" Level="MSL"`,
				`ToType="RadioAid" Level="2500"`,
			}, 120, "9,500 ft",
		},
	} {
		p := openedPlanner(t, opening{Name: exampleFile, With: tc.with})

		link, err := p.simbriefLink(SimBriefLinkArg{
			Flight: p.flights[0].Head.ID, Picks: Picks{}, Now: exampleNow().UnixMilli(),
		})
		if err != nil {
			t.Fatal(err)
		}

		if got := planOf(t, p, 0, Picks{}); got.Flown.Kt == nil || *got.Flown.Kt != tc.kt ||
			link.Level != tc.level || link.Steps != (name == "one of them") {
			t.Errorf("%s: %d kt, %+v", name, *got.Flown.Kt, link)
		}
	}
}

// Fuel is burned between two places as time and way go by.
func TestWhereBurned(t *testing.T) {
	t.Parallel()

	a, b := PathPoint{NM: 10, Min: 5, Fuel: 2}, PathPoint{NM: 30, Min: 15, Fuel: 6}

	for fuel, want := range map[float64]PathPoint{
		1: {NM: 10, Min: 5, Fuel: 2}, 3: {NM: 15, Min: 7.5, Fuel: 2}, 9: {NM: 30, Min: 15, Fuel: 2},
	} {
		if got := whereBurned(a, b, fuel); got != want {
			t.Errorf("%v: %+v, want %+v", fuel, got, want)
		}
	}

	if got := whereBurned(a, a, 2); got != a {
		t.Errorf("without a burn: %+v", got)
	}
}

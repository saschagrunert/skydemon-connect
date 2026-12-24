package simbrief

import (
	"slices"
	"strings"
	"testing"

	"github.com/saschagrunert/skydemon-connect/internal/flightplan"
	"github.com/saschagrunert/skydemon-connect/internal/route"
)

// testAirframeID is of an airframe a pilot saved.
const testAirframeID = "123456_1"

// Of aircraft that match alike, those whose maximum takeoff weight is
// within 3 % of that of the pilot's SimBrief airframe are left, the first
// of them picked, where every other's is at least 3 % further off than the
// nearest: not with one of none, nor by an airframe the pilot didn't save.
func TestPickWeight(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		name     string
		airframe string
		planned  float64
		alike    []float64
		left     []float64
	}{
		{"the second", testAirframeID, 1300, []float64{1200, 1300}, []float64{1300}},
		{"the first of three", testAirframeID, 1200, []float64{1200, 1300, 1400}, []float64{1200}},
		{"3 % off", testAirframeID, 1000, []float64{900, 970}, []float64{970}},
		{"rounded", testAirframeID, 1198, []float64{1200, 1150}, []float64{1200}},
		{"none within 3 %", testAirframeID, 1000, []float64{900, 969}, nil},
		{
			"two of the weight", testAirframeID, 1300,
			[]float64{1200, 1300, 1300},
			[]float64{1300, 1300},
		},
		{
			"two near", testAirframeID, 1300,
			[]float64{1200, 1270, 1300},
			[]float64{1270, 1300},
		},
		{"all near", testAirframeID, 1300, []float64{1300, 1270}, nil},
		// One within the 3 %, the other just beyond them.
		{"two not told apart", testAirframeID, 1300, []float64{1270, 1250}, nil},
		{"not the pilot's airframe", "", 1300, []float64{1200, 1300}, nil},
		{"no weight planned", testAirframeID, 0, []float64{1200, 1300}, nil},
		{"none in SkyDemon", testAirframeID, 1300, []float64{0, 1300}, nil},
		{"only one", testAirframeID, 1300, []float64{1300}, nil},
	} {
		matched := Matched{}
		for _, kg := range tc.alike {
			matched.Alike = append(matched.Alike, flightplan.Aircraft{MaxKg: kg})
		}

		matched.Aircraft = matched.Alike[0]
		text := matched.PickWeight(&Plan{MaxTakeoffKg: tc.planned, AirframeID: tc.airframe})

		want := tc.left
		if want == nil {
			want = tc.alike
		}

		left := make([]float64, 0, len(matched.Alike))
		for i := range matched.Alike {
			left = append(left, matched.Alike[i].MaxKg)
		}

		if matched.ByWeight != (tc.left != nil) || matched.MaxKg != want[0] ||
			!slices.Equal(left, want) {
			t.Errorf("%s: %+v", tc.name, matched)
		}

		if (text == "") != (len(tc.alike) == 1) {
			t.Errorf("%s: log %q", tc.name, text)
		}
	}
}

// The log names each aircraft that matches alike with its weight, in the
// plan's units, and the plan's, with whether it counts.
func TestPickWeightLog(t *testing.T) {
	t.Parallel()

	for airframe, with := range map[string]string{
		testAirframeID: "your SimBrief airframe's 2,900 lb",
		"":             "not compared with SimBrief's 2,900 lb, as its airframe isn't one you saved",
	} {
		matched := Matched{Alike: []flightplan.Aircraft{
			{Name: "Test Trainer", Registration: "D-EXXX", MaxKg: 2600 * kgPerLb},
			{Name: "Test Tourer"},
		}}

		want := `maximum takeoff weight of the 2 aircraft that match alike: ` +
			`"Test Trainer (D-EXXX)" 2,600 lb, "Test Tourer" 0 lb, ` + with
		if got := matched.PickWeight(&Plan{
			AirframeID: airframe, MaxTakeoffKg: 2900 * kgPerLb, Pounds: true,
		}); got != want {
			t.Errorf("%q, want %q", got, want)
		}
	}
}

// Where SkyDemon's aircraft clearly differs from the pilot's SimBrief
// airframe, one sentence says so: of the maximum takeoff weight from 5 %,
// else of the cruise airspeed from 20 %, of the closest profile. None for
// less, without a value, for an aircraft of another type, or for an
// airframe the pilot didn't save; the log has the values.
func TestCompare(t *testing.T) {
	t.Parallel()

	const (
		weight = " SimBrief plans with 1,200 kg maximum takeoff weight, your Test Trainer in " +
			"SkyDemon has 1,140 kg: check the aircraft."
		cruise = " SimBrief plans with 178 kt cruise airspeed, the closest of your Test Trainer " +
			"in SkyDemon is 142 kt: check the aircraft."
	)

	for _, tc := range []struct {
		name            string
		planned, own    float64
		kt              float64
		plannedType, of string
		want            string
	}{
		{"alike", 1200, 1200, 140, "DA40", "DA40", ""},
		{"another weight", 1200, 1140, 140, "DA40", "DA40", weight},
		{"both differ", 1200, 1140, 178, "DA40", "DA40", weight},
		{"another airspeed", 1200, 1200, 178, "DA40", "DA40", cruise},
		{"less than 5 % off", 1200, 1141, 140, "DA40", "DA40", ""},
		{"less than 20 % off", 1200, 1200, 177, "DA40", "DA40", ""},
		{"no weight planned", 0, 1200, 0, "DA40", "DA40", ""},
		{"no weight in SkyDemon", 1200, 0, 140, "DA40", "DA40", ""},
		{"another type", 7000, 1200, 300, "TBM9", "DA40", ""},
		{"of its model", 1200, 1140, 140, "DA40", "DV40", weight},
		{"no type in SkyDemon", 1200, 1140, 140, "DA40", "", weight},
		{"no type planned", 1200, 1140, 140, "", "DA40", weight},
	} {
		a := &flightplan.Aircraft{
			Name: "Test Trainer", Type: tc.of, MaxKg: tc.own, Cruise: testProfiles(),
		}

		p := &Plan{
			AirframeID: testAirframeID, AircraftType: tc.plannedType,
			MaxTakeoffKg: tc.planned, CruiseKt: tc.kt, LevelFt: 6000,
		}

		if got, _ := Compare(p, a); got != tc.want {
			t.Errorf("%s: %q, want %q", tc.name, got, tc.want)
		}

		p.AirframeID = ""
		if got, values := Compare(p, a); got != "" || values == "" {
			t.Errorf("%s, not the pilot's airframe: %q, log %q", tc.name, got, values)
		}
	}

	// In the plan's units; one without a name or profiles is told too.
	got, values := Compare(&Plan{
		AirframeID: testAirframeID, MaxTakeoffKg: 2900 * kgPerLb, Pounds: true, CruiseKt: 140,
		Payload: Payload{OEWKg: 1900 * kgPerLb},
	}, &flightplan.Aircraft{MaxKg: 2600 * kgPerLb, EmptyKg: 1700 * kgPerLb})
	if !strings.HasPrefix(got, " SimBrief plans with 2,900 lb maximum takeoff weight, your "+
		"aircraft in SkyDemon has 2,600 lb: ") ||
		values != " SimBrief's aircraft and SkyDemon's: maximum takeoff weight 2,900 lb and "+
			"2,600 lb, empty weight 1,900 lb and 1,700 lb, cruise airspeed 140 kt and 0 kt;" {
		t.Errorf("in lb: %q, log %q", got, values)
	}

	if got, _ := Compare(&Plan{AirframeID: testAirframeID, CruiseKt: 140},
		&flightplan.Aircraft{}); got != "" {
		t.Errorf("without profiles: %q", got)
	}
}

// An airspeed the profile has for higher levels only, e.g. a turboprop's
// design cruise, isn't told on a low hop, but at its level is.
func TestCompareLow(t *testing.T) {
	t.Parallel()

	a := &flightplan.Aircraft{Cruise: []flightplan.CruiseProfile{{
		Name: "Design", TrueAirspeed: true, Entries: []route.CruiseEntry{{LevelFt: 28000, Kt: 320}},
	}}}

	for level, told := range map[int]bool{10000: false, 28000: true, 30000: true} {
		got, _ := Compare(&Plan{
			AirframeID: testAirframeID, CruiseKt: 250, LevelFt: level,
		}, a)
		if (got != "") != told {
			t.Errorf("at %d ft: %q", level, got)
		}
	}
}

// An aircraft that its route's fuel and payload make heavier than its own
// maximum takeoff weight is told, with both weights, also by SkyDemon's
// defaults, and that it may be the wrong one: not up to 5 kg above it, for
// the rounding, and its unusable fuel, nor where the taxi fuel makes the
// difference, SkyDemon's or SimBrief's, nor where a part of the weight isn't
// known.
func TestOverweight(t *testing.T) {
	t.Parallel()

	const told = " Takeoff weight 1,340 kg, your Test may have 1,150 kg: change the load."

	// 700 kg empty, 4 passengers of 100 kg, 50 kg of bags and 190 kg of
	// fuel.
	planned := testPayload(4, 100, 50)
	planned.OEWKg = testEmptyKg

	for _, tc := range []struct {
		name   string
		change func(p *Plan, a *flightplan.Aircraft)
		want   string
	}{
		{"190 kg too heavy", func(*Plan, *flightplan.Aircraft) {}, told},
		{"SimBrief's own airframe of 1,280 kg", func(p *Plan, _ *flightplan.Aircraft) {
			p.MaxTakeoffKg = 1280
		}, told},
		{"at its maximum", func(_ *Plan, a *flightplan.Aircraft) { a.MaxKg = 1340 }, ""},
		{"5 kg above", func(_ *Plan, a *flightplan.Aircraft) { a.MaxKg = 1335 }, ""},
		{
			"6 kg above", func(_ *Plan, a *flightplan.Aircraft) { a.MaxKg = 1334 },
			strings.Replace(told, "1,150", "1,334", 1),
		},
		{"the unusable fuel", func(_ *Plan, a *flightplan.Aircraft) {
			a.FuelUnusable = 12.5
		}, strings.Replace(told, "1,340", "1,350", 1)},
		// 12.5 L of it, 10 kg.
		{"5 kg and the unusable fuel above", func(_ *Plan, a *flightplan.Aircraft) {
			a.FuelUnusable, a.MaxKg = 12.5, 1335
		}, ""},
		{"6 kg and the unusable fuel above", func(_ *Plan, a *flightplan.Aircraft) {
			a.FuelUnusable, a.MaxKg = 12.5, 1334
		}, " Takeoff weight 1,350 kg, your Test may have 1,334 kg: change the load."},
		{"the unusable fuel by mass", func(_ *Plan, a *flightplan.Aircraft) {
			a.FuelMass, a.FuelKgPerL, a.FuelUnusable, a.MaxKg = true, 0, 10, 1335
		}, ""},
		{"the taxi fuel", func(_ *Plan, a *flightplan.Aircraft) {
			a.Flown.TaxiFuel = 12.5
		}, strings.Replace(told, "1,340", "1,330", 1)},
		{"lighter by the taxi fuel", func(_ *Plan, a *flightplan.Aircraft) {
			a.Flown.TaxiFuel, a.MaxKg = 12.5, 1330
		}, ""},
		{"5 kg and SimBrief's taxi fuel above", func(p *Plan, a *flightplan.Aircraft) {
			p.Fuel.TaxiKg, a.MaxKg = 20, 1315
		}, ""},
		{"6 kg and SimBrief's taxi fuel above", func(p *Plan, a *flightplan.Aircraft) {
			p.Fuel.TaxiKg, a.MaxKg = 20, 1314
		}, strings.Replace(told, "1,150", "1,314", 1)},
		// 12.5 L of SkyDemon's, 10 kg.
		{"5 kg and what SimBrief taxis more above", func(p *Plan, a *flightplan.Aircraft) {
			p.Fuel.TaxiKg, a.Flown.TaxiFuel, a.MaxKg = 20, 12.5, 1315
		}, ""},
		{"6 kg and what SimBrief taxis more above", func(p *Plan, a *flightplan.Aircraft) {
			p.Fuel.TaxiKg, a.Flown.TaxiFuel, a.MaxKg = 20, 12.5, 1314
		}, " Takeoff weight 1,330 kg, your Test may have 1,314 kg: change the load."},
		{"5 kg above, SimBrief taxis less", func(p *Plan, a *flightplan.Aircraft) {
			p.Fuel.TaxiKg, a.Flown.TaxiFuel, a.MaxKg = 5, 12.5, 1325
		}, ""},
		{"more taxi fuel than fuel", func(_ *Plan, a *flightplan.Aircraft) {
			a.Flown.TaxiFuel, a.MaxKg = 300, 1000
		}, " Takeoff weight 1,150 kg, your Test may have 1,000 kg: change the load."},
		{"rounded", func(_ *Plan, a *flightplan.Aircraft) {
			a.EmptyKg, a.Flown.TaxiFuel, a.MaxKg = 700.3, 8, 1150.4
		}, strings.Replace(told, "1,340", "1,334", 1)},
		{"by mass", func(_ *Plan, a *flightplan.Aircraft) {
			a.FuelMass, a.FuelKgPerL = true, 0
		}, told},
		{"in lb", func(p *Plan, a *flightplan.Aircraft) {
			p.Pounds, a.MaxKg = true, 2550*kgPerLb
		}, " Takeoff weight 2,954 lb, your Test may have 2,550 lb: change the load."},
		{"two tanks", func(_ *Plan, a *flightplan.Aircraft) {
			a.Defaults = append(a.Defaults, route.Load{Name: "Tank 2", Fuel: true})
			a.Capacities = append(a.Capacities, 300)
		}, told},
		{"without a name", func(_ *Plan, a *flightplan.Aircraft) {
			a.Name = ""
		}, strings.Replace(told, "Test", "D-EXYZ", 1)},
		{"no tanks", func(_ *Plan, a *flightplan.Aircraft) {
			a.Defaults, a.Capacities, a.MaxKg = a.Defaults[1:], a.Capacities[1:], 1100
		}, " Takeoff weight 1,150 kg, your Test may have 1,100 kg: change the load."},
		// 200 L of 0.8 kg/L, the pilot of 85 kg and 4 kg of bags.
		{"SkyDemon's defaults", func(p *Plan, a *flightplan.Aircraft) {
			p.Fuel, p.Payload, a.MaxKg = Fuel{}, Payload{}, 900
		}, " Takeoff weight 949 kg, your Test may have 900 kg: change the load."},

		{"no maximum", func(_ *Plan, a *flightplan.Aircraft) { a.MaxKg = 0 }, ""},
		{"no empty weight", func(_ *Plan, a *flightplan.Aircraft) { a.EmptyKg, a.MaxKg = 0, 600 }, ""},
		{"fuel of no known density", func(_ *Plan, a *flightplan.Aircraft) {
			a.FuelKgPerL, a.MaxKg = 0, 1000
		}, ""},
		{"no fuel planned", func(p *Plan, a *flightplan.Aircraft) {
			p.Fuel, a.Defaults[0].Amount, a.MaxKg = Fuel{}, 0, 1000
		}, ""},
		{"no place for payload", func(_ *Plan, a *flightplan.Aircraft) {
			a.Defaults, a.Capacities, a.MaxKg = a.Defaults[:1], a.Capacities[:1], 800
		}, ""},
		{"no loading points", func(_ *Plan, a *flightplan.Aircraft) {
			a.Defaults, a.Capacities, a.MaxKg = nil, nil, 600
		}, ""},
	} {
		p := &Plan{Fuel: testFuel(190), Payload: planned}
		a := testLoadsAircraft(flightplan.FuelShownLitres, false, 0.8, testFourSeats()...)
		a.MaxKg, a.Capacities[0] = 1150, 300
		tc.change(p, a)

		loads, _ := Loads(p, a)
		if got := Overweight(p, a, loads, false); got != tc.want {
			t.Errorf("%s: %q, want %q", tc.name, got, tc.want)
		}

		want := strings.Replace(tc.want, "the load.", "the load or the aircraft.", 1)
		if got := Overweight(p, a, loads, true); got != want {
			t.Errorf("%s, guessed: %q, want %q", tc.name, got, want)
		}
	}
}

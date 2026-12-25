package webplan

import (
	"bytes"
	"slices"
	"strings"
	"testing"

	"github.com/saschagrunert/skydemon-connect/internal/flightplan"
	"github.com/saschagrunert/skydemon-connect/internal/route"
)

// startedText is what a starter has, as a line.
func startedText(values []StarterValue) string {
	out := make([]string, 0, len(values))
	for _, v := range values {
		out = append(out, string(v.What)+" "+valueText(v.Value))
	}

	return strings.Join(out, ", ")
}

// A starter has what SimBrief's plan tells of its aircraft, says so in its
// name, and leaves the rest to the pilot, told one by one.
func TestStarter(t *testing.T) {
	t.Parallel()

	usual := []AircraftWhat{WhatClimb, WhatDescent, WhatSeatArms, WhatTankArms, WhatLimits}

	for _, tc := range []struct {
		why    string
		with   []string
		name   string
		filled string
		empty  []AircraftWhat
	}{
		{
			"all it can tell", nil, "DA40 (SimBrief, sim only) (DEXXX).aircraft",
			"type DA40, registration DEXXX, empty-weight 905 kg, maximum-weight 1200 kg, " +
				"usable-fuel 124 kg, cruise 120 kt, burn 15 kg/h, equipment DFGLOVY/S",
			append(slices.Clone(usual), WhatCeiling, WhatFuelType),
		},
		{
			"in pounds",
			[]string{`"kgs"`, `"lbs"`},
			"DA40 (SimBrief, sim only) (DEXXX).aircraft",
			"type DA40, registration DEXXX, empty-weight 411 kg, maximum-weight 544 kg, " +
				"usable-fuel 124 lb, cruise 120 kt, burn 15 lb/h, equipment DFGLOVY/S",
			append(slices.Clone(usual), WhatCeiling, WhatFuelType),
		},
		{
			"little",
			[]string{
				`"DEXXX"`, "{}", `"905"`, "{}", `"1200"`, "{}", `"124"`, "{}", `"SDFGY/S"`, "{}",
				`"DA40"`, "{}",
			},
			"Aircraft (SimBrief, sim only).aircraft", "cruise 120 kt, burn 15 kg/h",
			append(slices.Clone(usual), WhatType, WhatRegistration, WhatEmptyWeight,
				WhatMaximumWeight, WhatUsableFuel, WhatEquipment, WhatCeiling, WhatFuelType),
		},
	} {
		t.Run(tc.why, func(t *testing.T) {
			t.Parallel()

			p := New("v0.9.0")
			f := openAnswer(t, p, tc.with...)

			got, data, err := p.starter(FileArg{f.Head.ID})
			if err != nil {
				t.Fatal(err)
			}

			if filled := startedText(got.Filled); got.Name != tc.name || filled != tc.filled ||
				!slices.Equal(got.Empty, tc.empty) {
				t.Errorf("%s: %s, without %v", got.Name, filled, got.Empty)
			}

			a, err := flightplan.ParseAircraft(bytes.NewReader(data))
			if err != nil {
				t.Fatal(err)
			}

			if a.Name+" ("+a.Registration+").aircraft" != got.Name &&
				a.Name+".aircraft" != got.Name || len(a.Limits) != 0 || !a.FuelMass ||
				len(arms(a, false)) != 0 || len(arms(a, true)) != 0 ||
				climbs(&a.Flown) || descends(&a.Flown) || a.Flown.CeilingFt != 0 {
				t.Errorf("%+v", a)
			}
		})
	}
}

// Opened, a starter is an aircraft of the simulator's like any of the
// pilot's: the plan it was made of finds it, with SimBrief's fuel and
// payload in it, and flies.
func TestStarterOpened(t *testing.T) {
	t.Parallel()

	p := New("v0.9.0")
	f := openAnswer(t, p)

	started, data, err := p.starter(FileArg{f.Head.ID})
	if err != nil {
		t.Fatal(err)
	}

	c := testOpen(t, p, started.Name, data).Craft
	if !c.Head.SimulatorOnly || !c.Head.Flies {
		t.Errorf("%+v", c.Head)
	}

	picked, err := p.pickOf(p.flights[0].Head.ID, Picks{}, nil)
	if err != nil {
		t.Fatal(err)
	}

	loads := map[string]float64{}
	for _, l := range picked.Loads {
		loads[l.Name] = l.Amount
	}

	// SimBrief's 905 kg may have the pilot in them or not: as the starter's
	// are the same, its one passenger is the pilot.
	if picked.Craft != c || loads["Fuel"] != 60 || loads["Pilot"] != 80 ||
		loads["Passengers"] != 0 ||
		loads["Baggage"] != 10 {
		t.Errorf("in %+v with %v", picked.Craft, loads)
	}

	page, err := p.aircraft(&AircraftPageArg{Aircraft: c.Head.ID, File: ""})
	if err != nil {
		t.Fatal(err)
	}

	// The plan's taxi fuel is none of the aircraft's.
	for _, r := range page.Rows {
		if r.State != RowSame && r.What != WhatTaxiFuel {
			t.Errorf("differs from the plan it is of: %s", rowsText([]AircraftRow{r}))
		}
	}
}

// A starter has a seat for each of the plan's people, up to a light
// aircraft's, and one place for more: all of the payload is aboard either
// way, and only then is any without a seat.
func TestStarterSeats(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		people, payload string
		want            []route.Load
		seated          bool
	}{
		{"3", "250", []route.Load{
			{Name: "Pilot", Amount: 80},
			{Name: "Passenger 1", Amount: 80},
			{Name: "Passenger 2", Amount: 80},
			{Name: "Baggage", Amount: 10},
		}, true},
		{"0", "10", []route.Load{
			{Name: "Pilot"}, {Name: "Passengers"}, {Name: "Baggage", Amount: 10},
		}, true},
		{"12", "970", []route.Load{
			{Name: "Pilot", Amount: 80}, {Name: "Passengers", Amount: 880}, {Name: "Baggage", Amount: 10},
		}, false},
	} {
		p := New("v0.9.0")
		f := openAnswer(t, p, `"pax_count": "1"`, `"pax_count": "`+tc.people+`"`,
			`"payload": "90"`, `"payload": "`+tc.payload+`"`)

		started, data, err := p.starter(FileArg{f.Head.ID})
		if err != nil {
			t.Fatal(err)
		}

		testOpen(t, p, started.Name, data)

		picked, err := p.pickOf(p.flights[0].Head.ID, Picks{}, nil)
		if err != nil {
			t.Fatal(err)
		}

		var got []route.Load

		for _, l := range picked.Loads {
			if !l.Fuel {
				got = append(got, l)
			}
		}

		unseated := slices.ContainsFunc(picked.Route.Notes, func(n told) bool {
			return strings.Contains(n.Text, "no seat")
		})
		if !slices.Equal(got, tc.want) || unseated == tc.seated {
			t.Errorf("%s people: %+v, %+v", tc.people, got, picked.Route.Notes)
		}
	}
}

// Without its plan's own burn there is no starter, nor of another file.
func TestStarterProblems(t *testing.T) {
	t.Parallel()

	p := New("v0.9.0")
	exampleOpen(t, p, exampleDA40)

	for _, tc := range []struct {
		file string
		want ProblemCode
	}{
		{openAnswer(t, p, "fuel_flow", "other").Head.ID, ProblemNoFuelFlow},
		{openAnswer(t, p, `"120"`, "{}", "100001", "100002").Head.ID, ProblemNoFuelFlow},
		{p.files[0].Head.ID, ProblemGone},
	} {
		_, data, err := p.starter(FileArg{tc.file})
		if err == nil || problemOf(err).Code != tc.want || data != nil {
			t.Errorf("%s: %v, want %s", tc.file, err, tc.want)
		}
	}
}

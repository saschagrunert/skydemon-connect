package webplan

import (
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/distances"
)

// windPlanner has the example's flight open with a forecast of the airfields
// themselves, blowing from so many degrees true.
func windPlanner(tb testing.TB, deg, speed, gust any) (*Planner, *Air) {
	tb.Helper()

	p := openedPlanner(tb, opening{Name: exampleFile})
	air := airIn(tb, p, exampleAt(14, 0), exampleAt(10, 42), fresh)
	places := fieldPlaces(tb, exampleFieldsURL, p.forecasts[0].Asked)

	for _, one := range places {
		hourly, _ := one["hourly"].(map[string][]any)

		for name, value := range map[string]any{
			groundDirection: deg, groundSpeed: speed, groundGust: gust,
		} {
			list := hourly[name+"_dwd_icon_d2_native"]
			for i := range list {
				list[i] = value
			}
		}
	}

	_, err := p.fieldWinds(
		FieldWindsArg{Winds: air.Winds, URL: exampleFieldsURL, Status: http200},
		answerJSONOf(tb, places))
	if err != nil {
		tb.Fatal(err)
	}

	return p, &air
}

// numberText is a number that may not be known.
func numberText(n *int) string {
	if n == nil {
		return "?"
	}

	return strconv.Itoa(*n)
}

// acrossText is a field in short: the course of the runway taken, the best,
// and each runway with the wind from ahead, from the right, and that in gusts.
func acrossText(f *PlanField) string {
	out := make([]string, 0, 2+len(f.Sums.Ends))
	out = append(out, numberText(f.Course), "best "+f.Best)

	for i := range f.Sums.Ends {
		end := &f.Sums.Ends[i]

		gust := "-"
		if len(f.CrossGustKt) > 0 {
			gust = numberText(f.CrossGustKt[i])
		}

		out = append(out, strings.Join(
			[]string{end.Name, numberText(end.HeadKt), numberText(end.CrossKt), gust}, " "))
	}

	return strings.Join(out, ", ")
}

// The wind across each runway, with and without its gusts, and the best one,
// in true directions: EDKB's are 110 and 290, EDFE's 084 and 264, and of the
// grass 086 and 266.
func TestRunwayWinds(t *testing.T) {
	t.Parallel()

	for name, tc := range map[string]struct {
		deg, kt, gust any
		picks         *FieldPicks
		mine          []MyRunway
		from, to      string
	}{
		// 12 kt from 10 degrees to the left of 290: 11.8 ahead, 2.1 across,
		// 3.5 in gusts of 20.
		"gusts": {
			280, 12, 20, nil, nil,
			"290, best 29, 29 12 -2 -3, 11 -12 2 3",
			"264, best 26, 26 12 3 6, 08 -12 -3 -6, 08R -12 -3 -5, 26L 12 3 5",
		},
		// 30 degrees to the right of 290: 10.4 ahead, 6 across, 10 in gusts.
		"from the right": {
			320, 12, 20, nil, nil,
			"290, best 29, 29 10 6 10, 11 -10 -6 -10",
			"264, best 26, 26 7 10 17, 08 -7 -10 -17, 08R -7 -10 -16, 26L 7 10 16",
		},
		"over north": {
			5, 10, 15, nil, nil,
			"290, best 29, 29 3 10 14, 11 -3 -10 -14",
			"84, best 08, 08 2 -10 -15, 26 -2 10 15, 08R 2 -10 -15, 26L -2 10 15",
		},
		// The best stays so, whatever is picked.
		"picked": {
			280, 12, 20, &FieldPicks{From: &FieldPick{End: "11"}}, nil,
			"110, best 29, 11 -12 2 3, 29 12 -2 -3",
			"264, best 26, 26 12 3 6, 08 -12 -3 -6, 08R -12 -3 -5, 26L 12 3 5",
		},
		"gusts not known": {
			280, 12, nil, nil, nil,
			"290, best 29, 29 12 -2 -, 11 -12 2 -",
			"264, best 26, 26 12 3 -, 08 -12 -3 -, 08R -12 -3 -, 26L 12 3 -",
		},
		"hardly any": {
			280, 4, 4, nil, nil,
			"290, best , 29 4 -1 -1, 11 -4 1 1",
			"264, best , 26 4 1 1, 08 -4 -1 -1, 08R -4 -1 -1, 26L 4 1 1",
		},
		"calm": {
			280, 0, 9, nil, nil,
			"110, best , 11 0 0 -, 29 0 0 -",
			"264, best , 26 0 0 -, 08 0 0 -, 08R 0 0 -, 26L 0 0 -",
		},
		// The pilot's own have the course of the listed one of their number,
		// else ten times that and what the listed ones are off theirs, and none
		// without one.
		"own": {
			280, 12, 20, nil,
			[]MyRunway{
				{Code: "EDKB", Name: "", LengthM: 900, Surface: distances.Paved},
				{Code: "EDFE", Name: "26", LengthM: 1400, Surface: distances.Paved},
			},
			"?, best 29, yours ? ? ?, 11 -12 2 3, 29 12 -2 -3",
			"264, best 26, 26 12 3 6, 08 -12 -3 -6, 08R -12 -3 -5, 26L 12 3 5",
		},
		// 30 degrees to the left of the wind, where the longest of those with
		// nearly as much from ahead is the best.
		"own of another number": {
			280, 12, 20, nil,
			[]MyRunway{{Code: "EDKB", Name: "25", LengthM: 900, Surface: distances.Paved}},
			"250, best 25, 25 10 6 10, 07 -10 -6 -10, 11 -12 2 3, 29 12 -2 -3",
			"264, best 26, 26 12 3 6, 08 -12 -3 -6, 08R -12 -3 -5, 26L 12 3 5",
		},
		// As far off its number as the listed ones there, 4 degrees.
		"own of another number, off it": {
			280, 12, 20, nil,
			[]MyRunway{{Code: "EDFE", Name: "25", LengthM: 1400, Surface: distances.Paved}},
			"290, best 29, 29 12 -2 -3, 11 -12 2 3",
			"254, best 25, 25 11 5 9, 07 -11 -5 -9, 08 -12 -3 -6, 26 12 3 6, 08R -12 -3 -5, 26L 12 3 5",
		},
		// Too short a runway isn't the best.
		"own too short": {
			280, 12, 20, nil,
			[]MyRunway{{Code: "EDKB", Name: "29", LengthM: 200, Surface: distances.Paved}},
			"290, best , 29 12 -2 -3, 11 -12 2 3",
			"264, best 26, 26 12 3 6, 08 -12 -3 -6, 08R -12 -3 -5, 26L 12 3 5",
		},
		// Nor is one without a figure.
		"own of snow": {
			280, 12, 20, nil,
			[]MyRunway{{Code: "EDKB", Name: "29", LengthM: 900, Surface: distances.Snow}},
			"290, best , 29 12 -2 -3, 11 -12 2 3",
			"264, best 26, 26 12 3 6, 08 -12 -3 -6, 08R -12 -3 -5, 26L 12 3 5",
		},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			p, air := windPlanner(t, tc.deg, tc.kt, tc.gust)
			p.mine.Runways = tc.mine

			got, err := p.plan(FlightArg{Flight: p.flights[0].Head.ID, Air: air, Fields: tc.picks})
			if err != nil {
				t.Fatal(err)
			}

			if s := acrossText(&got.Fields[0]); s != tc.from {
				t.Errorf("from %s, want %s", s, tc.from)
			}

			if s := acrossText(&got.Fields[1]); s != tc.to {
				t.Errorf("to %s, want %s", s, tc.to)
			}
		})
	}
}

// Without a forecast nothing of the wind is told, and without a runway only
// the wind itself.
func TestRunwayWindsWithout(t *testing.T) {
	t.Parallel()

	p, air := windPlanner(t, 280, 12, 20)
	arg := FlightArg{Flight: p.flights[0].Head.ID}

	got, err := p.plan(arg)
	if err != nil {
		t.Fatal(err)
	}

	if one := &got.Fields[0]; one.Air != nil ||
		acrossText(one) != "110, best , 11 ? ? -, 29 ? ? -" {
		t.Errorf("in still air %s", acrossText(one))
	}

	if ground := got.Flown.Ground; ground[0] != nil || ground[1] != nil ||
		got.Flown.Points[1].Wind != nil || *got.Flown.Points[1].Track != got.Points[1].Leg.Track {
		t.Errorf("in still air %v, %+v", ground, got.Flown.Points[1])
	}

	arg.Air = air
	p.flights[0].Head.From.Runways = ""

	got, err = p.plan(arg)
	if err != nil {
		t.Fatal(err)
	}

	if one := &got.Fields[0]; one.Air == nil || acrossText(one) != "?, best " {
		t.Errorf("without a runway %s", acrossText(one))
	}
}

// The drawing has the wind at both airfields as the runways have it, and on
// each leg as the table has it: at the leg's own altitude, wherever its steps
// are moved to.
func TestWindOfRows(t *testing.T) {
	t.Parallel()

	p := openedPlanner(t, opening{Name: exampleNorth})
	flight := p.flights[0].Head.ID
	// At the ground 11 kt at EDKB, next to 51° N, and 10 kt at EDFE.
	rising := func(lat, _, ft float64, _ time.Time) (float64, float64) {
		return 310, min(max(ft/100, lat-40), 90)
	}
	air := airIn(t, p, exampleAt(14, 0), exampleAt(10, 42), rising)

	all, err := p.choices(ChoicesArg{Flight: flight, Question: QuestionAltitude, Air: &air})
	if err != nil {
		t.Fatal(err)
	}

	moved := 0

	for i := range all.Choices {
		row := &all.Choices[i]

		plan, err := p.plan(FlightArg{Flight: flight, Air: &air, Picks: Picks{Altitude: row.ID}})
		if err != nil {
			t.Fatal(err)
		}

		if len(row.Points) != len(plan.Points) {
			t.Fatalf("%s: %d points, not %d", row.Name, len(row.Points), len(plan.Points))
		}

		if first := row.Points[0]; first.Track != nil || first.Wind != nil {
			t.Errorf("%s: %+v", row.Name, first)
		}

		for j, one := range row.Points[1:] {
			leg := plan.Points[j+1].Leg
			if *one.Track != leg.Track || *one.Wind != *leg.Wind || one.Wind.From != 310 {
				t.Errorf("%s, leg %d: %+v, want %+v", row.Name, j+1, one.Wind, leg.Wind)
			}
		}

		for j, field := range plan.Fields[:2] {
			if *row.Ground[j] != field.Air.Wind || row.Ground[j].Kt != 11-j {
				t.Errorf("%s: %+v, want %+v", row.Name, row.Ground[j], field.Air.Wind)
			}
		}

		// A leg in level flight all along, of a flight with steps.
		if !even(row.Levels) && whole(float64(row.Levels[2])/100) == row.Points[3].Wind.Kt {
			moved++
		}
	}

	if moved < 3 {
		t.Errorf("%d flights with steps", moved)
	}
}

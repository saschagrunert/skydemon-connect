package webplan

import (
	"bytes"
	"fmt"
	"os"
	"regexp"
	"strconv"
	"strings"
	"testing"

	"github.com/saschagrunert/skydemon-connect/internal/flightplan"
)

// routeLevels are the altitude of a route's file and those of its legs.
var routeLevels = regexp.MustCompile(`(StartType="Aerodrome"|ToType="\w+") Level="\w+"`)

// steppedFile is the example's EDKB-EDFE, whose fields want 1,384 ft at least,
// with its route and its four legs at the levels, as SkyDemon writes them, and
// each old text of with replaced by its new one.
func steppedFile(t *testing.T, levels string, with ...string) []byte {
	t.Helper()

	data, err := os.ReadFile(exampleDir + exampleFile)
	if err != nil {
		t.Fatal(err)
	}

	all := strings.Split(levels, "/")
	text := routeLevels.ReplaceAllStringFunc(string(data), func(tag string) string {
		level := all[0]
		all = all[1:]

		kind, _, _ := strings.Cut(tag, " ")

		return kind + ` Level="` + level + `"`
	})

	if len(all) > 0 {
		t.Fatalf("%v left of %s", all, levels)
	}

	return []byte(strings.NewReplacer(with...).Replace(text))
}

// steppedPlanner has steppedFile open.
func steppedPlanner(t *testing.T, levels string, with ...string) *Planner {
	t.Helper()

	p := openedPlanner(t)
	testOpen(t, p, exampleFile, steppedFile(t, levels, with...))

	return p
}

// levelsOf are the altitudes of a choice's legs as shown.
func levelsOf(c *Choice) string {
	out := make([]string, len(c.Levels))
	for i, ft := range c.Levels {
		out[i] = levelText(ft, c.LevelUnits[i])
	}

	return strings.Join(out, " / ")
}

// savedAs is p's first flight with want picked as its file for SkyDemon has
// it, opened by itself.
func savedAs(t *testing.T, p *Planner, want Picks) (*Planner, *flightplan.Route) {
	t.Helper()

	_, data, err := p.skydemon(FlightArg{Flight: p.flights[0].Head.ID, Picks: want, Now: testNow})
	if err != nil {
		t.Fatalf("%+v: %v", want, err)
	}

	routes, _, err := flightplan.ParseRoutes(bytes.NewReader(data), nil)
	if err != nil || len(routes) != 1 {
		t.Fatalf("%+v: %d routes, %v", want, len(routes), err)
	}

	again := openedPlanner(t)
	testOpen(t, again, exampleFile, data)

	return again, &routes[0]
}

// The altitudes of a route in steps are moved together, by 1,000 ft or, for a
// flight planned at a flight level, by 2,000 ft: none above the ceiling, nor
// moved down below what is compared. Each stays in its unit, but where no
// flight level is so low.
func TestShifts(t *testing.T) {
	t.Parallel()

	const all = "−2,000 ft, −1,000 ft, Steps*, +1,000 ft, +2,000 ft, +3,000 ft"

	ceiling := func(ft string) []string {
		return []string{`ServiceCeiling="16400"`, `ServiceCeiling="` + ft + `"`}
	}

	for name, tc := range map[string]struct {
		levels string
		with   []string
		names  string
		// moved is the one picked, sub its second line and flown its legs.
		moved, sub, flown string
	}{
		"six choices": {
			"5500/3500/4500/MSL/MSL", nil, all,
			"+1,000 ft", "4,500–6,500 ft, 4,500–6,500", "4,500 ft / 5,500 ft / 6,500 ft / 6,500 ft",
		},
		"too low to go down": {
			"3500/1200/2500/MSL/MSL", nil, "Steps*, +1,000 ft, +2,000 ft, +3,000 ft",
			"+1,000 ft", "2,200–4,500 ft, 2,200–4,500", "2,200 ft / 3,500 ft / 4,500 ft / 4,500 ft",
		},
		"too low also as moved up": {
			"3500/300/2500/MSL/MSL", nil, "Steps*, +1,000 ft, +2,000 ft, +3,000 ft",
			"+1,000 ft", "1,300–4,500 ft, 1,300–4,500", "1,300 ft / 3,500 ft / 4,500 ft / 4,500 ft",
		},
		"a leg without an altitude": {
			"MSL/3500/MSL/4500/MSL", nil, all,
			"−2,000 ft", "1,500–2,500 ft, 1,500–2,500", "1,500 ft / 1,500 ft / 2,500 ft / 2,500 ft",
		},
		"feet and a flight level by 1,000": {
			"4500/4500/FL75/FL75/4500", nil, all,
			"+1,000 ft", "5,500 ft–FL85, 5,500–FL85", "5,500 ft / FL85 / FL85 / 5,500 ft",
		},
		"feet and a flight level by 2,000": {
			"FL75/4500/FL75/FL75/4500", nil,
			"−2,000 ft, Steps*, +2,000 ft, +4,000 ft, +6,000 ft",
			"+2,000 ft", "6,500 ft–FL95, 6,500–FL95", "6,500 ft / FL95 / FL95 / 6,500 ft",
		},
		"feet and a flight level below the first": {
			"4500/4500/FL55/FL55/4500", nil, all,
			"−1,000 ft", "3,500–4,500 ft, 3,500–4,500", "3,500 ft / 4,500 ft / 4,500 ft / 3,500 ft",
		},
		"flight levels across the first": {
			"FL60/FL60/FL70/FL80/FL80", nil,
			"−4,000 ft, −2,000 ft, Steps*, +2,000 ft, +4,000 ft, +6,000 ft",
			"−2,000 ft", "4,000 ft–FL60, 4,000–FL60", "4,000 ft / FL50 / FL60 / FL60",
		},
		"flight levels": {
			"FL60/FL60/FL70/FL80/FL80", nil,
			"−4,000 ft, −2,000 ft, Steps*, +2,000 ft, +4,000 ft, +6,000 ft",
			"+2,000 ft", "FL80–FL100, FL80–100", "FL80 / FL90 / FL100 / FL100",
		},
		"a ceiling": {
			"5500/3500/4500/MSL/MSL", ceiling("7000"), "−2,000 ft, −1,000 ft, Steps*, +1,000 ft",
			"−1,000 ft", "2,500–4,500 ft, 2,500–4,500", "2,500 ft / 3,500 ft / 4,500 ft / 4,500 ft",
		},
		"planned above the ceiling": {
			"5500/3500/4500/MSL/MSL", ceiling("5000"), "−2,000 ft, −1,000 ft, Steps*",
			"Steps", "3,500–5,500 ft, 3,500–5,500", "3,500 ft / 4,500 ft / 5,500 ft / 5,500 ft",
		},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			p := steppedPlanner(t, tc.levels, tc.with...)
			rows := rowsFor(t, p, 0, QuestionAltitude, Picks{})
			checkRows(t, rows)

			if got := namesOf(rows); got != tc.names {
				t.Errorf("%s, want %s", got, tc.names)
			}

			row := rowOf(t, rows, tc.moved)
			if got := strings.Join(row.Sub, ", "); got != tc.sub || levelsOf(row) != tc.flown {
				t.Errorf("%s of %s, want %s of %s", got, levelsOf(row), tc.sub, tc.flown)
			}

			testShiftsSaved(t, p, rows)
		})
	}
}

// testShiftsSaved picks each of rows, p's altitudes: the plan, the file for
// SkyDemon and the altitude for SimBrief are the row's, and the file opened
// again is as planned, also with the same pick.
func testShiftsSaved(t *testing.T, p *Planner, rows []Choice) {
	t.Helper()

	for i := range rows {
		row, picks := &rows[i], Picks{Altitude: rows[i].ID}

		got := planOf(t, p, 0, picks)
		if levelsOf(&got.Flown) != levelsOf(row) || got.Flown.Name != row.Name ||
			*got.Flown.Trip != *row.Trip || *got.Flown.Minutes != *row.Minutes {
			t.Errorf("%s: the plan is %+v", row.Name, got.Flown)
		}

		again, saved := savedAs(t, p, picks)
		for _, altitude := range []string{AltitudePlanned, row.ID} {
			one := planOf(t, again, 0, Picks{Altitude: altitude})
			if levelsOf(&one.Flown) != levelsOf(row) || len(one.Changed) > 0 ||
				one.Flown.Name != "Steps" || *one.Flown.Trip != *row.Trip {
				t.Errorf("%s, opened again with %q: %+v", row.Name, altitude, one.Flown)
			}
		}

		link, err := p.simbriefLink(SimBriefLinkArg{
			Flight: p.flights[0].Head.ID, Picks: picks, Now: exampleNow().UnixMilli(),
		})
		if err != nil {
			t.Fatal(err)
		}

		ft, isFL := saved.PlannedLevel()
		if level := levelText(ft, levelUnit(isFL)); link.Level != level ||
			!strings.Contains(link.URL, "&fl="+strconv.Itoa(ft)+"&") {
			t.Errorf("%s: SimBrief gets %s, SkyDemon %s", row.Name, link.Level, level)
		}
	}
}

// A pick means the same with each route of a flight: one of a single altitude
// is flown at it, one of several is moved as much as the first is.
func TestShiftsOfRoutes(t *testing.T) {
	t.Parallel()

	const flat, stepped = "4500/MSL/MSL/MSL/MSL", "5500/3500/4500/MSL/MSL"

	for _, tc := range []struct{ first, second, pick, one, other string }{
		{flat, stepped, "5500", "5,500 ft", "+1,000 ft"},
		{flat, stepped, "2500", "2,500 ft", "−2,000 ft"},
		{stepped, flat, "6500", "+1,000 ft", "6,500 ft"},
		{stepped, flat, "4500", "−1,000 ft", "4,500 ft"},
		{stepped, "FL65/FL45/MSL/MSL/MSL", "6500", "+1,000 ft", "+1,000 ft"},
	} {
		p := steppedPlanner(t, tc.first)
		testOpen(t, p, "other.flightplan", steppedFile(t, tc.second))

		if len(p.flights) != 1 || len(p.flights[0].Routes) != 2 {
			t.Fatalf("%d flights", len(p.flights))
		}

		for i, want := range []string{tc.one, tc.other} {
			picks := Picks{Altitude: tc.pick, Route: p.flights[0].Routes[i].Head.ID}
			if got := planOf(t, p, 0, picks).Flown.Name; got != want {
				t.Errorf("%s, then %s, at %s: route %d %s, want %s", tc.first, tc.second, tc.pick,
					i+1, got, want)
			}

			// Beside a route in steps one of a single altitude has the altitudes
			// around the first one's.
			checkRows(t, rowsFor(t, p, 0, QuestionAltitude, picks))
		}
	}
}

// The way to the alternate is at its own altitude, or at the route's as it is
// in the file saved, also where no leg is at that and it can't go as low: it is
// the highest of the legs then.
func TestShiftsOnward(t *testing.T) {
	t.Parallel()

	const own = `ToType="Aerodrome" Level="MSL" `

	for _, tc := range []struct {
		levels, alternate, pick string
		// own is the route's altitude in the file, 0 for the one before, and
		// want the alternate's, both with the pick.
		own, want string
	}{
		{"5500/3500/4500/MSL/MSL", "MSL", "6500", "6,500 ft", "6,500 ft"},
		{"5500/3500/4500/MSL/MSL", "2000", "6500", "6,500 ft", "2,000 ft"},
		{"5500/3500/4500/MSL/MSL", "5500", "6500", "6,500 ft", "5,500 ft"},
		{"FL60/FL60/FL70/FL80/FL80", "MSL", "8000", "FL80", "FL80"},
		{"FL60/FL60/FL70/FL80/FL80", "MSL", "4000", "4,000 ft", "4,000 ft"},
		{"9500/2500/3500/3500/3500", "MSL", "6500", "12,500 ft", "12,500 ft"},
		// 1,000 ft lower these would be at 0 or below.
		{"500/2500/3500/3500/3500", "MSL", "2500", "2,500 ft", "2,500 ft"},
		{"1000/2500/3500/3500/3500", "MSL", "2500", "2,500 ft", "2,500 ft"},
		{"500/2500/3500/3500/3500", "MSL", "4500", "1,500 ft", "1,500 ft"},
	} {
		p := steppedPlanner(t, tc.levels,
			`</PrimaryRoute>`, strings.Replace(eastAlternate, own, `ToType="Aerodrome" Level="`+
				tc.alternate+`" `, 1)+`</PrimaryRoute>`)
		picks := Picks{Altitude: tc.pick}

		onward := func(p *Planner, picks Picks) string {
			way := planOf(t, p, 0, picks).Flown.Needed.Alternate

			return levelText(way.LevelFt, levelUnit(way.FlightLevel))
		}

		again, saved := savedAs(t, p, picks)
		inFile := levelText(saved.LevelFt, levelUnit(saved.FlightLevel))

		if got := onward(p, picks); got != tc.want || inFile != tc.own ||
			onward(again, Picks{}) != tc.want {
			t.Errorf("%s at %s: onward at %s, the route at %s, then onward at %s", tc.levels,
				tc.pick, got, inFile, onward(again, Picks{}))
		}

		// The forecast reaches it.
		f := p.flights[0]
		for _, row := range rowsFor(t, p, 0, QuestionAltitude, Picks{}) {
			way := planOf(t, p, 0, Picks{Altitude: row.ID}).Flown.Needed.Alternate
			if highest := f.asks(alsoOnward).HighestFt; way.LevelFt > highest {
				t.Errorf("%s, %s: asked for up to %d ft, not %d", tc.levels, row.Name, highest,
					way.LevelFt)
			}
		}
	}
}

// The page Aircraft starts at the altitude of the flight that is moved.
func TestShiftsOnAircraft(t *testing.T) {
	t.Parallel()

	p := steppedPlanner(t, "4500/3500/MSL/6500/MSL")
	arg := AircraftPageArg{
		Aircraft: craftNamed(t, p, "D-EXXX").Head.ID, Flight: p.flights[0].Head.ID,
	}

	for altitude, want := range map[string]string{
		AltitudePlanned: "4500 flight", "6500": "6500 pick", "3500": "3500 pick",
	} {
		arg.Picks = Picks{Altitude: altitude}

		got, err := p.aircraft(&arg)
		if err != nil {
			t.Fatal(err)
		}

		if text := fmt.Sprint(got.Performance.LevelFt, " ", got.Performance.LevelOf); text != want {
			t.Errorf("%s: %s, want %s", altitude, text, want)
		}
	}
}

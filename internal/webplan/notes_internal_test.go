package webplan

import (
	"slices"
	"strings"
	"testing"
)

// textOf is the text of the first of notes that has the words, "" without.
func textOf(notes []Note, words string) string {
	for _, n := range notes {
		if strings.Contains(n.Text, words) {
			return n.Text
		}
	}

	return ""
}

// What a SimBrief plan's route says of its aircraft, its power and its fuel
// is told only as long as they are picked: another aircraft has its own.
func TestNotesAsPicked(t *testing.T) {
	t.Parallel()

	p := New("test")
	exampleOpen(t, p, exampleDA40, exampleC172)
	openAnswer(t, p, `"max_tow_struct": "1200"`, `"max_tow_struct": "1400"`)

	c172 := craftNamed(t, p, "D-EYYY").Head.ID

	const (
		mass = "SimBrief plans with 1,400 kg maximum takeoff weight"
		// matched, profile and loads are of the aircraft, the power and the fuel.
		matched, profile, loads = "by SimBrief's registration", "Cruise profile: 75 %",
			"Fuel and payload from SimBrief"
		alternate = "SimBrief's alternate EDFM"
	)

	for _, tc := range []struct {
		name  string
		picks Picks
		want  []string
		max   *int
	}{
		{
			"as planned", Picks{}, []string{mass, matched, profile, loads, alternate}, new(1400),
		},
		{
			"another altitude",
			Picks{Altitude: "6500"},
			[]string{mass, matched, profile, loads, alternate},
			new(1400),
		},
		{
			"another power",
			Picks{Power: "55 %"},
			[]string{mass, matched, loads, alternate},
			new(1400),
		},
		{"another aircraft", Picks{Aircraft: c172}, []string{alternate}, nil},
	} {
		got := planOf(t, p, 0, tc.picks)

		var had []string

		for _, words := range []string{mass, matched, profile, loads, alternate} {
			if textOf(got.Notes, words) != "" {
				had = append(had, words)
			}
		}

		if !slices.Equal(had, tc.want) || (got.Weight.SimBriefMaxKg == nil) != (tc.max == nil) ||
			tc.max != nil && *got.Weight.SimBriefMaxKg != *tc.max {
			t.Errorf("%s: %+v, %+v", tc.name, got.Notes, got.Weight)
		}
	}
}

// A route's power that its aircraft doesn't have is told with the one taken
// for it, and not with another one: nor with an aircraft that has it, which
// is then flown with it.
func TestNoteOfPower(t *testing.T) {
	t.Parallel()

	p := openedPlanner(t,
		opening{Name: exampleFile, With: []string{
			`CruiseProfile="65 %"`, `CruiseProfile="Normal"`,
		}},
		opening{Name: exampleC172, With: []string{
			`Name="55 %"`, `Name="Long range"`, `Name="75 %"`, `Name="Normal"`,
		}},
		opening{Name: exampleC172, With: []string{"D-EYYY", "D-EZZZ"}})
	c172, other := craftNamed(t, p, "D-EYYY").Head.ID, craftNamed(t, p, "D-EZZZ").Head.ID

	const want = "The route is planned with the power “Normal”, which the aircraft doesn't have: " +
		"“55 %” is taken instead."

	for _, tc := range []struct {
		picks Picks
		power string
		told  bool
	}{
		{Picks{}, "55 %", true},
		{Picks{Altitude: "6500"}, "55 %", true},
		{Picks{Power: "55 %"}, "55 %", true},
		{Picks{Power: "75 %"}, "75 %", false},
		{Picks{Aircraft: c172}, "Normal", false},
		{Picks{Aircraft: c172, Power: "Long range"}, "Long range", false},
		{Picks{Aircraft: other}, "55 %", false},
	} {
		got := planOf(t, p, 0, tc.picks)
		if text := textOf(got.Notes, "“"); got.Picks.Power != tc.power ||
			tc.told && text != want || !tc.told && text != "" {
			t.Errorf("%+v: %s, %q", tc.picks, got.Picks.Power, text)
		}
	}

	rows := rowsFor(t, p, 0, QuestionPower, Picks{Aircraft: c172})
	if row := rowOf(t, rows, "Normal"); !row.Planned {
		t.Error("the route's own power isn't the planned one")
	}

	// Nobody planned the one that is taken.
	if rows = rowsFor(t, p, 0, QuestionPower, Picks{}); !p.flights[0].Head.OtherPower ||
		slices.ContainsFunc(rows, func(c Choice) bool { return c.Plan }) {
		t.Errorf("%s is the plan", namesOf(rows))
	}
}

// A power written otherwise is the one of the same percentage, and as
// planned.
func TestPowerByPercentage(t *testing.T) {
	t.Parallel()

	p := openedPlanner(t, opening{Name: exampleFile, With: []string{
		`CruiseProfile="65 %"`, `CruiseProfile="65% power"`,
	}})

	got := planOf(t, p, 0, Picks{})
	if text := textOf(got.Notes, "“"); got.Picks.Power != "65 %" || text != "" ||
		!got.Flown.Plan || p.flights[0].Head.OtherPower {
		t.Errorf("%s, %q, %t", got.Picks.Power, text, got.Flown.Plan)
	}

	for name, want := range map[string]string{
		"75%": "75", "65 % power": "65", "Eco 62.5 %": "62.5", "57,5%": "57,5", "Normal": "",
	} {
		if got := percentOf(name); got != want {
			t.Errorf("%s: %q, want %q", name, got, want)
		}
	}
}

// Another aircraft than a SimBrief plan's has the payload of the plan, as
// that was put into the plan's own. Where that isn't here it has its own
// usual loads, which is told.
func TestNoteOfUsualLoads(t *testing.T) {
	t.Parallel()

	const words = "SkyDemon's usual loads for this aircraft, not with SimBrief's."

	for name, tc := range map[string]struct {
		here  []string
		told  bool
		loads []Load
	}{
		"its own here": {
			[]string{exampleDA40, exampleC172},
			false,
			[]Load{{"Pilot", 80}, {"Front Passenger", 80}, {"Baggage", 10}},
		},
		"its own not here": {
			[]string{exampleC172}, true, []Load{{"Pilot", 80}, {"Baggage", 5}},
		},
	} {
		p := New("test")
		exampleOpen(t, p, tc.here...)
		openAnswer(t, p)

		if got := planOf(t, p, 0, Picks{}); textOf(got.Notes, words) != "" {
			t.Errorf("%s, as planned: %+v", name, got.Notes)
		}

		got := planOf(t, p, 0, Picks{Aircraft: craftNamed(t, p, "D-EYYY").Head.ID})
		if text := textOf(got.Notes, words); (text != "") != tc.told ||
			!slices.Equal(got.Weight.Loads, tc.loads) {
			t.Errorf("%s: %+v, %+v", name, got.Notes, got.Weight)
		}
	}
}

// Without the way to get down from a high field, the flight ends above the
// circuit, which is told.
func TestNoteOfShortWay(t *testing.T) {
	t.Parallel()

	const words = "The way is too short to get down to 1,000 ft above the destination."

	for name, tc := range map[string]struct {
		descent string
		told    bool
	}{
		"as it is":           {"-700.000000", false},
		"hardly any descent": {"-20.000000", true},
	} {
		p := openedPlanner(t, opening{Name: exampleFile, With: []string{
			`Fpm="-700.000000"`, `Fpm="` + tc.descent + `"`, `Level="4500"`, `Level="3000"`,
		}})

		for _, f := range p.flights {
			f.Head.From.ElevationFt = new(3000)
		}

		got := planOf(t, p, 0, Picks{})
		if text := textOf(got.Notes, words); (text != "") != tc.told {
			t.Errorf("%s: %+v, ends at %v", name, got.Notes, got.Points[len(got.Points)-1].Ft)
		}
	}
}

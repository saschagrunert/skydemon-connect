package webplan

import (
	"slices"
	"strings"
	"testing"

	"github.com/saschagrunert/skydemon-connect/internal/route"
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

// The way to the alternate tells of altitudes too near to a field, too high
// for the aircraft or never reached, as the flight's does: the fuel for the
// rest of a climb or a descent isn't counted.
func TestNotesOfAlternate(t *testing.T) {
	t.Parallel()

	const (
		// lowThere and lowHere are of the alternate and of the destination.
		lowThere = " on the way to the alternate is less than 1,000 ft above it."
		lowHere  = " on the way to the alternate is less than 1,000 ft above the destination."
		noUp     = "The flight to the alternate doesn't get up to 1,000 ft above it."
		noDown   = "The way to the alternate is too short to get down to 1,000 ft above it."
	)

	perf := &route.Performance{
		ClimbFpm: 500, ClimbFpmCeiling: 500, ClimbKIAS: 100, ClimbBurn: 30, ClimbBurnCeiling: 30,
		DescentFpm: 500, DescentKIAS: 100, DescentBurn: 12, CeilingFt: 9000,
	}

	for _, tc := range []struct {
		name       string
		nm         float64
		levelFt    int
		elevations [2]int
		picks      Picks
		want       []string
	}{
		{"as it is", 30, 5000, [2]int{2000, 2000}, Picks{}, nil},
		{"just high enough", 30, 3000, [2]int{2000, 2000}, Picks{}, nil},
		{
			"below both fields", 30, 500,
			[2]int{2000, 2000},
			Picks{},
			[]string{"500 ft" + lowHere, "500 ft" + lowThere},
		},
		{"below the alternate", 30, 2500, [2]int{0, 3000}, Picks{}, []string{"2,500 ft" + lowThere}},
		// The one that is picked is high enough for the flight's own fields.
		{"picked for the route", 30, 0, [2]int{0, 3000}, Picks{Altitude: "3000"}, []string{
			"3,000 ft" + lowThere,
		}},
		{"high and near", 4, 5000, [2]int{0, 3000}, Picks{}, []string{noUp}},
		{"low and near", 4, 6000, [2]int{4000, 0}, Picks{}, []string{noDown}},
		{"low, at a low altitude, and near", 4, 500, [2]int{4000, 0}, Picks{}, []string{
			"500 ft" + lowHere, noDown,
		}},
		{"above the ceiling", 100, 12000, [2]int{}, Picks{}, []string{
			"12,000 ft on the way to the alternate is above this aircraft's ceiling of 9,000 ft in" +
				" SkyDemon.",
		}},
		{"the destination itself", 1, 500, [2]int{2000, 2000}, Picks{}, []string{
			"The alternate is the destination itself, so no fuel is counted to fly to another" +
				" airfield.",
		}},
	} {
		f := northFlight(t, 5000, perf)
		f.Head.To.ElevationFt = &tc.elevations[0]
		diverting(f.Routes[0], tc.nm, tc.levelFt, tc.elevations[1])

		s, err := sumsOf(f.pick(tc.picks))
		if err != nil {
			t.Fatal(err)
		}

		var got []string

		for _, n := range notesOf(s, exampleNow()) {
			got = append(got, n.Text)
			if !n.Check || n.Code != NoteLevel && n.Code != NoteAlternate {
				t.Errorf("%s: %+v", tc.name, n)
			}
		}

		if !slices.Equal(got, tc.want) {
			t.Errorf("%s: %q, ends at %v ft", tc.name, got, s.Onward.Flown.end().Ft)
		}
	}

	// One above the ceiling for the flight as well is told once.
	f := northFlight(t, 12000, perf)
	diverting(f.Routes[0], 100, 12000, 0)

	s, err := sumsOf(f.pick(Picks{}))
	if err != nil {
		t.Fatal(err)
	}

	if got := codes(notesOf(s, exampleNow())); got != "level!" {
		t.Errorf("above the ceiling all the way: %s", got)
	}
}

// Only the first alternate that can be read is counted, which is told where
// the route has others, and only where fuel is counted.
func TestNotesOfAlternates(t *testing.T) {
	t.Parallel()

	const (
		last = `ToType="Aerodrome" Level="MSL" LevelChange="B" />`
		near = `<Alternate To="N500000.00 E0083000.00" />`
		lost = `<Alternate To="somewhere" />`
	)

	for name, tc := range map[string]struct {
		alternates string
		want       []string
		nm         float64
	}{
		"none":         {"", nil, 0},
		"to nowhere":   {`<Alternate />`, nil, 0},
		"one":          {eastAlternate, nil, 27.1},
		"a near first": {near + eastAlternate, []string{"has 2 alternates, but only the way to N500000.00"}, 5.3},
		"a far first":  {eastAlternate + near, []string{"has 2 alternates, but only the way to N495800.00"}, 27.1},
		"one that can't be read": {
			lost, []string{"The alternate of the route can't be read"}, 0,
		},
		"another that can't be read": {
			lost + eastAlternate, []string{"Another alternate of the route can't be read"}, 27.1,
		},
	} {
		p := openedPlanner(
			t,
			opening{Name: exampleFile, With: []string{last, last + tc.alternates}},
		)
		got := planOf(t, p, 0, Picks{})

		var texts []string

		for _, n := range got.Notes {
			if n.Code == NoteAlternate {
				texts = append(texts, n.Text)
			}
		}

		one := got.Flown.Needed.Alternate
		if len(texts) != len(tc.want) || (one != nil) != (tc.nm > 0) ||
			one != nil && one.NM != tc.nm {
			t.Errorf("%s: %q, %+v", name, texts, one)

			continue
		}

		for i, text := range texts {
			if !strings.Contains(text, tc.want[i]) {
				t.Errorf("%s: %q", name, text)
			}
		}
	}

	// Nothing is counted without an aircraft that flies, but its runways are.
	p := openedPlanner(t, opening{Name: exampleFile, With: []string{
		last, last + near + eastAlternate, `FuelBurn="`, `NoBurn="`,
	}})
	if got := planOf(t, p, 0, Picks{}); got.Flown.Needed != nil || codes(got.Notes) != "runway!" {
		t.Errorf("nothing counted: %+v", got.Notes)
	}
}

// Every row says what of its flight isn't counted: a climb only where there
// is none, not where the way down or the ceiling is missing, which the same
// note tells of, and an alternate only where none can be read.
func TestUncounted(t *testing.T) {
	t.Parallel()

	const (
		last = `ToType="Aerodrome" Level="MSL" LevelChange="B" />`
		lost = `<Alternate To="somewhere" />`
	)

	for name, tc := range map[string]struct {
		with []string
		note string
		want []Uncounted
	}{
		"nothing": {nil, "", nil},
		"the climb": {
			[]string{`FpmSL="560.000000" FpmSC="109.000000"`, `FpmSL="0" FpmSC="0"`},
			"climb!",
			[]Uncounted{UncountedClimb},
		},
		"not the descent": {
			[]string{`<DescentProfile Fpm="-700.000000"`, `<DescentProfile Fpm="0"`},
			"climb",
			nil,
		},
		"not the ceiling": {
			[]string{`ServiceCeiling="16400"`, `ServiceCeiling="0"`},
			"climb!",
			nil,
		},
		"the alternate": {
			[]string{last, last + lost},
			"alternate!",
			[]Uncounted{UncountedAlternate},
		},
		"another than the first": {
			[]string{last, last + eastAlternate + lost},
			"alternate! elevation!",
			nil,
		},
	} {
		p := openedPlanner(t, opening{Name: exampleFile, With: tc.with})

		all, err := p.choices(ChoicesArg{
			Flight: p.flights[0].Head.ID, Question: QuestionAltitude,
		})
		if err != nil {
			t.Fatal(err)
		}

		got := planOf(t, p, 0, Picks{})
		if codes(got.Notes) != tc.note {
			t.Errorf("%s: %+v", name, got.Notes)
		}

		for _, row := range append(all.Choices, got.Flown) {
			if !slices.Equal(row.Uncounted, tc.want) {
				t.Errorf("%s: %s lacks %v", name, row.Name, row.Uncounted)
			}
		}
	}

	// SimBrief's plan has a SID and an alternate only in its notes.
	p := New("test")
	exampleOpen(t, p, exampleDA40)
	openAnswer(t, p)

	r := p.flights[0].Routes[0]
	r.Route.Alternates = nil
	r.Notes = append(r.Notes, noted("", NoteProcedures, "a SID", false)...)
	r.Notes = append(r.Notes, noted("", NoteAlternate, "an alternate", true)...)

	want := []Uncounted{UncountedProcedures, UncountedAlternate}
	if got := planOf(t, p, 0, Picks{}).Flown.Uncounted; !slices.Equal(got, want) {
		t.Errorf("SimBrief's plan lacks %v", got)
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

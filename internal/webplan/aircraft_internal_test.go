package webplan

import (
	"fmt"
	"os"
	"reflect"
	"strconv"
	"strings"
	"testing"

	"github.com/saschagrunert/skydemon-connect/internal/distances"
)

// exampleOpen opens the example's files of the names in p.
func exampleOpen(t *testing.T, p *Planner, names ...string) {
	t.Helper()

	for _, name := range names {
		b, err := os.ReadFile(exampleDir + name)
		if err != nil {
			t.Fatal(err)
		}

		testOpen(t, p, name, b)
	}
}

// answerWith is exampleAnswer with each old text of with replaced by its
// new one, all of which it has to have.
func answerWith(t *testing.T, with ...string) []byte {
	t.Helper()

	text := string(exampleAnswer(t))

	for i := 0; i < len(with); i += 2 {
		if !strings.Contains(text, with[i]) {
			t.Fatalf("the answer has no %s", with[i])
		}

		text = strings.ReplaceAll(text, with[i], with[i+1])
	}

	return []byte(text)
}

// openAnswer opens an answer of SimBrief's in p, as exampleAnswer, changed
// by with.
func openAnswer(t *testing.T, p *Planner, with ...string) *opened {
	t.Helper()

	got, err := p.simbriefAnswer(
		SimBriefAnswerArg{Status: http200}, answerWith(t, with...))
	if err != nil {
		t.Fatal(err)
	}

	f, err := p.fileOf(got.File.ID)
	if err != nil {
		t.Fatal(err)
	}

	return f
}

// craftNamed is the aircraft of the registration in p.
func craftNamed(t *testing.T, p *Planner, registration string) *craft {
	t.Helper()

	for _, c := range p.crafts() {
		if c.Head.Registration == registration {
			return c
		}
	}

	t.Fatalf("no %s", registration)

	return nil
}

// valueText is a value as a test shows it, e.g. "18 L/h".
func valueText(v Value) string {
	if v.Number == nil {
		return v.Text
	}

	return strconv.FormatFloat(*v.Number, 'f', -1, 64) + " " + v.Unit
}

func valuesText(values []Value) string {
	out := make([]string, 0, len(values))
	for _, v := range values {
		out = append(out, valueText(v))
	}

	return strings.Join(out, ", ")
}

// rowsText is a line a row: its state, what it is of, both columns, the
// difference and the note.
func rowsText(rows []AircraftRow) string {
	var b strings.Builder

	for _, r := range rows {
		what, difference := string(r.What), ""
		if r.LevelFt != nil {
			what += "@" + strconv.Itoa(*r.LevelFt)
		}

		if r.Difference != nil {
			difference = strconv.FormatFloat(*r.Difference, 'f', -1, 64)
		}

		b.WriteString(strings.Join([]string{
			string(
				r.State,
			),
			what,
			valuesText(r.SkyDemon),
			valuesText(r.SimBrief),
			difference,
			r.Note,
		}, " | ") + "\n")
	}

	return b.String()
}

func copyText(values []CopyValue) string {
	out := make([]string, 0, len(values))
	for _, v := range values {
		out = append(out, strings.TrimSpace(string(v.What)+" "+v.Text+" "+v.Unit))
	}

	return strings.Join(out, ", ")
}

// SimBrief's empty weight has the pilot in it where it is heavier by one, in
// an airframe of the same model; a model has several types.
func TestAircraftRowNotes(t *testing.T) {
	t.Parallel()

	for name, tc := range map[string]struct {
		with         []string
		empty, model string
	}{
		"a pilot":      {nil, "likely with the pilot", ""},
		"a heavy one":  {[]string{`"905"`, `"954"`}, "likely with the pilot", ""},
		"a cabin":      {[]string{`"905"`, `"1065"`}, "", ""},
		"another type": {[]string{`"DA40"`, `"C182"`}, "", ""},
		"the same model": {
			[]string{`"DA40"`, `"DA40D"`}, "likely with the pilot", "counted as the same model",
		},
	} {
		p := New("test")
		exampleOpen(t, p, exampleDA40)
		openAnswer(t, p, tc.with...)

		got, err := p.aircraft(&AircraftPageArg{Aircraft: craftNamed(t, p, "D-EXXX").Head.ID})
		if err != nil {
			t.Fatal(err)
		}

		for _, row := range got.Rows {
			if row.What == WhatEmptyWeight && row.Note != tc.empty ||
				row.What == WhatType && row.Note != tc.model {
				t.Errorf("%s: %s: %q", name, row.What, row.Note)
			}
		}
	}
}

// The aircraft's page has what differs first, each with why it may, then
// what is the same, and nothing unknown as 0.
func TestAircraftPage(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		why  string
		with []string
		want string
	}{
		{
			"the pilot's own airframe",
			[]string{`"plan_ramp"`, `"taxi": "5", "plan_ramp"`},
			"different | empty-weight | 825 kg | 905 kg | 80 | likely with the pilot\n" +
				"different | maximum-weight | 1150 kg | 1200 kg | 50 | \n" +
				"different | taxi-fuel | 8 L, 2.1 USG | 6 L, 1.6 USG | -2 | \n" +
				"different | cruise@4500 | 115 kt, true, at 65 % | 120 kt, true | 5 | " +
				"SimBrief's DA40 is faster\n" +
				"different | burn@4500 | 16.7 L/h, 4.4 USG/h | 17.9 L/h, 4.7 USG/h | 1.2 | " +
				"SimBrief's DA40 burns more\n" +
				"different | equipment | DGLOVY/S | SDFGY/S |  | only SimBrief has F\n" +
				"same | type | DA40 | DA40 |  | \n" +
				"same | registration | D-EXXX | DEXXX |  | without the dash\n" +
				"same | usable-fuel | 148 L, 39.1 USG | 147.6 L, 39 USG | -0.4 | \n",
		},
		{
			"SimBrief's own, in pounds, nearly the pilot's",
			[]string{
				`"kgs"`, `"lbs"`, "123456_1582090020", "", `"905"`, `"1820"`, `"1200"`, `"2700"`,
				`"124"`, `"300"`, `"120"`, `"122"`, `"15"`, `"37"`, `"14"`, `"36"`,
				`"SDFGY/S"`, `"SDGRY/S"`, `"plan_ramp"`, `"taxi": "15", "plan_ramp"`,
			},
			"different | maximum-weight | 1150 kg | 1225 kg | 75 | SimBrief's own DA40\n" +
				"different | usable-fuel | 148 L, 39.1 USG | 162 L, 42.8 USG | 14 | " +
				"SimBrief's own DA40\n" +
				"different | equipment | DGLOVY/S | SDGRY/S |  | only SimBrief has R\n" +
				"same | type | DA40 | DA40 |  | \n" +
				"same | registration | D-EXXX | DEXXX |  | without the dash\n" +
				"same | empty-weight | 825 kg | 826 kg | 1 | \n" +
				"same | taxi-fuel | 8 L, 2.1 USG | 8.1 L, 2.1 USG | 0.1 | \n" +
				"same | cruise@4500 | 123 kt, true, at 75 % | 122 kt, true | -1 | \n" +
				"about | burn@4500 | 19.7 L/h, 5.2 USG/h | 20 L/h, 5.3 USG/h | 0.3 | \n",
		},
		{
			"a plan that tells little",
			[]string{
				`"905"`, "{}", `"1200"`, "{}", `"124"`, "{}", `"120"`, "{}", "fuel_flow", "other",
				`"SDFGY/S"`, `"SDGY/N"`,
			},
			"different | equipment | DGLOVY/S | SDGY/N |  | S stands for L, O and V\n" +
				"same | type | DA40 | DA40 |  | \n" +
				"same | registration | D-EXXX | DEXXX |  | without the dash\n" +
				"unknown | empty-weight | 825 kg |  |  | \n" +
				"unknown | maximum-weight | 1150 kg |  |  | \n" +
				"unknown | usable-fuel | 148 L, 39.1 USG |  |  | \n" +
				"unknown | taxi-fuel | 8 L, 2.1 USG |  |  | \n" +
				"unknown | cruise@4500 | 115 kt, true, at 65 % |  |  | \n" +
				"unknown | burn@4500 | 16.7 L/h, 4.4 USG/h |  |  | \n",
		},
	} {
		t.Run(tc.why, func(t *testing.T) {
			t.Parallel()

			p := New("v0.9.0")
			exampleOpen(t, p, exampleC172, exampleDA40)
			f := openAnswer(t, p, tc.with...)
			c := craftNamed(t, p, "D-EXXX")

			got, err := p.aircraft(&AircraftPageArg{Aircraft: c.Head.ID, File: ""})
			if err != nil {
				t.Fatal(err)
			}

			if rows := rowsText(got.Rows); rows != tc.want {
				t.Errorf("rows:\n%swant\n%s", rows, tc.want)
			}

			want := SimBriefAircraft{
				Type: "DA40", Registration: "DEXXX", Own: f.SimBrief.AirframeID != "",
				File: f.Head.ID, Generated: new(int64(1_781_958_600_000)),
			}
			if got.SkyDemon != &c.Head || !reflect.DeepEqual(got.SimBrief, &want) {
				t.Errorf("of %+v and %+v", got.SkyDemon, got.SimBrief)
			}
		})
	}
}

// Without the other's aircraft what is known of one still shows, and all of
// it is unknown rather than different: SimBrief's fuel by mass, as no plan
// has its density.
func TestAircraftPageAlone(t *testing.T) {
	t.Parallel()

	p := New("v0.9.0")
	exampleOpen(t, p, exampleC172)

	got, err := p.aircraft(&AircraftPageArg{Aircraft: craftNamed(t, p, "D-EYYY").Head.ID, File: ""})
	if err != nil {
		t.Fatal(err)
	}

	want := "unknown | type | C172 |  |  | \n" +
		"unknown | registration | D-EYYY |  |  | \n" +
		"unknown | empty-weight | 779 kg |  |  | \n" +
		"unknown | maximum-weight | 1111 kg |  |  | \n" +
		"unknown | usable-fuel | 152 L, 40.2 USG |  |  | \n" +
		"unknown | taxi-fuel | 5 L, 1.3 USG |  |  | \n" +
		"unknown | cruise@4500 | 110 kt, true, at 65 % |  |  | \n" +
		"unknown | burn@4500 | 29 L/h, 7.7 USG/h |  |  | \n" +
		"unknown | equipment | DGLOVY/S |  |  | \n"
	if rows := rowsText(got.Rows); rows != want || got.SimBrief != nil {
		t.Errorf("only SkyDemon's, %+v:\n%s", got.SimBrief, rows)
	}

	openAnswer(t, p)

	got, err = p.aircraft(&AircraftPageArg{Aircraft: "", File: ""})
	if err != nil {
		t.Fatal(err)
	}

	want = "unknown | type |  | DA40 |  | \n" +
		"unknown | registration |  | DEXXX |  | \n" +
		"unknown | empty-weight |  | 905 kg |  | \n" +
		"unknown | maximum-weight |  | 1200 kg |  | \n" +
		"unknown | usable-fuel |  | 124 kg, 273.4 lb |  | \n" +
		"unknown | taxi-fuel |  |  |  | \n" +
		"unknown | cruise@4500 |  | 120 kt, true |  | \n" +
		"unknown | burn@4500 |  | 15 kg/h, 33.1 lb/h |  | \n" +
		"unknown | equipment |  | SDFGY/S |  | \n"
	if rows := rowsText(got.Rows); rows != want || got.SkyDemon != nil || len(got.Copy) != 0 {
		t.Errorf("only SimBrief's, %+v, %v:\n%s", got.SkyDemon, got.Copy, rows)
	}
}

// Without a plan an aircraft is compared at the altitude and the power of the
// flight picked, where that flies it, else as without a flight.
func TestAircraftPageFlown(t *testing.T) {
	t.Parallel()

	p := openedPlanner(t, opening{Name: exampleFile, With: []string{
		`Level="4500"`, `Level="5000"`, `CruiseProfile="65 %"`, `CruiseProfile="75 %"`,
	}}, opening{Name: exampleC172, With: nil})
	id := p.flights[0].Head.ID
	da40, c172 := craftNamed(t, p, "D-EXXX").Head.ID, craftNamed(t, p, "D-EYYY").Head.ID

	for _, tc := range []struct {
		why  string
		arg  AircraftPageArg
		want string
	}{
		{
			"as planned",
			AircraftPageArg{Aircraft: da40, Flight: id},
			"cruise@5000 | 124 kt, true, at 75 % burn@5000 | 19.7 L/h",
		},
		{
			"as picked",
			AircraftPageArg{
				Aircraft: da40, Flight: id, Picks: Picks{Altitude: "8000", Power: "55 %"},
			},
			"cruise@8000 | 113 kt, true, at 55 % burn@8000 | 13.8 L/h",
		},
		{
			"another aircraft",
			AircraftPageArg{Aircraft: c172, Flight: id},
			"cruise@4500 | 110 kt, true, at 65 % burn@4500 | 29 L/h",
		},
		{
			"another aircraft, picked",
			AircraftPageArg{Aircraft: c172, Flight: id, Picks: Picks{Aircraft: c172, Altitude: "6000"}},
			"cruise@6000 | 119 kt, true, at 75 % burn@6000 | 33.5 L/h",
		},
		{
			"no flight",
			AircraftPageArg{Aircraft: da40},
			"cruise@4500 | 115 kt, true, at 65 % burn@4500 | 16.7 L/h",
		},
	} {
		got, err := p.aircraft(&tc.arg)
		if err != nil {
			t.Errorf("%s: %v", tc.why, err)

			continue
		}

		var rows []string

		for _, row := range got.Rows {
			if row.LevelFt != nil {
				values := row.SkyDemon
				if row.What == WhatBurn {
					values = values[:1]
				}

				rows = append(
					rows,
					fmt.Sprintf("%s@%d | %s", row.What, *row.LevelFt, valuesText(values)),
				)
			}
		}

		if text := strings.Join(rows, " "); text != tc.want {
			t.Errorf("%s:\n%s\nwant\n%s", tc.why, text, tc.want)
		}
	}

	_, err := p.aircraft(&AircraftPageArg{Aircraft: da40, Flight: "gone"})
	if got := problemOf(err); err == nil || got.Code != ProblemGone {
		t.Errorf("a flight not open: %v", err)
	}

	// The plan's altitude stands before the flight's.
	openAnswer(t, p)

	got, err := p.aircraft(
		&AircraftPageArg{Aircraft: da40, Flight: id, Picks: Picks{Altitude: "8000"}},
	)
	if err != nil || !strings.Contains(rowsText(got.Rows), "cruise@4500") {
		t.Errorf("with a plan, %v:\n%s", err, rowsText(got.Rows))
	}
}

// An aircraft is compared with the newest plan of its registration, else
// with the newest of its type, or with the one asked for.
func TestAircraftPagePlan(t *testing.T) {
	t.Parallel()

	p := New("v0.9.0")
	exampleOpen(t, p, exampleC172, exampleDA40)

	own := openAnswer(t, p)
	newer := openAnswer(t, p, "1781958600", "1781958700", "DEXXX", "DEZZZ")
	older := openAnswer(t, p, "1781958600", "1781958500", "DEXXX", "DEZZZ")
	da40, c172 := craftNamed(t, p, "D-EXXX").Head.ID, craftNamed(t, p, "D-EYYY").Head.ID

	for _, tc := range []struct {
		why  string
		arg  AircraftPageArg
		want *opened
	}{
		{"its registration", AircraftPageArg{Aircraft: da40, File: ""}, own},
		{"neither", AircraftPageArg{Aircraft: c172, File: ""}, nil},
		{"asked for", AircraftPageArg{Aircraft: c172, File: older.Head.ID}, older},
		{"no aircraft", AircraftPageArg{Aircraft: "", File: ""}, newer},
	} {
		got, err := p.aircraft(&tc.arg)
		if err != nil {
			t.Errorf("%s: %v", tc.why, err)
		} else if id := fileOfPage(&got); (tc.want == nil && id != "") ||
			(tc.want != nil && id != tc.want.Head.ID) {
			t.Errorf("%s: with %q", tc.why, id)
		}
	}

	_, err := p.closeFile(FileArg{own.Head.ID})
	if err != nil {
		t.Fatal(err)
	}

	got, err := p.aircraft(&AircraftPageArg{Aircraft: da40, File: ""})
	if err != nil || fileOfPage(&got) != newer.Head.ID {
		t.Errorf("its type: with %q, %v", fileOfPage(&got), err)
	}

	for _, arg := range []AircraftPageArg{
		{Aircraft: "a"}, {Aircraft: da40, File: own.Head.ID}, {File: p.files[0].Head.ID},
	} {
		_, err := p.aircraft(&arg)
		if got := problemOf(err); err == nil || got.Code != ProblemGone {
			t.Errorf("%+v: %v", arg, err)
		}
	}

	_, err = New("").aircraft(&AircraftPageArg{Aircraft: "", File: ""})
	if got := problemOf(err); err == nil || got.Code != ProblemGone {
		t.Errorf("with nothing open: %v", err)
	}
}

// fileOfPage is the SimBrief plan a page is of, "" for none.
func fileOfPage(page *AircraftPage) string {
	if page.SimBrief == nil {
		return ""
	}

	return page.SimBrief.File
}

// What goes into SimBrief is as its form takes it, in the pilot's units
// there, and never a 0.
func TestCopied(t *testing.T) {
	t.Parallel()

	const all = "type DA40, registration D-EXXX, empty-weight 825 kg, maximum-weight 1150 kg, " +
		"maximum-fuel 124 kg, equipment SDGY/S, name DA40D"

	for _, tc := range []struct {
		why    string
		with   []string
		pounds bool
		want   string
	}{
		{"all", nil, false, all},
		{
			"in pounds", nil, true, "type DA40, registration D-EXXX, empty-weight 1818 lb, " +
				"maximum-weight 2535 lb, maximum-fuel 274 lb, equipment SDGY/S, name DA40D",
		},
		{
			"little known",
			[]string{
				`EmptyWeight="824.600000"`, "", `Unusable=`, `Other=`, `FuelType="MoDiesel"`, "",
				`Equipment1="DGLOVY"`, `Equipment1=""`, `Name="Diamond DA40D"`, `Name="Our Katana"`,
			},
			false, "type DA40, registration D-EXXX, maximum-weight 1150 kg, name DA40",
		},
		{
			"a tank without a capacity, no ILS",
			[]string{`Capacity="77.00"`, "", `"DGLOVY"`, `"OVRJ1"`, `Equipment2="S"`, "", `"DA40"`, `""`},
			false, "registration D-EXXX, empty-weight 825 kg, maximum-weight 1150 kg, " +
				"equipment J1ORV/N",
		},
	} {
		if got := copyText(
			copied(exampleCraft(t, exampleDA40, tc.with...).Plane, tc.pounds),
		); got !=
			tc.want {
			t.Errorf("%s: %s, want %s", tc.why, got, tc.want)
		}
	}
}

// The aircraft page has the distances and the crosswind the plan counts with.
func TestAircraftPageDistances(t *testing.T) {
	t.Parallel()

	p := openedPlanner(t, opening{Name: exampleFile}, opening{Name: exampleC172})
	takeMine(t, p, `{"distances":[{"name":"Diamond DA40D","registration":"D-EXXX",`+
		`"takeoffM":700,"landingM":0,"crossLimitKt":15}],"runways":[]}`)

	for registration, want := range map[string]struct {
		own     distances.Own
		limitKt int
	}{
		"D-EXXX": {distances.Own{TakeoffM: 700, LandingM: 0}, 15},
		"D-EYYY": {distances.Own{}, 0},
	} {
		page, err := p.aircraft(&AircraftPageArg{Aircraft: craftNamed(t, p, registration).Head.ID})
		if err != nil {
			t.Fatal(err)
		}

		if page.Known == nil || page.Known.Own != want.own || page.Known.MaxKg == 0 ||
			page.CrossLimitKt != want.limitKt {
			t.Errorf("%s: %+v, %d kt", registration, page.Known, page.CrossLimitKt)
		}
	}
}

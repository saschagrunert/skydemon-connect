package webplan

import (
	"encoding/json/v2"
	"fmt"
	"reflect"
	"slices"
	"strings"
	"testing"

	"github.com/saschagrunert/skydemon-connect/internal/distances"
)

// exampleLast is the end of the example's last leg, which an alternate goes
// behind.
const exampleLast = `ToType="Aerodrome" Level="MSL" LevelChange="B" />`

// planWith is p's plan of its first flight with what is picked for its fields.
func planWith(tb testing.TB, p *Planner, fields *FieldPicks) *Plan {
	tb.Helper()

	got, err := p.plan(FlightArg{
		Flight: p.flights[0].Head.ID, Fields: fields, Now: exampleNow().UnixMilli(),
	})
	if err != nil {
		tb.Fatal(err)
	}

	return &got
}

// fieldText is a field with the runway taken, and why, in short.
func fieldText(f *PlanField) string {
	out := fmt.Sprintf("%s %s", f.Role, f.Code)
	if len(f.Sums.Ends) == 0 {
		return out + ": " + f.Sums.Reason
	}

	end := &f.Sums.Ends[0]

	return fmt.Sprintf("%s: %s %s, %s, %d of %d m, %s%s", out, f.Sums.Why, end.Name, end.About,
		end.NeedM, end.AvailableM, end.Verdict, end.Reason)
}

// checkFields fails where p's plan hasn't these fields.
func checkFields(tb testing.TB, name string, p *Planner, picks *FieldPicks, want ...string) *Plan {
	tb.Helper()

	plan := planWith(tb, p, picks)

	got := make([]string, len(plan.Fields))
	for i := range plan.Fields {
		got[i] = fieldText(&plan.Fields[i])
	}

	if !slices.Equal(got, want) {
		tb.Errorf("%s:\n%s\nwant\n%s", name, strings.Join(got, "\n"), strings.Join(want, "\n"))
	}

	return plan
}

// A plan has the takeoff and the landing, each at its own weight, with what
// is picked for them, on a hot day as long as there is no forecast.
func TestFields(t *testing.T) {
	t.Parallel()

	const (
		start = "from EDKB:  11, asphalt, level, 590 of 800 m, ok"
		dest  = "to EDFE: longest 26, asphalt, 0.3 % down, 730 of 1160 m, ok"
	)

	p := openedPlanner(t, opening{Name: exampleFile})
	got := checkFields(t, "as planned", p, nil, start, dest)

	for i, weight := range []int{got.Weight.TakeoffKg, *got.Weight.LandingKg} {
		flaps := []string{"T/O", "LDG"}[i]
		sums := &got.Fields[i].Sums

		if text := sums.Ends[0].Steps[0].Text; !strings.HasPrefix(text,
			fmt.Sprintf("Handbook, flaps %s: 1,%03d kg, 30 °C, ", flaps, weight-1000)) {
			t.Errorf("%s at %d kg", text, weight)
		}

		if len(sums.Assumed) != 3 || !strings.HasPrefix(sums.Assumed[0], "wind") ||
			got.Fields[i].TempC != nil || got.Fields[i].Hint != "" {
			t.Errorf("%+v", got.Fields[i])
		}
	}

	if got.Known.MaxKg != 1150 || got.Known.Book.TakeoffM == 0 ||
		got.Known.Own != (distances.Own{}) {
		t.Errorf("known %+v", got.Known)
	}

	checkFields(t, "nothing picked", p, &FieldPicks{From: &FieldPick{}}, start, dest)
	checkFields(t, "picked", p, &FieldPicks{
		From: &FieldPick{State: "water"}, To: &FieldPick{End: "26L", State: "wet"},
	},
		"from EDKB:  11, asphalt, water or slush, level, 770 of 800 m, tight",
		"to EDFE: picked 26L, grass, wet, slope not known, 950 of 480 m, short")
	checkFields(t, "one that isn't there", p, &FieldPicks{To: &FieldPick{End: "18"}}, start, dest)

	// SimBrief's runways, also without the 0.
	exampleOpen(t, p, exampleDA40)

	briefed := New("test")
	briefed.places = p.places
	exampleOpen(t, briefed, exampleDA40)

	f := openAnswer(t, briefed)
	f.SimBrief.Procedures.Runway, f.SimBrief.Procedures.ArrivalRunway = "29", "8R"

	all := planWith(t, briefed, nil).Fields
	if len(all) != 3 || all[0].Sums.Why != distances.Planned || all[0].Sums.Ends[0].Name != "29" ||
		all[1].Sums.Why != distances.Planned || all[1].Sums.Ends[0].Name != "08R" ||
		all[2].Role != RoleAlternate || all[2].Code != "EDFM" || all[2].Sums.Reason != "No runway known" {
		t.Errorf("SimBrief's: %+v", all)
	}
}

// What isn't known gives no figure, or one to the long side.
func TestFieldsNotKnown(t *testing.T) {
	t.Parallel()

	// An alternate that no airfield is known at, with the landing's weight.
	p := openedPlanner(t, opening{
		Name: exampleFile, With: []string{exampleLast, exampleLast + eastAlternate},
	})
	got := checkFields(t, "an alternate", p, nil,
		"from EDKB:  11, asphalt, level, 590 of 800 m, ok",
		"to EDFE: longest 26, asphalt, 0.3 % down, 730 of 1160 m, ok",
		"alternate : No runway known")

	if got.Fields[2].Airfield.Coded || got.Fields[2].Sums.Ends == nil {
		t.Errorf("%+v", got.Fields[2])
	}

	// Without fuel there is no weight.
	p = openedPlanner(t, opening{Name: exampleFile, With: []string{
		`Name="Main Fuel Tank" Weight="74.00"`, `Name="Main Fuel Tank" Weight="0.00"`,
		`DefaultValue="74.00" Capacity="77.00"`, `DefaultValue="0.00" Capacity="0.00"`,
	}})

	got = planWith(t, p, nil)
	for i := range got.Fields {
		sums := &got.Fields[i].Sums
		if !slices.Contains(sums.Assumed, "weight not known, the maximum counted") ||
			!strings.Contains(sums.Ends[0].Steps[0].Text, " 1,150 kg,") {
			t.Errorf("without a weight: %+v", sums)
		}
	}

	// Of an elevation that isn't known there is no figure, but a runway.
	p = openedPlanner(t, opening{Name: exampleFile})
	p.flights[0].Head.From.ElevationFt = nil
	checkFields(t, "no elevation", p, nil,
		"from EDKB:  11, asphalt, level, 0 of 800 m, noneElevation not known",
		"to EDFE: longest 26, asphalt, 0.3 % down, 730 of 1160 m, ok")

	// Without airports nothing is known, and nothing fails.
	p = New("test")
	exampleOpen(t, p, exampleFile)
	checkFields(t, "no airports", p, nil, "from : No runway known", "to : No runway known")
}

// A flight later in a trip counts what it weighs without refuelling where that
// is more, at each airfield, and says so.
func TestFieldsWithoutRefuelling(t *testing.T) {
	t.Parallel()

	p := openedPlanner(t, opening{
		Name: exampleFile, With: []string{exampleLast, exampleLast + eastAlternate},
	})
	own := planWith(t, p, nil)

	with := func(kg int) *Plan {
		got, err := p.plan(FlightArg{Flight: p.flights[0].Head.ID, GoingOnKg: &kg})
		if err != nil {
			t.Fatal(err)
		}

		return &got
	}

	for _, less := range []int{0, 30} {
		if got := with(own.Weight.TakeoffKg - less); !reflect.DeepEqual(got.Fields, own.Fields) {
			t.Errorf("%d kg less: %+v", less, got.Fields)
		}
	}

	const more = 40

	got := with(own.Weight.TakeoffKg + more)
	said := fmt.Sprintf("heavier without refuelling, 1,%03d kg at takeoff counted",
		own.Weight.TakeoffKg+more-1000)

	for i, kg := range []int{own.Weight.TakeoffKg, *own.Weight.LandingKg} {
		sums, was := &got.Fields[i].Sums, &own.Fields[i].Sums
		if !strings.Contains(
			sums.Ends[0].Steps[0].Text,
			fmt.Sprintf(" 1,%03d kg,", kg+more-1000),
		) ||
			sums.Ends[0].NeedM <= was.Ends[0].NeedM ||
			!slices.Equal(sums.Assumed, append(slices.Clone(was.Assumed), said)) {
			t.Errorf("%+v", sums)
		}
	}

	if got.Weight.TakeoffKg != own.Weight.TakeoffKg || len(got.Fields[2].Sums.Assumed) != 0 {
		t.Errorf("%+v, %+v", got.Weight, got.Fields[2].Sums)
	}
}

// takeMine has p take the pilot's own as the page hands it over.
func takeMine(tb testing.TB, p *Planner, mine string) {
	tb.Helper()

	if out, _ := p.Call("mine", []byte(mine), nil); string(out) != "{}" {
		tb.Fatalf("%s: %s", mine, out)
	}
}

// The pilot's own runway takes the place of the one of its number, and is
// taken before all others but one picked.
func TestOwnRunway(t *testing.T) {
	t.Parallel()

	p := openedPlanner(t, opening{Name: exampleFile})

	mine := func(name, surface string, length int) string {
		return fmt.Sprintf(`{"distances":[],"runways":[{"code":"EDXX","name":"","lengthM":900,`+
			`"surface":"paved"},{"code":"EDFE","name":%q,"lengthM":%d,"surface":%q}]}`,
			name, length, surface)
	}

	const start = "from EDKB:  11, asphalt, level, 590 of 800 m, ok"

	names := func(plan *Plan) string {
		out := make([]string, 0, len(plan.Fields[1].Sums.Ends))
		for _, e := range plan.Fields[1].Sums.Ends {
			out = append(out, fmt.Sprintf("%s %t", e.Name, e.Own))
		}

		return strings.Join(out, ", ")
	}

	// Its course and its slope stay.
	takeMine(t, p, mine("08", "grass", 1000))

	got := checkFields(t, "the same number", p, nil, start,
		"to EDFE: own 26, grass, 0.3 % down, 800 of 760 m, short")
	if n := names(got); n != "26 true, 08 true, 08R false, 26L false" {
		t.Error(n)
	}

	if ends := p.endsOf(&p.flights[0].Head.To); *ends[0].Course != 84 || *ends[1].Course != 264 {
		t.Errorf("%+v", ends[:2])
	}

	// So does its displaced threshold, 234 m of 1,400 m: a landing has never
	// more than on the runway listed, and what is typed in is all of it.
	for length, want := range map[int]string{
		1400: "730 of 1160 m, ok", 1300: "730 of 1060 m, ok", 200: "730 of 0 m, short",
	} {
		takeMine(t, p, mine("26", "paved", length))
		checkFields(t, "with its threshold", p, nil, start,
			"to EDFE: own 26, paved, 0.3 % down, "+want)
	}

	// Of no slope known both need as much: the one typed in goes first.
	takeMine(t, p, mine("18l", "", 700))

	got = checkFields(t, "another number", p, nil, start,
		"to EDFE: own 18L, surface not known, as grass, slope not known, 790 of 700 m, short")
	if n := names(got); n != "18L true, 36R true, 08 false, 26 false, 08R false, 26L false" {
		t.Error(n)
	}

	takeMine(t, p, mine("", "paved", 100))

	got = checkFields(t, "no number", p, nil, start,
		"to EDFE: own yours, paved, slope not known, 720 of 100 m, short")
	if n := names(got); n != "yours true, 08 false, 26 false, 08R false, 26L false" {
		t.Error(n)
	}

	checkFields(t, "another one picked", p, &FieldPicks{To: &FieldPick{End: "08"}}, start,
		"to EDFE: picked 08, asphalt, 0.3 % up, 720 of 1400 m, ok")

	takeMine(t, p, `{"distances":[],"runways":[]}`)
	checkFields(t, "none again", p, nil, start,
		"to EDFE: longest 26, asphalt, 0.3 % down, 730 of 1160 m, ok")
}

// The pilot's own distances count for the aircraft of the name and
// registration, also where that one isn't here.
func TestOwnDistances(t *testing.T) {
	t.Parallel()

	const own = `{"distances":[{"name":"Diamond DA40D","registration":"D-EYYY","takeoffM":100,` +
		`"landingM":100},{"name":"Diamond DA40D","registration":"d-exxx","takeoffM":700,` +
		`"landingM":0}],"runways":[]}`

	p := openedPlanner(t, opening{Name: exampleFile}, opening{Name: exampleC172})
	takeMine(t, p, own)

	got := checkFields(t, "own takeoff", p, nil,
		"from EDKB:  11, asphalt, level, 830 of 800 m, short",
		"to EDFE: longest 26, asphalt, 0.3 % down, 730 of 1160 m, ok")
	if got.Known.Own != (distances.Own{TakeoffM: 700, LandingM: 0}) ||
		got.Known.Book.TakeoffM == 0 ||
		!strings.HasPrefix(got.Fields[0].Sums.By, "By your own figures") ||
		!strings.HasPrefix(got.Fields[1].Sums.By, "By the DA40 D's handbook") {
		t.Errorf("%+v, %+v", got.Known, got.Fields)
	}

	// Another aircraft picked has none.
	other, err := p.plan(FlightArg{
		Flight: p.flights[0].Head.ID, Picks: Picks{Aircraft: craftNamed(t, p, "D-EYYY").Head.ID},
	})
	if err != nil || other.Known.Own != (distances.Own{}) {
		t.Errorf("%+v, %v", other.Known, err)
	}

	// One that the route only names.
	p.flights[0].Head.Known, p.flights[0].Routes[0].Craft = false, nil
	got = planWith(t, p, nil)

	if got.Known.Own.TakeoffM != 700 || got.Fields[0].Sums.Ends[0].NeedM < 700 ||
		got.Fields[1].Sums.Reason != "No distances known for a Diamond DA40D: enter your own" {
		t.Errorf("not here: %+v, %+v", got.Known, got.Fields)
	}
}

// What the page has kept and can't be used is left out, and the rest taken.
func TestMine(t *testing.T) {
	t.Parallel()

	p := New("test")
	takeMine(t, p, `{"distances":[
		{"name":"A","registration":"","takeoffM":50,"landingM":5000},
		{"name":"B","registration":"","takeoffM":49,"landingM":0},
		{"name":"C","registration":"","takeoffM":0,"landingM":5001},
		{"name":"D","registration":"","takeoffM":-60,"landingM":0},
		{"name":"E","registration":"","takeoffM":600.5,"landingM":0},
		{"name":"F","registration":"","takeoffM":"600","landingM":0},
		null, 7,
		{"name":"G","registration":"","takeoffM":0,"landingM":0}
	],"runways":[
		{"code":"A","name":"8","lengthM":50,"surface":"paved"},
		{"code":"B","name":"26l","lengthM":5000,"surface":"grass"},
		{"code":"C","name":"","lengthM":600,"surface":""},
		{"code":"","name":"08","lengthM":600,"surface":""},
		{"code":"D","name":"37","lengthM":600,"surface":""},
		{"code":"E","name":"00","lengthM":600,"surface":""},
		{"code":"F","name":"north","lengthM":600,"surface":""},
		{"code":"G","name":"08","lengthM":49,"surface":""},
		{"code":"H","name":"08","lengthM":5001,"surface":""},
		{"code":"I","name":"08","lengthM":600,"surface":"ice"},
		{"code":"K","name":"09","lengthM":600,"surface":"snow"},
		"no", {"code":"J","length":600}
	],"rates":[
		{"name":"A","registration":"","hourly":180.5,"withFuel":true},
		{"name":"","registration":"D-EXXA","hourly":1e6,"withFuel":false},
		{"name":"","registration":"","hourly":180,"withFuel":true},
		{"name":"B","registration":"","hourly":0,"withFuel":true},
		{"name":"C","registration":"","hourly":-1,"withFuel":true},
		{"name":"D","registration":"","hourly":1e7,"withFuel":true},
		{"name":"E","registration":"","hourly":"180","withFuel":true}
	],"prices":[
		{"fuel":"avgas","price":2.9,"per":"L"},
		{"fuel":"","price":11,"per":"USG"},
		{"fuel":"steam","price":1,"per":"L"},
		{"fuel":"jet","price":1,"per":"kg"},
		{"fuel":"diesel","price":0,"per":"L"},
		null
	],"powers":[
		{"name":"A","registration":"","power":"75 %"},
		{"name":"","registration":"","power":"75 %"},
		{"name":"B","registration":"","power":""},
		{"name":"C","registration":"","power":75}
	]}`)

	kept := make([]string, 0, len(p.mine.Distances))
	for _, one := range p.mine.Distances {
		kept = append(kept, one.Name)
	}

	for _, one := range p.mine.Runways {
		kept = append(kept, one.Code+":"+one.Name)
	}

	for _, one := range p.mine.Rates {
		kept = append(kept, fmt.Sprint(one.Name, one.Registration, one.Hourly))
	}

	for _, one := range p.mine.Prices {
		kept = append(kept, fmt.Sprint(one.Fuel, one.Price, one.Per))
	}

	for _, one := range p.mine.Powers {
		kept = append(kept, one.Name+one.Power)
	}

	if got := strings.Join(kept, " "); got !=
		"A G A:08 B:26L C: K:09 A180.5 D-EXXA1e+06 avgas2.9L 11USG A75 %" {
		t.Error(got)
	}

	for _, arg := range []string{`{"runways":7}`, `{"distances":[],"more":[]}`, `[]`} {
		if got := problemOfCall(t, p, "mine", arg); got == nil || got.Code != ProblemBadCall {
			t.Errorf("%s: %+v", arg, got)
		}
	}

	// Without an entry it is as none, not null.
	b, err := json.Marshal(Mine{})
	if err != nil ||
		string(
			b,
		) != `{"distances":[],"runways":[],"rates":[],"prices":[],"powers":[],"minima":[]}` {
		t.Errorf("%s, %v", b, err)
	}
}

// The note says which runways are too short, by how much, and which are tight,
// and nothing where all is fine or nothing known.
func TestNoteOfRunways(t *testing.T) {
	t.Parallel()

	field := func(code string, verdict distances.Verdict, left int) PlanField {
		// Only the first runway counts.
		ends := []distances.EndSums{
			{Verdict: verdict, LeftM: left}, {Verdict: distances.Short, LeftM: -900},
		}

		return PlanField{
			Role: RoleTo, Airfield: Airfield{ID: code, Coded: code != ""},
			Sums: distances.Sums{Ends: ends},
		}
	}

	crossed := func(code string) PlanField {
		out := field(code, distances.OK, 200)
		out.OverCross = []*string{new(""), nil}

		return out
	}

	alternate := func(code string, verdict distances.Verdict, left int) PlanField {
		out := field(code, verdict, left)
		out.Role = RoleAlternate

		return out
	}

	fine, none := field("EDKB", distances.OK, 200), field("EDFE", distances.None, 0)

	for _, tc := range []struct {
		name   string
		fields []PlanField
		want   string
	}{
		{"fine", []PlanField{fine, none, {}}, ""},
		{"no fields", nil, ""},
		{"short", []PlanField{fine, field("EDEL", distances.Short, -460)}, "EDEL is 460 m too short."},
		{"tight", []PlanField{field("EDKB", distances.Tight, 10), none}, "EDKB is tight."},
		{
			"both",
			[]PlanField{
				field("EDKB", distances.Tight, 10), field("EDFE", distances.Tight, 0),
				field("EDEL", distances.Short, -1460),
			},
			"EDEL is 1,460 m too short. EDKB and EDFE are tight.",
		},
		{
			"two short",
			[]PlanField{
				field("EDKB", distances.Short, -20), fine, field("EDEL", distances.Short, -460),
			},
			"EDKB is 20 m too short. EDEL is 460 m too short.",
		},
		{
			"there and back",
			[]PlanField{
				field("EDKB", distances.Short, -20), field("EDKB", distances.Short, -90),
				field("EDKB", distances.Short, -30), field("EDKB", distances.Tight, 20),
			},
			"EDKB is 90 m too short.",
		},
		{
			"tight there and back",
			[]PlanField{
				field("EDKB", distances.Tight, 20), field("EDKB", distances.Tight, 20),
			},
			"EDKB is tight.",
		},
		{"no code", []PlanField{field("", distances.Tight, 20)}, "The destination is tight."},
		// The flight starts there, too, which is all right.
		{
			"back to where it started",
			[]PlanField{fine, alternate("EDKB", distances.Short, -20)},
			"Alternate EDKB is 20 m too short.",
		},
		{
			"back to where it started, both tight",
			[]PlanField{field("EDKB", distances.Tight, 20), alternate("EDKB", distances.Tight, 10)},
			"EDKB is tight.",
		},
		{
			"back to where it started, better",
			[]PlanField{field("EDKB", distances.Short, -20), alternate("EDKB", distances.Tight, 10)},
			"EDKB is 20 m too short.",
		},
		{
			"back to where it started, worse",
			[]PlanField{field("EDKB", distances.Tight, 20), alternate("EDKB", distances.Short, -10)},
			"Alternate EDKB is 10 m too short. EDKB is tight.",
		},
		{
			"destination and alternate",
			[]PlanField{field("EDFE", distances.Tight, 20), alternate("EDKB", distances.Tight, 10)},
			"EDFE and alternate EDKB are tight.",
		},
		{
			"an alternate without a code",
			[]PlanField{field("EDFE", distances.Tight, 20), alternate("", distances.Tight, 10)},
			"EDFE and the alternate are tight.",
		},
		{"crosswind", []PlanField{fine, crossed("EDFE")}, "Crosswind at EDFE is over your 15 kt."},
		{
			"crosswind there and back",
			[]PlanField{crossed("EDKB"), crossed("EDKB")},
			"Crosswind at EDKB is over your 15 kt.",
		},
		{
			"all",
			[]PlanField{field("EDKB", distances.Short, -20), crossed("EDFE"), crossed("")},
			"EDKB is 20 m too short. Crosswind at EDFE and the destination is over your 15 kt.",
		},
	} {
		var got []Note

		runwayNote(tc.fields, 15, func(code NoteCode, check bool, format string, args ...any) {
			got = append(got, Note{Code: code, Text: fmt.Sprintf(format, args...), Check: check})
		})

		switch {
		case tc.want == "":
			if len(got) != 0 {
				t.Errorf("%s: %+v", tc.name, got)
			}
		case len(got) != 1 || got[0] != (Note{Code: NoteRunway, Text: tc.want, Check: true}):
			t.Errorf("%s: %+v, want %s", tc.name, got, tc.want)
		}
	}
}

package webplan

import (
	"bytes"
	"fmt"
	"maps"
	"regexp"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/flightplan"
)

// addBack opens the way back of p's n-th flight as picked, which leaves at
// 14:00Z.
func addBack(tb testing.TB, p *Planner, n int, picks Picks) *flight {
	tb.Helper()

	at := time.Date(2026, time.June, 20, 14, 0, 0, 0, time.UTC).UnixMilli()

	made, data, err := p.wayBack(WayBackArg{
		Flight: p.flights[n].Head.ID, Picks: picks, Departure: &at,
	})
	if err != nil {
		tb.Fatal(err)
	}

	f, err := p.flightOf(testOpen(tb, p, made.Name, data).Head.Flights[0])
	if err != nil {
		tb.Fatal(err)
	}

	return f
}

// levelsText are the altitudes of r's legs as SkyDemon has them, each with F
// where its change begins at the leg's start.
func levelsText(r *flightplan.Route) string {
	out := make([]string, 0, len(r.Points))

	for _, p := range r.Points[1:] {
		text := flightplan.LevelAttr(p.LevelFt, p.FlightLevel)
		if p.LevelAtEnd {
			text += atEnd
		}

		out = append(out, text)
	}

	return strings.Join(out, "/")
}

// backNotes are what the page tells of f as a way back, "! " before what is to
// check.
func backNotes(t *testing.T, f *flight) string {
	t.Helper()

	s, err := sumsOf(f.pick(Picks{}))
	if err != nil {
		t.Fatal(err)
	}

	var out []string

	for _, n := range notesOf(s, exampleNow()) {
		switch {
		case n.Code != NoteWayBack:
		case n.Check:
			out = append(out, "! "+n.Text)
		default:
			out = append(out, n.Text)
		}
	}

	return strings.Join(out, "\n")
}

// backCase is a way there, and what is to come of it.
type backCase struct {
	name string
	// file is the way there, or plan, a SimBrief plan of internal/simbrief.
	file  opening
	plan  string
	picks Picks

	levels, leaves, note string
}

// inFL is the example's route along the Rhine at flight levels but near its
// ends, and with so high a ceiling.
func inFL(ceiling string) opening {
	return opening{Name: exampleRhine, With: []string{
		`Level="2500"`,
		`Level="FL75"`,
		`ServiceCeiling="16400"`,
		`ServiceCeiling="` + ceiling + `"`,
	}}
}

// oneLevel is the example's straight route at one altitude, by such rules and
// in an aircraft that gets so high.
func oneLevel(level, rules, ceiling string) opening {
	return opening{Name: exampleFile, With: []string{
		`Level="4500"`, `Level="` + level + `"`, `Rules="Vfr"`, `Rules="` + rules + `"`,
		`ServiceCeiling="16400"`, `ServiceCeiling="` + ceiling + `"`,
	}}
}

func backCases() []backCase {
	const (
		feet   = "Added at the altitudes of the way there: check that they suit this direction."
		higher = "Added FL10 higher than the way there, for the other direction."
		lower  = "! Added FL10 lower than the way there, for the other direction: check it " +
			"against the ground."
		neither = "! Added at the flight levels of the way there: those for the other direction " +
			"are too high or too low."
	)

	low := Picks{Altitude: "2500"}

	return []backCase{
		{"feet", opening{Name: exampleFile}, "", Picks{}, "4500/4500/4500/4500", "15:15", feet},
		{"low", opening{Name: exampleFile}, "", low, "2500/2500/2500/2500", "15:15", ""},
		{
			"steps",
			opening{Name: exampleRhine},
			"",
			Picks{},
			"3500/3500/2500/2500/1500",
			"15:20",
			feet,
		},
		{
			"steps moved, at another power",
			opening{Name: exampleNorth},
			"",
			Picks{Altitude: "6500", Power: "75 %"},
			"5500/5500/6500/6500/4500", "15:15", feet,
		},
		{
			"feet and flight levels",
			inFL("16400"),
			"",
			Picks{},
			"3500/3500/FL85/FL85/1500",
			"15:20",
			higher,
		},
		{
			"above the ceiling",
			inFL("8000"),
			"",
			Picks{},
			"3500/3500/FL65/FL65/1500",
			"15:25",
			lower,
		},
		{
			"neither",
			oneLevel("FL55", "Vfr", "6000"),
			"",
			Picks{},
			"FL55/FL55/FL55/FL55",
			"15:15",
			neither,
		},
		{
			"VFR to FL100",
			oneLevel("FL95", "Vfr", "16400"),
			"",
			Picks{},
			"FL85/FL85/FL85/FL85",
			"15:15",
			lower,
		},
		{
			"VFR above",
			oneLevel("FL115", "Vfr", "16400"),
			"",
			Picks{},
			"FL125/FL125/FL125/FL125",
			"15:15",
			higher,
		},
		{
			"IFR",
			oneLevel("FL100", "Ifr", "16400"),
			"",
			Picks{},
			"FL110/FL110/FL110/FL110",
			"15:15",
			higher,
		},
		{
			"FL410",
			oneLevel("FL410", "Ifr", "51000"),
			"",
			Picks{},
			"FL400/FL400/FL400/FL400",
			"15:15",
			lower,
		},
		{
			"above FL410",
			oneLevel("FL430", "Ifr", "51000"),
			"",
			Picks{},
			"FL430/FL430/FL430/FL430",
			"15:15",
			neither,
		},
		{
			"SimBrief's steps",
			opening{Name: exampleDA40},
			"ofp-steps.json",
			Picks{},
			"FL90/FL90/FL80F/FL80/FL70F/FL70",
			"15:50",
			"Added FL10 higher than the way there, for the other direction, without its SID and STAR.",
		},
		{
			"SimBrief's alternate",
			opening{Name: exampleDA40},
			"ofp-ifr.json",
			Picks{},
			"FL340/FL340/FL340/FL340", "",
			"Added FL10 higher than the way there, for the other direction, " +
				"without its SID, STAR and alternate.",
		},
	}
}

// The way back has the points of the way there and its altitudes in reverse
// order, with the flight levels of the other direction, and leaves half an
// hour after that lands. It is the next flight of the trip.
func TestWayBack(t *testing.T) {
	t.Parallel()

	for _, tc := range backCases() {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()

			p := openedPlanner(t, tc.file)
			if tc.plan != "" {
				testOpen(t, p, "", simbriefFile(t, tc.plan))
			}

			there := p.flights[0]
			if !there.Head.OffersBack {
				t.Fatal("none is offered")
			}

			back := addBack(t, p, 0, tc.picks)
			got := back.Routes[0]

			if levels := levelsText(got.Route); levels != tc.levels {
				t.Errorf("%s, want %s", levels, tc.levels)
			}

			leaves := ""
			if tc.leaves != "" {
				leaves = got.Route.Departure.Format("15:04")
			}

			if leaves != tc.leaves {
				t.Errorf("leaves at %s, want %s", leaves, tc.leaves)
			}

			if note := backNotes(t, back); note != tc.note {
				t.Errorf("%s\nwant\n%s", note, tc.note)
			}

			testTurned(t, there.Routes[0].Route.Points, got.Route.Points)

			if tc.plan != "" {
				testMadeOfPlan(t, got)
			}

			trip := p.trips[0].Head.Flights
			if len(p.trips) != 1 || !slices.Equal(trip, []string{there.Head.ID, back.Head.ID}) {
				t.Errorf("trips %+v", p.trips)
			}

			if !got.Head.WayBack || p.flights[0].Head.OffersBack || back.Head.OffersBack {
				t.Error("one more is offered")
			}
		})
	}
}

// testMadeOfPlan checks that r, the way back of a SimBrief plan, begins at the
// route's own altitude, as the plan does, and says once what it is without.
func testMadeOfPlan(t *testing.T, r *planned) {
	t.Helper()

	first := r.Route.Points[1]
	if r.Route.LevelFt != first.LevelFt || r.Route.FlightLevel != first.FlightLevel {
		t.Errorf("the route's own altitude is %d", r.Route.LevelFt)
	}

	if slices.ContainsFunc(r.Notes, func(n told) bool { return n.Code == NoteProcedures }) {
		t.Errorf("notes %+v", r.Notes)
	}
}

// testTurned checks that back are the points there the other way around.
func testTurned(t *testing.T, there, back []flightplan.Point) {
	t.Helper()

	back = slices.Clone(back)
	slices.Reverse(back)

	if !slices.EqualFunc(there, back, func(a, b flightplan.Point) bool {
		return a.Lat == b.Lat && a.Lon == b.Lon && a.Type == b.Type
	}) {
		t.Errorf("points %+v, want %+v", back, there)
	}
}

// A leg without an altitude has that of the leg before it, also once this is
// behind it, and the route's own, which no leg has, isn't moved to below 0.
func TestWayBackLevels(t *testing.T) {
	t.Parallel()

	route := func(level string, legs ...string) []byte {
		var b strings.Builder

		for i, leg := range legs {
			fmt.Fprintf(&b, `<RhumbLineRoute To="N50%d000.00 E0080000.00"%s/>`, i+1, leg)
		}

		return []byte(`<DivelementsFlightPlanner><PrimaryRoute Start="N500000.00 E0080000.00"` +
			level + ` Rules="Ifr">` + b.String() + `</PrimaryRoute></DivelementsFlightPlanner>`)
	}

	for _, tc := range []struct {
		name string
		data []byte
		want string
	}{
		{"kept", route("", "", ` Level="3500"`, "", ` Level="FL80"`), "FL90/3500F/3500/3500"},
		{"none", route("", "", ""), "0/0"},
		{
			"the route's too low", route(` Level="FL10"`, ` Level="FL410"`, ` Level="FL410"`),
			"FL400/FL400",
		},
	} {
		p := New("dev")
		testOpen(t, p, "it", tc.data)

		if got := levelsText(addBack(t, p, 0, Picks{}).Routes[0].Route); got != tc.want {
			t.Errorf("%s: %s, want %s", tc.name, got, tc.want)
		}
	}
}

// The file saved has nothing of the page's in it, and else is the one opened.
// Opened here, it takes the place of that, as a route of the pilot's.
func TestWayBackSaved(t *testing.T) {
	t.Parallel()

	p := openedPlanner(t, opening{Name: exampleRhine})
	back := addBack(t, p, 0, Picks{})
	made := back.Routes[0].File

	got, data, err := p.skydemon(FlightArg{Flight: back.Head.ID})
	if err != nil {
		t.Fatal(err)
	}

	if got.Same || !got.WholeAircraft || got.Name != exampleBack {
		t.Errorf("%+v", got)
	}

	mark := regexp.MustCompile(`\n<!-- SkyDemonConnect: way back feet -->`)
	if !mark.Match(made.Data) || !bytes.Equal(data, mark.ReplaceAll(made.Data, nil)) {
		t.Errorf("saved\n%s\nof\n%s", data, made.Data)
	}

	saved, err := p.open(OpenArg{Name: got.Name}, data)
	if err != nil || saved.Replaced == nil || *saved.Replaced != made.Head.ID {
		t.Fatalf("%+v, %v", saved, err)
	}

	if f := p.flights[1]; f.isMade() || f.Head.OffersBack || p.flights[0].Head.OffersBack ||
		len(p.trips) != 1 || backNotes(t, f) != "" {
		t.Errorf("%+v in %+v", f.Head, p.trips)
	}
}

// The way back of a way back is the way there, but for its time.
func TestWayBackTwice(t *testing.T) {
	t.Parallel()

	p := openedPlanner(t, opening{Name: exampleRhine})
	was := p.flights[0].Routes[0].Data

	_, data, err := p.wayBack(WayBackArg{Flight: addBack(t, p, 0, Picks{}).Head.ID})
	if err != nil {
		t.Fatal(err)
	}

	data, err = unmarked(data)

	want := without(string(was), func(string) bool { return true }, timeAttr)
	if err != nil || string(data) != want {
		t.Errorf("%v:\n%s\nwant\n%s", err, data, want)
	}
}

// The altitude, the power and the aircraft picked: another aircraft isn't in
// the file, but the altitude it gets to, which the route's own doesn't.
func TestWayBackPicked(t *testing.T) {
	t.Parallel()

	p := openedPlanner(t, oneLevel("4500", "Vfr", "6000"), opening{
		Name: exampleDA40, With: []string{`Registration="D-EXXX"`, `Registration="D-EYYY"`},
	})
	other := p.flights[0].Crafts[1].Head.ID

	r := addBack(t, p, 0, Picks{Altitude: "7500", Power: "75 %", Aircraft: other}).Routes[0].Route
	if levelsText(r) != "7500/7500/7500/7500" || r.CruiseProfile != "65 %" ||
		r.Aircraft.Registration != "D-EXXX" {
		t.Errorf("%s, %s, %+v", levelsText(r), r.CruiseProfile, r.Aircraft)
	}

	p = openedPlanner(t, opening{Name: exampleFile})

	r = addBack(t, p, 0, Picks{Power: "75 %"}).Routes[0].Route
	if r.CruiseProfile != "75 %" {
		t.Errorf("at %s", r.CruiseProfile)
	}
}

// A route that only names its aircraft has one that does, too, with the same
// people and fuel, and is saved with all of the aircraft.
func TestWayBackNamedAircraft(t *testing.T) {
	t.Parallel()

	p := openedPlanner(t, opening{Name: exampleDA40})
	text := regexp.MustCompile(`(?s)<Aircraft .*</Aircraft>`).ReplaceAll(
		exampleText(t, exampleFile),
		[]byte(`<AircraftReference Name="Diamond DA40D" Registration="D-EXXX" />`),
	)
	testOpen(t, p, exampleFile, text)

	there := p.flights[0].Routes[0]
	if there.File.Craft != nil || there.Craft == nil {
		t.Fatal("it has its aircraft")
	}

	back := addBack(t, p, 0, Picks{})

	r := back.Routes[0]
	if r.File.Craft != nil || r.Craft != there.Craft ||
		!slices.Equal(r.Route.Loads, there.Route.Loads) ||
		strings.Contains(backNotes(t, back), "by now") {
		t.Errorf("%+v", r.Route.Loads)
	}

	got, _, err := p.skydemon(FlightArg{Flight: back.Head.ID})
	if err != nil || !got.WholeAircraft {
		t.Errorf("%+v, %v", got, err)
	}
}

// The mark is one only behind the root, whatever words a later version of the
// page has in it.
func TestWayBackMark(t *testing.T) {
	t.Parallel()

	route := testRoute("", -1, "AB")
	mark := "<!-- SkyDemonConnect: way back later up -->"

	for _, tc := range []struct {
		name, text string
		isBack     bool
	}{
		{"none", route, false},
		{"behind the root", route + "\r\n" + mark + "\n<!-- mine -->", true},
		{"in it", strings.Replace(route, "</Div", mark+"</Div", 1), false},
		{"behind another", route + "<!-- mine -->" + mark, false},
	} {
		f := testOpen(t, New("dev"), "it", []byte(tc.text))
		if (f.Back != nil) != tc.isBack || f.Back.has(markUp) != tc.isBack || f.Back.has(markDown) {
			t.Errorf("%s: %+v", tc.name, f.Back)
		}

		data, err := unmarked([]byte(tc.text))
		if err != nil || string(data) != strings.Replace(tc.text, "\r\n"+mark, "", 1) {
			t.Errorf("%s: %v\n%s", tc.name, err, data)
		}
	}
}

// Whatever a file has, encoded in any way, its way back opens, with all of it
// but the order of the points and what the page tells of.
func TestWayBackKeepsTheRest(t *testing.T) {
	t.Parallel()

	all := encodings()

	for _, f := range testFiles(t, routeExt) {
		for i, name := range slices.Sorted(maps.Keys(all)) {
			data := all[name](decorated(f.Text))

			p := New("dev")
			testFleet(t, p)
			testOpen(t, p, f.Name, data)

			there := p.flights[0]
			_, out, err := p.wayBack(WayBackArg{Flight: there.Head.ID})
			back := testOpen(t, New("dev"), "it", out)

			if err != nil || len(back.Parsed) != 1 {
				t.Fatalf("%s in %s: %v", f.Name, name, err)
			}

			testTurned(t, there.Routes[0].Route.Points, back.Parsed[0].Points)

			if there.Routes[0].File.Head.Routes > 1 {
				continue
			}

			got, want := partsOf(decode(name, out)), partsOf(decode(name, data))
			if !slices.Equal(got, want) {
				t.Errorf("%s in %s:\n%q\nwant\n%q", f.Name, name, got, want)
			}

			// With other tags and attributes one is made or isn't, see
			// FuzzSkyDemon.
			testShuffledBack(t, f.Name, shuffled(data, uint64(i)+1))
		}
	}
}

// testShuffledBack checks the ways back of data, a file that may be torn.
func testShuffledBack(t *testing.T, name string, data []byte) {
	t.Helper()

	p := New("dev")

	_, err := p.open(OpenArg{Name: name}, data)
	if err != nil {
		return
	}

	for _, f := range p.flights {
		testFuzzBack(t, p, f, Picks{})
	}
}

// partsOf are the tags of a route's file in the order of the alphabet, without
// what a way back has otherwise.
func partsOf(text string) []string {
	anywhere := func(string) bool { return true }
	text = without(text, anywhere, startAttr, startTypeAttr, toAttr, toTypeAttr, levelAttr,
		reachedAttr, timeAttr)

	out := slices.DeleteFunc(tokens.FindAllString(text, -1), func(tag string) bool {
		return strings.HasPrefix(tag, "<"+alternateElement) ||
			strings.HasPrefix(tag, "<!-- SkyDemonC")
	})
	slices.Sort(out)

	return out
}

// A way back is offered where a trip ends, one at a time, and closes with
// either flight as any other.
func TestWayBackOffered(t *testing.T) {
	t.Parallel()

	// Each flight by its file's name, with a * where a way back is offered.
	state := func(p *Planner) string {
		out := make([]string, 0, len(p.flights))

		for _, f := range p.flights {
			text := f.Routes[0].File.Head.Name
			if f.Head.OffersBack {
				text += "*"
			}

			out = append(out, text)
		}

		return strings.ReplaceAll(strings.Join(out, "/")+" | "+testTrips(p), routeExt, "")
	}
	open := func(name string, hours int, letters ...string) func(*Planner) {
		return func(p *Planner) { testOpen(t, p, name, []byte(testRoute("", hours, letters...))) }
	}
	back := func(n int) func(*Planner) { return func(p *Planner) { addBack(t, p, n, Picks{}) } }
	closed := func(n int) func(*Planner) {
		return func(p *Planner) {
			_, err := p.closeFile(FileArg{File: p.files[n].Head.ID})
			if err != nil {
				t.Error(err)
			}
		}
	}

	for _, tc := range []struct {
		name  string
		steps []func(*Planner)
		want  string
	}{
		{"one", []func(*Planner){open("a", 0, "AB")}, "a* | "},
		{"added", []func(*Planner){open("a", 0, "AB"), back(0)}, "a/a back | a.1>a back.1"},
		{"closed", []func(*Planner){open("a", 0, "AB"), back(0), closed(1)}, "a* | "},
		{"closed the way there", []func(*Planner){open("a", 0, "AB"), back(0), closed(0)}, "a back | "},
		{"round", []func(*Planner){open("a", 0, "ABA")}, "a | "},
		{"there and back", []func(*Planner){open("a", 0, "AB"), open("b", 1, "BA")}, "a/b | a.1>b.1"},
		{"goes on", []func(*Planner){open("a", 0, "AB"), open("b", 1, "BC")}, "a/b* | a.1>b.1"},
		{
			"a trip in one file",
			[]func(*Planner){open("a", 0, "AB", "BC"), back(1)},
			"a*/a/a, route 2 back | a.1>a.2>a, route 2 back.1",
		},
		{
			"and all the way",
			[]func(*Planner){open("a", 0, "AB", "BC"), back(1), back(0)},
			"a/a/a, route 2 back/a, route 1 back | a.1>a.2>a, route 2 back.1>a, route 1 back.1",
		},
		{
			"the pilot's own goes on instead",
			[]func(*Planner){open("a", 0, "AB"), back(0), open("c", 9000, "BC")},
			"a/a back/c* | a.1>c.1",
		},
		{
			"not another that ends there",
			[]func(*Planner){open("a", 0, "AB"), open("b", 0, "CB"), back(1)},
			"a*/b/b back | b.1>b back.1",
		},
		{
			// It would end the trip before C, whose start it leads to.
			"no other trip changes",
			[]func(*Planner){open("a", 0, "AB"), open("b", 1, "AC"), open("c", 2, "CD"), back(0)},
			"a/b/c*/a back | b.1>c.1 a.1>a back.1",
		},
		{
			// It has the place of the one before, and a later time than its way back.
			"saved again for another day",
			[]func(*Planner){open("a", 0, "AB"), back(0), open("a", 500, "AB")},
			"a/a back | a.1>a back.1",
		},
		{
			"opened after its way back",
			[]func(*Planner){open("a", -1, "AB"), back(0), closed(0), open("b", -1, "AB")},
			"a back/b | b.1>a back.1",
		},
	} {
		p := New("dev")
		for _, step := range tc.steps {
			step(p)
		}

		if got := state(p); got != tc.want {
			t.Errorf("%s: %s, want %s", tc.name, got, tc.want)
		}
	}
}

// The way back of a SimBrief plan is a file for SkyDemon: none more is offered
// with that saved and opened here, whose place it would take.
func TestWayBackOfSimBrief(t *testing.T) {
	t.Parallel()

	p := openedPlanner(t, opening{Name: exampleDA40})
	testOpen(t, p, "", exampleAnswer(t))

	back := addBack(t, p, 0, Picks{})

	got, data, err := p.skydemon(FlightArg{Flight: back.Head.ID})
	if err != nil || got.Name != "EDFE-EDKB (SimBrief, sim only).flightplan" || !got.SimulatorOnly {
		t.Fatalf("%+v, %v", got, err)
	}

	testOpen(t, p, got.Name, data)

	if len(p.flights) != 2 || p.flights[1].isMade() || p.flights[0].Head.OffersBack {
		t.Errorf("%+v", p.listing().Flights)
	}
}

// Where the way there has other people, baggage or fuel by now, its way back
// says so, until it is added again.
func TestWayBackLoads(t *testing.T) {
	t.Parallel()

	const told = "by now"

	p := openedPlanner(t, opening{Name: exampleFile})
	back := addBack(t, p, 0, Picks{})
	testOpen(t, p, exampleFile, exampleText(t, exampleFile, `Passenger" Weight="78.00"`,
		`Passenger" Weight="98.00"`))

	now, err := p.flightOf(back.Head.ID)
	if err != nil || len(p.files) != 2 {
		t.Fatal(len(p.files), err)
	}

	if note := backNotes(t, now); !strings.HasPrefix(note, "! The way there has") ||
		!strings.Contains(note, told) {
		t.Errorf("told: %s", note)
	}

	_, err = p.closeFile(FileArg{File: now.Routes[0].Head.File})
	if err != nil {
		t.Fatal(err)
	}

	if note := backNotes(t, addBack(t, p, 0, Picks{})); strings.Contains(note, told) {
		t.Errorf("added again: %s", note)
	}
}

// The aircraft in it is a copy: a newer version of that open stays the one that
// a route has which only names it.
func TestWayBackAircraftVersion(t *testing.T) {
	t.Parallel()

	aircraft := regexp.MustCompile(`(?s)<Aircraft .*</Aircraft>`)
	named := aircraft.ReplaceAll(exampleText(t, exampleNorth),
		[]byte(`<AircraftReference Name="Diamond DA40D" Registration="D-EXXX" />`))

	p := openedPlanner(t, opening{Name: exampleFile}, opening{
		Name: exampleRhine, With: []string{`ServiceCeiling="16400"`, `ServiceCeiling="12000"`},
	})
	r := testOpen(t, p, exampleNorth, named)
	newer := p.files[1].Craft

	if r.Routes[0].Craft != newer {
		t.Fatal("it isn't the newer one")
	}

	addBack(t, p, 0, Picks{})

	if got := r.Routes[0].Craft; got != newer {
		t.Errorf("%s, want %s", got.Head.ID, newer.Head.ID)
	}
}

// Nothing is made of a flight that isn't open any more.
func TestWayBackGone(t *testing.T) {
	t.Parallel()

	_, _, err := New("dev").wayBack(WayBackArg{Flight: "none"})
	if problemOf(err).Code != ProblemGone {
		t.Error(err)
	}
}

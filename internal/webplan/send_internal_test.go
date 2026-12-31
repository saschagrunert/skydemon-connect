package webplan

import (
	"archive/zip"
	"bytes"
	"encoding/json/v2"
	"io"
	"os"
	"regexp"
	"slices"
	"strings"
	"testing"
)

// sendFlight is p's flight at index as picked, opened by another planner that
// has the same places, and what the page says of it.
func sendFlight(t *testing.T, p *Planner, index int, picks Picks) (SentFlight, *Planner) {
	t.Helper()

	said, data, err := p.send(FlightArg{Flight: p.flights[index].Head.ID, Picks: picks})
	if err != nil {
		t.Fatal(err)
	}

	files, err := zip.NewReader(bytes.NewReader(data), int64(len(data)))
	if err != nil {
		t.Fatal(err)
	}

	there := New("test")
	there.places = p.places

	for _, f := range files.File {
		in, err := f.Open()
		if err != nil {
			t.Fatal(err)
		}

		text, err := io.ReadAll(in)
		if err != nil {
			t.Fatal(err)
		}

		if strings.HasSuffix(f.Name, namesExt) {
			testNames(t, there, string(text))
		} else {
			testOpen(t, there, f.Name, text)
		}
	}

	return said, there
}

// flownText is what the page shows of p's flight at index as picked, for one
// planner's to be compared with another's.
func flownText(t *testing.T, p *Planner, index int, picks Picks) string {
	t.Helper()

	flown := planOf(t, p, index, picks).Flown
	// Picked here, it is planned there.
	flown.ID, flown.Sub, flown.Note, flown.Planned, flown.Plan = "", nil, nil, true, true
	// Only a route has its loads by their seats, and SkyDemon's reserves: a
	// SimBrief plan doesn't.
	flown.Needed, flown.Balance = nil, nil

	text, err := json.Marshal(flown)
	if err != nil {
		t.Fatal(err)
	}

	return string(text)
}

// Who opens the link sees the flight as it was sent: what is picked, its
// aircraft and who is aboard, as the page tells the pilot who sends it.
func TestSend(t *testing.T) {
	t.Parallel()

	aboard := []Load{
		{Name: "Pilot", Kg: 80}, {Name: "Front Passenger", Kg: 78}, {Name: "Baggage", Kg: 12},
	}

	for _, tc := range []struct {
		why    string
		files  []opening
		flight int
		picks  func(p *Planner) Picks
		want   SentFlight
	}{
		{
			why: "as planned", files: []opening{{Name: exampleFile}},
			want: SentFlight{Aboard: aboard, Registration: "D-EXXX", WholeAircraft: true},
		},
		{
			why:   "picked otherwise",
			files: []opening{{Name: exampleFile}, {Name: exampleC172}},
			picks: func(p *Planner) Picks {
				return Picks{Altitude: "6500", Aircraft: craftNamed(t, p, "D-EYYY").Head.ID}
			},
			want: SentFlight{Aboard: aboard, Registration: "D-EYYY", WholeAircraft: true},
		},
		{
			// Of the flight's other routes only the picked one is told.
			why:   "another route",
			files: []opening{{Name: exampleFile}, {Name: exampleRhine}},
			picks: func(p *Planner) Picks { return Picks{Route: rowsFor(t, p, 0, QuestionRoute, Picks{})[1].ID} },
			want:  SentFlight{Aboard: aboard, Registration: "D-EXXX", WholeAircraft: true},
		},
	} {
		t.Run(tc.why, func(t *testing.T) {
			t.Parallel()

			p := openedPlanner(t, tc.files...)

			picks := Picks{}
			if tc.picks != nil {
				picks = tc.picks(p)
			}

			said, there := sendFlight(t, p, tc.flight, picks)
			if !slices.Equal(said.Aboard, tc.want.Aboard) ||
				said.Registration != tc.want.Registration ||
				said.WholeAircraft != tc.want.WholeAircraft {
				t.Errorf("%+v", said)
			}

			if len(there.flights) != 1 || len(there.files) != 1 || len(there.files[0].Routes) != 1 {
				t.Fatalf("%d flights of %d files", len(there.flights), len(there.files))
			}

			mine, theirs := flownText(t, p, tc.flight, picks), flownText(t, there, 0, Picks{})
			if mine != theirs {
				t.Errorf("sent %s\nopened %s", mine, theirs)
			}
		})
	}
}

// A route whose aircraft is in a file of its own goes with that, and one
// without any says so.
func TestSendAircraft(t *testing.T) {
	t.Parallel()

	lone := opening{Name: "EDKB-EDFE.flightplan", With: nil}

	text, err := os.ReadFile(exampleDir + lone.Name)
	if err != nil {
		t.Fatal(err)
	}

	bare := regexp.MustCompile(`(?s)<Aircraft .*?</Aircraft>`).ReplaceAll(text,
		[]byte(`<AircraftReference Name="Diamond DA40D" Registration="D-EXXX" />`))
	p := openedPlanner(t)
	testOpen(t, p, lone.Name, bare)

	said, there := sendFlight(t, p, 0, Picks{})
	if said.WholeAircraft || said.Registration != "D-EXXX" ||
		there.files[0].Routes[0].Craft != nil {
		t.Errorf("without its aircraft: %+v", said)
	}

	craft, err := os.ReadFile(exampleDir + exampleDA40)
	if err != nil {
		t.Fatal(err)
	}

	testOpen(t, p, exampleDA40, craft)

	said, there = sendFlight(t, p, 0, Picks{})
	if !said.WholeAircraft || there.files[0].Routes[0].Craft == nil {
		t.Errorf("with it: %+v", said)
	}
}

// checklists are an aircraft's with an item of the name.
func checklists(name string) string {
	return "  <ChecklistBundle>\r\n    <Checklist Name=\"Köln\"><Section>" +
		strings.Repeat(`<CheckItem Challenge="`+name+`" Response="On" />`, 100) +
		"</Section></Checklist>\r\n  </ChecklistBundle>\r\n"
}

// withLists is the example's file with checklists, "" for none, and other
// values of its aircraft in pairs, see opening.
func withLists(lists string, with ...string) opening {
	const end = "</Aircraft>"

	return opening{Name: exampleFile, With: append([]string{end, lists + end}, with...)}
}

// sentFile is the file in the link of the example with the checklists.
func sentFile(t *testing.T, file opening) []byte {
	t.Helper()

	p := openedPlanner(t, file)

	_, data, err := p.send(FlightArg{Flight: p.flights[0].Head.ID})
	if err != nil {
		t.Fatal(err)
	}

	files, err := zip.NewReader(bytes.NewReader(data), int64(len(data)))
	if err != nil {
		t.Fatal(err)
	}

	in, err := files.File[0].Open()
	if err != nil {
		t.Fatal(err)
	}

	text, err := io.ReadAll(in)
	if err != nil {
		t.Fatal(err)
	}

	return text
}

// The aircraft's checklists, which can be most of a file and of no use to the
// page, don't go along, and the file opened has no trace of that.
func TestSendWithoutChecklists(t *testing.T) {
	t.Parallel()

	file := withLists(checklists("Fuel"))

	if sent := sentFile(t, file); bytes.Contains(sent, []byte("Check")) ||
		bytes.Count(sent, []byte(checklistsMark)) != 1 {
		t.Errorf("sent %s", sent)
	}

	p := openedPlanner(t, file)

	said, there := sendFlight(t, p, 0, Picks{})
	if !said.WholeAircraft || bytes.Contains(there.files[0].Data, []byte(checklistsMark)) {
		t.Errorf("%+v, opened %s", said, there.files[0].Data)
	}

	if a, b := flownText(t, p, 0, Picks{}), flownText(t, there, 0, Picks{}); a != b {
		t.Errorf("sent %s\nopened %s", a, b)
	}
}

// Where the aircraft is, the flight of a link has its checklists again: opened
// where it was sent it is the file that is open, byte for byte.
func TestSendToOwnChecklists(t *testing.T) {
	t.Parallel()

	mine, sent := withLists(checklists("Fuel")), sentFile(t, withLists(checklists("Fuel")))

	p := openedPlanner(t, withLists(checklists("Oil")), mine)
	if len(p.files) != 1 {
		t.Fatalf("%d files", len(p.files))
	}

	again, err := p.openData(exampleFile, sent)
	if err != nil || !again.Again {
		t.Errorf("opened at the sender's: %+v, %v", again, err)
	}

	// Only the aircraft is kept.
	_, craft, err := p.keep(AircraftArg{Aircraft: p.files[0].Craft.Head.ID})
	if err != nil {
		t.Fatal(err)
	}

	there := openedPlanner(t)

	_, err = there.restore(RestoreArg{Name: "kept.aircraft"}, craft)
	if err != nil {
		t.Fatal(err)
	}

	f := testOpen(t, there, exampleFile, sent)
	if f.Craft.Head.Kept != KeptSame || !bytes.Contains(f.Data, []byte(checklists("Fuel"))) {
		t.Errorf("where it is kept: %+v", f.Craft.Head)
	}

	// Another version is that with the checklists, so that keeping it
	// doesn't lose them.
	other := sentFile(t, withLists(checklists("Fuel"), `Type="DA40"`, `Type="DA42"`))

	f = testOpen(t, there, exampleFile, other)
	if f.Craft.Head.Kept != KeptOther || !bytes.Contains(f.Craft.XML, []byte(`Challenge="Fuel"`)) {
		t.Errorf("another version: %+v", f.Craft.Head)
	}
}

// However a file is saved, that of its link is it again where it is open.
func TestSendChecklistsEncoded(t *testing.T) {
	t.Parallel()

	text := string(openedPlanner(t, withLists(checklists("Fuel"))).files[0].Data)

	for name, encode := range encodings() {
		if name == "not said ANSI" {
			// Without its umlauts nothing tells what it is in.
			continue
		}

		p := New("test")
		mine := testOpen(t, p, exampleFile, encode(text))

		sent, err := withoutChecklists(mine.Data)
		if err != nil || strings.Contains(decode(name, sent), "Check") {
			t.Errorf("%s: %v, sent %s", name, err, sent)
		}

		if !bytes.Equal(p.withChecklists(exampleFile, sent), mine.Data) {
			t.Errorf("%s: another file", name)
		}
	}
}

// Of a file with several routes one is sent alone, as it is a flight of its
// own that whoever opens the link asked for.
func TestSendOneOfSeveral(t *testing.T) {
	t.Parallel()

	p := New("test")
	testOpen(t, p, "trip.flightplan", []byte(testRoute("", 0, "AB", "BC")))

	for i := range p.flights {
		_, there := sendFlight(t, p, i, Picks{})
		if len(there.flights) != 1 || there.flights[0].Head.From.ID != p.flights[i].Head.From.ID {
			t.Errorf("flight %d of %d", i, len(there.flights))
		}
	}
}

// So is one of a file that has its aircraft whole, as SkyDemon shares it from a
// tablet: as the pilot has it, it would be all of its flights.
func TestSendOneOfSeveralWithAircraft(t *testing.T) {
	t.Parallel()

	text, err := os.ReadFile(exampleDir + exampleFile)
	if err != nil {
		t.Fatal(err)
	}

	craft := regexp.MustCompile(`(?s)<Aircraft .*?</Aircraft>`).Find(text)
	if craft == nil {
		t.Fatal("no aircraft in the example")
	}

	p := New("test")
	testOpen(t, p, "trip.flightplan", []byte(testRoute(string(craft), 0, "AB", "BC")))

	if len(p.flights) != 2 {
		t.Fatalf("%d flights opened", len(p.flights))
	}

	for i := range p.flights {
		said, there := sendFlight(t, p, i, Picks{})
		if !said.WholeAircraft || len(there.flights) != 1 ||
			there.flights[0].Head.From.ID != p.flights[i].Head.From.ID {
			t.Errorf("flight %d: %d flights, %+v", i, len(there.flights), said)
		}
	}
}

// The names SkyDemon's .gpx has of a route's points go along, those every
// page knows by itself don't, and the points are called there as here.
func TestSendNames(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		why   string
		files []string
		names int
	}{
		{"none known", nil, 0},
		{
			"of its .gpx",
			[]string{testGPX(
				over('A', 0, "Alpha", "EDAA"), over('C', 0, "N2 &lt;&amp;&gt; Köln", ""), over('D', 0, "", "ABAMO"),
				over('E', 0, "Mill", ""), over('F', 0, "My field", ""), over('G', 0, "Cola", "COL"),
			)},
			4,
		},
		{"of a .fpl", []string{testFPL(over('C', 0, "ABAMO", "INT"))}, 1},
	} {
		p := namedPlanner(t, true, nil, tc.files)

		_, there := sendFlight(t, p, 0, Picks{})
		if mine, theirs := pointsText(p), pointsText(there); mine != theirs {
			t.Errorf("%s:\n%s\nwant\n%s", tc.why, theirs, mine)
		}

		if names := p.namesToSend(p.files[0].Routes[0]); len(names) != tc.names {
			t.Errorf("%s: %d sent, want %d: %+v", tc.why, len(names), tc.names, names)
		}
	}
}

// The example's own names of its points go along: a page that has only its
// airfields, as any other one does, calls them as the example does.
func TestSendNamesOfExample(t *testing.T) {
	t.Parallel()

	p := openedPlanner(t, opening{Name: exampleFile})

	_, there := sendFlight(t, p, 0, Picks{})

	airports, err := os.ReadFile(exampleDir + "airports.txt")
	if err != nil {
		t.Fatal(err)
	}

	// As the page's own file is: without the other points of the routes.
	own := regexp.MustCompile(`(?m)^[RWV]\t.*\n`).ReplaceAll(airports, nil)

	_, err = there.airports(None{}, own)
	if err != nil {
		t.Fatal(err)
	}

	want := "ECHO: Reporting point\nSGB: Radio aid\nNOVEM: Reporting point"
	if mine, theirs := pointsText(p), pointsText(there); mine != want || theirs != want ||
		there.places.Example || !p.places.Example {
		t.Errorf("sent\n%s\nopened\n%s", mine, theirs)
	}
}

// A SimBrief plan opens as the route made of it, which has its fuel, its
// loads and its points' names.
func TestSendSimBrief(t *testing.T) {
	t.Parallel()

	p := openedPlanner(t, opening{Name: exampleC172})
	openAnswer(t, p)

	said, there := sendFlight(t, p, 0, Picks{})
	if said.WholeAircraft || !there.flights[0].Head.SimulatorOnly {
		t.Errorf("without its aircraft: %+v, %+v", said, there.flights[0].Head)
	}

	picks := Picks{Aircraft: craftNamed(t, p, "D-EYYY").Head.ID}

	said, there = sendFlight(t, p, 0, picks)
	if !said.WholeAircraft || said.Registration != "D-EYYY" {
		t.Errorf("with one: %+v", said)
	}

	if mine, theirs := flownText(t, p, 0, picks), flownText(t, there, 0, Picks{}); mine != theirs {
		t.Errorf("sent %s\nopened %s", mine, theirs)
	}
}

// The codes only a SimBrief plan has of its points go along, too, also those of
// airfields the places read don't have, and of a radio aid like a fix.
func TestSendSimBriefNames(t *testing.T) {
	t.Parallel()

	ofp, err := os.ReadFile("../simbrief/testdata/ofp-ifr.json")
	if err != nil {
		t.Fatal(err)
	}

	p := openedPlanner(t)

	_, err = p.simbriefAnswer(SimBriefAnswerArg{Status: http200}, ofp)
	if err != nil {
		t.Fatal(err)
	}

	_, there := sendFlight(t, p, 0, Picks{})

	points := planOf(t, there, 0, Picks{}).Points

	got := make([]string, 0, len(points))
	for _, point := range points {
		got = append(got, point.ID)
	}

	if want := []string{"KAAA", "BRAVO", "CHRLY", "DELTA", "KBBB"}; !slices.Equal(got, want) {
		t.Errorf("%q, want %q", got, want)
	}
}

// What isn't open any more can't be sent.
func TestSendGone(t *testing.T) {
	t.Parallel()

	_, data, err := New("test").send(FlightArg{Flight: "a"})
	if err == nil || problemOf(err).Code != ProblemGone || data != nil {
		t.Errorf("%d bytes, %v", len(data), err)
	}
}

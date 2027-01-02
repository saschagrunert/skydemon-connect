package webplan

import (
	"archive/zip"
	"bytes"
	"encoding/json/v2"
	"io"
	"os"
	"reflect"
	"regexp"
	"slices"
	"strings"
	"testing"

	"github.com/saschagrunert/skydemon-connect/internal/route"
	"github.com/saschagrunert/skydemon-connect/internal/simbrief"
)

// sendFlight is p's flight at index as picked, opened by another planner that
// has the same places, and what the page says of it.
func sendFlight(t *testing.T, p *Planner, index int, picks Picks) (SentFlight, *Planner) {
	t.Helper()

	id := p.flights[index].Head.ID
	said, there, _ := sendBy(
		t,
		p,
		SendArg{Flight: id, Trip: "", Picks: map[string]Picks{id: picks}},
	)

	return said, there
}

// sendTrip is p's first trip as picked, sent from its flight at index, opened
// by another planner, with what the page says of it and the zip's comment.
func sendTrip(
	t *testing.T, p *Planner, index int, picks map[string]Picks,
) (SentFlight, *Planner, string) {
	t.Helper()

	trip := p.trips[0].Head

	return sendBy(t, p, SendArg{Flight: trip.Flights[index], Trip: trip.ID, Picks: picks})
}

// sendBy is what arg sends, opened as sendFlight does, and the zip's comment.
func sendBy(t *testing.T, p *Planner, arg SendArg) (SentFlight, *Planner, string) {
	t.Helper()

	said, data, err := p.send(arg)
	if err != nil {
		t.Fatal(err)
	}

	there, comment := openZip(t, data, p.places)

	return said, there, comment
}

// openZip is another planner, which has places, with the files of the zip data
// open, and the zip's comment.
func openZip(t *testing.T, data []byte, known *places) (*Planner, string) {
	t.Helper()

	files, err := zip.NewReader(bytes.NewReader(data), int64(len(data)))
	if err != nil {
		t.Fatal(err)
	}

	there := New("test")
	there.places = known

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

	return there, files.Comment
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
			want: SentFlight{Flights: 1, Aboard: aboard, Registrations: []string{"D-EXXX"}, WholeAircraft: true},
		},
		{
			why:   "picked otherwise",
			files: []opening{{Name: exampleFile}, {Name: exampleC172}},
			picks: func(p *Planner) Picks {
				return Picks{Altitude: "6500", Aircraft: craftNamed(t, p, "D-EYYY").Head.ID}
			},
			want: SentFlight{Flights: 1, Aboard: aboard, Registrations: []string{"D-EYYY"}, WholeAircraft: true},
		},
		{
			// Of the flight's other routes only the picked one is told.
			why:   "another route",
			files: []opening{{Name: exampleFile}, {Name: exampleRhine}},
			picks: func(p *Planner) Picks { return Picks{Route: rowsFor(t, p, 0, QuestionRoute, Picks{})[1].ID} },
			want:  SentFlight{Flights: 1, Aboard: aboard, Registrations: []string{"D-EXXX"}, WholeAircraft: true},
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
			if !reflect.DeepEqual(said, tc.want) {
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
	if said.WholeAircraft || !slices.Equal(said.Registrations, []string{"D-EXXX"}) ||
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

	_, data, err := p.send(SendArg{Flight: p.flights[0].Head.ID})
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

		if names := p.namesOfRoute(p.files[0].Routes[0]); len(names) != tc.names {
			t.Errorf("%s: %d sent, want %d: %+v", tc.why, len(names), tc.names, names)
		}
	}
}

// The names of reporting points go along, as another day's page may have them
// otherwise, and a fix stays one for SimBrief, also where a reporting point has
// its name.
func TestSendReportingPoints(t *testing.T) {
	t.Parallel()

	const at = "43.0000\t9.0000\t"

	places := []byte(strings.Replace(reportingPoints, at, at+"\tEDAA", 1))
	fix := planOver(over('D', 0, "ABAMO", route.TypeUnknown))

	for _, tc := range []struct {
		why, file, codes string
		plan             *simbrief.Plan
	}{
		{"the places alone", "", "EDAA      EDBB", nil},
		{"a .fpl", testFPL(over('D', 0, "ABAMO", "INT")), "EDAA  ABAMO    EDBB", nil},
		{"a .gpx and a plan", testGPX(over('D', 0, "ABAMO", "")), "EDAA  ABAMO    EDBB", fix},
	} {
		var files []string
		if tc.file != "" {
			files = []string{tc.file}
		}

		p := namedPlanner(t, true, tc.plan, files)

		_, err := p.airports(None{}, places)
		if err != nil {
			t.Fatal(err)
		}

		_, there := sendFlight(t, p, 0, Picks{})

		// A page of another day, without these.
		_, err = there.airports(None{}, []byte(namedAirports))
		if err != nil {
			t.Fatal(err)
		}

		if mine, theirs := codesText(p), codesText(there); mine != tc.codes || theirs != mine {
			t.Errorf("%s: to SimBrief %q, sent %q, want %q", tc.why, mine, theirs, tc.codes)
		}

		got := pointsText(there)
		if !strings.HasPrefix(got, "N1: Reporting point\nABAMO: Waypoint\n") {
			t.Errorf("%s: sent\n%s", tc.why, got)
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
	if !said.WholeAircraft || !slices.Equal(said.Registrations, []string{"D-EYYY"}) {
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

	_, data, err := New("test").send(SendArg{Flight: "a"})
	if err == nil || problemOf(err).Code != ProblemGone || data != nil {
		t.Errorf("%d bytes, %v", len(data), err)
	}
}

// tripText is what the page shows of p's first trip, for one planner's to be
// compared with another's.
func tripText(t *testing.T, p *Planner, picks map[string]Picks) string {
	t.Helper()

	totals, err := p.trip(TripArg{Trip: p.trips[0].Head.ID, Picks: picks})
	if err != nil {
		t.Fatal(err)
	}

	totals.Trip = ""
	for i := range totals.Flights {
		one := &totals.Flights[i]
		one.Flight, one.After, one.Picks = p.flights[flightIndex(p, one.Flight)].Head.Title, nil, Picks{}
	}

	text, err := json.Marshal(totals)
	if err != nil {
		t.Fatal(err)
	}

	return string(text)
}

// flightIndex is which of p's flights is that of the ID.
func flightIndex(p *Planner, id string) int {
	return slices.IndexFunc(p.flights, func(f *flight) bool { return f.Head.ID == id })
}

// A trip goes as one link, and opens as the same trip as picked, with which of
// its flights to show: in one file where the aircraft is the same.
func TestSendTrip(t *testing.T) {
	t.Parallel()

	there, back := opening{Name: exampleFile}, opening{Name: exampleBack}

	for _, tc := range []struct {
		why   string
		files []opening
		// picks are of the trip's second flight.
		picks         func(p *Planner) Picks
		names         []string
		registrations []string
	}{
		{
			why: "as planned", files: []opening{there, back},
			names: []string{"EDKB-EDFE-EDKB.flightplan"}, registrations: []string{"D-EXXX"},
		},
		{
			why: "picked otherwise", files: []opening{there, back},
			picks: func(*Planner) Picks { return Picks{Altitude: "5500"} },
			names: []string{"EDKB-EDFE-EDKB.flightplan"}, registrations: []string{"D-EXXX"},
		},
		{
			why:   "in another aircraft",
			files: []opening{there, back, {Name: exampleC172}},
			picks: func(p *Planner) Picks { return Picks{Aircraft: craftNamed(t, p, "D-EYYY").Head.ID} },
			names: []string{
				"EDKB-EDFE.flightplan", "EDFE-EDKB D-EYYY.flightplan",
			},
			registrations: []string{"D-EXXX", "D-EYYY"},
		},
	} {
		t.Run(tc.why, func(t *testing.T) {
			t.Parallel()

			p := openedPlanner(t, tc.files...)

			picks := map[string]Picks{}
			if tc.picks != nil {
				picks[p.trips[0].Head.Flights[1]] = tc.picks(p)
			}

			said, other, note := sendTrip(t, p, 1, picks)
			if note != "2" || said.Flights != 2 || !said.WholeAircraft ||
				!slices.Equal(said.Registrations, tc.registrations) {
				t.Errorf("%+v, note %q", said, note)
			}

			var names []string
			for _, f := range other.files {
				names = append(names, f.Head.Name)
			}

			if !slices.Equal(names, tc.names) {
				t.Errorf("files %q", names)
			}

			if mine, theirs := tripText(t, p, picks), tripText(t, other, nil); mine != theirs {
				t.Errorf("sent %s\nopened %s", mine, theirs)
			}
		})
	}
}

// Who is aboard all flights is told once, and each weight of who changes.
func TestSendTripAboard(t *testing.T) {
	t.Parallel()

	p := openedPlanner(t, opening{Name: exampleFile}, opening{
		Name: exampleBack,
		With: []string{`Name="Baggage" Weight="12.00"`, `Name="Baggage" Weight="20.00"`},
	})

	said, _, _ := sendTrip(t, p, 0, nil)

	want := []Load{
		{Name: "Pilot", Kg: 80},
		{Name: "Front Passenger", Kg: 78},
		{Name: "Baggage", Kg: 12},
		{Name: "Baggage", Kg: 20},
	}
	if !slices.Equal(said.Aboard, want) {
		t.Errorf("%+v", said.Aboard)
	}
}

// The flights of a trip sent alone are still only the one.
func TestSendOneOfTrip(t *testing.T) {
	t.Parallel()

	p := openedPlanner(t, opening{Name: exampleFile}, opening{Name: exampleBack})

	said, there := sendFlight(t, p, 1, Picks{})
	if said.Flights != 1 || len(there.flights) != 1 || len(there.trips) != 0 {
		t.Errorf("%+v, %d flights", said, len(there.flights))
	}
}

// A file of a whole trip is sent as it is, so that it is the same where it is
// open: with something picked it is made anew, also where it flies one way
// twice. Each leg stays at its place.
func TestSendTripOfOneFile(t *testing.T) {
	t.Parallel()

	text, err := os.ReadFile(exampleDir + exampleFile)
	if err != nil {
		t.Fatal(err)
	}

	craft := string(regexp.MustCompile(`(?s)<Aircraft .*?</Aircraft>`).Find(text))

	for _, tc := range []struct {
		why   string
		craft string
		lower bool
		legs  []string
		same  bool
	}{
		{"there and back", craft, false, []string{"AB", "BA"}, true},
		{"there, back and there", craft, false, []string{"AB", "BA", "AB"}, true},
		{"picked otherwise", craft, true, []string{"AB", "BA", "AB"}, false},
		{"without the aircraft", "", false, []string{"AB", "BC", "CA", "AB"}, false},
	} {
		t.Run(tc.why, func(t *testing.T) {
			t.Parallel()

			p := New("test")
			mine := testOpen(t, p, "trip.flightplan", []byte(testRoute(tc.craft, 0, tc.legs...)))

			if len(p.trips) != 1 || len(p.trips[0].Stops) != len(tc.legs) {
				t.Fatalf("%d trips", len(p.trips))
			}

			picks := map[string]Picks{}

			if tc.lower {
				lowest := rowsFor(t, p, 0, QuestionAltitude, Picks{})[0].ID
				picks[p.flights[0].Head.ID] = Picks{Altitude: lowest}
			}

			said, there, note := sendTrip(t, p, 1, picks)
			if said.Flights != len(tc.legs) || note != "2" || len(there.files) != 1 {
				t.Fatalf("%+v, %d files, note %q", said, len(there.files), note)
			}

			theirs := there.files[0]
			if theirs.Head.Name != mine.Head.Name || (theirs.Head.ID == mine.Head.ID) != tc.same {
				t.Errorf("opened %+v\nof %+v", theirs.Head, mine.Head)
			}

			if a, b := tripText(t, p, picks), tripText(t, there, nil); a != b {
				t.Errorf("sent %s\nopened %s", a, b)
			}
		})
	}
}

// Trips whose flights aren't of one file, and have no codes, keep the names of
// their files, which are all they are called by.
func TestSendTripWithoutCodes(t *testing.T) {
	t.Parallel()

	p := New("test")
	testOpen(t, p, "out.flightplan", []byte(testRoute("", 0, "AB")))
	testOpen(t, p, "out.json", []byte(testRoute("", 2, "BC")))

	_, there, _ := sendTrip(t, p, 0, nil)

	titles := make([]string, 0, len(there.flights))
	for _, f := range there.flights {
		titles = append(titles, f.Head.Title)
	}

	if want := []string{"out", "out 2"}; !slices.Equal(titles, want) {
		t.Errorf("%q, want %q", titles, want)
	}
}

// A trip that wouldn't open as one is refused, for the page to send the flight
// alone: here as one of its flights is for the simulator only by what is picked.
func TestSendTripRefused(t *testing.T) {
	t.Parallel()

	p := openedPlanner(t, opening{Name: exampleFile}, opening{Name: exampleBack}, opening{
		Name: exampleC172, With: []string{"Cessna 172", "Cessna 172 " + simOnly},
	})
	trip := p.trips[0].Head

	_, _, err := p.send(SendArg{Flight: trip.Flights[0], Trip: trip.ID, Picks: map[string]Picks{
		trip.Flights[1]: {Aircraft: craftNamed(t, p, "D-EYYY").Head.ID},
	}})
	if err == nil || problemOf(err).Code != ProblemChanged {
		t.Errorf("%v", err)
	}

	_, _, err = p.send(SendArg{Flight: "t", Trip: trip.ID})
	if err == nil || problemOf(err).Code != ProblemGone {
		t.Errorf("another flight: %v", err)
	}
}

// So goes a flight with the way back the page made of it, also of a SimBrief
// plan.
func TestSendTripWithWayBack(t *testing.T) {
	t.Parallel()

	for _, tc := range backCases() {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()

			p := openedPlanner(t, tc.file)
			if tc.plan != "" {
				testOpen(t, p, "", simbriefFile(t, tc.plan))
			}

			addBack(t, p, 0, tc.picks)

			said, there, _ := sendTrip(t, p, 0, nil)
			if said.Flights != 2 {
				t.Errorf("%+v", said)
			}

			if len(there.trips) != 1 || len(there.flights) != 2 {
				t.Errorf("%d trips of %d flights", len(there.trips), len(there.flights))
			}
		})
	}
}

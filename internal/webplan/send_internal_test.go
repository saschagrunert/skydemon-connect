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

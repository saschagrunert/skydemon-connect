package webplan

import (
	"errors"
	"fmt"
	"io/fs"
	"reflect"
	"slices"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/flightplan"
	"github.com/saschagrunert/skydemon-connect/internal/route"
	"github.com/saschagrunert/skydemon-connect/internal/simbrief"
)

// testPlace is a place of the tests' routes.
type testPlace struct{ Lat, Lon float64 }

// testRoute is a .flightplan of legs between the places of the letters, a
// degree of latitude apart, each off blocks so many hours after
// testNow, none for a negative one.
func testRoute(aircraft string, hours int, letters ...string) string {
	b := strings.Builder{}
	b.WriteString("<DivelementsFlightPlanner>" + aircraft)

	place := func(letter byte) testPlace { return testPlace{Lat: 40 + float64(letter-'A'), Lon: 9} }

	for i, legs := range letters {
		r := flightplan.Route{
			LevelFt:  3000,
			Selected: i == 0,
		}
		if hours >= 0 {
			r.Departure = time.UnixMilli(testNow).Add(time.Duration(hours) * time.Hour)
		}

		for _, letter := range []byte(legs) {
			r.Points = append(r.Points, route.Point{
				Lat: place(letter).Lat, Lon: place(letter).Lon, Type: route.TypeAerodrome,
			})
		}

		text := string(flightplan.FormatRoutes(&r))
		text = text[strings.Index(text, "<PrimaryRoute"):strings.Index(text, "</DivelementsFlightPlanner>")]

		if i > 0 {
			text = strings.ReplaceAll(text, "PrimaryRoute", "Route")
		}

		b.WriteString(text)
	}

	b.WriteString("</DivelementsFlightPlanner>")

	return b.String()
}

// testFlights are p's flights by the letters of the names testRoutes gave
// their files, each with those of its choices.
func testFlights(p *Planner) string {
	out := make([]string, 0, len(p.flights))

	for _, f := range p.flights {
		routes := make([]string, 0, len(f.Routes))
		for _, r := range f.Routes {
			routes = append(routes, r.File.Head.Name+"."+strconv.Itoa(r.Head.Number))
		}

		out = append(out, strings.Join(routes, "+"))
	}

	return strings.Join(out, " ")
}

// testTrips are p's trips by their flights' first routes, as testFlights has
// them.
func testTrips(p *Planner) string {
	var out []string

	for _, trip := range p.trips {
		var flights []string

		for _, id := range trip.Head.Flights {
			f, err := p.flightOf(id)
			if err != nil {
				return err.Error()
			}

			flights = append(
				flights,
				f.Routes[0].File.Head.Name+"."+strconv.Itoa(f.Routes[0].Head.Number),
			)
		}

		out = append(out, strings.Join(flights, ">"))
	}

	return strings.Join(out, " ")
}

// Routes between the same airfields are one flight, and flights that follow
// each other a trip, of one file or of several.
func TestFlightsAndTrips(t *testing.T) {
	t.Parallel()

	type file struct {
		name  string
		hours int
		legs  []string
	}

	for _, tc := range []struct {
		name           string
		files          []file
		flights, trips string
	}{
		{"one", []file{{"a", -1, []string{"AB"}}}, "a.1", ""},
		{"two ways", []file{{"a", -1, []string{"AB"}}, {"b", -1, []string{"ACB"}}}, "a.1+b.1", ""},
		{
			"there and back",
			[]file{{"a", -1, []string{"AB"}}, {"b", -1, []string{"BA"}}, {"c", -1, []string{"ACB"}}},
			"a.1+c.1 b.1", "a.1>b.1",
		},
		{
			"back first by the file, but not by the time",
			[]file{{"b", 5, []string{"BA"}}, {"a", 2, []string{"AB"}}},
			"b.1 a.1", "a.1>b.1",
		},
		{
			"planned weeks apart",
			[]file{{"b", 500, []string{"BA"}}, {"a", 2, []string{"AB"}}},
			"b.1 a.1", "a.1>b.1",
		},
		{
			"planned at another time of the year",
			[]file{{"b", 1500, []string{"BA"}}, {"a", 2, []string{"AB"}}},
			"b.1 a.1", "b.1>a.1",
		},
		{
			"three in any order",
			[]file{{"c", -1, []string{"CD"}}, {"a", -1, []string{"AB"}}, {"b", -1, []string{"BC"}}},
			"c.1 a.1 b.1", "a.1>b.1>c.1",
		},
		{"a file of a trip", []file{{"a", -1, []string{"AB", "BC", "CA"}}}, "a.1 a.2 a.3", "a.1>a.2>a.3"},
		{
			"a file with a flight twice",
			[]file{{"a", -1, []string{"AB", "BA", "AB"}}},
			"a.1+a.3 a.2", "a.1>a.2>a.1",
		},
		{
			"a file with two ways there, and one back",
			[]file{{"a", -1, []string{"AB", "ACB", "BA"}}},
			"a.1+a.2 a.3", "a.1>a.3",
		},
		{
			"two files there and back",
			[]file{{"a", -1, []string{"AB", "BA"}}, {"b", -1, []string{"ACB", "BCA"}}},
			"a.1+b.1 a.2+b.2", "a.1>a.2",
		},
		{
			"a file of two trips",
			[]file{{"a", -1, []string{"AB", "BC", "DE", "EF"}}},
			"a.1 a.2 a.3 a.4", "a.1>a.2 a.3>a.4",
		},
		{
			"the soonest of two",
			[]file{{"a", 0, []string{"AB"}}, {"c", 9, []string{"BC"}}, {"d", 3, []string{"BD"}}},
			"a.1 c.1 d.1", "a.1>d.1",
		},
		{"circuits", []file{{"a", -1, []string{"ABA"}}, {"b", -1, []string{"ACA"}}}, "a.1+b.1", ""},
		{"apart", []file{{"a", -1, []string{"AB"}}, {"b", -1, []string{"CD"}}}, "a.1 b.1", ""},
	} {
		p := New("dev")
		for _, f := range tc.files {
			testOpen(t, p, f.name, []byte(testRoute("", f.hours, f.legs...)))
		}

		if got := testFlights(p); got != tc.flights {
			t.Errorf("%s: flights %s, want %s", tc.name, got, tc.flights)
		}

		if got := testTrips(p); got != tc.trips {
			t.Errorf("%s: trips %s, want %s", tc.name, got, tc.trips)
		}

		for _, f := range p.files {
			if len(f.Head.Flights) != f.Head.Routes {
				t.Errorf("%s: %s has the flights %v", tc.name, f.Head.Name, f.Head.Flights)
			}
		}
	}
}

// The files may be opened in any order: the same flights with the same
// aircraft come of them.
func TestOpenAnyOrder(t *testing.T) {
	t.Parallel()

	files := append(testFiles(t, routeExt), testFiles(t, aircraftExt)[:2]...)

	outcome := func(order []testFile) string {
		p := New("dev")
		for _, f := range order {
			testOpen(t, p, f.Name, []byte(f.Text))
		}

		var out []string

		for _, f := range p.flights {
			for _, r := range f.Routes {
				out = append(
					out,
					fmt.Sprint(r.Head.ID, *r.Head.Aircraft.ID, *r.Head.Aircraft.From, f.Head.Known,
						r.Route.Performance.Cruise, len(f.Crafts), len(f.Routes)),
				)
			}
		}

		slices.Sort(out)

		return strings.Join(out, "\n")
	}

	want := outcome(files)

	for i := 0; i < len(files); i += 5 {
		order := slices.Concat(files[i:], files[:i])
		if got := outcome(order); got != want {
			t.Errorf("from %s on:\n%s\nwant\n%s", order[0].Name, got, want)
		}

		slices.Reverse(order)

		if got := outcome(order); got != want {
			t.Errorf("back from %s:\n%s\nwant\n%s", order[0].Name, got, want)
		}
	}
}

// A file names its flights in the order of its routes, also where two of
// these are choices of one flight.
func TestFlightsOfFile(t *testing.T) {
	t.Parallel()

	f := testOpen(t, New("dev"), "a", []byte(testRoute("", -1, "AB", "AC", "ADB")))

	ab, ac, adb := f.Head.Flights[0], f.Head.Flights[1], f.Head.Flights[2]
	if len(f.Head.Flights) != 3 || ab != adb || ab == ac {
		t.Errorf("%v", f.Head.Flights)
	}
}

// A route's aircraft is the one in its file, else the newest open file's,
// else the kept one, else one another route holds, and missing without.
func TestAircraftOfRoute(t *testing.T) {
	t.Parallel()

	files := testFiles(t, aircraftExt)
	i := slices.IndexFunc(
		files,
		func(f testFile) bool { return strings.Contains(f.Text, "D-EXXX") },
	)
	text := files[i].Text
	version := func(n string) string { return strings.Replace(text, "<Aircraft ", `<Aircraft Version="`+n+`" `, 1) }
	element := func(n string) string {
		_, rest, _ := strings.Cut(version(n), "<Aircraft")

		return "<Aircraft" + rest
	}

	p := New("dev")
	reference := `<AircraftReference Name="Diamond DA40D" Registration="D-EXXX" />`

	r := testOpen(t, p, "names it", []byte(testRoute(reference, -1, "AB")))

	expect := func(want string, from AircraftFrom, version string) {
		t.Helper()

		head := r.Routes[0].Head.Aircraft
		flight := p.flights[0].Head
		counted := r.Routes[0].Route.Performance != nil

		if head.Name != "Diamond DA40D" || head.Registration != "D-EXXX" {
			t.Errorf("%s: %+v", want, head)
		}

		if want == "" {
			missing := flight.Unknown != nil && *flight.Unknown == UnknownMissing
			if head.ID != nil || head.From != nil || flight.Known || !missing ||
				flight.Planned.Aircraft != "" || counted {
				t.Errorf("without: %+v, %+v", head, flight)
			}

			return
		}

		if head.ID == nil || head.From == nil || *head.From != from {
			t.Fatalf("%s: %+v", want, head)
		}

		if !flight.Known || flight.Unknown != nil || flight.Planned.Aircraft != *head.ID ||
			!counted {
			t.Errorf("%s: %+v", want, flight)
		}

		if !strings.Contains(string(r.Routes[0].Craft.XML), `Version="`+version+`"`) {
			t.Errorf("%s: not version %s", want, version)
		}
	}

	expect("", "", "")

	held := testOpen(t, p, "holds it", []byte(testRoute(element("2"), -1, "CD")))

	expect("of another route", AircraftFromFile, "2")

	if from := *held.Routes[0].Head.Aircraft.From; from != AircraftFromRoute {
		t.Errorf("its own is from %s", from)
	}

	// The kept one before one that is as old as the route it is in.
	_, err := p.restore(RestoreArg{Name: "stored"}, []byte(version("1")))
	if err != nil {
		t.Fatal(err)
	}

	expect("kept", AircraftFromKept, "1")

	testOpen(t, p, "a.aircraft", []byte(version("3")))

	expect("of its file", AircraftFromFile, "3")

	newer := testOpen(t, p, "b.aircraft", []byte(version("4")))

	expect("of its newer file", AircraftFromFile, "4")

	// Each version still open or kept is in the list, but the flight has one of
	// them.
	if n := len(p.listing().Aircraft); n != 3 || len(p.flights[0].Crafts) != 1 {
		t.Errorf("%d aircraft, %d of the flight", n, len(p.flights[0].Crafts))
	}

	_, err = p.closeFile(FileArg{File: newer.Head.ID})
	if err != nil {
		t.Fatal(err)
	}

	expect("kept", AircraftFromKept, "1")

	_, err = p.forget(AircraftArg{Aircraft: p.kept[0].Head.ID})
	if err != nil {
		t.Fatal(err)
	}

	expect("of another route", AircraftFromFile, "2")

	_, err = p.closeFile(FileArg{File: held.Head.ID})
	if err != nil {
		t.Fatal(err)
	}

	expect("", "", "")
}

// A route that names a power its aircraft doesn't have tells which is
// taken, and an aircraft without a cruise why there is no time.
func TestCruiseMissing(t *testing.T) {
	t.Parallel()

	files := testFiles(t, routeExt)
	i := slices.IndexFunc(
		files,
		func(f testFile) bool { return strings.HasPrefix(f.Name, "Kamenz") },
	)

	p := New("dev")
	testFleet(t, p)

	f := testOpen(t, p, files[i].Name, []byte(files[i].Text))
	third := slices.IndexFunc(p.flights, func(o *flight) bool {
		return o.Head.ID == f.Head.Flights[2]
	})

	want := Note{NoteCruise, "The route is planned with the power “99 %”, which the aircraft " +
		"doesn't have: “55 %” is taken instead.", true}

	got := planOf(t, p, third, Picks{Route: f.Routes[2].Head.ID}).Notes
	if !slices.Contains(got, want) {
		t.Errorf("%+v", got)
	}

	p = New("dev")
	testOpen(
		t,
		p,
		"a",
		[]byte(testRoute(`<Aircraft Name="Glider" Registration="D-0000" />`, -1, "AB")),
	)

	if h := p.flights[0].Head; h.Known || h.Unknown == nil || *h.Unknown != UnknownCruise ||
		h.Planned.Aircraft == "" {
		t.Errorf("%+v", h)
	}
}

// What tells routes apart is a point with a name between their ends, one
// the others don't have, a radio aid first.
func TestVia(t *testing.T) {
	t.Parallel()

	p := New("dev")

	_, err := p.airports(None{}, []byte("airports\t2026-12-24\n"+
		"A\tEDAA\tAlpha\t40\t9\t100\nA\tEDBB\tBravo\t41\t9\t200\nA\tEDCC\t\t42\t9\t\nV\tCOL\tCola\t43\t9\t\n"+
		"W\tDELTA\t\t44\t9\t\nW\tN4500E009\t\t45\t9\t\n"))
	if err != nil {
		t.Fatal(err)
	}

	// D is a radio aid, E and F waypoints, G has no name.
	text := func(legs string) []byte {
		out := testRoute("", -1, legs)
		for lat, typ := range map[string]string{"N43": "RadioAid", "N44": "Unknown", "N45": "Unknown", "N46": "Unknown"} {
			out = strings.ReplaceAll(out, `To="`+lat+`0000.00 E0090000.00" ToType="Aerodrome"`,
				`To="`+lat+`0000.00 E0090000.00" ToType="`+typ+`"`)
		}

		return []byte(out)
	}

	for _, tc := range []struct {
		legs, want []string
	}{
		{[]string{"AB"}, []string{""}},
		{[]string{"ACB"}, []string{"EDCC"}},
		{[]string{"AEDB"}, []string{"COL"}},
		{[]string{"AGB", "AFB"}, []string{"none", "none"}},
		{[]string{"ADB", "ADEB", "AB"}, []string{"COL", "DELTA", ""}},
		{[]string{"ACACB"}, []string{"EDCC"}},
		{[]string{"ABA", "ACA", "ACABA"}, []string{"EDBB", "EDCC", "EDCC"}},
	} {
		p.files = nil

		for i, legs := range tc.legs {
			testOpen(t, p, strconv.Itoa(i), text(legs))
		}

		if len(p.flights) != 1 {
			t.Fatalf("%v: %d flights", tc.legs, len(p.flights))
		}

		for i, r := range p.flights[0].Head.Routes {
			got := "none"
			if r.Via != nil {
				got = *r.Via
			}

			if got != tc.want[i] {
				t.Errorf("%v: %s goes via %s, want %s", tc.legs, tc.legs[i], got, tc.want[i])
			}
		}
	}

	if h := p.flights[0].Head; h.Title != "EDAA-EDAA" || h.From.Name != "Alpha" ||
		*h.From.ElevationFt != 100 {
		t.Errorf("%+v", h)
	}
}

// figuresOf are SimBrief's of a plan whose way is the route's.
func figuresOf(minutes *int, trip *float64, onward *int, diversion *float64) SimBriefFigures {
	return SimBriefFigures{
		NM: nil, Procedures: []string{}, Minutes: minutes, Trip: trip,
		AlternateMinutes: onward, Diversion: diversion,
	}
}

// A SimBrief plan's route has SimBrief's time and burn from takeoff to
// landing, and on to the alternate, the burn in the flight's unit by the
// density of its fuel.
func TestSimBriefFigures(t *testing.T) {
	t.Parallel()

	const density = `FuelType="MoDiesel"`

	figures := func(trip, diversion float64) SimBriefFigures {
		return figuresOf(new(45), &trip, new(17), &diversion)
	}

	for name, tc := range map[string]struct {
		craft, with []string
		want        SimBriefFigures
	}{
		"litres":     {nil, nil, figures(13.1, 6)},
		"US gallons": {inGallons(), nil, figures(3.5, 1.6)},
		"pounds":     {inPounds(), nil, figures(24.3, 11)},
		"no density": {
			[]string{density, `FuelType="Electric"`}, nil, figuresOf(new(45), nil, new(17), nil),
		},
		"none": {
			nil,
			[]string{
				`"2670"`, `{}`, `"enroute_burn": "11"`, `"enroute_burn": "0"`,
				`"1020"`, `{}`, `"alternate_burn": "5"`, `"alternate_burn": "0"`,
			},
			figuresOf(nil, nil, nil, nil),
		},
		"no alternate": {
			nil,
			[]string{`"pos_lat": "49.473056"`, `"pos_lat": {}`},
			figuresOf(new(45), new(13.1), nil, nil),
		},
	} {
		p := New("test")
		testOpen(t, p, exampleDA40, exampleText(t, exampleDA40, tc.craft...))
		openAnswer(t, p, tc.with...)

		if got := p.flights[0].Head.Routes[0].SimBrief; got == nil ||
			!reflect.DeepEqual(*got, tc.want) {
			t.Errorf("%s: %+v", name, got)
		}
	}

	p := New("test")
	openAnswer(t, p)

	if got := p.flights[0].Head.Routes[0].SimBrief; got == nil || *got.Minutes != 45 ||
		got.Trip != nil {
		t.Errorf("without the aircraft: %+v", got)
	}

	if got := examplePlanner(t).flights[0].Head.Routes[0].SimBrief; got != nil {
		t.Errorf("SkyDemon's: %+v", got)
	}
}

// SimBrief's plans are flights of their own, the newest first, with
// SimBrief's codes, and never mixed with SkyDemon's routes.
func TestSimBriefFlights(t *testing.T) {
	t.Parallel()

	p := New("dev")
	testFleet(t, p)

	plan := string(simbriefFile(t, "ofp.json"))
	testOpen(t, p, "", []byte(plan))

	first := p.flights[0]
	if h := first.Head; h.Title != "EDDK-EDLN" || !h.SimulatorOnly || !h.From.Coded ||
		h.Routes[0].Source != SourceSimBrief {
		t.Errorf("%+v", h)
	}

	got, out, err := p.skydemon(FlightArg{Flight: first.Head.ID, Picks: Picks{}, Now: testNow})
	if err != nil || got.Same || !got.WholeAircraft || !got.SimulatorOnly ||
		got.Name != "EDDK-EDLN (SimBrief, sim only).flightplan" {
		t.Errorf("%+v, %v", got, err)
	}

	// The same way in SkyDemon.
	testOpen(t, p, "mine.flightplan", out)

	if len(p.flights) != 2 || len(p.trips) != 0 || p.flights[1].Head.SimulatorOnly {
		t.Errorf("%d flights, %d trips", len(p.flights), len(p.trips))
	}

	// Planned anew.
	made := p.files[2].SimBrief.Generated.Unix()

	newer := strings.NewReplacer(strconv.FormatInt(made, 10), strconv.FormatInt(made+60, 10)).
		Replace(plan)
	testOpen(t, p, "", []byte(newer))

	if f := p.flights[0]; len(p.flights) != 2 || len(f.Routes) != 2 ||
		f.Routes[0].File != p.files[len(p.files)-1] {
		t.Errorf("%d flights, the first of %d plans", len(p.flights), len(f.Routes))
	}
}

// What was made for the simulator, a route, one with its aircraft in it or
// the import's file, is never among the choices of the pilot's own flight,
// nor in a trip with that.
func TestSimulatorOnlyApart(t *testing.T) {
	t.Parallel()

	const sim = `<Aircraft Name="DA40 (SimBrief, sim only)" Registration="D-EXXX" />`

	p := New("dev")

	mine := testOpen(t, p, "mine.flightplan", []byte(testRoute("", -1, "AB")))
	testOpen(t, p, "AB (SimBrief, sim only).flightplan", []byte(testRoute("", -1, "ACB")))
	testOpen(t, p, simbrief.FileName, []byte(testRoute("", -1, "ADB")))
	inOne := testOpen(t, p, "in one.flightplan", []byte(testRoute(sim, -1, "AEB")))
	testOpen(t, p, "back (SimBrief, sim only).flightplan", []byte(testRoute("", -1, "BA")))

	// As every version named them, and as they come back from elsewhere.
	for i, name := range []string{
		"SimBrief.flightplan", "SimBrief (1).flightplan", "SimBrief.flightplan.txt",
		"SimBrief.flightplan.xml", "SimBrief EDDK-EDLN.flightplan", "simbrief.flightplan",
	} {
		testOpen(t, p, name, []byte(strings.ReplaceAll(testRoute("", -1, "AFB"), "3000",
			strconv.Itoa(3100+100*i))))
	}

	for _, f := range p.files {
		if f.Head.SimulatorOnly == (f == mine) {
			t.Errorf("%s: %+v", f.Head.Name, f.Head)
		}
	}

	if !inOne.Craft.Head.SimulatorOnly {
		t.Errorf("%+v", inOne.Craft.Head)
	}

	for _, f := range p.flights {
		if f.Head.SimulatorOnly == (f.Routes[0].File == mine) ||
			f.Routes[0].File == mine && len(f.Routes) != 1 {
			t.Errorf("%s has %d routes, for the simulator only: %t", f.Head.Title, len(f.Routes),
				f.Head.SimulatorOnly)
		}
	}

	if got := testTrips(p); strings.Contains(got, "mine") || !strings.Contains(got, ">back") {
		t.Errorf("trips %s", got)
	}
}

// A hangar is a folder to what looks for a route's aircraft in one: the
// first of a name and registration is the one it takes.
func TestHangar(t *testing.T) {
	t.Parallel()

	p := New("dev")
	testFleet(t, p)

	h := hangar(p.crafts())

	for _, name := range []string{"2.aircraft", "00.aircraft", "-1.aircraft", "0", "", "x.aircraft"} {
		if h.craft(name) != nil {
			t.Errorf("%q is there", name)
		}
	}

	all, err := flightplan.AircraftIn(h)
	if err != nil || len(all) != len(h) || all[0].Aircraft != h[0].Plane.Aircraft {
		t.Errorf("%+v, %v", all, err)
	}

	_, err = fs.ReadFile(h, "2.aircraft")
	if !errors.Is(err, fs.ErrNotExist) {
		t.Errorf("a file that isn't there: %v", err)
	}
}

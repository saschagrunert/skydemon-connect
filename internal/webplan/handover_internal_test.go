package webplan

import (
	"bytes"
	"os"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"testing"

	"github.com/saschagrunert/skydemon-connect/internal/flightplan"
	"github.com/saschagrunert/skydemon-connect/internal/route"
)

// testOpen opens a file in p.
func testOpen(tb testing.TB, p *Planner, name string, data []byte) *opened {
	tb.Helper()

	got, err := p.open(OpenArg{Name: name}, data)
	if err != nil {
		tb.Fatalf("%s: %v", name, err)
	}

	f, err := p.fileOf(got.File.ID)
	if err != nil {
		tb.Fatal(err)
	}

	return f
}

// testNow is when the tests' files are opened: a day before Christmas 2026,
// in Unix ms.
const testNow = 1_798_100_000_000

// testFleet opens the example's aircraft.
func testFleet(tb testing.TB, p *Planner) {
	tb.Helper()

	for _, f := range testFiles(tb, aircraftExt)[:2] {
		testOpen(tb, p, f.Name, []byte(f.Text))
	}
}

// tokens are the parts of an XML file that aren't text: comments, CDATA,
// instructions and tags.
var tokens = regexp.MustCompile(
	`(?s)<!--.*?-->|<!\[CDATA\[.*?\]\]>|<\?.*?\?>|<(?:"[^"]*"|'[^']*'|[^"'>])*>`)

// attrs are the attributes of a tag, with the space before each.
var attrs = regexp.MustCompile(
	`(?s)[ \t\r\n]+([^ \t\r\n=]+)[ \t\r\n]*=[ \t\r\n]*(?:"[^"]*"|'[^']*')`,
)

// without is the text of a file without the attributes of the names in the
// tags ok allows, all else as it is, spaces too: what isn't picked, told by
// other means than the planner's own.
func without(text string, ok func(tag string) bool, names ...string) string {
	return tokens.ReplaceAllStringFunc(text, func(tag string) string {
		if strings.HasPrefix(tag, "<!") || strings.HasPrefix(tag, "<?") || !ok(tag) {
			return tag
		}

		return attrs.ReplaceAllStringFunc(tag, func(one string) string {
			name := attrs.FindStringSubmatch(one)[1]
			name = name[strings.Index(name, ":")+1:]

			if slices.Contains(names, name) {
				return ""
			}

			return one
		})
	})
}

// changesOnly is the text of a route's file before and after picked changed
// it, each without what that may have changed: its altitudes, its power and
// its aircraft.
func changesOnly(before, after string, picked *pick) (string, string) {
	number := picked.Route.Route.Number

	if picked.otherCraft() || picked.Route.File.Craft == nil {
		// The aircraft, by itself: put in as it is in its own file.
		aircraft := regexp.MustCompile(`(?s)<Aircraft .*?</Aircraft>|<AircraftReference[^>]*/>`)
		before = aircraft.ReplaceAllString(before, "<craft>")
		after = aircraft.ReplaceAllString(after, "<craft>")
	}

	names := []string{"CruiseProfile"}
	if slices.Contains(picked.Changed, QuestionAltitude) {
		names = append(names, "Level", "LevelChange")
	}

	if picked.otherCraft() || picked.Taken.Loads != nil {
		loads := regexp.MustCompile(`(?s)\s*<LoadingPoint [^>]*>`)
		before = loads.ReplaceAllString(before, "")
		after = loads.ReplaceAllString(after, "")

		names = append(names, "PlannedFuel")
	}

	rest := func(text string) string {
		route := 0

		return without(text, func(tag string) bool {
			if strings.HasPrefix(tag, "<PrimaryRoute") || strings.HasPrefix(tag, "<Route") {
				route++
			}

			return route == number
		}, names...)
	}

	return rest(before), rest(after)
}

// Every file of the tests, in every encoding and with what nothing here
// knows in it, is handed over as it was with nothing picked, and with
// anything picked only that is another: byte for byte, in the file's own
// encoding.
func TestSkyDemonKeepsTheRest(t *testing.T) {
	t.Parallel()

	for _, f := range testFiles(t, routeExt) {
		for name, encode := range encodings() {
			t.Run(f.Name+" in "+name, func(t *testing.T) {
				t.Parallel()

				data := encode(decorated(f.Text))
				p := New("dev")

				testFleet(t, p)

				opened := testOpen(t, p, f.Name, data)
				for _, id := range opened.Head.Flights {
					testKeepsTheRest(t, p, id, name, data)
				}
			})
		}
	}
}

// testKeepsTheRest hands the flight of the ID over as data, its file, has
// it, and with each altitude, power and aircraft of it.
func testKeepsTheRest(t *testing.T, p *Planner, id, encoding string, data []byte) {
	t.Helper()

	got, out, err := p.skydemon(FlightArg{Flight: id, Picks: Picks{}, Now: testNow})
	if err != nil || !got.Same || !bytes.Equal(out, data) {
		t.Fatalf("nothing picked: %+v, %v", got, err)
	}

	f, err := p.flightOf(id)
	if err != nil {
		t.Fatal(err)
	}

	picks := testPicks(f)
	if encoding != "UTF-8" {
		// An altitude, another aircraft, that with another altitude, and loads.
		picks = append(picks[:1:1], picks[len(picks)-3:]...)
	}

	for _, want := range picks {
		picked, err := p.pickOf(id, want, nil)
		if err != nil {
			t.Fatal(err)
		}

		got, out, err := p.skydemon(FlightArg{Flight: id, Picks: want, Now: testNow})
		if err != nil {
			t.Fatalf("%+v: %v", want, err)
		}

		if got.Same != (len(picked.Changed) == 0) || got.Same != bytes.Equal(out, data) {
			t.Fatalf("%+v: same is %v, changed %v", want, got.Same, picked.Changed)
		}

		if got.Same {
			continue
		}

		testAsPicked(t, picked, got, out)

		if picked.Route.File.Head.Routes > 1 {
			// The other routes are left out, see TestSkyDemonOneOfSeveral.
			continue
		}

		before, after := changesOnly(decode(encoding, data), decode(encoding, out), picked)
		if before != after {
			t.Fatalf("%+v: more changed:\n%s\n\nwas\n\n%s", want, after, before)
		}
	}
}

// testPicks are picks of f: each altitude it offers, each power and each
// aircraft by itself, and all three together, and last other loads.
func testPicks(f *flight) []Picks {
	var out []Picks

	for _, c := range f.Crafts {
		levels := comparedLevels(f, f.Routes[0], c)

		for _, ft := range levels {
			out = append(out, Picks{Altitude: strconv.Itoa(ft), Power: "", Route: "", Aircraft: ""})
		}

		for _, cruise := range c.Plane.Cruise {
			out = append(out, Picks{Altitude: "", Power: cruise.Name, Route: "", Aircraft: ""})
		}

		out = append(out, Picks{Altitude: "", Power: "", Route: "", Aircraft: c.Head.ID}, Picks{
			Altitude: strconv.Itoa(levels[0]), Power: c.Plane.Cruise[0].Name, Route: "",
			Aircraft: c.Head.ID,
		})
	}

	return append(out, Picks{Loads: testLoads(f, new(41.5), 65)})
}

// testLevel is an altitude f can be picked at, other than its own.
func testLevel(tb testing.TB, f *flight) int {
	tb.Helper()

	for _, ft := range comparedLevels(f, f.Routes[0], f.Routes[0].Craft) {
		want := Picks{Altitude: strconv.Itoa(ft), Power: "", Route: "", Aircraft: ""}
		if len(f.pick(want).Changed) > 0 {
			return ft
		}
	}

	tb.Fatal("no other altitude")

	return 0
}

// testAsPicked checks that out, read by itself, is the route as picked, and
// that got says so.
func testAsPicked(t *testing.T, picked *pick, got SkyDemonFile, out []byte) {
	t.Helper()

	if !got.WholeAircraft || got.SimulatorOnly {
		t.Errorf("%v: %+v", picked.Changed, got)
	}

	routes, _, err := flightplan.ParseRoutes(bytes.NewReader(out), nil)
	if err != nil || len(routes) != 1 {
		t.Fatalf("%v: %d routes, %v", picked.Changed, len(routes), err)
	}

	r := &routes[0]
	if r.Profile == nil || r.Aircraft != picked.Craft.Plane.Aircraft ||
		r.CruiseProfile != picked.asRoute().CruiseProfile {
		t.Errorf("%v: %+v with %q", picked.Changed, r.Aircraft, r.CruiseProfile)
	}

	for i, p := range r.Points {
		was := &picked.Route.Route.Points[i]

		if p.Lat != was.Lat || p.Lon != was.Lon || p.Type != was.Type {
			t.Errorf("%v: point %d is %+v, was %+v", picked.Changed, i, p, was)
		}

		want, unit := was.LevelFt, unitOf(was)
		if i > 0 && want > 0 {
			want, unit = picked.moved(want, unit)
		}

		if p.LevelFt != want || unitOf(&p) != unit {
			t.Errorf("%v: point %d is at %s, want %s", picked.Changed, i,
				levelText(p.LevelFt, unitOf(&p)), levelText(want, unit))
		}
	}

	want := picked.Route.Route.Loads
	if picked.otherCraft() || picked.Taken.Loads != nil {
		want = picked.Loads
	}

	if !sameLoads(r.Loads, want) {
		t.Errorf("%v: loads %v, want %v", picked.Changed, r.Loads, want)
	}
}

// The version of the aircraft that a route has may lack the power picked,
// which another file's of the same registration has: the route then gets that
// one, or SkyDemon would plan it with another power.
func TestSkyDemonPowerOfAnotherVersion(t *testing.T) {
	t.Parallel()

	const power = "75 %"

	north := string(exampleText(t, exampleNorth))
	from := strings.Index(north, `<CruiseProfile Name="`+power+`"`)
	end := `</CruiseProfile>`
	to := from + strings.Index(north[from:], end) + len(end)

	p := openedPlanner(t, opening{Name: exampleFile})
	testOpen(t, p, exampleNorth, []byte(north[:from]+north[to:]))

	f := p.flights[0]
	if len(f.Routes) != 2 {
		t.Fatalf("%d routes", len(f.Routes))
	}

	_, out, err := p.skydemon(FlightArg{
		Flight: f.Head.ID, Picks: Picks{Route: f.Routes[1].Head.ID, Power: power}, Now: testNow,
	})
	if err != nil {
		t.Fatal(err)
	}

	again := New("dev")
	testOpen(t, again, "again.flightplan", out)

	if got := planOf(t, again, 0, Picks{}); got.Picks.Power != power {
		t.Errorf("planned with %s, notes %+v", got.Picks.Power, got.Notes)
	}
}

// A power's name goes into the file whatever is in it.
func TestSkyDemonPowerName(t *testing.T) {
	t.Parallel()

	const name = `Eco & <"slow">`

	p := openedPlanner(t, opening{Name: exampleFile, With: []string{
		`Name="55 %"`, `Name="` + flightplan.Attr(name) + `"`,
	}})

	_, out, err := p.skydemon(FlightArg{
		Flight: p.flights[0].Head.ID, Picks: Picks{Power: name}, Now: testNow,
	})
	if err != nil {
		t.Fatal(err)
	}

	routes, _, err := flightplan.ParseRoutes(bytes.NewReader(out), nil)
	if err != nil || len(routes) != 1 || routes[0].CruiseProfile != name ||
		routes[0].Performance.CruiseMissing {
		t.Errorf("%+v, %v", routes, err)
	}
}

// An alternate at the route's altitude goes with it where another is picked,
// but one of its own stays, also where the two were the same.
func TestSkyDemonAlternates(t *testing.T) {
	t.Parallel()

	const last = `ToType="Aerodrome" Level="MSL" LevelChange="B" />`

	alternate := func(level string) string {
		return `<Alternate To="N492824.00 E0083051.00" ToType="Aerodrome"` + level + ` />`
	}

	p := openedPlanner(t, opening{Name: exampleFile, With: []string{
		last, last + alternate(` Level="MSL"`) + alternate(` Level="4500"`) +
			alternate(` Level="2500"`) + alternate(``) +
			`<Alternate To="nowhere" Level="4500" />` + alternate(` Level="4500"`),
	}})

	_, out, err := p.skydemon(FlightArg{
		Flight: p.flights[0].Head.ID, Picks: Picks{Altitude: "6500"}, Now: testNow,
	})
	if err != nil {
		t.Fatal(err)
	}

	routes, _, err := flightplan.ParseRoutes(bytes.NewReader(out), nil)
	if err != nil {
		t.Fatal(err)
	}

	levels := make([]int, 0, len(routes[0].Alternates))
	for _, a := range routes[0].Alternates {
		levels = append(levels, a.LevelFt)
	}

	if !slices.Equal(levels, []int{6500, 4500, 2500, 6500, 4500}) {
		t.Errorf("alternates at %v", levels)
	}
}

// One of several routes that is changed is alone in its file, as the one
// that opens, and has what the file had around it.
func TestSkyDemonOneOfSeveral(t *testing.T) {
	t.Parallel()

	const name = "Kamenz - Rothenburg.flightplan"

	files := testFiles(t, routeExt)
	text := files[slices.IndexFunc(files, func(f testFile) bool { return f.Name == name })].Text
	p := New("dev")

	testFleet(t, p)

	f := testOpen(t, p, name, []byte(decorated(text)))
	if len(f.Routes) != 3 {
		t.Fatalf("%d routes", len(f.Routes))
	}

	for i, r := range f.Routes {
		level, own := testLevel(t, p.flights[i]), p.flights[i].placeOf(r)

		got, out, err := p.skydemon(FlightArg{
			Flight: f.Head.Flights[i],
			Picks: Picks{
				Altitude: strconv.Itoa(level),
				Power:    "",
				Route:    "",
				Aircraft: "",
			},
			Now: testNow,
		})
		if err != nil {
			t.Fatal(err)
		}

		name := levelText(level, pickedUnit(p.flights[i].Head.Unit, level))
		if levels, _ := legLevels(p.flights[i], r); !even(levels) {
			name = feetText(own-level) + " lower"
		}

		want := "Kamenz - Rothenburg, route " + strconv.Itoa(i+1) + ", " + name + ".flightplan"

		if got.Name != want || got.Same || got.SimulatorOnly {
			t.Errorf("%+v, want %s", got, want)
		}

		routes, _, err := flightplan.ParseRoutes(bytes.NewReader(out), nil)
		if err != nil || len(routes) != 1 || routes[0].FileRoutes != 1 || !routes[0].Selected ||
			len(
				routes[0].Points,
			) != len(
				r.Route.Points,
			) || routes[0].Points[0].Lat != r.start().Lat {
			t.Errorf("route %d: %+v, %v", i+1, routes, err)
		}

		for _, kept := range []string{
			"<!-- Flug für Jörg -->", `<Station Name="Köln">né &amp; à</Station>`, `<PrimaryRoute Colour="red" `,
			"Alt &#228;", "<!-- after -->", "<!-- weighed -->",
		} {
			if !strings.Contains(string(out), kept) {
				t.Errorf("route %d: no %s in\n%s", i+1, kept, out)
			}
		}
	}
}

// Another route picked is its own file, as it is.
func TestSkyDemonOtherRoute(t *testing.T) {
	t.Parallel()

	p := New("dev")
	files := testFiles(t, routeExt)[:4]

	for _, f := range files {
		testOpen(t, p, f.Name, []byte(f.Text))
	}

	i := slices.IndexFunc(p.flights, func(f *flight) bool { return len(f.Routes) == 3 })
	if i < 0 {
		t.Fatal("no flight of three routes")
	}

	f := p.flights[i]
	for _, r := range f.Routes {
		got, out, err := p.skydemon(FlightArg{
			Flight: f.Head.ID,
			Picks:  Picks{Altitude: "", Power: "", Route: r.Head.ID, Aircraft: ""}, Now: testNow,
		})
		if err != nil || !got.Same || got.Name != r.File.Head.Name ||
			!bytes.Equal(out, r.File.Data) {
			t.Errorf("%s: %+v, %v", r.File.Head.Name, got, err)
		}
	}
}

// Another route of a file of several is alone in the file handed over, but
// for the one the file opens with, which is the pilot's file as it is.
func TestSkyDemonOtherRouteOfFile(t *testing.T) {
	t.Parallel()

	p := New("dev")
	text := testRoute("", -1, "AB", "ACB", "ADB")
	f := testOpen(t, p, "ways.flightplan", []byte(text))

	for i, r := range f.Routes {
		got, out, err := p.skydemon(FlightArg{
			Flight: p.flights[0].Head.ID, Picks: Picks{Route: r.Head.ID},
		})
		if err != nil {
			t.Fatal(err)
		}

		want := "ways.flightplan"
		if i > 0 {
			want = "ways, route " + strconv.Itoa(i+1) + ".flightplan"
		}

		routes, _, err := flightplan.ParseRoutes(bytes.NewReader(out), nil)
		if err != nil {
			t.Fatal(err)
		}

		if got.Same != (i == 0) || got.Name != want || got.Same != bytes.Equal(out, f.Data) ||
			!got.Same && len(routes) != 1 || !routes[0].Selected ||
			!slices.Equal(routes[0].Points, r.Route.Points) {
			t.Errorf("route %d: %+v, %d routes", i+1, got, len(routes))
		}
	}

	// The first of another file is the planned one, and the file opens with
	// the second.
	p = New("dev")
	testOpen(t, p, "first.flightplan", []byte(testRoute("", -1, "AEB")))

	swapped := strings.NewReplacer("<PrimaryRoute", "<Route", "</PrimaryRoute", "</Route",
		"<Route", "<PrimaryRoute", "</Route", "</PrimaryRoute")
	f = testOpen(t, p, "second.flightplan", []byte(swapped.Replace(testRoute("", -1, "ACB", "AB"))))

	for i, same := range []bool{false, true} {
		got, _, err := p.skydemon(FlightArg{
			Flight: p.flights[0].Head.ID, Picks: Picks{Route: f.Routes[i].Head.ID},
		})
		if err != nil || got.Same != same {
			t.Errorf("route %d: %+v, %v", i+1, got, err)
		}
	}
}

// What a file has after its root, e.g. of a longer one it was saved over, is
// no reason to fail, and stays.
func TestSkyDemonAfterTheRoot(t *testing.T) {
	t.Parallel()

	const after = "\n<!-- end -->\n</WeightBalance></PrimaryRoute>\x00"

	p := New("dev")
	f := testOpen(t, p, "a.flightplan", []byte(testRoute("", -1, "AB")+after))
	level := strconv.Itoa(testLevel(t, p.flights[0]))

	_, out, err := p.skydemon(FlightArg{Flight: f.Head.Flights[0], Picks: Picks{Altitude: level}})
	if err != nil || !bytes.HasSuffix(out, []byte(after)) ||
		!bytes.Contains(out, []byte(`Level="`+level+`"`)) {
		t.Errorf("%v:\n%s", err, out)
	}
}

// Without its aircraft a route is handed over with the altitude, and with
// the reference to the aircraft it had.
func TestSkyDemonWithoutAircraft(t *testing.T) {
	t.Parallel()

	const text = `<DivelementsFlightPlanner><AircraftReference Name="Glider" Registration="D-EYYY" />` +
		`<PrimaryRoute Start="N505157.30 E0070833.90" Level="3000" CruiseProfile="Best">` +
		`<RhumbLineRoute To="N504921.60 E0063811.50" Level="MSL" LevelChange="B" />` +
		`<Alternate To="N505157.30 E0070833.90" Level="MSL"/>` +
		`</PrimaryRoute></DivelementsFlightPlanner>`

	p := New("dev")
	f := testOpen(t, p, "local.flightplan", []byte(text))

	if a := f.Routes[0].Head.Aircraft; a.ID != nil || a.From != nil || a.Name != "Glider" ||
		a.Registration != "D-EYYY" {
		t.Errorf("%+v", a)
	}

	level := testLevel(t, p.flights[0])

	got, out, err := p.skydemon(FlightArg{Flight: f.Head.Flights[0], Picks: Picks{
		Altitude: strconv.Itoa(level), Power: "none", Route: "none", Aircraft: "none",
	}, Now: testNow})
	if err != nil || got.WholeAircraft || got.Name != "local, "+feetText(level)+".flightplan" ||
		string(out) != strings.Replace(text, "3000", strconv.Itoa(level), 1) {
		t.Errorf("%+v, %v:\n%s", got, err, out)
	}
}

// An aircraft whose seats have the names of its tanks: what is on them isn't
// fuel, and a route is handed over to it.
func TestSkyDemonSeatsNamedAsTanks(t *testing.T) {
	t.Parallel()

	renamed := []string{
		`Name="Main Fuel Tank"`, `Name="Left"`, `Name="Auxiliary Fuel Tank"`, `Name="Right"`,
		`Name="Row 1 Left"`, `Name="Left"`, `Name="Row 1 Right"`, `Name="Right"`,
	}
	aboard := func(loads []route.Load) (float64, float64) {
		fuel, payload := 0.0, 0.0

		for _, l := range loads {
			if l.Fuel {
				fuel += l.Amount
			} else {
				payload += l.Amount
			}
		}

		return fuel, payload
	}

	p := openedPlanner(t, opening{Name: exampleFile, With: append([]string{
		`Name="Row 1 Left" Weight="0.00"`, `Name="Row 1 Left" Weight="70.00"`,
	}, renamed...)})
	if fuel, payload := aboard(p.flights[0].Routes[0].Route.Loads); fuel != 74 || payload != 240 {
		t.Errorf("%v L and %v kg", fuel, payload)
	}

	p = openedPlanner(t, opening{Name: exampleFile}, opening{
		Name: "Diamond DA40D (D-EXXX).aircraft",
		With: append([]string{`"D-EXXX"`, `"D-EXXA"`}, renamed...),
	})
	f := p.flights[0]
	other := f.Crafts[slices.IndexFunc(f.Crafts, func(c *craft) bool {
		return c.Plane.Registration == "D-EXXA"
	})]

	_, out, err := p.skydemon(FlightArg{Flight: f.Head.ID, Now: testNow, Picks: Picks{
		Altitude: "", Power: "", Route: "", Aircraft: other.Head.ID,
	}})
	if err != nil {
		t.Fatal(err)
	}

	routes, _, err := flightplan.ParseRoutes(bytes.NewReader(out), nil)
	if err != nil {
		t.Fatal(err)
	}

	if fuel, payload := aboard(routes[0].Loads); fuel != 148 || payload != 170 {
		t.Errorf("handed over with %v L and %v kg", fuel, payload)
	}
}

// What is to be written is checked by reading it again: a change that
// isn't as asked, or that has changed more, is none.
func TestSkyDemonChecks(t *testing.T) {
	t.Parallel()

	p := New("dev")
	testFleet(t, p)

	f := testOpen(t, p, "a.flightplan", []byte(testFiles(t, routeExt)[3].Text))
	r := f.Routes[0]
	same := func() *wanted { return &wanted{Route: new(*r.Route), Craft: nil, Alone: false} }

	err := r.compare(f.Data, same())
	if err != nil {
		t.Fatal(err)
	}

	higher := same()
	higher.Route.Points = slices.Clone(higher.Route.Points)
	higher.Route.LevelFt += 1000

	if r.compare(f.Data, higher) == nil {
		t.Error("another altitude isn't missed")
	}

	other := same()
	other.Craft = p.files[0].Craft

	if r.compare(f.Data, other) == nil {
		t.Error("another aircraft isn't missed")
	}

	moved := bytes.Replace(
		f.Data,
		[]byte(`Name="Diamond DA40D"`),
		[]byte(`Name="Diamond DA40E"`),
		1,
	)
	if r.compare(moved, same()) == nil {
		t.Error("another name of the aircraft isn't noticed")
	}

	for _, one := range [][2]string{
		{`Rules="Vfr"`, `Rules="Vfr" X="1"`},
		{`<ReferencedAirfields`, `<!-- new --><ReferencedAirfields`},
		{`<ReferencedAirfields`, `<Other /><ReferencedAirfields`},
	} {
		out := bytes.Replace(f.Data, []byte(one[0]), []byte(one[1]), 1)
		if bytes.Equal(out, f.Data) || r.compare(out, same()) == nil {
			t.Errorf("%s isn't noticed", one[1])
		}
	}

	// A route that can't be written so is told, not handed over.
	far := same()
	far.Route.LevelFt, far.Route.Points = -5, slices.Clone(far.Route.Points)

	_, err = r.rewrite(far)
	if err == nil {
		t.Error("a route below the ground is written")
	}
}

// What SkyDemon's weight and balance has for another aircraft: its places,
// whatever the route had.
func TestChangeLoads(t *testing.T) {
	t.Parallel()

	const start, end = `<DivelementsFlightPlanner><PrimaryRoute Start="N505157.30 E0070833.90" Level="3000" ` +
		`Rules="Vfr"><RhumbLineRoute To="N504921.60 E0063811.50" Level="MSL"/>`,
		`<ReferencedAirfields /></PrimaryRoute></DivelementsFlightPlanner>`

	loads := []route.Load{
		{
			Name:   "Pilot & \"Co\"",
			Amount: 80,
			Fuel:   false,
		},
		{Name: "Fuel Tank", Amount: 113.123, Fuel: true},
	}

	const want = `<LoadingPoint Name="Pilot &amp; &#34;Co&#34;" Weight="80.00" />`

	for _, had := range []string{
		``,
		`<WeightBalance />`,
		`<WeightBalance X="y"/>`,
		`<WeightBalance></WeightBalance>`,
		`<WeightBalance> <!-- none --> </WeightBalance>`,
		`<WeightBalance><LoadingPoint Name="Seat" Weight="1"/><LoadingPoint Name="Tank" Weight="2"/></WeightBalance>`,
		`<WeightBalance><LoadingPoint Name="Seat" Weight="1"/></WeightBalance><WeightBalance>` +
			`<LoadingPoint Name="Tank" Weight="2"/></WeightBalance>`,
		`<WeightBalance><LoadingPoint Name='Pilot &amp; "Co"' Weight="1" X="y"/>` +
			`<LoadingPoint Name="Fuel Tank"/></WeightBalance>`,
	} {
		p := New("dev")
		r := testOpen(t, p, "a.flightplan", []byte(start+had+end)).Routes[0]
		w := &wanted{Route: new(*r.Route), Craft: nil, Alone: false}
		w.Route.Loads = loads

		out, err := r.rewrite(w)
		if err != nil {
			t.Errorf("%s: %v", had, err)

			continue
		}

		if text := string(out); !strings.Contains(text, `PlannedFuel="113.123000"`) ||
			had != "" &&
				strings.Count(text, "<WeightBalance") != strings.Count(had, "<WeightBalance") ||
			strings.Count(text, "<WeightBalance") != strings.Count(text, "</WeightBalance>") ||
			!strings.Contains(text, `Weight="113.123"`) ||
			!strings.Contains(text, want) && !strings.Contains(text, `Weight="80.00" X="y"`) {
			t.Errorf("%s: %s", had, text)
		}
	}
}

// A file's name has what is picked, in the order of the questions.
func TestSkyDemonName(t *testing.T) {
	t.Parallel()

	p := New("dev")
	testFleet(t, p)

	airports, err := os.ReadFile(exampleDir + "airports.txt")
	if err != nil {
		t.Fatal(err)
	}

	_, err = p.airports(None{}, airports)
	if err != nil {
		t.Fatal(err)
	}

	f := testOpen(t, p, "a.flightplan", []byte(testFiles(t, routeExt)[3].Text))

	got, _, err := p.skydemon(FlightArg{Flight: f.Head.Flights[0], Picks: Picks{
		Altitude: "6500", Power: "55 %", Route: "", Aircraft: p.files[0].Craft.Head.ID,
	}, Now: testNow})
	if err != nil {
		t.Fatal(err)
	}

	if want := (SkyDemonFile{
		Name: "EDKB-EDFE 6,500 ft, 55 %, D-EYYY.flightplan", Same: false, WholeAircraft: true,
		SimulatorOnly: false,
	}); got != want {
		t.Errorf("%+v, want %+v", got, want)
	}
}

// An altitude between flight levels is handed over in feet.
func TestSkyDemonBetweenFlightLevels(t *testing.T) {
	t.Parallel()

	p := New("dev")
	text := strings.NewReplacer(`Level="3000"`, `Level="FL65"`, `Level="MSL"`, `Level="6050"`).
		Replace(
			testRoute("", -1, "AB"))

	f := testOpen(t, p, "between", []byte(text))
	level := testLevel(t, p.flights[0])

	_, out, err := p.skydemon(FlightArg{Flight: f.Head.Flights[0], Picks: Picks{
		Altitude: strconv.Itoa(level), Power: "", Route: "", Aircraft: "",
	}, Now: testNow})
	if err != nil || !strings.Contains(string(out), `Level="`+strconv.Itoa(level)+`"`) {
		t.Errorf("%d: %v\n%s", level, err, out)
	}
}

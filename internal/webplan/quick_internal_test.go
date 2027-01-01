package webplan

import (
	"os"
	"slices"
	"strings"
	"testing"
)

// quickPlanner has the example's airports and its two aircraft, the DA40 first.
func quickPlanner(tb testing.TB) *Planner {
	tb.Helper()

	return openedPlanner(tb,
		opening{Name: "Diamond DA40D (D-EXXX).aircraft"}, opening{Name: exampleC172})
}

// openQuick opens the direct line from an airfield to EDFE in p's first aircraft.
func openQuick(tb testing.TB, p *Planner, from string) (*opened, QuickFile) {
	tb.Helper()

	made, data, err := p.quick(QuickArg{
		From: from, To: "EDFE", Aircraft: p.listing().Aircraft[0].ID,
	})
	if err != nil {
		tb.Fatal(err)
	}

	return testOpen(tb, p, made.Name, data), made
}

// A quick flight is any flight, in all of the aircraft and with its usual load,
// but for the note that it isn't planned around airspace.
func TestQuick(t *testing.T) {
	t.Parallel()

	p := quickPlanner(t)
	c := p.listing().Aircraft[0]
	f, made := openQuick(t, p, " edkb")

	if made.Name != "EDKB-EDFE direct.flightplan" ||
		!slices.Equal(made.Terrain, []string{"N40E000.gz"}) {
		t.Errorf("%+v", made)
	}

	flight := p.flights[0]
	r := flight.Head.Routes[0]

	if flight.Head.Title != "EDKB-EDFE" || !flight.Head.Known || !flight.Head.OffersBack ||
		!r.Direct || r.WayBack || r.Rules != RulesVFR || r.OffBlocks != nil || *r.Via != "" ||
		r.NM != 73.8 || f.Craft.Head.ID != c.ID {
		t.Errorf("%+v", flight.Head)
	}

	plan := planOf(t, p, 0, Picks{})
	if plan.Flown.Levels[0] != 3500 || plan.Fuel.From != FuelFromUsual ||
		plan.Notes[0] != (Note{
			Code: NoteDirect, Text: "Direct line: not planned around airspace.", Check: true,
		}) || !slices.Contains(plan.Notes, Note{
		Code: NoteFuel, Text: "Counted with SkyDemon's usual fuel for this aircraft, 148.0 L," +
			" and its usual loads.",
	}) {
		t.Errorf("%v, %s, %+v", plan.Flown.Levels, plan.Fuel.From, plan.Notes)
	}

	// SkyDemon gets it by a name of its own, and without the page's mark.
	for _, tc := range []struct {
		picks Picks
		name  string
	}{
		{Picks{}, "EDKB-EDFE direct.flightplan"},
		{Picks{Altitude: "5500"}, "EDKB-EDFE direct 5,500 ft.flightplan"},
	} {
		got, data, err := p.skydemon(FlightArg{Flight: flight.Head.ID, Picks: tc.picks})
		if err != nil || got.Name != tc.name || got.Same || !got.WholeAircraft ||
			strings.Contains(string(data), "SkyDemonConnect") {
			t.Errorf("%+v, %v", got, err)
		}
	}
}

// It is flown above the ground on its way, once that is read, and with the power
// picked last.
func TestQuickAsFlown(t *testing.T) {
	t.Parallel()

	p := quickPlanner(t)

	_, err := p.takeMine(Mine{Powers: []MyPower{
		{Name: "Diamond DA40D", Registration: "D-EXXX", Power: "75 %"},
	}})
	if err != nil {
		t.Fatal(err)
	}

	_, err = p.readTerrain(None{}, testTerrain(t, onSecond(4600)))
	if err != nil {
		t.Fatal(err)
	}

	f, made := openQuick(t, p, "EDKB")
	if r := f.Parsed[0]; len(made.Terrain) != 0 || r.Points[1].LevelFt != 7500 ||
		r.CruiseProfile != "75 %" {
		t.Errorf("%+v, %+v", made, r)
	}
}

// The way back of a direct line is one too.
func TestQuickBack(t *testing.T) {
	t.Parallel()

	p := quickPlanner(t)
	openQuick(t, p, "EDKB")

	back := addBack(t, p, 0, Picks{})
	if r := back.Head.Routes[0]; !r.Direct || !r.WayBack ||
		back.Routes[0].File.Head.Name != "EDFE-EDKB direct.flightplan" {
		t.Errorf("%+v", back.Head)
	}

	if !slices.ContainsFunc(planOf(t, p, 1, Picks{}).Notes, func(n Note) bool {
		return n.Code == NoteDirect
	}) {
		t.Error("no note")
	}
}

// The way back of a direct line is at the level of its own direction, as the
// same line typed the other way around, and so needs no word on that: but for
// one at another altitude picked, or whose ground isn't read.
func TestQuickBackLevel(t *testing.T) {
	t.Parallel()

	const (
		check   = "Added at the altitudes of the way there: check that they suit this direction."
		noHills = -1
	)

	for _, tc := range []struct {
		why         string
		hillFt      int
		picks       Picks
		there, back int
		note        string
	}{
		{"over flat ground", 0, Picks{}, 3500, 2500, ""},
		{"over a hill", 4600, Picks{}, 7500, 6500, ""},
		{"at another altitude", 4600, Picks{Altitude: "5500"}, 7500, 5500, check},
		{"without the ground", noHills, Picks{}, 3500, 3500, check},
	} {
		p := quickPlanner(t)

		if tc.hillFt != noHills {
			_, err := p.readTerrain(None{}, testTerrain(t, onSecond(tc.hillFt)))
			if err != nil {
				t.Fatal(err)
			}
		}

		there, _ := openQuick(t, p, "EDKB")
		back := addBack(t, p, 0, tc.picks)

		if got := back.Routes[0].Route; there.Parsed[0].Points[1].LevelFt != tc.there ||
			got.Points[1].LevelFt != tc.back || got.LevelFt != tc.back || got.FlightLevel ||
			backNotes(t, back) != tc.note {
			t.Errorf("%s: %d ft there, %d ft back, %q", tc.why, there.Parsed[0].Points[1].LevelFt,
				got.Points[1].LevelFt, backNotes(t, back))
		}

		if tc.note != "" {
			continue
		}

		_, data, err := p.quick(QuickArg{
			From: "EDFE", To: "EDKB", Aircraft: p.listing().Aircraft[0].ID,
		})
		if err != nil {
			t.Fatal(err)
		}

		if f := testOpen(t, New("dev"), "typed.flightplan", data); f.Parsed[0].LevelFt != tc.back {
			t.Errorf("%s: %d ft typed", tc.why, f.Parsed[0].LevelFt)
		}
	}
}

// A direct line keeps an altitude that the pilot picked also where that is
// written into its file, with the mark: as a way back added at it, and as a
// link sent with it. Its way back is at that altitude then, and says so.
func TestQuickBackOfPicked(t *testing.T) {
	t.Parallel()

	const check = "Added at the altitudes of the way there: check that they suit this direction."

	picks := Picks{Altitude: "5500"}

	flat := func() *Planner {
		p := quickPlanner(t)

		_, err := p.readTerrain(None{}, testTerrain(t))
		if err != nil {
			t.Fatal(err)
		}

		openQuick(t, p, "EDKB")

		return p
	}

	p := flat()
	back := addBack(t, p, 0, picks)

	_, there := sendFlight(t, flat(), 0, picks)
	there.ground = p.ground

	for _, tc := range []struct {
		why   string
		p     *Planner
		index int
	}{
		{"the way back of a way back", p, slices.Index(p.flights, back)},
		{"the way back of a link", there, 0},
	} {
		line := tc.p.flights[tc.index].Routes[0]
		if !line.File.Direct || line.Route.Points[1].LevelFt != 5500 {
			t.Fatalf("%s: of %+v", tc.why, line.Route)
		}

		again := addBack(t, tc.p, tc.index, Picks{})
		if got := again.Routes[0].Route; got.Points[1].LevelFt != 5500 || got.LevelFt != 5500 ||
			backNotes(t, again) != check {
			t.Errorf("%s: %d ft, %q", tc.why, got.Points[1].LevelFt, backNotes(t, again))
		}
	}
}

// The pilot's own route of two points, also one at the level of its direction,
// is no direct line: its way back keeps its altitude.
func TestQuickBackOfOwnRoute(t *testing.T) {
	t.Parallel()

	p := quickPlanner(t)

	_, err := p.readTerrain(None{}, testTerrain(t))
	if err != nil {
		t.Fatal(err)
	}

	// Due north, which the rule has at 3,500 ft, and back at 2,500 ft.
	own := strings.ReplaceAll(testRoute("", 0, "KL"), `Level="3000"`, `Level="3500"`)
	testOpen(t, p, "own.flightplan", []byte(own))

	line := p.flights[0].Routes[0]
	if levels, lacks := p.quickLevels(line.Route, 0); levels[0] != 3500 || len(lacks) > 0 ||
		line.Route.Points[1].LevelFt != levels[0] {
		t.Fatalf("%v by the rule, lacking %q, of %+v", levels, lacks, line.Route)
	}

	if got := addBack(t, p, 0, Picks{}).Routes[0].Route; got.Points[1].LevelFt != 3500 {
		t.Errorf("%d ft", got.Points[1].LevelFt)
	}
}

// The way back of a direct line is no higher than the aircraft flown gets.
func TestQuickBackCeiling(t *testing.T) {
	t.Parallel()

	p := quickPlanner(t)

	_, err := p.airports(None{}, []byte("airports\t2026-06-20\n"+
		"A\tLOW\tLow\t50.000\t7.000\t100\t\n"+
		"A\tTOP\tTop\t50.000\t9.000\t14000\t\n"))
	if err != nil {
		t.Fatal(err)
	}

	_, err = p.readTerrain(None{}, testTerrain(t))
	if err != nil {
		t.Fatal(err)
	}

	// It gets to 16,400 ft: the level to the west above that is 16,500 ft.
	made, data, err := p.quick(QuickArg{
		From: "LOW", To: "TOP", Aircraft: p.listing().Aircraft[0].ID,
	})
	if err != nil {
		t.Fatal(err)
	}

	there := testOpen(t, p, made.Name, data)
	back := addBack(t, p, 0, Picks{})

	if got := back.Routes[0].Route; there.Parsed[0].Points[1].LevelFt != 15500 ||
		got.Points[1].LevelFt != 15000 {
		t.Errorf("%d ft there, %d ft back", there.Parsed[0].Points[1].LevelFt,
			got.Points[1].LevelFt)
	}
}

// Who gets a direct line by a link is told of the airspace, too, also of its
// way back.
func TestQuickSent(t *testing.T) {
	t.Parallel()

	p := quickPlanner(t)
	openQuick(t, p, "EDKB")
	addBack(t, p, 0, Picks{})

	for i := range p.flights {
		_, there := sendFlight(t, p, i, Picks{Altitude: "5500"})
		if r := there.flights[0].Head.Routes[0]; !r.Direct || r.WayBack ||
			!slices.ContainsFunc(planOf(t, there, 0, Picks{}).Notes, func(n Note) bool {
				return n.Code == NoteDirect
			}) {
			t.Errorf("%+v", r)
		}
	}
}

// The pilot's own route is the planned one, whichever was opened first, and
// neither takes the place of the other.
func TestQuickBesideRoutes(t *testing.T) {
	t.Parallel()

	for _, isFirst := range []bool{true, false} {
		p := quickPlanner(t)

		if isFirst {
			openQuick(t, p, "EDKB")
		}

		for _, name := range []string{exampleRhine, exampleFile} {
			data, err := os.ReadFile(exampleDir + name)
			if err != nil {
				t.Fatal(err)
			}

			testOpen(t, p, name, data)
		}

		if !isFirst {
			openQuick(t, p, "EDKB")
		}

		routes := p.flights[0].Head.Routes
		if len(p.flights) != 1 || len(routes) != 3 || routes[0].Direct || routes[1].Direct ||
			!routes[2].Direct || routes[0].NM < routes[1].NM {
			t.Errorf("%t: %+v", isFirst, routes)
		}
	}
}

// Another aircraft's takes the place of the one before.
func TestQuickInAnother(t *testing.T) {
	t.Parallel()

	p := quickPlanner(t)
	was, _ := openQuick(t, p, "EDKB")

	made, data, err := p.quick(QuickArg{
		From: "EDKB", To: "EDFE", Aircraft: p.listing().Aircraft[1].ID,
	})
	if err != nil {
		t.Fatal(err)
	}

	got, err := p.open(OpenArg{Name: made.Name}, data)
	if err != nil || got.Replaced == nil || *got.Replaced != was.Head.ID {
		t.Errorf("%+v, %v", got, err)
	}
}

func TestQuickProblems(t *testing.T) {
	t.Parallel()

	p := quickPlanner(t)
	craft := p.listing().Aircraft[0].ID

	for _, tc := range []struct {
		arg  QuickArg
		want ProblemCode
	}{
		{QuickArg{From: "EDKB", To: "EDFE", Aircraft: "a"}, ProblemGone},
		{QuickArg{From: "EDKB", To: "XXXX", Aircraft: craft}, ProblemGone},
		{QuickArg{From: "", To: "EDFE", Aircraft: craft}, ProblemGone},
		// A radio aid is no airfield.
		{QuickArg{From: "SGB", To: "EDFE", Aircraft: craft}, ProblemGone},
		{QuickArg{From: "EDKB", To: "edkb", Aircraft: craft}, ProblemBadCall},
	} {
		_, _, err := p.quick(tc.arg)
		if got := problemOf(err); err == nil || got.Code != tc.want {
			t.Errorf("%+v: %v", tc.arg, err)
		}
	}

	_, _, err := New("dev").quick(QuickArg{From: "EDKB", To: "EDFE"})
	if err == nil {
		t.Error("no problem without airports")
	}
}

func TestQuickEnds(t *testing.T) {
	t.Parallel()

	p := New("dev")

	_, err := p.airports(None{}, []byte("airports\t2026-06-20\n"+
		"A\tSD77\tFar\t-11.230\t-47.166\t1627\t18 1100 earth -20\n"+
		"H\tABC\tRoof\t43.000\t-97.000\t\n"+
		"A\tSD77\tNear\t43.278\t-97.559\t1362\t18 1486  6\n"+
		"A\tABC\tField\t43.500\t-97.500\t1400\t\n"+
		"H\tROOF\tAlone\t44.000\t-97.000\t\n"))
	if err != nil {
		t.Fatal(err)
	}

	nameOf := func(a *Airfield) string {
		if a == nil {
			return "-"
		}

		return a.ID + " " + a.Name
	}

	for _, tc := range []struct{ from, to, want string }{
		{"sd77 ", "abc", "SD77 Near, ABC Field"},
		{"SD77", "", "SD77 Far, -"},
		{"nope", "ROOF", "-, ROOF Alone"},
		{"", "", "-, -"},
	} {
		got, err := p.quickEnds(QuickEndsArg{From: tc.from, To: tc.to})
		if text := nameOf(got.From) + ", " + nameOf(got.To); err != nil || text != tc.want {
			t.Errorf("%s-%s: %s, want %s", tc.from, tc.to, text, tc.want)
		}
	}
}

// The higher of the two airfields counts, wherever the flight begins, and the
// aircraft's ceiling.
func TestQuickLevelOfFields(t *testing.T) {
	t.Parallel()

	p := quickPlanner(t)

	_, err := p.airports(None{}, []byte("airports\t2026-06-20\n"+
		"A\tLOW\tLow\t50.000\t7.000\t100\t\n"+
		"A\tHIGH\tHigh\t50.000\t8.000\t5000\t\n"+
		"A\tTOP\tTop\t50.000\t9.000\t14000\t\n"))
	if err != nil {
		t.Fatal(err)
	}

	// It gets to 16,400 ft.
	craft := p.listing().Aircraft[0].ID

	for _, tc := range []struct {
		from, to string
		want     int
	}{
		// 2,000 ft above the higher one, to the east and to the west.
		{"LOW", "HIGH", 7500},
		{"HIGH", "LOW", 8500},
		// No higher than the aircraft gets, but 1,000 ft above the airfield.
		{"LOW", "TOP", 15500},
		{"TOP", "LOW", 15000},
	} {
		_, data, err := p.quick(QuickArg{From: tc.from, To: tc.to, Aircraft: craft})
		if err != nil {
			t.Fatal(err)
		}

		if f := testOpen(t, New("dev"), "it.flightplan", data); f.Parsed[0].LevelFt != tc.want {
			t.Errorf("%s-%s: %d ft, want %d ft", tc.from, tc.to, f.Parsed[0].LevelFt, tc.want)
		}
	}
}

func TestCruisingLevel(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		track                       float64
		least, lowest, ceiling, out int
	}{
		{128, 2384, 1384, 16400, 3500},
		{308, 2384, 1384, 16400, 2500},
		{0, 2000, 1000, 0, 3500},
		{180, 2000, 1000, 0, 2500},
		{179.9, 3500, 1000, 0, 3500},
		{359.9, 2501, 1000, 0, 4500},
		// The ground is higher than the aircraft gets.
		{90, 12000, 3000, 10000, 9500},
		{270, 12000, 3000, 10000, 8500},
		// No level of the direction is between the airfields and the ceiling.
		{270, 6000, 5000, 6000, 5000},
	} {
		if got := cruisingLevel(tc.track, tc.least, tc.lowest, tc.ceiling); got != tc.out {
			t.Errorf("%+v: %d", tc, got)
		}
	}
}

// What the page made says so for good, and nothing else does.
func TestQuickMark(t *testing.T) {
	t.Parallel()

	route := testRoute("", -1, "AB")

	for text, want := range map[string]bool{
		route:                  false,
		route + markDirectLine: true,
		route + "\n<!-- SkyDemonConnect: way back direct -->": true,
		route + "\n<!-- SkyDemonConnect: way back up -->":     false,
		route + "<!-- mine -->" + markDirectLine:              false,
	} {
		if f := testOpen(t, New("dev"), "it", []byte(text)); f.Direct != want {
			t.Errorf("%s: %t", text, f.Direct)
		}
	}
}

func TestWithoutDips(t *testing.T) {
	t.Parallel()

	for name, tc := range map[string]struct {
		levels []int
		along  []float64
		want   []int
	}{
		"a short one": {
			[]int{5500, 3500, 5500}, []float64{0, 30, 50, 80}, []int{5500, 5500, 5500},
		},
		"a long one": {
			[]int{5500, 3500, 5500}, []float64{0, 30, 51, 80}, []int{5500, 3500, 5500},
		},
		"to the lower of both sides": {
			[]int{9500, 3500, 5500}, []float64{0, 30, 40, 80}, []int{9500, 5500, 5500},
		},
		"of several legs": {
			[]int{7500, 3500, 5500, 3500, 7500},
			[]float64{0, 30, 35, 40, 45, 80},
			[]int{7500, 7500, 7500, 7500, 7500},
		},
		"one in another": {
			[]int{9500, 3500, 5500, 3500, 7500},
			[]float64{0, 30, 35, 40, 45, 80},
			[]int{9500, 7500, 7500, 7500, 7500},
		},
		"in the other direction": {
			[]int{7500, 2500, 7500}, []float64{0, 30, 40, 80}, []int{7500, 6500, 7500},
		},
		"at the start and the end": {
			[]int{3500, 5500, 3500}, []float64{0, 5, 10, 15}, []int{3500, 5500, 3500},
		},
		"none": {[]int{3500}, []float64{0, 5}, []int{3500}},
	} {
		if got := withoutDips(tc.levels, tc.along); !slices.Equal(got, tc.want) {
			t.Errorf("%s: %v", name, got)
		}
	}
}

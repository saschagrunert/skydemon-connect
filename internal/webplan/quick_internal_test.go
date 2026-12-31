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
// but for the note that nobody looked at the airspace.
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
			Code: NoteDirect, Text: "Direct line: airspace isn't checked.", Check: true,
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

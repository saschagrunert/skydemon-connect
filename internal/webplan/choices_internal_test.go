package webplan

import (
	"os"
	"slices"
	"strings"
	"testing"

	"github.com/saschagrunert/skydemon-connect/internal/flightplan"
	"github.com/saschagrunert/skydemon-connect/internal/position"
)

// The example's files, EDKB-EDFE's in the order the page opens them.
const (
	exampleFile  = "EDKB-EDFE.flightplan"
	exampleRhine = "EDKB-EDFE Rhine.flightplan"
	exampleNorth = "EDKB-EDFE north.flightplan"
	exampleBack  = "EDFE-EDKB.flightplan"
)

// opening is a file to open, its content changed by replacements, each a
// text that must be there and the one instead.
type opening struct {
	Name string
	With []string
}

// openedPlanner has the example's airports read and the files open.
func openedPlanner(tb testing.TB, files ...opening) *Planner {
	tb.Helper()

	p := New("test")

	airports, err := os.ReadFile(exampleDir + "airports.txt")
	if err != nil {
		tb.Fatal(err)
	}

	_, err = p.airports(None{}, airports)
	if err != nil {
		tb.Fatal(err)
	}

	for _, f := range files {
		data, err := os.ReadFile(exampleDir + f.Name)
		if err != nil {
			tb.Fatal(err)
		}

		text := string(data)
		for with := range slices.Chunk(f.With, 2) {
			if !strings.Contains(text, with[0]) {
				tb.Fatalf("%s has no %q", f.Name, with[0])
			}

			text = strings.ReplaceAll(text, with[0], with[1])
		}

		_, err = p.openData(f.Name, []byte(text))
		if err != nil {
			tb.Fatalf("%s: %v", f.Name, err)
		}
	}

	return p
}

// examplePlanner has all of the example open.
func examplePlanner(tb testing.TB) *Planner {
	tb.Helper()

	return openedPlanner(tb, opening{Name: exampleFile}, opening{Name: exampleRhine},
		opening{Name: exampleNorth}, opening{Name: exampleBack}, opening{Name: exampleC172})
}

// rowsFor are the rows of a question of p's n-th flight.
func rowsFor(tb testing.TB, p *Planner, n int, q Question, picks Picks) []Choice {
	tb.Helper()

	got, err := p.choices(ChoicesArg{Flight: p.flights[n].Head.ID, Question: q, Picks: picks})
	if err != nil {
		tb.Fatal(err)
	}

	return got.Choices
}

// rowOf is the row of the name.
func rowOf(tb testing.TB, rows []Choice, name string) *Choice {
	tb.Helper()

	for i := range rows {
		if rows[i].Name == name {
			return &rows[i]
		}
	}

	tb.Fatalf("no %q among %d rows", name, len(rows))

	return nil
}

// namesOf are the names of rows, the planned one with a star.
func namesOf(rows []Choice) string {
	out := make([]string, len(rows))
	for i := range rows {
		out[i] = rows[i].Name
		if rows[i].Planned {
			out[i] += "*"
		}
	}

	return strings.Join(out, ", ")
}

func TestQuestions(t *testing.T) {
	t.Parallel()

	p := examplePlanner(t)

	if len(p.flights) != 2 {
		t.Fatalf("%d flights", len(p.flights))
	}

	all := []Question{QuestionAltitude, QuestionPower, QuestionRoute, QuestionAircraft}
	if got := p.flights[0].Head.Questions; !slices.Equal(got, all) {
		t.Errorf("EDKB-EDFE has %v", got)
	}

	if got := p.flights[1].Head.Questions; !slices.Equal(got, []Question{
		QuestionAltitude, QuestionPower, QuestionAircraft,
	}) {
		t.Errorf("EDFE-EDKB has %v", got)
	}

	rhine := rowOf(t, rowsFor(t, p, 0, QuestionRoute, Picks{}), "via KOBLN").ID

	for _, tc := range []struct {
		q     Question
		picks Picks
		want  string
	}{
		{
			QuestionAltitude,
			Picks{},
			"2,500 ft, 3,500 ft, 4,500 ft*, 5,500 ft, 6,500 ft, 7,500 ft",
		},
		{
			QuestionAltitude,
			Picks{Route: rhine},
			"Steps*, 2,500 ft, 3,500 ft, 4,500 ft, 5,500 ft, 6,500 ft, 7,500 ft",
		},
		{QuestionPower, Picks{}, "55 %, 65 %*, 75 %"},
		{QuestionRoute, Picks{}, "via SGB*, via KOBLN, via GIESN"},
		{QuestionAircraft, Picks{}, "D-EXXX*, D-EYYY"},
		// What is picked of the question itself doesn't matter.
		{QuestionPower, Picks{Power: "75 %"}, "55 %, 65 %*, 75 %"},
	} {
		if got := namesOf(rowsFor(t, p, 0, tc.q, tc.picks)); got != tc.want {
			t.Errorf("%s with %+v: %s; want %s", tc.q, tc.picks, got, tc.want)
		}
	}
}

// A flight whose own aircraft isn't here, or has no cruise, can be counted
// with any here that flies, of which none is the planned one: then it has
// all another flight has, but nothing planned to compare with.
func TestAnotherForAMissingAircraft(t *testing.T) {
	t.Parallel()

	const reference = `<AircraftReference Name="Diamond DA40D" Registration="D-EXXX" />`

	text := string(exampleText(t, exampleFile))
	// part is the first element of the name in it.
	part := func(name string) string {
		from, end := strings.Index(text, "<"+name), "</"+name+">"

		return text[from : from+strings.Index(text[from:], end)+len(end)]
	}

	for name, tc := range map[string]struct {
		open    func(p *Planner)
		unknown UnknownWhy
	}{
		"missing": {
			func(p *Planner) {
				testOpen(t, p, exampleFile, []byte(strings.Replace(text, part("Aircraft"),
					reference, 1)))
			}, UnknownMissing,
		},
		"no cruise": {
			func(p *Planner) {
				testOpen(t, p, exampleFile, []byte(strings.Replace(text, part("CruiseProfiles"),
					"", 1)))
			}, UnknownCruise,
		},
		"SimBrief's": {func(p *Planner) { openAnswer(t, p) }, UnknownMissing},
	} {
		p := openedPlanner(t)
		tc.open(p)

		if h := p.flights[0].Head; h.Unknown == nil || *h.Unknown != tc.unknown ||
			!slices.Equal(h.Questions, []Question{QuestionAltitude}) || h.FuelUnit != "L" {
			t.Fatalf("%s, alone: %+v", name, h)
		}

		// One that doesn't fly is none to pick, one that does is.
		testOpen(
			t,
			p,
			"glider.aircraft",
			[]byte(`<Aircraft Name="Glider" Registration="D-0000" />`),
		)
		testOpen(t, p, exampleC172, exampleText(t, exampleC172, inGallons()...))

		h := p.flights[0].Head
		if h.Known || h.Unknown == nil || *h.Unknown != tc.unknown || h.FuelUnit != "USG" ||
			!slices.Equal(h.Questions, []Question{QuestionAltitude, QuestionAircraft}) {
			t.Errorf("%s: %+v", name, h)
		}

		if rows := rowsFor(t, p, 0, QuestionAircraft, Picks{}); namesOf(rows) != "D-EYYY" ||
			rows[0].Minutes == nil {
			t.Errorf("%s: %s", name, namesOf(rows))
		}

		if got := planOf(t, p, 0, Picks{}); got.Flown.Minutes != nil || got.Planned != nil {
			t.Errorf("%s, nothing picked: %+v", name, got.Flown)
		}

		checkCountedWith(t, p, craftNamed(t, p, "D-EYYY").Head.ID)
	}
}

// checkCountedWith checks p's first flight, whose own aircraft isn't known,
// with the example's C172, of the ID.
func checkCountedWith(t *testing.T, p *Planner, id string) {
	t.Helper()

	picks := Picks{Aircraft: id}

	got := planOf(t, p, 0, picks)
	if got.Flown.Minutes == nil || got.Planned != nil || got.Fuel.From != FuelFromUsual ||
		got.Fuel.Tanks != 29.7 || got.Weight == nil || got.Picks.Power != "65 %" ||
		!slices.Contains(got.Changed, QuestionAircraft) {
		t.Errorf("%s: %+v, %+v", id, got, got.Fuel)
	}

	if rows := namesOf(rowsFor(t, p, 0, QuestionPower, picks)); rows != "55 %, 65 %*, 75 %" {
		t.Errorf("powers %s", rows)
	}

	high := Picks{Aircraft: id, Altitude: "6500", Power: "75 %"}
	if row := rowOf(t, rowsFor(t, p, 0, QuestionAltitude, high), "6,500 ft"); row.Minutes == nil ||
		*row.Minutes != *planOf(t, p, 0, high).Flown.Minutes {
		t.Errorf("%+v", row)
	}

	made, out, err := p.skydemon(FlightArg{Flight: p.flights[0].Head.ID, Picks: high, Now: testNow})
	if err != nil || !made.WholeAircraft {
		t.Fatalf("%+v, %v", made, err)
	}

	again := openedPlanner(t)
	testOpen(t, again, made.Name, out)

	if back := planOf(t, again, 0, Picks{}); back.Picks.Power != "75 %" || back.Flown.Top != 6500 ||
		*back.Flown.Minutes != *planOf(t, p, 0, high).Flown.Minutes {
		t.Errorf("handed over: %+v", back.Flown)
	}

	link, err := p.simbriefLink(SimBriefLinkArg{
		Flight: p.flights[0].Head.ID, Picks: high, Now: exampleNow().UnixMilli(),
	})
	if err != nil || !strings.Contains(link.URL, "type=C172&reg=D-EYYY&") ||
		link.Level != "6,500 ft" || !slices.Equal(link.Left, []LeftOut{LeftPower}) {
		t.Errorf("%+v, %v", link, err)
	}
}

// goldenChoice compares the row got with a golden flight of the usable
// fuel.
func goldenChoice(t *testing.T, name string, got *Choice, want *goldenFlight, usable float64) {
	t.Helper()

	type figures struct {
		Minutes, LeftMin, Kt, Top int
		Trip, Left, Usable        float64
		Reached                   bool
		ClimbMin, DescentMin      int
		ToGo                      float64
	}

	figured := figures{
		*got.Minutes,
		*got.LeftMin,
		*got.Kt,
		got.Top,
		*got.Trip,
		*got.Left,
		*got.Usable,
		got.Reached,
		-1,
		got.Descent.Min,
		got.Descent.ToGo,
	}
	should := figures{
		want.Minutes, want.LeftMin, want.Kt, want.Top, want.Trip, want.Left, usable, want.Reached,
		-1, whole(want.Descent[1]), want.Descent[0],
	}

	if got.ClimbEnd != nil {
		figured.ClimbMin = got.ClimbEnd.Min
	}

	if want.ClimbEnd != nil {
		should.ClimbMin = whole(want.ClimbEnd[1])
	}

	if figured != should {
		t.Errorf("%s: %+v, want %+v", name, figured, should)
	}
}

// goldenOpenings are the example's files with the golden figures' fuel at
// the takeoff: without fuel for taxiing, and with one tank of 71 L usable in
// the D-EXXX.
func goldenOpenings() []opening {
	da40 := []string{
		`TaxiFuel="8.000000"`, `TaxiFuel="0"`,
		`<FuelLoadingPoint Name="Auxiliary Fuel Tank" LeverArm="2630.00" LeverArmLat="0.00" ` +
			`DefaultValue="74.00" Capacity="77.00" Unusable="3.00" />`, ``,
	}

	return []opening{
		{Name: exampleFile, With: da40},
		{Name: exampleRhine, With: da40},
		{Name: exampleNorth, With: da40},
		{Name: exampleBack, With: da40},
		{Name: exampleC172, With: []string{`TaxiFuel="5.000000"`, `TaxiFuel="0"`}},
	}
}

// The example's files give the golden figures of their routes, for each
// altitude, power and aircraft there is a golden flight of.
func TestChoicesGolden(t *testing.T) {
	t.Parallel()

	p := openedPlanner(t, goldenOpenings()...)

	for _, tc := range []struct {
		flight        int
		route, golden string
	}{
		{0, "via SGB", "EDKB-EDFE"},
		{0, "via KOBLN", "EDKB-EDFE via KOBLN"},
		{0, "via GIESN", "EDKB-EDFE via GIESN"},
		{1, "", "EDFE-EDKB"},
	} {
		at := slices.IndexFunc(goldens(t), func(r goldenRoute) bool { return r.Name == tc.golden })
		r := goldens(t)[at]
		f := p.flights[tc.flight]
		picks := Picks{}

		if tc.route != "" {
			picks.Route = rowOf(t, rowsFor(t, p, tc.flight, QuestionRoute, Picks{}), tc.route).ID
		}

		for i := range r.Flights {
			want := &r.Flights[i]
			picks.Power, picks.Aircraft = want.Power, ""

			for _, c := range f.Crafts {
				if c.Head.Registration == want.Aircraft {
					picks.Aircraft = c.Head.ID
				}
			}

			rows := rowsFor(t, p, tc.flight, QuestionAltitude, picks)

			j := slices.IndexFunc(
				rows,
				func(c Choice) bool { return slices.Equal(c.Levels, want.Levels) },
			)
			if j < 0 {
				t.Errorf("%s at %v isn't among the choices", tc.golden, want.Levels)

				continue
			}

			goldenChoice(t, tc.golden+" "+rows[j].Name+" "+want.Power+" "+want.Aircraft, &rows[j],
				want, r.Usable[want.Aircraft])
		}
	}
}

// madePoints are the points of a route of legs, due north.
func madePoints(legs []leg) []flightplan.Point {
	points := make([]flightplan.Point, 1, 1+len(legs))
	points[0] = flightplan.Point{Lat: 50, Lon: 8, Aerodrome: true}

	for i, l := range legs {
		points = append(points, flightplan.Point{
			Lat: points[i].Lat + l.NM*position.MetersPerNM/position.LatDistanceM(0, 1),
			Lon: 8, LevelFt: l.LevelFt, LevelAtEnd: l.FromStart,
		})
	}

	return points
}

// madeRoute is a route due north of legs, from 50° north, for the aircraft
// c, with 90 kg of people or baggage on each of its places for them and
// so much in its tanks that usable fuel is left at the takeoff.
func madeRoute(c *craft, legs []leg, usable float64) *planned {
	r := &flightplan.Route{Number: 1, VFR: true, CruiseProfile: cruiseOf(c.Plane, "").Name}
	r.Points = madePoints(legs)

	a := c.Plane
	fuel := usable + a.FuelUnusable + a.Flown.TaxiFuel
	r.Aircraft, r.FuelShown, r.FuelMass = a.Aircraft, a.FuelShown, a.FuelMass

	for i, l := range a.Defaults {
		l.Amount = 90
		if l.Fuel {
			l.Amount = min(fuel, a.Capacities[i])
			fuel -= l.Amount
		}

		r.Loads = append(r.Loads, l)
	}

	return &planned{
		Head: Route{ID: "r"}, File: &opened{Head: OpenFile{Name: "Made.flightplan"}},
		Route: r, Craft: c,
	}
}

// madeFlight is the flight of routes in crafts, the first route's first,
// between fields of the elevations.
func madeFlight(elevations [2]int, crafts []*craft, routes ...*planned) *flight {
	plane := crafts[0].Plane

	f := &flight{
		Head: Flight{
			ID: "f", Unit: LevelFeet, FuelUnit: plane.FuelShown, Known: true,
			Planned: Picks{
				Altitude: AltitudePlanned, Power: routes[0].Route.CruiseProfile,
				Route: routes[0].Head.ID, Aircraft: crafts[0].Head.ID,
			},
			From: Airfield{ElevationFt: &elevations[0]}, To: Airfield{ElevationFt: &elevations[1]},
		},
		Routes: routes,
		Crafts: crafts,
	}
	f.MiddleFt = middleLevel(f, routes[0])

	return f
}

// All golden flights as rows: also those on no route of the example.
func TestChoicesGoldenMade(t *testing.T) {
	t.Parallel()

	crafts := map[string]*craft{
		"D-EXXX": exampleCraft(t, exampleDA40), "D-EYYY": exampleCraft(t, exampleC172),
	}
	for _, c := range crafts {
		// The figures are of what is usable at the takeoff, more than fits
		// into the tanks with fuel for taxiing.
		c.Plane.Flown.TaxiFuel = 0
	}

	for _, r := range goldens(t) {
		for i := range r.Flights {
			want := &r.Flights[i]
			c, usable := crafts[want.Aircraft], r.Usable[want.Aircraft]
			f := madeFlight(r.Elevations, []*craft{c}, madeRoute(c, goldenLegs(&r, want), usable))

			s, err := sumsOf(f.pick(Picks{Power: want.Power}))
			if err != nil {
				t.Fatal(err)
			}

			row := New("test").choiceOf(s)
			goldenChoice(t, r.Name+" "+want.Power+" "+want.Aircraft, &row, want, usable)
		}
	}
}

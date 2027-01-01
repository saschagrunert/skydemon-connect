package webplan

import (
	"os"
	"slices"
	"strings"
	"testing"

	"github.com/saschagrunert/skydemon-connect/internal/flightplan"
)

// sketched are the points of p's n-th flight as picked, and what it takes.
func sketched(tb testing.TB, p *Planner, n int, picks Picks) Sketch {
	tb.Helper()

	out, err := p.sketch(RerouteArg{Flight: p.flights[n].Head.ID, Picks: picks})
	if err != nil {
		tb.Fatal(err)
	}

	return out
}

// foundFirst is the first point found for a text, to put into points.
func foundFirst(tb testing.TB, p *Planner, text string, points []RoutePoint) FoundPoint {
	tb.Helper()

	got, err := p.find(FindPointsArg{Text: text, Points: points})
	if err != nil || len(got.Found) == 0 {
		tb.Fatalf("%s: %+v, %v", text, got, err)
	}

	return got.Found[0]
}

// with are points with the one found for a text put in where it is the least
// way more.
func with(tb testing.TB, p *Planner, text string, points []RoutePoint) []RoutePoint {
	tb.Helper()

	one := foundFirst(tb, p, text, points)

	return slices.Insert(slices.Clone(points), one.At, one.Point)
}

// changeTo opens the n-th flight as picked by points, and gives the changed
// route with its file.
func changeTo(
	tb testing.TB, p *Planner, n int, picks Picks, points []RoutePoint,
) (*planned, string) {
	tb.Helper()

	made, data, err := p.reroute(
		RerouteArg{Flight: p.flights[n].Head.ID, Picks: picks, Points: points})
	if err != nil {
		tb.Fatal(err)
	}

	return testOpen(tb, p, made.Name, data).Routes[0], string(data)
}

// wayText are the points of r as the page calls them.
func wayText(p *Planner, r *planned) string {
	names := p.pointsOf(r)

	out := make([]string, len(names))
	for i := range names {
		out[i] = names[i].ID
	}

	return strings.Join(out, " ")
}

// A changed route is another one of the same flight, beside the one it is of,
// with all else of the pilot's file in it.
func TestReroute(t *testing.T) {
	t.Parallel()

	p := openedPlanner(t, opening{
		Name: exampleFile,
		With: []string{
			`<RhumbLineRoute To="N502703`, `<RhumbLineRoute Own="kept" To="N502703`,
			`<ReferencedAirfields />`, `<ReferencedAirfields /><Newer A="1" />`,
		},
	})

	was := sketched(t, p, 0, Picks{})
	if !was.Same || was.NM != p.flights[0].Head.Routes[0].NM || was.Minutes == nil {
		t.Fatalf("%+v", was)
	}

	// Without SIEGN, with WESTR, and that at another altitude.
	points := with(t, p, "westr", slices.Delete(slices.Clone(was.Points), 1, 2))
	points[2].LevelFt = 5500

	r, text := changeTo(t, p, 0, Picks{}, points)
	f := p.flights[0]

	if got := wayText(p, r); got != "EDKB SGB WESTR NOVEM EDFE" &&
		got != "EDKB WESTR SGB NOVEM EDFE" {
		t.Error(got)
	}

	if levelsText(r.Route) != "4500/5500/4500/4500" {
		t.Error(levelsText(r.Route))
	}

	if len(p.flights) != 1 || len(f.Routes) != 2 || f.Routes[1] != r || !r.Head.Changed ||
		r.Head.Direct || r.Head.WayBack || f.Head.Routes[0].Changed ||
		r.File.Head.Name != "EDKB-EDFE changed.flightplan" || *r.Head.Via == "" {
		t.Errorf("%+v, %s", f.Head, r.File.Head.Name)
	}

	for _, kept := range []string{
		`<RhumbLineRoute Own="kept" To="N502703`, `<Newer A="1" />`, `Registration="D-EXXX"`,
		`<LoadingPoint Name="Front Passenger" Weight="78.00" />`, markChangedRoute,
	} {
		if !strings.Contains(text, kept) {
			t.Errorf("without %s", kept)
		}
	}

	plan := planOf(t, p, 0, Picks{Route: r.Head.ID})
	if plan.Notes[0] != (Note{
		Code: NoteDirect, Text: "Changed here: not planned around airspace.", Check: true,
	}) {
		t.Errorf("%+v", plan.Notes)
	}

	// SkyDemon gets it by a name of its own, and without the page's mark.
	file, data, err := p.skydemon(FlightArg{
		Flight: f.Head.ID, Picks: Picks{Route: r.Head.ID, Altitude: "5500"},
	})
	if err != nil || file.Same || strings.Contains(string(data), "SkyDemonConnect") ||
		!strings.HasPrefix(file.Name, "EDKB-EDFE changed") {
		t.Errorf("%+v, %v", file, err)
	}
}

// What the sketch has is what the page then counts of the changed route.
func TestSketchAsCounted(t *testing.T) {
	t.Parallel()

	p := examplePlanner(t)

	for _, picks := range []Picks{
		{},
		{Altitude: "6500"},
		{Power: "75 %"},
		{Aircraft: craftNamed(t, p, "D-EYYY").Head.ID},
	} {
		was := sketched(t, p, 0, picks)
		points := with(t, p, "GIESN", was.Points)

		now, err := p.sketch(RerouteArg{
			Flight: p.flights[0].Head.ID, Picks: picks, Points: points,
		})
		if err != nil {
			t.Fatal(err)
		}

		r, _ := changeTo(t, p, 0, picks, points)

		picks.Route, picks.Altitude = r.Head.ID, ""
		got := planOf(t, p, 0, picks).Flown

		if now.Same || now.NM != r.Head.NM || *now.Minutes != *got.Minutes ||
			*now.Trip != *got.Trip || now.NM <= was.NM || len(now.Points) != len(points) ||
			now.Points[1].ID == "" {
			t.Errorf("%+v: %+v of %+v", picks, now, got)
		}

		p.files = p.files[:len(p.files)-1]
		p.regroup()
	}
}

// The altitudes are those typed: a leg without one is at that of the leg before.
func TestRerouteLevels(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		name   string
		file   opening
		picks  Picks
		typed  []string
		levels string
	}{
		{"as it is", opening{Name: exampleRhine}, Picks{}, nil, "1500/2500F/2500/3500F/3500"},
		{
			"as picked",
			opening{Name: exampleFile},
			Picks{Altitude: "6500"},
			nil,
			"6500/6500/6500/6500",
		},
		{
			"typed",
			opening{Name: exampleFile},
			Picks{},
			[]string{"2500", "", "FL75", ""},
			"2500/2500/FL75/FL75",
		},
		{
			"none at first",
			opening{Name: exampleFile},
			Picks{},
			[]string{"", "5500", "4500", ""},
			"5500/5500/4500/4500",
		},
		{
			"none at all",
			opening{Name: exampleFile},
			Picks{},
			[]string{"", "", "", ""},
			"4500/4500/4500/4500",
		},
		{
			"a route without", opening{
				Name: exampleFile, With: []string{`Level="4500"`, `Level="0"`},
			}, Picks{}, nil, "0/0/0/0",
		},
		{
			"a route without, typed", opening{
				Name: exampleFile, With: []string{`Level="4500"`, `Level="0"`},
			}, Picks{}, []string{"", "3500", "", ""}, "3500/3500/3500/3500",
		},
		{
			"no whole flight level",
			opening{Name: exampleFile},
			Picks{},
			[]string{"FL5550", "", "", ""},
			"5550/5550/5550/5550",
		},
	} {
		p := openedPlanner(t, tc.file)
		points := sketched(t, p, 0, tc.picks).Points

		for i, text := range tc.typed {
			points[i+1].LevelFt, points[i+1].FlightLevel = flightplan.ParseLevel(text)
			if text == "FL5550" {
				points[i+1].LevelFt, points[i+1].FlightLevel = 5550, true
			}
		}

		r, _ := changeTo(t, p, 0, tc.picks, points)
		if got := levelsText(r.Route); got != tc.levels {
			t.Errorf("%s: %s, not %s", tc.name, got, tc.levels)
		}
	}
}

// One changed once more takes the place of what it was, and the pilot's own one
// changed again is a third.
func TestRerouteAgain(t *testing.T) {
	t.Parallel()

	p := openedPlanner(t, opening{Name: exampleFile})
	own := sketched(t, p, 0, Picks{}).Points

	first, _ := changeTo(t, p, 0, Picks{}, with(t, p, "GIESN", own))
	picks := Picks{Route: first.Head.ID}

	again, _ := changeTo(t, p, 0, picks, with(t, p, "KOBLN", sketched(t, p, 0, picks).Points))
	if f := p.flights[0]; len(f.Routes) != 2 || again.File.Head.Name != first.File.Head.Name ||
		!strings.Contains(wayText(p, again), "GIESN") ||
		!strings.Contains(wayText(p, again), "KOBLN") {
		t.Errorf("%d routes, %s: %s", len(f.Routes), again.File.Head.Name, wayText(p, again))
	}

	// Straight on.
	other, _ := changeTo(t, p, 0, Picks{}, []RoutePoint{own[0], own[len(own)-1]})
	if f := p.flights[0]; len(f.Routes) != 3 || *other.Head.Via != "" ||
		other.File.Head.Name != "EDKB-EDFE changed 2.flightplan" {
		t.Errorf("%d routes, %s", len(f.Routes), other.File.Head.Name)
	}
}

// A quick flight by more points is a changed route, no line any more, and the
// line stays what it is compared with. Its way back is as little looked at.
func TestRerouteQuick(t *testing.T) {
	t.Parallel()

	p := quickPlanner(t)
	openQuick(t, p, "EDKB")

	r, _ := changeTo(t, p, 0, Picks{}, with(t, p, "SGB", sketched(t, p, 0, Picks{}).Points))
	if f := p.flights[0]; f.Routes[1] != r || !r.Head.Changed || r.Head.Direct ||
		r.File.Head.Name != "EDKB-EDFE changed.flightplan" ||
		r.Route.Points[1].LevelFt != f.Routes[0].Route.Points[1].LevelFt {
		t.Errorf("%+v, %s", p.flights[0].Head, r.File.Head.Name)
	}

	back := addBack(t, p, 0, Picks{Route: r.Head.ID})
	if one := back.Head.Routes[0]; !one.Changed || !one.WayBack || one.Direct ||
		back.Routes[0].File.Head.Name != "EDFE-EDKB changed.flightplan" {
		t.Errorf("%+v, %s", one, back.Routes[0].File.Head.Name)
	}

	// Changed, the way back keeps what it was beside it.
	other, _ := changeTo(t, p, 1, Picks{}, with(t, p, "GIESN", sketched(t, p, 1, Picks{}).Points))
	if f := p.flights[1]; len(f.Routes) != 2 ||
		other.File.Head.Name != "EDFE-EDKB changed 2.flightplan" {
		t.Errorf("%d routes, %s", len(f.Routes), other.File.Head.Name)
	}

	// The pilot's own route is the planned one as soon as there is one.
	data, err := os.ReadFile(exampleDir + exampleFile)
	if err != nil {
		t.Fatal(err)
	}

	testOpen(t, p, exampleFile, data)

	if f := p.flights[0]; f.Routes[0].File.Head.Name != exampleFile || len(f.Routes) != 3 {
		t.Errorf("%+v", f.Head)
	}
}

// Who gets a changed route by a link is told that nobody looked at it, too.
func TestRerouteSent(t *testing.T) {
	t.Parallel()

	p := openedPlanner(t, opening{Name: exampleFile})
	r, _ := changeTo(t, p, 0, Picks{}, with(t, p, "GIESN", sketched(t, p, 0, Picks{}).Points))

	_, there := sendFlight(t, p, 0, Picks{Route: r.Head.ID})
	if got := there.flights[0].Head.Routes; len(got) != 1 || !got[0].Changed {
		t.Errorf("%+v", got)
	}
}

// One of a file's several routes is alone in the file of it changed.
func TestRerouteOfSeveral(t *testing.T) {
	t.Parallel()

	p := New("dev")
	testOpen(t, p, "trip.flightplan", []byte(testRoute("", 0, "ABC", "CD")))

	points := sketched(t, p, 1, Picks{}).Points
	points[1].LevelFt = 4500

	r, text := changeTo(t, p, 1, Picks{}, points)
	if len(r.File.Routes) != 1 || levelsText(r.Route) != "4500" ||
		r.File.Head.Name != "trip, route 2 changed.flightplan" ||
		strings.Count(text, "RhumbLineRoute") != 1 {
		t.Errorf("%s: %s", r.File.Head.Name, text)
	}

	// Its name has the word already.
	file, _, err := p.skydemon(FlightArg{
		Flight: p.flights[1].Head.ID, Picks: Picks{Route: r.Head.ID},
	})
	if err != nil || strings.Count(file.Name, "changed") != 1 {
		t.Errorf("%+v, %v", file, err)
	}
}

// What the page never asks for is refused.
func TestRerouteRefused(t *testing.T) {
	t.Parallel()

	p := openedPlanner(t, opening{Name: exampleFile})
	own := sketched(t, p, 0, Picks{}).Points
	last := len(own) - 1
	put := func(one RoutePoint) []RoutePoint { return []RoutePoint{own[0], one, own[last]} }

	for name, points := range map[string][]RoutePoint{
		"one point":         own[:1],
		"another start":     own[1:],
		"another end":       own[:last],
		"twice the same":    {own[0], own[1], own[1], own[last]},
		"none of its own":   put(RoutePoint{Own: new(7)}),
		"below the sea":     put(RoutePoint{Own: new(1), LevelFt: -1}),
		"too high":          put(RoutePoint{Own: new(1), LevelFt: flightplan.MaxLevelFt + 1}),
		"no kind":           put(RoutePoint{Lat: 50, Lon: 8, Kind: "VOR"}),
		"nowhere":           put(RoutePoint{Lat: 95, Lon: 8, Kind: PointWaypoint}),
		"far too many more": slices.Repeat(own, maxPoints),
	} {
		_, _, err := p.reroute(RerouteArg{Flight: p.flights[0].Head.ID, Points: points})
		if got := problemOf(err); err == nil || got.Code != ProblemBadCall {
			t.Errorf("%s: %+v", name, got)
		}

		if name == "far too many more" {
			continue
		}

		_, err = p.sketch(RerouteArg{Flight: p.flights[0].Head.ID, Points: points})
		if err == nil {
			t.Errorf("%s: sketched", name)
		}
	}

	openAnswer(t, p)

	plan := len(p.flights) - 1

	_, _, err := p.reroute(RerouteArg{
		Flight: p.flights[plan].Head.ID, Points: sketched(t, p, plan, Picks{}).Points,
	})
	if got := problemOf(err); err == nil || got.Code != ProblemBadCall {
		t.Errorf("SimBrief's: %+v", got)
	}

	_, err = p.sketch(RerouteArg{Flight: "gone"})
	if got := problemOf(err); err == nil || got.Code != ProblemGone {
		t.Errorf("%+v", got)
	}
}

package webplan

import (
	"fmt"
	"math"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/flightplan"
	"github.com/saschagrunert/skydemon-connect/internal/position"
)

// withPlaces has p know these airports with reports beside the example's: each
// is a code, a latitude and a longitude.
func withPlaces(tb testing.TB, p *Planner, lines ...string) {
	tb.Helper()

	var file strings.Builder

	file.WriteString("airports\t2026-06-20\n")

	slices.SortFunc(lines, func(a, b string) int {
		return strings.Compare(strings.Fields(a)[1], strings.Fields(b)[1])
	})

	for _, line := range lines {
		var (
			code     string
			lat, lon float64
		)

		_, err := fmt.Sscan(line, &code, &lat, &lon)
		if err != nil {
			tb.Fatal(err)
		}

		fmt.Fprintf(&file, "M\t%s\tName of %s\t%.4f\t%.4f\t1966\n", code, code, lat, lon)
	}

	read, err := readPlaces([]byte(file.String()))
	if err != nil {
		tb.Fatal(err)
	}

	p.places = read
}

// onWayText is the weather on the way, e.g. "EDXA 31/4 look", "nil" for none.
func onWayText(plan *Plan) string {
	if plan.OnWay == nil {
		return "nil"
	}

	out := make([]string, len(plan.OnWay.Reports))
	for i := range plan.OnWay.Reports {
		one := &plan.OnWay.Reports[i]
		out[i] = fmt.Sprintf("%s %d/%d %s", one.METAR.Station, one.NM, one.Off, one.Sky.State)
	}

	return strings.Join(out, ", ")
}

// askedBeside are the asks of a plan that are of no airfield of the flight, e.g.
// "metar EDXA way, taf EDXB nearby".
func askedBeside(plan *Plan) string {
	var out []string

	for _, one := range plan.Asks {
		if one.For != ForField {
			out = append(out, string(one.Kind)+" "+one.Station+" "+string(one.For))
		}
	}

	return strings.Join(out, ", ")
}

// checkWay compares the asks of got that are of no figure, and what text has of it.
func checkWay(
	tb testing.TB, got *Plan, text func(*Plan) string, asks, shown string,
) {
	tb.Helper()

	if s := askedBeside(got); s != asks {
		tb.Errorf("asks %q, not %q", s, asks)
	}

	if s := text(got); s != shown {
		tb.Errorf("%q, not %q", s, shown)
	}
}

// Of each stretch the nearest airport is asked for, then the next one, where
// that has none, and what came is against the minima.
func TestOnWay(t *testing.T) {
	t.Parallel()

	p := reportedPlanner(t)
	withPlaces(
		t, p,
		// Of EDKB and of EDFE, whose own weather is shown.
		"EDDK 50.8659 7.1427", "EDDF 50.0268 8.5583",
		// Some 20 NM from EDKB, and about 10 and 13 off the way.
		"EDXA 50.72 7.75", "EDXB 50.76 7.74",
		// A third one of the same stretch is never asked for.
		"EDXC 50.78 7.70",
		// Of the next stretch.
		"EDXD 50.25 8.0",
		// Too far from it.
		"EDXF 51.0 8.1",
	)

	now, off := exampleAt(13, 42), exampleAt(14, 0)

	step := func(asks, shown string) Plan {
		t.Helper()

		got := planAt(t, p, off, now)
		checkWay(t, &got, onWayText, asks, shown)

		return got
	}

	step("metar EDXA way, metar EDXD way", "")
	takeReport(t, p, KindMETAR, "EDXD", "EDXD 201320Z 29006KT CAVOK 15/08 Q1018", now)
	takeReport(t, p, KindMETAR, "EDXA", "", now)
	step("metar EDXB way", "EDXD 44/4 fine")
	takeReport(t, p, KindMETAR, "EDXB", "EDXB 201320Z 29006KT 9999 BKN009 15/12 Q1018", now)

	got := step("", "EDXB 18/13 look, EDXD 44/4 fine")
	if len(got.OnWay.Reports) != 2 {
		t.Fatal(got.OnWay)
	}

	one := got.OnWay.Reports[0]
	// Above the station itself, however high that is.
	if s := skyText(&one.Sky); s != "look 900 10000: ceiling 900 ft (below 1,500 ft for VFR)" {
		t.Error(s)
	}

	if one.METAR.Head != "METAR 13:20Z" || one.METAR.NM != nil ||
		one.METAR.Name != "Name of EDXB" ||
		!strings.Contains(one.METAR.Said, "broken clouds 900"+nbsp+"ft") {
		t.Errorf("%+v", one.METAR)
	}

	// Some 10 minutes after the takeoff.
	if at := time.UnixMilli(one.At).Sub(off); at < 8*time.Minute || at > 20*time.Minute {
		t.Errorf("passed after %v", at)
	}

	// It is where the map has it.
	shown := mapTested(t, p, 1.5)
	x, y := (one.X-shown.World.X)/shown.World.Across, (one.Y-shown.World.Y)/shown.World.Down

	i := slices.IndexFunc(shown.Others, func(one MapField) bool { return one.ID == "EDXB" })
	if i < 0 {
		// EDXA is too near to it on the map.
		i = slices.IndexFunc(shown.Others, func(one MapField) bool { return one.ID == "EDXA" })
	}

	if i < 0 || math.Hypot(shown.Others[i].X-x, shown.Others[i].Y-y) > 0.1 {
		t.Errorf("at %v, %v: %+v", x, y, shown.Others)
	}

	// Once it is old it is asked for again, and shown until that came.
	now = now.Add(metarFresh)

	step("metar EDXB way, metar EDXD way", "EDXB 18/13 look, EDXD 44/4 fine")
}

// A METAR is of now, so it is asked for only where the flight is soon.
func TestOnWayHours(t *testing.T) {
	t.Parallel()

	p := reportedPlanner(t)
	withPlaces(t, p, "EDXA 50.72 7.75")

	off := exampleAt(14, 0)

	for _, tc := range []struct {
		why  string
		now  time.Time
		want string
	}{
		{"too far ahead", off.Add(-metarAhead), "nil"},
		{"soon enough", off.Add(-metarAhead + 30*time.Minute), ""},
		{"just passed", off.Add(30 * time.Minute), ""},
		{"long passed", off.Add(50 * time.Minute), "nil"},
		{"landed long ago", off.Add(3 * time.Hour), "nil"},
	} {
		got := planAt(t, p, off, tc.now)
		if s := onWayText(&got); s != tc.want {
			t.Errorf("%s: %q, not %q", tc.why, s, tc.want)
		}
	}

	still, err := p.plan(FlightArg{Flight: p.flights[0].Head.ID, Now: off.UnixMilli()})
	if err != nil || still.OnWay != nil || len(still.Asks) > 0 {
		t.Errorf("in still air: %+v, %v", still.OnWay, err)
	}
}

// passesOf are those of a way, whose legs are 60 NM long.
func passesOf(points []flightplan.Point, lat, lon float64) []pass {
	way, along := make([]wayPoint, len(points)), make([]float64, len(points))
	for i := range way {
		way[i].Point = points[i]
		along[i] = 60 * float64(i)
	}

	return newTrack(way).passes(lat, lon, along)
}

// On the way back an airport is passed once more, but not where the way turns
// near it.
func TestTrackBack(t *testing.T) {
	t.Parallel()

	way := []flightplan.Point{{Lat: 50, Lon: 7}, {Lat: 51, Lon: 7}, {Lat: 50, Lon: 7}}

	got := passesOf(way, 50.25, 7)
	if len(got) != 2 || math.Abs(got[0].NM-15) > 0.1 || math.Abs(got[1].NM-105) > 0.1 {
		t.Errorf("%+v", got)
	}

	got = passesOf(way, 50.9, 7.1)
	if len(got) != 1 || math.Abs(got[0].NM-54) > 0.1 {
		t.Errorf("near the turn: %+v", got)
	}
}

// The airports asked for are the same whatever the time is, and one that is
// passed is there again for the way back.
func TestStretches(t *testing.T) {
	t.Parallel()

	passed := func(code string, nm, away float64) besides {
		return besides{Code: code, AwayM: away, NM: nm}
	}

	var got []string

	for _, stretch := range stretchesOf([]besides{
		passed("EDXA", 10, 3), passed("EDXB", 20, 2), passed("EDXC", 25, 1), passed("EDXA", 110, 3),
		passed("EDXD", 119, 1),
	}, 120) {
		for i := range stretch {
			got = append(got, stretch[i].Code)
		}
	}

	if s := strings.Join(got, " "); s != "EDXC EDXB EDXD EDXA" {
		t.Error(s)
	}
}

// Where a way is the nearest to a position, also across 180°.
func TestTrack(t *testing.T) {
	t.Parallel()

	type point = flightplan.Point

	const none = -1

	for name, tc := range map[string]struct {
		way      []point
		lat, lon float64
		leg      int
		part, nm float64
	}{
		"north of a leg to the east": {
			[]point{{Lat: 0, Lon: 7}, {Lat: 0, Lon: 9}}, 0.1, 7.5, 0, 0.25, 6,
		},
		"on the second leg": {
			[]point{{Lat: 50, Lon: 7}, {Lat: 50, Lon: 9}, {Lat: 52, Lon: 9}}, 51.5, 9, 1, 0.75, 0,
		},
		"behind the end": {[]point{{Lat: 50, Lon: 7}, {Lat: 51, Lon: 7}}, 51.2, 7, 0, 1, 12},
		"over 180°": {
			[]point{{Lat: 0, Lon: 179}, {Lat: 0, Lon: -179}}, 0.1, -179.5, 0, 0.75, 6,
		},
		"over 180° to the west": {
			[]point{{Lat: 0, Lon: -179}, {Lat: 0, Lon: 179}}, 0.1, -179.5, 0, 0.25, 6,
		},
		"a place without a length": {[]point{{Lat: 0, Lon: 7}, {Lat: 0, Lon: 7}}, 0.1, 7, 0, 0, 6},
		"far off":                  {[]point{{Lat: 0, Lon: 7}, {Lat: 0, Lon: 9}}, 3, 8, none, 0, 0},
		"on the other side of the world": {
			[]point{{Lat: 0, Lon: 7}, {Lat: 0, Lon: 9}}, 0, -172, none, 0, 0,
		},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			got := passesOf(tc.way, tc.lat, tc.lon)
			if tc.leg == none {
				if len(got) > 0 {
					t.Errorf("%+v", got)
				}

				return
			}

			if len(got) != 1 || got[0].Leg != tc.leg || math.Abs(got[0].Part-tc.part) > 0.01 ||
				math.Abs(got[0].AwayM/position.MetersPerNM-tc.nm) > 0.1 {
				t.Errorf("%+v", got)
			}
		})
	}
}

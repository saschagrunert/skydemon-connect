package simfixes_test

import (
	"context"
	"encoding/json"
	"os"
	"slices"
	"strings"
	"sync/atomic"
	"testing"
	"testing/synctest"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/route"
	"github.com/saschagrunert/skydemon-connect/internal/simfixes"
	"github.com/saschagrunert/skydemon-connect/internal/testutil"
	"github.com/saschagrunert/skydemon-connect/internal/throttle"
)

// north is lat, lon moved m metres north.
func north(lat, m float64) float64 { return lat + testutil.MetresNorth(m) }

// namerOf is a namer of a store of fixes, without MSFS, logging to the
// buffer returned.
func namerOf(t *testing.T, fixes ...simfixes.Fix) (*simfixes.Namer, *testutil.Buffer) {
	t.Helper()

	l, out := testutil.Logger()
	s := simfixes.NewStore("", l)

	for kind := range simfixes.Kinds {
		var ofKind []simfixes.Fix

		for _, f := range fixes {
			if f.Kind() == kind {
				ofKind = append(ofKind, f)
			}
		}

		s.Set(kind, ofKind)
	}

	return simfixes.NewNamer(s, nil, l), out
}

// nameOf is the name the sim's fix f gives a point, of code.
func nameOf(f simfixes.Fix, code string) route.Name {
	return route.Name{
		Name: f.Ident(), Ident: f.Ident(), Code: code, From: route.FromSim,
		Fix: route.Fix{Ident: f.Ident(), Lat: f.Lat(), Lon: f.Lon()},
	}
}

// idents are the idents of names, "" for none.
func idents(names []route.Name) []string {
	out := make([]string, len(names))
	for i, n := range names {
		out[i] = n.Ident
	}

	return out
}

// Each type of point is looked for as the route plugin looks for it: a
// radio aid as a VOR or an NDB within a quarter of a mile, any other
// point that isn't an aerodrome nor the pilot's own as a waypoint, a VOR
// or an NDB within a tenth.
func TestNamesByType(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		name  string
		point route.Point
		fix   simfixes.Fix
		want  string
	}{
		{
			"reporting point on a waypoint",
			route.Point{Type: "ReportingPoint"},
			fix(t, simfixes.Waypoint, "TESTA", north(47, 180), 11), "TESTA",
		},
		{
			"reporting point too far",
			route.Point{Type: "ReportingPoint"},
			fix(t, simfixes.Waypoint, "TESTA", north(47, 190), 11), "",
		},
		{
			"unknown on a waypoint",
			route.Point{Type: "Unknown"},
			fix(t, simfixes.Waypoint, "TESTA", north(47, 180), 11), "TESTA",
		},
		{
			"unknown on an NDB",
			route.Point{Type: ""},
			fix(t, simfixes.NDB, "TB", north(47, 100), 11), "TB",
		},
		{
			"radio aid on a VOR",
			route.Point{Type: "RadioAid"},
			fix(t, simfixes.VOR, "TST", north(47, 460), 11), "TST",
		},
		{
			"radio aid too far",
			route.Point{Type: "radioaid"},
			fix(t, simfixes.VOR, "TST", north(47, 465), 11), "",
		},
		{
			"radio aid on a waypoint",
			route.Point{Type: "RadioAid"},
			fix(t, simfixes.Waypoint, "TESTA", 47, 11), "",
		},
		{"town", route.Point{Type: "Town"}, fix(t, simfixes.Waypoint, "TESTA", 47, 11), ""},
		{
			"user waypoint",
			route.Point{Type: "UserWaypoint"},
			fix(t, simfixes.Waypoint, "TESTA", 47, 11), "",
		},
		{
			"aerodrome",
			route.Point{Type: "Aerodrome", Aerodrome: true},
			fix(t, simfixes.VOR, "TST", 47, 11), "",
		},
	} {
		n, _ := namerOf(t, tc.fix)
		p := tc.point
		p.Lat, p.Lon = 47, 11

		// Without whole lists, those looked for are asked for again.
		wantWait := throttle.MinRetry
		if p.Aerodrome || p.Type == "Town" || p.Type == "UserWaypoint" {
			wantWait = 0
		}

		names, wait := n.Names(t.Context(), t.Context(), []route.Point{p})
		if names[0].Ident != tc.want || wait != wantWait {
			t.Errorf("%s: %+v, %v", tc.name, names[0], wait)
		}
	}
}

// Of the fixes within the radius the nearest goes, unless one of a kind
// ranked before it is at most 10 m farther: waypoints, then VORs, then
// NDBs. A point on the fix of the point before has none, as the plugin
// makes it a user waypoint.
func TestNamesRankAndRuns(t *testing.T) {
	t.Parallel()

	n, _ := namerOf(t,
		fix(t, simfixes.Waypoint, "TESTA", north(47, 50), 11),
		fix(t, simfixes.VOR, "TST", north(47, 41), 11),
		fix(t, simfixes.Waypoint, "TESTB", north(48, 60), 11),
		fix(t, simfixes.VOR, "TSU", north(48, 49), 11),
		fix(t, simfixes.NDB, "TC", north(49, 5), 11),
		fix(t, simfixes.VOR, "TSV", north(49, 14), 11),
	)

	points := []route.Point{
		{Lat: 47, Lon: 11, Type: "ReportingPoint"},
		{Lat: 48, Lon: 11, Type: "ReportingPoint"},
		{Lat: 49, Lon: 11, Type: "RadioAid"},
		{Lat: 49, Lon: 11, Type: "RadioAid"},
		{Lat: 49, Lon: 11, Type: "Town"},
		{Lat: 49, Lon: 11, Type: "RadioAid"},
	}

	names := n.Kept(points)

	want := []string{"TESTA", "TSU", "TSV", "", "", "TSV"}
	if got := idents(names); !slices.Equal(got, want) {
		t.Errorf("%q, want %q", got, want)
	}
}

// A name is the fix's ident, in full and short, its code where it is
// one VATSIM takes as an ICAO code: an IFR waypoint's five letters, a
// VOR's or an NDB's two or three, and where the sim has the fix, for the
// GTN's plan.
func TestNamesCodes(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		fix  simfixes.Fix
		code string
	}{
		{fix(t, simfixes.Waypoint, "TESTA", 47, 11), "TESTA"},
		{fix(t, simfixes.Waypoint, "TST", 47, 11), ""},
		{fix(t, simfixes.Waypoint, "TS12A", 47, 11), ""},
		{fix(t, simfixes.VOR, "TST", 47, 11), "TST"},
		{fix(t, simfixes.VOR, "TS1", 47, 11), ""},
		{fix(t, simfixes.NDB, "TS", 47, 11), "TS"},
		{fix(t, simfixes.NDB, "T", 47, 11), ""},
		{fix(t, simfixes.NDB, "TSTA", 47, 11), ""},
		{fix(t, simfixes.Waypoint, "TESTB", north(47, 150), 11), "TESTB"},
	} {
		n, _ := namerOf(t, tc.fix)

		got := n.Kept([]route.Point{{Lat: 47, Lon: 11, Type: "Unknown"}})[0]

		want := route.Name{
			Name: tc.fix.Ident(), Ident: tc.fix.Ident(), Code: tc.code,
			From: route.FromSim, Fix: route.Fix{Ident: tc.fix.Ident(), Lat: tc.fix.Lat(), Lon: 11},
		}
		if got != want {
			t.Errorf("%s: %+v, want %+v", tc.fix.Ident(), got, want)
		}
	}
}

// Each point named is logged, with the fix's region and how far it was,
// once for the same names.
func TestNamesLog(t *testing.T) {
	t.Parallel()

	umveg, ok := simfixes.New(simfixes.Waypoint, "TESTA", "LO", north(47.2, 12), 11.9)
	if !ok {
		t.Fatal("no fix")
	}

	// A VOR as the sim's list gives it, with its frequency, a DME alone,
	// and one of a file, without.
	rdg := fix(t, simfixes.VOR, "RDG", 49, 11)
	rdg.SetSignal(simfixes.SignalNAV|simfixes.SignalDME, 114_700_000)

	dme := fix(t, simfixes.VOR, "DMA", 50, 11)
	dme.SetSignal(simfixes.SignalDME, 112_300_000)

	n, out := namerOf(t, umveg, fix(t, simfixes.VOR, "TST", 48, 11), rdg, dme)
	points := []route.Point{
		{Lat: 47, Lon: 11, Type: "Aerodrome", Aerodrome: true},
		{Lat: 47.2, Lon: 11.9, Type: "ReportingPoint"},
		{Lat: 48, Lon: 11, Type: "RadioAid"},
		{Lat: 49, Lon: 11, Type: "RadioAid"},
		{Lat: 50, Lon: 11, Type: "RadioAid"},
	}

	// Peek, for a route not about to be served, logs nothing, and leaves
	// the lines logged last as they were.
	if names := n.Peek(points); names[1].Ident != "TESTA" || out.String() != "" {
		t.Errorf("peeked %+v, logged %q", names, out.String())
	}

	n.Kept(points)
	n.Peek(points[:2])
	n.Names(t.Context(), t.Context(), points)

	want := `route: point 2 (ReportingPoint) is the sim's waypoint "TESTA" (LO), 12 m away
route: point 3 (RadioAid) is the sim's VOR "TST" (XX), 0 m away
route: point 4 (RadioAid) is the sim's VOR "RDG" (XX), 114.70 MHz, 0 m away
route: point 5 (RadioAid) is the sim's DME "DMA" (XX), 112.30 MHz, 0 m away
route: names of 4 of 5 points from the sim's waypoints, VORs and NDBs
`
	if out.String() != want {
		t.Errorf("log %q, want %q", out.String(), want)
	}
}

// The same names are logged anew once the sim's own lists say more of a
// fix than the lists kept, which keep no VOR's signal nor frequency, and
// once only.
func TestNamesLogSimsAfterKept(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()
	setWhole(t, simfixes.NewStore(dir, testutil.Log(t)), wholeVORs(t))

	l, out := testutil.Logger()
	s := simfixes.NewStore(dir, testutil.Log(t))
	n := simfixes.NewNamer(s, nil, l)
	points := []route.Point{{Lat: 47, Lon: 11, Type: "RadioAid"}}

	n.Kept(points)

	tst := fix(t, simfixes.VOR, "TST", 47, 11)
	tst.SetSignal(simfixes.SignalDME, 114_700_000)
	setWhole(t, s, append(vors(t, 999), tst))

	for range 2 {
		n.Names(t.Context(), t.Context(), points)
	}

	want := `route: point 1 (RadioAid) is the sim's VOR "TST" (XX), 0 m away
route: names of 1 of 1 points from the sim's waypoints, VORs and NDBs
route: point 1 (RadioAid) is the sim's DME "TST" (XX), 114.70 MHz, 0 m away
route: names of 1 of 1 points from the sim's waypoints, VORs and NDBs
`
	if out.String() != want {
		t.Errorf("log %q, want %q", out.String(), want)
	}
}

// Without the sim's lists there are no names, which is logged once,
// and without MSFS they are answered at once; a route of points looked
// up in nothing waits for nothing.
func TestNamesWithoutLists(t *testing.T) {
	t.Parallel()

	l, out := testutil.Logger()
	n := simfixes.NewNamer(simfixes.NewStore("", l), func() bool { return false }, l)
	points := []route.Point{{Lat: 47, Lon: 11, Type: "ReportingPoint"}}

	synctest.Test(t, func(t *testing.T) {
		start := time.Now()

		for range 2 {
			names, wait := n.Names(t.Context(), t.Context(), points)
			if names[0] != (route.Name{}) || wait != throttle.MinRetry {
				t.Errorf("%+v, %v", names, wait)
			}
		}

		if waited := time.Since(start); waited != 0 {
			t.Errorf("waited %v without MSFS", waited)
		}
	})

	if got := strings.Count(out.String(), "MSFS hasn't given them yet"); got != 1 {
		t.Errorf("logged %d times: %q", got, out.String())
	}

	towns := []route.Point{{Lat: 47, Lon: 11, Type: "Town"}}
	if names, wait := n.Names(t.Context(), t.Context(), towns); len(names) != 1 || wait != 0 {
		t.Errorf("towns: %+v, %v", names, wait)
	}

	if names := n.Kept(towns); len(names) != 1 || names[0] != (route.Name{}) {
		t.Errorf("towns kept: %+v", names)
	}

	if near := n.Near(points); len(near) != 1 || near[0] != "" {
		t.Errorf("near %q", near)
	}
}

// wholeVORs is a whole world's list of VORs, TST at 47° N 11° E among
// them.
func wholeVORs(t *testing.T) []simfixes.Fix {
	t.Helper()

	return append(vors(t, 999), fix(t, simfixes.VOR, "TST", 47, 11))
}

// wholeWaypoints is a whole world's list of waypoints, far from the
// tests' points.
func wholeWaypoints(t *testing.T) []simfixes.Fix {
	t.Helper()

	out := make([]simfixes.Fix, 20000)
	for i := range out {
		out[i] = fix(t, simfixes.Waypoint, "W", 40, -100+0.001*float64(i))
	}

	return out
}

// Whole lists kept from an earlier session name the points at once, but
// only until this MSFS session's own whole lists came, which may differ,
// e.g. after an update of its data that left a fix out: those name the
// points anew, also where MSFS started after they were named. Once the
// session ended, the next one's name them anew.
func TestNamesKeptLists(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()
	l := testutil.Log(t)

	earlier := simfixes.NewStore(dir, l)
	setWhole(t, earlier, wholeVORs(t))

	points := []route.Point{{Lat: 47, Lon: 11, Type: "RadioAid"}}

	synctest.Test(t, func(t *testing.T) {
		start := time.Now()

		var connected atomic.Bool

		s := simfixes.NewStore(dir, l)
		n := simfixes.NewNamer(s, connected.Load, l)
		n.SetWait(time.Hour)

		check := func(what, want string, wantWait time.Duration) {
			t.Helper()

			names, wait := n.Names(t.Context(), t.Context(), points)
			if names[0].Ident != want || wait != wantWait {
				t.Errorf("%s: %+v, %v", what, names, wait)
			}
		}

		check("without MSFS", "TST", throttle.MinRetry)

		connected.Store(true)
		check("with MSFS", "TST", throttle.MinRetry)

		if waited := time.Since(start); waited != 0 {
			t.Errorf("waited %v with lists kept", waited)
		}

		// MSFS's own, without TST.
		setWhole(t, s, vors(t, 1000))
		check("MSFS's", "", 0)

		// The next session's, with TST again.
		s.Ended()
		check("the next session's to come", "", throttle.MinRetry)

		connected.Store(false)
		check("the next session's to come, without MSFS", "", throttle.MinRetry)

		setWhole(t, s, wholeVORs(t))
		check("the next session's", "TST", 0)
	})
}

// setWhole sets whole lists of s: vors, and NDBs and waypoints far off.
func setWhole(t *testing.T, s *simfixes.Store, vors []simfixes.Fix) {
	t.Helper()

	s.Set(simfixes.VOR, vors)
	s.Set(simfixes.NDB, ndbs(t, 1000))
	s.Set(simfixes.Waypoint, wholeWaypoints(t))
}

// A waypoint at a VOR or NDB of its ident, as the sim has at each, is
// left out, and logged: the VOR or NDB is the point, by a code, and a
// point on it after another on it has no name.
func TestNamesTwins(t *testing.T) {
	t.Parallel()

	tsv, tc, testa := fix(t, simfixes.VOR, "TSV", 47, 11), fix(t, simfixes.NDB, "TC", 48, 11),
		fix(t, simfixes.Waypoint, "TESTA", north(49, 3), 11)

	n, out := namerOf(t,
		fix(t, simfixes.Waypoint, "TSV", north(47, 3), 11),
		tsv,
		fix(t, simfixes.Waypoint, "TC", north(48, 2), 11),
		tc,
		// Another ident on a VOR is no twin.
		testa,
		fix(t, simfixes.VOR, "TSW", 49, 11),
	)

	names := n.Kept([]route.Point{
		{Lat: north(47, 5), Lon: 11, Type: "ReportingPoint"},
		{Lat: 47, Lon: 11, Type: "Town"},
		{Lat: 47, Lon: 11, Type: "RadioAid"},
		{Lat: 47, Lon: 11, Type: "Unknown"},
		{Lat: north(48, 2), Lon: 11, Type: "Unknown"},
		{Lat: north(49, 3), Lon: 11, Type: "ReportingPoint"},
	})

	want := []route.Name{
		nameOf(tsv, "TSV"),
		{},
		nameOf(tsv, "TSV"),
		{},
		nameOf(tc, "TC"),
		nameOf(testa, "TESTA"),
	}
	if !slices.Equal(names, want) {
		t.Errorf("%+v\nwant %+v", names, want)
	}

	for _, line := range []string{
		`route: point 1 (ReportingPoint): the sim's waypoint "TSV" is the twin of its VOR or ` +
			"NDB, left out\n",
		`route: point 4 (Unknown): the sim's waypoint "TSV" is the twin`,
		`route: point 5 (Unknown): the sim's waypoint "TC" is the twin`,
	} {
		if !strings.Contains(out.String(), line) {
			t.Errorf("log %q lacks %q", out.String(), line)
		}
	}

	if strings.Contains(out.String(), `"TESTA" is the twin`) {
		t.Errorf("log %q", out.String())
	}
}

// While MSFS is connected, Names waits for the lists to come whole, at
// most for its wait, or until the route's naming is done; with them all
// whole, it names all it can.
func TestNamesWaitsForLists(t *testing.T) {
	t.Parallel()

	l, _ := testutil.Logger()
	s := simfixes.NewStore("", l)
	n := simfixes.NewNamer(s, func() bool { return true }, l)
	points := []route.Point{{Lat: 47, Lon: 11, Type: "RadioAid"}}

	n.SetWait(time.Millisecond)

	if names, wait := n.Names(t.Context(), t.Context(), points); names[0].Ident != "" ||
		wait != throttle.MinRetry {
		t.Errorf("waited out: %+v, %v", names, wait)
	}

	done, cancel := context.WithCancel(t.Context())
	cancel()
	n.SetWait(time.Hour)

	if names, wait := n.Names(t.Context(), done, points); names[0].Ident != "" || wait != 0 {
		t.Errorf("done: %+v, %v", names, wait)
	}

	type answer struct {
		names []route.Name
		wait  time.Duration
	}

	answered := make(chan answer)

	go func() {
		names, wait := n.Names(t.Context(), t.Context(), points)
		answered <- answer{names, wait}
	}()

	// A short list, then the others whole.
	s.Set(simfixes.Waypoint, nil)
	s.Set(simfixes.VOR, wholeVORs(t))
	s.Set(simfixes.NDB, ndbs(t, 1000))
	s.Set(simfixes.Waypoint, wholeWaypoints(t))

	got := <-answered
	if got.names[0].Ident != "TST" || got.wait != 0 {
		t.Errorf("came: %+v, %v", got.names, got.wait)
	}
}

// Near tells the nearest fix within 5 km of each point looked up, of the
// kinds it is looked up as, or that there is none.
func TestNear(t *testing.T) {
	t.Parallel()

	n, _ := namerOf(t,
		fix(t, simfixes.Waypoint, "TESTA", north(47, 1200), 11),
		fix(t, simfixes.NDB, "TB", north(47, 1300), 11),
		fix(t, simfixes.VOR, "TST", north(48, 640), 11),
		fix(t, simfixes.Waypoint, "TESTB", north(49, 100), 11),
	)

	got := n.Near([]route.Point{
		{Lat: 47, Lon: 11, Type: "Unknown"},
		{Lat: 47, Lon: 11, Type: "RadioAid"},
		{Lat: 48, Lon: 11, Type: "ReportingPoint"},
		{Lat: 49, Lon: 11, Type: "RadioAid"},
		{Lat: 49, Lon: 11, Type: "Town"},
		{Lat: 49, Lon: 11, Type: "Aerodrome", Aerodrome: true},
	})

	want := []string{
		`nearest sim waypoint "TESTA" 1.2 km away`,
		`nearest sim NDB "TB" 1.3 km away`,
		`nearest sim VOR "TST" 640 m away`,
		`no sim VOR or NDB within 5 km`,
		"",
		"",
	}
	if !slices.Equal(got, want) {
		t.Errorf("%q\nwant %q", got, want)
	}
}

// Of a VOR and its twin among the waypoints, at one spot, which naming
// leaves out, Near tells the VOR.
func TestNearTwin(t *testing.T) {
	t.Parallel()

	n, _ := namerOf(t,
		fix(t, simfixes.VOR, "TWN", north(50, 300), 11),
		fix(t, simfixes.Waypoint, "TWN", north(50, 300), 11),
	)

	got := n.Near([]route.Point{{Lat: 50, Lon: 11, Type: "ReportingPoint"}})
	if want := []string{`nearest sim VOR "TWN" 300 m away`}; !slices.Equal(got, want) {
		t.Errorf("%q, want %q", got, want)
	}
}

// fixMatches is the table of points and fixes that the route plugin's
// facilitiesOf is checked against too, by openaip-names.test.js.
const fixMatches = "../plugin/jstest/testdata/fix-matches.json"

// The points are named by the fixes the route plugin loads them as, of
// the cases of fixMatches.
func TestNamesAsPlugin(t *testing.T) {
	t.Parallel()

	raw, err := os.ReadFile(fixMatches)
	if err != nil {
		t.Fatal(err)
	}

	var cases []struct {
		Name   string        `json:"name"`
		Points []route.Point `json:"points"`
		Fixes  []struct {
			Kind  string  `json:"kind"`
			Ident string  `json:"ident"`
			Lat   float64 `json:"lat"`
			Lon   float64 `json:"lon"`
		} `json:"fixes"`
		Want []string `json:"want"`
	}

	err = json.Unmarshal(raw, &cases)
	if err != nil || len(cases) == 0 {
		t.Fatalf("%s: %d cases, %v", fixMatches, len(cases), err)
	}

	kinds := map[string]simfixes.Kind{"W": simfixes.Waypoint, "V": simfixes.VOR, "N": simfixes.NDB}

	for _, tc := range cases {
		var fixes []simfixes.Fix

		for _, f := range tc.Fixes {
			kind, ok := kinds[f.Kind]
			if !ok {
				t.Fatalf("%s: kind %q", tc.Name, f.Kind)
			}

			fixes = append(fixes, fix(t, kind, f.Ident, f.Lat, f.Lon))
		}

		n, _ := namerOf(t, fixes...)

		if got := idents(n.Kept(tc.Points)); !slices.Equal(got, tc.Want) {
			t.Errorf("%s: %q, want %q", tc.Name, got, tc.Want)
		}
	}
}

// A twin left out leaves the next nearest waypoint its place, as the
// plugin's search, which never finds the twin, does; a waypoint of a
// VOR's ident farther than 10 m from it is no twin.
func TestNamesTwinsLeaveOthers(t *testing.T) {
	t.Parallel()

	testa, tsx := fix(t, simfixes.Waypoint, "TESTA", north(47, 8), 11),
		fix(t, simfixes.Waypoint, "TSX", north(48, 50), 11)

	n, out := namerOf(t,
		fix(t, simfixes.VOR, "TSV", 47, 11),
		fix(t, simfixes.Waypoint, "TSV", north(47, 2), 11),
		testa,
		fix(t, simfixes.VOR, "TSX", 48, 11),
		tsx,
	)

	names := n.Kept([]route.Point{
		{Lat: 47, Lon: 11, Type: "ReportingPoint"},
		{Lat: north(48, 50), Lon: 11, Type: "ReportingPoint"},
	})

	want := []route.Name{nameOf(testa, "TESTA"), nameOf(tsx, "")}
	if !slices.Equal(names, want) {
		t.Errorf("%+v\nwant %+v", names, want)
	}

	if !strings.Contains(out.String(), `point 1 (ReportingPoint): the sim's waypoint "TSV" is `+
		"the twin") || strings.Contains(out.String(), `"TSX" is the twin`) {
		t.Errorf("log %q", out.String())
	}
}

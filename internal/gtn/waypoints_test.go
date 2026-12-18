package gtn_test

import (
	"bytes"
	"fmt"
	"os"
	"path/filepath"
	"regexp"
	"runtime"
	"slices"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"testing/synctest"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/gtn"
	"github.com/saschagrunert/skydemon-connect/internal/ident"
	"github.com/saschagrunert/skydemon-connect/internal/pln"
	"github.com/saschagrunert/skydemon-connect/internal/position"
	"github.com/saschagrunert/skydemon-connect/internal/route"
	"github.com/saschagrunert/skydemon-connect/internal/testutil"
)

// named is a route of every kind of point, with the names the route
// server gives them, between two of simAirports.
func named() *route.Route {
	echo := route.Point{
		Lat: 51.5, Lon: 12.2, Type: "ReportingPoint", Name: "ECHO (EDXY)", Ident: "E",
	}

	return &route.Route{ID: "named", Name: "Named", Points: []route.Point{
		{Lat: 51.4239, Lon: 12.2364, Aerodrome: true, Type: "Aerodrome"},
		echo,
		{Lat: 51.6, Lon: 12.3, Type: "Town", Name: "Bad Dürkheim", Ident: ident.Of("Bad Dürkheim")},
		{Lat: 51.7, Lon: 12.4, Type: "UserWaypoint", Name: "Test 1", Ident: "TEST1"},
		{Lat: 51.8, Lon: 12.5, Type: "ReportingPoint", Name: "ECHO (EDXZ)", Ident: "E"},
		{Lat: 51.9, Lon: 12.6, Type: "Unknown"},
		// The first ECHO again, a few metres off: its line.
		{Lat: 51.50002, Lon: 12.20002, Type: echo.Type, Name: echo.Name, Ident: echo.Ident},
		{Lat: 52.0, Lon: 12.7, Type: "ReportingPoint"},
		{
			Lat: 52.1, Lon: 12.8, Aerodrome: true, Type: "Aerodrome",
			Name: "Feldberg Glider Site", Ident: "FELDB",
		},
		{Lat: 52.2, Lon: 12.9, Aerodrome: true, Type: "Aerodrome"},
		{Lat: 51.7678, Lon: 13.1675, Aerodrome: true, Type: "Aerodrome"},
	}}
}

// namedWaypoints is named's user waypoints.
const namedWaypoints = "E,SDC ECHO EDXY,51.5000000,12.2000000\r\n" +
	"BADDU,SDC BAD DURKHEIM,51.6000000,12.3000000\r\n" +
	"TEST1,SDC TEST 1,51.7000000,12.4000000\r\n" +
	"E2,SDC ECHO EDXZ,51.8000000,12.5000000\r\n" +
	"WPT01,SDC WPT01,51.9000000,12.6000000\r\n" +
	"VRP01,SDC VRP01,52.0000000,12.7000000\r\n" +
	"FELDB,SDC FELDBERG GLIDER SITE,52.1000000,12.8000000\r\n" +
	"AD01,SDC AD01,52.2000000,12.9000000\r\n"

// Every point GFP writes as a position is a user waypoint at it, named as
// MSFS's flight plans and the G1000 name it: by its name's ident, else by
// its kind; a point at another's position shares its line.
func TestUserWaypoints(t *testing.T) {
	t.Parallel()

	r := named()

	got := gtn.UserWaypoints(r, wholeList())
	if got != namedWaypoints {
		t.Errorf("got\n%s\nwant\n%s", got, namedWaypoints)
	}

	// The names are MSFS's flight plan's, each line at a point GFP writes
	// as a position, there.
	wps, err := pln.Waypoints(r, wholeList())
	if err != nil {
		t.Fatal(err)
	}

	plan, _ := gtn.GFP(r, wholeList())

	for line := range strings.SplitSeq(strings.TrimSuffix(got, "\r\n"), "\r\n") {
		f := strings.Split(line, ",")

		i := slices.IndexFunc(wps, func(wp pln.Waypoint) bool { return wp.ID == f[0] })
		if i < 0 || wps[i].Airport {
			t.Errorf("%s: no user waypoint of the plan's", line)

			continue
		}

		if at := gfpOf(t, f[2], f[3]); !strings.Contains(plan, "F:"+at+":") ||
			at != gfpOf(t, strconv.FormatFloat(wps[i].Lat, 'f', -1, 64),
				strconv.FormatFloat(wps[i].Lon, 'f', -1, 64)) {
			t.Errorf("%s: not at its point in %s", line, plan)
		}
	}

	// The Leipzig route: its one point between airports, at 32.6' and
	// 11.6', no decimal fraction of a degree, a name of its kind.
	if got := gtn.UserWaypoints(leipzigHolzdorf(t), simAirports()); got !=
		"WPT01,SDC WPT01,51.5433333,12.1933333\r\n" {
		t.Errorf("Leipzig %q", got)
	}

	// Without a whole list of airports, the aerodromes are left out, which
	// may be airports the list lacks: those GFP writes by their positions
	// too, and those the sim hasn't.
	if got := gtn.UserWaypoints(leipzigHolzdorf(t), nil); got !=
		"WPT01,SDC WPT01,51.5433333,12.1933333\r\n" {
		t.Errorf("without airports %q", got)
	}

	short := strings.ReplaceAll(
		namedWaypoints,
		"FELDB,SDC FELDBERG GLIDER SITE,52.1000000,12.8000000\r\n",
		"",
	)
	short = strings.ReplaceAll(short, "AD01,SDC AD01,52.2000000,12.9000000\r\n", "")

	if got := gtn.UserWaypoints(named(), simAirports()); got != short {
		t.Errorf("with a short list %q", got)
	}

	// A name of another script has no letter A-Z: the comment is the
	// name's ident.
	moscow := &route.Route{Points: []route.Point{
		{Lat: 55.75, Lon: 37.6, Type: "Town", Name: "\u041c\u043e\u0441\u043a\u0432\u0430"},
		{Lat: 56, Lon: 38, Type: "Town", Name: "(\u0394)"},
	}}
	if got := gtn.UserWaypoints(moscow, nil); got !=
		"TWN01,SDC TWN01,55.7500000,37.6000000\r\nTWN02,SDC TWN02,56.0000000,38.0000000\r\n" {
		t.Errorf("another script %q", got)
	}

	// A position off the globe is no line the GTN takes: left out.
	off := &route.Route{Points: []route.Point{{Lat: 100, Lon: 12}, {Lat: 51, Lon: 200}}}
	if got := gtn.UserWaypoints(off, nil); got != "" {
		t.Errorf("off the globe %q", got)
	}

	south := &route.Route{Points: []route.Point{
		{Lat: -33.780417, Lon: -70.245}, {Lat: -0.0001, Lon: 179.99999},
	}}
	if got := gtn.UserWaypoints(south, nil); got !=
		"WPT01,SDC WPT01,-33.7800000,-70.2450000\r\nWPT02,SDC WPT02,0.0000000,180.0000000\r\n" {
		t.Errorf("south and west %q", got)
	}

	// Airports only, or one point, which pln names none of: none.
	airports := leipzigHolzdorf(t)
	airports.Points = slices.DeleteFunc(airports.Points,
		func(p route.Point) bool { return !p.Aerodrome })

	one := leipzigHolzdorf(t)
	one.Points = one.Points[1:2]

	for _, r := range []*route.Route{airports, one} {
		if got := gtn.UserWaypoints(r, wholeList()); got != "" {
			t.Errorf("%d points: %q", len(r.Points), got)
		}
	}
}

// wholeList is a whole world's list of airports, simAirports among them.
func wholeList() []position.Airport {
	return append(simAirports(), manyAirports()[len(simAirports()):]...)
}

// gfpOf is the GFP position of a line's latitude and longitude.
func gfpOf(t *testing.T, lat, lon string) string {
	t.Helper()

	latDeg, errLat := strconv.ParseFloat(lat, 64)
	lonDeg, errLon := strconv.ParseFloat(lon, 64)

	if errLat != nil || errLon != nil {
		t.Fatalf("%s, %s: %v, %v", lat, lon, errLat, errLon)
	}

	plan, _ := gtn.GFP(&route.Route{Points: []route.Point{{Lat: latDeg, Lon: lonDeg}}}, nil)

	return strings.TrimPrefix(plan, "FPN/RI:F:")
}

// The GTN holds at most 1000 user waypoints: the points after are left
// out. Every name is another, at another position.
func TestUserWaypointsMany(t *testing.T) {
	t.Parallel()

	r := &route.Route{}
	for i := range 1100 {
		r.Points = append(r.Points, route.Point{Lat: float64(i) / 100, Lon: 12, Type: "Town"})
	}

	got := strings.Split(strings.TrimSuffix(gtn.UserWaypoints(r, nil), "\r\n"), "\r\n")

	names, positions := map[string]bool{}, map[string]bool{}

	for _, line := range got {
		f := strings.Split(line, ",")
		names[f[0]], positions[f[2]+","+f[3]] = true, true
	}

	if len(got) != 1000 || len(names) != 1000 || len(positions) != 1000 ||
		!strings.HasSuffix(got[999], ",9.9900000,12.0000000") {
		t.Errorf("%d lines, %d names, %d positions, last %q", len(got), len(names),
			len(positions), got[len(got)-1])
	}
}

// safeLine is a line the GTN imports, as Garmin's guideline has it and
// the sim showed: a name of up to 6 of A-Z and 0-9, a comment of up to 25
// of A-Z, 0-9, spaces and /, starting with SDC, and two numbers in
// degrees.
var safeLine = regexp.MustCompile(
	`^[A-Z0-9]{1,6},SDC[A-Z0-9 /]{0,22},-?[0-9]+\.[0-9]+,-?[0-9]+\.[0-9]+$`)

// Whatever the points' names, idents, kinds and whose the names are,
// every line is one the GTN imports, at the point's position as GFP
// writes it; points named by the sim's fixes, which GFP writes by their
// idents, have none.
func FuzzUserWaypoints(f *testing.F) {
	f.Add("ECHO (EDXY)", "E", "ReportingPoint", 51.5, 12.2, false, false)
	f.Add("Saint-Rémy, de Provence (LFXX) – \u13e3 \u6771\u4eac", "talow", "Town",
		-45.0, -170.5, true, false)
	f.Add("", "TA2LONGNAME", "UserWaypoint", 90.0, 180.0, false, true)
	f.Add("a,b\r\nc", "AB,C", "", -89.99999, -179.99999, true, true)
	f.Add("Mike 1 (LOWI/ARR RWY26) //", "M1", "ReportingPoint", 47.2, 11.3, false, false)
	f.Add("TESTA", "TESTA", "ReportingPoint", 47.2, 11.3, false, true)

	f.Fuzz(func(t *testing.T, name, id, typ string, lat, lon float64, aerodrome, sim bool) {
		if !position.ValidLatLon(lat, lon) {
			return
		}

		var fix *route.Fix
		if sim {
			fix = &route.Fix{Ident: id, Lat: lat, Lon: lon}
		}

		r := &route.Route{Points: []route.Point{
			{
				Lat: lat, Lon: lon, Aerodrome: aerodrome, Type: typ, Name: name, Ident: id,
				NameFrom: route.FromOpenAIP, Fix: fix,
			},
			{
				Lat: -lat, Lon: -lon, Type: typ, Name: name + name, Ident: id,
				NameFrom: route.FromOpenAIP, Fix: fix,
			},
		}}

		got := gtn.UserWaypoints(r, nil)
		// An aerodrome has none either without the airports.
		if sim && ident.Valid(id) {
			if got != "" {
				t.Fatalf("sim's fixes %q", got)
			}

			return
		}

		if !strings.HasSuffix(got, "\r\n") {
			t.Fatalf("%q", got)
		}

		for line := range strings.SplitSeq(strings.TrimSuffix(got, "\r\n"), "\r\n") {
			f := strings.Split(line, ",")
			if !safeLine.MatchString(line) || len(f) != 4 || f[1] != strings.TrimSpace(f[1]) ||
				strings.Contains(f[1], "  ") {
				t.Fatalf("unsafe line %q of %q", line, got)
			}

			if at := gfpOf(t, f[2], f[3]); at != gfpOf(t, fmt.Sprint(lat), fmt.Sprint(lon)) &&
				at != gfpOf(t, fmt.Sprint(-lat), fmt.Sprint(-lon)) {
				t.Fatalf("%q at none of the points", line)
			}
		}
	})
}

// waypointsOf is the path of the user waypoints of the Writer into dir.
func waypointsOf(dir string) string { return filepath.Join(filepath.Dir(dir), gtn.WaypointsName) }

// nextRoute is the route of named's file after it: from its destination
// over its first ECHO, another ECHO and a reporting point without a name
// back to its departure.
func nextRoute() *route.Route {
	return &route.Route{ID: "next", Name: "Next", Points: []route.Point{
		{Lat: 51.7678, Lon: 13.1675, Aerodrome: true, Type: "Aerodrome"},
		{Lat: 51.50001, Lon: 12.20001, Type: "ReportingPoint", Name: "ECHO (EDXY)", Ident: "E"},
		{Lat: 51.3, Lon: 12.0, Type: "ReportingPoint", Name: "ECHO (EDYY)", Ident: "E"},
		{Lat: 51.2, Lon: 12.1, Type: "ReportingPoint"},
		{Lat: 51.4239, Lon: 12.2364, Aerodrome: true, Type: "Aerodrome"},
	}}
}

// nextWaypoints are nextRoute's user waypoints after named's: the first
// ECHO's line is named's, and the names of named's lines are taken, as
// is E3 by the ECHO without a line of its own.
const nextWaypoints = "E4,SDC ECHO EDYY,51.3000000,12.0000000\r\n" +
	"VRP02,SDC VRP02,51.2000000,12.1000000\r\n"

// The user waypoints of a file's routes are those of each, in the file's
// order: the first's as alone, a point at its positions sharing its
// line, a later one's names unique.
func TestFileWaypoints(t *testing.T) {
	t.Parallel()

	got := gtn.FileWaypoints([]*route.Route{named(), nextRoute()}, wholeList())
	if want := namedWaypoints + nextWaypoints; got != want {
		t.Errorf("got\n%s\nwant\n%s", got, want)
	}

	if got := gtn.FileWaypoints([]*route.Route{named()}, wholeList()); got != namedWaypoints {
		t.Errorf("alone:\n%s", got)
	}
}

// A point of a route not handed out yet, without the sim's names, at a
// point another route names by the sim's fix, e.g. on the way there and
// back by the same reporting point, has no user waypoint: the GTN's own
// waypoint is there. A fix of the sim's that no route handed out names
// yet has one, by its kind.
func TestFileWaypointsSimFixes(t *testing.T) {
	t.Parallel()

	start := route.Point{Lat: 51.4239, Lon: 12.2364, Aerodrome: true, Type: "Aerodrome"}
	end := route.Point{Lat: 51.7678, Lon: 13.1675, Aerodrome: true, Type: "Aerodrome"}
	there := &route.Route{ID: "there", Name: "There", Points: []route.Point{
		start, simPoint(51.5, "ReportingPoint", "VP047", 51.5), end,
	}}
	back := &route.Route{ID: "back", Name: "Back", Points: []route.Point{
		end,
		{Lat: 51.6, Lon: 12.2, Type: "RadioAid"},
		{Lat: 51.5, Lon: 12.2, Type: "ReportingPoint"},
		start,
	}}

	want := "NAV01,SDC NAV01,51.6000000,12.2000000\r\n"

	for _, routes := range [][]*route.Route{{there, back}, {back, there}} {
		if got := gtn.FileWaypoints(routes, wholeList()); got != want {
			t.Errorf("%s first: %q, want %q", routes[0].Name, got, want)
		}
	}
}

// The user waypoints are of every route of the file, as the GTN reads them
// only as it starts: handing over the next route leaves them as they are,
// each route with the names it had as last handed over; one never handed
// over is as given last, e.g. with the local names it has now. A file
// without the route handed over is of that route alone.
func TestWriterFileWaypoints(t *testing.T) {
	t.Parallel()

	dir := fplDir(t)
	path := waypointsOf(dir)
	l, out := testutil.Logger()

	w := gtn.New(dir, l)
	defer w.Close()

	w.SetAirports(wholeList())

	first, next := named(), nextRoute()
	w.SetFileRoute(first, true, []*route.Route{first, next})

	b, err := os.ReadFile(path)
	if err != nil || string(b) != namedWaypoints+nextWaypoints {
		t.Fatalf("both routes: %q, %v", b, err)
	}

	if got := w.Ready(); got != "GTN: SKYDEMON + 10 user waypoints ready" ||
		!strings.Contains(out.String(), `GTN user waypoints: 10 for "Named" and the other `+
			"route of its file as "+path) {
		t.Errorf("ready %q, log:\n%s", got, out)
	}

	info, err := os.Stat(path)
	if err != nil {
		t.Fatal(err)
	}

	// The next route, as the route server hands it over, with the first
	// without the names only the route handed over gets.
	unnamed := named()
	for i := range unnamed.Points {
		unnamed.Points[i].Name, unnamed.Points[i].Ident = "", ""
	}

	w.SetFileRoute(next, true, []*route.Route{unnamed, next})

	if got, _ := os.ReadFile(path); !bytes.Equal(got, b) ||
		!strings.Contains(w.Ready(), "+ 10 user waypoints ready") ||
		strings.Count(out.String(), "GTN user waypoints: ") != 1 {
		t.Errorf("next route: %q, ready %q, log:\n%s", got, w.Ready(), out)
	}

	now, err := os.Stat(path)
	if err != nil || !os.SameFile(info, now) || !now.ModTime().Equal(info.ModTime()) {
		t.Errorf("written again: %v", err)
	}

	// A route of another file alone: its own.
	w.SetNamedRoute(named(), true)

	if got, _ := os.ReadFile(path); string(got) != namedWaypoints {
		t.Errorf("alone: %q", got)
	}

	// The next route, never handed over, without its names, then with.
	bare := nextRoute()
	for i := range bare.Points {
		bare.Points[i].Name, bare.Points[i].Ident = "", ""
	}

	w.SetFileRoute(named(), true, []*route.Route{named(), bare})
	w.SetFileRoute(named(), true, []*route.Route{named(), nextRoute()})

	if got, _ := os.ReadFile(path); string(got) != namedWaypoints+nextWaypoints {
		t.Errorf("next route named: %q", got)
	}

	// A file without the route handed over.
	w.SetFileRoute(named(), true, []*route.Route{nextRoute()})

	if got, _ := os.ReadFile(path); string(got) != namedWaypoints {
		t.Errorf("of another file: %q", got)
	}

	// A file of three routes: the log counts the others.
	third := nextRoute()
	third.ID = "third"
	first = named()
	w.SetFileRoute(first, true, []*route.Route{first, nextRoute(), third})

	if !strings.Contains(out.String(), `for "Named" and the 2 other routes of its file as `+path) {
		t.Errorf("three routes, log:\n%s", out)
	}
}

// A file of several routes written with a whole list of airports, which
// holds the later routes' aerodromes as points too, is kept for a short
// list, as the first route's alone is: at a restart before the airports
// come, the later routes' aerodromes stay.
func TestWriterFileWaypointsKeptForShortList(t *testing.T) {
	t.Parallel()

	dir := fplDir(t)
	path := waypointsOf(dir)

	// Routes whose landings aren't in the list of airports, as a glider
	// site isn't: points of the file with the whole list.
	file := func() []*route.Route {
		next := nextRoute()
		next.Points = append(next.Points, route.Point{
			Lat: 52.35, Lon: 12.05, Aerodrome: true, Type: "Aerodrome",
			Name: "Kranich Glider Site", Ident: "KRANI",
		})

		third := &route.Route{ID: "third", Name: "Third", Points: []route.Point{
			{Lat: 51.4239, Lon: 12.2364, Aerodrome: true, Type: "Aerodrome"},
			{Lat: 52.45, Lon: 12.15, Type: "ReportingPoint", Name: "WHISKEY (EDOQ)", Ident: "W"},
			{
				Lat: 52.55, Lon: 12.25, Aerodrome: true, Type: "Aerodrome",
				Name: "Storch Glider Site", Ident: "STORC",
			},
		}}

		return []*route.Route{named(), next, third}
	}

	w := gtn.New(dir, testutil.Log(t))
	w.SetAirports(wholeList())

	routes := file()
	w.SetFileRoute(routes[0], true, routes)
	w.Close()

	b, err := os.ReadFile(path)
	if err != nil || !strings.Contains(string(b), "SDC KRANICH GLIDER SITE") ||
		!strings.Contains(string(b), "SDC STORCH GLIDER SITE") {
		t.Fatalf("whole list: %q, %v", b, err)
	}

	l, out := testutil.Logger()

	again := gtn.New(dir, l)
	defer again.Close()

	again.SetAirports(simAirports())

	routes = file()
	again.SetFileRoute(routes[0], true, routes)

	if got, _ := os.ReadFile(path); !bytes.Equal(got, b) ||
		!strings.Contains(out.String(), "and the 2 other routes of its file kept as "+path) {
		t.Errorf("short list: %q, log:\n%s", got, out)
	}
}

// The user waypoints go beside the FPL folder with the plan, again as
// their names come, without the plan, which stays the same; a route
// without removes them.
func TestWriterWaypoints(t *testing.T) {
	t.Parallel()

	dir := fplDir(t)
	path := waypointsOf(dir)
	l, out := testutil.Logger()

	w := gtn.New(dir, l)
	defer w.Close()

	if got := w.Ready(); got != "" {
		t.Errorf("ready without a route: %q", got)
	}

	w.SetAirports(wholeList())

	unnamed := named()
	for i := range unnamed.Points {
		unnamed.Points[i].Name, unnamed.Points[i].Ident = "", ""
	}

	w.SetRoute(unnamed)

	if b, _ := os.ReadFile(path); !strings.HasPrefix(string(b), "VRP01,SDC VRP01,51.5000000") {
		t.Errorf("unnamed %q", b)
	}

	w.SetRoute(named())

	if b, _ := os.ReadFile(path); string(b) != namedWaypoints {
		t.Errorf("named %q", b)
	}

	if got := w.Ready(); got != "GTN: SKYDEMON + 8 user waypoints ready" {
		t.Errorf("ready %q", got)
	}

	// The same again: not written again.
	w.SetRoute(named())

	if n := strings.Count(out.String(), "GTN user waypoints: 8 for \"Named\" as "+path); n != 2 ||
		strings.Count(out.String(), "for the GTN as") != 1 {
		t.Errorf("log:\n%s", out.String())
	}

	airports := named()
	airports.Points = []route.Point{airports.Points[0], airports.Points[len(airports.Points)-1]}
	w.SetRoute(airports)

	_, err := os.Stat(path)
	if !os.IsNotExist(err) ||
		!strings.Contains(out.String(), `GTN user waypoints: none for "Named"`) {
		t.Errorf("not removed: %v\n%s", err, out.String())
	}

	if got := w.Ready(); got != "GTN: SKYDEMON ready" {
		t.Errorf("ready without user waypoints %q", got)
	}

	if left, _ := filepath.Glob(filepath.Join(filepath.Dir(dir), ".*")); len(left) > 0 {
		t.Errorf("left behind %v", left)
	}

	// None at the start: nothing to remove.
	fresh := fplDir(t)
	l, out = testutil.Logger()

	other := gtn.New(fresh, l)
	defer other.Close()

	other.SetAirports(wholeList())
	other.SetRoute(airports)

	_, err = os.Stat(waypointsOf(fresh))
	if !os.IsNotExist(err) || !strings.Contains(out.String(), "none for") ||
		strings.Contains(out.String(), "trying again") {
		t.Errorf("none at the start: %v\n%s", err, out.String())
	}
}

// A file of user waypoints not SkyDemonConnect's, e.g. the pilot's own,
// is never replaced nor removed, told and logged once while it is there,
// and again after it was gone; a link or a folder there too.
func TestWriterForeignWaypoints(t *testing.T) {
	t.Parallel()

	own := "MYHOME,MY HOME,46.0000000,7.0000000\r\n"
	big := strings.Repeat("E,SDC ECHO,51.5000000,12.2000000\r\n", 4000)

	for _, tc := range []struct {
		name    string
		content string
		place   func(t *testing.T, path string)
	}{
		{"own", own, nil},
		{"own with ours", namedWaypoints + own, nil},
		{"ours without CRLF", strings.TrimSuffix(namedWaypoints, "\r\n"), nil},
		{"ours with LF", strings.ReplaceAll(namedWaypoints, "\r\n", "\n"), nil},
		{"too large", big, nil},
		{"folder", "", func(t *testing.T, path string) {
			t.Helper()

			err := os.Mkdir(path, 0o700)
			if err != nil {
				t.Fatal(err)
			}
		}},
		{"link", "", func(t *testing.T, path string) {
			t.Helper()

			target := filepath.Join(t.TempDir(), "user.wpt")

			err := os.WriteFile(target, []byte(namedWaypoints), 0o600)
			if err == nil {
				err = os.Symlink(target, path)
			}

			if err != nil {
				t.Skipf("no symlinks here: %v", err)
			}
		}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()

			dir := fplDir(t)
			path := waypointsOf(dir)

			if tc.place != nil {
				tc.place(t, path)
			} else {
				err := os.WriteFile(path, []byte(tc.content), 0o600)
				if err != nil {
					t.Fatal(err)
				}
			}

			leftAlone(t, dir, own)
		})
	}
}

// leftAlone checks that the file of user waypoints of the Writer into dir,
// not SkyDemonConnect's, is left alone, told once, and written once gone,
// and that another, own, is left alone again.
func leftAlone(t *testing.T, dir, own string) {
	t.Helper()

	path := waypointsOf(dir)
	before := snapshot(t, path)
	l, out := testutil.Logger()

	w := gtn.New(dir, l)
	defer w.Close()

	w.SetAirports(wholeList())

	// None to give: left alone, untold.
	airports := named()
	airports.Points = []route.Point{airports.Points[0], airports.Points[10]}
	w.SetRoute(airports)

	if got := w.Warning(); got != "" {
		t.Errorf("told without names to give: %q", got)
	}

	w.SetRoute(named())

	r := named()
	r.Points[1].Ident = "EE"
	w.SetRoute(r)

	if got := snapshot(t, path); got != before {
		t.Errorf("changed: %q, was %q", got, before)
	}

	warning := w.Warning()
	if !strings.Contains(warning, path+" isn't one SkyDemonConnect wrote for you") ||
		w.Warning() != "" ||
		strings.Count(out.String(), "isn't SkyDemonConnect's, left alone") != 1 ||
		strings.Contains(out.String(), "trying again") {
		t.Errorf("warning %q, log:\n%s", warning, out.String())
	}

	if b, _ := os.ReadFile(filepath.Join(dir, gtn.Name+".gfp")); !strings.Contains(string(b),
		"EDDP") {
		t.Errorf("plan %q", b)
	}

	// Gone: written, and told again once another is there.
	err := os.RemoveAll(path)
	if err != nil {
		t.Fatal(err)
	}

	w.SetRoute(named())

	if b, _ := os.ReadFile(path); string(b) != namedWaypoints {
		t.Errorf("once gone %q", b)
	}

	err = os.WriteFile(path, []byte(own), 0o600)
	if err != nil {
		t.Fatal(err)
	}

	w.SetRoute(r)

	if b, _ := os.ReadFile(path); string(b) != own || w.Warning() == "" {
		t.Errorf("another: %q", b)
	}

	// Gone again: the route's written, also as before.
	err = os.Remove(path)
	if err != nil {
		t.Fatal(err)
	}

	w.SetRoute(named())

	if b, _ := os.ReadFile(path); string(b) != namedWaypoints {
		t.Errorf("gone again %q", b)
	}
}

// snapshot is what is at path: a link's target, a folder, or a file's
// content.
func snapshot(t *testing.T, path string) string {
	t.Helper()

	info, err := os.Lstat(path)
	if err != nil {
		t.Fatal(err)
	}

	switch {
	case info.Mode()&os.ModeSymlink != 0:
		target, _ := os.Readlink(path)
		b, _ := os.ReadFile(target)

		return "link to " + target + ": " + string(b)
	case info.IsDir():
		return "folder"
	}

	b, _ := os.ReadFile(path)

	return string(b)
}

// A file of ours that another user of the PC made isn't ours to replace:
// left alone, as SetOwnerCheck tells; one whose owner can't be told is
// tried again. The user's own is replaced.
func TestWriterWaypointsOwner(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		dir := fplDir(t)
		path := waypointsOf(dir)
		l, out := testutil.Logger()

		err := os.WriteFile(path, []byte(namedWaypoints), 0o600)
		if err != nil {
			t.Fatal(err)
		}

		// owner and trusted are what the owner check says, set by the
		// test, read by the retries.
		var (
			lock    sync.Mutex
			owner   error
			trusted bool
		)

		w := gtn.New(dir, l)
		defer w.Close()

		w.SetOwnerCheck(func(p string) (bool, error) {
			if p != path {
				t.Errorf("checked %s", p)
			}

			lock.Lock()
			defer lock.Unlock()

			return trusted, owner
		})

		r := leipzigHolzdorf(t)
		w.SetRoute(r)

		if b, _ := os.ReadFile(path); string(b) != namedWaypoints || w.Warning() == "" {
			t.Errorf("another user's replaced: %q", b)
		}

		lock.Lock()
		owner = errFailed
		lock.Unlock()

		r.Name = "Again"
		w.SetRoute(r)

		want := "route: GTN user waypoints: owner of " + path + ": failed; trying again in 5s"
		if b, _ := os.ReadFile(path); string(b) != namedWaypoints ||
			!strings.Contains(out.String(), want) {
			t.Errorf("owner unknown: %q\n%s", b, out.String())
		}

		lock.Lock()
		owner, trusted = nil, true
		lock.Unlock()

		time.Sleep(6 * time.Second)
		synctest.Wait()

		if b, _ := os.ReadFile(path); !strings.HasPrefix(string(b), "WPT01,") {
			t.Errorf("the user's own not replaced: %q", b)
		}
	})
}

// A file of user waypoints that can't be read, e.g. one the GTN holds, is
// left as it is and tried again, as one that can't be written.
func TestWriterWaypointsUnreadable(t *testing.T) {
	t.Parallel()

	if runtime.GOOS == "windows" || os.Geteuid() == 0 {
		t.Skip("needs a file the user can't read")
	}

	synctest.Test(t, func(t *testing.T) {
		dir := fplDir(t)
		path := waypointsOf(dir)
		l, out := testutil.Logger()

		err := os.WriteFile(path, []byte(namedWaypoints), 0o000)
		if err != nil {
			t.Fatal(err)
		}

		w := gtn.New(dir, l)
		defer w.Close()

		w.SetRoute(leipzigHolzdorf(t))

		if !strings.Contains(out.String(), "route: GTN user waypoints: read: open") {
			t.Errorf("log:\n%s", out.String())
		}

		err = os.Chmod(path, 0o600)
		if err != nil {
			t.Fatal(err)
		}

		time.Sleep(6 * time.Second)
		synctest.Wait()

		if b, _ := os.ReadFile(path); !strings.HasPrefix(string(b), "WPT01,") {
			t.Errorf("not written again: %q", b)
		}
	})
}

// A copy run as administrator writes and removes the user waypoints only
// while the check finds their folder, GTNXi, safe, and tries again,
// logged once, as for the plan; they wait for the plan, whose failure
// leaves them as they are.
func TestWriterWaypointsChecked(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		dir := fplDir(t)
		gtnxi := filepath.Dir(dir)
		path := waypointsOf(dir)
		l, out := testutil.Logger()

		// unsafe are the folders the check finds unsafe, set by the test,
		// read by the retries.
		var unsafe atomic.Pointer[[]string]

		setUnsafe := func(dirs ...string) { unsafe.Store(&dirs) }
		setUnsafe()

		w := gtn.NewChecked(dir, func(d string) error {
			if slices.Contains(*unsafe.Load(), d) {
				return fmt.Errorf("%s %w", d, gtn.ErrLinked)
			}

			return nil
		}, l)
		defer w.Close()

		w.SetAirports(wholeList())

		setUnsafe(gtnxi)

		w.SetRoute(named())

		_, err := os.Stat(path)
		if !os.IsNotExist(err) || !strings.Contains(out.String(),
			"route: GTN user waypoints: not written: the folder isn't safe: "+gtnxi+" is a link") {
			t.Errorf("written: %v\n%s", err, out.String())
		}

		setUnsafe()

		time.Sleep(6 * time.Second)
		synctest.Wait()

		if b, _ := os.ReadFile(path); string(b) != namedWaypoints {
			t.Errorf("not written again: %q", b)
		}

		// Removed only once safe either.
		setUnsafe(gtnxi)

		airports := named()
		airports.Points = []route.Point{airports.Points[0], airports.Points[10]}
		w.SetRoute(airports)

		_, err = os.Stat(path)
		if err != nil {
			t.Errorf("removed from an unsafe folder: %v", err)
		}

		setUnsafe(dir)

		w.SetRoute(named())

		setUnsafe()

		time.Sleep(15 * time.Second)
		synctest.Wait()

		_, err = os.Stat(path)
		if err != nil || strings.Count(out.String(), "trying again") != 3 {
			t.Errorf("waypoints %v, log:\n%s", err, out.String())
		}
	})
}

// A real CheckFolder of a copy run as administrator: a junction at GTNXi
// stops the plan and the user waypoints alike.
func TestWriterWaypointsCheckFolder(t *testing.T) {
	t.Parallel()

	programData := t.TempDir()
	dir := filepath.Join(programData, "TDS", "GTNXi", "FPL")

	err := os.MkdirAll(dir, 0o700)
	if err != nil {
		t.Fatal(err)
	}

	l, out := testutil.Logger()
	gtnxi := filepath.Dir(dir)

	w := gtn.NewChecked(dir, func(d string) error {
		return gtn.CheckFolder(programData, d,
			func(p string) (bool, error) { return p == gtnxi, nil },
			func(string) ([]string, error) { return nil, nil })
	}, l)
	defer w.Close()

	w.SetRoute(named())

	_, errPlan := os.Stat(filepath.Join(dir, gtn.Name+".gfp"))
	_, errWpt := os.Stat(waypointsOf(dir))

	if !os.IsNotExist(errPlan) || !os.IsNotExist(errWpt) ||
		!strings.Contains(out.String(), gtnxi+" is a link") {
		t.Errorf("plan %v, user waypoints %v, log:\n%s", errPlan, errWpt, out.String())
	}
}

// While a plan with more codes is kept, the user waypoints are written
// all the same, before the airports came: without the aerodromes. A
// whole list writes them with the aerodromes it lacks.
func TestWriterWaypointsKept(t *testing.T) {
	t.Parallel()

	dir := fplDir(t)
	path := waypointsOf(dir)

	err := os.WriteFile(filepath.Join(dir, gtn.Name+".gfp"), []byte(exported), 0o600)
	if err != nil {
		t.Fatal(err)
	}

	l, out := testutil.Logger()

	w := gtn.New(dir, l)
	defer w.Close()

	w.SetRoute(leipzigHolzdorf(t))

	if b, _ := os.ReadFile(path); string(b) != "WPT01,SDC WPT01,51.5433333,12.1933333\r\n" ||
		!strings.Contains(out.String(), "kept as "+gtn.Name) {
		t.Errorf("for the plan kept %q\n%s", b, out.String())
	}

	w.SetAirports(manyAirports())

	if b, _ := os.ReadFile(path); !strings.HasPrefix(string(b), "WPT01,SDC WPT01,") ||
		strings.Count(string(b), "\r\n") != 4 {
		t.Errorf("with the whole list %q", b)
	}
}

// A file of ours written with a whole list of airports is kept, and the
// log says so, while a short one or none leaves the aerodromes out: after
// MSFS's main menu, or a restart, also with the plan kept. One that lacks
// a line, or has one more at a point that isn't an aerodrome, is written
// anew; a whole list writes it anew all the same.
func TestWriterWaypointsKeptForShortList(t *testing.T) {
	t.Parallel()

	dir := fplDir(t)
	path := waypointsOf(dir)
	l, out := testutil.Logger()

	w := gtn.New(dir, l)
	defer w.Close()

	// The user's own file.
	w.SetOwnerCheck(func(string) (bool, error) { return true, nil })
	w.SetAirports(wholeList())
	w.SetRoute(named())
	w.SetAirports(simAirports())
	w.SetAirports(nil)

	keptLog := `GTN user waypoints: 8 for "Named" kept as ` + path
	if b, _ := os.ReadFile(path); string(b) != namedWaypoints ||
		strings.Count(out.String(), keptLog) != 1 {
		t.Errorf("short list %q\n%s", b, out.String())
	}

	w.SetAirports(wholeList())

	if n := strings.Count(out.String(), `GTN user waypoints: 8 for "Named" as`); n != 2 {
		t.Errorf("not written anew by a whole list: %d\n%s", n, out.String())
	}

	w.Close()

	// A restart: the plan and the user waypoints kept, as logged.
	l, out = testutil.Logger()

	again := gtn.New(dir, l)
	defer again.Close()

	again.SetRoute(named())

	if b, _ := os.ReadFile(path); string(b) != namedWaypoints ||
		!strings.Contains(out.String(), "kept as "+gtn.Name) ||
		!strings.Contains(out.String(), keptLog) {
		t.Errorf("restart %q\n%s", b, out.String())
	}

	// A point less, whose line the file has more: written anew, without
	// the aerodromes.
	fewer := named()
	fewer.Points = slices.Delete(fewer.Points, 3, 4)
	again.SetRoute(fewer)

	b, _ := os.ReadFile(path)
	if strings.Contains(string(b), "TEST1") || strings.Contains(string(b), "FELDB") {
		t.Errorf("a point less %q", b)
	}

	// Another ident only: kept, its names the whole list's.
	err := os.WriteFile(path, []byte(namedWaypoints), 0o600)
	if err != nil {
		t.Fatal(err)
	}

	renamed := named()
	renamed.Points[1].Ident = "EE"
	again.SetRoute(renamed)

	if b, _ := os.ReadFile(path); string(b) != namedWaypoints {
		t.Errorf("another ident %q", b)
	}

	// Another name, whose line the file lacks: written anew.
	renamed.Points[1].Name = "ECHO (EDXW)"
	again.SetRoute(renamed)

	if b, _ := os.ReadFile(path); !strings.HasPrefix(string(b), "EE,SDC ECHO EDXW,") ||
		strings.Contains(string(b), "FELDB") {
		t.Errorf("a point more %q", b)
	}
}

// A short list's names may differ from the whole list's: an aerodrome
// the short one lacks is a user waypoint, which takes the ident of a
// later point, KRANI, which is then KRAN2. The file the whole list wrote
// is kept, at a restart too, with the plan, as the plan's codes give its
// names.
func TestWriterWaypointsKeptNames(t *testing.T) {
	t.Parallel()

	dir := fplDir(t)
	path := waypointsOf(dir)

	r := named()
	r.Points = []route.Point{
		r.Points[0],
		{
			Lat: 52.1, Lon: 12.8, Aerodrome: true, Type: "Aerodrome",
			Name: "Kranich Glider Site", Ident: "KRANI",
		},
		{Lat: 51.6, Lon: 12.3, Type: "ReportingPoint", Name: "KRANICH", Ident: "KRANI"},
		r.Points[10],
	}

	whole := append(wholeList(), position.Airport{Ident: "EDXK", Lat: 52.1, Lon: 12.8})
	want := "KRANI,SDC KRANICH,51.6000000,12.3000000\r\n"

	w := gtn.New(dir, testutil.Log(t))
	w.SetAirports(whole)
	w.SetRoute(r)
	w.Close()

	if b, _ := os.ReadFile(path); string(b) != want {
		t.Fatalf("whole list %q", b)
	}

	if got := gtn.UserWaypoints(r, simAirports()); !strings.HasPrefix(got, "KRAN2,") {
		t.Fatalf("the short list's names: %q", got)
	}

	l, out := testutil.Logger()

	again := gtn.New(dir, l)
	defer again.Close()

	again.SetAirports(simAirports())
	again.SetRoute(r)

	if b, _ := os.ReadFile(path); string(b) != want || !strings.Contains(out.String(),
		"kept as "+gtn.Name) || !strings.Contains(out.String(), `1 for "Named" kept as`) {
		t.Errorf("after a restart %q\n%s", b, out.String())
	}
}

// A file kept for a short list is written anew by a whole list that
// gives the same as the short one: its aerodrome is an airport now. One
// with another line at a point that isn't an aerodrome isn't kept.
func TestWriterWaypointsKeptReplaced(t *testing.T) {
	t.Parallel()

	dir := fplDir(t)
	path := waypointsOf(dir)

	r := named()
	r.Points = []route.Point{r.Points[0], r.Points[1], r.Points[8], r.Points[10]}

	w := gtn.New(dir, testutil.Log(t))
	defer w.Close()

	w.SetAirports(wholeList())
	w.SetRoute(r)
	w.SetAirports(simAirports())

	if b, _ := os.ReadFile(path); strings.Count(string(b), "\r\n") != 2 {
		t.Fatalf("not kept %q", b)
	}

	feldberg := position.Airport{Ident: "EDXF", Lat: 52.1, Lon: 12.8}
	w.SetAirports(append(wholeList(), feldberg))

	echo := "E,SDC ECHO EDXY,51.5000000,12.2000000\r\n"
	if b, _ := os.ReadFile(path); string(b) != echo {
		t.Errorf("not written anew %q", b)
	}

	err := os.WriteFile(path, []byte(echo+"OLD,SDC OLD,51.5000000,12.2000000\r\n"), 0o600)
	if err != nil {
		t.Fatal(err)
	}

	again := gtn.New(dir, testutil.Log(t))
	defer again.Close()

	again.SetAirports(simAirports())
	again.SetRoute(r)

	if b, _ := os.ReadFile(path); string(b) != echo {
		t.Errorf("another line kept %q", b)
	}
}

// A route of aerodromes only, which a whole list has a user waypoint of,
// keeps it with a short list, which has none.
func TestWriterWaypointsKeptAerodromes(t *testing.T) {
	t.Parallel()

	dir := fplDir(t)
	path := waypointsOf(dir)

	r := named()
	r.Points = []route.Point{r.Points[0], r.Points[8], r.Points[10]}

	w := gtn.New(dir, testutil.Log(t))
	defer w.Close()

	w.SetAirports(wholeList())
	w.SetRoute(r)
	w.SetAirports(simAirports())

	if b, _ := os.ReadFile(path); !strings.HasPrefix(string(b), "FELDB,") {
		t.Errorf("not kept %q", b)
	}
}

// A file not SkyDemonConnect's moved away in MSFS's main menu, with a
// short list of airports, is written as the airports come anew.
func TestWriterWaypointsForeignMoved(t *testing.T) {
	t.Parallel()

	dir := fplDir(t)
	path := waypointsOf(dir)

	err := os.WriteFile(path, []byte("MINE,MINE,1.0,2.0\r\n"), 0o600)
	if err != nil {
		t.Fatal(err)
	}

	w := gtn.New(dir, testutil.Log(t))
	defer w.Close()

	w.SetAirports(simAirports())
	w.SetRoute(named())

	err = os.Remove(path)
	if err != nil {
		t.Fatal(err)
	}

	w.SetAirports(simAirports())

	if b, _ := os.ReadFile(path); !strings.HasPrefix(string(b), "E,SDC ECHO EDXY,") {
		t.Errorf("not written %q", b)
	}
}

// Two warnings are told one after the other, the plan's first.
func TestWriterWarnings(t *testing.T) {
	t.Parallel()

	dir := fplDir(t)
	plan := filepath.Join(dir, gtn.Name+".gfp")

	err := os.WriteFile(waypointsOf(dir), []byte("MINE,MINE,1.0,2.0\r\n"), 0o600)
	if err != nil {
		t.Fatal(err)
	}

	refuse := true

	w := gtn.NewChecked(dir, func(d string) error {
		if refuse && d == dir {
			return errDenied
		}

		return nil
	}, testutil.Log(t))
	defer w.Close()

	w.SetOwnerCheck(func(p string) (bool, error) { return p != plan, nil })
	w.SetRoute(named())

	refuse = false

	w.SetRoute(leipzigHolzdorf(t))

	first, second := warning(w), warning(w)
	if !strings.Contains(first, "belongs to another user") ||
		!strings.Contains(second, "isn't one SkyDemonConnect wrote") || warning(w) != "" {
		t.Errorf("warnings %q, %q", first, second)
	}
}

// A file of ours that can't be removed, e.g. in a folder the user may not
// change, is tried again.
func TestWriterWaypointsNotRemoved(t *testing.T) {
	t.Parallel()

	if runtime.GOOS == "windows" || os.Geteuid() == 0 {
		t.Skip("needs a folder the user can't change")
	}

	synctest.Test(t, func(t *testing.T) {
		dir := fplDir(t)
		gtnxi := filepath.Dir(dir)
		path := waypointsOf(dir)
		l, out := testutil.Logger()

		w := gtn.New(dir, l)
		defer w.Close()

		w.SetAirports(wholeList())
		w.SetRoute(named())

		err := os.Chmod(gtnxi, 0o500) // a folder: listed, not changed
		if err != nil {
			t.Fatal(err)
		}

		airports := named()
		airports.Points = []route.Point{airports.Points[0], airports.Points[10]}
		w.SetRoute(airports)

		_, err = os.Stat(path)
		if err != nil || !strings.Contains(out.String(), "route: GTN user waypoints: remove: ") {
			t.Errorf("removed: %v\n%s", err, out.String())
		}

		err = os.Chmod(gtnxi, 0o700) // a folder, as it was
		if err != nil {
			t.Fatal(err)
		}

		time.Sleep(6 * time.Second)
		synctest.Wait()

		_, err = os.Stat(path)
		if !os.IsNotExist(err) {
			t.Errorf("not removed again: %v", err)
		}
	})
}

// The user waypoints wait for the route's names, at most NamesWait, and
// are written at once as they came; then without those that didn't, and
// again as they come. Another route waits anew; one without user
// waypoints waits for nothing.
func TestWriterWaitsForNames(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		dir := fplDir(t)
		path := waypointsOf(dir)
		l, out := testutil.Logger()

		w := gtn.New(dir, l)
		defer w.Close()

		w.SetAirports(wholeList())

		unnamed := named()
		for i := range unnamed.Points {
			unnamed.Points[i].Name, unnamed.Points[i].Ident = "", ""
		}

		w.SetNamedRoute(unnamed, false)
		time.Sleep(30 * time.Second)
		w.SetNamedRoute(unnamed, false)

		_, err := os.Stat(path)
		if !os.IsNotExist(err) || strings.Count(out.String(), "wait for the points' names, "+
			"at most 1m0s") != 1 || !strings.Contains(out.String(), "for the GTN as") {
			t.Errorf("not waiting: %v\n%s", err, out.String())
		}

		// Not ready to import meanwhile.
		if got := w.Ready(); got != "" {
			t.Errorf("ready while waiting: %q", got)
		}

		w.SetNamedRoute(named(), true)

		if b, _ := os.ReadFile(path); string(b) != namedWaypoints ||
			strings.Contains(out.String(), "didn't come") {
			t.Errorf("named %q\n%s", b, out.String())
		}

		// Its wait, stopped, writes nothing.
		time.Sleep(time.Minute)
		synctest.Wait()

		// Another route: waits anew, then goes without.
		other := named()
		other.ID = "other"
		otherUnnamed := *unnamed
		otherUnnamed.ID = "other"

		w.SetNamedRoute(&otherUnnamed, false)

		if b, _ := os.ReadFile(path); string(b) != namedWaypoints {
			t.Errorf("not waiting for another route: %q", b)
		}

		time.Sleep(time.Minute + time.Second)
		synctest.Wait()

		if b, _ := os.ReadFile(path); !strings.HasPrefix(string(b), "VRP01,SDC VRP01,") ||
			!strings.Contains(out.String(), "without the names that didn't come within 1m0s") {
			t.Errorf("not written without names: %q\n%s", b, out.String())
		}

		// Some came, not all: written at once.
		some := named()
		some.ID = "other"
		some.Points[2].Name, some.Points[2].Ident = "", ""
		w.SetNamedRoute(some, false)

		if b, _ := os.ReadFile(path); !strings.HasPrefix(string(b), "E,SDC ECHO EDXY,") {
			t.Errorf("not written as names came: %q", b)
		}

		w.SetNamedRoute(other, true)

		if b, _ := os.ReadFile(path); string(b) != namedWaypoints {
			t.Errorf("not written once named: %q", b)
		}

		// A route without user waypoints removes them at once.
		airports := named()
		airports.ID = "airports"
		airports.Points = []route.Point{airports.Points[0], airports.Points[10]}
		w.SetNamedRoute(airports, false)

		_, err = os.Stat(path)
		if !os.IsNotExist(err) {
			t.Errorf("not removed at once: %v", err)
		}

		// Closed while waiting: nothing written, nothing left waiting.
		third := *unnamed
		third.ID = "third"
		w.SetNamedRoute(&third, false)
		w.Close()

		time.Sleep(2 * time.Minute)
		synctest.Wait()

		_, err = os.Stat(path)
		if !os.IsNotExist(err) {
			t.Errorf("written once closed: %v", err)
		}
	})
}

// A large file of ours, of as many points as the GTN holds, is ours to
// replace.
func TestWriterReplacesLargeWaypoints(t *testing.T) {
	t.Parallel()

	dir := fplDir(t)
	path := waypointsOf(dir)

	many := &route.Route{ID: "many", Name: "Many"}
	for i := range 1000 {
		many.Points = append(many.Points, route.Point{
			Lat: float64(i) / 100, Lon: -float64(i) / 10, Type: "Town", Name: "Long Town Name " +
				strconv.Itoa(i),
		})
	}

	w := gtn.New(dir, testutil.Log(t))
	defer w.Close()

	w.SetAirports(wholeList())
	w.SetRoute(many)

	if b, _ := os.ReadFile(path); len(b) < 40000 {
		t.Fatalf("%d bytes", len(b))
	}

	w.SetRoute(named())

	if b, _ := os.ReadFile(path); string(b) != namedWaypoints {
		t.Errorf("not replaced: %q", b)
	}
}

// A failure of the user waypoints that a write settled is logged again
// when it comes again.
func TestWriterWaypointsFailAgain(t *testing.T) {
	t.Parallel()

	dir := fplDir(t)
	l, out := testutil.Logger()
	unsafe := true

	w := gtn.NewChecked(dir, func(d string) error {
		if unsafe && d == filepath.Dir(dir) {
			return errDenied
		}

		return nil
	}, l)
	defer w.Close()

	w.SetAirports(wholeList())
	w.SetRoute(named())

	unsafe = false

	w.SetRoute(leipzigHolzdorf(t))

	unsafe = true

	w.SetRoute(named())

	if n := strings.Count(
		out.String(),
		"GTN user waypoints: not written: the folder isn't safe",
	); n != 2 {
		t.Errorf("logged %d times:\n%s", n, out.String())
	}
}

// Waiting for the names is no failure: it settles one of the user
// waypoints before, whose failure is logged anew when it comes again.
func TestWriterWaitSettles(t *testing.T) {
	t.Parallel()

	dir := fplDir(t)
	l, out := testutil.Logger()

	w := gtn.NewChecked(dir, func(d string) error {
		if d == filepath.Dir(dir) {
			return errDenied
		}

		return nil
	}, l)
	defer w.Close()

	w.SetAirports(wholeList())
	w.SetRoute(named())

	other := named()
	other.ID = "other"
	w.SetNamedRoute(other, false)
	w.SetRoute(named())

	failed := "GTN user waypoints: not written: the folder isn't safe"
	if n := strings.Count(out.String(), failed); n != 2 {
		t.Errorf("logged %d times:\n%s", n, out.String())
	}
}

// A file of as many of the longest lines of ours as the GTN holds is
// ours; one line more, and it isn't.
func TestWriterWaypointsFileSize(t *testing.T) {
	t.Parallel()

	line := "ABCDEF,SDC 0123456789ABCDEFGHI/K,-89.0000000,-179.0000000\r\n"

	for _, tc := range []struct {
		lines int
		ours  bool
	}{{1000, true}, {1001, false}} {
		dir := fplDir(t)
		path := waypointsOf(dir)
		file := strings.Repeat(line, tc.lines)

		err := os.WriteFile(path, []byte(file), 0o600)
		if err != nil {
			t.Fatal(err)
		}

		w := gtn.New(dir, testutil.Log(t))
		w.SetAirports(wholeList())
		w.SetRoute(named())
		w.Close()

		if b, _ := os.ReadFile(path); (string(b) == namedWaypoints) != tc.ours ||
			(string(b) == file) == tc.ours {
			t.Errorf("%d lines, %d bytes: replaced %v", tc.lines, len(file), !tc.ours)
		}
	}
}

// simPoint is a point of type typ named by the sim's fix id, which the
// sim has at fixLat, 12.2.
func simPoint(lat float64, typ, id string, fixLat float64) route.Point {
	return route.Point{
		Lat: lat, Lon: 12.2, Type: typ, Name: id, Ident: id, Code: id, NameFrom: route.FromSim,
		Fix: &route.Fix{Ident: id, Lat: fixLat, Lon: 12.2},
	}
}

// A point the sim's waypoint, VOR or NDB names has no user waypoint: the
// plan names it by its ident, as the GTN's own waypoint. MSFS's flight
// plan still has a user waypoint of its ident, which takes the name from
// a later point of the same ident.
func TestUserWaypointsSimFixes(t *testing.T) {
	t.Parallel()

	r := &route.Route{ID: "sim", Name: "Sim", Points: []route.Point{
		{Lat: 51.4239, Lon: 12.2364, Aerodrome: true, Type: "Aerodrome"},
		simPoint(51.5, "ReportingPoint", "TESTA", 51.5001),
		simPoint(51.6, "Unknown", "TESTB", 51.6),
		simPoint(51.7, "RadioAid", "TST", 51.7),
		{Lat: 51.8, Lon: 12.2, Type: "ReportingPoint"},
		// openAIP's name of the same ident: a user waypoint, as the GTN's
		// database may not have it.
		{
			Lat: 51.9, Lon: 12.2, Type: "ReportingPoint", Name: "TESTA", Ident: "TESTA",
			NameFrom: route.FromOpenAIP,
		},
		// A sim's ident the plan can't take: a user waypoint.
		simPoint(52.0, "Unknown", "TST-1", 52.0),
		// The sim's fix again, its position SkyDemon's other point's.
		simPoint(51.8, "Unknown", "TESTC", 51.8),
		{Lat: 51.7678, Lon: 13.1675, Aerodrome: true, Type: "Aerodrome"},
	}}

	want := "VRP01,SDC VRP01,51.8000000,12.2000000\r\n" +
		"TEST2,SDC TESTA,51.9000000,12.2000000\r\n" +
		"WPT01,SDC TST 1,52.0000000,12.2000000\r\n"

	if got := gtn.UserWaypoints(r, wholeList()); got != want {
		t.Errorf("got\n%s\nwant\n%s", got, want)
	}

	wps, err := pln.Waypoints(r, wholeList())
	if err != nil {
		t.Fatal(err)
	}

	ids := make([]string, len(wps))
	for i, wp := range wps {
		ids[i] = wp.ID

		if i > 0 && i < len(wps)-1 && wp.Airport {
			t.Errorf("%s is the sim's facility in the plan", wp.ID)
		}
	}

	want = "TESTA TESTB TST VRP01 TEST2 WPT01 TESTC"
	if strings.Join(ids[1:8], " ") != want {
		t.Errorf("plan %q", ids)
	}

	// Of the sim's fixes alone: none, the file removed.
	only := &route.Route{ID: "only", Name: "Only", Points: []route.Point{
		r.Points[0], r.Points[1], r.Points[3], r.Points[8],
	}}
	if got := gtn.UserWaypoints(only, wholeList()); got != "" {
		t.Errorf("of the sim's fixes alone %q", got)
	}
}

// A file of ours with a line at a point the sim's fix names now, e.g.
// one written before its name came, or before such points went by their
// idents, isn't kept for a short list of airports: written anew without
// it. One without such a line is kept, the aerodromes' lines with it.
func TestWriterWaypointsSimFixesKept(t *testing.T) {
	t.Parallel()

	dir := fplDir(t)
	path := waypointsOf(dir)

	r := named()
	r.Points = slices.Insert(r.Points, 2, simPoint(51.55, "ReportingPoint", "TESTA", 51.55))

	w := gtn.New(dir, testutil.Log(t))
	w.SetAirports(wholeList())
	w.SetRoute(r)
	w.Close()

	if b, _ := os.ReadFile(path); string(b) != namedWaypoints {
		t.Fatalf("whole list %q", b)
	}

	// A restart with a short list.
	restart := func() {
		t.Helper()

		l, out := testutil.Logger()

		again := gtn.New(dir, l)
		defer again.Close()

		again.SetAirports(simAirports())
		again.SetRoute(r)

		if b, _ := os.ReadFile(path); string(b) == namedWaypoints &&
			!strings.Contains(out.String(), `8 for "Named" kept as`) {
			t.Errorf("not logged as kept\n%s", out.String())
		}
	}

	restart()

	if b, _ := os.ReadFile(path); string(b) != namedWaypoints {
		t.Errorf("not kept %q", b)
	}

	old := strings.Replace(namedWaypoints, "BADDU,",
		"TESTA,SDC TESTA,51.5500000,12.2000000\r\nBADDU,", 1)

	err := os.WriteFile(path, []byte(old), 0o600)
	if err != nil {
		t.Fatal(err)
	}

	restart()

	if b, _ := os.ReadFile(path); strings.Contains(string(b), "TESTA") ||

		strings.Contains(string(b), "FELDB") || !strings.HasPrefix(string(b), "E,SDC ECHO EDXY,") {
		t.Errorf("kept with the sim's fix %q", b)
	}
}

// A comment has up to 25 capitals, digits, spaces and slashes, as the GTN
// takes them: a longer one is cut, a slash kept, and a word of slashes
// alone left out.
func TestUserWaypointsComments(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct{ name, want string }{
		{"Bramberg am Wildkogel", "SDC BRAMBERG AM WILDKOGEL"},
		{"Bramberg am WildkogelX", "SDC BRAMBERG AM WILDKOGEL"},
		{"Bramberg am Wildkoge X", "SDC BRAMBERG AM WILDKOGE"},
		{"Mike 1 (LOWI/ARR RWY26)", "SDC MIKE 1 LOWI/ARR RWY26"},
		{"Mike 1 (LOWI/ARR RWY26L)", "SDC MIKE 1 LOWI/ARR RWY26"},
		{"Mike 1 (LOWI ARR/RWY26)", "SDC MIKE 1 LOWI ARR/RWY26"},
		{"Mike 1 (LOWI ARR RW/26)", "SDC MIKE 1 LOWI ARR RW/26"},
		{"Mike 1 (LOWI ARR RWY2/6)", "SDC MIKE 1 LOWI ARR RWY2/"},
		{"A / B // C/", "SDC A B C/"},
		{"/", "SDC M1"},
		{"Echo\\Delta-1", "SDC ECHO DELTA 1"},
	} {
		r := &route.Route{Points: []route.Point{
			{Lat: 47.2, Lon: 11.3, Type: "ReportingPoint", Name: tc.name, Ident: "M1"},
			{Lat: 47.3, Lon: 11.3, Type: "ReportingPoint", Name: "x", Ident: "X"},
		}}

		got, _, _ := strings.Cut(gtn.UserWaypoints(r, nil), "\r\n")
		if want := "M1," + tc.want + ",47.2000000,11.3000000"; got != want {
			t.Errorf("%q: %q, want %q", tc.name, got, want)
		}
	}
}

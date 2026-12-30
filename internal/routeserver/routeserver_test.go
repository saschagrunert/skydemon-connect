package routeserver_test

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"runtime"
	"slices"
	"strings"
	"sync/atomic"
	"testing"
	"testing/synctest"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/flightplan"
	"github.com/saschagrunert/skydemon-connect/internal/route"
	"github.com/saschagrunert/skydemon-connect/internal/routeserver"
	"github.com/saschagrunert/skydemon-connect/internal/testutil"
)

const (
	coui   = "coui://html_ui"
	plugin = "0123456789abcdef"
)

// copyRoute copies the flightplan name of the testdata into dir, saved
// at mod, and returns its path.
func copyRoute(t *testing.T, dir, name string, mod time.Time) string {
	t.Helper()

	path := filepath.Join(dir, name)
	testutil.CopyFile(t, filepath.Join("..", "flightplan", "testdata", name), path, mod)

	return path
}

// pastFiles is a clock past every file's date, for a test in a synctest
// bubble, whose clock starts in 2000: see routeserver.SetNow.
func pastFiles() time.Time { return time.Date(2100, 1, 1, 0, 0, 0, 0, time.UTC) }

func get(t *testing.T, s http.Handler, host, path, origin string) *httptest.ResponseRecorder {
	t.Helper()

	req := httptest.NewRequestWithContext(t.Context(), http.MethodGet, "http://"+host+path, nil)
	req.Host = host

	if origin != "" {
		req.Header.Set("Origin", origin)
	}

	rec := httptest.NewRecorder()
	s.ServeHTTP(rec, req)

	return rec
}

func decode(t *testing.T, rec *httptest.ResponseRecorder) route.Route {
	t.Helper()

	if rec.Code != http.StatusOK {
		t.Fatalf("status %d: %s", rec.Code, rec.Body)
	}

	var r route.Route

	err := json.Unmarshal(rec.Body.Bytes(), &r)
	if err != nil {
		t.Fatal(err)
	}

	return r
}

// The plugin gets each leg's level, and whether it is reached only by the
// leg's end.
func TestRouteLevels(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()
	copyRoute(t, dir, "Moenchengladbach - MAASTRICHTMaastricht Aachen.flightplan", time.Now())

	l := testutil.Log(t)

	s := routeserver.New(&routeserver.Config{Dir: dir, Plugin: plugin, Log: l})
	r := decode(t, get(t, s, routeserver.Addr, "/route?plugin="+plugin, coui))

	// The aircraft only referred to: its fuel's unit is a guess.
	if len(r.Points) != 9 || r.Points[1].LevelFt != 1500 || r.Points[1].LevelAtEnd ||
		r.Points[2].LevelFt != 2000 || !r.Points[2].LevelAtEnd || r.Points[3].LevelFt != 1300 ||
		r.FuelUnit != "L" || r.FuelShown != "L" || !r.FuelUnitAssumed {
		t.Errorf("route %+v", r)
	}
}

// Each point comes with SkyDemon's type, by which the avionics look for a
// navaid or a waypoint at it: a new type is a new route for them.
func TestRouteTypes(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()
	now := time.Now()
	path := copyRoute(t, dir, "Bonn-Hangelar round.flightplan", now)

	s := routeserver.New(&routeserver.Config{Dir: dir, Plugin: plugin, Log: testutil.Log(t)})
	r := decode(t, get(t, s, routeserver.Addr, "/route?plugin="+plugin, coui))

	if len(r.Points) != 8 || r.Points[2].Type != "ReportingPoint" ||
		r.Points[6].Type != "RadioAid" || r.Points[6].Aerodrome || r.Points[7].Type != "Aerodrome" {
		t.Fatalf("route %+v", r)
	}

	b, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}

	err = os.WriteFile(
		path,
		[]byte(strings.Replace(string(b), `ToType="RadioAid"`, `ToType="Unknown"`, 1)),
		0o600,
	)
	if err != nil {
		t.Fatal(err)
	}

	err = os.Chtimes(path, now.Add(time.Second), now.Add(time.Second))
	if err != nil {
		t.Fatal(err)
	}

	retyped := decode(t, get(t, s, routeserver.Addr, "/route?plugin="+plugin, coui))
	if retyped.ID == r.ID || retyped.Points[6].Type != "Unknown" {
		t.Errorf("type changed: %+v", retyped)
	}

	// A point picked on a town comes as one, which the avionics name TWN01
	// and on.
	copyRoute(t, dir, "Plauen - Zwickau.flightplan", now.Add(2*time.Second))

	rec := get(t, s, routeserver.Addr, "/route?plugin="+plugin, coui)

	towns := decode(t, rec)
	if len(towns.Points) != 5 || towns.Points[1].Type != "Town" || towns.Points[1].Aerodrome ||
		towns.Points[3].Type != "Town" || !towns.Points[3].LevelAtEnd ||
		!strings.Contains(rec.Body.String(), `"type":"Town"`) {
		t.Errorf("towns %+v: %s", towns, rec.Body)
	}

	// So does one of the pilot's user waypoints, also the start, which the
	// avionics name USR01 and on: the file has no name of it.
	copyRoute(t, dir, "Meerane - Altenburg.flightplan", now.Add(3*time.Second))

	rec = get(t, s, routeserver.Addr, "/route?plugin="+plugin, coui)

	own := decode(t, rec)
	if len(own.Points) != 6 || own.Points[0].Type != "UserWaypoint" || own.Points[0].Aerodrome ||
		own.Points[3].Type != "UserWaypoint" ||
		!strings.Contains(rec.Body.String(), `"type":"UserWaypoint"`) {
		t.Errorf("user waypoints %+v: %s", own, rec.Body)
	}
}

// The aircraft and the weight and balance come with the route; a change to
// them alone keeps its ID, so the avionics aren't offered it again.
func TestRouteLoads(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()
	now := time.Now()
	path := copyRoute(t, dir, "LeipzigHalle - Karlovy Vary.flightplan", now)

	l := testutil.Log(t)

	s := routeserver.New(&routeserver.Config{Dir: dir, Plugin: plugin, Log: l})
	r := decode(t, get(t, s, routeserver.Addr, "/route?client=efb&plugin="+plugin, coui))

	da40 := route.Aircraft{Name: "Diamond DA40D", Registration: "D-EXXX"}
	if r.Aircraft != da40 || r.Performance == nil || r.Performance.Cruise != "55 %" ||
		r.FuelUnit != "L" || r.FuelShown != "USG" || r.FuelUnitAssumed ||
		len(r.Loads) != 7 ||
		r.Loads[0] != (route.Load{Name: "Main Fuel Tank", Fuel: true, Amount: 74}) ||
		r.Loads[5] != (route.Load{Name: "Baggage", Fuel: false, Amount: 12.5}) {
		t.Fatalf("route %+v", r)
	}

	if p := r.Performance; p == nil || p.Cruise != "55 %" || len(p.Entries) != 17 ||
		p.Entries[1] != (route.CruiseEntry{LevelFt: 2000, Kt: 108, Burn: 13.8}) ||
		p.DescentFpm != 700 || p.TaxiFuel != 8 {
		t.Errorf("performance %+v", r.Performance)
	}

	// For the EFB app's checks of the sim's aircraft and the fuel left.
	if p := r.Profile; p == nil || *p != (route.Profile{
		EmptyKg: 824.6, MaxKg: 1150, EnvelopeMaxKg: 1150, FuelCapacity: 154, FuelUnusable: 6,
		FuelKgPerL: 0.84, ReserveMin: 45,
	}) {
		t.Errorf("profile %+v", r.Profile)
	}

	rewrite := func(old, replacement string, mod time.Time) route.Route {
		t.Helper()

		b, err := os.ReadFile(path)
		if err != nil {
			t.Fatal(err)
		}

		err = os.WriteFile(path, []byte(strings.Replace(string(b), old, replacement, 1)), 0o600)
		if err != nil {
			t.Fatal(err)
		}

		err = os.Chtimes(path, mod, mod)
		if err != nil {
			t.Fatal(err)
		}

		return decode(t, get(t, s, routeserver.Addr, "/route?client=efb&plugin="+plugin, coui))
	}

	loaded := rewrite(`Name="Baggage" Weight="12.50"`, `Name="Baggage" Weight="20.00"`,
		now.Add(time.Second))
	if loaded.ID != r.ID || loaded.Loads[5].Amount != 20 {
		t.Errorf("baggage changed: %+v", loaded)
	}

	moved := rewrite(`Level="4300"`, `Level="4500"`, now.Add(2*time.Second))
	if moved.ID == r.ID {
		t.Errorf("level changed, same ID: %+v", moved)
	}
}

// A route of 0 for all its fuel, or all its payload, as SkyDemon saves one
// whose weight and balance nobody filled in, plans none of it, so that the
// aircraft keeps its own; a single tank or seat of 0 is planned empty.
func TestRouteLoadsUnfilled(t *testing.T) {
	t.Parallel()

	fuel := []route.Load{
		{Name: "Main Tank", Fuel: true, Amount: 100}, {Name: "Tip Tank", Fuel: true},
	}
	seats := []route.Load{{Name: "Pilot", Amount: 80}, {Name: "Passenger"}}
	noFuel := []route.Load{{Name: "Main Tank", Fuel: true}, {Name: "Tip Tank", Fuel: true}}
	noSeats := []route.Load{{Name: "Pilot"}, {Name: "Passenger"}}

	for _, tc := range []struct {
		name         string
		loads, wants []route.Load
	}{
		{"filled", slices.Concat(fuel, seats), slices.Concat(fuel, seats)},
		{"all 0", slices.Concat(noFuel, noSeats), []route.Load{}},
		{"no fuel", slices.Concat(noFuel, seats), seats},
		{"no payload", slices.Concat(fuel, noSeats), fuel},
		{"no tanks, e.g. a glider", seats, seats},
		{"none", nil, []route.Load{}},
	} {
		dir := t.TempDir()
		testutil.WriteFile(t, filepath.Join(dir, "Unfilled.flightplan"),
			string(flightplan.FormatRoutes(&flightplan.Route{
				Points: []route.Point{
					{Lat: 50, Lon: 7, Type: route.TypeAerodrome},
					{Lat: 50, Lon: 8, Type: route.TypeAerodrome},
				},
				Loads: tc.loads,
			})))

		s := routeserver.New(&routeserver.Config{Dir: dir, Plugin: plugin, Log: testutil.Log(t)})

		got := decode(t, get(t, s, routeserver.Addr, "/route?client=efb&plugin="+plugin, coui))
		if got.Loads == nil || !slices.Equal(got.Loads, tc.wants) {
			t.Errorf("%s: loads %+v, want %+v", tc.name, got.Loads, tc.wants)
		}
	}
}

// A route that only refers to its aircraft gets it from SkyDemon's
// Aircraft folder beside the nearest Routes, as it is now: one added or
// changed after the route was saved counts.
func TestRouteAircraftFile(t *testing.T) {
	t.Parallel()

	root := t.TempDir()
	routes := filepath.Join(root, "Routes", "2026")
	aircraft := filepath.Join(root, "Aircraft")

	for _, d := range []string{routes, aircraft} {
		err := os.MkdirAll(d, 0o700)
		if err != nil {
			t.Fatal(err)
		}
	}

	now := time.Now()
	copyRoute(t, routes, "Bonn-Hangelar round.flightplan", now)

	l, out := testutil.Logger()
	s := routeserver.New(&routeserver.Config{Dir: routes, Plugin: plugin, Log: l})
	fetch := func() route.Route {
		t.Helper()

		return decode(t, get(t, s, routeserver.Addr, "/route?client=efb&plugin="+plugin, coui))
	}

	if r := fetch(); r.Performance != nil || r.Profile != nil || !r.FuelUnitAssumed {
		t.Fatalf("without the file: %+v", r)
	}

	// Added: the folder changed.
	file := copyRoute(t, aircraft, "Diamond DA40D (D-EXXX).aircraft", now)
	touch(t, aircraft, now.Add(time.Second))

	da40 := route.Aircraft{Name: "Diamond DA40D", Registration: "D-EXXX"}
	if r := fetch(); r.Aircraft != da40 || r.Performance == nil || r.Performance.Cruise != "55 %" ||
		r.Profile == nil || r.Profile.EmptyKg != 824.6 || r.FuelUnitAssumed || !r.Loads[0].Fuel {
		t.Errorf("route %+v", r)
	}

	if !strings.Contains(out.String(), "aircraft D-EXXX from "+file) {
		t.Errorf("log:\n%s", out.String())
	}

	// Changed: the file did.
	b, err := os.ReadFile(file)
	if err != nil {
		t.Fatal(err)
	}

	b = []byte(strings.Replace(string(b), `EmptyWeight="824.600000"`, `EmptyWeight="830"`, 1))

	err = os.WriteFile(file, b, 0o600)
	if err != nil {
		t.Fatal(err)
	}

	touch(t, file, now.Add(2*time.Second))

	if r := fetch(); r.Profile == nil || r.Profile.EmptyKg != 830 {
		t.Errorf("changed: %+v", r.Profile)
	}

	// Its profile renamed: the first is used instead, and logged.
	b = []byte(strings.Replace(string(b), `Name="55 %"`, `Name="Eco"`, 1))

	err = os.WriteFile(file, b, 0o600)
	if err != nil {
		t.Fatal(err)
	}

	touch(t, file, now.Add(3*time.Second))

	if r := fetch(); r.Performance == nil || r.Performance.Cruise != "Eco" ||
		len(r.Performance.Entries) == 0 {
		t.Errorf("profile gone: %+v", r.Performance)
	}
}

// The aircraft files that couldn't be read, each an error of its own,
// are logged on the one line of the route whose aircraft isn't found.
func TestRouteAircraftErrorsOneLine(t *testing.T) {
	t.Parallel()

	root := t.TempDir()
	routes := filepath.Join(root, "Routes")
	aircraft := filepath.Join(root, "Aircraft")

	for _, d := range []string{routes, aircraft} {
		err := os.MkdirAll(d, 0o700)
		if err != nil {
			t.Fatal(err)
		}
	}

	mod := time.Date(2026, 5, 1, 10, 0, 0, 0, time.UTC)
	copyRoute(t, routes, "Bonn-Hangelar round.flightplan", mod)

	damaged := []string{"Diamond DA40D (D-EXXX).aircraft", "Other.aircraft"}
	for _, name := range damaged {
		err := os.WriteFile(filepath.Join(aircraft, name), []byte("<Aircraft"), 0o600)
		if err != nil {
			t.Fatal(err)
		}
	}

	l, out := testutil.Logger()
	s := routeserver.New(&routeserver.Config{Dir: routes, Plugin: plugin, Log: l})

	r := decode(t, get(t, s, routeserver.Addr, "/route?client=efb&plugin="+plugin, coui))
	if r.Performance != nil {
		t.Error("performance of damaged aircraft files")
	}

	var line string

	for l := range strings.Lines(out.String()) {
		if strings.Contains(l, "not found in") {
			line = l
		}
	}

	for _, name := range damaged {
		if !strings.Contains(line, name) {
			t.Errorf("%s not on the line %q:\n%s", name, line, out.String())
		}
	}
}

// A route whose aircraft's file couldn't be read, e.g. read while SkyDemon
// wrote it, is served without it, and read again later, less often each
// time, although neither the file's nor the folder's time changed: found
// then, it counts; meanwhile nothing is logged again.
func TestRouteAircraftRetried(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		root := t.TempDir()
		routes := filepath.Join(root, "Routes")
		aircraft := filepath.Join(root, "Aircraft")

		for _, d := range []string{routes, aircraft} {
			err := os.MkdirAll(d, 0o700)
			if err != nil {
				t.Fatal(err)
			}
		}

		mod := time.Date(2026, 5, 1, 10, 0, 0, 0, time.UTC)
		copyRoute(t, routes, "Bonn-Hangelar round.flightplan", mod)
		file := copyRoute(t, aircraft, "Diamond DA40D (D-EXXX).aircraft", mod)
		touch(t, aircraft, mod)

		whole, err := os.ReadFile(file)
		if err != nil {
			t.Fatal(err)
		}

		write := func(b []byte, saved time.Time) {
			t.Helper()

			err := os.WriteFile(file, b, 0o600)
			if err != nil {
				t.Fatal(err)
			}

			touch(t, file, saved)
		}

		l, out := testutil.Logger()
		s := routeserver.New(&routeserver.Config{Dir: routes, Plugin: plugin, Log: l})
		routeserver.SetNow(s, pastFiles)

		performance := func() bool {
			t.Helper()

			r := decode(t, get(t, s, routeserver.Addr, "/route?client=efb&plugin="+plugin, coui))

			return r.Performance != nil
		}

		if !performance() {
			t.Fatal("no performance at first")
		}

		// Half written, then whole, in place: the folder didn't change.
		write(whole[:len(whole)/2], mod.Add(time.Second))
		time.Sleep(2 * time.Second)

		if performance() {
			t.Error("performance of half a file")
		}

		time.Sleep(3 * time.Second)

		if performance() {
			t.Error("performance of half a file, read again")
		}

		write(whole, mod.Add(2*time.Second))
		time.Sleep(3 * time.Second)

		if performance() {
			t.Error("read again after 3 s, not 6")
		}

		time.Sleep(3 * time.Second)

		if !performance() {
			t.Errorf("not read again:\n%s", out.String())
		}

		if n := strings.Count(out.String(), "not found in"); n != 1 {
			t.Errorf("logged %d times:\n%s", n, out.String())
		}

		if n := strings.Count(out.String(), "aircraft D-EXXX from "); n != 2 {
			t.Errorf("found, logged %d times:\n%s", n, out.String())
		}
	})
}

// A route file that failed to read, then read while its aircraft's still
// fails, waits for the aircraft as long as one read at once does: up to
// ten minutes, as each read may read all of SkyDemon's aircraft.
func TestRouteAircraftRetriedAfterRoute(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		root := t.TempDir()
		routes := filepath.Join(root, "Routes")
		aircraft := filepath.Join(root, "Aircraft")

		for _, d := range []string{routes, aircraft} {
			err := os.MkdirAll(d, 0o700)
			if err != nil {
				t.Fatal(err)
			}
		}

		mod := time.Date(2026, 5, 1, 10, 0, 0, 0, time.UTC)
		plan := copyRoute(t, routes, "Bonn-Hangelar round.flightplan", mod)
		file := copyRoute(t, aircraft, "Diamond DA40D (D-EXXX).aircraft", mod)

		// Each half written, then whole, of the same time: the plan of the
		// same size too, so that only a retry reads it.
		mend := func(path string, pad bool) func() {
			whole, err := os.ReadFile(path)
			if err != nil {
				t.Fatal(err)
			}

			half := bytes.Clone(whole[:len(whole)/2])
			if pad {
				half = append(half, make([]byte, len(whole)-len(half))...)
			}

			write := func(b []byte) {
				err := os.WriteFile(path, b, 0o600)
				if err != nil {
					t.Fatal(err)
				}

				touch(t, path, mod)
			}
			write(half)

			return func() { write(whole) }
		}
		mendPlan, mendAircraft := mend(plan, true), mend(file, false)

		touch(t, aircraft, mod)

		l, out := testutil.Logger()
		s := routeserver.New(&routeserver.Config{Dir: routes, Plugin: plugin, Log: l})
		routeserver.SetNow(s, pastFiles)

		get(t, s, routeserver.Addr, "/route?client=efb&plugin="+plugin, coui)
		mendPlan()

		performance := func() bool {
			r := decode(t, get(t, s, routeserver.Addr, "/route?client=efb&plugin="+plugin, coui))

			return r.Performance != nil
		}

		for range 4 * 60 {
			time.Sleep(15 * time.Second)

			if performance() {
				t.Fatal("performance of half a file")
			}
		}

		mendAircraft()

		waited := time.Duration(0)
		for !performance() {
			if waited > 11*time.Minute {
				t.Fatalf("not read again:\n%s", out.String())
			}

			time.Sleep(15 * time.Second)

			waited += 15 * time.Second
		}

		if waited <= 2*time.Minute {
			t.Errorf("read again after %v, as often as a route that fails", waited)
		}
	})
}

// A route that refers to an aircraft SkyDemon doesn't have, after one that
// holds its own, is read once.
func TestRouteAircraftMissingReadOnce(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		root := t.TempDir()
		routes := filepath.Join(root, "Routes")

		for _, d := range []string{routes, filepath.Join(root, "Aircraft")} {
			err := os.MkdirAll(d, 0o700)
			if err != nil {
				t.Fatal(err)
			}
		}

		mod := time.Date(2026, 5, 1, 10, 0, 0, 0, time.UTC)
		copyRoute(t, routes, "LeipzigHalle - Karlovy Vary.flightplan", mod)

		l, out := testutil.Logger()
		s := routeserver.New(&routeserver.Config{Dir: routes, Plugin: plugin, Log: l})
		routeserver.SetNow(s, pastFiles)

		poll := func() { get(t, s, routeserver.Addr, "/route?client=efb&plugin="+plugin, coui) }
		poll()
		copyRoute(t, routes, "Bonn-Hangelar round.flightplan", mod.Add(time.Hour))

		for range 5 {
			time.Sleep(15 * time.Second)
			poll()
		}

		if n := strings.Count(out.String(), "not found in"); n != 1 {
			t.Errorf("logged %d times:\n%s", n, out.String())
		}
	})
}

// A route read while SkyDemon was still writing it, its file already of
// its final size and time, is read again a few seconds later, then less
// often, and the error isn't logged again.
func TestRouteRetriedAfterLoadError(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		dir := t.TempDir()
		mod := time.Date(2026, 5, 1, 10, 0, 0, 0, time.UTC)
		path := copyRoute(t, dir, "Padova - TrevisoS.Angelo.flightplan", mod)

		whole, err := os.ReadFile(path)
		if err != nil {
			t.Fatal(err)
		}

		write := func(b []byte) {
			t.Helper()

			err := os.WriteFile(path, b, 0o600)
			if err != nil {
				t.Fatal(err)
			}

			touch(t, path, mod)
		}

		half := make([]byte, len(whole))
		copy(half, whole[:len(whole)/2])
		write(half)

		l, out := testutil.Logger()
		s := routeserver.New(&routeserver.Config{Dir: dir, Plugin: plugin, Log: l})
		status := func() int {
			return get(t, s, routeserver.Addr, "/route?plugin="+plugin, coui).Code
		}

		if got := status(); got != http.StatusNotFound {
			t.Fatalf("half written: %d", got)
		}

		time.Sleep(3 * time.Second) // still half written: tried again

		if got := status(); got != http.StatusNotFound {
			t.Fatalf("half written: %d", got)
		}

		write(whole)

		if got := status(); got != http.StatusNotFound {
			t.Errorf("read again at once: %d", got)
		}

		time.Sleep(3 * time.Second)

		if got := status(); got != http.StatusNotFound {
			t.Errorf("read again after 3 s, not 6: %d", got)
		}

		time.Sleep(3 * time.Second)

		if got := status(); got != http.StatusOK {
			t.Errorf("not read again: %d", got)
		}

		if n := strings.Count(out.String(), "Padova - TrevisoS.Angelo.flightplan: parse"); n != 1 {
			t.Errorf("error logged %d times:\n%s", n, out.String())
		}
	})
}

// A route that can't be read as it is saved, e.g. still being written or
// held by another program, leaves the plugins the route before, without a
// reason, for 30 s, also through its retries meanwhile; then why not.
func TestRouteBeingWritten(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		dir := t.TempDir()
		mod := time.Date(2026, 5, 1, 10, 0, 0, 0, time.UTC)
		copyRoute(t, dir, "LeipzigHalle - Holzdorf.flightplan", mod)

		s := routeserver.New(&routeserver.Config{Dir: dir, Plugin: plugin, Log: testutil.Log(t)})
		routeserver.SetNow(s, pastFiles)

		ask := func() *httptest.ResponseRecorder {
			return get(t, s, routeserver.Addr, "/route?client=efb&plugin="+plugin, coui)
		}

		before := decode(t, ask())

		path := filepath.Join(dir, "Padova - TrevisoS.Angelo.flightplan")

		err := os.WriteFile(path, []byte("<Flight"), 0o600)
		if err != nil {
			t.Fatal(err)
		}

		touch(t, path, mod.Add(time.Minute))

		if got := decode(t, ask()); got.ID != before.ID {
			t.Errorf("being written: %+v", got)
		}

		for _, wait := range []time.Duration{
			3 * time.Second, 6 * time.Second, 12 * time.Second, 8 * time.Second,
		} {
			time.Sleep(wait)

			if got := decode(t, ask()); got.ID != before.ID {
				t.Errorf("%s later: %+v", wait, got)
			}
		}

		time.Sleep(time.Second)

		rec := ask()
		if rec.Code != http.StatusNotFound ||
			reason(t, rec) != "the route saved last can't be read: see the log" {
			t.Errorf("after 30 s: status %d: %s", rec.Code, rec.Body)
		}

		// Written, it is the route.
		copyRoute(t, dir, "Padova - TrevisoS.Angelo.flightplan", mod.Add(2*time.Minute))

		if got := decode(t, ask()); got.Name != "Padova - TrevisoS.Angelo" {
			t.Errorf("written: %+v", got)
		}
	})
}

// A route that can't be read, saved while none is served, tells why, the
// plugins and the tray, once its first retry failed too, as SkyDemon may
// still be writing it: not for the 30 s a route before is held.
func TestRouteUnreadableWithoutRoute(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		dir := t.TempDir()
		s := routeserver.New(&routeserver.Config{Dir: dir, Plugin: plugin, Log: testutil.Log(t)})
		routeserver.SetNow(s, pastFiles)

		ask := func() *httptest.ResponseRecorder {
			return get(t, s, routeserver.Addr, "/route?client=efb&plugin="+plugin, coui)
		}

		if rec := ask(); rec.Code != http.StatusNotFound || reason(t, rec) != "" {
			t.Fatalf("empty: status %d: %s", rec.Code, rec.Body)
		}

		path := filepath.Join(dir, "Padova - TrevisoS.Angelo.flightplan")

		err := os.WriteFile(path, []byte("<broken"), 0o600)
		if err != nil {
			t.Fatal(err)
		}

		touch(t, path, time.Date(2026, 5, 1, 10, 0, 0, 0, time.UTC))

		if rec := ask(); rec.Code != http.StatusNotFound || reason(t, rec) != "" {
			t.Errorf("saved: status %d: %s", rec.Code, rec.Body)
		}

		const why = "the route saved last can't be read: see the log"

		for range 2 {
			time.Sleep(3 * time.Second)

			rec := ask()
			if rec.Code != http.StatusNotFound || reason(t, rec) != why ||
				s.Status() != "No route: "+why {
				t.Errorf("retried: status %d: %s, tray %q", rec.Code, rec.Body, s.Status())
			}
		}
	})
}

// The Routes folder failing, e.g. as another program holds it, leaves
// the plugins the route before for 30 s, then why not; each change from
// a route to none and back is logged, with why, once.
func TestRouteHeldThroughFolderError(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		dir := filepath.Join(t.TempDir(), "Routes")

		err := os.Mkdir(dir, 0o700)
		if err != nil {
			t.Fatal(err)
		}

		copyRoute(t, dir, "LeipzigHalle - Holzdorf.flightplan",
			time.Date(2026, 5, 1, 10, 0, 0, 0, time.UTC))

		l, out := testutil.Logger()
		s := routeserver.New(&routeserver.Config{Dir: dir, Plugin: plugin, Log: l})
		routeserver.SetNow(s, pastFiles)

		ask := func() *httptest.ResponseRecorder {
			return get(t, s, routeserver.Addr, "/route?client=efb&plugin="+plugin, coui)
		}

		before := decode(t, ask())

		err = os.Rename(dir, dir+"-held")
		if err != nil {
			t.Fatal(err)
		}

		for _, wait := range []time.Duration{0, 10 * time.Second, 19 * time.Second} {
			time.Sleep(wait)

			if got := decode(t, ask()); got.ID != before.ID {
				t.Errorf("%s later: %+v", wait, got)
			}
		}

		time.Sleep(time.Second)

		for range 2 {
			rec := ask()
			if rec.Code != http.StatusNotFound ||
				reason(t, rec) != "SkyDemon's Routes folder not found" {
				t.Errorf("after 30 s: status %d: %s", rec.Code, rec.Body)
			}
		}

		err = os.Rename(dir+"-held", dir)
		if err != nil {
			t.Fatal(err)
		}

		for range 2 {
			if got := decode(t, ask()); got.ID != before.ID {
				t.Errorf("back: %+v", got)
			}
		}

		log := out.String()
		for text, n := range map[string]int{
			"route: no route for the EFB: SkyDemon's Routes folder not found\n": 1,
			"route: \"LeipzigHalle - Holzdorf\" for the EFB again\n":            1,
			"no route for":      1,
			"for the EFB again": 1,
			"Routes folder":     2,
		} {
			if got := strings.Count(log, text); got != n {
				t.Errorf("%q logged %d times, not %d:\n%s", text, got, n, log)
			}
		}
	})
}

// Without a route saved yet, the plugins' answer says no reason; the log
// says why once. The route saved then is logged as served, not as got
// again.
func TestNoRouteYetLogged(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()
	l, out := testutil.Logger()
	s := routeserver.New(&routeserver.Config{Dir: dir, Plugin: plugin, Log: l})
	routeserver.SetCacheFor(s, 0)

	for range 2 {
		rec := get(t, s, routeserver.Addr, "/route?client=efb&plugin="+plugin, coui)
		if rec.Code != http.StatusNotFound || reason(t, rec) != "" {
			t.Errorf("status %d: %s", rec.Code, rec.Body)
		}
	}

	if n := strings.Count(out.String(), "route: no route for the EFB: none saved yet\n"); n != 1 {
		t.Errorf("logged %d times:\n%s", n, out)
	}

	copyRoute(t, dir, "LeipzigHalle - Holzdorf.flightplan", time.Now().Add(-time.Minute))

	if rec := get(t, s, routeserver.Addr, "/route?client=efb&plugin="+plugin, coui); rec.Code !=
		http.StatusOK {
		t.Fatalf("saved: status %d: %s", rec.Code, rec.Body)
	}

	if log := out.String(); !strings.Contains(log,
		"route: \"LeipzigHalle - Holzdorf\", 5 points, for the EFB\n") ||
		strings.Contains(log, "again") {
		t.Errorf("saved:\n%s", log)
	}
}

// touch sets the modification time of path.
func touch(t *testing.T, path string, mod time.Time) {
	t.Helper()

	err := os.Chtimes(path, mod, mod)
	if err != nil {
		t.Fatal(err)
	}
}

func TestNewestRoute(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()
	now := time.Now()

	copyRoute(t, dir, "LeipzigHalle - Holzdorf.flightplan", now.Add(-time.Hour))
	newer := copyRoute(t, dir, "Padova - TrevisoS.Angelo.flightplan", now)

	l, out := testutil.Logger()

	s := routeserver.New(&routeserver.Config{Dir: dir, Plugin: plugin, Log: l})

	rec := get(t, s, routeserver.Addr, "/route?plugin="+plugin, coui)
	r := decode(t, rec)

	if r.Name != "Padova - TrevisoS.Angelo" || len(r.Points) != 2 || !r.Points[0].Aerodrome ||
		r.Points[0].LevelFt != 0 || r.Points[1].LevelFt != 2000 || r.Points[1].Type != "Aerodrome" ||
		r.LevelFt != 2000 || !r.VFR || r.ID == "" {
		t.Errorf("route %+v", r)
	}

	if rec.Header().Get("Access-Control-Allow-Origin") != coui ||
		rec.Header().Get("Cache-Control") != "no-store" ||
		rec.Header().Get(routeserver.PluginHeader) != plugin ||
		rec.Header().Get("Access-Control-Expose-Headers") !=
			routeserver.PluginHeader+", "+routeserver.G1000Header+", "+
				routeserver.ProofHeader+", Content-Length" {
		t.Errorf("headers %v", rec.Header())
	}

	// The same file again: the same ID, logged once; a request not of the
	// plugin, e.g. from curl, is no fetch of the G1000's.
	again := decode(t, get(t, s, routeserver.Addr, "/route?plugin="+plugin, coui))
	if again.ID != r.ID {
		t.Errorf("ID changed to %q", again.ID)
	}

	if curl := decode(t, get(t, s, routeserver.Addr, "/route", "")); curl.ID != r.ID {
		t.Errorf("curl got %q", curl.ID)
	}

	want := `"Padova - TrevisoS.Angelo", 2 points, for the G1000`
	if n := strings.Count(out.String(), want); n != 1 {
		t.Errorf("logged %d times:\n%s", n, out.String())
	}

	// Saved again with changes: a new ID.
	b, err := os.ReadFile(newer)
	if err != nil {
		t.Fatal(err)
	}

	edited := strings.Replace(string(b), `Level="2000"`, `Level="2500"`, 1)

	err = os.WriteFile(newer, []byte(edited), 0o600)
	if err != nil {
		t.Fatal(err)
	}

	err = os.Chtimes(newer, now.Add(time.Second), now.Add(time.Second))
	if err != nil {
		t.Fatal(err)
	}

	changed := decode(t, get(t, s, routeserver.Addr, "/route?plugin="+plugin, coui))
	if changed.ID == r.ID || changed.LevelFt != 2500 {
		t.Errorf("after saving again %+v", changed)
	}
}

// A route dated ahead of the PC's clock, e.g. saved on a PC whose clock
// is ahead and synced by OneDrive, counts as saved when it was first
// seen, as the log says once: a route saved after that is the newest,
// although dated before it. One found by the first look of a start,
// without a record, counts as older than any other, as it may have come
// long ago: it never beats a route saved before. The first sights are
// kept for the next start; a file of them that can't be read is logged
// and left out.
func TestRouteDatedAhead(t *testing.T) {
	t.Parallel()

	dir, app := t.TempDir(), t.TempDir()
	kept := filepath.Join(app, "ahead.json")
	now := time.Now()

	copyRoute(t, dir, "LeipzigHalle - Holzdorf.flightplan", now.Add(-time.Hour))
	copyRoute(t, dir, "Padova - TrevisoS.Angelo.flightplan", now.Add(24*time.Hour))

	l, out := testutil.Logger()
	s := routeserver.New(&routeserver.Config{Dir: dir, Plugin: plugin, Log: l, AheadFile: kept})

	r := decode(t, get(t, s, routeserver.Addr, "/route?plugin="+plugin, coui))
	if r.Name != "LeipzigHalle - Holzdorf" {
		t.Fatalf("an unknown route dated ahead beat one saved before: %q", r.Name)
	}

	// Alone, it is the route, saved at a time not known.
	single := t.TempDir()
	stale := copyRoute(t, single, "Padova - TrevisoS.Angelo.flightplan", now.Add(24*time.Hour))
	lone, loneOut := testutil.Logger()
	one := routeserver.New(&routeserver.Config{Dir: single, Plugin: plugin, Log: lone})

	alone := decode(t, get(t, one, routeserver.Addr, "/route?plugin="+plugin, coui))
	if alone.Name != "Padova - TrevisoS.Angelo" || alone.SavedAt != 0 ||
		!strings.Contains(loneOut.String(), stale+" is dated") ||
		!strings.Contains(loneOut.String(), "wasn't seen before") {
		t.Fatalf("alone %q saved at %d, log:\n%s", alone.Name, alone.SavedAt, loneOut.String())
	}

	// One that comes while it runs counts as saved then.
	time.Sleep(10 * time.Millisecond)

	ahead := copyRoute(t, dir, "Bonn-Hangelar round.flightplan", time.Now().Add(24*time.Hour))

	got := decode(t, get(t, s, routeserver.Addr, "/route?plugin="+plugin, coui))
	if got.Name != "Bonn-Hangelar round" || got.SavedAt > time.Now().UnixMilli() ||
		got.SavedAt == 0 {
		t.Fatalf("route %q saved at %d", got.Name, got.SavedAt)
	}

	again := decode(t, get(t, s, routeserver.Addr, "/route?plugin="+plugin, coui))
	if again.ID != got.ID || again.SavedAt != got.SavedAt ||
		strings.Count(out.String(), ahead+" is dated") != 1 {
		t.Errorf("again %q saved at %d, log:\n%s", again.Name, again.SavedAt, out.String())
	}

	// The next start knows when each came: the same route, saved at the
	// same time.
	next := routeserver.New(&routeserver.Config{Dir: dir, Plugin: plugin, Log: l, AheadFile: kept})

	r = decode(t, get(t, next, routeserver.Addr, "/route?plugin="+plugin, coui))
	if r.ID != got.ID || r.SavedAt != got.SavedAt {
		t.Errorf("next start: %q saved at %d", r.Name, r.SavedAt)
	}

	// Saved after it was first seen, though dated before its date.
	time.Sleep(10 * time.Millisecond)
	copyRoute(t, dir, "Kamenz - Rothenburg.flightplan", time.Now().Add(-time.Millisecond))

	if got := decode(t, get(t, s, routeserver.Addr, "/route?plugin="+plugin, coui)); got.Name !=
		"Kamenz - Rothenburg" {
		t.Errorf("saved after it: %q", got.Name)
	}

	// A record that can't be read: logged, and each counts as not known.
	err := os.WriteFile(kept, []byte("{"), 0o600)
	if err != nil {
		t.Fatal(err)
	}

	broken, logged := testutil.Logger()
	routeserver.New(&routeserver.Config{Dir: dir, Plugin: plugin, Log: broken, AheadFile: kept})

	if !strings.Contains(logged.String(), "route: the routes dated ahead of this PC's clock: ") {
		t.Errorf("log:\n%s", logged.String())
	}
}

// A route dated a little ahead, within the tolerance, e.g. of a PC whose
// clock is a minute fast, counts as saved when first seen, as the log
// says once, not anew at each look: a route saved after that is the
// newest.
func TestRouteDatedALittleAhead(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()
	ahead := copyRoute(t, dir, "Bonn-Hangelar round.flightplan", time.Now().Add(time.Minute))

	l, out := testutil.Logger()
	s := routeserver.New(&routeserver.Config{Dir: dir, Plugin: plugin, Log: l})

	got := decode(t, get(t, s, routeserver.Addr, "/route?plugin="+plugin, coui))
	if got.Name != "Bonn-Hangelar round" || got.SavedAt == 0 {
		t.Fatalf("route %q saved at %d", got.Name, got.SavedAt)
	}

	time.Sleep(10 * time.Millisecond)

	again := decode(t, get(t, s, routeserver.Addr, "/route?plugin="+plugin, coui))
	if again.SavedAt != got.SavedAt || strings.Count(out.String(), ahead+" is dated") != 1 {
		t.Errorf("again saved at %d, not %d, log:\n%s", again.SavedAt, got.SavedAt, out.String())
	}

	time.Sleep(10 * time.Millisecond)
	copyRoute(t, dir, "Kamenz - Rothenburg.flightplan", time.Now().Add(-time.Millisecond))

	if got := decode(t, get(t, s, routeserver.Addr, "/route?plugin="+plugin, coui)); got.Name !=
		"Kamenz - Rothenburg" {
		t.Errorf("saved after it: %q", got.Name)
	}
}

// A G1000 that runs another plugin than the one installed, as after an
// update until MSFS restarts, is logged once; the plugin learns of it from
// the header, also without a route.
func TestOtherPlugin(t *testing.T) {
	t.Parallel()

	l, out := testutil.Logger()

	s := routeserver.New(&routeserver.Config{Dir: t.TempDir(), Plugin: plugin, Log: l})

	for _, path := range []string{"/route?plugin=" + plugin, "/route?plugin=old", "/route?plugin=old"} {
		rec := get(t, s, routeserver.Addr, path, coui)
		if rec.Code != http.StatusNotFound || rec.Header().Get(routeserver.PluginHeader) != plugin {
			t.Errorf("%s: status %d, headers %v", path, rec.Code, rec.Header())
		}
	}

	if n := strings.Count(out.String(), "another plugin"); n != 1 ||
		!strings.Contains(out.String(), `asked for the first time, from origin "coui://html_ui"`) {
		t.Errorf("logged %d times:\n%s", n, out.String())
	}
}

// While SkyDemon routes are off, a client's first request is logged only
// from the sim's origin: a web page's, e.g. an image's without one, would
// take the plugin's place in the log.
func TestRoutesOffFirstAskFromSim(t *testing.T) {
	t.Parallel()

	l, out := testutil.Logger()
	s := routeserver.New(&routeserver.Config{Log: l, Off: true})

	get(t, s, routeserver.Addr, "/route?plugin="+plugin+"&client=efb", "")

	if strings.Contains(out.String(), "asked for the first time") {
		t.Errorf("a request without the sim's origin logged:\n%s", out)
	}

	get(t, s, routeserver.Addr, "/route?plugin="+plugin+"&client=efb", coui)

	if !strings.Contains(out.String(), "the EFB asked for the first time; told that SkyDemon "+
		"routes are off") {
		t.Errorf("the EFB's first request not logged:\n%s", out)
	}
}

// While SkyDemon routes are off, what a cockpit set-up logged of how it
// set the cockpit is logged too, as the plugins drop it at any answer;
// not from a request outside the sim.
func TestRoutesOffNotesLogged(t *testing.T) {
	t.Parallel()

	l, out := testutil.Logger()
	s := routeserver.New(&routeserver.Config{Log: l, Off: true})
	notes := "&" + routeserver.NotesParam + "=" + url.QueryEscape("ALT 700 stepped\nfuel set")

	get(t, s, routeserver.Addr, "/route?plugin="+plugin+notes+"%20by%20a%20page", "")
	get(t, s, routeserver.Addr, "/route?plugin="+plugin+notes, coui)
	get(t, s, routeserver.Addr, "/route?plugin="+plugin+"&client=efb"+notes, coui)

	log := out.String()
	for text, n := range map[string]int{
		"route: the G1000's cockpit set-up: ALT 700 stepped\n": 1,
		"route: the G1000's cockpit set-up: fuel set\n":        1,
		"route: the EFB's cockpit set-up: fuel set\n":          1,
		"by a page": 0,
	} {
		if got := strings.Count(log, text); got != n {
			t.Errorf("%q logged %d times, not %d:\n%s", text, got, n, log)
		}
	}
}

// While an update of the plugin waits for MSFS to close, the header says
// so rather than give the new plugin's ID, and the log that MSFS runs the
// older one; while one is refused, it says that, also while one waits;
// once updated, the ID.
func TestPluginUpdating(t *testing.T) {
	t.Parallel()

	l, out := testutil.Logger()

	var updating, refused atomic.Bool

	updating.Store(true)

	s := routeserver.New(&routeserver.Config{
		Dir: t.TempDir(), Plugin: plugin, Log: l, Updating: updating.Load, Refused: refused.Load,
	})

	header := func(id string) string {
		return get(t, s, routeserver.Addr, "/route?plugin="+id, coui).Header().
			Get(routeserver.PluginHeader)
	}

	// The plugin installed, e.g. of another installation, is told its ID.
	if got := header(plugin); got != plugin {
		t.Errorf("updating, the plugin installed: header %q", got)
	}

	if got := header("old"); got != routeserver.PluginUpdating {
		t.Errorf("updating: header %q", got)
	}

	want := "route: MSFS runs an older plugin, which is updated once MSFS has closed"
	if !strings.Contains(out.String(), want) || strings.Contains(out.String(), "restart") {
		t.Errorf("log:\n%s", out.String())
	}

	refused.Store(true)

	if got := header("old"); got != routeserver.PluginRefused {
		t.Errorf("refused: header %q", got)
	}

	if got := header(plugin); got != plugin {
		t.Errorf("refused, the plugin installed: header %q", got)
	}

	refused.Store(false)
	updating.Store(false)

	if got := header("old"); got != plugin {
		t.Errorf("updated: header %q", got)
	}

	// Refused from the start: the log says so.
	l, out = testutil.Logger()

	refused.Store(true)

	s = routeserver.New(&routeserver.Config{
		Dir: t.TempDir(), Plugin: plugin, Log: l, Updating: updating.Load, Refused: refused.Load,
	})

	if got := header("old"); got != routeserver.PluginRefused ||
		!strings.Contains(out.String(), "doesn't update: see the tray") {
		t.Errorf("refused at first: header %q; log:\n%s", got, out.String())
	}
}

// The EFB app learns from a header whether the G1000 plugin asks for
// routes, and so loads them, in the aircraft flown: until G1000Fresh
// after its last request.
func TestG1000ForEFB(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		l, out := testutil.Logger()

		dir := t.TempDir()
		copyRoute(t, dir, "Padova - TrevisoS.Angelo.flightplan", time.Now())

		s := routeserver.New(&routeserver.Config{Dir: dir, Plugin: plugin, Log: l})
		efb := "/route?client=efb&plugin=" + plugin

		g1000 := func() string {
			rec := get(t, s, routeserver.Addr, efb, coui)
			if rec.Code != http.StatusOK || !strings.Contains(
				rec.Header().Get("Access-Control-Expose-Headers"), routeserver.G1000Header) {
				t.Errorf("EFB: status %d, headers %v", rec.Code, rec.Header())
			}

			return rec.Header().Get(routeserver.G1000Header)
		}

		if h := g1000(); h != "" {
			t.Errorf("no G1000 yet: header %q", h)
		}

		rec := get(t, s, routeserver.Addr, "/route?plugin="+plugin, coui)
		if rec.Code != http.StatusOK || rec.Header().Get(routeserver.G1000Header) != "" {
			t.Errorf("G1000: status %d, headers %v", rec.Code, rec.Header())
		}

		time.Sleep(routeserver.G1000Fresh - time.Second)

		if h := g1000(); h != "1" {
			t.Errorf("G1000 asking: header %q", h)
		}

		time.Sleep(time.Second)

		if h := g1000(); h != "" {
			t.Errorf("G1000 gone: header %q", h)
		}

		for _, want := range []string{
			`the EFB asked for the first time, from origin "coui://html_ui"`,
			`the G1000 asked for the first time`,
			`for the EFB`, `for the G1000`,
		} {
			if !strings.Contains(out.String(), want) {
				t.Errorf("no %q in:\n%s", want, out.String())
			}
		}
	})
}

// The header names the avionics whose route plugin asked last, by the
// query parameter client of its requests: "1" for the G1000's, which
// sends none, as the EFB apps of older versions read it.
func TestAvionicsForEFB(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		query, header, log string
	}{
		{"", "1", "the G1000"},
		{"&client=" + routeserver.ClientG3000, "G3000", "the G3000"},
		{"&client=" + routeserver.ClientG3X, "G3X Touch", "the G3X Touch"},
		{"&client=other", "1", "the G1000"},
	} {
		t.Run(tc.header+tc.query, func(t *testing.T) {
			t.Parallel()

			l, out := testutil.Logger()

			dir := t.TempDir()
			copyRoute(t, dir, "Padova - TrevisoS.Angelo.flightplan", time.Now())

			s := routeserver.New(&routeserver.Config{Dir: dir, Plugin: plugin, Log: l})

			rec := get(t, s, routeserver.Addr, "/route?plugin="+plugin+tc.query, coui)
			if rec.Code != http.StatusOK || rec.Header().Get(routeserver.G1000Header) != "" {
				t.Errorf("avionics: status %d, headers %v", rec.Code, rec.Header())
			}

			rec = get(t, s, routeserver.Addr, "/route?client=efb&plugin="+plugin, coui)
			if h := rec.Header().Get(routeserver.G1000Header); h != tc.header {
				t.Errorf("header %q, want %q", h, tc.header)
			}

			for _, want := range []string{
				tc.log + " asked for the first time", "for " + tc.log,
			} {
				if !strings.Contains(out.String(), want) {
					t.Errorf("no %q in:\n%s", want, out.String())
				}
			}
		})
	}
}

// A route the route plugin says it failed to load for good, by its query
// parameter failed, is the EFB app's to send: its answers then carry no
// header, but for another route, and again once the plugin no longer says
// so, e.g. for a route saved anew. The log names the route, and why, as
// the plugin says, again as that changes.
func TestFailedForEFB(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		name, client, header string
	}{
		{"G1000", "", "1"},
		{"G3000", "&client=" + routeserver.ClientG3000, "G3000"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()

			l, out := testutil.Logger()

			dir := t.TempDir()
			copyRoute(t, dir, "Padova - TrevisoS.Angelo.flightplan", time.Now())

			s := routeserver.New(&routeserver.Config{Dir: dir, Plugin: plugin, Log: l})
			avionics := "/route?plugin=" + plugin + tc.client

			efb := func() string {
				rec := get(t, s, routeserver.Addr, "/route?client=efb&plugin="+plugin, coui)
				if rec.Code != http.StatusOK {
					t.Errorf("EFB: status %d", rec.Code)
				}

				return rec.Header().Get(routeserver.G1000Header)
			}

			id := decode(t, get(t, s, routeserver.Addr, avionics, coui)).ID

			// Logged as it changes, not with each request.
			for _, step := range []struct {
				failed, why, header string
			}{
				{id, "no+flight+plan%0A", ""},
				{id, "no+flight+plan%0A", ""},
				{id, "G1000+error", ""},
				{"other", "no+flight+plan%0A", tc.header},
				{"", "", tc.header},
			} {
				query := ""
				if step.failed != "" {
					query = "&" + routeserver.FailedParam + "=" + step.failed + "&" +
						routeserver.FailedWhyParam + "=" + step.why
				}

				rec := get(t, s, routeserver.Addr, avionics+query, coui)
				if rec.Code != http.StatusOK || rec.Header().Get(routeserver.G1000Header) != "" {
					t.Errorf("avionics: status %d, headers %v", rec.Code, rec.Header())
				}

				if h := efb(); h != step.header {
					t.Errorf("failed %q: header %q, want %q", step.failed, h, step.header)
				}
			}

			for _, logged := range []string{
				`failed to load "Padova - TrevisoS.Angelo": no flight plan; the EFB app may send it`,
				`failed to load "Padova - TrevisoS.Angelo": G1000 error; the EFB app may send it`,
				"failed to load the route: no flight plan; the EFB app may send it",
			} {
				if n := strings.Count(out.String(), logged); n != 1 {
					t.Errorf("%q logged %d times:\n%s", logged, n, out.String())
				}
			}
		})
	}
}

// A route of too many points for the avionics, by the route plugin's query
// parameter tooMany, is logged by name as it changes; it stays the
// avionics', not the EFB app's to send.
func TestTooManyLogged(t *testing.T) {
	t.Parallel()

	l, out := testutil.Logger()

	dir := t.TempDir()
	copyRoute(t, dir, "Padova - TrevisoS.Angelo.flightplan", time.Now())

	s := routeserver.New(&routeserver.Config{Dir: dir, Plugin: plugin, Log: l})
	avionics := "/route?plugin=" + plugin
	id := decode(t, get(t, s, routeserver.Addr, avionics, coui)).ID

	for range 2 {
		get(t, s, routeserver.Addr, avionics+"&"+routeserver.TooManyParam+"="+id, coui)
	}

	rec := get(t, s, routeserver.Addr, "/route?client=efb&plugin="+plugin, coui)
	if h := rec.Header().Get(routeserver.G1000Header); h != "1" {
		t.Errorf("EFB: header %q", h)
	}

	logged := `route: the G1000 can't load "Padova - TrevisoS.Angelo": too many points` + "\n"
	if n := strings.Count(out.String(), logged); n != 1 {
		t.Errorf("logged %d times:\n%s", n, out.String())
	}
}

// Without a route, the EFB app learns all the same that the avionics load
// the routes, also while they say a load failed.
func TestFailedWithoutRoute(t *testing.T) {
	t.Parallel()

	l, _ := testutil.Logger()

	s := routeserver.New(&routeserver.Config{Dir: t.TempDir(), Plugin: plugin, Log: l})

	get(t, s, routeserver.Addr,
		"/route?plugin="+plugin+"&"+routeserver.FailedParam+"=gone", coui)

	rec := get(t, s, routeserver.Addr, "/route?client=efb&plugin="+plugin, coui)
	if rec.Code != http.StatusNotFound || rec.Header().Get(routeserver.G1000Header) != "1" {
		t.Errorf("EFB: status %d, headers %v", rec.Code, rec.Header())
	}
}

// Without an ID of its own, e.g. with a linked package, the server has
// nothing to tell a plugin, nor logs one.
func TestNoPluginID(t *testing.T) {
	t.Parallel()

	l, out := testutil.Logger()

	s := routeserver.New(&routeserver.Config{Dir: t.TempDir(), Log: l})

	rec := get(t, s, routeserver.Addr, "/route?plugin="+plugin, coui)
	if _, ok := rec.Header()[routeserver.PluginHeader]; ok ||
		strings.Contains(out.String(), "another plugin") {
		t.Errorf("headers %v, log:\n%s", rec.Header(), out.String())
	}
}

// Requests without the plugin's ID, e.g. from curl, or without the sim's
// origin aren't the G1000's.
func TestNotFromPlugin(t *testing.T) {
	t.Parallel()

	l, out := testutil.Logger()

	s := routeserver.New(&routeserver.Config{Dir: t.TempDir(), Plugin: plugin, Log: l})
	get(t, s, routeserver.Addr, "/route", "")
	// A web page's image, say, sends no origin.
	get(t, s, routeserver.Addr, "/route?plugin=old", "")

	rec := get(t, s, routeserver.Addr, "/route?client=efb&plugin="+plugin, coui)
	if strings.Contains(out.String(), "G1000") ||
		strings.Contains(out.String(), "another plugin") ||
		rec.Header().Get(routeserver.G1000Header) != "" {
		t.Errorf("headers %v, log:\n%s", rec.Header(), out.String())
	}
}

// Routes in SkyDemon's folders below Routes count, down to two levels.
func TestRouteInFolder(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()
	now := time.Now()

	copyRoute(t, dir, "LeipzigHalle - Holzdorf.flightplan", now.Add(-time.Hour))

	deep := filepath.Join(dir, "Italy", "Veneto", "Too deep")

	err := os.MkdirAll(deep, 0o700)
	if err != nil {
		t.Fatal(err)
	}

	copyRoute(t, deep, "Padova - TrevisoS.Angelo.flightplan", now)

	s := routeserver.New(&routeserver.Config{Dir: dir, Plugin: plugin, Log: testutil.Log(t)})

	r := decode(t, get(t, s, routeserver.Addr, "/route", coui))
	if r.Name != "LeipzigHalle - Holzdorf" {
		t.Errorf("too deep a route served: %+v", r)
	}

	copyRoute(t, filepath.Dir(deep), "Padova - TrevisoS.Angelo.flightplan", now)

	r = decode(t, get(t, s, routeserver.Addr, "/route?plugin="+plugin, coui))
	if r.Name != "Padova - TrevisoS.Angelo" {
		t.Errorf("route in a folder not served: %+v", r)
	}
}

// A Routes folder that is a link is followed, links to folders in it
// aren't, where links can be made.
func TestRoutesFolderLink(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()
	routes := filepath.Join(dir, "Routes")
	other := filepath.Join(dir, "Other")
	now := time.Now()

	for _, folder := range []string{routes, other} {
		err := os.Mkdir(folder, 0o700)
		if err != nil {
			t.Fatal(err)
		}
	}

	copyRoute(t, routes, "LeipzigHalle - Holzdorf.flightplan", now.Add(-time.Hour))
	copyRoute(t, other, "Padova - TrevisoS.Angelo.flightplan", now)

	link := filepath.Join(dir, "Link")

	err := os.Symlink(routes, link)
	if err == nil {
		err = os.Symlink(other, filepath.Join(routes, "Other"))
	}

	if err != nil {
		t.Skip("links can't be made:", err)
	}

	s := routeserver.New(&routeserver.Config{Dir: link, Plugin: plugin, Log: testutil.Log(t)})

	r := decode(t, get(t, s, routeserver.Addr, "/route", coui))
	if r.Name != "LeipzigHalle - Holzdorf" {
		t.Errorf("route %+v", r)
	}
}

// A Routes folder that is a file, also a route, is no folder: one that
// can't be read, or on Windows perhaps one not found, as Windows may
// tell it, not one without routes.
func TestRoutesFolderFile(t *testing.T) {
	t.Parallel()

	path := copyRoute(t, t.TempDir(), "LeipzigHalle - Holzdorf.flightplan", time.Now())
	s := routeserver.New(&routeserver.Config{Dir: path, Plugin: plugin, Log: testutil.Log(t)})

	rec := get(t, s, routeserver.Addr, "/route?plugin="+plugin, coui)
	if rec.Code != http.StatusNotFound ||
		!strings.HasPrefix(reason(t, rec), "SkyDemon's Routes folder ") {
		t.Errorf("status %d: %s", rec.Code, rec.Body)
	}
}

// A folder below the Routes folder that can't be listed is skipped: the
// routes beside it are served.
func TestUnreadableSubfolder(t *testing.T) {
	t.Parallel()

	if runtime.GOOS == "windows" || os.Geteuid() == 0 {
		t.Skip("needs a folder that can't be listed")
	}

	dir := t.TempDir()
	locked := filepath.Join(dir, "Locked")

	err := os.Mkdir(locked, 0o700)
	if err != nil {
		t.Fatal(err)
	}

	copyRoute(t, dir, "LeipzigHalle - Holzdorf.flightplan", time.Now().Add(-time.Hour))
	copyRoute(t, locked, "Padova - TrevisoS.Angelo.flightplan", time.Now())

	err = os.Chmod(locked, 0o000)
	if err != nil {
		t.Fatal(err)
	}

	t.Cleanup(func() { _ = os.Chmod(locked, 0o700) }) // a folder, as it was

	s := routeserver.New(&routeserver.Config{Dir: dir, Plugin: plugin, Log: testutil.Log(t)})

	r := decode(t, get(t, s, routeserver.Addr, "/route", coui))
	if r.Name != "LeipzigHalle - Holzdorf" {
		t.Errorf("route %+v", r)
	}
}

func TestNoRoute(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()

	l, out := testutil.Logger()

	s := routeserver.New(&routeserver.Config{Dir: dir, Plugin: plugin, Log: l})

	for range 2 {
		rec := get(t, s, routeserver.Addr, "/route", coui)
		if rec.Code != http.StatusNotFound || reason(t, rec) != "" {
			t.Errorf("status %d: %s", rec.Code, rec.Body)
		}
	}

	if n := strings.Count(out.String(), "no saved SkyDemon route yet"); n != 1 {
		t.Errorf("logged %d times:\n%s", n, out.String())
	}

	// Not a route, a folder and a broken one: still none, the broken one
	// logged.
	for _, name := range []string{"notes.txt", "old.gpx"} {
		err := os.WriteFile(filepath.Join(dir, name), []byte("x"), 0o600)
		if err != nil {
			t.Fatal(err)
		}
	}

	err := os.Mkdir(filepath.Join(dir, "folder.flightplan"), 0o700)
	if err != nil {
		t.Fatal(err)
	}

	err = os.WriteFile(filepath.Join(dir, "broken.FLIGHTPLAN"), []byte("<x/>"), 0o600)
	if err != nil {
		t.Fatal(err)
	}

	// The plugins say why there is none only once its retry failed too,
	// see TestRouteBeingWritten: SkyDemon may still be writing it.
	rec := get(t, s, routeserver.Addr, "/route?plugin="+plugin, coui)
	if rec.Code != http.StatusNotFound || reason(t, rec) != "" {
		t.Errorf("status %d: %s", rec.Code, rec.Body)
	}

	_, err = s.VATSIM(time.Now())
	if !errors.Is(err, routeserver.ErrUnreadable) ||
		!strings.Contains(err.Error(), "broken.FLIGHTPLAN") {
		t.Errorf("VATSIM: %v", err)
	}

	folder := filepath.Join(dir, "missing")
	missing := routeserver.New(
		&routeserver.Config{Dir: folder, Plugin: plugin, Log: testutil.Log(t)},
	)

	rec = get(t, missing, routeserver.Addr, "/route?plugin="+plugin, coui)
	if rec.Code != http.StatusNotFound ||
		reason(t, rec) != "SkyDemon's Routes folder not found" {
		t.Errorf("missing folder: status %d: %s", rec.Code, rec.Body)
	}

	// Also to others than the plugins.
	rec = get(t, missing, routeserver.Addr, "/route", "")
	if rec.Code != http.StatusNotFound || reason(t, rec) != "SkyDemon's Routes folder not found" {
		t.Errorf("missing folder, not the plugin: status %d: %s", rec.Code, rec.Body)
	}

	// SkyDemon's own folder missing, as for a pilot who plans on a tablet
	// only: no route was saved on this PC yet, no problem for the
	// plugins, while the log and the forms still name the folder.
	ownLog, out := testutil.Logger()
	own := routeserver.New(
		&routeserver.Config{Dir: folder, Plugin: plugin, Log: ownLog, DefaultFolder: true},
	)

	rec = get(t, own, routeserver.Addr, "/route?plugin="+plugin, coui)
	if rec.Code != http.StatusNotFound || reason(t, rec) != "" ||
		!strings.Contains(out.String(), folder) {
		t.Errorf("own folder missing: status %d: %s, log:\n%s", rec.Code, rec.Body, out)
	}

	_, err = own.VATSIM(time.Now())
	if err == nil || !strings.Contains(err.Error(), folder) {
		t.Errorf("VATSIM, own folder missing: %v", err)
	}
}

// A Routes folder that can't be listed is one that can't be read, not one
// without routes, also for the forms.
func TestUnreadableFolder(t *testing.T) {
	t.Parallel()

	dir := unreadable(t)
	browser := &opener{}
	l, out := testutil.Logger()
	s := routeserver.New(
		&routeserver.Config{
			Dir:      dir,
			Plugin:   plugin,
			Log:      l,
			Airports: airports,
			Open:     browser.open,
		},
	)

	rec := get(t, s, routeserver.Addr, "/route?plugin="+plugin, coui)
	if rec.Code != http.StatusNotFound ||
		reason(t, rec) != "SkyDemon's Routes folder can't be read: see the log" {
		t.Errorf("status %d: %s", rec.Code, rec.Body)
	}

	if !strings.Contains(out.String(), "route: SkyDemon's Routes folder: open "+dir) {
		t.Errorf("log:\n%s", out.String())
	}

	if rec := request(t, s, http.MethodPost, coui, file()); rec.Code !=
		http.StatusServiceUnavailable || browser.count() != 0 ||
		rec.Body.String() != "SkyDemon's Routes folder can't be read: see the log\n" {
		t.Errorf("VATSIM: %d %q", rec.Code, rec.Body.String())
	}
}

// unreadable is a folder that can't be listed, after skipping where none
// can be made: on Windows, or as root.
func unreadable(t *testing.T) string {
	t.Helper()

	if runtime.GOOS == "windows" || os.Geteuid() == 0 {
		t.Skip("needs a folder that can't be listed")
	}

	dir := t.TempDir()
	copyRoute(t, dir, "LeipzigHalle - Karlovy Vary.flightplan", time.Now())

	err := os.Chmod(dir, 0o300) // a folder: neither listed nor read
	if err != nil {
		t.Fatal(err)
	}

	t.Cleanup(func() { _ = os.Chmod(dir, 0o700) }) // a folder, as it was

	return dir
}

// The reasons fit one line of the MFD, after "SkyDemonConnect: ".
func TestReasonsShort(t *testing.T) {
	t.Parallel()

	for _, reason := range routeserver.Reasons() {
		if n, ok := testutil.ReasonLine(reason); !ok {
			t.Errorf("%d characters: %s", n, reason)
		}
	}
}

// reason is the reason of a 404's JSON.
func reason(t *testing.T, rec *httptest.ResponseRecorder) string {
	t.Helper()

	var body struct {
		Reason string `json:"reason"`
	}

	err := json.Unmarshal(rec.Body.Bytes(), &body)
	if err != nil {
		t.Fatalf("%v: %s", err, rec.Body)
	}

	return body.Reason
}

func TestTooBig(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()

	err := os.WriteFile(filepath.Join(dir, "big.flightplan"), make([]byte, 1<<20+1), 0o600)
	if err != nil {
		t.Fatal(err)
	}

	s := routeserver.New(&routeserver.Config{Dir: dir, Plugin: plugin, Log: testutil.Log(t)})
	if rec := get(t, s, routeserver.Addr, "/route", coui); rec.Code != http.StatusNotFound {
		t.Errorf("status %d", rec.Code)
	}

	_, err = s.VATSIM(time.Now())
	if !errors.Is(err, routeserver.ErrTooBig) || !errors.Is(err, routeserver.ErrUnreadable) {
		t.Errorf("VATSIM: %v", err)
	}
}

// A web page's requests count for nothing, however many it makes: not as
// the G1000's, for the EFB, and only the first few in the log.
func TestRefusedPage(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()
	copyRoute(t, dir, "Padova - TrevisoS.Angelo.flightplan", time.Now())

	l, out := testutil.Logger()

	s := routeserver.New(&routeserver.Config{Dir: dir, Plugin: plugin, Log: l})

	for i := range 20 {
		get(t, s, routeserver.Addr, fmt.Sprintf("/route?plugin=%d", i%2),
			fmt.Sprintf("https://%d.attacker.example", i))
	}

	rec := get(t, s, routeserver.Addr, "/route?client=efb&plugin="+plugin, coui)
	if rec.Code != http.StatusOK || rec.Header().Get(routeserver.G1000Header) != "" {
		t.Errorf("EFB: status %d, headers %v", rec.Code, rec.Header())
	}

	if n := strings.Count(out.String(), "refused a request from"); n != 5 ||
		strings.Contains(out.String(), "another plugin") {
		t.Errorf("logged %d refusals:\n%s", n, out.String())
	}
}

// Web pages get nothing: not by another host name, and without the sim's
// origin, not readable.
func TestRefused(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()
	copyRoute(t, dir, "Padova - TrevisoS.Angelo.flightplan", time.Now())

	l, out := testutil.Logger()

	s := routeserver.New(&routeserver.Config{Dir: dir, Plugin: plugin, Log: l})

	for _, host := range []string{"localhost:49080", "attacker.example:49080", "127.0.0.1"} {
		if rec := get(t, s, host, "/route", coui); rec.Code != http.StatusForbidden {
			t.Errorf("host %q: status %d", host, rec.Code)
		}
	}

	// Without an origin, as from curl, the answer is the route, which no
	// web page can read.
	if rec := get(t, s, routeserver.Addr, "/route", ""); rec.Code != http.StatusOK ||
		rec.Header().Get("Access-Control-Allow-Origin") != "" {
		t.Errorf("no origin: status %d, headers %v", rec.Code, rec.Header())
	}

	// "null" is a sandboxed iframe or a file:// page, of any web page.
	for _, origin := range []string{
		"https://attacker.example", "http://127.0.0.1:49080", "https://attacker.example", "null",
	} {
		rec := get(t, s, routeserver.Addr, "/route", origin)
		if rec.Code != http.StatusForbidden ||
			rec.Header().Get("Access-Control-Allow-Origin") != "" {
			t.Errorf("origin %q: status %d, headers %v", origin, rec.Code, rec.Header())
		}
	}

	if n := strings.Count(out.String(), "refused a request from"); n != 3 ||
		!strings.Contains(out.String(), `refused a request from "null"`) {
		t.Errorf("logged %d refusals:\n%s", n, out.String())
	}

	if rec := get(t, s, routeserver.Addr, "/other", coui); rec.Code != http.StatusNotFound {
		t.Errorf("other path: status %d", rec.Code)
	}

	req := httptest.NewRequestWithContext(
		t.Context(),
		http.MethodPost,
		"http://"+routeserver.Addr+"/route",
		nil,
	)
	rec := httptest.NewRecorder()
	s.ServeHTTP(rec, req)

	if rec.Code != http.StatusNotFound {
		t.Errorf("POST: status %d", rec.Code)
	}
}

// A flight level stays one, for the avionics, and the route says when it
// was saved; the answer is JSON only.
func TestRouteFlightLevel(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()
	saved := time.Date(2026, 5, 1, 10, 30, 0, 250e6, time.UTC)
	path := copyRoute(t, dir, "Padova - TrevisoS.Angelo.flightplan", saved)

	s := routeserver.New(&routeserver.Config{Dir: dir, Plugin: plugin, Log: testutil.Log(t)})
	rec := get(t, s, routeserver.Addr, "/route?plugin="+plugin, coui)

	r := decode(t, rec)
	if r.FlightLevel || r.Points[1].FlightLevel || r.SavedAt != saved.UnixMilli() ||
		rec.Header().Get("X-Content-Type-Options") != "nosniff" {
		t.Errorf("route %+v, headers %v", r, rec.Header())
	}

	b, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}

	fl55 := strings.Replace(string(b), `Level="2000"`, `Level="FL55"`, 1)

	err = os.WriteFile(path, []byte(fl55), 0o600)
	if err != nil {
		t.Fatal(err)
	}

	touch(t, path, saved.Add(time.Minute))

	fl := decode(t, get(t, s, routeserver.Addr, "/route?plugin="+plugin, coui))
	if !fl.FlightLevel || fl.LevelFt != 5500 || !fl.Points[1].FlightLevel ||
		fl.Points[1].LevelFt != 5500 || fl.ID == r.ID ||
		fl.SavedAt != saved.Add(time.Minute).UnixMilli() {
		t.Errorf("FL55: %+v", fl)
	}

	// FL20 is 2000 ft as before, but a flight level: another route for
	// the avionics.
	fl20 := strings.Replace(string(b), `Level="2000"`, `Level="FL20"`, 1)

	err = os.WriteFile(path, []byte(fl20), 0o600)
	if err != nil {
		t.Fatal(err)
	}

	touch(t, path, saved.Add(2*time.Minute))

	flag := decode(t, get(t, s, routeserver.Addr, "/route?plugin="+plugin, coui))
	if flag.LevelFt != r.LevelFt || !flag.FlightLevel || flag.ID == r.ID {
		t.Errorf("FL20: %+v, before %+v", flag, r)
	}
}

// A request that isn't the plugin's, e.g. a web page's image, which sends
// no origin, gets the route looked up last: only every few seconds does
// it look at the folder again.
func TestNotFromPluginCached(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		dir := t.TempDir()
		now := time.Now()

		copyRoute(t, dir, "LeipzigHalle - Holzdorf.flightplan", now.Add(-time.Hour))

		s := routeserver.New(&routeserver.Config{Dir: dir, Plugin: plugin, Log: testutil.Log(t)})
		page := func() string { return decode(t, get(t, s, routeserver.Addr, "/route", "")).Name }

		if name := page(); name != "LeipzigHalle - Holzdorf" {
			t.Fatalf("first: %s", name)
		}

		copyRoute(t, dir, "Padova - TrevisoS.Angelo.flightplan", now)

		for range 50 {
			if name := page(); name != "LeipzigHalle - Holzdorf" {
				t.Fatalf("not cached: %s", name)
			}
		}

		time.Sleep(5 * time.Second)

		if name := page(); name != "Padova - TrevisoS.Angelo" {
			t.Errorf("later: %s", name)
		}

		// The plugin's always looks.
		copyRoute(
			t,
			dir,
			"Moenchengladbach - MAASTRICHTMaastricht Aachen.flightplan",
			now.Add(time.Second),
		)

		r := decode(t, get(t, s, routeserver.Addr, "/route?plugin="+plugin, coui))
		if !strings.HasPrefix(r.Name, "Moenchengladbach") {
			t.Errorf("plugin's: %+v", r)
		}
	})
}

// serve serves s on a free port of the loopback, until cancel or the
// test's end, which waits for it, and returns its address and what Serve
// returns.
func serve(t *testing.T, s *routeserver.Server) (string, context.CancelFunc, <-chan error) {
	t.Helper()

	lc := net.ListenConfig{}

	l, err := lc.Listen(t.Context(), "tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}

	ctx, cancel := context.WithCancel(t.Context())
	done, ended := make(chan error, 1), make(chan struct{})

	go func() {
		done <- s.Serve(ctx, l)

		close(ended)
	}()

	t.Cleanup(func() {
		cancel()
		<-ended
	})

	return l.Addr().String(), cancel, done
}

// post is the status of the EFB's POST to path of addr, with its header
// and origin.
func post(t *testing.T, addr, path string) int {
	t.Helper()

	req, _ := http.NewRequestWithContext(t.Context(), http.MethodPost,
		"http://"+addr+path, http.NoBody)
	req.Header.Set(routeserver.FileHeader, "1")
	req.Header.Set("Origin", coui)

	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}

	drain(resp)

	return resp.StatusCode
}

// drain reads resp's body and closes it, so that its connection is kept
// for the next request, not one made anew that the end waits for, see
// http.Server.Shutdown.
func drain(resp *http.Response) {
	_, _ = io.Copy(io.Discard, resp.Body)
	_ = resp.Body.Close()
}

// The route plugin and the EFB ask on the loopback only, never on the
// network.
func TestAddr(t *testing.T) {
	t.Parallel()

	host, port, err := net.SplitHostPort(routeserver.Addr)
	if err != nil || !net.ParseIP(host).IsLoopback() || port != "49080" {
		t.Errorf("Addr %s", routeserver.Addr)
	}
}

func TestServe(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()
	copyRoute(t, dir, "Padova - TrevisoS.Angelo.flightplan", time.Now())

	browser := &opener{}
	s := routeserver.New(
		&routeserver.Config{
			Dir:      dir,
			Plugin:   plugin,
			Log:      testutil.Log(t),
			Airports: airports,
			Open:     browser.open,
		},
	)

	addr, cancel, done := serve(t, s)

	req, _ := http.NewRequestWithContext(t.Context(), http.MethodGet,
		"http://"+addr+"/route", http.NoBody)

	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}

	drain(resp)

	if resp.StatusCode != http.StatusOK {
		t.Errorf("status %d", resp.StatusCode)
	}

	// The EFB's POST, whose answer has no write timeout.
	if code := post(t, addr, "/vatsim"); code != http.StatusNoContent || browser.count() != 1 {
		t.Errorf("VATSIM: status %d, opened %d", code, browser.count())
	}

	cancel()

	err = <-done
	if err != nil {
		t.Error(err)
	}

	// Stopped, no form opens, also for the tray.
	err = s.OpenSimBriefRoute("the tray", 0, "")
	if !errors.Is(err, routeserver.ErrStopping) || browser.count() != 1 {
		t.Errorf("after the end: %v, opened %d", err, browser.count())
	}
}

// Stopped, also without serving, no form opens, the route not even read.
func TestStop(t *testing.T) {
	t.Parallel()

	browser := &opener{}
	s, out := vatsimServer(t, true, browser)
	s.Stop()

	err := s.OpenVATSIMRoute("the tray", 0, "")
	if !errors.Is(err, routeserver.ErrStopping) || browser.count() != 0 ||
		strings.Contains(out.String(), "Karlovy Vary") {
		t.Errorf("%v, opened %d; log:\n%s", err, browser.count(), out.String())
	}
}

// RunOn listens on the address given, and says so when it can't.
func TestRunOn(t *testing.T) {
	t.Parallel()

	lc := net.ListenConfig{}

	taken, err := lc.Listen(t.Context(), "tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}

	defer func() { _ = taken.Close() }()

	s := routeserver.New(
		&routeserver.Config{Dir: t.TempDir(), Plugin: plugin, Log: testutil.Log(t)},
	)

	err = s.RunOn(t.Context(), taken.Addr().String())
	if err == nil || !strings.Contains(err.Error(), "listen on "+taken.Addr().String()) {
		t.Errorf("port taken: %v", err)
	}
}

// Serve returns once the answers being given are done: a browser opened
// for the EFB doesn't outlast it, e.g. into an update.
func TestServeWaitsForAnswers(t *testing.T) {
	t.Parallel()

	started := make(chan struct{})

	var opened atomic.Bool

	s := vatsimOpening(t, func(string) error {
		close(started)
		time.Sleep(200 * time.Millisecond)
		opened.Store(true)

		return nil
	}, "")

	addr, cancel, done := serve(t, s)

	answered := make(chan int, 1)

	go func() {
		req, _ := http.NewRequestWithContext(context.Background(), http.MethodPost,
			"http://"+addr+"/vatsim", http.NoBody)
		req.Header.Set(routeserver.FileHeader, "1")

		resp, err := http.DefaultClient.Do(req)
		if err != nil {
			answered <- 0

			return
		}

		_ = resp.Body.Close()
		answered <- resp.StatusCode
	}()

	<-started
	cancel()

	err := <-done
	if err != nil {
		t.Error(err)
	}

	if !opened.Load() {
		t.Error("Serve returned before the browser opened")
	}

	if code := <-answered; code != http.StatusNoContent {
		t.Errorf("status %d", code)
	}
}

// Serve waits for an answer and a look that hang within the same
// shutdownFor, not one after the other.
func TestServeStopsWithinShutdownFor(t *testing.T) {
	t.Parallel()

	started, hang := make(chan struct{}), make(chan struct{})
	defer close(hang)

	s := vatsimOpening(t, func(string) error {
		close(started)
		<-hang

		return nil
	}, "")

	addr, cancel, done := serve(t, s)

	go func() {
		req, _ := http.NewRequestWithContext(t.Context(), http.MethodPost,
			"http://"+addr+"/vatsim", http.NoBody)
		req.Header.Set(routeserver.FileHeader, "1")

		resp, err := http.DefaultClient.Do(req)
		if err == nil {
			_ = resp.Body.Close()
		}
	}()

	<-started
	routeserver.HangLook(s)

	start := time.Now()

	cancel()

	err := <-done
	if err != nil {
		t.Error(err)
	}

	if took := time.Since(start); took > routeserver.ShutdownFor+time.Second {
		t.Errorf("stopped after %v", took)
	}
}

// Serve that fails, e.g. as its listener does, returns at once, its end
// with it; the forms still open, e.g. from the tray, as it may serve
// again, until ctx is done.
func TestServeFails(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		lc := net.ListenConfig{}

		l, err := lc.Listen(t.Context(), "tcp", "127.0.0.1:0")
		if err != nil {
			t.Skipf("no listener in the bubble: %v", err)
		}

		_ = l.Close()

		s := routeserver.New(
			&routeserver.Config{
				Dir:      t.TempDir(),
				Plugin:   plugin,
				Log:      testutil.Log(t),
				Airports: airports,
				Open:     func(string) error { return nil },
			},
		)

		err = s.Serve(t.Context(), l)
		if err == nil {
			t.Error("no error")
		}

		err = s.OpenVATSIMRoute("the tray", 0, "")
		if errors.Is(err, routeserver.ErrStopping) {
			t.Errorf("after the failure: %v", err)
		}

		// Nothing is left waiting for the end, which synctest.Test would
		// wait for forever.
		synctest.Wait()
	})
}

// watch has s.Watch look for the newest route every millisecond until the
// test ends, and returns what pick makes of each route handed on, with its
// file's. The test's end waits for it: a look logs, which testutil.Log's
// logger mustn't once the test ended. A route the test doesn't read
// doesn't hold up the end.
func watch[T any](
	t *testing.T,
	s *routeserver.Server,
	pick func(r *route.Route, file []*route.Route) T,
) <-chan T {
	t.Helper()

	ctx, cancel := context.WithCancel(t.Context())
	got, done := make(chan T, 10), make(chan struct{})

	go func() {
		s.Watch(ctx, time.Millisecond, func() bool { return true },
			func(r *route.Route, _ bool, file []*route.Route) {
				select {
				case got <- pick(r, file):
				case <-ctx.Done():
				}
			})
		close(done)
	}()

	t.Cleanup(func() {
		cancel()
		<-done
	})

	return got
}

func TestWatch(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		dir := t.TempDir()
		now := time.Now()

		s := routeserver.New(&routeserver.Config{Dir: dir, Plugin: plugin, Log: testutil.Log(t)})

		var (
			got    []string
			active atomic.Bool
		)

		active.Store(true)

		ctx, cancel := context.WithCancel(t.Context())
		done := make(chan struct{})

		go func() {
			s.Watch(ctx, time.Second, active.Load,
				func(r *route.Route, _ bool, _ []*route.Route) { got = append(got, r.Name) })
			close(done)
		}()

		// None yet, then one, the same file again, then another; inactive,
		// a third isn't looked for, and is once active again; saved again
		// unchanged, it is handed on again.
		time.Sleep(1500 * time.Millisecond)
		copyRoute(t, dir, "LeipzigHalle - Holzdorf.flightplan", now)
		time.Sleep(2 * time.Second)
		copyRoute(t, dir, "Padova - TrevisoS.Angelo.flightplan", now.Add(time.Minute))
		time.Sleep(time.Second)
		synctest.Wait()

		active.Store(false)
		copyRoute(t, dir, "LeipzigHalle - Holzdorf.flightplan", now.Add(2*time.Minute))
		time.Sleep(2 * time.Second)
		synctest.Wait()

		if len(got) != 2 {
			t.Errorf("looked while inactive: %q", got)
		}

		active.Store(true)
		time.Sleep(2 * time.Second)
		synctest.Wait()

		copyRoute(t, dir, "LeipzigHalle - Holzdorf.flightplan", now.Add(3*time.Minute))
		time.Sleep(2 * time.Second)
		synctest.Wait()

		cancel()
		<-done

		want := "LeipzigHalle - Holzdorf,Padova - TrevisoS.Angelo,LeipzigHalle - Holzdorf," +
			"LeipzigHalle - Holzdorf"
		if strings.Join(got, ",") != want {
			t.Errorf("changed %q, want %q", got, want)
		}
	})
}

// Names that come after the route hand it on again, of the same ID, as
// the GTN takes them too, its name and its ident each, and so does every
// namer's answer, also one without all names, e.g. offline; the names a
// namer kept, which a request is served with, are none, and the same
// names again hand nothing on.
func TestWatchNames(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		dir := t.TempDir()
		copyRoute(t, dir, "LeipzigHalle - Holzdorf.flightplan", time.Now())

		var name, id atomic.Pointer[string]

		name.Store(new(""))
		id.Store(new(""))

		answer := make(chan time.Duration)

		s := routeserver.New(
			&routeserver.Config{
				Dir:    dir,
				Plugin: plugin,
				Log:    testutil.Log(t),
				Locals: []routeserver.LocalNamer{
					&stateLocal{funcLocal: func(points []route.Point) []route.Name {
						names := make([]route.Name, len(points))
						names[1] = route.Name{Name: *name.Load(), Ident: *id.Load()}

						return names
					}, state: func() string { return *name.Load() + "\x00" + *id.Load() }},
				},
				Namers: []route.Namer{
					&keptNamer{
						names: func(_, ctx context.Context, points []route.Point) ([]route.Name, time.Duration) {
							select {
							case wait := <-answer:
								return make([]route.Name, len(points)), wait
							case <-ctx.Done():
								return nil, 0
							}
						},
						kept: func(points []route.Point) []route.Name { return make([]route.Name, len(points)) },
					},
				},
			},
		)
		startNamer(t, s)

		var (
			got []string
			ids []string
		)

		ctx, cancel := context.WithCancel(t.Context())
		done := make(chan struct{})

		watch := func(r *route.Route, named bool, _ []*route.Route) {
			p := r.Points[1]
			got = append(got, fmt.Sprintf("%s/%s/%v", p.Ident, p.Name, named))
			ids = append(ids, r.ID)
		}

		go func() {
			s.Watch(ctx, time.Second, func() bool { return true }, watch)
			close(done)
		}()

		step := func(change func()) {
			change()
			time.Sleep(2 * time.Second)
			synctest.Wait()
		}

		step(func() {})
		step(func() {
			decode(t, get(t, s, routeserver.Addr, "/route?client=efb&plugin="+plugin, coui))
		})

		if len(got) != 1 {
			t.Errorf("the names kept taken for an answer: %q", got)
		}

		step(func() { answer <- time.Hour })
		step(func() { id.Store(new("EC")) })
		step(func() { name.Store(new("Echo")) })

		// Another route: none answered for it yet.
		step(func() {
			copyRoute(t, dir, "Padova - TrevisoS.Angelo.flightplan", time.Now().Add(time.Minute))
		})
		step(func() { answer <- 0 })

		cancel()
		<-done

		want := "//false,//true,EC//true,EC/Echo/true,EC/Echo/false,EC/Echo/true"
		if strings.Join(got, ",") != want || len(ids) != 6 || ids[0] != ids[3] ||
			ids[3] == ids[4] {
			t.Errorf("handed on %q, IDs %q; want %q", got, ids, want)
		}
	})
}

// A cruise profile that isn't the aircraft's is logged as named, also
// without a registration or a profile in the route.
func TestCruiseMissing(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		reg, profile, used, want string
	}{
		{"D-EXXX", "55 %", "Eco", `aircraft D-EXXX has no cruise profile "55 %", using "Eco" instead`},
		{"", "55 %", "", `aircraft has no cruise profile "55 %", which has none`},
		{"D-EXXX", "", "Eco", `the route names no cruise profile of aircraft D-EXXX, using "Eco" instead`},
		// A line break in the route's attribute stays on the log's line.
		{"D-EXXX\n2026/12/03 10:00:00 panic: x", "", "", "the route names no cruise profile of " +
			"aircraft D-EXXX 2026/12/03 10:00:00 panic: x, which has none"},
	} {
		plan := &flightplan.Route{
			Aircraft:      route.Aircraft{Registration: tc.reg},
			CruiseProfile: tc.profile,
			Performance:   &flightplan.Performance{Cruise: tc.used, CruiseMissing: true},
		}

		if got := routeserver.CruiseMissing(plan); got != tc.want {
			t.Errorf("%q", got)
		}
	}
}

// A route deleted while the newest left is one dated ahead that counts
// as saved before it, as not known when it came, is still served a
// moment, as for any route saved before it: by when each counts as
// saved, not by their dates.
func TestRouteGoneBeforeAhead(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()
	served := copyRoute(t, dir, "LeipzigHalle - Holzdorf.flightplan", time.Now().Add(-time.Hour))
	copyRoute(t, dir, "Padova - TrevisoS.Angelo.flightplan", time.Now().Add(24*time.Hour))

	s := routeserver.New(&routeserver.Config{Dir: dir, Plugin: plugin, Log: testutil.Log(t)})

	if r := decode(t, get(t, s, routeserver.Addr, "/route?plugin="+plugin, coui)); r.Name !=
		"LeipzigHalle - Holzdorf" {
		t.Fatalf("first %q", r.Name)
	}

	err := os.Remove(served)
	if err != nil {
		t.Fatal(err)
	}

	if r := decode(t, get(t, s, routeserver.Addr, "/route?plugin="+plugin, coui)); r.Name !=
		"LeipzigHalle - Holzdorf" {
		t.Errorf("gone at once: %q", r.Name)
	}
}

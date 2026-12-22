package routeserver_test

import (
	"context"
	"errors"
	"io/fs"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync/atomic"
	"testing"
	"testing/synctest"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/route"
	"github.com/saschagrunert/skydemon-connect/internal/routeserver"
	"github.com/saschagrunert/skydemon-connect/internal/simbrief"
	"github.com/saschagrunert/skydemon-connect/internal/testutil"
)

// While the record is locked only the primary route is safe to serve.
// Unlocking doesn't change the record's time or size.
func TestSimBriefRecordLocked(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		dir := t.TempDir()
		record := filepath.Join(t.TempDir(), "simbrief-written.json")
		saveWithAlternate(t, dir, record)

		unlock := testutil.Hold(t, record)

		var there fakeFlight
		there.moved(bautzenLat, bautzenLon)

		s := routeserver.New(&routeserver.Config{
			Dir:            dir,
			Plugin:         plugin,
			Log:            testutil.Log(t),
			Flight:         there.get,
			SimBriefRecord: record,
		})

		first := served(t, s)
		if first.RouteNumber != 1 || first.Name != "SimBrief" {
			t.Fatalf("locked: route %d, name %q", first.RouteNumber, first.Name)
		}

		time.Sleep(4 * time.Second)

		if got := served(t, s); got.ID != first.ID {
			t.Fatalf("still locked: route %d", got.RouteNumber)
		}

		unlock()
		time.Sleep(7 * time.Second)

		if got := served(t, s); got.ID != first.ID || got.Name != "SimBrief EDXK-EDXB" {
			t.Errorf("unlocked: route %d, name %q", got.RouteNumber, got.Name)
		}
	})
}

// A missing record that comes back restores the name and alternate
// without the pilot having to save the route again.
func TestSimBriefRecordRestored(t *testing.T) {
	t.Parallel()

	dir, app := t.TempDir(), t.TempDir()
	record := filepath.Join(app, "simbrief-written.json")
	saveWithAlternate(t, dir, record)

	var flight fakeFlight
	flight.moved(kamenzLat, kamenzLon)
	s := routeserver.New(&routeserver.Config{
		Dir: dir, Plugin: plugin, Log: testutil.Log(t), Flight: flight.get,
		SimBriefRecord: record,
	})

	err := os.Rename(record, record+".bak")
	if err != nil {
		t.Fatal(err)
	}

	first := served(t, s)

	// A second server already chose the alternate at its start.
	var there fakeFlight
	there.moved(bautzenLat, bautzenLon)

	other := routeserver.New(&routeserver.Config{
		Dir: dir, Plugin: plugin, Log: testutil.Log(t), Flight: there.get, SimBriefRecord: record,
	})
	if got := served(t, other); got.RouteNumber != 2 {
		t.Fatalf("without the record: route %d", got.RouteNumber)
	}

	err = os.Rename(record+".bak", record)
	if err != nil {
		t.Fatal(err)
	}

	if got := served(t, other); got.ID != first.ID {
		t.Errorf("after the record came back: route %d", got.RouteNumber)
	}

	flight.fly()
	served(t, s)
	flight.landed(bautzenLat, bautzenLon)

	got := served(t, s)
	if got.ID != first.ID || got.Name != "SimBrief EDXK-EDXB" {
		t.Errorf("alternate served as route %d, name %q", got.RouteNumber, got.Name)
	}
}

// Another route saved over the imported plan isn't named after the plan's
// airports, but after its file.
func TestSimBriefNameOfOtherRoute(t *testing.T) {
	t.Parallel()

	dir, app := t.TempDir(), t.TempDir()
	record := filepath.Join(app, "simbrief-written.json")
	saveWithAlternate(t, dir, record)

	s := routeserver.New(&routeserver.Config{
		Dir: dir, Plugin: plugin, Log: testutil.Log(t), SimBriefRecord: record,
	})

	if got := served(t, s); got.Name != "SimBrief EDXK-EDXB" {
		t.Fatalf("as imported: %q", got.Name)
	}

	other := filepath.Join("..", "flightplan", "testdata", "Plauen - Zwickau.flightplan")
	testutil.CopyFile(t, other, filepath.Join(dir, simbrief.FileName), time.Now().Add(time.Second))

	if got := served(t, s); got.Name != "SimBrief" {
		t.Errorf("another route saved over it: %q", got.Name)
	}
}

// The record of a multi-route SimBrief file failing for a moment, as it
// changed, keeps the route chosen, here route 2 in flight, with the names
// that came for it, also once it is read again; the log says so once, and
// a look that finds nothing changed meanwhile reads nothing again.
func TestSimBriefRecordFailsInFlight(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		dir := t.TempDir()
		record := filepath.Join(t.TempDir(), "record.json")
		severalSimBrief(t, dir, record)

		var flight fakeFlight

		reads := &countLocal{}
		l, out := testutil.Logger()
		s := routeserver.New(&routeserver.Config{
			Dir: dir, Plugin: plugin, Log: l, Flight: flight.get, SimBriefRecord: record,
			Namers: []route.Namer{&funcNamer{names: pondFirst}},
			Locals: []routeserver.LocalNamer{reads},
		})
		startNamer(t, s)

		flight.landed(bautzenLat, bautzenLon)
		served(t, s)
		synctest.Wait()

		if got := served(t, s); got.RouteNumber != 2 || got.Points[0].Name != "Pond" {
			t.Fatalf("at route 2's start: route %d, %q", got.RouteNumber, got.Points[0].Name)
		}

		flight.fly()
		failRecord(t, record)

		for i := range 2 {
			n := reads.n.Load()

			got := served(t, s)
			if got.RouteNumber != 2 || got.RouteCount != 3 || got.Points[0].Name != "Pond" {
				t.Errorf("record failing: route %d of %d, %q", got.RouteNumber, got.RouteCount,
					got.Points[0].Name)
			}

			if i > 0 && reads.n.Load() != n {
				t.Error("read again, unchanged")
			}
		}

		if n := strings.Count(out.String(), "the route served is kept until the record can be "+
			"read"); n != 1 {
			t.Errorf("logged %d times:\n%s", n, out)
		}

		mendRecord(t, record)

		if got := served(t, s); got.RouteNumber != 2 || got.RouteCount != 3 ||
			got.Points[0].Name != "Pond" {
			t.Errorf("record back: route %d of %d, %q", got.RouteNumber, got.RouteCount,
				got.Points[0].Name)
		}
	})
}

// pondFirst is a namer's names of points: the first named Pond.
func pondFirst(_, _ context.Context, points []route.Point) ([]route.Name, time.Duration) {
	names := make([]route.Name, len(points))
	names[0] = route.Name{Name: "Pond"}

	return names, 0
}

// countLocal is a routeserver.LocalNamer that names nothing, and counts the
// routes it was asked for: each read of a file asks for each of its routes.
type countLocal struct {
	n atomic.Int32
}

func (c *countLocal) Local(points []route.Point) []route.Name {
	c.n.Add(1)

	return make([]route.Name, len(points))
}

// The record of a multi-route SimBrief file failing in flight, the route
// chosen kept, and then its aircraft, half written, e.g. as OneDrive
// fetches both: the aircraft is logged as not found, and read again on a
// retry at last, while the record still fails, the route chosen still
// kept, as it is once the record is read again.
func TestSimBriefRecordAndAircraftFail(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		docs := t.TempDir()
		dir, aircraft := filepath.Join(docs, "Routes"), filepath.Join(docs, "Aircraft")

		for _, d := range []string{dir, aircraft} {
			err := os.Mkdir(d, 0o700)
			if err != nil {
				t.Fatal(err)
			}
		}

		then := time.Now().Add(-time.Hour)
		file := copyRoute(t, aircraft, "Diamond DA40D (D-EXXX).aircraft", then)
		record := filepath.Join(t.TempDir(), "record.json")
		severalSimBrief(t, dir, record)
		touch(t, aircraft, then)

		whole, err := os.ReadFile(file)
		if err != nil {
			t.Fatal(err)
		}

		// write writes b in place, of the same time: the folder doesn't change.
		write := func(b []byte) {
			t.Helper()

			err := os.WriteFile(file, b, 0o600)
			if err != nil {
				t.Fatal(err)
			}

			touch(t, file, then.Add(time.Minute))
		}

		var flight fakeFlight

		reads := &countLocal{}
		l, out := testutil.Logger()
		s := routeserver.New(&routeserver.Config{
			Dir: dir, Plugin: plugin, Log: l, Flight: flight.get, SimBriefRecord: record,
			Locals: []routeserver.LocalNamer{reads},
		})

		flight.landed(bautzenLat, bautzenLon)

		if got := served(t, s); got.RouteNumber != 2 || cruiseOf(&got) == "" {
			t.Fatalf("at route 2's start: route %d, cruise %q", got.RouteNumber, cruiseOf(&got))
		}

		flight.fly()
		failRecord(t, record)
		served(t, s)
		write(whole[:len(whole)/2])

		if got := served(t, s); got.RouteNumber != 2 || got.RouteCount != 3 ||
			cruiseOf(&got) != "" {
			t.Errorf("aircraft failing: route %d of %d, cruise %q", got.RouteNumber,
				got.RouteCount, cruiseOf(&got))
		}

		failing := `aircraft "Diamond DA40D" (D-EXXX) not found in`
		if n := strings.Count(out.String(), failing); n != 1 {
			t.Errorf("aircraft failing logged %d times:\n%s", n, out)
		}

		n := reads.n.Load()

		served(t, s)

		if reads.n.Load() != n {
			t.Error("read again, unchanged")
		}

		write(whole)
		time.Sleep(4 * time.Second)

		if got := served(t, s); got.RouteNumber != 2 || got.RouteCount != 3 ||
			cruiseOf(&got) == "" {
			t.Errorf("aircraft read again: route %d of %d, cruise %q", got.RouteNumber,
				got.RouteCount, cruiseOf(&got))
		}

		mendRecord(t, record)

		if got := served(t, s); got.RouteNumber != 2 || got.RouteCount != 3 {
			t.Errorf("record back: route %d of %d", got.RouteNumber, got.RouteCount)
		}

		if strings.Contains(out.String(), "serving only the first route") {
			t.Errorf("logged as serving the first route alone:\n%s", out)
		}
	})
}

// severalSimBrief copies severalRoutes into dir as a SimBrief import, its
// record the file record.
func severalSimBrief(t *testing.T, dir, record string) {
	t.Helper()

	path := filepath.Join(dir, "SimBrief X.flightplan")

	err := os.Rename(copyRoute(t, dir, severalRoutes, time.Now().Add(-time.Hour)), path)
	if err == nil {
		err = os.WriteFile(record, []byte(`{}`), 0o600)
	}

	if err != nil {
		t.Fatal(err)
	}
}

// failRecord makes the record a link to itself, which can't be read, or
// skips the test where links can't be made.
func failRecord(t *testing.T, record string) {
	t.Helper()

	err := os.Remove(record)
	if err == nil || errors.Is(err, fs.ErrNotExist) {
		err = os.Symlink(record, record)
	}

	if err != nil {
		t.Skip("links can't be made:", err)
	}
}

// mendRecord makes the record, failed by failRecord, one that can be read.
func mendRecord(t *testing.T, record string) {
	t.Helper()

	err := os.Remove(record)
	if err == nil {
		err = os.WriteFile(record, []byte(`{ }`), 0o600)
	}

	if err != nil {
		t.Fatal(err)
	}
}

// The record of a multi-route SimBrief file that another program holds
// open, its size and time the same, as its aircraft is read at last on a
// retry, keeps the route chosen, here route 2 in flight, as the log says,
// as does the record read again on a retry later.
func TestSimBriefRecordHeldOnRetry(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		docs := t.TempDir()
		dir, aircraft := filepath.Join(docs, "Routes"), filepath.Join(docs, "Aircraft")

		for _, d := range []string{dir, aircraft} {
			err := os.Mkdir(d, 0o700)
			if err != nil {
				t.Fatal(err)
			}
		}

		then := time.Now().Add(-time.Hour)
		file := copyRoute(t, aircraft, "Diamond DA40D (D-EXXX).aircraft", then)
		record := filepath.Join(t.TempDir(), "record.json")
		severalSimBrief(t, dir, record)
		touch(t, aircraft, then)

		whole, err := os.ReadFile(file)
		if err != nil {
			t.Fatal(err)
		}

		// write writes b in place, of the same time: the folder doesn't change.
		write := func(b []byte) {
			t.Helper()

			err := os.WriteFile(file, b, 0o600)
			if err != nil {
				t.Fatal(err)
			}

			touch(t, file, then.Add(time.Minute))
		}

		var flight fakeFlight

		l, out := testutil.Logger()
		s := routeserver.New(&routeserver.Config{
			Dir: dir, Plugin: plugin, Log: l, Flight: flight.get, SimBriefRecord: record,
		})

		flight.landed(bautzenLat, bautzenLon)

		if got := served(t, s); got.RouteNumber != 2 {
			t.Fatalf("at route 2's start: route %d", got.RouteNumber)
		}

		flight.fly()
		write(whole[:len(whole)/2])
		served(t, s)

		unlock := testutil.Hold(t, record)

		write(whole)
		time.Sleep(4 * time.Second)

		if got := served(t, s); got.RouteNumber != 2 || got.RouteCount != 3 ||
			cruiseOf(&got) == "" {
			t.Errorf("aircraft read, record held: route %d of %d, cruise %q", got.RouteNumber,
				got.RouteCount, cruiseOf(&got))
		}

		unlock()
		time.Sleep(4 * time.Second)

		if got := served(t, s); got.RouteNumber != 2 || got.RouteCount != 3 {
			t.Errorf("record read: route %d of %d", got.RouteNumber, got.RouteCount)
		}

		if n := strings.Count(out.String(), "the route served is kept until the record can be "+
			"read"); n != 1 || strings.Contains(out.String(), "serving only the first route") {
			t.Errorf("kept logged %d times:\n%s", n, out)
		}
	})
}

// While the record of a multi-route SimBrief file fails, the route chosen,
// kept, gets the names the local namers have now, e.g. of a user waypoint
// renamed in SkyDemon meanwhile, and isn't read again after that.
func TestSimBriefRecordFailsLocalNames(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()
	record := filepath.Join(t.TempDir(), "record.json")
	severalSimBrief(t, dir, record)

	var (
		name  atomic.Pointer[string]
		reads atomic.Int32
	)

	name.Store(new("Teich"))

	local := &stateLocal{
		funcLocal: func(points []route.Point) []route.Name {
			reads.Add(1)

			names := make([]route.Name, len(points))
			names[0] = route.Name{Name: *name.Load(), Ident: strings.ToUpper(*name.Load())}

			return names
		},
		state: func() string { return *name.Load() },
	}

	var flight fakeFlight

	s := routeserver.New(&routeserver.Config{
		Dir: dir, Plugin: plugin, Log: testutil.Log(t), Flight: flight.get,
		SimBriefRecord: record, Locals: []routeserver.LocalNamer{local},
	})

	flight.landed(bautzenLat, bautzenLon)

	if got := served(t, s); got.RouteNumber != 2 || got.Points[0].Name != "Teich" {
		t.Fatalf("at route 2's start: route %d, %q", got.RouteNumber, got.Points[0].Name)
	}

	flight.fly()
	failRecord(t, record)
	served(t, s)
	name.Store(new("Weiher"))

	if got := served(t, s); got.RouteNumber != 2 || got.RouteCount != 3 ||
		got.Points[0].Name != "Weiher" || got.Points[0].Ident != "WEIHER" {
		t.Errorf("renamed: route %d of %d, %+v", got.RouteNumber, got.RouteCount,
			got.Points[0])
	}

	n := reads.Load()

	served(t, s)

	if reads.Load() != n {
		t.Error("read again, unchanged")
	}
}

// Watch hands the route on anew as the routes of its file change, the
// route the same: its first alone while the record can't be read, then
// all of them, so that the GTN gets the user waypoints of them all.
func TestSimBriefRecordWatched(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()
	record := filepath.Join(t.TempDir(), "record.json")
	severalSimBrief(t, dir, record)
	failRecord(t, record)

	var flight fakeFlight

	s := routeserver.New(&routeserver.Config{
		Dir: dir, Plugin: plugin, Log: testutil.Log(t), Flight: flight.get,
		SimBriefRecord: record,
	})

	got := watch(t, s, func(r *route.Route, file []*route.Route) []int {
		numbers := make([]int, 0, 1+len(file))

		numbers = append(numbers, r.RouteNumber)
		for _, f := range file {
			numbers = append(numbers, f.RouteNumber)
		}

		return numbers
	})

	for i, want := range [][]int{{1, 1}, {1, 1, 2, 3}} {
		select {
		case n := <-got:
			if !slices.Equal(n, want) {
				t.Fatalf("route and file %v, want %v", n, want)
			}
		case <-time.After(10 * time.Second):
			t.Fatalf("not handed on: %v", want)
		}

		if i == 0 {
			mendRecord(t, record)
		}
	}
}

// SimBrief's alternate, never served by itself, isn't among the routes
// of its file that Watch hands on.
func TestSimBriefAlternateNotWatched(t *testing.T) {
	t.Parallel()

	dir, app := t.TempDir(), t.TempDir()
	record := filepath.Join(app, "simbrief-written.json")
	saveWithAlternate(t, dir, record)

	var flight fakeFlight
	flight.moved(kamenzLat, kamenzLon)

	s := routeserver.New(&routeserver.Config{
		Dir: dir, Plugin: plugin, Log: testutil.Log(t), Flight: flight.get,
		SimBriefRecord: record,
	})

	got := watch(t, s, func(r *route.Route, file []*route.Route) []*route.Route {
		return append(file, r)
	})

	select {
	case file := <-got:
		if r := file[len(file)-1]; len(file) != 2 || file[0] != r || r.RouteNumber != 1 ||
			r.RouteCount != 2 {
			t.Errorf("file of %d routes, route %d of %d", len(file)-1, r.RouteNumber,
				r.RouteCount)
		}
	case <-time.After(10 * time.Second):
		t.Fatal("no route")
	}
}

// A new file saved while the record of the SimBrief file served can't be
// read keeps its own name and routes: it doesn't take the record's of
// the file served before, the name of its plan and the alternate
// withheld.
func TestSimBriefRecordFailsNewFile(t *testing.T) {
	t.Parallel()

	dir, app := t.TempDir(), t.TempDir()
	record := filepath.Join(app, "simbrief-written.json")
	saveWithAlternate(t, dir, record)

	var flight fakeFlight
	flight.moved(kamenzLat, kamenzLon)

	s := routeserver.New(&routeserver.Config{
		Dir: dir, Plugin: plugin, Log: testutil.Log(t), Flight: flight.get,
		SimBriefRecord: record,
	})

	if got := served(t, s); got.Name != "SimBrief EDXK-EDXB" {
		t.Fatalf("before: %q", got.Name)
	}

	failRecord(t, record)
	testutil.CopyFile(t, filepath.Join("..", "flightplan", "testdata", severalRoutes),
		filepath.Join(dir, "SimBrief Y.flightplan"), time.Now().Add(time.Second))

	if got := served(t, s); got.Name != "SimBrief Y" || got.RouteNumber != 1 {
		t.Errorf("new file: %q, route %d of %d", got.Name, got.RouteNumber, got.RouteCount)
	}
}

// A synced route dated ahead of the clock must not make the backup
// count as saved after the import that replaced it.
func TestSimBriefCopyDatedAhead(t *testing.T) {
	t.Parallel()

	var writer simbrief.Writer

	dir, app := t.TempDir(), t.TempDir()
	record := filepath.Join(app, "simbrief-written.json")
	plan := planToBautzen()

	err := writer.Save(dir, plan, nil, record, testutil.Log(t))
	if err != nil {
		t.Fatal(err)
	}

	s := routeserver.New(&routeserver.Config{Dir: dir, Plugin: plugin, Log: testutil.Log(t)})
	served(t, s)

	plan.LevelFt = 3100
	testutil.WriteFileAt(t, filepath.Join(dir, simbrief.FileName),
		string(simbrief.FlightPlan(plan, nil)), time.Now().Add(time.Minute))
	served(t, s)

	_, err = writer.KeepChanges(dir, record)
	if err != nil {
		t.Fatal(err)
	}

	plan.LevelFt = 4500

	err = writer.Save(dir, plan, nil, record, testutil.Log(t))
	if err != nil {
		t.Fatal(err)
	}

	if got := served(t, s); got.LevelFt != 4500 {
		t.Errorf("got %s level %d instead of 4500", got.Name, got.LevelFt)
	}
}

// saveWithAlternate saves the plan with a second route to EDXR.
func saveWithAlternate(t *testing.T, dir, record string) {
	t.Helper()

	var writer simbrief.Writer

	plan := planToBautzen()
	plan.Alternate = &simbrief.Alternate{
		Ident: "EDXR", LevelFt: 3000,
		Points: []simbrief.Point{
			{Lat: bautzenLat, Lon: bautzenLon},
			{Lat: rothenburgLat, Lon: rothenburgLon},
		},
	}

	err := writer.Save(dir, plan, nil, record, testutil.Log(t))
	if err != nil {
		t.Fatal(err)
	}
}

// planToBautzen is a short plan for the import tests.
func planToBautzen() *simbrief.Plan {
	return &simbrief.Plan{
		Origin: "EDXK", Destination: "EDXB", LevelFt: 2500, VFR: true,
		Points: []simbrief.Point{
			{Lat: kamenzLat, Lon: kamenzLon},
			{Lat: bautzenLat, Lon: bautzenLon},
		},
	}
}

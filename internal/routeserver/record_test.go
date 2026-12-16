package routeserver_test

import (
	"os"
	"path/filepath"
	"testing"
	"testing/synctest"
	"time"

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

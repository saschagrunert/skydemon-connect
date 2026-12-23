package routeserver_test

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/routeserver"
	"github.com/saschagrunert/skydemon-connect/internal/simbrief"
	"github.com/saschagrunert/skydemon-connect/internal/testutil"
)

// While the import's record can't be read, the route is named after its
// file, and after the plan's airports once it is back, the same route
// all along, here the second of the file, extended in SkyDemon, in flight.
func TestSimBriefRecordRestored(t *testing.T) {
	t.Parallel()

	dir, record := t.TempDir(), filepath.Join(t.TempDir(), "simbrief-written.json")
	saveToBautzen(t, dir, record)

	path := filepath.Join(dir, simbrief.FileName)
	testutil.WriteFile(t, path, strings.Replace(testutil.ReadFile(t, path), "  </PrimaryRoute>\n",
		"  </PrimaryRoute>\n"+onToRothenburg(), 1))

	var flight fakeFlight
	flight.landed(bautzenLat, bautzenLon)

	s := routeserver.New(&routeserver.Config{
		Dir: dir, Plugin: plugin, Log: testutil.Log(t), Flight: flight.get,
		SimBriefRecord: record,
	})

	first := served(t, s)
	if first.RouteNumber != 2 || first.RouteCount != 2 || first.Name != "SimBrief EDXK-EDXB" {
		t.Fatalf("as imported and extended %+v", first)
	}

	flight.fly()

	for _, tc := range []struct{ from, to, name string }{
		{record, record + ".bak", "SimBrief"},
		{record + ".bak", record, "SimBrief EDXK-EDXB"},
	} {
		err := os.Rename(tc.from, tc.to)
		if err != nil {
			t.Fatal(err)
		}

		if got := served(t, s); got.ID != first.ID || got.Name != tc.name {
			t.Errorf("route %d, name %q, want %q", got.RouteNumber, got.Name, tc.name)
		}
	}
}

// Another route saved over the imported plan isn't named after the plan's
// airports, but after its file.
func TestSimBriefNameOfOtherRoute(t *testing.T) {
	t.Parallel()

	dir, app := t.TempDir(), t.TempDir()
	record := filepath.Join(app, "simbrief-written.json")
	saveToBautzen(t, dir, record)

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

// saveToBautzen imports planToBautzen into dir.
func saveToBautzen(t *testing.T, dir, record string) {
	t.Helper()

	var writer simbrief.Writer

	err := writer.Save(dir, planToBautzen(), nil, record, testutil.Log(t))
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

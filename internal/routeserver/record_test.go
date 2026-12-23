package routeserver_test

import (
	"log"
	"os"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/position"
	"github.com/saschagrunert/skydemon-connect/internal/route"
	"github.com/saschagrunert/skydemon-connect/internal/routeserver"
	"github.com/saschagrunert/skydemon-connect/internal/simbrief"
	"github.com/saschagrunert/skydemon-connect/internal/testutil"
)

// While the import's record can't be read, the route is named after its
// file, and by the plan's airports once it is back, the same route all
// along, here the second of the file, the way back added in SkyDemon, in
// flight.
func TestSimBriefRecordRestored(t *testing.T) {
	t.Parallel()

	dir, record := t.TempDir(), filepath.Join(t.TempDir(), "simbrief-written.json")
	saveToBautzen(t, dir, record)

	path := filepath.Join(dir, simbrief.FileName)
	testutil.WriteFile(t, path, strings.Replace(testutil.ReadFile(t, path), "  </PrimaryRoute>\n",
		"  </PrimaryRoute>\n"+routeXML("Route", bautzenXML, kamenzXML), 1))

	var flight fakeFlight
	flight.landed(bautzenLat, bautzenLon)

	s := routeserver.New(&routeserver.Config{
		Dir: dir, Plugin: plugin, Log: testutil.Log(t), Flight: flight.get,
		SimBriefRecord: record,
	})

	first := served(t, s)
	if first.RouteNumber != 2 || first.RouteCount != 2 || first.Name != "EDXB-EDXK" {
		t.Fatalf("as imported and extended %+v", first)
	}

	flight.fly()

	for _, tc := range []struct{ from, to, name string }{
		{record, record + ".bak", "SimBrief"},
		{record + ".bak", record, "EDXB-EDXK"},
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

// Another route saved over the imported plan isn't named by the plan's
// airports, but after its file while the sim's aren't known.
func TestSimBriefNameOfOtherRoute(t *testing.T) {
	t.Parallel()

	dir, app := t.TempDir(), t.TempDir()
	record := filepath.Join(app, "simbrief-written.json")
	saveToBautzen(t, dir, record)

	s := routeserver.New(&routeserver.Config{
		Dir: dir, Plugin: plugin, Log: testutil.Log(t), SimBriefRecord: record,
	})

	if got := served(t, s); got.Name != "EDXK-EDXB" {
		t.Fatalf("as imported: %q", got.Name)
	}

	other := filepath.Join("..", "flightplan", "testdata", "Plauen - Zwickau.flightplan")
	testutil.CopyFile(t, other, filepath.Join(dir, simbrief.FileName), time.Now().Add(time.Second))

	if got := served(t, s); got.Name != "SimBrief" {
		t.Errorf("another route saved over it: %q", got.Name)
	}
}

// Each route of an import's file is named by its own ends, as those of a
// copy of the pilot's changes are, by the sim's airports once they are
// known, else by the plan's: the same route all along, so that nothing
// loads or asks again. The tray, the plan for MSFS and the log have the
// name too. Another file's routes keep its name.
func TestSimBriefNamesByEnds(t *testing.T) {
	t.Parallel()

	for file, names := range map[string]struct{ before, then, second string }{
		simbrief.FileName:           {"EDXK-EDXB", "EDXK-EDXB", "EDXB-EDXR"},
		simbrief.KeptName:           {"SimBrief (your changes)", "EDXK-EDXB", "EDXB-EDXR"},
		"SimBrief trip.flightplan":  {"SimBrief trip", "SimBrief trip", "SimBrief trip"},
		"Kamenz-Bautzen.flightplan": {"Kamenz-Bautzen", "Kamenz-Bautzen", "Kamenz-Bautzen"},
	} {
		var (
			flight fakeFlight
			known  atomic.Bool
			out    testutil.Buffer
		)

		dir, record := t.TempDir(), filepath.Join(t.TempDir(), "simbrief-written.json")
		saveToBautzen(t, dir, record)

		imported := filepath.Join(dir, simbrief.FileName)
		text := testutil.ReadFile(t, imported)

		err := os.Remove(imported)
		if err != nil {
			t.Fatal(err)
		}

		// Saved in SkyDemon since, with a second route.
		testutil.WriteFile(t, filepath.Join(dir, file), strings.Replace(text, "</PrimaryRoute>\n",
			"</PrimaryRoute>\n"+onToRothenburg(), 1))
		flight.moved(kamenzLat, kamenzLon)

		s := routeserver.New(&routeserver.Config{
			Dir: dir, Plugin: plugin, Log: log.New(&out, "", 0), Flight: flight.get,
			SimBriefRecord: record, KnownAirports: func() []position.Airport {
				if known.Load() {
					return severalAirports()
				}

				return nil
			},
		})

		first := served(t, s)
		if first.Name != names.before || first.RouteNumber != 1 {
			t.Errorf("%s: route %d, %q, want %q", file, first.RouteNumber, first.Name, names.before)
		}

		known.Store(true)

		if got := served(t, s); got.Name != names.then || got.ID != first.ID ||
			got.SavedAt != first.SavedAt || got.Follows != first.Follows {
			t.Errorf("%s, the airports known: %q, want %q, of %+v", file, got.Name, names.then, got)
		}

		flight.landed(bautzenLat, bautzenLon)

		title := names.second + " (route 2 of 2)"
		if got := served(t, s); got.Name != names.second || got.Follows != first.ID ||
			!strings.Contains(out.String(), `route: "`+title+`", 2 points, for the G1000`) {
			t.Errorf("%s, the second: %q, want %q\n%s", file, got.Name, names.second, &out)
		}

		plan, err := s.MSFSPlan()
		if err != nil || plan.Name != title {
			t.Errorf("%s: plan for MSFS %q, %v", file, plan.Name, err)
		}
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
			{Lat: kamenzLat, Lon: kamenzLon, Type: route.TypeAerodrome},
			{Lat: bautzenLat, Lon: bautzenLon, Type: route.TypeAerodrome},
		},
	}
}

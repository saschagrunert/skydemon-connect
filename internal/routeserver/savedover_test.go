package routeserver_test

import (
	"bytes"
	"log"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/flightplan"
	"github.com/saschagrunert/skydemon-connect/internal/position"
	"github.com/saschagrunert/skydemon-connect/internal/route"
	"github.com/saschagrunert/skydemon-connect/internal/routeserver"
	"github.com/saschagrunert/skydemon-connect/internal/simbrief"
	"github.com/saschagrunert/skydemon-connect/internal/testutil"
)

// overText is what tells of the route of name saved over planToBautzen.
func overText(name string) string {
	return "SkyDemon saved " + name + " over your SimBrief plan EDXK-EDXB. " +
		"Close it in SkyDemon, then import again."
}

// overTest is a Routes folder whose import's file held the way from
// Bautzen to Rothenburg, old, before planToBautzen, with its server.
type overTest struct {
	t         *testing.T
	dir, path string
	old, plan string
	airports  []position.Airport
	writer    simbrief.Writer
	record    string
	server    *routeserver.Server
	logged    bytes.Buffer
}

func newOverTest(t *testing.T) *overTest {
	t.Helper()

	dir := t.TempDir()
	env := &overTest{
		t: t, dir: dir, path: filepath.Join(dir, simbrief.FileName),
		record: filepath.Join(t.TempDir(), "simbrief-written.json"),
	}
	env.old = string(simbrief.FlightPlan(&simbrief.Plan{LevelFt: 3000, Points: []simbrief.Point{
		{Lat: bautzenLat, Lon: bautzenLon, Type: route.TypeAerodrome},
		{Lat: rothenburgLat, Lon: rothenburgLon, Type: route.TypeAerodrome},
	}}, nil))
	env.saved(env.old, 0)
	env.imported()
	env.server = routeserver.New(&routeserver.Config{
		Dir: dir, Plugin: plugin, Log: log.New(&env.logged, "", 0), SimBriefRecord: env.record,
		SimBriefOver:  func(path string) string { return env.writer.SavedOver(path, env.record) },
		KnownAirports: func() []position.Airport { return env.airports },
	})

	return env
}

// imported imports planToBautzen.
func (env *overTest) imported() {
	env.t.Helper()

	err := env.writer.Save(env.dir, planToBautzen(), nil, env.record, testutil.Log(env.t))
	if err != nil {
		env.t.Fatal(err)
	}

	env.plan = testutil.ReadFile(env.t, env.path)
}

// saved has SkyDemon save file as the import's, ago.
func (env *overTest) saved(file string, ago time.Duration) {
	env.t.Helper()

	testutil.WriteFileAt(env.t, env.path, file, time.Now().Add(-ago))
}

// The page is told of the route of before saved over the plan, by its
// name where the sim's airports give it, on each route of its file, and no
// longer once the plan is back or another file is the newest.
func TestSavedOver(t *testing.T) {
	t.Parallel()

	env := newOverTest(t)
	anew := strings.ReplaceAll(env.old, "3000", "4000")

	for _, tc := range []struct {
		name string
		do   func()
		want string
	}{
		{"imported", func() {}, ""},
		{"saved over", func() { env.saved(env.old, 0) }, overText("an older route")},
		{"the airports known", func() { env.airports = severalAirports() }, overText("EDXB-EDXR")},
		{"saved again", func() { env.saved(anew, 0) }, overText("EDXB-EDXR")},
		{"the plan changed", func() { env.saved(strings.ReplaceAll(env.plan, "2500", "3500"), 0) }, ""},
		{"over it again", func() { env.saved(anew, 0) }, overText("EDXB-EDXR")},
		{"imported again", env.imported, ""},
		{"and over it", func() { env.saved(env.old, 0) }, overText("EDXB-EDXR")},
		{"another file", func() {
			testutil.WriteFileAt(t, filepath.Join(env.dir, "Trip.flightplan"), env.old,
				time.Now().Add(time.Second))
		}, ""},
	} {
		tc.do()

		if got := served(t, env.server); got.SavedOver != tc.want {
			t.Errorf("%s: %q, want %q", tc.name, got.SavedOver, tc.want)
		}
	}
}

// plannedTest is planToBautzen for IFR, with a SID and a STAR, imported into
// a Routes folder, with the aircraft at its start.
type plannedTest struct {
	t                 *testing.T
	flight            fakeFlight
	writer            simbrief.Writer
	dir, path, record string
	// over is what SkyDemon saved a route over, see SimBriefOver.
	over string
}

func newPlannedTest(t *testing.T) *plannedTest {
	t.Helper()

	dir := t.TempDir()
	env := &plannedTest{
		t: t, dir: dir, path: filepath.Join(dir, simbrief.FileName),
		record: filepath.Join(t.TempDir(), "simbrief-written.json"),
	}
	env.flight.moved(kamenzLat, kamenzLon)

	procedures := testProcedures()
	env.imports(&procedures)

	return env
}

// testProcedures are the SID and the STAR of plannedTest's plan.
func testProcedures() route.Procedures {
	return route.Procedures{
		SID: "ABCDE3N", SIDVia: "FGHIJ", SIDTo: "ABCDE", Runway: "26R",
		SIDPoints: ".FGHIJ_51.2900_14.2000~.ABCDE_51.2700_14.3000",
		STAR:      "UVWXY2B", Via: "UVWXY", STARTo: "KLMNO", ArrivalRunway: "08L",
		STARPoints: ".UVWXY_51.2500_14.4000~.KLMNO_51.2300_14.4500",
	}
}

// imports has the import save the plan with procedures.
func (env *plannedTest) imports(procedures *route.Procedures) {
	env.t.Helper()

	plan := planToBautzen()
	plan.VFR, plan.Procedures = false, simbrief.Procedures(*procedures)

	err := env.writer.Save(env.dir, plan, nil, env.record, testutil.Log(env.t))
	if err != nil {
		env.t.Fatal(err)
	}
}

// server is a new route server, with writer as the import's.
func (env *plannedTest) server(writer *simbrief.Writer) *routeserver.Server {
	return routeserver.New(&routeserver.Config{
		Dir: env.dir, Plugin: plugin, Log: testutil.Log(env.t), Flight: env.flight.get,
		SimBriefRecord: env.record,
		SimBriefOver:   func(string) string { return env.over },
		SimBriefPlanned: func(path string) func(r *flightplan.Route) simbrief.Procedures {
			return writer.Planned(path, env.record)
		},
	})
}

// The page is told of the SID and the STAR SimBrief planned with the route
// that is the plan's flight, by its start and its destination: as imported,
// changed in SkyDemon, also with a route on, and in the next run of the
// app; not with any other route, nor in a file saved over the plan.
func TestPlannedProcedures(t *testing.T) {
	t.Parallel()

	env := newPlannedTest(t)
	path, want := env.path, testProcedures()
	s := env.server(&env.writer)
	imported := testutil.ReadFile(t, path)
	higher := strings.ReplaceAll(imported, "2500", "3500")
	further := strings.Replace(imported, "</PrimaryRoute>", "</PrimaryRoute>\n"+
		strings.Replace(onToRothenburg(), `Rules="Vfr"`, `Rules="Ifr"`, 1), 1)
	ahead := time.Duration(0)

	for _, tc := range []struct {
		name, file, over string
		told             bool
	}{
		{"imported", imported, "", true},
		{"changed", higher, "", true},
		{"saved over the plan", higher, "EDXK-EDXB", false},
		{"with a route on", further, "", true},
		{"as VFR", string(simbrief.FlightPlan(planToBautzen(), nil)), "", false},
		{"back", imported, "", true},
	} {
		env.over = tc.over
		ahead += time.Second
		testutil.WriteFileAt(t, path, tc.file, time.Now().Add(ahead))

		for run, s := range map[string]*routeserver.Server{
			"this": s, "the next": env.server(new(simbrief.Writer)),
		} {
			got := served(t, s).Procedures
			if (got != nil) != tc.told || got != nil && *got != want {
				t.Errorf("%s, in %s run: %+v, want %+v, %v", tc.name, run, got, want, tc.told)
			}
		}
	}

	// The next route of the file, and another file, have none.
	ahead += time.Second
	testutil.WriteFileAt(t, path, further, time.Now().Add(ahead))

	env.flight.moved(bautzenLat, bautzenLon)

	if got := served(t, env.server(&env.writer)); got.RouteNumber != 2 || got.Procedures != nil {
		t.Errorf("the route on: %+v, %+v", got, got.Procedures)
	}

	ahead += time.Second

	trip := filepath.Join(env.dir, "Trip.flightplan")
	testutil.WriteFileAt(t, trip, imported, time.Now().Add(ahead))

	if got := served(t, s); got.Name != "Trip" || got.Procedures != nil {
		t.Errorf("another file: %+v, %+v", got, got.Procedures)
	}
}

// Of a plan with a SID or a STAR alone, the page is told of that, and of
// both runways.
func TestPlannedAlone(t *testing.T) {
	t.Parallel()

	for _, want := range []route.Procedures{
		{SID: "ABCDE3N", Runway: "26R", ArrivalRunway: "08L"},
		{Runway: "26R", STAR: "UVWXY2B", Via: "UVWXY", ArrivalRunway: "08L"},
		{SID: "ABCDE3N"},
		{STAR: "UVWXY2B"},
	} {
		env := newPlannedTest(t)
		env.imports(&want)

		got := served(t, env.server(&env.writer)).Procedures
		if got == nil || *got != want {
			t.Errorf("%+v, want %+v", got, want)
		}
	}

	env := newPlannedTest(t)
	env.imports(&route.Procedures{Runway: "26R", ArrivalRunway: "08L"})

	if got := served(t, env.server(&env.writer)).Procedures; got != nil {
		t.Errorf("runways alone: %+v", got)
	}
}

// Of several routes in the file, the first that is the plan's flight has
// its SID and STAR, wherever it stands, and no other, also not one between
// the same places.
func TestPlannedOfSeveral(t *testing.T) {
	t.Parallel()

	kamenz := flightplan.Point{Lat: kamenzLat, Lon: kamenzLon, Type: route.TypeAerodrome}
	bautzen := flightplan.Point{Lat: bautzenLat, Lon: bautzenLon, Type: route.TypeAerodrome}
	rothenburg := flightplan.Point{
		Lat: rothenburgLat, Lon: rothenburgLon, Type: route.TypeAerodrome,
	}
	planned := &flightplan.Route{LevelFt: 2500, Points: []flightplan.Point{kamenz, bautzen}}
	other := &flightplan.Route{LevelFt: 2500, Points: []flightplan.Point{kamenz, rothenburg}}
	visual := &flightplan.Route{LevelFt: 2500, VFR: true, Points: planned.Points}

	for _, tc := range []struct {
		name string
		file []*flightplan.Route
		// told is the number of the route that has them.
		told int
	}{
		{"another first", []*flightplan.Route{other, planned}, 2},
		{"twice", []*flightplan.Route{planned, planned}, 1},
		{"twice, after others", []*flightplan.Route{other, visual, planned, planned}, 3},
	} {
		env := newPlannedTest(t)
		testutil.WriteFileAt(t, env.path, string(flightplan.FormatRoutes(tc.file...)),
			time.Now().Add(time.Second))

		s := env.server(&env.writer)

		for i := range tc.file {
			pickNow(t, s, i+1)

			got := served(t, s)
			if got.RouteNumber != i+1 || (got.Procedures != nil) != (tc.told == i+1) {
				t.Errorf("%s: route %d of %d: %+v", tc.name, got.RouteNumber, got.RouteCount,
					got.Procedures)
			}
		}
	}
}

// The pilot is told once of a route just saved over the plan, also saved
// again, and read half-written meanwhile, until the plan is back; one saved
// long ago is only logged.
func TestWatchSavedOver(t *testing.T) {
	t.Parallel()

	var (
		told []string
		over func() bool
	)

	env := newOverTest(t)
	env.airports = severalAirports()

	look := routeserver.OverLooks(env.server,
		func(text string, stale func() bool) { told, over = append(told, text), stale })

	for _, tc := range []struct {
		name, file string
		ago        time.Duration
		told, over bool
	}{
		{"the plan", env.plan, 5 * time.Hour, false, false},
		{"long ago", env.old, 4 * time.Hour, false, false},
		{"again, just now", env.old, 50 * time.Minute, true, false},
		{"the plan back", env.plan, 40 * time.Minute, false, true},
		{"over it once more", env.old, 30 * time.Minute, true, false},
		{"half written", env.old[:len(env.old)/2], 25 * time.Minute, false, false},
		{"again", env.old, 20 * time.Minute, false, false},
		{"the plan back at last", env.plan, 10 * time.Minute, false, true},
	} {
		env.saved(tc.file, tc.ago)

		told = nil

		look()
		look()

		if want := strings.Repeat(overText("EDXB-EDXR"), len(told)); tc.told != (len(told) == 1) ||
			strings.Join(told, "") != want || over != nil && over() != tc.over {
			t.Errorf("%s: told %q", tc.name, told)
		}
	}

	if n := strings.Count(env.logged.String(), "route: "+overText("EDXB-EDXR")+"\n"); n != 2 {
		t.Errorf("%d times in the log, want twice:\n%s", n, &env.logged)
	}
}

package routeserver_test

import (
	"bytes"
	"log"
	"path/filepath"
	"strings"
	"testing"
	"time"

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

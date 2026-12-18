package simbriefimport

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"log"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"testing/synctest"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/balloon"
	"github.com/saschagrunert/skydemon-connect/internal/flightplan"
	"github.com/saschagrunert/skydemon-connect/internal/position"
	"github.com/saschagrunert/skydemon-connect/internal/route"
	"github.com/saschagrunert/skydemon-connect/internal/routeserver"
	"github.com/saschagrunert/skydemon-connect/internal/simbrief"
	"github.com/saschagrunert/skydemon-connect/internal/testutil"
	"github.com/saschagrunert/skydemon-connect/internal/userfolders"
)

// fakeSimBrief answers the watch's requests for the latest plan, as
// SimBrief's fetcher would: a copy of plan, or err; it counts them. With
// hold, a request waits for it to close, or for its context.
type fakeSimBrief struct {
	mu    sync.Mutex
	plan  *simbrief.Plan
	err   error
	hold  chan struct{}
	asked int
}

func (f *fakeSimBrief) latest(ctx context.Context, _ simbrief.User) (*simbrief.Plan, error) {
	f.mu.Lock()
	f.asked++
	hold, plan, err := f.hold, f.plan, f.err
	f.mu.Unlock()

	if hold != nil {
		select {
		case <-hold:
		case <-ctx.Done():
			return nil, fmt.Errorf("%w: %w", simbrief.ErrUnreachable, ctx.Err())
		}
	}

	if err != nil {
		return nil, err
	}

	p := *plan

	return &p, nil
}

// set has SimBrief answer plan, or err, from now on.
func (f *fakeSimBrief) set(plan *simbrief.Plan, err error) {
	f.mu.Lock()
	defer f.mu.Unlock()

	f.plan, f.err = plan, err
}

func (f *fakeSimBrief) count() int {
	f.mu.Lock()
	defer f.mu.Unlock()

	return f.asked
}

// fakeSim is the sim as the watch sees it: connected or not, and the
// aircraft's flight, if any, of a sample, ok false for none, e.g. in the
// sim's menu.
type fakeSim struct {
	connected atomic.Bool
	mu        sync.Mutex
	sample    position.Sample
	ok        bool
	placed    bool
}

func (f *fakeSim) flight() (position.Flight, bool) {
	f.mu.Lock()
	defer f.mu.Unlock()

	return position.Flight{Sample: f.sample, Placed: f.placed}, f.ok
}

// set has the aircraft at Cologne, placed, on the ground or not, at kt,
// ok false for no flight.
func (f *fakeSim) set(ok, onGround bool, kt float64) {
	f.mu.Lock()
	defer f.mu.Unlock()

	f.ok, f.placed = ok, true
	f.sample = position.Sample{Lat: 50.87, Lon: 7.14, OnGround: onGround, GSKnots: kt}
}

// loading has the aircraft as MSFS reports it while it loads the flight:
// in the air, standing still, not placed yet.
func (f *fakeSim) loading() {
	f.mu.Lock()
	defer f.mu.Unlock()

	f.ok, f.placed = true, false
	f.sample = position.Sample{Lat: 47.26, Lon: 11.34, AltM: 67}
}

// planMade is testSimBriefPlan of the ID, made at made.
func planMade(id string, made time.Time) *simbrief.Plan {
	p := testSimBriefPlan()
	p.ID, p.Generated = id, made

	return p
}

// watchTest is a watch, on, of an import as testImport makes it, with
// SkyDemon's Routes folder, asking fake, of sim, connected, the aircraft
// on the ground, and the log.
type watchTest struct {
	w      *Watch
	s      *Import
	sim    *fakeSim
	routes string
	out    *testutil.Buffer
}

// testWatch is a watchTest of fake, with seen as the plan seen last, as
// of an earlier start, nil for none. It runs until the test ends.
func testWatch(t *testing.T, fake *fakeSimBrief, seen *simbrief.Plan) *watchTest {
	t.Helper()

	return testWatchAfter(t, fake, seen, nil)
}

// testWatchAfter is testWatch, calling before, if any, with the import
// and the Routes folder before the watch starts, e.g. to take it away: so
// that the watch's first look sees what before did, not a change racing
// it.
func testWatchAfter(t *testing.T, fake *fakeSimBrief, seen *simbrief.Plan,
	before func(s *Import, routes string),
) *watchTest {
	t.Helper()

	return testWatchWith(t, fake, seen, before, nil)
}

// testWatchSim is testWatch, with sim's state set by state before the
// watch starts, e.g. not connected or in flight: so that its first look
// sees that state, not a change racing it.
func testWatchSim(t *testing.T, fake *fakeSimBrief, seen *simbrief.Plan,
	state func(sim *fakeSim),
) *watchTest {
	t.Helper()

	return testWatchWith(t, fake, seen, nil, state)
}

// testWatchWith is testWatchAfter, also with state, see testWatchSim.
func testWatchWith(t *testing.T, fake *fakeSimBrief, seen *simbrief.Plan,
	before func(s *Import, routes string), state func(sim *fakeSim),
) *watchTest {
	t.Helper()

	s, routes, out := testImport(t, testSimBriefName, nil)
	s.latest, s.since, s.notices = fake.latest, time.Now(), testNotices(s)

	// Connected, the aircraft standing on the ground.
	sim := new(fakeSim)
	sim.connected.Store(true)
	sim.set(true, true, 0)
	s.flight = sim.flight

	err := os.MkdirAll(routes, 0o700)
	if err == nil && seen != nil {
		err = os.WriteFile(filepath.Join(s.appDir, simbriefSeenFile), fmt.Appendf(nil,
			`{"id":%q,"generated":%d}`, seen.ID, seen.Generated.Unix()), 0o600)
	}

	if err != nil {
		t.Fatal(err)
	}

	if before != nil {
		before(s, routes)
	}

	if state != nil {
		state(sim)
	}

	return &watchTest{w: runWatch(t, s, sim), s: s, sim: sim, routes: routes, out: out}
}

// runWatch runs a watch of s, on, of sim, until the test ends.
func runWatch(t *testing.T, s *Import, sim *fakeSim) *Watch {
	t.Helper()

	w := NewWatch(s, true, sim.connected.Load, s.log)
	ctx, cancel := context.WithCancel(context.Background())

	var done sync.WaitGroup

	done.Go(func() { w.Run(ctx) })
	t.Cleanup(func() {
		cancel()
		done.Wait()
	})

	return w
}

// after waits d, and until the watch waits again.
func after(d time.Duration) {
	time.Sleep(d)
	synctest.Wait()
}

// imports is how often the log says a plan was imported by itself.
func (env *watchTest) imports() int { return strings.Count(env.out.String(), "by itself as") }

// The first look, without a plan seen before, imports the latest, as one
// made after the last: once, the EFB app and the tray told, without its
// age, for 30 minutes, the same plan not again; a newer one too. After a
// restart, a plan made while SkyDemonConnect wasn't running is imported
// at once.
func TestSimBriefWatchImportsNew(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		fake := &fakeSimBrief{plan: planMade("1", time.Now().Add(-time.Hour))}
		env := testWatch(t, fake, nil)
		s := env.s

		synctest.Wait()

		files := testutil.Files(t, env.routes)
		if fake.count() != 1 || strings.Join(files, ",") != "SimBrief.flightplan" ||
			s.imported() == nil || s.imported().ID != s.since.UnixMilli()+1 ||
			!strings.Contains(env.out.String(), "simbrief: imported plan 1 EDDK-EDLN by itself "+
				"as SimBrief.flightplan\n") {
			t.Fatalf("at the start: asked %d, %v\n%s", fake.count(), files, env.out)
		}

		after(autoEvery)

		if fake.count() != 2 || env.imports() != 1 {
			t.Errorf("the same: asked %d\n%s", fake.count(), env.out)
		}

		fake.set(planMade("2", time.Now()), nil)
		after(autoEvery)

		got := s.imported()
		if want := (route.Imported{
			ID: s.since.UnixMilli() + 2,
			Text: autoText + "Saved SimBrief's plan EDDK-EDLN as SimBrief.flightplan " +
				"in SkyDemon's Routes folder: open it in SkyDemon." + testNoAircraftText,
		}); fake.count() != 3 || got == nil || *got != want || env.imports() != 2 ||
			!strings.Contains(env.out.String(), "simbrief: imported plan 2 EDDK-EDLN by itself "+
				"as SimBrief.flightplan\n") {
			t.Fatalf("new: asked %d, %+v\n%s", fake.count(), got, env.out)
		}

		if n := takeNotice(s.notices); n == nil || n.Title != autoTitle || n.Text !=
			"Saved SimBrief's new plan EDDK-EDLN as SimBrief.flightplan." {
			t.Errorf("notice %+v", n)
		}

		after(autoEvery)
		after(autoEvery)

		if fake.count() != 5 || env.imports() != 2 || takeNotice(s.notices) != nil {
			t.Errorf("again: asked %d\n%s", fake.count(), env.out)
		}

		// The EFB app is told for 30 minutes.
		after(autoShownFor)

		if s.imported() != nil {
			t.Error("still told after 30 minutes")
		}

		// A restart, with a plan made while SkyDemonConnect wasn't
		// running.
		fake.set(planMade("3", time.Now()), nil)

		again, _, againOut := testImport(t, testSimBriefName, nil)
		again.appDir, again.routes, again.latest, again.since = s.appDir, s.routes, fake.latest, time.Now()
		runWatch(t, again, env.sim)
		synctest.Wait()

		if !strings.Contains(againOut.String(), "simbrief: imported plan 3 EDDK-EDLN by itself") ||
			again.imported() == nil || again.imported().ID <= got.ID {
			t.Errorf("restarted: %+v\n%s", again.imported(), againOut)
		}
	})
}

// At the first start, a route the pilot saved after SimBrief made the
// latest plan stays the newest: the plan isn't imported, but taken as
// seen.
func TestSimBriefWatchFirstStartRouteNewer(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		fake := &fakeSimBrief{plan: planMade("1", time.Now().Add(-time.Hour))}
		env := testWatchAfter(t, fake, nil, func(_ *Import, routes string) {
			mine := filepath.Join(routes, "Mine.flightplan")

			err := os.WriteFile(mine, []byte("<DivelementsFlightPlanner />"), 0o600)
			if err == nil {
				err = os.Chtimes(mine, time.Now().Add(-time.Minute), time.Now().Add(-time.Minute))
			}

			if err != nil {
				t.Fatal(err)
			}
		})

		synctest.Wait()

		if seen, known := env.s.lastSeen(); env.imports() != 0 || !known || seen.ID != "1" ||
			strings.Join(testutil.Files(t, env.routes), ",") != "Mine.flightplan" ||
			!strings.Contains(env.out.String(), "plan 1 EDDK-EDLN not imported: a route saved "+
				"since is newer\n") {
			t.Errorf("seen %+v\n%s", seen, env.out)
		}
	})
}

// A new plan isn't imported, and is taken as seen, without a time, if not
// newer than the plan seen last, if more than 12 hours old, nor if older
// than a route the pilot saved since, but the import's own files don't
// count. A plan made ahead of the PC's clock by more than 5 minutes is
// taken as made now; within them, as made then.
func TestSimBriefWatchSkips(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		start := time.Now()
		fake := &fakeSimBrief{plan: planMade("1", start.Add(-26*time.Hour))}
		env := testWatch(t, fake, fake.plan)

		synctest.Wait()

		for _, plan := range []*simbrief.Plan{
			planMade("3", start.Add(-27*time.Hour)),
			planMade("2", time.Time{}),
			planMade("4", start.Add(-13*time.Hour)),
		} {
			fake.set(plan, nil)
			after(autoEvery)
		}

		// A route the pilot saved after SimBrief made the plan stays the
		// newest.
		user := filepath.Join(env.routes, "Mine.flightplan")

		err := os.WriteFile(user, []byte("<DivelementsFlightPlanner />"), 0o600)
		if err == nil {
			err = os.Chtimes(user, time.Now(), time.Now())
		}

		if err != nil {
			t.Fatal(err)
		}

		fake.set(planMade("5", time.Now().Add(-time.Minute)), nil)
		after(autoEvery)

		logged := env.out.String()
		for _, want := range []string{
			"plan 2 EDDK-EDLN not imported: SimBrief doesn't say when it made it\n",
			"plan 3 EDDK-EDLN not imported: it isn't newer than the plan seen last\n",
			"plan 4 EDDK-EDLN not imported: it is more than 12 hours old\n",
			"plan 5 EDDK-EDLN not imported: a route saved since is newer\n",
		} {
			if !strings.Contains(logged, want) {
				t.Errorf("no %q in\n%s", want, logged)
			}
		}

		if seen, _ := env.s.lastSeen(); seen.ID != "5" || len(testutil.Files(t, env.routes)) != 1 {
			t.Fatalf("seen %+v, %v", seen, testutil.Files(t, env.routes))
		}

		// Made after it, then 2 minutes ahead of the PC's clock: within
		// the skew, as made then.
		fake.set(planMade("6", time.Now().Add(2*time.Minute)), nil)
		after(autoEvery)

		// The import's own file, written now, doesn't count; a plan made
		// an hour ahead is taken as made now, which is after it.
		fake.set(planMade("7", time.Now().Add(time.Hour)), nil)
		after(autoEvery)

		if env.imports() != 2 ||
			!strings.Contains(env.out.String(), "plan 7 EDDK-EDLN made 59m0s ahead of the "+
				"PC's clock, so taken as made now\n") {
			t.Errorf("imports %d\n%s", env.imports(), env.out)
		}

		// Once plan 7's time passed, a plan older than a route the pilot
		// saved over the import's own file isn't imported.
		after(2 * time.Hour)

		saved := func(name string, modified time.Time) {
			t.Helper()

			path := filepath.Join(env.routes, name)

			err := os.WriteFile(path, []byte("<DivelementsFlightPlanner />"), 0o600)
			if err == nil {
				err = os.Chtimes(path, modified, modified)
			}

			if err != nil {
				t.Fatal(err)
			}
		}

		saved("SimBrief.flightplan", time.Now())
		fake.set(planMade("8", time.Now().Add(-time.Minute)), nil)
		after(autoEvery)

		if env.imports() != 2 || !strings.Contains(env.out.String(),
			"plan 8 EDDK-EDLN not imported: a route saved since is newer\n") {
			t.Errorf("saved over: %d\n%s", env.imports(), env.out)
		}

		// A route dated more than 5 minutes ahead of the PC's clock, e.g.
		// synced from a PC whose clock is ahead, doesn't count: else no
		// plan would be newer until then.
		saved("Ahead.flightplan", time.Now().Add(24*time.Hour))
		fake.set(planMade("9", time.Now()), nil)
		after(autoEvery)

		if env.imports() != 3 {
			t.Errorf("ahead: %d\n%s", env.imports(), env.out)
		}
	})
}

// A plan made more than 12 hours ago, but planned ahead, e.g. the evening
// before, is imported by itself while its off-block time is still ahead,
// or passed within 2 hours, which the log says; not once that passed
// longer ago, nor once made more than 36 hours ago.
func TestSimBriefWatchPlannedAhead(t *testing.T) {
	t.Parallel()

	// planned is plan id, made the given time ago, off blocks off from
	// now.
	planned := func(id string, made, off time.Duration) *simbrief.Plan {
		p := planMade(id, time.Now().Add(-made))
		p.Departure = time.Now().Add(off)

		return p
	}

	synctest.Test(t, func(t *testing.T) {
		fake := &fakeSimBrief{plan: planMade("1", time.Now().Add(-30*time.Hour))}
		env := testWatch(t, fake, fake.plan)

		synctest.Wait()
		fake.set(planned("2", 13*time.Hour, 10*time.Hour), nil)
		after(autoEvery)

		ahead := time.Now().Add(10*time.Hour - autoEvery).UTC().Format("15:04Z")
		if env.imports() != 1 || !strings.Contains(env.out.String(), "simbrief: a new plan 2 "+
			"EDDK-EDLN, made 13 hours ago, its off-block time "+ahead+" still ahead: importing "+
			"it by itself\n") {
			t.Fatalf("ahead: %d\n%s", env.imports(), env.out)
		}

		fake.set(planned("3", 12*time.Hour+50*time.Minute, -3*time.Hour), nil)
		after(autoEvery)

		if env.imports() != 1 || !strings.Contains(env.out.String(),
			"plan 3 EDDK-EDLN not imported: it is more than 12 hours old\n") {
			t.Fatalf("passed long ago: %d\n%s", env.imports(), env.out)
		}

		fake.set(planned("4", 12*time.Hour+40*time.Minute, -90*time.Minute), nil)
		after(autoEvery)

		if env.imports() != 2 || !strings.Contains(env.out.String(),
			"plan 4 EDDK-EDLN, made 12 hours ago, its off-block time ") ||
			!strings.Contains(env.out.String(), " passed 1 hour ago: importing it by itself\n") {
			t.Fatalf("passed just now: %d\n%s", env.imports(), env.out)
		}
	})

	synctest.Test(t, func(t *testing.T) {
		fake := &fakeSimBrief{plan: planned("1", 37*time.Hour, time.Hour)}
		env := testWatch(t, fake, nil)

		synctest.Wait()

		if env.imports() != 0 || !strings.Contains(env.out.String(),
			"plan 1 EDDK-EDLN not imported: it is more than 12 hours old\n") {
			t.Errorf("made 37 hours ago: %d\n%s", env.imports(), env.out)
		}
	})
}

// In flight, or moving on the ground at 30 kt or more, e.g. landing, a
// new plan waits, unseen, told once; one newer meanwhile takes its
// place, and only that one is imported once the aircraft is on the
// ground below 30 kt, e.g. taxiing in. A flight ended by leaving it, e.g.
// to the sim's menu or closing the sim, ends the wait too; a sim not
// running at all never holds an import up.
func TestSimBriefWatchWaitsForFlight(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		fake := &fakeSimBrief{plan: planMade("1", time.Now().Add(-time.Hour))}
		env := testWatchSim(t, fake, fake.plan, func(sim *fakeSim) { sim.set(true, false, 110) })

		synctest.Wait()
		fake.set(planMade("2", time.Now()), nil)
		after(autoEvery)
		after(autoEvery)
		fake.set(planMade("3", time.Now()), nil)
		after(autoEvery)

		// Rolling out after landing.
		env.sim.set(true, true, 60)
		after(autoEvery)

		if env.imports() != 0 ||
			strings.Count(env.out.String(), "waits for the end of the flight") != 2 ||
			!strings.Contains(env.out.String(), "plan 3 EDDK-EDLN waits for the end of the "+
				"flight\n") {
			t.Fatalf("flying: %d\n%s", env.imports(), env.out)
		}

		// Taxiing in.
		env.sim.set(true, true, 12)
		after(autoEvery)

		if env.imports() != 1 || !strings.Contains(env.out.String(),
			"imported plan 3 EDDK-EDLN by itself") || strings.Contains(env.out.String(),
			"imported plan 2") {
			t.Fatalf("stopped: %d\n%s", env.imports(), env.out)
		}

		// Another flight, left in the air.
		env.sim.set(true, false, 100)
		fake.set(planMade("4", time.Now()), nil)
		after(autoEvery)
		env.sim.set(false, false, 0)
		after(autoEvery)

		// MSFS not running.
		env.sim.connected.Store(false)
		fake.set(planMade("5", time.Now()), nil)
		env.w.planned("EDDS", "EDDP")
		after(autoFastEvery)

		if env.imports() != 3 || !strings.Contains(env.out.String(),
			"imported plan 4 EDDK-EDLN by itself") || !strings.Contains(env.out.String(),
			"imported plan 5 EDDK-EDLN by itself") {
			t.Errorf("left, no sim: %d\n%s", env.imports(), env.out)
		}
	})
}

// Connected, but without a flight known yet, e.g. after a restart of
// SkyDemonConnect in flight, a new plan waits, as in flight, until the
// sim tells of the flight; one not known after 2 minutes is none, e.g.
// in the sim's menu.
func TestSimBriefWatchFlightUnknown(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		fake := &fakeSimBrief{plan: planMade("1", time.Now().Add(-time.Hour))}
		env := testWatch(t, fake, fake.plan)

		synctest.Wait()
		env.sim.set(false, false, 0)
		env.sim.connected.Store(false)
		after(time.Minute)
		fake.set(planMade("2", time.Now()), nil)
		env.sim.connected.Store(true)
		after(autoCheckEvery)

		if env.imports() != 0 || !strings.Contains(env.out.String(),
			"plan 2 EDDK-EDLN waits until the aircraft is placed\n") {
			t.Fatalf("connected: %d\n%s", env.imports(), env.out)
		}

		// In the air.
		env.sim.set(true, false, 120)
		after(autoEvery)
		env.sim.set(true, true, 5)
		after(autoEvery)

		if env.imports() != 1 {
			t.Fatalf("landed: %d\n%s", env.imports(), env.out)
		}

		// Reconnected, in the sim's menu for good.
		fake.set(planMade("3", time.Now()), nil)
		env.sim.set(false, false, 0)
		env.sim.connected.Store(false)
		after(autoCheckEvery)
		env.sim.connected.Store(true)
		after(autoCheckEvery)

		if env.imports() != 1 {
			t.Fatalf("reconnected: %d\n%s", env.imports(), env.out)
		}

		after(flightSettle)

		if env.imports() != 2 {
			t.Errorf("menu: %d\n%s", env.imports(), env.out)
		}
	})
}

// The plan seen last notes whose it is: with the SimBrief user changed
// while SkyDemonConnect didn't run, the new user's latest plan is
// imported, though made before the other user's seen last, as at the
// first start; of the same user, it isn't.
func TestSimBriefWatchUserChangedMeanwhile(t *testing.T) {
	t.Parallel()

	for _, want := range []struct {
		user    string
		imports int
	}{
		{"SomeoneElse", 1},
		{testSimBriefName, 0},
	} {
		synctest.Test(t, func(t *testing.T) {
			u, err := simbrief.ParseUser(want.user)
			if err != nil {
				t.Fatal(err)
			}

			fake := &fakeSimBrief{plan: planMade("1", time.Now().Add(-time.Hour))}
			env := testWatchAfter(t, fake, nil, func(s *Import, _ string) {
				seen := planMade("0", time.Now().Add(-30*time.Minute))

				b, err := json.Marshal(seenOf(seen, u))
				if err == nil {
					err = os.WriteFile(filepath.Join(s.appDir, simbriefSeenFile), b, 0o600)
				}

				if err != nil {
					t.Fatal(err)
				}
			})

			synctest.Wait()

			older := strings.Contains(env.out.String(),
				"plan 1 EDDK-EDLN not imported: it isn't newer than the plan seen last\n")
			if env.imports() != want.imports || older != (want.imports == 0) {
				t.Errorf("%s: %d\n%s", want.user, env.imports(), env.out)
			}
		})
	}
}

// SkyDemonConnect started again, e.g. in flight: its first look asks
// SimBrief at once, but a new plan waits for the sim to connect, then for
// the flight, so that a plan made meanwhile isn't imported mid-air;
// without MSFS, it is imported 30 s after the start, without asking
// SimBrief again, which Check SimBrief now says meanwhile.
func TestSimBriefWatchStartsBeforeSim(t *testing.T) {
	t.Parallel()

	// A watch of a plan newer than the one seen last, the sim not
	// connected yet, nor the flight known.
	start := func(t *testing.T) (*fakeSimBrief, *fakeSim, *Import, *Watch, *testutil.Buffer) {
		t.Helper()

		s, routes, out := testImport(t, testSimBriefName, nil)
		fake := &fakeSimBrief{plan: planMade("1", time.Now().Add(-time.Minute))}
		s.latest, s.since, s.notices = fake.latest, time.Now(), testNotices(s)

		sim := new(fakeSim)
		s.flight = sim.flight

		err := os.MkdirAll(routes, 0o700)
		if err == nil {
			err = os.WriteFile(filepath.Join(s.appDir, simbriefSeenFile),
				fmt.Appendf(nil, `{"id":"0","generated":%d}`,
					time.Now().Add(-time.Hour).Unix()), 0o600)
		}

		if err != nil {
			t.Fatal(err)
		}

		return fake, sim, s, runWatch(t, s, sim), out
	}

	waitsStartLog := "plan 1 EDDK-EDLN waits up to 30 seconds for MSFS to connect\n"

	synctest.Test(t, func(t *testing.T) {
		fake, sim, _, _, out := start(t)

		synctest.Wait()

		if fake.count() != 1 || strings.Contains(out.String(), "by itself as") ||
			!strings.Contains(out.String(), waitsStartLog) {
			t.Fatalf("at the start: asked %d\n%s", fake.count(), out)
		}

		after(10 * time.Second)
		sim.connected.Store(true)
		after(simConnectWait)

		if fake.count() != 2 || strings.Contains(out.String(), "by itself as") ||
			strings.Count(out.String(), "waits until the aircraft is placed\n") != 1 {
			t.Errorf("connected: asked %d\n%s", fake.count(), out)
		}
	})

	synctest.Test(t, func(t *testing.T) {
		fake, _, s, w, out := start(t)

		synctest.Wait()
		w.CheckNow(noBox(t))
		synctest.Wait()

		if b := takeBalloon(t, s); b.Title != CheckTitle || b.Text != "SimBrief's new plan "+
			"EDDK-EDLN waits up to 30 seconds for MSFS to connect, then it is imported." {
			t.Fatalf("checked: %+v", b)
		}

		after(simConnectWait - time.Second)

		if fake.count() != 2 || strings.Contains(out.String(), "by itself as") {
			t.Fatalf("without MSFS, before %v: asked %d\n%s", simConnectWait, fake.count(), out)
		}

		after(time.Second)

		if fake.count() != 2 || strings.Count(out.String(), "by itself as") != 1 {
			t.Errorf("without MSFS: asked %d\n%s", fake.count(), out)
		}
	})
}

// Turned off while a look waits for SimBrief, or after it answered but
// before the plan is saved, the look ends: the plan isn't imported, nor
// noted as seen.
func TestSimBriefWatchOffWhileLooking(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		fake := &fakeSimBrief{plan: planMade("1", time.Now().Add(-time.Minute))}
		env := testWatch(t, fake, planMade("0", time.Now().Add(-time.Hour)))

		synctest.Wait()

		hold := make(chan struct{})

		fake.mu.Lock()
		fake.hold = hold
		fake.mu.Unlock()

		fake.set(planMade("2", time.Now()), nil)
		after(autoEvery)

		env.w.SetOn(false)
		close(hold)
		after(autoEvery)

		if env.imports() != 1 || fake.count() != 2 {
			t.Errorf("imports %d, asked %d\n%s", env.imports(), fake.count(), env.out)
		}
	})

	synctest.Test(t, func(t *testing.T) {
		var (
			off   atomic.Bool
			watch atomic.Pointer[Watch]
		)

		// Turned off as the look asks whether the aircraft flies, right
		// before it saves.
		fake := &fakeSimBrief{plan: planMade("1", time.Now().Add(-time.Minute))}
		env := testWatchAfter(t, fake, planMade("0", time.Now().Add(-time.Hour)),
			func(s *Import, _ string) {
				flight := s.flight
				s.flight = func() (position.Flight, bool) {
					if off.Load() {
						watch.Load().SetOn(false)
					}

					return flight()
				}
			})
		watch.Store(env.w)

		synctest.Wait()

		off.Store(true)
		fake.set(planMade("2", time.Now()), nil)
		after(autoEvery)

		seen, _ := env.s.lastSeen()
		if env.imports() != 1 || seen.ID != "1" || strings.Contains(env.out.String(), "waits") {
			t.Errorf("imports %d, seen %+v\n%s", env.imports(), seen, env.out)
		}
	})

	synctest.Test(t, func(t *testing.T) {
		var (
			armed, off atomic.Bool
			watch      atomic.Pointer[Watch]
		)

		// Turned off once the look found the aircraft on the ground, as it
		// starts to save, e.g. while it looks for the cruise profile: the
		// clock it asks next is the one of autoSave's log.
		fake := &fakeSimBrief{plan: planMade("1", time.Now().Add(-time.Minute))}
		env := testWatchAfter(t, fake, planMade("0", time.Now().Add(-time.Hour)),
			func(s *Import, _ string) {
				flight, clock := s.flight, s.clock
				s.flight = func() (position.Flight, bool) {
					if off.CompareAndSwap(true, false) {
						armed.Store(true)
					}

					return flight()
				}
				s.clock = func() time.Time {
					if armed.CompareAndSwap(true, false) {
						watch.Load().SetOn(false)
					}

					return clock()
				}
			})
		watch.Store(env.w)

		synctest.Wait()

		off.Store(true)
		fake.set(planMade("2", time.Now()), nil)
		after(autoEvery)

		seen, _ := env.s.lastSeen()
		if env.imports() != 1 || seen.ID != "1" || takeNotice(env.s.notices) == nil ||
			takeNotice(env.s.notices) != nil ||
			!strings.Contains(env.out.String(), "plan 2 EDDK-EDLN not imported by itself: "+
				"the look was ended\n") {
			t.Errorf("imports %d, seen %+v\n%s", env.imports(), seen, env.out)
		}
	})
}

// A SimBrief account without a plan yet is no failure: its first plan is
// imported, also after the user changed, or the import was turned on.
func TestSimBriefWatchFirstPlan(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		fake := &fakeSimBrief{err: simbrief.ErrNoPlan}
		env := testWatch(t, fake, nil)

		synctest.Wait()

		if env.imports() != 0 || strings.Contains(env.out.String(), "looking for") {
			t.Fatalf("no plan:\n%s", env.out)
		}

		fake.set(planMade("1", time.Now()), nil)
		after(autoEvery)

		if env.imports() != 1 {
			t.Fatalf("first: %d\n%s", env.imports(), env.out)
		}

		for _, change := range []func(){
			env.w.UserChanged,
			func() {
				env.w.SetOn(false)
				env.w.SetOn(true)
			},
		} {
			fake.set(nil, simbrief.ErrNoPlan)
			change()
			after(autoFastEvery)

			n := env.imports()

			fake.set(planMade("2", time.Now()), nil)
			after(autoEvery)

			if env.imports() != n+1 {
				t.Errorf("after a change: %d\n%s", env.imports(), env.out)
			}
		}
	})
}

// The import's file that the pilot changed since, e.g. saved in
// SkyDemon, is the pilot's newest route: a plan made after it replaces
// it, as the import always writes the same file, but first keeps the
// pilot's as SimBrief (your changes).flightplan, an older copy replaced,
// which the notices and the log say. The copy keeps the time the pilot
// saved it, so that the plan's file is the newest route, and it isn't the
// pilot's route either: it holds up no plan made after.
func TestSimBriefWatchReplacesEdited(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		fake := &fakeSimBrief{plan: planMade("1", time.Now().Add(-time.Hour))}
		env := testWatch(t, fake, nil)

		synctest.Wait()
		takeNotice(env.s.notices)

		path := filepath.Join(env.routes, simbrief.FileName)
		kept := filepath.Join(env.routes, simbrief.KeptName)

		edit := func(mark string) (string, time.Time) {
			t.Helper()

			edited := testutil.ReadFile(t, env.routes, simbrief.FileName) + "<!-- " + mark + " -->"
			savedAt := time.Now()

			err := os.WriteFile(path, []byte(edited), 0o600)
			if err == nil {
				err = os.Chtimes(path, savedAt, savedAt)
			}

			if err != nil {
				t.Fatal(err)
			}

			return edited, savedAt
		}

		edited, savedAt := edit("a")

		after(time.Minute)
		fake.set(planMade("2", time.Now()), nil)
		after(autoEvery)

		keptInfo, err := os.Stat(kept)
		if err != nil {
			t.Fatal(err)
		}

		mainInfo, err := os.Stat(path)
		if err != nil {
			t.Fatal(err)
		}

		if testutil.ReadFile(t, env.routes, simbrief.FileName) == edited ||
			testutil.ReadFile(t, env.routes, simbrief.KeptName) != edited ||
			strings.Join(testutil.Files(t, env.routes), ",") !=
				simbrief.KeptName+","+simbrief.FileName || env.imports() != 2 ||
			!keptInfo.ModTime().Equal(savedAt) || !mainInfo.ModTime().After(savedAt) ||
			!strings.Contains(env.out.String(), "simbrief: SimBrief.flightplan, changed since "+
				"it was written, kept as SimBrief (your changes).flightplan before it is replaced\n") {
			t.Fatalf("%v, kept at %v, not %v\n%s", testutil.Files(t, env.routes),
				keptInfo.ModTime(), savedAt, env.out)
		}

		if n := takeNotice(env.s.notices); n == nil || n.Text != "Saved SimBrief's new plan "+
			"EDDK-EDLN as SimBrief.flightplan. Your changed route is kept as SimBrief (your "+
			"changes).flightplan." {
			t.Errorf("notice %+v", n)
		}

		if got := env.s.imported(); got == nil || !strings.HasSuffix(got.Text,
			" Your changed route is kept as SimBrief (your changes).flightplan.") {
			t.Errorf("EFB: %+v", got)
		}

		// Not the pilot's route, but the import's, named after it.
		record := RecordFile(env.s.appDir)

		newest, err := simbrief.NewestRoute(env.routes, record, time.Now())
		name, _, nameErr := simbrief.RouteInfo(record, kept, nil)

		if err != nil || !newest.IsZero() || nameErr != nil ||
			name != "SimBrief EDDK-EDLN (your changes)" {
			t.Errorf("newest %v, %v, named %q, %v", newest, err, name, nameErr)
		}

		// Unchanged, the copy stays as it is; changed again, it is
		// replaced.
		after(time.Minute)
		fake.set(planMade("3", time.Now()), nil)
		after(autoEvery)

		if testutil.ReadFile(t, env.routes, simbrief.KeptName) != edited || env.imports() != 3 {
			t.Errorf("unchanged: %d\n%s", env.imports(), env.out)
		}

		edited, _ = edit("b")

		after(time.Minute)
		fake.set(planMade("4", time.Now()), nil)
		after(autoEvery)

		if testutil.ReadFile(t, env.routes, simbrief.KeptName) != edited || env.imports() != 4 {
			t.Errorf("changed again: %d\n%s", env.imports(), env.out)
		}
	})
}

// A copy of the pilot's changes that can't be written saves nothing: the
// plan isn't imported, warned of as a save that failed, and the pilot's
// file is kept. Where Controlled folder access may have blocked it, the
// warning gives its hint whole, within what a balloon holds. A copy whose
// record couldn't be written is kept all the same.
func TestSimBriefWatchKeepChangesFails(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		name    string
		err     error
		want    string
		blocked bool
	}{
		{
			"blocked", fs.ErrPermission, "Couldn't keep your changes." + userfolders.BlockedHint,
			true,
		},
		{
			"other", errTestOffline, "Couldn't keep your changes, so SimBrief's plan isn't saved: ",
			false,
		},
	} {
		synctest.Test(t, func(t *testing.T) {
			fake := &fakeSimBrief{plan: planMade("1", time.Now().Add(-time.Hour))}
			env := testWatch(t, fake, nil)

			synctest.Wait()
			takeNotice(env.s.notices)

			path := filepath.Join(env.routes, simbrief.FileName)
			edited := testutil.ReadFile(t, env.routes, simbrief.FileName) + "<!-- -->"

			err := os.WriteFile(path, []byte(edited), 0o600)
			if err != nil {
				t.Fatal(err)
			}

			env.s.keepFile = func(dir, _ string) (string, error) {
				return "", &fs.PathError{
					Op: "open", Path: filepath.Join(dir, simbrief.KeptName+".4294967295.tmp"),
					Err: tc.err,
				}
			}

			after(time.Minute)
			fake.set(planMade("2", time.Now()), nil)
			after(autoEvery)

			n := takeNotice(env.s.notices)
			if n == nil || n.Title != failedTitle || !n.Warning ||
				!strings.HasPrefix(n.Text, tc.want) ||
				tc.blocked && (n.Text != tc.want || len(n.Text) >= balloon.MaxText) ||
				testutil.ReadFile(t, env.routes, simbrief.FileName) != edited ||
				env.imports() != 1 || !strings.Contains(
				env.out.String(),
				"simbrief: couldn't keep the changes to SimBrief.flightplan, so it isn't replaced: ",
			) {
				t.Errorf("%s: notice %+v\n%s", tc.name, n, env.out)
			}
		})
	}

	// Not recorded: kept, and imported.
	synctest.Test(t, func(t *testing.T) {
		fake := &fakeSimBrief{plan: planMade("1", time.Now().Add(-time.Hour))}
		env := testWatch(t, fake, nil)

		synctest.Wait()
		takeNotice(env.s.notices)

		env.s.keepFile = func(string, string) (string, error) {
			return simbrief.KeptName, fmt.Errorf("%w: %w", simbrief.ErrNotRecorded, errTestOffline)
		}

		fake.set(planMade("2", time.Now()), nil)
		after(autoEvery)

		if n := takeNotice(env.s.notices); n == nil || n.Title != autoTitle ||
			!strings.HasSuffix(n.Text, " Your changed route is kept as SimBrief (your "+
				"changes).flightplan.") || env.imports() != 2 ||
			!strings.Contains(env.out.String(), "simbrief: SimBrief (your changes).flightplan: "+
				simbrief.ErrNotRecorded.Error()) {
			t.Errorf("not recorded: %+v\n%s", n, env.out)
		}
	})
}

// Check SimBrief now without the Routes folder says what to do, whole
// within a balloon, also of a plan of the longest name: the folder's
// error, of a path maybe long, is the log's only. A Routes folder that
// can't be read, here a file, isn't made by saving a route: it says so.
func TestSimBriefCheckNoRoutes(t *testing.T) {
	t.Parallel()

	for _, file := range []bool{false, true} {
		synctest.Test(t, func(t *testing.T) {
			long := strings.Repeat("W", 40)
			plan := planMade("1", time.Now())
			plan.Origin, plan.Destination = long, long
			fake := &fakeSimBrief{plan: plan}

			env := testWatchAfter(t, fake, planMade("0", time.Now().Add(-time.Hour)),
				func(_ *Import, routes string) {
					err := os.Rename(routes, routes+".gone")
					if err == nil && file {
						err = os.WriteFile(routes, nil, 0o600)
					}

					if err != nil {
						t.Fatal(err)
					}
				})

			synctest.Wait()
			env.w.CheckNow(noBox(t))
			synctest.Wait()

			want := ". Save a route in SkyDemon once, or set the Routes folder in Settings… " +
				"in the tray menu and restart SkyDemonConnect."
			if file {
				want = ": SkyDemon's Routes folder can't be read: see the log."
			}

			b := takeBalloon(t, env.s)
			if b.Title != CheckTitle || len(b.Text) >= balloon.MaxText ||
				!strings.HasSuffix(b.Text, want) ||
				!strings.Contains(b.Text, plan.Name()) || len(plan.Name()) != 25 {
				t.Errorf("file %v: %d bytes: %+v\n%s", file, len(b.Text), b, env.out)
			}
		})
	}
}

// A plan whose save failed, e.g. without the Routes folder, isn't taken
// as seen: the next look imports it. That the folder is missing is
// logged once for the plan, not at each look. An old plan is noted as
// seen without the folder all the same.
func TestSimBriefWatchRetriesSave(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		fake := &fakeSimBrief{plan: planMade("1", time.Now())}

		var gone string

		// The folder taken away before the watch's first look, not while
		// it runs: see testWatchAfter.
		env := testWatchAfter(t, fake, planMade("0", time.Now().Add(-time.Hour)),
			func(_ *Import, routes string) {
				gone = routes + ".gone"

				err := os.Rename(routes, gone)
				if err != nil {
					t.Fatal(err)
				}
			})

		synctest.Wait()

		if seen, _ := env.s.lastSeen(); seen.ID != "0" || env.imports() != 0 ||
			!strings.Contains(env.out.String(), "plan 1 EDDK-EDLN not imported yet: SkyDemon's "+
				"Routes folder: ") {
			t.Fatalf("seen %+v\n%s", seen, env.out)
		}

		after(autoEvery)

		if n := strings.Count(env.out.String(), "not imported yet"); n != 1 {
			t.Errorf("logged %d times\n%s", n, env.out)
		}

		fake.set(planMade("2", time.Now().Add(-13*time.Hour)), nil)
		after(autoEvery)

		if seen, _ := env.s.lastSeen(); seen.ID != "2" || !strings.Contains(env.out.String(),
			"plan 2 EDDK-EDLN not imported: it isn't newer than the plan seen last") {
			t.Fatalf("old plan: seen %+v\n%s", seen, env.out)
		}

		fake.set(planMade("1", time.Now()), nil)

		err := os.Rename(gone, env.routes)
		if err != nil {
			t.Fatal(err)
		}

		after(autoEvery)

		if seen, _ := env.s.lastSeen(); seen.ID != "1" || env.imports() != 1 {
			t.Errorf("seen %+v\n%s", seen, env.out)
		}
	})
}

// errSaveBlocked is a write of the plan that fails, as Controlled folder
// access may fail it.
var errSaveBlocked = errors.New("access denied")

// blockSaves has s's writes of plans fail while the flag it returns is
// set, as it is at first.
func blockSaves(s *Import) *atomic.Bool {
	var blocked atomic.Bool

	blocked.Store(true)

	save := s.saveFile
	s.saveFile = func(dir string, p *simbrief.Plan, a *flightplan.Aircraft, record string,
		l *log.Logger,
	) error {
		if blocked.Load() {
			return errSaveBlocked
		}

		return save(dir, p, a, record, l)
	}

	return &blocked
}

// A new plan that can't be saved, e.g. as Controlled folder access blocks
// the write, is logged and told in a warning once, and the looks back off
// as for SimBrief not answering; saved at last, it is imported, the
// warning stale.
func TestSimBriefWatchSaveFails(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		fake := &fakeSimBrief{plan: planMade("1", time.Now())}

		var blocked *atomic.Bool

		env := testWatchAfter(t, fake, planMade("0", time.Now().Add(-time.Hour)),
			func(s *Import, _ string) { blocked = blockSaves(s) })

		synctest.Wait()

		b := takeBalloon(t, env.s)
		if env.imports() != 0 || fake.count() != 1 || b.Title != failedTitle || !b.Warning ||
			!strings.HasPrefix(b.Text, "Couldn't save the plan to SkyDemon's Routes folder: ") {
			t.Fatalf("balloon %+v, asked %d\n%s", b, fake.count(), env.out)
		}

		// Backing off: after 1 minute, then 2.
		after(autoEvery)
		after(autoEvery)

		if fake.count() != 2 {
			t.Errorf("asked %d, not 2", fake.count())
		}

		after(autoEvery)

		if fake.count() != 3 || hubOf(env.s).next() != nil ||
			strings.Count(env.out.String(), "importing it by itself") != 1 ||
			strings.Count(env.out.String(), "not imported yet") != 1 {
			t.Errorf("asked %d, logged again\n%s", fake.count(), env.out)
		}

		blocked.Store(false)
		after(4 * autoEvery)

		u, _, _ := User(env.s.appDir)
		if env.imports() != 1 || env.s.failing(seenOf(fake.plan, u)) {
			t.Errorf("imported %d\n%s", env.imports(), env.out)
		}
	})
}

// A new plan whose write Controlled folder access may have blocked is
// told with the hint alone, whole in the warning, not with the error,
// whose temporary file's path would cut the hint off; the log has it.
func TestSimBriefWatchSaveBlocked(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		fake := &fakeSimBrief{plan: planMade("1", time.Now())}

		var tmp string

		env := testWatchAfter(t, fake, planMade("0", time.Now().Add(-time.Hour)),
			func(s *Import, routes string) {
				tmp = filepath.Join(routes, simbrief.FileName+".1234567890.tmp")
				s.saveFile = func(string, *simbrief.Plan, *flightplan.Aircraft, string,
					*log.Logger,
				) error {
					return fmt.Errorf("write: %w",
						&fs.PathError{Op: "open", Path: tmp, Err: fs.ErrPermission})
				}
			})

		synctest.Wait()

		b := takeBalloon(t, env.s)
		if b.Title != failedTitle || !b.Warning ||
			b.Text != saveFailedText+"."+userfolders.BlockedHint ||
			len(b.Text) >= balloon.MaxText || !strings.Contains(env.out.String(), tmp) {
			t.Errorf("balloon %+v\n%s", b, env.out)
		}
	})
}

// The warning that a new plan couldn't be saved goes stale, not told,
// once the plan is seen otherwise, e.g. imported from the tray.
func TestSimBriefWatchSaveFailsSeen(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		fake := &fakeSimBrief{plan: planMade("1", time.Now())}
		env := testWatchAfter(t, fake, planMade("0", time.Now().Add(-time.Hour)),
			func(s *Import, _ string) { blockSaves(s) })

		synctest.Wait()

		u, _, err := User(env.s.appDir)
		if err != nil {
			t.Fatal(err)
		}

		seen := seenOf(fake.plan, u)
		if !env.s.failing(seen) {
			t.Fatalf("not failing\n%s", env.out)
		}

		env.s.seenNow(fake.plan, u)

		if env.s.failing(seen) || hubOf(env.s).next() != nil {
			t.Errorf("still warned of\n%s", env.out)
		}
	})
}

// SimBrief not knowing the user, or refusing it, is told in a warning,
// once for each user and error, as the looks back off unsaid otherwise.
func TestSimBriefWatchTellsRefused(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		fake := &fakeSimBrief{err: simbrief.ErrUnknownUser}
		env := testWatch(t, fake, planMade("0", time.Now().Add(-time.Hour)))

		synctest.Wait()

		b := takeBalloon(t, env.s)
		if b.Title != refusedTitle || !b.Warning ||
			b.Text != FetchFailedText(simbrief.ErrUnknownUser) {
			t.Fatalf("balloon %+v", b)
		}

		after(autoEvery)

		if fake.count() != 2 || hubOf(env.s).next() != nil {
			t.Errorf("asked %d, told again", fake.count())
		}
	})
}

// The warning that SimBrief refused the user goes stale, not told, once a
// look gets through, e.g. as the user was fixed, also to find no plan
// yet.
func TestSimBriefWatchRefusedStale(t *testing.T) {
	t.Parallel()

	for _, noPlan := range []bool{false, true} {
		synctest.Test(t, func(t *testing.T) {
			old := planMade("0", time.Now().Add(-time.Hour))
			fake := &fakeSimBrief{err: simbrief.ErrRefused}
			env := testWatch(t, fake, old)

			synctest.Wait()

			if noPlan {
				fake.set(nil, simbrief.ErrNoPlan)
			} else {
				fake.set(old, nil)
			}

			after(autoEvery)

			if fake.count() != 2 || hubOf(env.s).next() != nil {
				t.Errorf("no plan %v: asked %d, still warned of\n%s", noPlan, fake.count(),
					env.out)
			}
		})
	}
}

// The warning that SimBrief refused the user goes stale, not told, once
// the user is removed, though no look gets through: at once by the
// Settings, or, edited by hand, removed or another, at the next look.
func TestSimBriefWatchRefusedUserRemoved(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		name     string
		user     string
		settings bool
	}{
		{"settings, removed", "", true},
		{"by hand, removed", "", false},
		{"by hand, another", "434343", false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()

			synctest.Test(t, func(t *testing.T) {
				fake := &fakeSimBrief{err: simbrief.ErrRefused}
				env := testWatch(t, fake, planMade("0", time.Now().Add(-time.Hour)))

				synctest.Wait()

				userFile := filepath.Join(env.s.appDir, UserFile)

				err := os.Remove(userFile)
				if tc.user != "" {
					err = os.WriteFile(userFile, []byte(tc.user+"\n"), 0o600)
				}

				if err != nil {
					t.Fatal(err)
				}

				if tc.settings {
					env.w.UserChanged()
					synctest.Wait()
				} else {
					// Not refused any more, just not answering.
					fake.set(nil, simbrief.ErrUnreachable)
					after(autoEvery)
				}

				if n := hubOf(env.s).next(); n != nil && n.Title == refusedTitle {
					t.Errorf("still warned of: %+v\n%s", n, env.out)
				}
			})
		})
	}
}

// A look under way as the SimBrief user changes doesn't warn that
// SimBrief refused the user before, once it answers so.
func TestSimBriefWatchRefusedAfterUserChanged(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		hold := make(chan struct{})
		fake := &fakeSimBrief{err: simbrief.ErrRefused, hold: hold}
		env := testWatch(t, fake, planMade("0", time.Now().Add(-time.Hour)))

		synctest.Wait()

		err := os.WriteFile(filepath.Join(env.s.appDir, UserFile), []byte("434343\n"),
			0o600)
		if err != nil {
			t.Fatal(err)
		}

		env.w.UserChanged()
		close(hold)
		synctest.Wait()

		if fake.count() != 1 {
			t.Fatalf("asked %d", fake.count())
		}

		if n := hubOf(env.s).next(); n != nil && n.Title == refusedTitle {
			t.Errorf("warned of the user before: %+v\n%s", n, env.out)
		}
	})
}

// A look under way as the user changes or is removed, whose plan then
// can't be saved, doesn't warn of the user before's plan either.
func TestSimBriefWatchSaveFailsAfterUserChanged(t *testing.T) {
	t.Parallel()

	for _, user := range []string{"434343", ""} {
		t.Run("user "+user, func(t *testing.T) {
			t.Parallel()

			synctest.Test(t, func(t *testing.T) {
				hold := make(chan struct{})
				fake := &fakeSimBrief{plan: planMade("1", time.Now()), hold: hold}
				env := testWatchAfter(t, fake, planMade("0", time.Now().Add(-time.Hour)),
					func(s *Import, _ string) { blockSaves(s) })

				synctest.Wait()

				userFile := filepath.Join(env.s.appDir, UserFile)

				err := os.Remove(userFile)
				if user != "" {
					err = os.WriteFile(userFile, []byte(user+"\n"), 0o600)
				}

				if err != nil {
					t.Fatal(err)
				}

				env.w.UserChanged()
				close(hold)
				synctest.Wait()

				if fake.count() != 1 {
					t.Fatalf("asked %d", fake.count())
				}

				if n := hubOf(env.s).next(); n != nil && n.Title == failedTitle {
					t.Errorf("warned of the user before's plan: %+v\n%s", n, env.out)
				}

				env.s.mu.Lock()
				failed := env.s.failed
				env.s.mu.Unlock()

				if failed != (seenPlan{}) ||
					!strings.Contains(env.out.String(), "of a user no longer set up not imported") {
					t.Errorf("failing %+v\n%s", failed, env.out)
				}
			})
		})
	}
}

// A user file that can't be read as a plan can't be saved, e.g. as it is
// being saved, leaves the warning the plan's.
func TestSimBriefWatchSaveFailsUserUnreadable(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		hold := make(chan struct{})
		fake := &fakeSimBrief{plan: planMade("1", time.Now()), hold: hold}
		env := testWatchAfter(t, fake, planMade("0", time.Now().Add(-time.Hour)),
			func(s *Import, _ string) { blockSaves(s) })

		synctest.Wait()

		u, _, err := User(env.s.appDir)
		if err != nil {
			t.Fatal(err)
		}

		// A folder in its place: it can't be read.
		userFile := filepath.Join(env.s.appDir, UserFile)

		err = os.Remove(userFile)
		if err == nil {
			err = os.Mkdir(userFile, 0o700)
		}

		if err != nil {
			t.Fatal(err)
		}

		close(hold)
		synctest.Wait()

		b := takeBalloon(t, env.s)
		if b.Title != failedTitle || !env.s.failing(seenOf(fake.plan, u)) {
			t.Errorf("balloon %+v\n%s", b, env.out)
		}
	})
}

// Check SimBrief now tells a refusal or a plan it couldn't save by its
// reply alone, counted as told: no warning comes with it, nor at the
// looks after.
func TestSimBriefWatchCheckNowTellsOnce(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		name  string
		title string
		save  bool
	}{
		{"refused", refusedTitle, false},
		{"not saved", failedTitle, true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()

			synctest.Test(t, func(t *testing.T) {
				seen := planMade("0", time.Now().Add(-time.Hour))
				fake := &fakeSimBrief{plan: seen}
				env := testWatchAfter(t, fake, seen, func(s *Import, _ string) {
					blockSaves(s)
				})

				synctest.Wait()

				if tc.save {
					fake.set(planMade("1", time.Now()), nil)
				} else {
					fake.set(nil, simbrief.ErrRefused)
				}

				env.w.CheckNow(noBox(t))
				synctest.Wait()

				if b := takeBalloon(t, env.s); !b.Warning || b.Title == tc.title {
					t.Fatalf("reply %+v\n%s", b, env.out)
				}

				if hubOf(env.s).waiting() {
					t.Fatalf("told twice: %+v\n%s", hubOf(env.s).next(), env.out)
				}

				after(time.Hour)

				if hubOf(env.s).waiting() {
					t.Errorf("told again: %+v\n%s", hubOf(env.s).next(), env.out)
				}
			})
		})
	}
}

// The warning that a plan couldn't be saved goes stale, not told, once
// the SimBrief user changes, the plan being the user before's.
func TestSimBriefWatchSaveFailsUserChanged(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		fake := &fakeSimBrief{plan: planMade("1", time.Now())}
		env := testWatchAfter(t, fake, planMade("0", time.Now().Add(-time.Hour)),
			func(s *Import, _ string) { blockSaves(s) })

		synctest.Wait()

		u, _, err := User(env.s.appDir)
		if err != nil {
			t.Fatal(err)
		}

		seen := seenOf(fake.plan, u)
		if !env.s.failing(seen) {
			t.Fatalf("not failing\n%s", env.out)
		}

		err = os.WriteFile(filepath.Join(env.s.appDir, UserFile), []byte("434343\n"),
			0o600)
		if err != nil {
			t.Fatal(err)
		}

		fake.set(nil, simbrief.ErrUnreachable)
		env.w.UserChanged()
		synctest.Wait()

		if env.s.failing(seen) || hubOf(env.s).next() != nil {
			t.Errorf("still warned of\n%s", env.out)
		}
	})
}

// A plan imported by itself warns, as the tray's import does, of a
// departure far from the aircraft on the ground: in its balloon and the
// EFB app's card.
func TestSimBriefWatchWarnsAway(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		plan := planMade("1", time.Now())
		plan.Points[0].Lat += 0.25

		fake := &fakeSimBrief{plan: plan}
		env := testWatch(t, fake, planMade("0", time.Now().Add(-time.Hour)))

		synctest.Wait()

		b := takeBalloon(t, env.s)
		if env.imports() != 1 || !b.Warning || !strings.HasPrefix(b.Text, checkText) ||
			!strings.Contains(env.s.imported().Text, checkText) {
			t.Errorf("balloon %+v, imported %+v\n%s", b, env.s.imported(), env.out)
		}
	})
}

// A look that fails waits longer each time, from a minute up to an hour;
// Plan in SimBrief, a SimBrief user changed, the sim connecting or Check
// SimBrief now ends that.
// SimBrief having no plan yet is no failure.
func TestSimBriefWatchBacksOff(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		fake := &fakeSimBrief{err: simbrief.ErrUnreachable}
		env := testWatch(t, fake, planMade("0", time.Now().Add(-time.Hour)))

		synctest.Wait()

		// Asked at once, then after 1, 2, 4, 8, 16 and 32 minutes.
		for i, wait := range []time.Duration{
			time.Minute, 2 * time.Minute, 4 * time.Minute, 8 * time.Minute, 16 * time.Minute,
			32 * time.Minute,
		} {
			after(wait - time.Second)

			if fake.count() != i+1 {
				t.Fatalf("before %d: asked %d", i+2, fake.count())
			}

			after(time.Second)

			if fake.count() != i+2 {
				t.Fatalf("after %v: asked %d", wait, fake.count())
			}
		}

		if !strings.Contains(env.out.String(), "simbrief: looking for a new plan: couldn't "+
			"reach SimBrief\n") || strings.Contains(env.out.String(), testSimBriefName) {
			t.Errorf("log\n%s", env.out)
		}

		// Plan in SimBrief: within 30 s, then backing off from a minute.
		env.w.planned("EDDS", "EDDP")
		after(autoFastEvery)

		if fake.count() != 8 {
			t.Fatalf("planned: asked %d", fake.count())
		}

		after(time.Minute)

		if fake.count() != 9 {
			t.Errorf("planned, failing: asked %d", fake.count())
		}

		// No plan yet: every 30 s.
		fake.set(nil, simbrief.ErrNoPlan)
		env.w.planned("EDDS", "EDDP")
		after(autoFastEvery)
		after(time.Minute)

		if fake.count() != 12 || strings.Contains(env.out.String(), "No flight plan") {
			t.Errorf("no plan: asked %d\n%s", fake.count(), env.out)
		}

		// After the fast looks, failing again: the sim connecting, or the
		// user changed, looks at once.
		fake.set(nil, simbrief.ErrUnreachable)
		after(plannedFastFor)

		n := fake.count()

		env.sim.connected.Store(false)
		after(autoCheckEvery)
		env.sim.connected.Store(true)
		after(autoCheckEvery)

		if fake.count() != n+1 {
			t.Errorf("connected: asked %d, not %d", fake.count(), n+1)
		}

		env.w.UserChanged()
		after(autoFastEvery)

		if fake.count() != n+2 {
			t.Errorf("user changed: asked %d, not %d", fake.count(), n+2)
		}
	})
}

// A look SimBrief doesn't answer within importWait failed: it is logged,
// and the next backs off, not ended quietly as for an import asked for.
func TestSimBriefWatchTimesOut(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		fake := &fakeSimBrief{hold: make(chan struct{})}
		env := testWatch(t, fake, planMade("0", time.Now().Add(-time.Hour)))

		after(importWait)

		if !strings.Contains(env.out.String(), "simbrief: looking for a new plan: couldn't "+
			"reach SimBrief: context deadline exceeded\n") {
			t.Errorf("log\n%s", env.out)
		}

		// Failing: the EFB app's first request in a flight doesn't look
		// again within 30 s, as it would after a look that didn't fail.
		env.w.flightStarted()
		after(autoFastEvery)

		if fake.count() != 1 {
			t.Errorf("flight started: asked %d", fake.count())
		}
	})
}

// The watch looks every minute with MSFS, every 5 without: at the start,
// also without it, and as it connects; and fast, every 30 s for 30
// minutes after Plan in SimBrief, and 2 after the EFB app asked first in
// a flight.
func TestSimBriefWatchPace(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		fake := &fakeSimBrief{plan: planMade("1", time.Now().Add(-time.Hour))}
		env := testWatchSim(t, fake, fake.plan, func(sim *fakeSim) { sim.connected.Store(false) })

		synctest.Wait()
		after(time.Hour)

		// At once, then every 5 minutes without the sim.
		if fake.count() != 13 {
			t.Fatalf("not connected: asked %d", fake.count())
		}

		env.w.planned("EDDS", "EDDP")
		synctest.Wait()
		after(plannedFastFor)

		// 30 s after the last, then 60 times within the 30 minutes; then
		// every 5 minutes again.
		if fake.count() != 73 {
			t.Errorf("planned: asked %d", fake.count())
		}

		after(10 * time.Minute)

		if fake.count() != 75 {
			t.Errorf("after: asked %d", fake.count())
		}

		env.sim.connected.Store(true)
		after(autoCheckEvery)

		// At once, then every minute.
		if fake.count() != 76 {
			t.Errorf("connected: asked %d", fake.count())
		}

		after(2 * autoEvery)

		if fake.count() != 78 {
			t.Errorf("connected, later: asked %d", fake.count())
		}

		env.w.flightStarted()
		after(flightFastFor)

		if fake.count() != 82 {
			t.Errorf("flight: asked %d", fake.count())
		}

		after(autoEvery)

		if fake.count() != 83 {
			t.Errorf("after the flight's: asked %d", fake.count())
		}
	})
}

// Turned off in the settings, or without a SimBrief user, the watch asks
// nothing; turned on, it looks soon, and imports a plan made while off by
// the usual rules, as it does after the SimBrief user changed.
func TestSimBriefWatchOffAndOn(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		fake := &fakeSimBrief{plan: planMade("1", time.Now())}
		env := testWatchAfter(t, fake, fake.plan, func(s *Import, _ string) {
			err := os.Remove(filepath.Join(s.appDir, UserFile))
			if err != nil {
				t.Fatal(err)
			}
		})

		after(time.Hour)

		if fake.count() != 0 {
			t.Fatalf("no user: asked %d", fake.count())
		}

		env.w.SetOn(false)

		err := os.WriteFile(filepath.Join(env.s.appDir, UserFile),
			[]byte(testSimBriefName+"\n"), 0o600)
		if err != nil {
			t.Fatal(err)
		}

		after(time.Hour)

		if fake.count() != 0 {
			t.Fatalf("off: asked %d", fake.count())
		}

		fake.set(planMade("2", time.Now().Add(-time.Hour)), nil)
		env.w.SetOn(true)
		after(autoFastEvery)

		if fake.count() != 1 || env.imports() != 1 ||
			!strings.Contains(env.out.String(), "settings: importing new SimBrief plans off\n") ||
			!strings.Contains(env.out.String(), "settings: importing new SimBrief plans on\n") {
			t.Fatalf("on: asked %d\n%s", fake.count(), env.out)
		}

		// The new user's latest, made before the plan seen last.
		fake.set(planMade("3", time.Now().Add(-2*time.Hour)), nil)

		err = os.WriteFile(filepath.Join(env.s.appDir, UserFile), []byte("424242\n"),
			0o600)
		if err != nil {
			t.Fatal(err)
		}

		env.w.UserChanged()
		after(autoFastEvery)

		if env.imports() != 2 {
			t.Errorf("user changed: %d\n%s", env.imports(), env.out)
		}

		// One more than 12 hours old isn't, as ever.
		err = os.WriteFile(filepath.Join(env.s.appDir, UserFile), []byte("434343\n"),
			0o600)
		if err != nil {
			t.Fatal(err)
		}

		fake.set(planMade("4", time.Now().Add(-13*time.Hour)), nil)
		env.w.UserChanged()
		after(autoFastEvery)

		if env.imports() != 2 || !strings.Contains(env.out.String(),
			"plan 4 EDDK-EDLN not imported: it is more than 12 hours old\n") {
			t.Errorf("old: %d\n%s", env.imports(), env.out)
		}
	})
}

// An import of the tray's or the EFB app's ends a look of the watch's
// running, which then fails nothing, waits for it, and imports the
// latest plan itself, telling what it saved; the watch doesn't import
// that plan again. One at a time: the watch looks not while one runs,
// and Check SimBrief now says so.
func TestSimBriefWatchManualImport(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		fake := &fakeSimBrief{plan: planMade("1", time.Now().Add(-time.Hour))}
		env := testWatch(t, fake, fake.plan)
		s := env.s

		synctest.Wait()
		fake.set(planMade("2", time.Now()), nil)

		fake.mu.Lock()
		fake.hold = make(chan struct{})
		fake.mu.Unlock()

		after(autoEvery)

		told := make(chan string, 1)

		s.start(func(text string, _ bool) { told <- text })
		synctest.Wait()

		// The look ended: the tray's import waits for SimBrief now.
		fake.mu.Lock()
		close(fake.hold)
		fake.hold = nil
		fake.mu.Unlock()

		synctest.Wait()

		text := <-told
		if !strings.HasPrefix(text, "Saved SimBrief's plan EDDK-EDLN, made 1 minute ago, as "+
			"SimBrief.flightplan") || strings.Contains(env.out.String(), "looking for") {
			t.Fatalf("tray: %q\n%s", text, env.out)
		}

		// The watch's next look sees it as seen.
		after(autoEvery)

		if env.imports() != 0 || fake.count() != 4 {
			t.Errorf("after: %d, asked %d\n%s", env.imports(), fake.count(), env.out)
		}

		// The EFB app's alike.
		fake.set(planMade("3", time.Now()), nil)

		fake.mu.Lock()
		fake.hold = make(chan struct{})
		fake.mu.Unlock()

		after(autoEvery)

		ended := make(chan error, 1)

		go func() {
			_, err := s.ForEFB(context.Background())
			ended <- err
		}()

		synctest.Wait()

		fake.mu.Lock()
		close(fake.hold)
		fake.hold = nil
		fake.mu.Unlock()

		err := <-ended
		if err != nil {
			t.Fatal(err)
		}

		after(autoEvery)

		// Only the EFB app's import tells of plan 3, not the watch.
		if env.imports() != 0 || strings.Count(env.out.String(), "plan 3 EDDK-EDLN") != 1 {
			t.Errorf("EFB: %d\n%s", env.imports(), env.out)
		}

		// While an import of the tray's runs, the watch asks nothing.
		fake.mu.Lock()
		fake.hold = make(chan struct{})
		fake.mu.Unlock()

		n := fake.count()

		s.start(func(text string, _ bool) { told <- text })
		synctest.Wait()
		env.w.planned("EDDS", "EDDP")
		after(autoFastEvery)

		if fake.count() != n+1 {
			t.Errorf("during the tray's: asked %d, not %d", fake.count(), n+1)
		}

		// Check SimBrief now meanwhile says it is being imported.
		env.w.CheckNow(noBox(t))
		synctest.Wait()

		if b := takeBalloon(t, s); fake.count() != n+1 || b.Title != CheckTitle ||
			b.Text != importingText {
			t.Errorf("checked during the tray's: asked %d, %+v", fake.count(), b)
		}

		fake.mu.Lock()
		close(fake.hold)
		fake.hold = nil
		fake.mu.Unlock()

		<-told
	})
}

// Where the plan seen last can't be noted in its file, e.g. a folder of
// its name, it is kept while the app runs: each new plan is imported
// once, and that the file can't be read is logged once.
func TestSimBriefWatchSeenUnwritable(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		fake := &fakeSimBrief{plan: planMade("1", time.Now().Add(-time.Hour))}
		s, routes, out := testImport(t, testSimBriefName, nil)
		s.latest = fake.latest

		err := os.MkdirAll(routes, 0o700)
		if err == nil {
			err = os.Mkdir(filepath.Join(s.appDir, simbriefSeenFile), 0o700)
		}

		if err != nil {
			t.Fatal(err)
		}

		sim := new(fakeSim)
		sim.connected.Store(true)
		runWatch(t, s, sim)
		synctest.Wait()
		fake.set(planMade("2", time.Now()), nil)
		after(autoEvery)
		after(autoEvery)
		// On Windows, each write of the seen file that fails is tried
		// again for about a second first (see fileio's busy), which the
		// bubble's clock counts: the looks after it come that much later.
		after(autoEvery + 5*time.Second)

		read := 0

		for line := range strings.Lines(out.String()) {
			if strings.Contains(line, simbriefSeenFile) &&
				!strings.Contains(line, "couldn't note") {
				read++
			}
		}

		if fake.count() != 4 || strings.Count(out.String(), "by itself as") != 2 ||
			strings.Count(out.String(), "couldn't note the plan seen last") != 2 || read != 1 {
			t.Errorf("asked %d\n%s", fake.count(), out)
		}
	})
}

// The route server tells the watch that SimBrief's page opened, for 30
// minutes of fast looks, and of which route, and that the EFB app asked
// first in a flight, for 2, the longer staying; and answers the plan
// imported by itself.
func TestSimBriefWatchConfigured(t *testing.T) {
	t.Parallel()

	s, _, _ := testImport(t, "", func() (*simbrief.Plan, error) { return nil, errTestOffline })

	var cfg routeserver.Config

	now := time.Now()
	s.clock = func() time.Time { return now }
	w := NewWatch(s, true, func() bool { return true }, s.log)
	w.Configure(&cfg)

	cfg.EFBFlight()

	if !w.fastUntil.Equal(now.Add(flightFastFor)) || w.reset || len(w.wake) != 1 {
		t.Errorf("flight: until %v, reset %v", w.fastUntil.Sub(now), w.reset)
	}

	cfg.SimBriefOpened("EDDK", "EDLN")
	cfg.EFBFlight()

	if !w.fastUntil.Equal(now.Add(plannedFastFor)) || !w.reset || w.every(now, false) !=
		autoFastEvery || w.every(now.Add(plannedFastFor), true) != autoEvery {
		t.Errorf("planned: until %v", w.fastUntil.Sub(now))
	}

	// Without the sim, once the fast looks ended, it looks seldom: each
	// look fetches the whole OFP.
	if got := w.every(now.Add(plannedFastFor), false); got != autoIdleEvery {
		t.Errorf("idle: every %v", got)
	}

	// The route sent, of the user set up, "" for none.
	if sent := s.seen.sentRoutes(s.appDir, s.log); len(sent) != 1 || sent[0] != (sentRoute{
		Departure: "EDDK", Destination: "EDLN", Opened: now.Unix(), User: "",
	}) {
		t.Errorf("sent %+v", sent)
	}

	if cfg.Imported() != nil {
		t.Error("imported at first")
	}

	s.autoDone(testSimBriefPlan(),
		saved{name: "SimBrief.flightplan", notes: " Notes."}, false)

	if got := cfg.Imported(); got == nil || *got != (route.Imported{
		ID: s.since.UnixMilli() + 1, Text: autoText + "Saved SimBrief's plan EDDK-EDLN as " +
			"SimBrief.flightplan in SkyDemon's Routes folder: open it in SkyDemon. Notes.",
	}) {
		t.Errorf("imported %+v", got)
	}
}

// As MSFS loads a flight, the aircraft in the air but not placed yet, a
// new plan waits until it is, told once, not as one in flight; placed on
// the ground, standing, it is imported within 30 s, SimBrief not asked
// again for it. In flight, it waits for the end of the flight, told once
// however long, and is imported within 30 s of the aircraft stopping.
// The looks meanwhile, of the same plan, log nothing. A plan that waits
// for the end of the flight is a notice, once, which the plan imported
// replaces; one that waits until the aircraft is placed isn't.
func TestSimBriefWatchRetriesWaiting(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		fake := &fakeSimBrief{plan: planMade("1", time.Now().Add(-time.Hour))}
		env := testWatchSim(t, fake, fake.plan, func(sim *fakeSim) { sim.loading() })

		synctest.Wait()
		fake.set(planMade("2", time.Now()), nil)
		after(autoEvery)
		after(3 * autoEvery)

		logged := env.out.String()
		if env.imports() != 0 || strings.Contains(logged, "end of the flight") ||
			strings.Count(logged, "plan 2 EDDK-EDLN waits until the aircraft is placed\n") != 1 ||
			hubOf(env.s).waiting() {
			t.Fatalf("loading: %d\n%s", env.imports(), logged)
		}

		n := fake.count()

		env.sim.set(true, true, 0)
		after(autoCheckEvery)

		if env.imports() != 1 || fake.count() != n {
			t.Fatalf("placed: %d, asked %d, not %d\n%s", env.imports(), fake.count(), n, env.out)
		}

		if n := takeNotice(env.s.notices); n == nil || n.Title != autoTitle {
			t.Errorf("placed: %+v", n)
		}

		after(autoCheckEvery)
		env.sim.set(true, false, 110)
		fake.set(planMade("3", time.Now()), nil)
		after(autoEvery)

		quiet := len(env.out.String())

		after(10 * autoEvery)

		if env.imports() != 1 || len(env.out.String()) != quiet || strings.Count(env.out.String(),
			"plan 3 EDDK-EDLN waits for the end of the flight\n") != 1 {
			t.Fatalf("flying: %d\n%s", env.imports(), env.out)
		}

		// Told no one but the log.
		if waits := slices.Clone(hubOf(env.s).held); len(waits) != 0 {
			t.Fatalf("flying: notices %+v", waits)
		}

		n = fake.count()

		env.sim.set(true, true, 0)
		after(autoCheckEvery)

		if env.imports() != 2 || fake.count() != n || !strings.Contains(env.out.String(),
			"imported plan 3 EDDK-EDLN by itself") {
			t.Errorf("landed: %d, asked %d, not %d\n%s", env.imports(), fake.count(), n,
				env.out)
		}

		if got := hubOf(env.s).held; len(got) != 1 || got[0].Title != autoTitle {
			t.Errorf("landed: notices %+v", got)
		}
	})
}

// testNotices is a hub for s, with MSFS not running.
func testNotices(s *Import) *noticeHub {
	return newNoticeHub(func() bool { return false }, s.log)
}

// noBox is the report of Check SimBrief now of a test whose texts all
// go in balloons: one in a box fails it.
func noBox(t *testing.T) func(string, bool) {
	t.Helper()

	return func(text string, isErr bool) { t.Errorf("in a box: %q, error %t", text, isErr) }
}

// boxes is a report of Check SimBrief now that keeps what goes in a box,
// with whether it is an error, see fmt.Sprint, and their chan.
func boxes() (func(string, bool), chan string) {
	c := make(chan string, 10)

	return func(text string, isErr bool) { c <- fmt.Sprint(text, isErr) }, c
}

// Check SimBrief now with Import new SimBrief plans off tells the import
// as Import latest SimBrief plan does: what doesn't fit a balloon whole,
// or warns that the plan may not be the one wanted, goes in a box, whole;
// the rest in a balloon of its own title.
func TestSimBriefCheckNowOffBoxed(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		name string
		// old: made 13 hours ago, else now; served: the route served, so
		// the text tells it is now the one the avionics get.
		old, served bool
		// want begins the text told, in a box, else in a balloon.
		want  string
		boxed bool
	}{
		{name: "too long", served: true, want: "Saved SimBrief's plan EDDK-EDLN, made just now", boxed: true},
		{name: "old", old: true, want: checkText + "it is more than 12 hours old.", boxed: true},
		{name: "short", want: "Saved SimBrief's plan EDDK-EDLN, made just now"},
	} {
		synctest.Test(t, func(t *testing.T) {
			fake := &fakeSimBrief{plan: planMade("1", time.Now().Add(-time.Hour))}
			env := testWatch(t, fake, fake.plan)

			synctest.Wait()
			env.w.SetOn(false)

			plan := planMade("9", time.Now())
			if tc.old {
				plan = planMade("8", time.Now().Add(-13*time.Hour))
			}

			if !tc.served {
				plan.Procedures = simbrief.Procedures{}
			}

			env.s.mu.Lock()
			env.s.served = tc.served
			env.s.mu.Unlock()

			fake.set(plan, nil)

			report, boxed := boxes()
			env.w.CheckNow(report)
			synctest.Wait()

			b := hubOf(env.s).next()
			if !tc.boxed {
				if b == nil || b.Title != CheckTitle || b.Warning || len(boxed) != 0 ||
					!strings.HasPrefix(b.Text, tc.want) {
					t.Errorf("%s: %+v, boxed %d", tc.name, b, len(boxed))
				}

				return
			}

			if b != nil || len(boxed) != 1 {
				t.Fatalf("%s: %+v, boxed %d", tc.name, b, len(boxed))
			}

			text := <-boxed
			if !strings.HasPrefix(text, tc.want) || !strings.HasSuffix(text, "false") ||
				strings.Contains(text, "…") || tc.served && len(text) <= balloon.MaxText {
				t.Errorf("%s: boxed %q", tc.name, text)
			}
		})
	}
}

// takeBalloon is the next balloon s holds for the tray, a reply first,
// failing without one.
func takeBalloon(t *testing.T, s *Import) balloon.Balloon {
	t.Helper()

	b := hubOf(s).next()
	if b == nil {
		t.Fatal("no balloon")
	}

	return *b
}

// Check SimBrief now looks at once, also while failing, and tells what
// it found in a balloon: no new plan, SimBrief not reached, a plan that
// waits for the flight; a plan imported the usual balloon tells. Off, it
// imports the latest plan, as Import latest SimBrief plan does, told as
// that tells it.
func TestSimBriefWatchCheckNow(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		fake := &fakeSimBrief{plan: planMade("1", time.Now().Add(-time.Hour))}
		env := testWatch(t, fake, fake.plan)

		synctest.Wait()
		env.w.CheckNow(noBox(t))
		synctest.Wait()

		if b := takeBalloon(t, env.s); fake.count() != 2 || b.Title != CheckTitle || b.Warning ||
			b.Text != "No new SimBrief plan: your latest, EDDK-EDLN, made 1 hour ago, was "+
				"looked at before." {
			t.Fatalf("no new plan: asked %d, %+v", fake.count(), b)
		}

		fake.set(nil, simbrief.ErrUnreachable)
		env.w.CheckNow(noBox(t))
		synctest.Wait()
		env.w.CheckNow(noBox(t))
		synctest.Wait()

		if b := takeBalloon(t, env.s); fake.count() != 4 || !b.Warning ||
			b.Text != unreachableText {
			t.Fatalf("failing: asked %d, %+v", fake.count(), b)
		}

		env.sim.set(true, false, 100)
		fake.set(planMade("2", time.Now()), nil)
		env.w.CheckNow(noBox(t))
		synctest.Wait()

		// The reply tells it, counted as told: no notice, nor one at the
		// looks after.
		if b := takeBalloon(t, env.s); b.Text != "SimBrief's new plan EDDK-EDLN waits for "+
			"the end of the flight, then it is imported." || hubOf(env.s).waiting() {
			t.Fatalf("in flight: %+v", b)
		}

		after(autoEvery)

		if hubOf(env.s).waiting() {
			t.Fatal("in flight: told again")
		}

		env.sim.set(true, true, 0)
		after(autoCheckEvery)

		if b := takeBalloon(t, env.s); env.imports() != 1 || b.Title != autoTitle {
			t.Fatalf("landed: %d, %+v", env.imports(), b)
		}

		// A plan Check SimBrief now imports is its reply, also while MSFS
		// runs, without a click to show the file.
		hubOf(env.s).running = func() bool { return true }

		fake.set(planMade("4", time.Now()), nil)
		env.w.CheckNow(noBox(t))
		synctest.Wait()

		if b := takeBalloon(t, env.s); env.imports() != 2 || b.Title != autoTitle ||
			b.Show != nil || hubOf(env.s).waiting() {
			t.Fatalf("checked: %d, %+v", env.imports(), b)
		}

		hubOf(env.s).running = func() bool { return false }

		// Off, too long for a balloon, in a box, whole.
		env.w.SetOn(false)
		fake.set(planMade("3", time.Now()), nil)

		report, boxed := boxes()
		env.w.CheckNow(report)
		synctest.Wait()

		if b := hubOf(env.s).next(); b != nil || len(boxed) != 1 {
			t.Fatalf("off: %+v, boxed %d", b, len(boxed))
		}

		if text := <-boxed; !strings.HasPrefix(text,
			"Saved SimBrief's plan EDDK-EDLN, made just now, as ") ||
			!strings.HasSuffix(text, "It is now the route the avionics and the EFB app get.false") {
			t.Errorf("off: %q", text)
		}

		err := os.Remove(filepath.Join(env.s.appDir, UserFile))
		if err != nil {
			t.Fatal(err)
		}

		env.w.SetOn(true)
		synctest.Wait()
		env.w.CheckNow(noBox(t))
		synctest.Wait()

		if b := takeBalloon(t, env.s); b.Title != CheckTitle || !b.Warning ||
			b.Text != userErrText(ErrNoUserFile) {
			t.Errorf("no user: %+v", b)
		}
	})
}

// The watch doesn't import the plan SimBrief.flightplan holds again, once
// the pilot changed the file, also where the plan seen last was lost: the
// pilot's file is kept, the plan then seen, which only the log says.
func TestSimBriefWatchKeepsEdited(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		plan := planMade("2", time.Now().Add(-time.Hour))
		fake := &fakeSimBrief{plan: plan}

		var path string

		edited := []byte("<DivelementsFlightPlanner />")
		env := testWatchAfter(t, fake, nil, func(s *Import, routes string) {
			_, isErr := s.save(t.Context(), routes, plan)
			if isErr {
				t.Fatal("not saved")
			}

			path = filepath.Join(routes, simbrief.FileName)
			before := plan.Generated.Add(-time.Minute)

			err := os.WriteFile(path, edited, 0o600)
			if err == nil {
				err = os.Chtimes(path, before, before)
			}

			if err != nil {
				t.Fatal(err)
			}
		})

		synctest.Wait()

		b, err := os.ReadFile(path)
		if seen, _ := env.s.lastSeen(); err != nil || !bytes.Equal(b, edited) ||
			env.imports() != 0 || seen.ID != "2" ||
			strings.Contains(env.out.String(), "not saved again") {
			t.Errorf("%q, %v, seen %+v\n%s", b, err, seen, env.out)
		}

		after(autoEvery)

		if n := takeNotice(env.s.notices); n != nil || strings.Count(env.out.String(),
			"simbrief: SimBrief.flightplan keeps the changes to plan 2 EDDK-EDLN\n") != 1 {
			t.Errorf("told %+v\n%s", n, env.out)
		}
	})
}

// Once the pilot changed SimBrief.flightplan the watch imported, a look
// logs, once for the plan while the app runs, that the file keeps the
// changes, telling no one: SimBrief isn't asked more often for it. Check
// SimBrief now says so, each time. A new plan replaces the file.
func TestSimBriefWatchTellsKept(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		fake := &fakeSimBrief{plan: planMade("1", time.Now().Add(-time.Hour))}
		env := testWatch(t, fake, nil)
		path := filepath.Join(env.routes, simbrief.FileName)

		synctest.Wait()

		if n := takeNotice(env.s.notices); env.imports() != 1 || n == nil ||
			n.Title != autoTitle {
			t.Fatalf("imported %d, %+v\n%s", env.imports(), n, env.out)
		}

		edit := func() {
			err := os.WriteFile(path, []byte("<DivelementsFlightPlanner />"), 0o600)
			if err != nil {
				t.Fatal(err)
			}
		}

		edit()
		after(autoEvery)
		after(autoEvery)

		logged := "simbrief: SimBrief.flightplan keeps the changes to plan 1 EDDK-EDLN\n"
		if hubOf(env.s).waiting() || fake.count() != 3 ||
			strings.Count(env.out.String(), logged) != 1 {
			t.Fatalf("edited: asked %d\n%s", fake.count(), env.out)
		}

		// Logged, a look reads neither the record nor the file again.
		var looked atomic.Int32

		routes := env.s.routes
		env.s.routes = func() (string, error) {
			looked.Add(1)

			return routes()
		}

		after(autoEvery)
		after(autoEvery)

		if looked.Load() != 0 || fake.count() != 5 ||
			strings.Count(env.out.String(), logged) != 1 {
			t.Fatalf("logged: read %d times, asked %d\n%s", looked.Load(), fake.count(), env.out)
		}

		want := "SimBrief.flightplan keeps your changes: SimBrief's plan EDDK-EDLN is " +
			"imported again only when you generate a new one in SimBrief."

		for range 2 {
			env.w.CheckNow(noBox(t))
			synctest.Wait()

			if b := takeBalloon(t, env.s); b.Title != CheckTitle || b.Text != want ||
				b.Warning || hubOf(env.s).waiting() {
				t.Fatalf("checked: %+v", b)
			}
		}

		// Each Check says it, the log still once.
		if strings.Count(env.out.String(), logged) != 1 {
			t.Errorf("checked: logged again\n%s", env.out)
		}

		fake.set(planMade("2", time.Now()), nil)
		after(autoEvery)

		if n := takeNotice(env.s.notices); env.imports() != 2 || n == nil || n.Title != autoTitle {
			t.Errorf("new plan: imported %d, %+v", env.imports(), n)
		}
	})
}

// The pilot's changes are told only of a plan made within 12 hours, or
// planned ahead, see plannedAhead: one edited long before isn't, nor one
// without a time; and only to Check SimBrief now, never in a notice.
func TestTellKeptRecentOnly(t *testing.T) {
	t.Parallel()

	s, routes, _ := testImport(t, testSimBriefName, nil)
	s.notices = testNotices(s)

	u, err := simbrief.ParseUser(testSimBriefName)
	if err == nil {
		err = os.MkdirAll(routes, 0o700)
	}

	if err != nil {
		t.Fatal(err)
	}

	for _, tc := range []struct {
		made, off time.Time
		told      bool
	}{
		{time.Now().Add(-13 * time.Hour), time.Time{}, false},
		{time.Now().Add(-time.Hour), time.Time{}, true},
		// Planned ahead, as the watch imports it.
		{time.Now().Add(-13*time.Hour - time.Minute), time.Now().Add(time.Hour), true},
	} {
		plan := planMade(tc.made.Format(time.TimeOnly), tc.made)
		plan.Departure = tc.off

		_, isErr := s.save(t.Context(), routes, plan)
		if isErr {
			t.Fatal("not saved")
		}

		err := os.WriteFile(filepath.Join(routes, simbrief.FileName),
			[]byte("<DivelementsFlightPlanner />"), 0o600)
		if err != nil {
			t.Fatal(err)
		}

		if text := s.tellKept(t.Context(), plan, u); text != "" ||
			takeNotice(s.notices) != nil {
			t.Errorf("made %v, by itself: %q", tc.made, text)
		}

		if text := s.tellKept(asking(t.Context()), plan, u); (text != "") != tc.told ||
			takeNotice(s.notices) != nil {
			t.Errorf("made %v, checked: %q", tc.made, text)
		}
	}

	// One SimBrief doesn't say when it made: not imported by itself, nor
	// told, as notNew has it.
	plan := planMade("0", time.Time{})

	if text := s.tellKept(asking(t.Context()), plan, u); text != "" ||
		takeNotice(s.notices) != nil {
		t.Errorf("no time: %q", text)
	}
}

// The plan seen last as an earlier version noted it, with whether the
// pilot was told that SimBrief.flightplan keeps the changes, which is no
// longer told by itself, is the same plan: "kept" is left out as read,
// and as noted anew.
func TestSeenPlanKeptOfBefore(t *testing.T) {
	t.Parallel()

	s, _, _ := testImport(t, testSimBriefName, nil)
	plan := planMade("5", time.Now().Add(-time.Hour))

	u, err := simbrief.ParseUser(testSimBriefName)
	if err != nil {
		t.Fatal(err)
	}

	path := filepath.Join(s.appDir, simbriefSeenFile)

	err = os.WriteFile(path, fmt.Appendf(nil, `{"id":"5","generated":%d,"user":%q,"kept":true}`,
		plan.Generated.Unix(), u.Key()), 0o600)
	if err != nil {
		t.Fatal(err)
	}

	if last := s.lastSeenOf(u); last != seenOf(plan, u) {
		t.Errorf("seen %+v", last)
	}

	s.noteSeen(plan, u)

	if b := testutil.ReadFile(t, s.appDir, simbriefSeenFile); strings.Contains(b, "kept") {
		t.Errorf("noted %s", b)
	}
}

// A new plan isn't imported while the record of the routes written can't
// be read, as it isn't known whether the pilot changed the file: that is
// warned of, the file kept, and the plan imported once it can be, the
// pilot's changes kept.
func TestSimBriefWatchRecordHeld(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		fake := &fakeSimBrief{plan: planMade("1", time.Now().Add(-time.Hour))}
		env := testWatch(t, fake, nil)

		synctest.Wait()
		takeNotice(env.s.notices)

		testutil.WriteFile(t, filepath.Join(env.routes, simbrief.FileName), "mine")

		letGo := testutil.Hold(t, RecordFile(env.s.appDir))

		after(time.Minute)
		fake.set(planMade("2", time.Now()), nil)
		// On Windows each read of it is tried again for about a second.
		after(autoEvery + 5*time.Second)

		n := takeNotice(env.s.notices)
		if env.imports() != 1 || n == nil || n.Title != failedTitle || !n.Warning ||
			!strings.HasPrefix(n.Text, keptFailedText+notSavedText+simbrief.ErrRecord.Error()) ||
			testutil.ReadFile(t, env.routes, simbrief.FileName) != "mine" {
			t.Fatalf("held: %+v\n%s", n, env.out)
		}

		letGo()
		after(5 * autoEvery)

		if env.imports() != 2 ||
			testutil.ReadFile(t, env.routes, simbrief.KeptName) != "mine" {
			t.Errorf("let go: %d\n%s", env.imports(), env.out)
		}
	})
}

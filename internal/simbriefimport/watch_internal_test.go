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

	w := NewWatch(s, sim.connected.Load, s.log)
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

// check is Check SimBrief now, and waits until the watch waits again.
func (env *watchTest) check() {
	env.w.CheckNow()
	synctest.Wait()
}

// takeReply takes the oldest reply s's hub holds, the tests' hub, nil
// for none.
func takeReply(s *Import) *balloon.Balloon {
	h := hubOf(s)

	h.mu.Lock()
	defer h.mu.Unlock()

	if len(h.replies) == 0 {
		return nil
	}

	b := h.replies[0]
	h.replies = h.replies[1:]

	return b
}

// imports is how often the log says Check SimBrief now imported a new
// plan.
func (env *watchTest) imports() int {
	return strings.Count(env.out.String(), "simbrief: imported new plan ")
}

// Check SimBrief now, without a plan seen before, imports the latest, as
// one made after the last: once, the EFB app and the tray told, without
// its age, for 30 minutes, the same plan not again; a newer one too.
// After a restart, a plan made while SkyDemonConnect wasn't running is
// imported at the first Check SimBrief now.
func TestSimBriefWatchImportsNew(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		fake := &fakeSimBrief{plan: planMade("1", time.Now().Add(-time.Hour))}
		env := testWatch(t, fake, nil)
		s := env.s

		env.check()

		files := testutil.Files(t, env.routes)
		if fake.count() != 1 || strings.Join(files, ",") != "SimBrief.flightplan" ||
			s.imported() == nil || s.imported().ID != s.since.UnixMilli()+1 ||
			!strings.Contains(env.out.String(), "simbrief: imported new plan 1 EDDK-EDLN "+
				"as SimBrief.flightplan\n") {
			t.Fatalf("first: asked %d, %v\n%s", fake.count(), files, env.out)
		}

		takeReply(s)
		env.check()

		if fake.count() != 2 || env.imports() != 1 {
			t.Errorf("the same: asked %d\n%s", fake.count(), env.out)
		}

		takeReply(s)
		fake.set(planMade("2", time.Now()), nil)
		env.check()

		got := s.imported()
		if want := (route.Imported{
			ID: s.since.UnixMilli() + 2,
			Text: autoText + "Saved SimBrief's plan EDDK-EDLN as SimBrief.flightplan " +
				"in SkyDemon's Routes folder: open it in SkyDemon." + testNoAircraftText,
		}); fake.count() != 3 || got == nil || *got != want || env.imports() != 2 ||
			!strings.Contains(env.out.String(), "simbrief: imported new plan 2 EDDK-EDLN "+
				"as SimBrief.flightplan\n") {
			t.Fatalf("new: asked %d, %+v\n%s", fake.count(), got, env.out)
		}

		if b := takeReply(s); b == nil || b.Title != autoTitle || b.Text !=
			"Saved SimBrief's new plan EDDK-EDLN as SimBrief.flightplan." || hubOf(s).waiting() {
			t.Errorf("reply %+v", b)
		}

		env.check()

		if b := takeReply(s); fake.count() != 4 || env.imports() != 2 || b == nil ||
			b.Title != CheckTitle {
			t.Errorf("again: asked %d, %+v\n%s", fake.count(), b, env.out)
		}

		// The EFB app is told for 30 minutes.
		after(autoShownFor + time.Second)

		if s.imported() != nil {
			t.Error("still told after 30 minutes")
		}

		// A restart, with a plan made while SkyDemonConnect wasn't
		// running.
		fake.set(planMade("3", time.Now()), nil)

		again, _, againOut := testImport(t, testSimBriefName, nil)
		again.appDir, again.routes, again.latest, again.since = s.appDir, s.routes, fake.latest, time.Now()
		w := runWatch(t, again, env.sim)

		synctest.Wait()
		w.CheckNow()
		synctest.Wait()

		if !strings.Contains(againOut.String(), "simbrief: imported new plan 3 EDDK-EDLN as") ||
			again.imported() == nil || again.imported().ID <= got.ID {
			t.Errorf("restarted: %+v\n%s", again.imported(), againOut)
		}
	})
}

// At the first Check SimBrief now, a route the pilot saved after SimBrief
// made the latest plan stays the newest: the plan isn't imported, but
// taken as seen.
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

		env.check()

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
			env.check()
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
		env.check()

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
		env.check()

		// The import's own file, written now, doesn't count; a plan made
		// an hour ahead is taken as made now, which is after it.
		fake.set(planMade("7", time.Now().Add(time.Hour)), nil)
		env.check()

		if env.imports() != 2 ||
			!strings.Contains(env.out.String(), "plan 7 EDDK-EDLN made 1h0m0s ahead of the "+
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
		env.check()

		if env.imports() != 2 || !strings.Contains(env.out.String(),
			"plan 8 EDDK-EDLN not imported: a route saved since is newer\n") {
			t.Errorf("saved over: %d\n%s", env.imports(), env.out)
		}

		// A route dated more than 5 minutes ahead of the PC's clock, e.g.
		// synced from a PC whose clock is ahead, doesn't count: else no
		// plan would be newer until then.
		saved("Ahead.flightplan", time.Now().Add(24*time.Hour))
		fake.set(planMade("9", time.Now()), nil)
		env.check()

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
		env.check()

		ahead := time.Now().Add(10 * time.Hour).UTC().Format("15:04Z")
		if env.imports() != 1 || !strings.Contains(env.out.String(), "simbrief: a new plan 2 "+
			"EDDK-EDLN, made 13 hours ago, its off-block time "+ahead+" still ahead: importing "+
			"it\n") {
			t.Fatalf("ahead: %d\n%s", env.imports(), env.out)
		}

		fake.set(planned("3", 12*time.Hour+50*time.Minute, -3*time.Hour), nil)
		env.check()

		if env.imports() != 1 || !strings.Contains(env.out.String(),
			"plan 3 EDDK-EDLN not imported: it is more than 12 hours old\n") {
			t.Fatalf("passed long ago: %d\n%s", env.imports(), env.out)
		}

		fake.set(planned("4", 12*time.Hour+40*time.Minute, -90*time.Minute), nil)
		env.check()

		if env.imports() != 2 || !strings.Contains(env.out.String(),
			"plan 4 EDDK-EDLN, made 12 hours ago, its off-block time ") ||
			!strings.Contains(env.out.String(), " passed 1 hour ago: importing it\n") {
			t.Fatalf("passed just now: %d\n%s", env.imports(), env.out)
		}
	})

	synctest.Test(t, func(t *testing.T) {
		fake := &fakeSimBrief{plan: planned("1", 37*time.Hour, time.Hour)}
		env := testWatch(t, fake, nil)

		env.check()

		if env.imports() != 0 || !strings.Contains(env.out.String(),
			"plan 1 EDDK-EDLN not imported: it is more than 12 hours old\n") {
			t.Errorf("made 37 hours ago: %d\n%s", env.imports(), env.out)
		}
	})
}

// In flight, or moving on the ground at 30 kt or more, e.g. landing, a
// new plan Check SimBrief now finds waits, unseen, logged once; one
// newer meanwhile takes its place, and only that one is imported once
// the aircraft is on the ground below 30 kt, e.g. taxiing in, within
// 30 s, SimBrief not asked again. A flight ended by leaving it, e.g. to
// the sim's menu or closing the sim, ends the wait too; a sim not
// running at all never holds an import up.
func TestSimBriefWatchWaitsForFlight(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		fake := &fakeSimBrief{plan: planMade("1", time.Now().Add(-time.Hour))}
		env := testWatchSim(t, fake, fake.plan, func(sim *fakeSim) { sim.set(true, false, 110) })

		// MSFS connected a while ago.
		after(flightSettle)
		fake.set(planMade("2", time.Now()), nil)
		env.check()
		env.check()
		fake.set(planMade("3", time.Now()), nil)
		env.check()

		// Rolling out after landing.
		env.sim.set(true, true, 60)
		after(autoCheckEvery)

		if env.imports() != 0 ||
			strings.Count(env.out.String(), "waits for the end of the flight") != 2 ||
			!strings.Contains(env.out.String(), "plan 3 EDDK-EDLN waits for the end of the "+
				"flight\n") {
			t.Fatalf("flying: %d\n%s", env.imports(), env.out)
		}

		// Taxiing in.
		n := fake.count()

		env.sim.set(true, true, 12)
		after(autoCheckEvery)

		if env.imports() != 1 || fake.count() != n || !strings.Contains(env.out.String(),
			"imported new plan 3 EDDK-EDLN as") || strings.Contains(env.out.String(),
			"imported new plan 2") {
			t.Fatalf("stopped: %d, asked %d\n%s", env.imports(), fake.count(), env.out)
		}

		// Another flight, left in the air.
		env.sim.set(true, false, 100)
		fake.set(planMade("4", time.Now()), nil)
		env.check()
		env.sim.set(false, false, 0)
		after(autoCheckEvery)

		// MSFS not running.
		env.sim.connected.Store(false)
		fake.set(planMade("5", time.Now()), nil)
		env.check()

		if env.imports() != 3 || !strings.Contains(env.out.String(),
			"imported new plan 4 EDDK-EDLN as") || !strings.Contains(env.out.String(),
			"imported new plan 5 EDDK-EDLN as") {
			t.Errorf("left, no sim: %d\n%s", env.imports(), env.out)
		}
	})
}

// Connected, but without a flight known yet, e.g. after a restart of
// SkyDemonConnect in flight, a new plan Check SimBrief now finds waits,
// as in flight, until the sim tells of the flight; one not known after 2
// minutes is none, e.g. in the sim's menu.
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
		env.check()

		if env.imports() != 0 || !strings.Contains(env.out.String(),
			"plan 2 EDDK-EDLN waits until the aircraft is placed\n") {
			t.Fatalf("connected: %d\n%s", env.imports(), env.out)
		}

		// In the air.
		env.sim.set(true, false, 120)
		after(autoCheckEvery)
		env.sim.set(true, true, 5)
		after(autoCheckEvery)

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
		env.check()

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

			env.check()

			older := strings.Contains(env.out.String(),
				"plan 1 EDDK-EDLN not imported: it isn't newer than the plan seen last\n")
			if env.imports() != want.imports || older != (want.imports == 0) {
				t.Errorf("%s: %d\n%s", want.user, env.imports(), env.out)
			}
		})
	}
}

// SkyDemonConnect started again, e.g. in flight: a new plan Check
// SimBrief now finds right after the start waits for the sim to connect,
// then for the flight, so that it isn't imported mid-air; without MSFS,
// it is imported 30 s after the start, without asking SimBrief again,
// which the reply says.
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

	synctest.Test(t, func(t *testing.T) {
		fake, sim, _, w, out := start(t)

		synctest.Wait()
		w.CheckNow()
		synctest.Wait()

		if fake.count() != 1 || strings.Contains(out.String(), "simbrief: imported new plan ") ||
			!strings.Contains(out.String(), "plan 1 EDDK-EDLN waits up to 30 seconds for MSFS "+
				"to connect\n") {
			t.Fatalf("at the start: asked %d\n%s", fake.count(), out)
		}

		after(10 * time.Second)
		sim.connected.Store(true)
		after(simConnectWait)

		if fake.count() != 1 || strings.Contains(out.String(), "simbrief: imported new plan ") ||
			strings.Count(out.String(), "waits until the aircraft is placed\n") != 1 {
			t.Errorf("connected: asked %d\n%s", fake.count(), out)
		}
	})

	synctest.Test(t, func(t *testing.T) {
		fake, _, s, w, out := start(t)

		synctest.Wait()
		w.CheckNow()
		synctest.Wait()

		if b := takeBalloon(t, s); b.Title != CheckTitle || b.Text != "SimBrief's new plan "+
			"EDDK-EDLN waits up to 30 seconds for MSFS to connect, then it is imported." {
			t.Fatalf("checked: %+v", b)
		}

		after(simConnectWait - time.Second)

		if fake.count() != 1 || strings.Contains(out.String(), "simbrief: imported new plan ") {
			t.Fatalf("without MSFS, before %v: asked %d\n%s", simConnectWait, fake.count(), out)
		}

		after(time.Second)

		if fake.count() != 1 || strings.Count(out.String(), "simbrief: imported new plan ") != 1 {
			t.Errorf("without MSFS: asked %d\n%s", fake.count(), out)
		}
	})
}

// A SimBrief account without a plan yet is no failure: its first plan is
// imported, also after the user changed.
func TestSimBriefWatchFirstPlan(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		fake := &fakeSimBrief{err: simbrief.ErrNoPlan}
		env := testWatch(t, fake, nil)

		env.check()

		if b := takeReply(env.s); env.imports() != 0 || b == nil || b.Warning ||
			strings.Contains(env.out.String(), "looking for") {
			t.Fatalf("no plan:\n%s", env.out)
		}

		fake.set(planMade("1", time.Now()), nil)
		env.check()

		if env.imports() != 1 {
			t.Fatalf("first: %d\n%s", env.imports(), env.out)
		}

		fake.set(nil, simbrief.ErrNoPlan)
		env.w.UserChanged()
		env.check()

		n := env.imports()

		after(time.Minute)
		fake.set(planMade("2", time.Now()), nil)
		env.check()

		if env.imports() != n+1 {
			t.Errorf("after a change: %d\n%s", env.imports(), env.out)
		}
	})
}

// The import's file that the pilot changed since, e.g. saved in
// SkyDemon, is the pilot's newest route: a plan made after it replaces
// it, as the import always writes the same file, but first keeps the
// pilot's as SimBrief (your changes).flightplan, an older copy replaced,
// which the reply and the log say. The copy keeps the time the pilot
// saved it, so that the plan's file is the newest route, and it isn't the
// pilot's route either: it holds up no plan made after.
func TestSimBriefWatchReplacesEdited(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		fake := &fakeSimBrief{plan: planMade("1", time.Now().Add(-time.Hour))}
		env := testWatch(t, fake, nil)

		env.check()
		takeReply(env.s)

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
		env.check()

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

		if n := takeReply(env.s); n == nil || n.Text != "Saved SimBrief's new plan "+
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
		env.check()

		if testutil.ReadFile(t, env.routes, simbrief.KeptName) != edited || env.imports() != 3 {
			t.Errorf("unchanged: %d\n%s", env.imports(), env.out)
		}

		edited, _ = edit("b")

		after(time.Minute)
		fake.set(planMade("4", time.Now()), nil)
		env.check()

		if testutil.ReadFile(t, env.routes, simbrief.KeptName) != edited || env.imports() != 4 {
			t.Errorf("changed again: %d\n%s", env.imports(), env.out)
		}
	})
}

// A copy of the pilot's changes that can't be written saves nothing: the
// plan isn't imported, which the reply warns of, and the pilot's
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

			env.check()
			takeReply(env.s)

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
			env.check()

			n := takeReply(env.s)
			if n == nil || n.Title != CheckTitle || !n.Warning ||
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

		env.check()
		takeReply(env.s)

		env.s.keepFile = func(string, string) (string, error) {
			return simbrief.KeptName, fmt.Errorf("%w: %w", simbrief.ErrNotRecorded, errTestOffline)
		}

		fake.set(planMade("2", time.Now()), nil)
		env.check()

		if n := takeReply(env.s); n == nil || n.Title != autoTitle ||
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
			env.check()

			want := ". Save a route in SkyDemon, or set the folder in Settings… in the tray " +
				"menu and restart SkyDemonConnect; then click Check SimBrief now again."
			if file {
				want = ": SkyDemon's Routes folder can't be read: see the log, then click Check " +
					"SimBrief now again."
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
// as seen: the next Check SimBrief now imports it. That the folder is
// missing is logged once for the plan, not at each look. An old plan is
// noted as seen without the folder all the same.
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

		env.check()

		if seen, _ := env.s.lastSeen(); seen.ID != "0" || env.imports() != 0 ||
			!strings.Contains(env.out.String(), "plan 1 EDDK-EDLN not imported, until Check "+
				"SimBrief now finds SkyDemon's Routes folder: ") {
			t.Fatalf("seen %+v\n%s", seen, env.out)
		}

		env.check()

		if n := strings.Count(env.out.String(), "finds SkyDemon's Routes folder"); n != 1 {
			t.Errorf("logged %d times\n%s", n, env.out)
		}

		fake.set(planMade("2", time.Now().Add(-13*time.Hour)), nil)
		env.check()

		if seen, _ := env.s.lastSeen(); seen.ID != "2" || !strings.Contains(env.out.String(),
			"plan 2 EDDK-EDLN not imported: it isn't newer than the plan seen last") {
			t.Fatalf("old plan: seen %+v\n%s", seen, env.out)
		}

		fake.set(planMade("1", time.Now()), nil)

		err := os.Rename(gone, env.routes)
		if err != nil {
			t.Fatal(err)
		}

		env.check()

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
// the write, is logged once and told in Check SimBrief now's reply, a
// warning; saved at last, at a later Check, it is imported.
func TestSimBriefWatchSaveFails(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		fake := &fakeSimBrief{plan: planMade("1", time.Now())}

		var blocked *atomic.Bool

		env := testWatchAfter(t, fake, planMade("0", time.Now().Add(-time.Hour)),
			func(s *Import, _ string) { blocked = blockSaves(s) })

		env.check()

		b := takeBalloon(t, env.s)
		if env.imports() != 0 || fake.count() != 1 || b.Title != CheckTitle || !b.Warning ||
			!strings.HasPrefix(b.Text, "Couldn't save the plan to SkyDemon's Routes folder: ") ||
			hubOf(env.s).waiting() {
			t.Fatalf("balloon %+v, asked %d\n%s", b, fake.count(), env.out)
		}

		// Nothing asks again by itself.
		after(time.Hour)

		if fake.count() != 1 {
			t.Errorf("asked %d, not 1", fake.count())
		}

		env.check()

		if fake.count() != 2 || hubOf(env.s).waiting() ||
			strings.Count(env.out.String(), ": importing it\n") != 1 ||
			strings.Count(env.out.String(), "until the next Check SimBrief now") != 1 {
			t.Errorf("asked %d, logged again\n%s", fake.count(), env.out)
		}

		blocked.Store(false)
		env.check()

		u, _, _ := User(env.s.appDir)
		if env.imports() != 1 || env.s.failing(seenOf(fake.plan, u)) {
			t.Errorf("imported %d\n%s", env.imports(), env.out)
		}
	})
}

// A new plan whose write Controlled folder access may have blocked is
// told with the hint alone, whole in the reply, not with the error,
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

		env.check()

		b := takeBalloon(t, env.s)
		if b.Title != CheckTitle || !b.Warning ||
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

		env.check()
		takeReply(env.s)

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

// A look under way as the user changes or is removed, whose plan then
// can't be saved, doesn't note the user before's plan as failing.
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
				env.w.CheckNow()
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
// being saved, leaves the plan failing, as the user's.
func TestSimBriefWatchSaveFailsUserUnreadable(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		hold := make(chan struct{})
		fake := &fakeSimBrief{plan: planMade("1", time.Now()), hold: hold}
		env := testWatchAfter(t, fake, planMade("0", time.Now().Add(-time.Hour)),
			func(s *Import, _ string) { blockSaves(s) })

		synctest.Wait()
		env.w.CheckNow()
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
		if b.Title != CheckTitle || !b.Warning || !env.s.failing(seenOf(fake.plan, u)) {
			t.Errorf("balloon %+v\n%s", b, env.out)
		}
	})
}

// Check SimBrief now tells a refusal or a plan it couldn't save by its
// reply alone, a warning: no notice comes with it, nor later.
func TestSimBriefWatchCheckNowTellsOnce(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		name string
		want string
		save bool
	}{
		{"refused", FetchFailedText(simbrief.ErrRefused), false},
		{"not saved", saveFailedText, true},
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

				env.check()

				if b := takeBalloon(t, env.s); !b.Warning || b.Title != CheckTitle ||
					!strings.HasPrefix(b.Text, tc.want) {
					t.Fatalf("reply %+v\n%s", b, env.out)
				}

				if hubOf(env.s).waiting() {
					t.Fatalf("told twice: %+v\n%s", hubOf(env.s).next(), env.out)
				}

				after(time.Hour)

				if hubOf(env.s).waiting() || fake.count() != 1 {
					t.Errorf("told again: %+v, asked %d\n%s", hubOf(env.s).next(), fake.count(),
						env.out)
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

		env.check()
		takeReply(env.s)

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

// A plan Check SimBrief now imports warns, as the tray's import does, of a
// departure far from the aircraft on the ground: in its balloon and the
// EFB app's card.
func TestSimBriefWatchWarnsAway(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		plan := planMade("1", time.Now())
		plan.Points[0].Lat += 0.25

		fake := &fakeSimBrief{plan: plan}
		env := testWatch(t, fake, planMade("0", time.Now().Add(-time.Hour)))

		env.check()

		b := takeBalloon(t, env.s)
		if env.imports() != 1 || !b.Warning || !strings.HasPrefix(b.Text, checkText) ||
			!strings.Contains(env.s.imported().Text, checkText) {
			t.Errorf("balloon %+v, imported %+v\n%s", b, env.s.imported(), env.out)
		}
	})
}

// A look SimBrief doesn't answer within importWait failed: it is logged,
// and the reply warns of it, as for an import asked for.
func TestSimBriefWatchTimesOut(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		fake := &fakeSimBrief{hold: make(chan struct{})}
		env := testWatch(t, fake, planMade("0", time.Now().Add(-time.Hour)))

		synctest.Wait()
		env.w.CheckNow()
		after(importWait)

		if b := takeBalloon(t, env.s); !b.Warning || b.Title != CheckTitle ||
			!strings.Contains(env.out.String(), "simbrief: looking for a new plan: couldn't "+
				"reach SimBrief: context deadline exceeded\n") {
			t.Errorf("reply %+v\nlog\n%s", b, env.out)
		}
	})
}

// An import of the tray's or the EFB app's ends a look of Check SimBrief
// now's running, which then fails nothing, waits for it, and imports the
// latest plan itself, telling what it saved; Check SimBrief now doesn't
// import that plan again. One at a time: Check SimBrief now asks nothing
// while one runs, and says so.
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

		after(time.Minute)
		env.check()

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
		env.check()

		if env.imports() != 0 || fake.count() != 3 {
			t.Errorf("after: %d, asked %d\n%s", env.imports(), fake.count(), env.out)
		}

		// The EFB app's alike.
		fake.set(planMade("3", time.Now()), nil)

		fake.mu.Lock()
		fake.hold = make(chan struct{})
		fake.mu.Unlock()

		env.check()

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

		env.check()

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
		after(autoCheckEvery)

		if fake.count() != n+1 {
			t.Errorf("during the tray's: asked %d, not %d", fake.count(), n+1)
		}

		// Check SimBrief now meanwhile says it is being imported.
		env.check()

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
		w := runWatch(t, s, sim)

		// On Windows, each write of the seen file that fails is tried
		// again for about a second first (see fileio's busy), which the
		// bubble's clock counts: each look waits that much longer.
		check := func() {
			w.CheckNow()
			after(5 * time.Second)
		}

		synctest.Wait()
		check()
		fake.set(planMade("2", time.Now()), nil)
		check()
		check()
		check()

		read := 0

		for line := range strings.Lines(out.String()) {
			if strings.Contains(line, simbriefSeenFile) &&
				!strings.Contains(line, "couldn't note") {
				read++
			}
		}

		if fake.count() != 4 || strings.Count(out.String(), "simbrief: imported new plan ") != 2 ||
			strings.Count(out.String(), "couldn't note the plan seen last") != 2 || read != 1 {
			t.Errorf("asked %d\n%s", fake.count(), out)
		}
	})
}

// The route server tells the watch that SimBrief's page opened, of which
// route, and answers the plan imported by itself.
func TestSimBriefWatchConfigured(t *testing.T) {
	t.Parallel()

	s, _, _ := testImport(t, "", func() (*simbrief.Plan, error) { return nil, errTestOffline })

	var cfg routeserver.Config

	now := time.Now()
	s.clock = func() time.Time { return now }
	w := NewWatch(s, func() bool { return true }, s.log)
	w.Configure(&cfg)

	cfg.SimBriefOpened("EDDK", "EDLN")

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

// Nothing asks SimBrief by itself, as SimBrief asks of apps: not as
// SkyDemonConnect starts, nor as MSFS connects, in a flight and after it,
// after Plan in SimBrief, or as the SimBrief user changes, for days. The
// tray's Import latest SimBrief plan and Check SimBrief now ask once each.
func TestSimBriefWatchAsksOnlyWhenAsked(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		fake := &fakeSimBrief{plan: planMade("1", time.Now().Add(-time.Hour))}
		env := testWatchSim(t, fake, nil, func(sim *fakeSim) {
			sim.connected.Store(false)
			sim.set(false, false, 0)
		})

		var cfg routeserver.Config

		env.w.Configure(&cfg)

		after(time.Hour)
		env.sim.connected.Store(true)
		after(time.Hour)
		env.sim.set(true, true, 0)
		after(time.Hour)
		env.sim.set(true, false, 110)
		after(2 * time.Hour)
		env.sim.set(true, true, 0)
		after(time.Hour)
		cfg.SimBriefOpened("EDDK", "EDLN")
		after(time.Hour)
		env.w.UserChanged()
		after(48 * time.Hour)

		if fake.count() != 0 {
			t.Fatalf("by itself: asked %d\n%s", fake.count(), env.out)
		}

		done := make(chan struct{})

		env.s.ForTray(func(string, bool) { close(done) }, func(string, func(bool, bool)) {
			t.Error("asked to replace")
		})
		<-done
		after(time.Hour)

		if fake.count() != 1 {
			t.Fatalf("imported: asked %d", fake.count())
		}

		env.check()
		after(time.Hour)

		if fake.count() != 2 {
			t.Errorf("checked: asked %d", fake.count())
		}
	})
}

// As MSFS loads a flight, the aircraft in the air but not placed yet, a
// new plan Check SimBrief now finds waits until it is, told once, not as
// one in flight; placed on the ground, standing, it is imported within 30
// s, SimBrief not asked again for it. In flight, it waits for the end of
// the flight, told once however long, and is imported within 30 s of the
// aircraft stopping. Check SimBrief now meanwhile, of the same plan, logs
// nothing. A plan that waits for the end of the flight is a notice, once,
// which the plan imported replaces; one that waits until the aircraft is
// placed isn't.
func TestSimBriefWatchRetriesWaiting(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		fake := &fakeSimBrief{plan: planMade("1", time.Now().Add(-time.Hour))}
		env := testWatchSim(t, fake, fake.plan, func(sim *fakeSim) { sim.loading() })

		synctest.Wait()
		fake.set(planMade("2", time.Now()), nil)
		env.check()
		after(3 * time.Minute)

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
		env.check()

		quiet := len(env.out.String())

		env.check()
		after(10 * time.Minute)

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
			"imported new plan 3 EDDK-EDLN as") {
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

// Check SimBrief now looks at once, also after one that failed, and
// tells what it found in a balloon: no new plan, SimBrief not reached, a
// plan that waits for the flight; a plan imported the usual balloon
// tells; no SimBrief user, that.
func TestSimBriefWatchCheckNow(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		fake := &fakeSimBrief{plan: planMade("1", time.Now().Add(-time.Hour))}
		env := testWatch(t, fake, fake.plan)

		// The plan seen last, noted without its user, is noted anew.
		env.check()
		takeReply(env.s)
		env.check()

		if b := takeBalloon(t, env.s); fake.count() != 2 || b.Title != CheckTitle || b.Warning ||
			b.Text != "No new SimBrief plan: your latest, EDDK-EDLN, made 1 hour ago, was "+
				"looked at before." {
			t.Fatalf("no new plan: asked %d, %+v", fake.count(), b)
		}

		fake.set(nil, simbrief.ErrUnreachable)
		env.check()
		env.check()

		if b := takeBalloon(t, env.s); fake.count() != 4 || !b.Warning ||
			b.Text != unreachableText {
			t.Fatalf("failing: asked %d, %+v", fake.count(), b)
		}

		env.sim.set(true, false, 100)
		fake.set(planMade("2", time.Now()), nil)
		env.check()

		// The reply tells it, each time: no notice.
		waits := "SimBrief's new plan EDDK-EDLN waits for the end of the flight, then it is " +
			"imported."
		for range 2 {
			if b := takeBalloon(t, env.s); b.Text != waits || hubOf(env.s).waiting() {
				t.Fatalf("in flight: %+v", b)
			}

			env.check()
		}

		takeReply(env.s)

		env.sim.set(true, true, 0)
		after(autoCheckEvery)

		if b := takeBalloon(t, env.s); env.imports() != 1 || b.Title != autoTitle {
			t.Fatalf("landed: %d, %+v", env.imports(), b)
		}

		// A plan Check SimBrief now imports is its reply, also while MSFS
		// runs, without a click to show the file.
		hubOf(env.s).running = func() bool { return true }

		fake.set(planMade("4", time.Now()), nil)
		env.check()

		if b := takeBalloon(t, env.s); env.imports() != 2 || b.Title != autoTitle ||
			b.Show != nil || hubOf(env.s).waiting() {
			t.Fatalf("checked: %d, %+v", env.imports(), b)
		}

		hubOf(env.s).running = func() bool { return false }

		err := os.Remove(filepath.Join(env.s.appDir, UserFile))
		if err != nil {
			t.Fatal(err)
		}

		env.check()

		if b := takeBalloon(t, env.s); b.Title != CheckTitle || !b.Warning ||
			b.Text != userErrText(ErrNoUserFile) {
			t.Errorf("no user: %+v", b)
		}
	})
}

// Check SimBrief now doesn't import the plan SimBrief.flightplan holds
// again, once the pilot changed the file, also where the plan seen last
// was lost: the pilot's file is kept, the plan then seen, which the log
// says once.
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

		env.check()

		b, err := os.ReadFile(path)
		if seen, _ := env.s.lastSeen(); err != nil || !bytes.Equal(b, edited) ||
			env.imports() != 0 || seen.ID != "2" ||
			strings.Contains(env.out.String(), "not saved again") {
			t.Errorf("%q, %v, seen %+v\n%s", b, err, seen, env.out)
		}

		env.check()

		if n := takeNotice(env.s.notices); n != nil || strings.Count(env.out.String(),
			"simbrief: SimBrief.flightplan keeps the changes to plan 2 EDDK-EDLN\n") != 1 {
			t.Errorf("told %+v\n%s", n, env.out)
		}
	})
}

// Once the pilot changed SimBrief.flightplan Check SimBrief now
// imported, Check SimBrief now says so, each time, the log once for the
// plan while the app runs. A new plan replaces the file.
func TestSimBriefWatchTellsKept(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		fake := &fakeSimBrief{plan: planMade("1", time.Now().Add(-time.Hour))}
		env := testWatch(t, fake, nil)
		path := filepath.Join(env.routes, simbrief.FileName)

		env.check()

		if b := takeReply(env.s); env.imports() != 1 || b == nil || b.Title != autoTitle {
			t.Fatalf("imported %d, %+v\n%s", env.imports(), b, env.out)
		}

		err := os.WriteFile(path, []byte("<DivelementsFlightPlanner />"), 0o600)
		if err != nil {
			t.Fatal(err)
		}

		logged := "simbrief: SimBrief.flightplan keeps the changes to plan 1 EDDK-EDLN\n"
		want := "SimBrief.flightplan keeps your changes: SimBrief's plan EDDK-EDLN isn't " +
			"imported again. A new one you generate there comes in with Check SimBrief now or " +
			"Import latest SimBrief plan."

		for range 2 {
			env.check()

			if b := takeBalloon(t, env.s); b.Title != CheckTitle || b.Text != want ||
				b.Warning || hubOf(env.s).waiting() {
				t.Fatalf("checked: %+v", b)
			}
		}

		if fake.count() != 3 || strings.Count(env.out.String(), logged) != 1 {
			t.Errorf("checked: asked %d\n%s", fake.count(), env.out)
		}

		fake.set(planMade("2", time.Now()), nil)
		env.check()

		if b := takeReply(env.s); env.imports() != 2 || b == nil || b.Title != autoTitle {
			t.Errorf("new plan: imported %d, %+v", env.imports(), b)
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
// be read, as it isn't known whether the pilot changed the file: the
// reply warns of it, the file kept, and the plan imported once it can
// be, the pilot's changes kept.
func TestSimBriefWatchRecordHeld(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		fake := &fakeSimBrief{plan: planMade("1", time.Now().Add(-time.Hour))}
		env := testWatch(t, fake, nil)

		env.check()
		takeReply(env.s)

		testutil.WriteFile(t, filepath.Join(env.routes, simbrief.FileName), "mine")

		letGo := testutil.Hold(t, RecordFile(env.s.appDir))

		after(time.Minute)
		fake.set(planMade("2", time.Now()), nil)
		env.w.CheckNow()
		// On Windows each read of it is tried again for about a second.
		after(5 * time.Second)

		n := takeReply(env.s)
		if env.imports() != 1 || n == nil || n.Title != CheckTitle || !n.Warning ||
			!strings.HasPrefix(n.Text, keptFailedText+notSavedText+simbrief.ErrRecord.Error()) ||
			testutil.ReadFile(t, env.routes, simbrief.FileName) != "mine" {
			t.Fatalf("held: %+v\n%s", n, env.out)
		}

		letGo()
		env.w.CheckNow()
		after(5 * time.Second)

		if env.imports() != 2 ||
			testutil.ReadFile(t, env.routes, simbrief.KeptName) != "mine" {
			t.Errorf("let go: %d\n%s", env.imports(), env.out)
		}
	})
}

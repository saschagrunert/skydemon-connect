package simbriefimport

import (
	"context"
	"errors"
	"fmt"
	"io/fs"
	"log"
	"os"
	"path/filepath"
	"runtime"
	"strconv"
	"strings"
	"sync/atomic"
	"testing"
	"testing/synctest"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/balloon"
	"github.com/saschagrunert/skydemon-connect/internal/flightplan"
	"github.com/saschagrunert/skydemon-connect/internal/position"
	"github.com/saschagrunert/skydemon-connect/internal/simbrief"
	"github.com/saschagrunert/skydemon-connect/internal/testutil"
	"github.com/saschagrunert/skydemon-connect/internal/userfolders"
)

// autoSim is an app that looks for new plans, whose sim, SimBrief and
// pilot the test plays, on the time of a synctest bubble.
type autoSim struct {
	*Import

	t      *testing.T
	routes string
	out    *testutil.Buffer
	watch  watch
	// msfs and flying are what the sim does, knots how fast it rolls, and
	// north how many degrees north of EDDK it is.
	msfs, flying bool
	knots, north float64
	// plan and err are SimBrief's answer, asked when it was asked.
	plan  *simbrief.Plan
	err   error
	asked []time.Time
	// told are the texts told, by their titles, over the last one's.
	told []string
	over func() bool
}

// newAutoSim is an autoSim in the synctest bubble of t, new plans on.
func newAutoSim(t *testing.T) *autoSim {
	t.Helper()

	a := &autoSim{t: t, err: simbrief.ErrNoPlan}
	a.Import, a.routes, a.out = testImport(t, testSimBriefName, nil)
	a.wire()

	err := os.MkdirAll(a.routes, 0o700)
	if err != nil {
		t.Fatal(err)
	}

	return a
}

// wire has a's Import use the sim, SimBrief and the pilot of a.
func (a *autoSim) wire() {
	a.Import.msfs = func() bool { return a.msfs }
	a.flight = func() (position.Flight, bool) {
		return position.Flight{Sample: position.Sample{
			Lat: 50.865917 + a.north, Lon: 7.142744, OnGround: !a.flying, GSKnots: a.knots,
		}}, a.msfs
	}
	a.latest = func(context.Context, simbrief.User) (*simbrief.Plan, error) {
		a.asked = append(a.asked, time.Now())

		return a.plan, a.err
	}
	a.tell = func(b *balloon.Balloon, over func() bool) {
		a.told, a.over = append(a.told, b.Title+": "+b.Text), over
	}
	a.SetAuto(true)
}

// restart is a's app started again.
func (a *autoSim) restart() {
	dir, routes, auto := a.appDir, a.Import.routes, a.auto.Load()
	a.Close()

	imp, _, out := testImport(a.t, "", nil)
	a.Import, a.out, a.watch = imp, out, watch{}
	a.appDir, a.Import.routes = dir, routes
	a.wire()
	a.SetAuto(auto)
}

// run ticks as Run does for d, and returns how often SimBrief was asked.
func (a *autoSim) run(d time.Duration) int {
	before := len(a.asked)

	for range d / tickEvery {
		time.Sleep(tickEvery)
		a.tick(a.t.Context(), &a.watch)
	}

	return len(a.asked) - before
}

// makes has SimBrief make plan id now, from departure to destination.
func (a *autoSim) makes(id, departure, destination string) {
	a.plan, a.err = planMade(id, time.Now()), nil
	a.plan.Origin, a.plan.Destination = departure, destination
}

// saves has the pilot save the file name in SkyDemon now.
func (a *autoSim) saves(name string) {
	a.t.Helper()

	path := filepath.Join(a.routes, name)
	testutil.WriteFile(a.t, path, "<DivelementsFlightPlanner />")

	err := os.Chtimes(path, time.Now(), time.Now())
	if err != nil {
		a.t.Fatal(err)
	}
}

// saved is SimBrief.flightplan, "" for none.
func (a *autoSim) saved() string {
	b, err := os.ReadFile(filepath.Join(a.routes, simbrief.FileName))
	if err != nil {
		return ""
	}

	return string(b)
}

// blocked has a folder in place of SimBrief.flightplan, which no file
// replaces, until the func it returns is called.
func (a *autoSim) blocked() func() {
	a.t.Helper()

	path := filepath.Join(a.routes, simbrief.FileName)

	err := os.RemoveAll(path)
	if err == nil {
		err = os.MkdirAll(filepath.Join(path, "folder"), 0o700)
	}

	if err != nil {
		a.t.Fatal(err)
	}

	return func() { _ = os.RemoveAll(path) }
}

// failedLooks is how often the log says that a look failed.
func (a *autoSim) failedLooks() int {
	return strings.Count(a.out.String(), "looking for a new plan: ")
}

// Over a day, SimBrief is asked half a minute after the start, every 5
// minutes without MSFS, and every minute with it but in flight; less often
// after each failure, but not for those before a night or a restart, once
// an hour after a refusal, and not before it asks for; never twice within
// a minute, whatever the settings, MSFS, or restarts do, and once, not for
// each look missed, as the PC wakes up; and as often after the clock was
// set back.
func TestAutoPace(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		a := newAutoSim(t)
		offline := errors.Join(simbrief.ErrUnreachable, errTestOffline)
		limited := &simbrief.HoldError{Err: simbrief.ErrRefused, For: simbrief.RefusedFor}
		each := func(every, d time.Duration, do func(n int)) {
			for n := range int(d / every) {
				do(n)
				a.run(every)
			}
		}

		// Looks aren't at whole seconds, which are noted.
		time.Sleep(700 * time.Millisecond)

		for _, tc := range []struct {
			name string
			do   func()
			d    time.Duration
			want int
		}{
			{"just started", func() {}, 20 * time.Second, 0},
			{"started", func() {}, 20 * time.Second, 1},
			{"without MSFS", func() {}, time.Hour, 12},
			{"MSFS's menu", func() { a.msfs, a.flying = true, false }, 30 * time.Minute, 30},
			{"taxiing", func() { a.knots = 29 }, 10 * time.Minute, 10},
			{"taking off", func() { a.knots = 60 }, time.Minute, 0},
			{"in flight", func() { a.flying, a.knots = true, 100 }, 2 * time.Hour, 0},
			{"landed", func() { a.flying, a.knots = false, 10 }, 40 * time.Second, 1},
			{"parked", func() { a.knots = 0 }, 20 * time.Minute, 20},
			{"offline", func() { a.err = offline }, 4 * time.Hour, 9},
			{"MSFS closed, still offline", func() { a.msfs = false }, 2 * time.Hour, 2},
			{"asleep, still offline", func() {
				time.Sleep(8 * time.Hour)

				a.msfs = true
			}, 10 * time.Minute, 4},
			{"started again, still offline", func() { a.restart() }, 10 * time.Minute, 4},
			{"online again", func() { a.err, a.msfs = simbrief.ErrNoPlan, false }, 2 * time.Hour, 23},
			{"refused", func() { a.err = limited }, 5 * time.Hour, 5},
			{"asked to wait", func() {
				a.err = &simbrief.HoldError{Err: errTestOffline, For: 3 * time.Hour}
			}, time.Hour, 1},
			{"waiting, started again", func() { a.restart() }, 110 * time.Minute, 0},
			{"waited", func() { a.err, a.msfs = simbrief.ErrNoPlan, true }, 20 * time.Minute, 10},
			{"asleep", func() { time.Sleep(8 * time.Hour) }, 30 * time.Second, 1},
			{"off", func() { a.SetAuto(false) }, time.Hour, 0},
			{"on", func() { a.SetAuto(true) }, 10 * time.Second, 1},
			{"switched off and on", func() {
				each(10*time.Second, 10*time.Minute, func(n int) { a.SetAuto(n%2 == 1) })
			}, 0, 10},
			{"MSFS comes and goes", func() {
				each(40*time.Second, 10*time.Minute, func(n int) { a.msfs = n%2 == 0 })
			}, 0, 7},
			{"started again and again", func() {
				each(40*time.Second, 10*time.Minute, func(int) { a.restart() })
			}, 0, 7},
			{"started with the clock set back", func() {
				time.Sleep(time.Minute)
				a.restart()

				a.clock = func() time.Time { return time.Now().Add(-24 * time.Hour) }
			}, 10 * time.Minute, 10},
		} {
			before := len(a.asked)

			tc.do()
			a.run(tc.d)

			if got := len(a.asked) - before; got != tc.want {
				t.Errorf("%s: asked %d times, want %d", tc.name, got, tc.want)
			}
		}

		for i, at := range a.asked[1:] {
			if gap := at.Sub(a.asked[i]); gap < time.Minute {
				t.Errorf("asked twice within %s at %s", gap, at)
			}
		}
	})
}

// What the log says of a new plan left out.
const (
	oldPlan   = "not imported: it is more than 12 hours old"
	ownPlan   = "not imported: " + ownWhy
	olderPlan = "not imported: a route was saved in SkyDemon since"
)

// A new plan is imported within a minute, told once, and not again after a
// restart: but one too old, unless planned ahead, one made from the
// pilot's own route, or one older than the route the pilot saved last,
// which is seen then, also if what kept it is gone later.
func TestAutoImports(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		name string
		do   func(a *autoSim)
		// left is why the plan is left out, "" for imported.
		left string
	}{
		{"new", func(a *autoSim) { a.makes("1", "EDDK", "EDLN") }, ""},
		{"12 hours old", func(a *autoSim) {
			a.makes("1", "EDDK", "EDLN")
			time.Sleep(12*time.Hour - time.Minute)
		}, ""},
		{"13 hours old", func(a *autoSim) {
			a.makes("1", "EDDK", "EDLN")
			time.Sleep(13 * time.Hour)
		}, oldPlan},
		{"planned the evening before", func(a *autoSim) {
			a.makes("1", "EDDK", "EDLN")
			a.plan.Departure = time.Now().Add(14 * time.Hour)
			time.Sleep(13 * time.Hour)
		}, ""},
		{"after a route saved", func(a *autoSim) {
			a.saves("Mine.flightplan")
			time.Sleep(time.Second)
			a.makes("1", "EDDK", "EDLN")
		}, ""},
		{"before a route saved", func(a *autoSim) {
			a.makes("1", "EDDK", "EDLN")
			time.Sleep(time.Second)
			a.saves("Mine.flightplan")
		}, olderPlan},
		{"from the own route", func(a *autoSim) {
			a.NoteSent("EDDK", "EDLN")
			time.Sleep(11 * time.Hour)
			a.makes("1", "EDDK", "EDLN")
		}, ownPlan},
		{"from one of the own routes, over a restart", func(a *autoSim) {
			a.NoteSent("EDLN", "EDDK")
			a.NoteSent("EDDK", "EDLN")
			a.restart()
			a.makes("1", "EDLN", "EDDK")
		}, ownPlan},
		{"from an own route from a farm strip", func(a *autoSim) {
			a.NoteSent("", "EDLN")
			a.makes("1", "EDDK", "EDLN")
		}, ownPlan},
		{"after an own route between farm strips", func(a *autoSim) {
			a.NoteSent("", "")
			a.makes("1", "EDDK", "EDLN")
		}, ""},
		{"of the own route long after", func(a *autoSim) {
			a.NoteSent("EDDK", "EDLN")
			time.Sleep(13 * time.Hour)
			a.makes("1", "EDDK", "EDLN")
		}, ""},
		{"of the own route before", func(a *autoSim) {
			a.makes("1", "EDDK", "EDLN")
			time.Sleep(time.Hour)
			a.NoteSent("EDDK", "EDLN")
		}, ""},
		{"of the own route to elsewhere", func(a *autoSim) {
			a.NoteSent("EDDK", "EDLN")
			a.makes("1", "EDDK", "EDDL")
		}, ""},
		{"of the own route's way back", func(a *autoSim) {
			a.NoteSent("EDDK", "EDLN")
			a.makes("1", "EDLN", "EDDK")
		}, ""},
	} {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()

			synctest.Test(t, func(t *testing.T) {
				a := newAutoSim(t)
				tc.do(a)

				if a.run(5*time.Minute) == 0 || (a.saved() == "") != (tc.left != "") ||
					!strings.Contains(a.out.String(), tc.left) {
					t.Errorf("saved %q\n%s", a.saved(), a.out)
				}

				told := []string(nil)

				switch tc.left {
				case "":
					told = []string{newTitle + ": Your new SimBrief plan " + a.plan.Name() +
						" is saved as SimBrief.flightplan: open it in SkyDemon."}
				case ownPlan:
					told = []string{ownTitle + ": SimBrief's plan " + a.plan.Name() + ", made " +
						"from your SkyDemon route, isn't imported: your route stays. Import " +
						"latest SimBrief plan brings it in."}
				}

				if strings.Join(a.told, "|") != strings.Join(told, "|") {
					t.Errorf("told %q, want %q", a.told, told)
				}

				err := os.RemoveAll(a.routes)
				if err == nil {
					err = os.MkdirAll(a.routes, 0o700)
				}

				if err != nil {
					t.Fatal(err)
				}

				a.restart()

				if a.run(10*time.Minute) == 0 || a.saved() != "" || len(a.told) != len(told) {
					t.Errorf("looked at again: %q, told %q", a.saved(), a.told)
				}
			})
		})
	}
}

// A plan an import of the pilot's brought is seen; a newer one replaces
// the pilot's changes to it, kept in a copy.
// Our own file, as written, is no route the pilot saved, the pilot's
// changes are one.
func TestAutoAfterImport(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		a := newAutoSim(t)
		a.SetAuto(false)
		a.makes("1", "EDDK", "EDLN")

		if text, isErr := a.now(t.Context()); isErr {
			t.Fatal(text)
		}

		a.SetAuto(true)

		if a.run(5*time.Minute) == 0 || len(a.told) != 0 {
			t.Errorf("imported by the pilot, told %q", a.told)
		}

		// Made before the file was written.
		a.makes("2", "EDDK", "EDLN")
		time.Sleep(time.Second)

		own := filepath.Join(a.routes, simbrief.FileName)

		err := os.Chtimes(own, time.Now(), time.Now())
		if err != nil {
			t.Fatal(err)
		}

		if a.run(5*time.Minute) == 0 || len(a.told) != 1 {
			t.Errorf("own file: told %q\n%s", a.told, a.out)
		}

		a.makes("3", "EDDK", "EDLN")
		time.Sleep(time.Second)
		a.saves(simbrief.FileName)

		if a.run(5*time.Minute) == 0 || len(a.told) != 1 ||
			!strings.Contains(a.out.String(), olderPlan) {
			t.Errorf("changed: told %q\n%s", a.told, a.out)
		}

		a.makes("4", "EDDK", "EDLN")

		if a.run(5*time.Minute) == 0 || len(a.told) != 2 || !strings.HasSuffix(a.told[1],
			" Your changed route is kept as SimBrief (your changes).flightplan.") ||
			testutil.ReadFile(t, a.routes, simbrief.KeptName) != "<DivelementsFlightPlanner />" {
			t.Errorf("kept: told %q\n%s", a.told, a.out)
		}

		if text, isErr := a.now(t.Context()); isErr || a.over() {
			t.Errorf("kept, imported again: %s, still told %v", text, !a.over())
		}
	})
}

// The pilot's import of a plan made from their own route takes that for
// the route from then on: that it is left out is no longer told, and a
// later one of it comes in, but none of another route sent.
func TestAutoOwnImported(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		a := newAutoSim(t)
		a.NoteSent("EDLN", "EDDK")
		a.NoteSent("EDDK", "EDLN")
		a.makes("1", "EDDK", "EDLN")

		if a.run(10*time.Minute) == 0 || a.saved() != "" || a.over() {
			t.Errorf("before: told %q", a.told)
		}

		if text, isErr := a.now(t.Context()); isErr || !a.over() {
			t.Fatalf("the pilot's: %s, still told %v", text, !a.over())
		}

		a.makes("2", "EDDK", "EDLN")
		a.run(10 * time.Minute)

		if len(a.told) != 2 || !strings.HasPrefix(a.told[1], newTitle) || a.over() {
			t.Errorf("a later one: told %q\n%s", a.told, a.out)
		}

		if text, isErr := a.now(t.Context()); isErr || !a.over() {
			t.Errorf("imported again: %s, still told %v", text, !a.over())
		}

		a.makes("3", "EDLN", "EDDK")
		a.run(10 * time.Minute)

		if len(a.told) != 3 || !strings.HasPrefix(a.told[2], ownTitle) {
			t.Errorf("another route's: told %q\n%s", a.told, a.out)
		}
	})
}

// A plan waits for the end of the flight, for the aircraft to be where it
// starts, or in no flight, and for the import to be turned on.
func TestAutoWaits(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		a := newAutoSim(t)
		a.msfs = true
		a.makes("1", "EDDK", "EDLN")

		latest := a.latest

		// As SimBrief answers.
		for name, does := range map[string]func(){
			"taking off":   func() { a.flying = true },
			"switched off": func() { a.SetAuto(false) },
		} {
			a.latest = func(ctx context.Context, u simbrief.User) (*simbrief.Plan, error) {
				does()

				return latest(ctx, u)
			}

			if n := a.run(time.Hour); n != 1 || a.saved() != "" {
				t.Errorf("%s: asked %d times, saved %q", name, n, a.saved())
			}

			a.latest, a.flying = latest, false
			a.SetAuto(true)
		}

		a.run(time.Minute)

		if len(a.told) != 1 || a.saved() == "" {
			t.Errorf("no longer: %q\n%s", a.told, a.out)
		}

		a.north = 0.1
		a.makes("2", "EDDK", "EDLN")

		if n := a.run(time.Hour); n != 60 || len(a.told) != 1 ||
			strings.Count(a.out.String(), "new plan 2 EDDK-EDLN waits: ") != 1 {
			t.Errorf("elsewhere: asked %d times, told %q\n%s", n, a.told, a.out)
		}

		a.north = 0
		a.run(time.Minute)

		if len(a.told) != 2 {
			t.Errorf("no longer elsewhere: %q\n%s", a.told, a.out)
		}
	})
}

// A plan waits for what the pilot can mend, which is told and logged once
// for each plan: SkyDemon's Routes folder missing, a file that can't be
// written, also as the error names another new file each time, or the
// record that tells which are ours not read. It is no longer told once an
// import of the pilot's works.
func TestAutoMends(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		a := newAutoSim(t)
		a.makes("1", "EDDK", "EDLN")
		a.run(idleEvery)

		for name, breaks := range map[string]func() func(){
			noFolderText: func() func() {
				routes := a.Import.routes
				a.Import.routes = func() (string, error) { return a.routes + " gone", nil }

				return func() { a.Import.routes = routes }
			},
			saveFailedText: a.blocked,
			// Controlled folder access: how to allow the app, without the
			// error, which would cut that off in the notification.
			saveFailedText + "." + userfolders.BlockedHint: func() func() {
				save := a.saveFile
				a.saveFile = func(
					string, *simbrief.Plan, *flightplan.Aircraft, string, *log.Logger,
				) error {
					return &fs.PathError{Op: "open", Path: a.routes, Err: fs.ErrPermission}
				}

				return func() { a.saveFile = save }
			},
			saveFailedText + " to SkyDemon's Routes folder: " + simbrief.ErrRecord.Error(): func() func() {
				return testutil.Hold(t, RecordFile(a.appDir))
			},
		} {
			for _, pilots := range []bool{false, true} {
				mend := breaks()

				a.told = nil
				a.makes(name, "EDDK", "EDLN")
				looks := a.failedLooks()

				if n := a.run(6 * time.Hour); n < 70 || n > 75 || len(a.told) != 1 ||
					a.failedLooks() != looks+1 ||
					!strings.HasPrefix(a.told[0], failedTitle+": "+name) || a.over() {
					t.Errorf("%s: asked %d times, told %q", name, n, a.told)
				}

				mend()

				if pilots {
					if text, isErr := a.now(t.Context()); isErr || !a.over() {
						t.Errorf("%s, imported: %s, still told %v", name, text, !a.over())
					}

					continue
				}

				a.run(idleEvery)

				if len(a.told) != 2 || !strings.HasPrefix(a.told[1], newTitle) {
					t.Errorf("%s, mended: told %q\n%s", name, a.told, a.out)
				}
			}
		}
	})
}

// SimBrief refusing the user or the request is told once, and is over once
// it answers again; being offline is only logged; each once, not at each
// look. Another user is asked for at once.
func TestAutoTells(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		a := newAutoSim(t)

		a.err = simbrief.ErrUnknownUser
		if a.run(330*time.Minute) != 6 || a.failedLooks() != 1 || len(a.told) != 1 ||
			a.told[0] != failedTitle+": "+FetchFailedText(a.err) || a.over() {
			t.Errorf("unknown user: told %q\n%s", a.told, a.out)
		}

		a.err = simbrief.ErrNoPlan
		testutil.WriteFile(t, filepath.Join(a.appDir, UserFile), "other")

		if a.run(5*time.Minute) != 1 || !a.over() ||
			!strings.Contains(a.out.String(), "looking for new plans works again") {
			t.Errorf("another user: over %v\n%s", a.over(), a.out)
		}

		a.err = errors.Join(simbrief.ErrUnreachable, errTestOffline)
		if a.run(6*time.Hour) < 6 || a.failedLooks() != 2 || len(a.told) != 1 {
			t.Errorf("offline: told %q\n%s", a.told, a.out)
		}

		a.err = &simbrief.HoldError{Err: errTestOffline, For: simbrief.RefusedFor}
		a.run(6 * time.Hour)

		if a.failedLooks() != 3 || len(a.told) != 2 || a.over() {
			t.Errorf("refused: told %q\n%s", a.told, a.out)
		}

		a.SetAuto(false)

		if !a.over() {
			t.Error("still told while off")
		}
	})
}

// SimBrief refusing an import of the pilot's isn't asked by itself for as
// long as it says either, also where that was before what is noted could
// be read, nor sooner as another import is refused for less, unless the
// first refusal was of another user only.
func TestAutoPilotRefused(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		a := newAutoSim(t)
		a.msfs = true
		a.NoteSent("EDDK", "EDLN")

		refused := func(hold time.Duration, read bool) {
			letGo := func() {}
			if !read {
				letGo = testutil.Hold(t, filepath.Join(a.appDir, "simbrief-seen.json"))
			}
			defer letGo()

			a.restart()
			a.err = &simbrief.HoldError{Err: errTestOffline, For: hold}

			if text, isErr := a.now(t.Context()); !isErr {
				t.Error(text)
			}
		}
		waits := func(name string, d time.Duration) {
			a.err = simbrief.ErrNoPlan
			if n := a.run(d - time.Minute); n != 0 {
				t.Errorf("%s: asked %d times", name, n)
			}

			if n := a.run(90 * time.Second); n != 1 {
				t.Errorf("%s, waited: asked %d times", name, n)
			}
		}

		for name, read := range map[string][2]bool{
			"read": {true, true}, "first not read": {false, true}, "then not read": {true, false},
		} {
			refused(5*time.Hour, read[0])
			refused(simbrief.RefusedFor, read[1])
			waits(name, 5*time.Hour)
		}

		a.err = simbrief.ErrUnknownUser
		a.now(t.Context())
		testutil.WriteFile(t, filepath.Join(a.appDir, UserFile), "other")
		refused(30*time.Minute, true)
		waits("another user", 30*time.Minute)
	})
}

// The file of v0.10.0, which looked for new plans too, still says which
// was seen, and the routes sent to SimBrief.
func TestAutoEarlierFile(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		a := newAutoSim(t)
		a.makes("1", "EDDK", "EDLN")

		opened, u := strconv.FormatInt(time.Now().Unix(), 10), sbUser(t, testSimBriefName)
		testutil.WriteFile(t, filepath.Join(a.appDir, "simbrief-seen.json"), `{"id":"1",`+
			`"generated":`+opened+`,"user":"`+u.Key()+`","own":true,"sent":[{"departure":"EDLN",`+
			`"destination":"EDDK","opened":`+opened+`,"user":"`+u.Key()+`"}]}`)

		if a.run(time.Minute) != 1 || a.saved() != "" {
			t.Errorf("seen before: %q", a.told)
		}

		time.Sleep(time.Hour)
		a.makes("2", "EDLN", "EDDK")

		a.run(10 * time.Minute)

		if !strings.Contains(a.out.String(), ownPlan) {
			t.Errorf("sent before: %q\n%s", a.told, a.out)
		}
	})
}

// Without a SimBrief user, or while simbrief-seen.json can't be read, none
// is asked. What was noted meanwhile counts once it can be.
func TestAutoAsksNone(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		a := newAutoSim(t)
		user := filepath.Join(a.appDir, UserFile)

		testutil.WriteFile(t, user, "")

		if n := a.run(time.Hour); n != 0 {
			t.Errorf("without a user: asked %d times", n)
		}

		testutil.WriteFile(t, user, testSimBriefName)
		a.NoteSent("EDLN", "EDDK")

		letGo := testutil.Hold(t, filepath.Join(a.appDir, "simbrief-seen.json"))
		a.restart()
		a.NoteSent("EDDK", "EDLN")
		a.makes("0", "EDDF", "EDDM")

		text, isErr := a.now(t.Context())
		if n := a.run(time.Minute); isErr || n != 0 {
			t.Errorf("not read: %s, asked %d times", text, n)
		}

		letGo()

		if a.run(time.Minute) != 1 || len(a.told) != 0 {
			t.Errorf("read, the pilot's import: told %q\n%s", a.told, a.out)
		}

		a.makes("1", "EDLN", "EDDK")

		a.run(5 * time.Minute)

		if !strings.Contains(a.out.String(), ownPlan) {
			t.Errorf("read, the first route\n%s", a.out)
		}

		a.makes("2", "EDDK", "EDLN")

		a.run(5 * time.Minute)

		if strings.Count(a.out.String(), ownPlan) != 2 {
			t.Errorf("read, the second route\n%s", a.out)
		}
	})
}

// An import of the pilot's ends a look, and waits for that, so that one
// request runs at a time; a look doesn't start while one runs, and one
// that ended so is no failure. Run looks by itself until it ends.
func TestAutoGivesWay(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		a := newAutoSim(t)

		var asked, running atomic.Int32

		a.makes("1", "EDDK", "EDLN")
		plan := a.plan
		answers := make(chan struct{})
		a.latest = func(ctx context.Context, _ simbrief.User) (*simbrief.Plan, error) {
			asked.Add(1)

			if running.Add(1) != 1 {
				t.Error("two requests at a time")
			}
			defer running.Add(-1)

			select {
			case <-ctx.Done():
				// A while, in which another would be asked.
				for range 1000 {
					runtime.Gosched()
				}

				return nil, ctx.Err()
			case <-answers:
				return plan, nil
			}
		}

		// An import about to wait for the look, see take.
		a.cancel = func() {}

		a.run(5 * time.Minute)

		if asked.Load() != 0 {
			t.Error("a look as an import begins")
		}

		a.cancel = nil

		ctx, cancel := context.WithCancel(t.Context())
		ended := make(chan struct{})

		go func() {
			a.Run(ctx)
			close(ended)
		}()

		time.Sleep(45 * time.Second)
		synctest.Wait()

		if asked.Load() != 1 || running.Load() != 1 {
			t.Fatalf("no look: asked %d times", asked.Load())
		}

		var text string

		a.start(func(told string, _ bool) { text = told })
		time.Sleep(2 * time.Second)
		synctest.Wait()

		if asked.Load() != 2 || running.Load() != 1 {
			t.Errorf("the pilot's: asked %d times", asked.Load())
		}

		// Beyond the time of the next look, within importWait.
		time.Sleep(50 * time.Second)
		close(answers)
		synctest.Wait()

		if asked.Load() != 2 || !strings.HasPrefix(text, "Saved SimBrief's plan EDDK-EDLN") ||
			strings.Contains(a.out.String(), "looking for") {
			t.Errorf("the pilot's: asked %d times, told %q\n%s", asked.Load(), text, a.out)
		}

		cancel()
		<-ended
	})
}

// The balloon of a new plan says too how SkyDemon's aircraft differs from
// SimBrief's, in its type or its weight, where that fits it whole.
func TestAutoTellsAircraft(t *testing.T) {
	t.Parallel()

	const (
		weight = "SkyDemon has 1,200 kg: check the aircraft."
		typ    = "of type DA40, not SimBrief's TBM9: pick yours in SkyDemon if it isn't."
	)

	for _, tc := range []struct{ name, typ, want, logged string }{
		{
			"Test Trainer", "DA40", " SimBrief plans with 1,300 kg maximum takeoff weight, your " +
				"Test Trainer in " + weight, weight,
		},
		{strings.Repeat("Long", 20), "DA40", "", weight},
		{
			"Test Trainer", "TBM9", " The route has SkyDemon's Test Trainer, its only aircraft of " +
				"D-EXXX, " + typ, typ,
		},
	} {
		synctest.Test(t, func(t *testing.T) {
			a := newAutoSim(t)
			dir := flightplan.AircraftFolder(a.routes)

			err := os.MkdirAll(dir, 0o700)
			if err != nil {
				t.Fatal(err)
			}

			testutil.WriteFile(t, filepath.Join(dir, "a.aircraft"), `<Aircraft Name="`+tc.name+
				`" Registration="D-EXXX" Type="DA40" MaximumWeight="1200" />`)
			a.makes("1", "EDDK", "EDLN")
			a.plan.AirframeID, a.plan.AircraftType = "123456_1", tc.typ
			a.plan.MaxTakeoffKg = 1300
			a.run(5 * time.Minute)

			want := newTitle + ": " + fmt.Sprintf(newText, "EDDK-EDLN", simbrief.FileName) + tc.want
			if len(a.told) != 1 || a.told[0] != want ||
				!strings.Contains(a.out.String(), tc.logged) {
				t.Errorf("%s, %s: told %q, want %q\n%s", tc.name, tc.typ, a.told, want, a.out)
			}
		})
	}
}

// The balloon of a new plan says too that its load is too much for
// SkyDemon's aircraft, in place of how that differs from SimBrief's, and
// that it may be the wrong one, where it differs or is one of several alike:
// not where it is the only one of them whose weight fits SimBrief's. Of one
// of another type it says only that it is, also where that doesn't fit.
func TestAutoTellsOverweight(t *testing.T) {
	t.Parallel()

	const name = "Diamond DA40D"

	for _, tc := range []struct {
		name, typ string
		planned   float64
		// other is the maximum of a second aircraft like it, "" for none.
		other string
		want  string
	}{
		{name, "DA40", 1150, "", overweightText},
		{name, "DA40", 1280, "", guessedOverweightText},
		{name, "DA40", 1150, "1150", guessedOverweightText},
		{name, "DA40", 1150, "1310", overweightText},
		{
			name, "TBM9", 1280, "", " The route has SkyDemon's Diamond DA40D, its only aircraft of " +
				"D-EXXX, of type DA40, not SimBrief's TBM9: pick yours in SkyDemon if it isn't.",
		},
		{strings.Repeat("Long", 12), "TBM9", 1280, "", ""},
	} {
		synctest.Test(t, func(t *testing.T) {
			a := newAutoSim(t)
			dir := flightplan.AircraftFolder(a.routes)

			err := os.MkdirAll(dir, 0o700)
			if err != nil {
				t.Fatal(err)
			}

			own := strings.Replace(overweightAircraft, name, tc.name, 1)
			testutil.WriteFile(t, filepath.Join(dir, "b.aircraft"), own)

			if tc.other != "" {
				testutil.WriteFile(t, filepath.Join(dir, "a.aircraft"),
					strings.Replace(own, "1150", tc.other, 1))
			}

			a.makes("1", "EDDK", "EDLN")
			loadPlan(a.plan, 4)
			a.plan.AirframeID, a.plan.AircraftType = "123456_1", tc.typ
			a.plan.MaxTakeoffKg = tc.planned
			a.run(5 * time.Minute)

			want := newTitle + ": " + fmt.Sprintf(newText, "EDDK-EDLN", simbrief.FileName) + tc.want
			if len(a.told) != 1 || a.told[0] != want ||
				!strings.Contains(a.out.String(), " Takeoff weight 1,340 kg, your "+tc.name) {
				t.Errorf("%s, %s, %g kg, other %q: told %q, want %q\n%s", tc.name, tc.typ,
					tc.planned, tc.other, a.told, want, a.out)
			}
		})
	}
}

// The balloon of a new plan says too that its changes of altitude are left
// out, the log also why, and those that aren't only the log has.
func TestAutoTellsSteps(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct{ route, want, logged string }{
		{"NVO/N0115F060", "", "3 points at 3,500 ft, FL60 from NVO, no aircraft"},
		{
			"NVO/N0115F06", stepsLeftText, " SimBrief's changes of altitude are left out, as one " +
				"can't be read (NVO/N0115F06): set them in SkyDemon.",
		},
	} {
		synctest.Test(t, func(t *testing.T) {
			a := newAutoSim(t)
			a.makes("1", "EDDK", "EDLN")

			p, err := simbrief.DecodePlan(stepsAnswer("DCT " + tc.route + " DCT"))
			if err != nil {
				t.Fatal(err)
			}

			a.plan.Steps, a.plan.StepsErr = p.Steps, p.StepsErr
			a.run(5 * time.Minute)

			want := newTitle + ": " + fmt.Sprintf(newText, "EDDK-EDLN", simbrief.FileName) + tc.want
			if len(a.told) != 1 || a.told[0] != want ||
				!strings.Contains(a.out.String(), tc.logged) {
				t.Errorf("%s: told %q, want %q\n%s", tc.route, a.told, want, a.out)
			}
		})
	}
}

// errUnread is why a plan's changes of altitude are left out.
var errUnread = errors.New("one can't be read")

// That changes of altitude are left out is told also where the pilot's own
// route was kept, and before what else there is of the aircraft, but that it
// is too heavy, as far as each fits.
func TestAutoTellsStepsFirst(t *testing.T) {
	t.Parallel()

	const (
		kept     = " Your changed route is kept as SimBrief (your changes 99).flightplan."
		match    = " The route has another aircraft."
		compared = " SimBrief plans with 1,300 kg, yours has 1,200 kg."
	)

	plan := &simbrief.Plan{
		Origin: "EDDK", Destination: "EDLN", AircraftType: "TBM9",
		StepsErr: errUnread,
	}
	base := newPlanText(plan, "", urgent{})
	other := &simbrief.Matched{}
	other.Type = "DA40"

	for name, tc := range map[string]struct {
		matched          *simbrief.Matched
		over, kept, want string
	}{
		"no aircraft":    {nil, "", "", stepsLeftText},
		"your route":     {nil, "", kept, kept + stepsLeftText},
		"another weight": {&simbrief.Matched{}, "", "", stepsLeftText + compared},
		"both":           {&simbrief.Matched{}, "", kept, kept + stepsLeftText},
		"too heavy": {
			&simbrief.Matched{}, overweightText, "", overweightText + stepsLeftText,
		},
		"another type": {other, overweightText, "", stepsLeftText + match},
	} {
		notes := urgentNotes(plan, tc.matched, match, compared, tc.over)
		if tc.matched == nil {
			notes = urgentNotes(plan, nil, "", "", "")
		}

		got := newPlanText(plan, tc.kept, notes)
		if got != base+tc.want || len(got) >= balloon.MaxText {
			t.Errorf("%s: %d bytes %q", name, len(got), got)
		}
	}
}

// What is told of new plans, of codes of 4 letters, fits a balloon whole.
func TestAutoTextFits(t *testing.T) {
	t.Parallel()

	const kept = "SimBrief (your changes 99).flightplan"

	for _, text := range []string{
		fmt.Sprintf(newText+keptCopyText, "EDDK-EDLN", simbrief.FileName, kept) +
			guessedOverweightText,
		fmt.Sprintf(newText+keptCopyText, "EDDK-EDLN", simbrief.FileName, kept) + stepsLeftText,
		fmt.Sprintf(ownText, "EDDK-EDLN"),
		noFolderText,
	} {
		if len(text) >= balloon.MaxText {
			t.Errorf("%d bytes: %q", len(text), text)
		}
	}
}

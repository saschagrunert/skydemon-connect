package simbriefimport

import (
	"context"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"reflect"
	"slices"
	"strconv"
	"strings"
	"sync"
	"testing"
	"testing/synctest"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/balloon"
	"github.com/saschagrunert/skydemon-connect/internal/simbrief"
	"github.com/saschagrunert/skydemon-connect/internal/testutil"
)

// testOwnText is what is told of testSimBriefPlan left in SimBrief.
const testOwnText = "SimBrief's plan EDDK-EDLN, made from your SkyDemon route, wasn't " +
	"imported: your route stays. Import latest SimBrief plan brings it in."

// testUser is the user of testSimBriefName.
func testUser(t *testing.T) simbrief.User {
	t.Helper()

	u, err := simbrief.ParseUser(testSimBriefName)
	if err != nil {
		t.Fatal(err)
	}

	return u
}

// replies are the replies s's hub holds, not shown yet.
func replies(s *Import) []*balloon.Balloon {
	h := hubOf(s)

	h.mu.Lock()
	defer h.mu.Unlock()

	return slices.Clone(h.replies)
}

// ownLeft is how often the log says a plan was left in SimBrief.
func (env *watchTest) ownLeft() int {
	return strings.Count(env.out.String(), "not imported by itself: made from the route sent")
}

// A plan is made from the route sent to SimBrief's page of its departure
// and destination, whatever their case, made after the page opened, or
// within 5 minutes before, by SimBrief's clock, and within 12 hours
// after, of the user set up then, or of any for none; not without the
// codes, nor of another departure, destination or user. The type
// doesn't count.
func TestMadeFrom(t *testing.T) {
	t.Parallel()

	u := testUser(t)
	opened := testNow()

	for _, tc := range []struct {
		name           string
		dep, dest      string
		user           string
		origin, target string
		made           time.Duration
		want           bool
	}{
		{"made from it", "EDDK", "EDLN", u.Key(), "EDDK", "EDLN", 10 * time.Minute, true},
		{"of no user set up", "EDDK", "EDLN", "", "EDDK", "EDLN", time.Minute, true},
		{"of any case", "eddk", "edln", u.Key(), "EDDK", "EDLN", time.Minute, true},
		{"SimBrief's clock behind", "EDDK", "EDLN", u.Key(), "EDDK", "EDLN", -4 * time.Minute, true},
		{"just within 12 hours", "EDDK", "EDLN", u.Key(), "EDDK", "EDLN", 12 * time.Hour, true},
		{"made before", "EDDK", "EDLN", u.Key(), "EDDK", "EDLN", -6 * time.Minute, false},
		{"made 12 hours after", "EDDK", "EDLN", u.Key(), "EDDK", "EDLN", 12*time.Hour + time.Second, false},
		{"another departure", "EDDK", "EDLN", u.Key(), "EDKB", "EDLN", time.Minute, false},
		{"another destination", "EDDK", "EDLN", u.Key(), "EDDK", "EDDP", time.Minute, false},
		{"another user", "EDDK", "EDLN", "other", "EDDK", "EDLN", time.Minute, false},
		{"no departure sent", "", "EDLN", u.Key(), "", "EDLN", time.Minute, false},
		{"no destination sent", "EDDK", "", u.Key(), "EDDK", "", time.Minute, false},
	} {
		sent := sentRoute{
			Departure: tc.dep, Destination: tc.dest, Opened: opened.Unix(), User: tc.user,
		}

		plan := testSimBriefPlan()
		plan.Origin, plan.Destination, plan.AircraftType = tc.origin, tc.target, "C172"

		if got := madeFrom(plan, u, opened.Add(tc.made), sent); got != tc.want {
			t.Errorf("%s: %v", tc.name, got)
		}
	}
}

// Of the routes sent, a plan is made from any whose window it is in, the
// newest first, also once another was sent after it, e.g. EDDK-EDLN
// generated again after EDLN-EDDK was sent; those sent more than 48
// hours 5 minutes before the newest go, and of more than 20 the oldest.
func TestFromRoutes(t *testing.T) {
	t.Parallel()

	s, _, _ := testImport(t, testSimBriefName, nil)
	u := testUser(t)
	start := testNow()

	s.clock = func() time.Time { return start }
	s.noteSent("EDDK", "EDLN")
	s.clock = func() time.Time { return start.Add(10 * time.Minute) }
	s.noteSent("EDLN", "EDDK")

	back := testSimBriefPlan()
	back.Origin, back.Destination = "EDLN", "EDDK"

	for _, tc := range []struct {
		name   string
		plan   *simbrief.Plan
		made   time.Duration
		opened time.Time
	}{
		{"there, generated again", testSimBriefPlan(), 20 * time.Minute, start},
		{"back", back, 20 * time.Minute, start.Add(10 * time.Minute)},
		{"back, before it was sent", back, time.Minute, time.Time{}},
	} {
		sent, ok := s.fromRoute(tc.plan, u, start.Add(tc.made))
		if ok != !tc.opened.IsZero() || ok && sent.Opened != tc.opened.Unix() {
			t.Errorf("%s: %+v, %v", tc.name, sent, ok)
		}
	}

	// Kept for 48 hours 5 minutes, 20 at most.
	s.clock = func() time.Time { return start.Add(48*time.Hour + 5*time.Minute) }
	s.noteSent("EDDK", "EDDP")

	if got := s.seen.sentRoutes(s.appDir, s.log); len(got) != 3 {
		t.Errorf("kept for 48 hours 5 minutes: %+v", got)
	}

	s.clock = func() time.Time { return start.Add(48*time.Hour + 5*time.Minute + time.Second) }
	s.noteSent("EDDK", "EDDX")

	if got := s.seen.sentRoutes(s.appDir, s.log); len(got) != 3 ||
		got[0].Destination != "EDDK" || got[2].Destination != "EDDX" {
		t.Errorf("kept %+v", got)
	}

	for i := range maxSent + 3 {
		s.clock = func() time.Time { return start.Add(sentKept + time.Duration(i)*time.Minute) }
		s.noteSent("EDDK", fmt.Sprintf("ED%02d", i))
	}

	got := s.seen.sentRoutes(s.appDir, s.log)
	if len(got) != maxSent || got[maxSent-1].Destination != fmt.Sprintf("ED%02d", maxSent+2) ||
		got[0].Destination != "ED03" {
		t.Errorf("at most 20: %d, %+v", len(got), got)
	}
}

// A new plan made from the route Plan in SimBrief sent isn't imported by
// the fast looks after Plan in SimBrief: it is seen, told once, in a
// notice, not a warning, and by the EFB app's card, which Check SimBrief
// now tells again; a newer one made from it is told anew.
func TestSimBriefWatchLeavesOwn(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		fake := &fakeSimBrief{plan: planMade("1", time.Now().Add(-time.Hour))}
		env := testWatch(t, fake, fake.plan)
		s := env.s

		synctest.Wait()
		env.w.planned("EDDK", "EDLN")
		after(time.Minute)
		fake.set(planMade("2", time.Now()), nil)
		after(autoFastEvery)

		seen, _ := s.lastSeen()
		if env.imports() != 0 || env.ownLeft() != 1 || seen.ID != "2" ||
			!s.seen.leftLast(seen, s.appDir, s.log) ||
			len(testutil.Files(t, env.routes)) != 0 ||
			!strings.Contains(env.out.String(), "simbrief: plan 2 EDDK-EDLN not imported by "+
				"itself: made from the route sent to SimBrief's page at 00:00Z, so it stays in "+
				"SimBrief; Import latest SimBrief plan imports it\n") {
			t.Fatalf("planned: %d, seen %+v\n%s", env.imports(), seen, env.out)
		}

		if n := takeNotice(s.notices); n == nil || n.Title != ownTitle || n.Warning ||
			n.Text != testOwnText || n.Stale() {
			t.Fatalf("notice %+v", n)
		}

		if got := s.imported(); got == nil || got.Text != testOwnText {
			t.Errorf("EFB %+v", got)
		}

		// Once: not at the looks after.
		after(autoFastEvery)
		after(autoEvery)

		if env.ownLeft() != 1 || takeNotice(s.notices) != nil {
			t.Fatalf("again\n%s", env.out)
		}

		// Check SimBrief now tells it again.
		env.w.CheckNow(noBox(t))
		synctest.Wait()

		if b := takeBalloon(t, s); b.Title != CheckTitle || b.Warning || b.Text != testOwnText ||
			env.ownLeft() != 1 {
			t.Errorf("checked: %+v", b)
		}

		// Generated again in SimBrief, e.g. with more fuel: told anew. The
		// EFB app asking first in a flight looks within 30 s.
		after(plannedFastFor)
		fake.set(planMade("3", time.Now()), nil)
		env.w.flightStarted()
		after(autoFastEvery)

		if n := takeNotice(s.notices); env.ownLeft() != 2 || env.imports() != 0 || n == nil ||
			n.Title != ownTitle {
			t.Errorf("again made: %+v\n%s", n, env.out)
		}
	})
}

// No other look of the watch's imports a plan made from the route sent
// either: the looks every minute, in flight without waiting, and that of
// Check SimBrief now, whose reply tells it; one of another destination is
// imported.
func TestSimBriefWatchLeavesOwnEveryLook(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		fake := &fakeSimBrief{plan: planMade("1", time.Now().Add(-time.Hour))}
		env := testWatch(t, fake, fake.plan)
		s := env.s

		synctest.Wait()
		s.noteSent("EDDK", "EDLN")
		// The way back, sent after it: EDDK-EDLN is still made from its
		// own, e.g. generated again in its tab.
		s.noteSent("EDLN", "EDDK")

		// In flight it doesn't wait, at the looks every minute: a notice,
		// not a reply.
		env.sim.set(true, false, 110)
		fake.set(planMade("4", time.Now()), nil)
		after(autoEvery)

		if env.ownLeft() != 1 || strings.Contains(env.out.String(), "waits") ||
			len(replies(s)) != 0 || takeNotice(s.notices) == nil {
			t.Fatalf("in flight\n%s", env.out)
		}

		// Check SimBrief now's look finds one: its reply tells it, a
		// balloon also while MSFS runs, no notice for the EFB app.
		env.sim.set(true, true, 0)

		hubOf(s).running = func() bool { return true }

		fake.set(planMade("5", time.Now()), nil)
		env.w.CheckNow(noBox(t))
		synctest.Wait()

		if got := replies(s); env.ownLeft() != 2 || len(got) != 1 || got[0].Title != ownTitle ||
			got[0].Warning || got[0].Text != testOwnText || hubOf(s).waiting() {
			t.Fatalf("checked new: %+v", got)
		}

		takeBalloon(t, s)

		hubOf(s).running = func() bool { return false }

		// Another destination is another plan.
		after(time.Minute)

		other := planMade("6", time.Now())
		other.Destination = "EDDP"
		fake.set(other, nil)
		after(autoEvery)

		if env.imports() != 1 || env.ownLeft() != 2 ||
			!strings.Contains(env.out.String(), "imported plan 6 EDDK-EDDP by itself") {
			t.Errorf("another: %d\n%s", env.imports(), env.out)
		}
	})
}

// The route sent holds after a restart, from the seen file, also of a
// file of an earlier version, which keeps its plan seen: the look at the
// start leaves a plan made from it in SimBrief, also one made the
// evening before, planned ahead. Once it is more than 12 hours older than
// the plan, the plan is imported.
func TestSimBriefWatchOwnAfterRestart(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		name     string
		opened   time.Duration
		left     time.Duration
		made     time.Duration
		departs  time.Duration
		imported bool
	}{
		{"just made", -20 * time.Minute, 0, -15 * time.Minute, 0, false},
		{"the evening before", -14 * time.Hour, 0, -13*time.Hour - 50*time.Minute, time.Hour, false},
		{"long after the page", -14 * time.Hour, 0, -time.Hour, 0, true},
		// One left the evening before, departing in an hour, renewed it:
		// generated again in the morning, 13 hours after the page.
		{"again in the morning", -14 * time.Hour, time.Hour, -time.Hour, 0, false},
	} {
		synctest.Test(t, func(t *testing.T) {
			before := planMade("1", time.Now().Add(-30*time.Hour))
			plan := planMade("2", time.Now().Add(tc.made))

			if tc.departs != 0 {
				plan.Departure = time.Now().Add(tc.departs)
			}

			fake := &fakeSimBrief{plan: plan}
			env := testWatchAfter(t, fake, before, func(s *Import, _ string) {
				// The run before, of the same folder, which reads the
				// earlier version's file.
				run, _, _ := testImport(t, testSimBriefName, nil)
				run.appDir = s.appDir
				run.clock = func() time.Time { return time.Now().Add(tc.opened) }
				run.noteSent("EDDK", "EDLN")

				if tc.left != 0 {
					run.seen.renew(run.seen.sentRoutes(run.appDir, run.log)[0],
						time.Now().Add(tc.left), run.appDir, run.log)
				}
			})

			synctest.Wait()

			var record seenRecord

			err := json.Unmarshal([]byte(testutil.ReadFile(t, env.s.appDir, simbriefSeenFile)),
				&record)
			if err != nil {
				t.Fatal(err)
			}

			if imported := env.imports() == 1; imported != tc.imported ||
				(env.ownLeft() == 1) == tc.imported || record.ID != "2" ||
				record.Own == tc.imported || len(record.Sent) != 1 ||
				record.Sent[0].Departure != "EDDK" {
				t.Errorf("%s: imported %v, %+v\n%s", tc.name, imported, record, env.out)
			}
		})
	}
}

// Import latest SimBrief plan imports a plan left in SimBrief, as any,
// from the tray or the EFB app, its notice gone stale, the card no
// longer telling it; the watch doesn't import it again. Check SimBrief
// now with Import new SimBrief plans off imports it too, as asked.
func TestSimBriefWatchOwnImportedByHand(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		fake := &fakeSimBrief{plan: planMade("1", time.Now().Add(-time.Hour))}
		env := testWatch(t, fake, fake.plan)
		s := env.s

		synctest.Wait()
		env.w.planned("EDDK", "EDLN")
		fake.set(planMade("2", time.Now()), nil)
		after(autoFastEvery)

		n := takeNotice(s.notices)
		if n == nil || n.Title != ownTitle {
			t.Fatalf("left %+v\n%s", n, env.out)
		}

		text, isErr := s.now(context.Background())

		seen, _ := s.lastSeen()
		if isErr || !strings.HasPrefix(text, "Saved SimBrief's plan EDDK-EDLN, made ") ||
			!n.Stale() || s.imported() != nil || seen.ID != "2" ||
			s.seen.leftLast(seen, s.appDir, s.log) {
			t.Fatalf("by hand: %q, %v\n%s", text, isErr, env.out)
		}

		after(autoFastEvery)

		if env.imports() != 0 || env.ownLeft() != 1 {
			t.Fatalf("after\n%s", env.out)
		}

		env.w.SetOn(false)
		fake.set(planMade("3", time.Now()), nil)

		report, boxed := boxes()
		env.w.CheckNow(report)
		synctest.Wait()

		if b := hubOf(s).next(); b != nil || len(boxed) != 1 || env.ownLeft() != 1 {
			t.Fatalf("checked, off: %+v, boxed %d", b, len(boxed))
		}

		if text := <-boxed; !strings.HasPrefix(text,
			"Saved SimBrief's plan EDDK-EDLN, made just now, as ") {
			t.Errorf("checked, off: %q", text)
		}
	})
}

// Once the pilot imported a plan made from the route sent, by hand, it is
// the pilot's newest route: a later plan of that route is imported by
// itself, as any, as the log says. One of other airports imported by
// hand keeps the route sent: a later plan made from it is still left.
func TestSimBriefWatchOwnEndedByImport(t *testing.T) {
	t.Parallel()

	for _, other := range []bool{false, true} {
		synctest.Test(t, func(t *testing.T) {
			fake := &fakeSimBrief{plan: planMade("1", time.Now().Add(-time.Hour))}
			env := testWatch(t, fake, fake.plan)
			s := env.s

			synctest.Wait()
			env.w.planned("EDDK", "EDLN")

			byHand := planMade("2", time.Now())
			if other {
				byHand.Origin, byHand.Destination = "EDDF", "EDDM"
			}

			fake.set(byHand, nil)

			text, isErr := s.now(context.Background())
			if isErr || !strings.HasPrefix(text, "Saved SimBrief's plan ") {
				t.Fatalf("other %t: by hand %q\n%s", other, text, env.out)
			}

			after(time.Hour)
			fake.set(planMade("3", time.Now()), nil)
			after(autoIdleEvery)

			ended := strings.Contains(env.out.String(), "simbrief: plan 2 "+byHand.Name()+
				" imported, so later plans of the route sent at ")
			if imported := env.imports() == 1; imported == other || ended == other ||
				env.ownLeft() != map[bool]int{false: 0, true: 1}[other] {
				t.Errorf("other %t: imported %t, ended %t, left %d\n%s", other, imported, ended,
					env.ownLeft(), env.out)
			}
		})
	}
}

// So does one whose import's file the pilot changed since, replaced as
// the pilot answered the tray's question.
func TestSimBriefWatchOwnEndedByAnswer(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		fake := &fakeSimBrief{plan: planMade("1", time.Now().Add(-time.Hour))}
		env := testWatch(t, fake, fake.plan)
		s := env.s

		synctest.Wait()
		env.w.planned("EDDK", "EDLN")

		// The plan made from the route sent, written as by an import, and
		// changed by the pilot since.
		byHand := planMade("2", time.Now())
		fake.set(byHand, nil)

		if done, isErr := s.save(context.Background(), env.routes, byHand); isErr {
			t.Fatalf("saved: %q\n%s", done.text, env.out)
		}

		err := os.WriteFile(filepath.Join(env.routes, simbrief.FileName),
			[]byte(testutil.ReadFile(t, env.routes, simbrief.FileName)+"<!-- changed -->"), 0o600)
		if err != nil {
			t.Fatal(err)
		}

		var answer func(bool, bool)

		s.ForTray(func(string, bool) {}, func(_ string, a func(bool, bool)) { answer = a })
		synctest.Wait()

		if answer == nil {
			t.Fatalf("not asked\n%s", env.out)
		}

		answer(true, true)
		synctest.Wait()

		// Replaced, then what that ends.
		log := env.out.String()
		replaced := strings.Index(log, "simbrief: plan 2 "+byHand.Name()+
			" replaced "+simbrief.FileName+", as the pilot answered")
		ended := strings.Index(log, "simbrief: plan 2 "+byHand.Name()+
			" imported, so later plans of the route sent at ")

		if replaced < 0 || ended < replaced ||
			!strings.Contains(log[ended:], " are imported as any new plan\n") {
			t.Errorf("not ended\n%s", log)
		}
	})
}

// The seen file of an earlier version, of the plan alone, reads so, and
// keeps it as the route sent is noted; one of the route sent alone holds
// no plan seen. An earlier version reads this one's plan.
func TestSeenRecordFormats(t *testing.T) {
	t.Parallel()

	s, _, _ := testImport(t, testSimBriefName, nil)
	u := testUser(t)
	plan := planMade("5", testNow())
	path := filepath.Join(s.appDir, simbriefSeenFile)

	err := os.WriteFile(path, fmt.Appendf(nil, `{"id":"5","generated":%d,"user":%q}`,
		plan.Generated.Unix(), u.Key()), 0o600)
	if err != nil {
		t.Fatal(err)
	}

	s.clock = testNow
	s.noteSent("EDDK", "EDLN")

	again := seenPlans{}
	if last, known := again.last(s.appDir, s.log); !known || last != seenOf(plan, u) ||
		again.leftLast(last, s.appDir, s.log) {
		t.Errorf("seen %+v", last)
	}

	if sent := again.sentRoutes(s.appDir, s.log); len(sent) != 1 || sent[0] != (sentRoute{
		Departure: "EDDK", Destination: "EDLN", Opened: testNow().Unix(), User: u.Key(),
	}) {
		t.Errorf("sent %+v", sent)
	}

	var old seenPlan

	err = json.Unmarshal([]byte(testutil.ReadFile(t, s.appDir, simbriefSeenFile)), &old)
	if err != nil || old != seenOf(plan, u) {
		t.Errorf("earlier version %+v, %v", old, err)
	}

	err = os.WriteFile(path, []byte(`{"id":"","generated":0,"sent":[{"departure":"EDDK",`+
		`"destination":"EDLN","opened":1}]}`), 0o600)
	if err != nil {
		t.Fatal(err)
	}

	sentOnly := seenPlans{}
	if _, known := sentOnly.last(s.appDir, s.log); known {
		t.Error("a plan seen of the route sent alone")
	}

	if sent := sentOnly.sentRoutes(s.appDir, s.log); len(sent) != 1 || sent[0].Opened != 1 {
		t.Errorf("sent alone %+v", sent)
	}
}

// After a restart, the plan seen last, left in SimBrief, is told again
// by Check SimBrief now, from the seen file, not as looked at before;
// once older than 12 hours, as a plan imported by itself, it is.
func TestSimBriefWatchOwnCheckedAfterRestart(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		plan := planMade("2", time.Now().Add(-10*time.Minute))
		fake := &fakeSimBrief{plan: plan}
		env := testWatchAfter(t, fake, nil, func(s *Import, _ string) {
			run, _, _ := testImport(t, testSimBriefName, nil)
			run.appDir = s.appDir
			run.markSeen(plan, testUser(t), true)
		})
		s := env.s

		synctest.Wait()
		env.w.CheckNow(noBox(t))
		synctest.Wait()

		if b := takeBalloon(t, s); b.Title != CheckTitle || b.Text != testOwnText ||
			env.ownLeft() != 0 || hubOf(s).waiting() {
			t.Fatalf("restarted: %+v\n%s", b, env.out)
		}

		after(staleAfter)
		env.w.CheckNow(noBox(t))
		synctest.Wait()

		if b := takeBalloon(t, s); !strings.HasPrefix(b.Text, "No new SimBrief plan: your "+
			"latest, EDDK-EDLN, made 12 hours ago, was looked at before.") {
			t.Errorf("12 hours on: %+v", b)
		}
	})
}

// A look ended, e.g. for an import asked for, leaves nothing in SimBrief:
// the plan stays unseen, nothing is told, the EFB app's card nothing.
func TestLeaveOwnEnded(t *testing.T) {
	t.Parallel()

	s, _, out := testImport(t, testSimBriefName, nil)
	s.notices = testNotices(s)
	u := testUser(t)
	plan := planMade("2", time.Now())

	ctx, cancel := context.WithCancel(context.Background())
	cancel()

	s.noteSent("EDDK", "EDLN")

	text, failed := s.lookAt(ctx, plan, u, seenPlan{})
	if _, known := s.lastSeen(); known || text != "" || failed || hubOf(s).waiting() ||
		len(replies(s)) != 0 || s.imported() != nil ||
		strings.Contains(out.String(), "not imported by itself") {
		t.Errorf("ended: %q, %v\n%s", text, failed, out)
	}
}

// The log tells a route sent without both ICAO codes, whose plans are
// imported as any new plan, from one whose aren't, by their names.
func TestNoteSentLog(t *testing.T) {
	t.Parallel()

	s, _, out := testImport(t, testSimBriefName, nil)
	s.noteSent("EDDK", "EDLN")
	s.noteSent("EDDP", "")

	if !strings.Contains(out.String(), "simbrief: SimBrief's page opened with EDDK-EDLN: a "+
		"plan SimBrief makes of it isn't imported by itself\n") ||
		!strings.Contains(out.String(), "simbrief: SimBrief's page opened with EDDP-ZZZZ: "+
			"without both ICAO codes, a plan SimBrief makes of it is imported by itself as "+
			"any other new plan\n") {
		t.Errorf("log\n%s", out)
	}
}

// Routes sent and plans seen noted at once all end in the file, as
// noted: each write holds what was noted as it started.
func TestSeenNotedAtOnce(t *testing.T) {
	t.Parallel()

	s, _, _ := testImport(t, testSimBriefName, nil)
	u := testUser(t)

	var done sync.WaitGroup

	for i := range 8 {
		done.Go(func() {
			s.noteSent("EDDK", fmt.Sprintf("ED%02d", i))
		})
		done.Go(func() {
			s.markSeen(planMade(strconv.Itoa(i), testNow()), u, i%2 == 0)
		})
	}

	done.Wait()

	var record seenRecord

	err := json.Unmarshal([]byte(testutil.ReadFile(t, s.appDir, simbriefSeenFile)), &record)
	if err != nil {
		t.Fatal(err)
	}

	got := s.seen.file.get(s.appDir, s.log)
	if len(record.Sent) != 8 || !reflect.DeepEqual(record, got) {
		t.Errorf("file %+v, noted %+v", record, got)
	}
}

// A plan left renews its route's window, from when it was made: one
// generated again 13 hours after the page, 11 after the one left, is
// left too, and so on; one made more than 12 hours after the last left
// is imported.
func TestSimBriefWatchOwnRenewed(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		fake := &fakeSimBrief{plan: planMade("1", time.Now().Add(-time.Hour))}
		env := testWatch(t, fake, fake.plan)

		synctest.Wait()
		env.s.noteSent("EDDK", "EDLN")

		for i, wait := range []time.Duration{2 * time.Hour, 11 * time.Hour, 11 * time.Hour} {
			after(wait)
			fake.set(planMade(strconv.Itoa(i+2), time.Now()), nil)
			after(autoEvery)

			if env.ownLeft() != i+1 || env.imports() != 0 {
				t.Fatalf("after %v: left %d\n%s", wait, env.ownLeft(), env.out)
			}
		}

		after(12*time.Hour + time.Minute)
		fake.set(planMade("5", time.Now()), nil)
		after(autoEvery)

		if env.ownLeft() != 3 || env.imports() != 1 {
			t.Errorf("long after: left %d, imported %d", env.ownLeft(), env.imports())
		}
	})
}

// The window starts anew from a plan left, or from its off-block time,
// if later, but no more than 36 hours after it was made.
func TestLeftFrom(t *testing.T) {
	t.Parallel()

	made := testNow()

	for _, tc := range []struct {
		name    string
		departs time.Duration
		want    time.Duration
	}{
		{"without an off-block time", 0, 0},
		{"departed", -time.Hour, 0},
		{"departing in the morning", 14 * time.Hour, 14 * time.Hour},
		{"far ahead", 40 * time.Hour, maxPlannedAhead},
	} {
		plan := testSimBriefPlan()
		if tc.departs != 0 {
			plan.Departure = made.Add(tc.departs)
		}

		if got := leftFrom(plan, made); !got.Equal(made.Add(tc.want)) {
			t.Errorf("%s: %v", tc.name, got.Sub(made))
		}
	}
}

// A plan SimBrief dates far ahead of the PC's clock counts as made now
// for the window, as for the watch's other rules: left, not imported.
func TestFromRouteAheadOfClock(t *testing.T) {
	t.Parallel()

	s, _, out := testImport(t, testSimBriefName, nil)
	s.notices = testNotices(s)
	s.clock = testNow
	s.noteSent("EDDK", "EDLN")

	plan := planMade("2", testNow().Add(20*time.Hour))

	s.lookAt(context.Background(), plan, testUser(t), seenPlan{})

	if !strings.Contains(out.String(), "plan 2 EDDK-EDLN not imported by itself: made from") {
		t.Errorf("log\n%s", out)
	}
}

// A plan noted as seen before any look, e.g. by an import from the tray
// at the start, keeps the routes sent in the file.
func TestSeenNotedFirstKeepsSent(t *testing.T) {
	t.Parallel()

	s, _, _ := testImport(t, testSimBriefName, nil)
	s.clock = testNow
	s.noteSent("EDDK", "EDLN")

	again, _, _ := testImport(t, testSimBriefName, nil)
	again.appDir = s.appDir
	again.noteSeen(planMade("3", testNow()), testUser(t))

	var record seenRecord

	err := json.Unmarshal([]byte(testutil.ReadFile(t, s.appDir, simbriefSeenFile)), &record)
	if err != nil || record.ID != "3" || len(record.Sent) != 1 ||
		record.Sent[0].Destination != "EDLN" {
		t.Errorf("file %+v, %v", record, err)
	}
}

// A route renewed counts as used then: kept 48 hours 5 minutes from the
// renewal, and of more than 20, those used longest ago go first.
func TestRenewKeeps(t *testing.T) {
	t.Parallel()

	s, _, _ := testImport(t, testSimBriefName, nil)
	start := testNow()

	s.clock = func() time.Time { return start }
	s.noteSent("EDDK", "EDLN")

	for i := range maxSent - 1 {
		s.noteSent("EDDK", fmt.Sprintf("ED%02d", i))
	}

	renewed := s.seen.sentRoutes(s.appDir, s.log)[0]
	s.seen.renew(renewed, start.Add(time.Hour), s.appDir, s.log)

	s.noteSent("EDDK", "EDDX")

	got := s.seen.sentRoutes(s.appDir, s.log)
	if len(got) != maxSent || got[0].Destination != "ED01" ||
		!slices.ContainsFunc(got, func(r sentRoute) bool { return r.Destination == "EDLN" }) {
		t.Fatalf("at most 20: %+v", got)
	}

	s.clock = func() time.Time { return start.Add(time.Hour + sentKept) }
	s.noteSent("EDDK", "EDDY")

	if got := s.seen.sentRoutes(s.appDir, s.log); len(got) != 2 ||
		got[0].Destination != "EDLN" || got[0].Left != start.Add(time.Hour).Unix() {
		t.Errorf("from the renewal: %+v", got)
	}
}

// While the seen file is there but can't be read, as SkyDemonConnect
// starts, the watch imports nothing, warned of once: a plan made from the
// route sent before would be taken for a new one. It stays in SimBrief
// once the file can be read, and the file keeps its route sent, and gets
// the one sent meanwhile.
func TestSimBriefWatchSeenHeld(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		var letGo func()

		fake := &fakeSimBrief{plan: planMade("2", time.Now().Add(-15*time.Minute))}
		env := testWatchAfter(t, fake, planMade("1", time.Now().Add(-30*time.Hour)),
			func(s *Import, _ string) {
				run, _, _ := testImport(t, testSimBriefName, nil)
				run.appDir = s.appDir
				run.clock = func() time.Time { return time.Now().Add(-20 * time.Minute) }
				run.noteSent("EDDK", "EDLN")

				letGo = testutil.Hold(t, filepath.Join(s.appDir, simbriefSeenFile))
			})

		after(5 * time.Second)

		n := takeNotice(env.s.notices)
		if fake.count() != 0 || n == nil || n.Title != refusedTitle || n.Text != unreadText ||
			!n.Warning || n.Stale() || len(n.Text) >= balloon.MaxText {
			t.Fatalf("held: %+v\n%s", n, env.out)
		}

		env.s.noteSent("EDLN", "EDDK")
		after(autoRetry + 5*time.Second)

		if fake.count() != 0 || takeNotice(env.s.notices) != nil ||
			strings.Count(env.out.String(), "can't be read now") != 1 {
			t.Fatalf("still held\n%s", env.out)
		}

		letGo()
		after(5 * autoRetry)

		var record seenRecord

		err := json.Unmarshal([]byte(testutil.ReadFile(t, env.s.appDir, simbriefSeenFile)), &record)
		if err != nil {
			t.Fatal(err)
		}

		if env.imports() != 0 || env.ownLeft() != 1 || !n.Stale() || record.ID != "2" ||
			!record.Own || len(record.Sent) != 2 {
			t.Errorf("let go: %+v\n%s", record, env.out)
		}
	})
}

// What was noted while the seen file couldn't be read is written as the
// app ends, if it can be read then, with what it held.
func TestSeenFlushed(t *testing.T) {
	t.Parallel()

	s, _, _ := testImport(t, testSimBriefName, nil)
	path := filepath.Join(s.appDir, simbriefSeenFile)

	s.noteSent("EDDK", "EDLN")

	again, _, _ := testImport(t, testSimBriefName, nil)
	again.appDir = s.appDir

	letGo := testutil.Hold(t, path)

	again.noteSent("EDLN", "EDDK")
	letGo()
	again.Close()

	var record seenRecord

	err := json.Unmarshal([]byte(testutil.ReadFile(t, path)), &record)
	if err != nil || len(record.Sent) != 2 {
		t.Errorf("record %+v, %v", record, err)
	}
}

// A route sent that an import by hand drops while the seen file can't be
// read, here a link to itself, doesn't come back with the file once it
// can be: it is dropped then, as the log says, and not written again.
func TestSeenForgetSentWhileUnread(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()
	path := filepath.Join(dir, simbriefSeenFile)
	l, out := testutil.Logger()

	err := os.Symlink(path, path)
	if err != nil {
		t.Skip("links can't be made:", err)
	}

	var p seenPlans

	p.forgetSent(func(sentRoute) bool { return true },
		func(sent sentRoute) { l.Printf("dropped %s", sent.Destination) }, dir, l)

	err = os.Remove(path)
	if err == nil {
		err = os.WriteFile(path,
			[]byte(`{"sent":[{"departure":"EDDK","destination":"EDLN","opened":1}]}`), 0o600)
	}

	if err != nil {
		t.Fatal(err)
	}

	p.flush(dir, l)

	var record seenRecord

	err = json.Unmarshal([]byte(testutil.ReadFile(t, path)), &record)
	if err != nil || len(record.Sent) != 0 || len(p.sentRoutes(dir, l)) != 0 ||
		strings.Count(out.String(), "dropped EDLN") != 1 {
		t.Errorf("record %+v, %v\n%s", record, err, out)
	}
}

// A route sent after an import by hand, both while the seen file can't
// be read, is kept once it can be, as with a file read: the import drops
// the routes sent before it only, those of the file too, so that a plan
// made of the newer one is left in SimBrief. The log says when the file
// can be read again.
func TestSeenForgetSentThenSent(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()
	path := filepath.Join(dir, simbriefSeenFile)
	l, out := testutil.Logger()

	err := os.Symlink(path, path)
	if err != nil {
		t.Skip("links can't be made:", err)
	}

	u := testUser(t)
	made := time.Unix(1_800_000_000, 0)
	plan := &simbrief.Plan{ID: "1", Origin: "EDDK", Destination: "EDLN"}

	var p seenPlans

	p.forgetSent(func(sent sentRoute) bool { return madeFrom(plan, u, made, sent) },
		func(sent sentRoute) { l.Printf("dropped opened %d", sent.Opened) }, dir, l)

	// Plan in SimBrief again, 3 minutes after the plan was made.
	later := made.Add(3 * time.Minute)
	sent := sentRoute{Departure: "EDDK", Destination: "EDLN", Opened: later.Unix(), User: u.Key()}
	p.noteSent(sent, later, dir, l)

	err = os.Remove(path)
	if err == nil {
		err = os.WriteFile(path, []byte(`{"id":"0","generated":1,"sent":[`+
			`{"departure":"EDDK","destination":"EDLN","opened":`+
			strconv.FormatInt(made.Add(-time.Minute).Unix(), 10)+`}]}`), 0o600)
	}

	if err != nil {
		t.Fatal(err)
	}

	p.flush(dir, l)

	kept := p.sentRoutes(dir, l)
	if len(kept) != 1 || kept[0] != sent ||
		strings.Count(out.String(), "dropped opened") != 1 ||
		strings.Contains(out.String(), strconv.FormatInt(sent.Opened, 10)) ||
		strings.Count(out.String(), "can be read again") != 1 {
		t.Errorf("sent %+v\n%s", kept, out)
	}
}

// While the seen file can't be read, the routes sent that imports drop
// are dropped from it once it can be, of the newest maxAgain imports.
func TestSeenForgetSentKept(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()
	path := filepath.Join(dir, simbriefSeenFile)
	l, _ := testutil.Logger()

	err := os.Symlink(path, path)
	if err != nil {
		t.Skip("links can't be made:", err)
	}

	var p seenPlans

	dest := func(i int) string { return fmt.Sprintf("ED%03d", i) }

	for i := range maxAgain + 1 {
		p.forgetSent(func(sent sentRoute) bool { return sent.Destination == dest(i) },
			func(sentRoute) {}, dir, l)
	}

	if len(p.file.again) != maxAgain {
		t.Errorf("%d changes kept", len(p.file.again))
	}

	err = os.Remove(path)
	if err == nil {
		err = os.WriteFile(path, []byte(`{"sent":[`+
			`{"departure":"EDDK","destination":"`+dest(0)+`","opened":1},`+
			`{"departure":"EDDK","destination":"`+dest(maxAgain)+`","opened":1}]}`), 0o600)
	}

	if err != nil {
		t.Fatal(err)
	}

	p.flush(dir, l)

	if sent := p.sentRoutes(dir, l); len(sent) != 1 || sent[0].Destination != dest(0) {
		t.Errorf("sent %+v", sent)
	}
}

// What was noted while the seen file couldn't be read goes first once it
// can be: its plan, and its routes sent as the newest, at most maxSent.
// With nothing noted, the file's is kept, its routes sent at most
// maxSent too.
func TestSeenMerged(t *testing.T) {
	t.Parallel()

	sent := func(dest string) sentRoute { return sentRoute{Departure: "EDDK", Destination: dest} }
	file := seenRecord{ID: "1", Own: true}

	for i := range maxSent + 1 {
		file.Sent = append(file.Sent, sent(fmt.Sprintf("ED%02d", i)))
	}

	none := file.merged(seenRecord{})
	if none.ID != "1" || !none.Own || len(none.Sent) != maxSent ||
		none.Sent[0].Destination != "ED01" {
		t.Errorf("nothing noted: %+v", none)
	}

	p := file.merged(seenRecord{ID: "2", Sent: []sentRoute{sent("EDLN")}})
	if p.ID != "2" || p.Own || len(p.Sent) != maxSent || p.Sent[0].Destination != "ED02" ||
		p.Sent[maxSent-1].Destination != "EDLN" {
		t.Errorf("noted meanwhile: %+v", p)
	}

	// Routes sent alone, noted meanwhile, keep the file's plan.
	if r := file.merged(seenRecord{Sent: []sentRoute{sent("EDLN")}}); r.ID != "1" || !r.Own {
		t.Errorf("routes sent alone: %+v", r)
	}
}

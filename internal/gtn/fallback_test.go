package gtn_test

import (
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"testing/synctest"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/gtn"
	"github.com/saschagrunert/skydemon-connect/internal/testutil"
)

// simNamedFallback is simNamedPlan with the points by the sim's fixes
// by their own positions, as the plan had them before.
const simNamedFallback = "FPN/RI:F:EDDP,N51254E012142:F:N51300E012120:F:N51360E012180:" +
	"F:N51420E012240:F:N51480E012300:F:N51540E012360:F:N52000E012420:F:N52060E012480:" +
	"F:N52120E012540:F:N52150E012570:F:N52180E013000:F:N52240E013060:F:N52300E013120:" +
	"F:N52360E013180:F:ETSH,N51461E013100"

// fallbackOf is the path of the fallback plan of the Writer into dir.
func fallbackOf(dir string) string { return filepath.Join(dir, gtn.FallbackName+".gfp") }

// A plan with points by the sim's fixes gets a fallback with those by
// their positions, the airports by their codes, written once while it
// stays the same; one without such points removes it.
func TestWriterFallback(t *testing.T) {
	t.Parallel()

	dir := fplDir(t)
	path := fallbackOf(dir)
	l, out := testutil.Logger()

	w := gtn.New(dir, l)
	defer w.Close()

	w.SetAirports(simAirports())
	w.SetRoute(simNamed())
	w.SetRoute(simNamed())

	written := `route: "Sim" for the GTN also as SKYDEMONP, with the sim's fixes by their ` +
		"positions, should the GTN fail to import SKYDEMON"
	if b, _ := os.ReadFile(path); string(b) != simNamedFallback ||
		strings.Count(out.String(), written) != 1 {
		t.Errorf("fallback %s\n%s", b, out.String())
	}

	// The user waypoints have none at the points by the sim's fixes: the
	// GTN names those USRnnn in the fallback.
	b, _ := os.ReadFile(waypointsOf(dir))
	if strings.Contains(string(b), ",51.5000000,12.2") {
		t.Errorf("user waypoints %q", b)
	}

	if got, want := w.Ready(), fmt.Sprintf("GTN: SKYDEMON (or SKYDEMONP) + %d user waypoints ready",
		strings.Count(string(b), "\r\n")); got != want {
		t.Errorf("ready %q, want %q", got, want)
	}

	w.SetRoute(leipzigHolzdorf(t))

	_, err := os.Stat(path)
	if !os.IsNotExist(err) || !strings.Contains(out.String(), "route: GTN fallback plan "+
		path+` removed: "LeipzigHalle - Holzdorf" goes by no sim's fix`) {
		t.Errorf("not removed: %v\n%s", err, out.String())
	}

	if b, _ := os.ReadFile(filepath.Join(dir, gtn.Name+".gfp")); string(b) != exported {
		t.Errorf("plan %s", b)
	}
}

// A plan kept for its codes at a restart with a short list of airports
// gets the fallback of the plan kept, with the codes.
func TestWriterFallbackKept(t *testing.T) {
	t.Parallel()

	dir := fplDir(t)
	path := fallbackOf(dir)

	w := gtn.New(dir, testutil.Log(t))
	w.SetAirports(simAirports())
	w.SetRoute(simNamed())
	w.Close()

	err := os.Remove(path)
	if err != nil {
		t.Fatal(err)
	}

	again := gtn.New(dir, testutil.Log(t))
	defer again.Close()

	again.SetAirports(simAirports()[:1])
	again.SetRoute(simNamed())

	if b, _ := os.ReadFile(path); string(b) != simNamedFallback {
		t.Errorf("fallback %s", b)
	}

	if b, _ := os.ReadFile(filepath.Join(dir, gtn.Name+".gfp")); string(b) != simNamedPlan {
		t.Errorf("plan not kept %s", b)
	}
}

// Only a fallback plan of ours is removed: not a file that isn't a plan
// as GFP writes it, nor a link, nor one another user of the PC made,
// which is told; one of ours of another route is. Each is done once.
func TestWriterFallbackOwner(t *testing.T) {
	t.Parallel()

	ours := []byte("FPN/RI:F:EDDP,N51254E012142:F:N51300E012120")

	for _, tc := range []struct {
		name    string
		file    []byte
		link    bool
		trusted bool
		removed bool
	}{
		{"ours", ours, false, true, true},
		{"not a plan", []byte("FPN/RI:F:MY HOME"), false, true, false},
		{"a plan and more", append(append([]byte{}, ours...), "\r\n"...), false, true, false},
		{"another user's", ours, false, false, false},
		{"link", ours, true, true, false},
	} {
		dir := fplDir(t)
		path := fallbackOf(dir)

		if tc.link {
			target := filepath.Join(t.TempDir(), "plan.gfp")

			err := os.WriteFile(target, tc.file, 0o600)
			if err != nil {
				t.Fatal(err)
			}

			err = os.Symlink(target, path)
			if err != nil {
				t.Skipf("no symlinks here: %v", err)
			}
		} else {
			err := os.WriteFile(path, tc.file, 0o600)
			if err != nil {
				t.Fatal(err)
			}
		}

		l, out := testutil.Logger()

		w := gtn.New(dir, l)
		w.SetOwnerCheck(func(p string) (bool, error) { return tc.trusted || p != path, nil })
		w.SetRoute(leipzigHolzdorf(t))
		w.SetAirports(simAirports())
		w.Close()

		left := strings.Count(out.String(), "isn't SkyDemonConnect's, left alone")

		_, err := os.Lstat(path)
		if os.IsNotExist(err) != tc.removed || (left == 1) == tc.removed || left > 1 {
			t.Errorf("%s: removed %v\n%s", tc.name, os.IsNotExist(err), out.String())
		}

		if got := w.Warning(); strings.Contains(got, path+" belongs to another user") ==
			tc.trusted {
			t.Errorf("%s: warning %q", tc.name, got)
		}
	}
}

// queue is a folder check that gives its errors in turn, then none, as
// the Writer asks it before each write.
type queue struct {
	mu   sync.Mutex
	errs []error
}

// check is the folder check.
func (q *queue) check(string) error {
	q.mu.Lock()
	defer q.mu.Unlock()

	if len(q.errs) == 0 {
		return nil
	}

	err := q.errs[0]
	q.errs = q.errs[1:]

	return err
}

// set has the next checks give errs.
func (q *queue) set(errs ...error) {
	q.mu.Lock()
	defer q.mu.Unlock()

	q.errs = errs
}

// A fallback plan that can't be written is logged and tried again, and
// the route before's is removed, so that the pilot imports no other
// route; the user waypoints are written all the same, and the fallback
// of the route before again.
func TestWriterFallbackFails(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		dir := fplDir(t)
		path := fallbackOf(dir)
		folder := &queue{}
		l, out := testutil.Logger()

		w := gtn.NewChecked(dir, folder.check, l)
		defer w.Close()

		w.SetAirports(simAirports())
		w.SetRoute(simNamed())

		if b, _ := os.ReadFile(path); string(b) != simNamedFallback {
			t.Fatalf("fallback %s", b)
		}

		// The plan's check passes, the fallback's fails, the removal's
		// passes.
		folder.set(nil, errDenied)

		other := simNamed()
		other.ID = "other"
		other.Points[1].Lat, other.Points[1].Fix = 51.51, nil
		w.SetRoute(other)

		_, err := os.Stat(path)
		if !os.IsNotExist(err) || !strings.Contains(out.String(), "route: GTN fallback plan "+
			path+` of the route before removed, as "Sim"'s couldn't be written`) ||
			!strings.Contains(out.String(), "trying again") {
			t.Errorf("the route before's kept: %v\n%s", err, out.String())
		}

		if b, _ := os.ReadFile(waypointsOf(dir)); !strings.HasPrefix(string(b),
			"TESTA,SDC TESTA,51.51") {
			t.Errorf("user waypoints %q", b)
		}

		if got := warning(w); got != "" {
			t.Errorf("warning %q", got)
		}

		// The route before again: its fallback is written anew.
		w.SetRoute(simNamed())

		if b, _ := os.ReadFile(path); string(b) != simNamedFallback {
			t.Errorf("the route before again: %s", b)
		}

		folder.set(nil, errDenied)
		w.SetRoute(other)
		time.Sleep(6 * time.Second)
		synctest.Wait()

		if b, _ := os.ReadFile(path); !strings.Contains(string(b), ":F:N51306E012120:") {
			t.Errorf("not tried again: %s", b)
		}
	})
}

// A fallback plan that can be neither written nor removed is told, once,
// as one that holds the route before, and as another user's where that
// one made it.
func TestWriterFallbackStale(t *testing.T) {
	t.Parallel()

	dir := fplDir(t)
	path := fallbackOf(dir)

	// A folder in its place: renaming the plan over it fails.
	err := os.Mkdir(path, 0o700)
	if err != nil {
		t.Fatal(err)
	}

	l, out := testutil.Logger()

	w := gtn.New(dir, l)
	defer w.Close()

	w.SetOwnerCheck(func(p string) (bool, error) { return p != path, nil })
	w.SetAirports(simAirports())
	w.SetRoute(simNamed())

	other := simNamed()
	other.ID = "other"
	other.Points[1].Lat, other.Points[1].Fix = 51.51, nil
	w.SetRoute(other)

	var warnings []string
	for got := w.Warning(); got != ""; got = w.Warning() {
		warnings = append(warnings, got)
	}

	stale := "The GTN's fallback plan " + path + " holds an earlier route"
	if len(warnings) != 2 || !strings.Contains(warnings[0], path+" belongs to another user") ||
		!strings.HasPrefix(warnings[1], stale) ||
		strings.Count(out.String(), "can't be replaced or removed") != 1 {
		t.Errorf("warnings %q\n%s", warnings, out.String())
	}

	b, _ := os.ReadFile(waypointsOf(dir))
	if !strings.HasPrefix(string(b), "TESTA,SDC TESTA,51.51") {
		t.Errorf("user waypoints %q", b)
	}
}

// A fallback plan of ours is removed only in a folder found safe:
// otherwise it stays, and the removal is tried again.
func TestWriterFallbackRemovalChecked(t *testing.T) {
	t.Parallel()

	dir := fplDir(t)
	path := fallbackOf(dir)
	folder := &queue{}
	l, out := testutil.Logger()

	w := gtn.NewChecked(dir, folder.check, l)
	defer w.Close()

	w.SetAirports(simAirports())
	w.SetRoute(simNamed())

	// The plan's check passes, the removal's fails.
	folder.set(nil, errDenied)
	w.SetRoute(leipzigHolzdorf(t))

	if b, _ := os.ReadFile(path); string(b) != simNamedFallback ||
		!strings.Contains(out.String(), "route: GTN fallback plan: not written as administrator") {
		t.Errorf("removed in a folder not safe: %q\n%s", b, out.String())
	}
}

package gtn_test

import (
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"sync/atomic"
	"testing"

	"github.com/saschagrunert/skydemon-connect/internal/gtn"
	"github.com/saschagrunert/skydemon-connect/internal/testutil"
)

// ourFallback is a fallback plan as versions before wrote it.
const ourFallback = "FPN/RI:F:EDDP,N51254E012142:F:N51300E012120"

const (
	// removedLog is how the log tells of a fallback plan of ours removed.
	removedLog = "of a version before removed, as it is no longer written"
	// failedLog is how the log tells of one that couldn't be removed.
	failedLog = "of a version before couldn't be removed, tried again with the next write"
)

// errNoOwner is an owner check that fails.
var errNoOwner = errors.New("no owner")

// oldFallbackOf is the path of the fallback plan versions before wrote
// into dir.
func oldFallbackOf(dir string) string { return filepath.Join(dir, gtn.Name+"P.gfp") }

// writeOldFallback writes data as the fallback plan into dir, and returns
// its path.
func writeOldFallback(t *testing.T, dir, data string) string {
	t.Helper()

	path := oldFallbackOf(dir)

	err := os.WriteFile(path, []byte(data), 0o600)
	if err != nil {
		t.Fatal(err)
	}

	return path
}

// warnings are all of w's warnings.
func warnings(w *gtn.Writer) []string {
	var all []string
	for got := w.Warning(); got != ""; got = w.Warning() {
		all = append(all, got)
	}

	return all
}

// A plan with points by the sim's fixes gets no fallback plan, nor the
// tray's line one, and none there isn't logged.
func TestWriterNoFallback(t *testing.T) {
	t.Parallel()

	dir := fplDir(t)
	l, out := testutil.Logger()

	w := gtn.New(dir, l)
	defer w.Close()

	w.SetAirports(simAirports())
	w.SetRoute(simNamed())

	entries, err := os.ReadDir(dir)
	if err != nil || len(entries) != 1 || entries[0].Name() != gtn.Name+".gfp" ||
		strings.Contains(out.String(), "P.gfp") {
		t.Errorf("files %v: %v\n%s", entries, err, out.String())
	}

	b, _ := os.ReadFile(waypointsOf(dir))
	if got, want := w.Ready(), fmt.Sprintf("GTN: SKYDEMON + %d user waypoints ready",
		strings.Count(string(b), "\r\n")); got != want {
		t.Errorf("ready %q, want %q", got, want)
	}
}

// Once the plan is written, a fallback plan of ours a version before
// wrote is removed: not a file that isn't a plan as GFP writes it, nor a
// link, nor one another user of the PC made, which is only logged, not
// told. Each is done and logged once, over several writes.
func TestWriterOldFallback(t *testing.T) {
	t.Parallel()

	large := ourFallback + strings.Repeat(":F:N51300E012120", 64<<10/16)

	for _, tc := range []struct {
		name    string
		file    string
		link    bool
		folder  bool
		trusted bool
		removed bool
	}{
		{"ours", ourFallback, false, false, true, true},
		{"not a plan", "FPN/RI:F:MY HOME", false, false, true, false},
		{"a plan and more", ourFallback + "\r\n", false, false, true, false},
		{"too large", large, false, false, true, false},
		{"another user's", ourFallback, false, false, false, false},
		{"link", ourFallback, true, false, true, false},
		{"folder", "", false, true, true, false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()

			dir := fplDir(t)
			path := oldFallbackOf(dir)

			switch {
			case tc.link:
				target := filepath.Join(t.TempDir(), "plan.gfp")

				err := os.WriteFile(target, []byte(tc.file), 0o600)
				if err != nil {
					t.Fatal(err)
				}

				err = os.Symlink(target, path)
				if err != nil {
					t.Skipf("no symlinks here: %v", err)
				}
			case tc.folder:
				err := os.Mkdir(path, 0o700)
				if err != nil {
					t.Fatal(err)
				}
			default:
				writeOldFallback(t, dir, tc.file)
			}

			l, out := testutil.Logger()

			w := gtn.New(dir, l)
			w.SetOwnerCheck(func(p string) (bool, error) { return tc.trusted || p != path, nil })
			w.SetRoute(leipzigHolzdorf(t))
			w.SetAirports(simAirports())
			w.SetRoute(simNamed())
			w.Close()

			removed := strings.Count(out.String(), path+" "+removedLog)
			left := strings.Count(out.String(), path+" isn't SkyDemonConnect's, left alone")

			_, err := os.Lstat(path)
			if os.IsNotExist(err) != tc.removed || removed != boolCount(tc.removed) ||
				left != boolCount(!tc.removed) {
				t.Errorf("removed %v\n%s", os.IsNotExist(err), out.String())
			}

			if b, err := os.ReadFile(path); !tc.removed && !tc.folder && string(b) != tc.file {
				t.Errorf("changed %q: %v", b, err)
			}

			if got := warnings(w); len(got) != 0 {
				t.Errorf("warnings %q", got)
			}
		})
	}
}

// A fallback plan of ours is removed also where the plan is kept for its
// codes, at a restart with a short list of airports.
func TestWriterOldFallbackKept(t *testing.T) {
	t.Parallel()

	dir := fplDir(t)

	w := gtn.New(dir, testutil.Log(t))
	w.SetAirports(simAirports())
	w.SetRoute(simNamed())
	w.Close()

	path := writeOldFallback(t, dir, ourFallback)
	l, out := testutil.Logger()

	again := gtn.New(dir, l)
	defer again.Close()

	again.SetAirports(simAirports()[:1])
	again.SetRoute(simNamed())

	_, err := os.Stat(path)
	if !os.IsNotExist(err) || !strings.Contains(out.String(), "kept as SKYDEMON") ||
		!strings.Contains(out.String(), path+" "+removedLog) {
		t.Errorf("not removed with the plan kept: %v\n%s", err, out.String())
	}
}

// boolCount is 1 for true, 0 for false.
func boolCount(b bool) int {
	if b {
		return 1
	}

	return 0
}

// A fallback plan of ours stays while the plan can't be written, and is
// removed once it is.
func TestWriterOldFallbackAfterPlan(t *testing.T) {
	t.Parallel()

	dir := fplDir(t)
	path := writeOldFallback(t, dir, ourFallback)
	folder := &queue{}
	l, out := testutil.Logger()

	w := gtn.NewChecked(dir, folder.check, l)
	defer w.Close()

	folder.set(errDenied)
	w.SetRoute(leipzigHolzdorf(t))

	_, err := os.Stat(path)
	if err != nil || strings.Contains(out.String(), path) {
		t.Errorf("removed without the plan: %v\n%s", err, out.String())
	}

	w.SetAirports(simAirports())

	_, err = os.Stat(path)
	if !os.IsNotExist(err) || !strings.Contains(out.String(), removedLog) {
		t.Errorf("not removed with the plan: %v\n%s", err, out.String())
	}
}

// A fallback plan of ours is removed only in a folder found safe, and
// with its owner known: otherwise it stays, logged once, without a
// warning, and leaves the plan and the user waypoints ready; the next
// write tries again.
func TestWriterOldFallbackFails(t *testing.T) {
	t.Parallel()

	dir := fplDir(t)
	path := writeOldFallback(t, dir, ourFallback)
	folder := &queue{}
	l, out := testutil.Logger()

	var unknown atomic.Bool

	unknown.Store(true)

	w := gtn.NewChecked(dir, folder.check, l)
	defer w.Close()

	w.SetOwnerCheck(func(p string) (bool, error) {
		if p == path && unknown.Load() {
			return false, errNoOwner
		}

		return true, nil
	})

	// Its owner isn't known.
	w.SetRoute(leipzigHolzdorf(t))
	unknown.Store(false)

	// The plan's check passes, the removal's fails, twice.
	folder.set(nil, errDenied)
	w.SetAirports(simAirports())
	folder.set(nil, errDenied)
	w.SetRoute(simNamed())

	_, err := os.Stat(path)
	if err != nil || strings.Count(out.String(), path+" "+failedLog+": owner of") != 1 ||
		strings.Count(out.String(), failedLog) != 1 {
		t.Errorf("removed, or not logged once: %v\n%s", err, out.String())
	}

	if got := w.Ready(); !strings.HasPrefix(got, "GTN: SKYDEMON + ") {
		t.Errorf("ready %q", got)
	}

	if got := warnings(w); len(got) != 0 {
		t.Errorf("warnings %q", got)
	}

	r := simNamed()
	r.ID = "other"
	w.SetRoute(r)

	_, err = os.Stat(path)
	if !os.IsNotExist(err) || strings.Count(out.String(), removedLog) != 1 {
		t.Errorf("not tried again: %v\n%s", err, out.String())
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

package simfixes_test

import (
	"bytes"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"testing/synctest"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/simfixes"
	"github.com/saschagrunert/skydemon-connect/internal/testutil"
)

// vors are n VORs in a row east of 50° N 7° E, named V0 on.
func vors(tb testing.TB, n int) []simfixes.Fix {
	tb.Helper()

	out := make([]simfixes.Fix, n)
	for i := range out {
		out[i] = fix(tb, simfixes.VOR, fmt.Sprintf("V%d", i), 50, 7+0.001*float64(i))
	}

	return out
}

func TestIsWhole(t *testing.T) {
	t.Parallel()

	if simfixes.IsWhole(simfixes.Waypoint, 19999) || !simfixes.IsWhole(simfixes.Waypoint, 20000) ||
		simfixes.IsWhole(simfixes.NDB, 999) || !simfixes.IsWhole(simfixes.NDB, 1000) ||
		!simfixes.IsWhole(simfixes.VOR, 1000) {
		t.Error("whole")
	}
}

// A short list replaces a shorter one only, a whole one any, and is kept
// in its file, which a store started anew reads.
func TestStoreSet(t *testing.T) {
	t.Parallel()

	dir := filepath.Join(t.TempDir(), "fixes")
	l, out := testutil.Logger()
	s := simfixes.NewStore(dir, l)

	changed := s.Changed()

	s.Set(simfixes.VOR, vors(t, 3))

	select {
	case <-changed:
	default:
		t.Error("not told of the change")
	}

	s.Set(simfixes.VOR, vors(t, 2))
	s.Set(simfixes.Kinds, vors(t, 5))

	lists, whole, sims := s.Lists()
	if lists[simfixes.VOR].Len() != 3 || whole || sims {
		t.Fatalf("%d VORs, whole %v, sims %v", lists[simfixes.VOR].Len(), whole, sims)
	}

	s.Set(simfixes.VOR, vors(t, 1001))
	s.Set(simfixes.VOR, vors(t, 999))

	if lists, _, _ = s.Lists(); lists[simfixes.VOR].Len() != 1001 {
		t.Fatalf("%d VORs after a whole list", lists[simfixes.VOR].Len())
	}

	want := "route: 1001 VORs of the sim's kept in " + filepath.Join(dir, "vors.gz") + "\n"
	if out.String() != want {
		t.Errorf("log %q, want %q", out.String(), want)
	}

	again := simfixes.NewStore(dir, l)

	lists, whole, sims = again.Lists()
	if lists[simfixes.VOR].Len() != 1001 || lists[simfixes.Waypoint].Len() != 0 || whole || sims {
		t.Errorf("kept: %d VORs, %d waypoints, whole %v, sims %v", lists[simfixes.VOR].Len(),
			lists[simfixes.Waypoint].Len(), whole, sims)
	}

	// The sim's whole list replaces the one kept, also a shorter one;
	// all of them whole, they are the sim's, not kept ones.
	third := simfixes.NewStore(dir, l)
	third.Lists()
	third.Set(simfixes.VOR, vors(t, 1000))
	third.Set(simfixes.NDB, ndbs(t, 1000))

	lists, whole, sims = third.Lists()
	if lists[simfixes.VOR].Len() != 1000 || whole || sims {
		t.Errorf("%d VORs, want the sim's; whole %v, sims %v", lists[simfixes.VOR].Len(),
			whole, sims)
	}

	// A short list isn't the sim's whole one.
	third.Set(simfixes.Waypoint, []simfixes.Fix{fix(t, simfixes.Waypoint, "W", 40, -100)})

	if _, whole, sims = third.Lists(); whole || sims {
		t.Errorf("short: whole %v, sims %v", whole, sims)
	}

	waypoints := make([]simfixes.Fix, 20000)
	for i := range waypoints {
		waypoints[i] = fix(t, simfixes.Waypoint, "W", 40, -100+0.001*float64(i))
	}

	third.Set(simfixes.Waypoint, waypoints)

	if _, whole, sims = third.Lists(); !whole || !sims {
		t.Errorf("whole %v, sims %v", whole, sims)
	}
}

// ndbs are n NDBs in a row east of 51° N 7° E.
func ndbs(t *testing.T, n int) []simfixes.Fix {
	t.Helper()

	out := make([]simfixes.Fix, n)
	for i := range out {
		out[i] = fix(t, simfixes.NDB, "N", 51, 7+0.001*float64(i))
	}

	return out
}

// Fixes of another kind are left out of a list, and those past the limit.
func TestStoreSetLeavesOut(t *testing.T) {
	t.Parallel()

	s := simfixes.NewStore("", testutil.Log(t))
	s.Set(simfixes.NDB, append(ndbs(t, 2), vors(t, 3)...))

	lists, _, _ := s.Lists()
	if lists[simfixes.NDB].Len() != 2 || lists[simfixes.VOR].Len() != 0 {
		t.Errorf("%d NDBs, %d VORs", lists[simfixes.NDB].Len(), lists[simfixes.VOR].Len())
	}

	simfixes.SetLimit(s, 2)
	s.Set(simfixes.VOR, vors(t, 3))

	if lists, _, _ = s.Lists(); lists[simfixes.VOR].Len() != 2 {
		t.Errorf("%d VORs past the limit", lists[simfixes.VOR].Len())
	}
}

// A list that can't be kept, or a file that can't be read, is logged;
// a missing file isn't.
func TestStoreFileErrors(t *testing.T) {
	t.Parallel()

	file := filepath.Join(t.TempDir(), "file")
	testutil.WriteFile(t, file, "x")

	l, out := testutil.Logger()
	s := simfixes.NewStore(file, l)
	s.Set(simfixes.NDB, ndbs(t, 1000))

	if !strings.Contains(out.String(), "route: the sim's NDBs not kept: ") {
		t.Errorf("log %q", out.String())
	}

	dir := t.TempDir()
	testutil.WriteFile(t, filepath.Join(dir, "waypoints.gz"), "damaged")

	l, out = testutil.Logger()

	lists, whole, _ := simfixes.NewStore(dir, l).Lists()
	if lists[simfixes.Waypoint].Len() != 0 || whole {
		t.Error("read")
	}

	if got := out.String(); !strings.Contains(got, "route: the sim's waypoints kept: ") ||
		strings.Contains(got, "VOR") {
		t.Errorf("log %q", got)
	}

	_, err := os.Stat(filepath.Join(dir, "vors.gz"))
	if !os.IsNotExist(err) {
		t.Error(err)
	}

	// Without a folder, nothing is kept or read.
	l, out = testutil.Logger()
	none := simfixes.NewStore("", l)
	none.Set(simfixes.VOR, vors(t, 1000))

	if lists, _, _ := none.Lists(); lists[simfixes.VOR].Len() != 1000 || out.String() != "" {
		t.Errorf("without a folder: %d, %q", lists[simfixes.VOR].Len(), out.String())
	}
}

// A kept file of fewer fixes than a whole list's, e.g. damaged, names by
// them, but isn't whole.
func TestStoreKeptShort(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()
	l := testutil.Log(t)

	earlier := simfixes.NewStore(dir, l)
	earlier.Set(simfixes.NDB, ndbs(t, 1000))

	waypoints := make([]simfixes.Fix, 20000)
	for i := range waypoints {
		waypoints[i] = fix(t, simfixes.Waypoint, "W", 40, -100+0.001*float64(i))
	}

	earlier.Set(simfixes.Waypoint, waypoints)

	var b bytes.Buffer

	err := simfixes.Write(&b, vors(t, 3))
	if err == nil {
		err = os.WriteFile(filepath.Join(dir, "vors.gz"), b.Bytes(), 0o600)
	}

	if err != nil {
		t.Fatal(err)
	}

	lists, whole, _ := simfixes.NewStore(dir, l).Lists()
	if lists[simfixes.VOR].Len() != 3 || lists[simfixes.NDB].Len() != 1000 || whole {
		t.Errorf("%d VORs, %d NDBs, whole %v", lists[simfixes.VOR].Len(),
			lists[simfixes.NDB].Len(), whole)
	}
}

// A short list doesn't replace one as long.
func TestStoreShortAsLong(t *testing.T) {
	t.Parallel()

	s := simfixes.NewStore("", testutil.Log(t))
	s.Set(simfixes.VOR, vors(t, 2))
	s.Set(simfixes.VOR, []simfixes.Fix{
		fix(t, simfixes.VOR, "XA", 50, 7), fix(t, simfixes.VOR, "XB", 50, 7.1),
	})

	lists, _, _ := s.Lists()
	if got := lists[simfixes.VOR].All(); len(got) != 2 || got[0].Ident() != "V0" {
		t.Errorf("%+v", got)
	}
}

// A list of a session that ended since it came, handed over late, e.g.
// once sorted, counts as kept, not as the next session's, nor does it
// replace that session's own.
func TestStoreSetLate(t *testing.T) {
	t.Parallel()

	s := simfixes.NewStore("", testutil.Log(t))
	ended := s.Session()

	s.Ended()

	s.SetFor(ended, simfixes.VOR, vors(t, 1000))
	s.SetFor(ended, simfixes.NDB, ndbs(t, 1000))
	s.SetFor(ended, simfixes.Waypoint, wholeWaypoints(t))

	lists, whole, sims := s.Lists()
	if lists[simfixes.VOR].Len() != 1000 || !whole || sims {
		t.Fatalf("late: %d VORs, whole %v, sims %v", lists[simfixes.VOR].Len(), whole, sims)
	}

	now := s.Session()
	s.SetFor(now, simfixes.VOR, vors(t, 1001))
	s.SetFor(now, simfixes.NDB, ndbs(t, 1000))
	s.SetFor(now, simfixes.Waypoint, wholeWaypoints(t))

	// Later still.
	s.SetFor(ended, simfixes.VOR, vors(t, 1002))

	lists, whole, sims = s.Lists()
	if lists[simfixes.VOR].Len() != 1001 || !whole || !sims {
		t.Errorf("this session's: %d VORs, whole %v, sims %v", lists[simfixes.VOR].Len(), whole,
			sims)
	}
}

// A kept file that is there but can't be read is read again a minute
// later, logged once, the others not again; one that is none is logged
// and not read again.
func TestStoreFileHeld(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		dir := t.TempDir()
		first := simfixes.NewStore(dir, testutil.Log(t))
		first.Set(simfixes.VOR, vors(t, 1000))
		first.Set(simfixes.NDB, ndbs(t, 1000))

		waypoints := filepath.Join(dir, "waypoints.gz")
		testutil.WriteFile(t, waypoints, "x")

		letGo := testutil.Hold(t, filepath.Join(dir, "vors.gz"))
		l, out := testutil.Logger()
		s := simfixes.NewStore(dir, l)

		for range 3 {
			lists, _, _ := s.Lists()
			if lists[simfixes.VOR].Len() != 0 || lists[simfixes.NDB].Len() != 1000 {
				t.Fatalf("held: %d VORs, %d NDBs", lists[simfixes.VOR].Len(),
					lists[simfixes.NDB].Len())
			}

			time.Sleep(time.Minute)
		}

		letGo()

		lists, _, _ := s.Lists()
		if lists[simfixes.VOR].Len() != 1000 {
			t.Errorf("let go: %d VORs", lists[simfixes.VOR].Len())
		}

		if strings.Count(out.String(), "read again later") != 1 ||
			strings.Count(out.String(), "waypoints kept: ") != 1 {
			t.Errorf("log:\n%s", out)
		}
	})
}

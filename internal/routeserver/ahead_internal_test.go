package routeserver

import (
	"bytes"
	"encoding/json"
	"os"
	"path/filepath"
	"runtime"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/testutil"
)

// The files dated ahead are kept, and read back, maxAhead of them at most,
// with a first sight not known as such, those first, then the last seen;
// unchanged, they aren't written again.
func TestAheadKept(t *testing.T) {
	t.Parallel()

	path := filepath.Join(t.TempDir(), "app", "ahead.json")
	s := New(&Config{Log: testutil.Log(t), AheadFile: path})
	mod := time.Date(2030, 1, 2, 3, 4, 5, 6, time.UTC)

	files := map[string]seenAhead{}

	for i := range maxAhead + 6 {
		seen := mod.Add(-time.Duration(i+1) * time.Minute)
		if i >= maxAhead {
			seen = time.Time{}
		}

		files["r"+strconv.Itoa(i)] = seenAhead{mod: mod, seen: seen, size: 9}
	}

	s.ahead.files = files
	s.keepAhead(ahead{files: map[string]seenAhead{}, looked: true})

	b, err := os.ReadFile(path)

	var records []aheadRecord

	if err == nil {
		err = json.Unmarshal(b, &records)
	}

	if err != nil || len(records) != maxAhead {
		t.Fatalf("%d kept, %v", len(records), err)
	}

	back, unread := s.readAhead(path)
	if len(back) != maxAhead || unread {
		t.Errorf("%d read back, unread %t", len(back), unread)
	}

	for i := maxAhead - 6; i < maxAhead; i++ {
		if _, ok := back["r"+strconv.Itoa(i)]; ok {
			t.Errorf("r%d kept, seen before the others", i)
		}
	}

	for p, f := range back {
		want := files[p]
		if !f.mod.Equal(want.mod) || !f.seen.Equal(want.seen) || f.size != want.size {
			t.Errorf("%s: %+v, want %+v", p, f, want)
		}
	}

	// Unchanged: not written again.
	err = os.Remove(path)
	if err != nil {
		t.Fatal(err)
	}

	s.keepAhead(ahead{files: files, looked: true})

	_, err = os.Stat(path)
	if !os.IsNotExist(err) {
		t.Errorf("written again: %v", err)
	}

	// Too large to be read, also as a valid record: none.
	one := `[{"path":"r","size":9,"mod":1,"seen":0}]`
	padded := []byte(one + strings.Repeat(" ", maxAheadFile+1-len(one)))

	err = os.WriteFile(path, padded, 0o600)
	if err != nil {
		t.Fatal(err)
	}

	if got, unread := s.readAhead(path); len(got) != 0 || unread {
		t.Errorf("too large: %d read, unread %t", len(got), unread)
	}

	err = os.WriteFile(path, padded[:maxAheadFile], 0o600)
	if err != nil {
		t.Fatal(err)
	}

	if got, _ := s.readAhead(path); len(got) != 1 {
		t.Errorf("as large as can be: %d read", len(got))
	}
}

// A record that is there but can't be read at the start, here a link where
// a file is wanted, is logged, and isn't written over by a look that finds
// a file ahead: it lasts for the next start.
func TestAheadUnreadKept(t *testing.T) {
	t.Parallel()

	dir, app := t.TempDir(), t.TempDir()
	record := filepath.Join(app, "record.json")
	path := filepath.Join(app, "ahead.json")
	kept := []byte(`[{"path":"r","size":9,"mod":1,"seen":2}]`)

	err := os.WriteFile(record, kept, 0o600)
	if err == nil {
		err = os.Symlink(record, path)
	}

	if err != nil {
		t.Skip("links can't be made:", err)
	}

	name := "Bonn-Hangelar round.flightplan"
	testutil.CopyFile(t, filepath.Join("..", "flightplan", "testdata", name),
		filepath.Join(dir, name), time.Now().Add(24*time.Hour))

	l, out := testutil.Logger()
	s := New(&Config{Dir: dir, Log: l, AheadFile: path})

	if !s.ahead.unread || !strings.Contains(out.String(), "not written in this run") {
		t.Fatalf("unread %t, log:\n%s", s.ahead.unread, out.String())
	}

	s.newestNamed()

	if len(s.ahead.files) != 1 {
		t.Fatalf("files ahead: %+v", s.ahead.files)
	}

	info, err := os.Lstat(path)
	if err != nil || info.Mode()&os.ModeSymlink == 0 {
		t.Fatalf("written over: %v, %v", info, err)
	}

	b, err := os.ReadFile(record)
	if err != nil || !bytes.Equal(b, kept) {
		t.Errorf("record %q, %v", b, err)
	}
}

// A file dated ahead is another of the same path once its size or time
// changed: seen anew, at its first sight once a look ended, else at a
// time not known, also once its date passed.
// One dated before now counts as saved at its date, one a little ahead
// as saved now, also at a start's first look.
func TestAheadSavedAt(t *testing.T) {
	t.Parallel()

	now := time.Date(2026, 1, 1, 0, 0, 0, 0, time.UTC)
	mod, seen := now.Add(time.Hour), now.Add(-time.Minute)
	files := map[string]seenAhead{
		"r":       {mod: mod, seen: seen, size: 9},
		"unknown": {mod: mod, seen: time.Time{}, size: 9},
		"passed":  {mod: now.Add(-time.Second), seen: time.Time{}, size: 9},
		"known":   {mod: now.Add(-time.Second), seen: seen.Add(-time.Hour), size: 9},
	}
	a := &ahead{files: files, looked: true}

	for _, tc := range []struct {
		name   string
		f      file
		looked bool
		want   time.Time
		kept   bool
	}{
		{"kept", file{path: "r", mod: mod, size: 9}, true, seen, true},
		{"other size", file{path: "r", mod: mod, size: 10}, true, now, true},
		{"other time", file{path: "r", mod: mod.Add(time.Second), size: 9}, true, now, true},
		{"first look", file{path: "s", mod: mod, size: 9}, false, time.Time{}, true},
		{"not known, ahead", file{path: "unknown", mod: mod, size: 9}, true, time.Time{}, true},
		{
			"not known, passed",
			file{path: "passed", mod: now.Add(-time.Second), size: 9},
			true,
			time.Time{},
			true,
		},
		{
			"known, passed",
			file{path: "known", mod: now.Add(-time.Second), size: 9},
			true,
			seen.Add(-time.Hour), true,
		},
		{"before now", file{path: "s", mod: seen, size: 9}, true, seen, false},
		{"a little ahead", file{path: "s", mod: now.Add(aheadTolerance), size: 9}, false, now, true},
		{
			"more ahead",
			file{path: "s", mod: now.Add(aheadTolerance + time.Second), size: 9},
			false,
			time.Time{},
			true,
		},
	} {
		a.looked = tc.looked
		got := map[string]seenAhead{}

		if at := a.savedAt(tc.f, now, got); !at.Equal(tc.want) {
			t.Errorf("%s: %v, want %v", tc.name, at, tc.want)
		}

		if _, kept := got[tc.f.path]; kept != tc.kept {
			t.Errorf("%s: kept %v", tc.name, kept)
		}
	}
}

// A look that can't list the folder leaves the files ahead as they were,
// and one that can't read a folder below keeps those of it: they may
// still be there, and would count as new else.
func TestAheadWalkFails(t *testing.T) {
	t.Parallel()

	mod := time.Now().Add(24 * time.Hour)
	before := map[string]seenAhead{"x": {mod: mod, seen: time.Time{}, size: 1}}
	a := &ahead{files: before, looked: true}

	notFolder := filepath.Join(t.TempDir(), "file")
	testutil.WriteFile(t, notFolder, "x")

	_, err := newest(notFolder, a, time.Now())
	if err == nil || len(a.files) != 1 {
		t.Errorf("%v: %v", err, a.files)
	}

	dir := "routes"
	sub := filepath.Join(dir, "sub")
	a.files = map[string]seenAhead{
		filepath.Join(sub, "a.flightplan"):           before["x"],
		filepath.Join(sub, "deeper", "b.flightplan"): before["x"],
		filepath.Join(dir, "gone.flightplan"):        before["x"],
		filepath.Join(dir, "subway.flightplan"):      before["x"],
	}
	a.keep(map[string]seenAhead{}, []string{sub})

	if len(a.files) != 2 || !a.looked {
		t.Errorf("kept %v", a.files)
	}

	if runtime.GOOS == "windows" || os.Geteuid() == 0 {
		return // needs a folder that can't be listed
	}

	// A walk of a folder with one below that can't be listed.
	routes := t.TempDir()
	locked := filepath.Join(routes, "locked")

	err = os.Mkdir(locked, 0o700)
	if err != nil {
		t.Fatal(err)
	}

	testutil.WriteFile(t, filepath.Join(routes, "x.flightplan"), "x")
	testutil.WriteFile(t, filepath.Join(locked, "y.flightplan"), "y")

	err = os.Chmod(locked, 0o300) // a folder: neither listed nor read
	if err != nil {
		t.Fatal(err)
	}

	t.Cleanup(func() { _ = os.Chmod(locked, 0o700) }) // a folder, as it was

	y := filepath.Join(locked, "y.flightplan")
	a.files = map[string]seenAhead{y: before["x"]}

	_, err = newest(routes, a, time.Now())
	if err != nil || len(a.files) != 1 {
		t.Errorf("%v: %v", err, a.files)
	}
}

// A file dated ahead that a start's first look finds counts as older than
// a route saved after it, also once its date passed: it doesn't become
// the newest then.
func TestAheadPassedStaysOlder(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()
	start := time.Now()
	a := &ahead{files: map[string]seenAhead{}}

	dated := func(name string, mod time.Time) string {
		path := filepath.Join(dir, name)
		testutil.WriteFile(t, path, "x")

		err := os.Chtimes(path, mod, mod)
		if err != nil {
			t.Fatal(err)
		}

		return path
	}

	synced := dated("synced.flightplan", start.Add(3*time.Hour))

	f, err := newest(dir, a, start)
	if err != nil || f.path != synced || !f.saved.IsZero() {
		t.Fatalf("first look: %+v, %v", f, err)
	}

	later := dated("later.flightplan", start.Add(time.Hour))

	for _, now := range []time.Time{start.Add(time.Hour + time.Minute), start.Add(4 * time.Hour)} {
		f, err = newest(dir, a, now)
		if err != nil || f.path != later {
			t.Errorf("at %s: %+v, %v", now.Sub(start), f, err)
		}
	}
}

// A route saved before a start that found the PC's clock behind, dated
// ahead by it, counts as saved at that start once the clock is set right:
// newer than the routes of before, also after the next start, but older
// than one saved since, also while the clock was behind. One dated ahead
// also by the clock set right, of another PC, stays older than any, also
// once its date passed.
func TestAheadClockSetForward(t *testing.T) {
	t.Parallel()

	dir, kept := t.TempDir(), filepath.Join(t.TempDir(), "ahead.json")
	right := time.Now().Truncate(time.Second)
	behind := right.Add(-time.Hour)

	dated := func(name string, mod time.Time) {
		testutil.WriteFileAt(t, filepath.Join(dir, name+".flightplan"), "x", mod)
	}

	dated("before", right.Add(-48*time.Hour))
	dated("mine", right.Add(-10*time.Minute))
	dated("other PC's", right.Add(3*time.Hour))

	l, out := testutil.Logger()
	s := New(&Config{Log: l, AheadFile: kept})

	var elapsed time.Duration

	look := func(s *Server, now time.Time, want string) {
		t.Helper()

		s.ahead.passed = func(time.Time, time.Time) time.Duration { return elapsed }
		was := s.ahead

		f, err := newest(dir, &s.ahead, now)
		s.logAhead(f, was)
		s.keepAhead(was)

		if err != nil || filepath.Base(f.path) != want+".flightplan" {
			t.Errorf("at %s: %+v, %v, want %s", now.Sub(right), f, err, want)
		}
	}

	// Found as it starts: not known when it came.
	look(s, behind, "before")

	elapsed = 5 * time.Minute

	look(s, behind.Add(elapsed), "before")

	// Set right.
	look(s, right.Add(elapsed), "mine")

	if !strings.Contains(out.String(), "mine.flightplan isn't dated ahead any more") {
		t.Errorf("log:\n%s", out)
	}

	elapsed = 4 * time.Hour

	look(s, right.Add(elapsed), "mine")
	look(New(&Config{Log: l, AheadFile: kept}), right.Add(24*time.Hour), "mine")

	dated("since", behind.Add(time.Minute))
	look(s, right.Add(elapsed), "since")
}

// A PC whose clock begins at the same wrong date at each start: a route
// found ahead at the first one, no longer once the clock was set right,
// isn't the newest at the next, over one saved since, by its time then.
func TestAheadClockWrongEachStart(t *testing.T) {
	t.Parallel()

	dir, kept := t.TempDir(), filepath.Join(t.TempDir(), "ahead.json")
	right := time.Now().Truncate(time.Second)
	wrong := right.AddDate(-5, 0, 0)

	var elapsed time.Duration

	start := func(now time.Time) func(now time.Time) string {
		s := New(&Config{Log: testutil.Log(t), AheadFile: kept})
		s.ahead.passed = func(time.Time, time.Time) time.Duration { return elapsed }

		look := func(now time.Time) string {
			was := s.ahead

			f, err := newest(dir, &s.ahead, now)
			if err != nil {
				t.Error(err)
			}

			s.keepAhead(was)

			return filepath.Base(f.path)
		}

		elapsed = 0

		look(now)

		elapsed = time.Minute

		return look
	}

	testutil.WriteFileAt(t, filepath.Join(dir, "old.flightplan"), "x", right.Add(-2*time.Hour))

	if got := start(wrong.Add(10 * time.Minute))(right); got != "old.flightplan" {
		t.Errorf("first start: %s", got)
	}

	testutil.WriteFileAt(t, filepath.Join(dir, "new.flightplan"), "x", right.Add(-time.Hour))

	if got := start(wrong.Add(5 * time.Minute))(right); got != "new.flightplan" {
		t.Errorf("second start: %s", got)
	}

	if got := start(right)(right); got != "new.flightplan" {
		t.Errorf("third start: %s", got)
	}
}

// Started again while the clock is still behind, a route found ahead by
// the start before settles all the same once the clock is set right; one
// dated ahead also by then doesn't, also once its date passed.
func TestAheadRestartedBehind(t *testing.T) {
	t.Parallel()

	dir, kept := t.TempDir(), filepath.Join(t.TempDir(), "ahead.json")
	right := time.Now().Truncate(time.Second)
	behind := right.Add(-time.Hour)

	for name, mod := range map[string]time.Time{
		"before": right.Add(-48 * time.Hour), "mine": right.Add(-10 * time.Minute),
		"other PC's": right.Add(3 * time.Hour),
	} {
		testutil.WriteFileAt(t, filepath.Join(dir, name+".flightplan"), "x", mod)
	}

	var elapsed time.Duration

	start := func() *Server {
		s := New(&Config{Log: testutil.Log(t), AheadFile: kept})
		s.ahead.passed = func(time.Time, time.Time) time.Duration { return elapsed }

		return s
	}

	look := func(s *Server, now time.Time, want string) {
		t.Helper()

		was := s.ahead

		f, err := newest(dir, &s.ahead, now)
		if err != nil || filepath.Base(f.path) != want+".flightplan" {
			t.Errorf("at %s: %+v, %v, want %s", now.Sub(right), f, err, want)
		}

		s.keepAhead(was)
	}

	look(start(), behind, "before")

	again := start()
	look(again, behind.Add(time.Minute), "before")

	elapsed = time.Minute

	look(again, right.Add(elapsed), "mine")
	look(start(), right.Add(24*time.Hour), "mine")
}

// Without the clock set, a file dated ahead that a start's first look
// found isn't known for long, by the monotonic clock of time.Now.
func TestAheadSettled(t *testing.T) {
	t.Parallel()

	now := time.Now()
	a := &ahead{passed: passed}
	was := seenAhead{mod: now.Add(time.Hour), found: now, size: 1}

	for _, d := range []time.Duration{time.Minute, 2 * time.Hour} {
		if got := a.settled(was, now.Add(d)); !got.seen.IsZero() {
			t.Errorf("after %s: %+v", d, got)
		}
	}
}

// Even when the same file stays newest, setting the clock forward
// updates the save time the plugins receive.
func TestAheadServedAfterClockSet(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()
	now := time.Now()
	then := now.Add(-time.Hour)
	name := "Bonn-Hangelar round.flightplan"
	testutil.CopyFile(t, filepath.Join("..", "flightplan", "testdata", name),
		filepath.Join(dir, name), now.Add(-10*time.Minute))
	s := New(&Config{Dir: dir, Log: testutil.Log(t)})
	s.now = func() time.Time { return then }
	s.ahead.passed = func(time.Time, time.Time) time.Duration { return time.Minute }

	got, _ := s.newestNamed()
	if got.SavedAt != 0 {
		t.Fatal(got.SavedAt)
	}

	s.now = func() time.Time { return now }

	got, _ = s.newestNamed()
	if got.SavedAt != then.UnixMilli() {
		t.Errorf("got %d want %d", got.SavedAt, then.UnixMilli())
	}
}

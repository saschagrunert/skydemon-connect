package routeserver

import (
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

	back := s.readAhead(path)
	if len(back) != maxAhead {
		t.Errorf("%d read back", len(back))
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

	if got := s.readAhead(path); len(got) != 0 {
		t.Errorf("too large: %d read", len(got))
	}

	err = os.WriteFile(path, padded[:maxAheadFile], 0o600)
	if err != nil {
		t.Fatal(err)
	}

	if got := s.readAhead(path); len(got) != 1 {
		t.Errorf("as large as can be: %d read", len(got))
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

	err = os.Chmod(locked, 0o300) //nolint:gosec // a folder: neither listed nor read
	if err != nil {
		t.Fatal(err)
	}

	t.Cleanup(func() { _ = os.Chmod(locked, 0o700) }) //nolint:gosec // a folder, as it was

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

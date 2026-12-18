package fileio

import (
	"os"
	"path/filepath"
	"slices"
	"testing"
	"time"
)

// A new file of Write's of the name written is removed once it is old,
// one of another name only once that is written, and each folder is
// listed once: what is left over after, or isn't a new file of Write's,
// e.g. of another program, stays.
func TestSweep(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()
	now := time.Date(2026, 12, 18, 12, 0, 0, 0, time.UTC)
	old, recent := now.Add(-2*time.Hour), now.Add(-time.Minute)
	s := newSweeper(time.Hour, func() time.Time { return now })

	put := func(name string, modified time.Time) {
		t.Helper()

		path := filepath.Join(dir, name)

		err := os.WriteFile(path, nil, 0o600)
		if err == nil {
			err = os.Chtimes(path, modified, modified)
		}

		if err != nil {
			t.Fatal(err)
		}
	}

	for name, modified := range map[string]time.Time{
		"ahead.json.123.tmp":         old,
		"ahead.json.4294967295.tmp":  old,
		"ahead.json.456.tmp":         recent,
		"ahead.json.12345678901.tmp": old,
		"ahead.json.x1.tmp":          old,
		"ahead.json.tmp":             old,
		"ahead.json":                 old,
		"exe.xml.789.tmp":            old,
		".1.tmp":                     old,
	} {
		put(name, modified)
	}

	err := os.Mkdir(filepath.Join(dir, "ahead.json.5.tmp"), 0o700)
	if err == nil {
		err = os.Chtimes(filepath.Join(dir, "ahead.json.5.tmp"), old, old)
	}

	if err != nil {
		t.Fatal(err)
	}

	s.sweep(filepath.Join(dir, "ahead.json"))

	// Left over after the folder was listed: not seen until the next
	// start.
	put("ahead.json.999.tmp", old)
	s.sweep(filepath.Join(dir, "ahead.json"))

	want := []string{
		".1.tmp", "ahead.json", "ahead.json.12345678901.tmp", "ahead.json.456.tmp",
		"ahead.json.5.tmp", "ahead.json.999.tmp", "ahead.json.tmp", "ahead.json.x1.tmp",
		"exe.xml.789.tmp",
	}
	if got := names(t, dir); !slices.Equal(got, want) {
		t.Errorf("after ahead.json: %q, want %q", got, want)
	}

	s.sweep(filepath.Join(dir, "exe.xml"))

	want = slices.DeleteFunc(want, func(name string) bool { return name == "exe.xml.789.tmp" })
	if got := names(t, dir); !slices.Equal(got, want) {
		t.Errorf("after exe.xml: %q, want %q", got, want)
	}

	// A folder that isn't there has nothing left over.
	s.sweep(filepath.Join(dir, "gone", "x"))
}

// A path without a folder is of the folder the app runs in, which is
// listed and swept as any other. Not in parallel: t.Chdir changes the
// process's folder.
func TestSweepRelative(t *testing.T) {
	dir := t.TempDir()
	old := time.Now().Add(-2 * time.Hour)

	path := filepath.Join(dir, "ahead.json.123.tmp")

	err := os.WriteFile(path, nil, 0o600)
	if err == nil {
		err = os.Chtimes(path, old, old)
	}

	if err != nil {
		t.Fatal(err)
	}

	t.Chdir(dir)
	newSweeper(time.Hour, time.Now).sweep("ahead.json")

	if got := names(t, dir); len(got) != 0 {
		t.Errorf("left %q", got)
	}
}

// Write removes a new file of its own left over beside the file, e.g. by
// a crash, also one of WriteNew's.
func TestWriteSweeps(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()
	old := time.Now().Add(-2 * leftoverAge)

	for _, name := range []string{"exe.xml.1.tmp", "route.pln.2.tmp"} {
		path := filepath.Join(dir, name)

		err := os.WriteFile(path, nil, 0o600)
		if err == nil {
			err = os.Chtimes(path, old, old)
		}

		if err != nil {
			t.Fatal(err)
		}
	}

	err := Write(filepath.Join(dir, "exe.xml"), []byte("x"))
	if err == nil {
		err = WriteNew(filepath.Join(dir, "route.pln"), []byte("x"))
	}

	if err != nil {
		t.Fatal(err)
	}

	if got := names(t, dir); !slices.Equal(got, []string{"exe.xml", "route.pln"}) {
		t.Errorf("files %q", got)
	}
}

// A Held folder's writes remove their own new files left over too, e.g.
// the GTN's, as Write's do; a recent one, or one of another name, stays.
func TestHeldSweeps(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()
	old := time.Now().Add(-2 * leftoverAge)

	for _, name := range []string{
		"SKYDEMON.gfp.1.tmp", "user.wpt.2.tmp", "user.wpt.3.tmp", "other.gfp.4.tmp",
	} {
		path := filepath.Join(dir, name)

		err := os.WriteFile(path, nil, 0o600)
		if err == nil && name != "user.wpt.3.tmp" {
			err = os.Chtimes(path, old, old)
		}

		if err != nil {
			t.Fatal(err)
		}
	}

	h, err := Hold(dir)
	if err != nil {
		t.Fatal(err)
	}

	err = h.WriteOnce("SKYDEMON.gfp", []byte("x"))
	if err == nil {
		err = h.WriteNew("user.wpt", []byte("x"))
	}

	h.Release()

	if err != nil {
		t.Fatal(err)
	}

	want := []string{"SKYDEMON.gfp", "other.gfp.4.tmp", "user.wpt", "user.wpt.3.tmp"}
	if got := names(t, dir); !slices.Equal(got, want) {
		t.Errorf("files %q, want %q", got, want)
	}
}

// tempOf names the file a new file of Write's is of, and no other.
func TestTempOf(t *testing.T) {
	t.Parallel()

	for tmp, want := range map[string]string{
		"AT.bin.gz.123.tmp":       "AT.bin.gz",
		"exe.xml.4294967295.tmp":  "exe.xml",
		"Route (2).pln.0.tmp":     "Route (2).pln",
		"exe.xml.42949672950.tmp": "",
		"exe.xml.12a.tmp":         "",
		"exe.xml..tmp":            "",
		"exe.xml.tmp":             "",
		".1.tmp":                  "",
		"exe.xml.1.tmp.bak":       "",
		"~WRL0001.tmp":            "",
		"exe.xml.-1.tmp":          "",
		"exe.xml.١٢.tmp":          "",
	} {
		got, ok := tempOf(tmp)
		if got != want || ok != (want != "") {
			t.Errorf("%s: %q, %v, want %q", tmp, got, ok, want)
		}
	}
}

// names is the names of the files in dir, sorted.
func names(t *testing.T, dir string) []string {
	t.Helper()

	entries, err := os.ReadDir(dir)
	if err != nil {
		t.Fatal(err)
	}

	got := make([]string, 0, len(entries))
	for _, entry := range entries {
		got = append(got, entry.Name())
	}

	return got
}

package update

import (
	"errors"
	"io/fs"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/testutil"
)

// write writes files, name to content, into dir.
func write(t *testing.T, dir string, files map[string]string) {
	t.Helper()

	for name, body := range files {
		p := zipPath(dir, name)

		err := os.MkdirAll(filepath.Dir(p), 0o700)
		if err == nil {
			err = os.WriteFile(p, []byte(body), 0o600)
		}

		if err != nil {
			t.Fatal(err)
		}
	}
}

// contents are the files in dir, by their names with forward slashes,
// but for those in StagingName and the journal.
func contents(t *testing.T, dir string) map[string]string {
	t.Helper()

	out := map[string]string{}

	err := filepath.WalkDir(dir, func(p string, d fs.DirEntry, err error) error {
		switch {
		case err != nil:
			return err
		case d.IsDir() && d.Name() == StagingName:
			return filepath.SkipDir
		case d.IsDir() || d.Name() == JournalName:
			return nil
		}

		b, err := os.ReadFile(p) //nolint:gosec // a test's own folder
		if err != nil {
			return err
		}

		rel, _ := filepath.Rel(dir, p)
		out[filepath.ToSlash(rel)] = string(b)

		return nil
	})
	if err != nil {
		t.Fatal(err)
	}

	return out
}

// installed is an app's folder as the old version left it, with a file
// of the pilot's own, and the folder staging with the new version's.
func installed(t *testing.T) (string, string, []string) {
	t.Helper()

	dir := t.TempDir()
	write(t, dir, map[string]string{
		ExeName: "old exe", DLLName: "old dll", "README.md": "old readme",
		"SkyDemonConnect.log": "the log", "notes.txt": "mine",
		"SimConnect.dll.old": "stale",
	})

	staging := filepath.Join(dir, StagingName)
	write(t, staging, map[string]string{
		ExeName: "new exe", DLLName: "new dll", "README.md": "new readme",
		"docs/reference.md": "new reference",
	})

	return dir, staging, stagedFiles()
}

// stagedFiles are the files installed stages.
func stagedFiles() []string { return []string{"README.md", DLLName, ExeName, "docs/reference.md"} }

// The new files go in, the old ones kept with .old until the new version
// runs, then deleted; the pilot's own files and the log stay.
func TestSwap(t *testing.T) {
	t.Parallel()

	dir, staging, files := installed(t)
	j := &Journal{From: "v1.0.0", To: "v1.1.0", Channel: "releases"}

	err := swapUnchecked(dir, staging, files, j)
	if err != nil {
		t.Fatal(err)
	}

	_, err = os.Stat(staging)
	if !errors.Is(err, fs.ErrNotExist) {
		t.Errorf("staging left: %v", err)
	}

	want := map[string]string{
		ExeName: "new exe", DLLName: "new dll", "README.md": "new readme",
		"docs/reference.md": "new reference", "SkyDemonConnect.log": "the log",
		"notes.txt": "mine", ExeName + OldExt: "old exe", DLLName + OldExt: "old dll",
		"README.md" + OldExt: "old readme",
	}

	got := contents(t, dir)
	if !mapsEqual(got, want) {
		t.Errorf("after the swap:\n%v\nwant\n%v", got, want)
	}

	saved, err := ReadJournal(dir)
	if err != nil || saved.State != Pending || saved.To != "v1.1.0" ||
		!slices.Equal(saved.Replaced, []string{"README.md", DLLName, ExeName}) ||
		!slices.Equal(saved.Added, []string{"docs/reference.md"}) {
		t.Errorf("journal %+v %v", saved, err)
	}

	err = cleanup(dir, saved, osOps())
	if err != nil {
		t.Fatal(err)
	}

	got = contents(t, dir)
	for name := range got {
		if strings.HasSuffix(name, OldExt) {
			t.Errorf("%s left", name)
		}
	}
}

// restore puts the old files back and removes those added, also when
// run again, or for a swap that only got halfway.
func TestRestore(t *testing.T) {
	t.Parallel()

	dir, staging, files := installed(t)
	before := contents(t, dir)
	delete(before, DLLName+OldExt)

	j := &Journal{From: "v1.0.0", To: "v1.1.0"}

	err := swapUnchecked(dir, staging, files, j)
	if err != nil {
		t.Fatal(err)
	}

	for range 2 {
		err = restore(dir, j, osOps())
		if err != nil {
			t.Fatal(err)
		}

		got := contents(t, dir)
		if !mapsEqual(got, before) {
			t.Errorf("restored:\n%v\nwant\n%v", got, before)
		}
	}
}

// failingOps are os's operations, but for the renames to a file whose
// name is fail, but from one ending in OldExt, which fail every time, as
// of a file held; renames lists the renames tried, by the names they go
// to.
func failingOps(fail string, renames *[]string) ops {
	fops := osOps()
	fops.rename = func(from, dst string) error {
		*renames = append(*renames, filepath.Base(dst))

		if filepath.Base(dst) == fail && !strings.HasSuffix(from, OldExt) {
			return fs.ErrPermission
		}

		return os.Rename(from, dst)
	}
	fops.sleep = func(time.Duration) {}

	return fops
}

// A rename refused a few times, e.g. as a virus scanner checks the new
// exe, is tried again, and the swap goes through.
func TestSwapRetries(t *testing.T) {
	t.Parallel()

	dir, staging, files := installed(t)

	var slept time.Duration

	refused := map[string]int{}

	fops := osOps()
	fops.rename = func(from, dst string) error {
		// The exe's move aside, and the new one's in.
		if name := filepath.Base(dst); strings.HasPrefix(name, ExeName) &&
			refused[name] < renameTries-1 {
			refused[name]++

			return fs.ErrPermission
		}

		return os.Rename(from, dst)
	}
	fops.sleep = func(d time.Duration) { slept += d }

	// The new exe's move in, as SkyDemonConnect.exe.new, the old one's
	// aside, and the new one's into place.
	err := swap(dir, staging, files, &Journal{}, fops)
	if err != nil || testutil.ReadFile(t, dir, ExeName) != "new exe" ||
		testutil.ReadFile(t, dir, ExeName+OldExt) != "old exe" ||
		slept != 3*(renameTries-1)*renameWait {
		t.Errorf("%v, slept %v", err, slept)
	}
}

// A swap that fails halfway, e.g. as a virus scanner holds a file, puts
// back what it moved, and the journal says it failed, to be tried again
// later.
func TestSwapFails(t *testing.T) {
	t.Parallel()

	for _, fail := range []string{"README.md", DLLName + OldExt, ExeName, "reference.md"} {
		dir, staging, files := installed(t)
		before := contents(t, dir)
		delete(before, DLLName+OldExt)

		var renames []string

		err := swap(dir, staging, files, &Journal{}, failingOps(fail, &renames))
		if !errors.Is(err, fs.ErrPermission) {
			t.Errorf("%s: %v", fail, err)
		}

		got := contents(t, dir)
		if !mapsEqual(got, before) {
			t.Errorf("%s: after a failed swap:\n%v\nwant\n%v", fail, got, before)
		}

		j, err := ReadJournal(dir)
		if err != nil || j.State != Failed || !j.Retry || j.Tries != 1 || j.At.IsZero() {
			t.Errorf("%s: journal %+v %v", fail, j, err)
		}
	}
}

// A swap whose undo fails too leaves the journal Restoring, with the old
// files kept; another swap then doesn't start, nor delete them, until
// restore put them back.
func TestSwapUndoFails(t *testing.T) {
	t.Parallel()

	dir, staging, files := installed(t)

	fops := osOps()
	fops.rename = func(from, dst string) error {
		// The exe can't be moved in, nor back.
		if filepath.Base(dst) == ExeName {
			return fs.ErrPermission
		}

		return os.Rename(from, dst)
	}
	fops.sleep = func(time.Duration) {}

	j := &Journal{From: "v1.0.0", To: "v1.1.0"}

	err := swap(dir, staging, files, j, fops)
	if !errors.Is(err, fs.ErrPermission) || j.State != Restoring {
		t.Fatalf("%v %+v", err, j)
	}

	saved, err := ReadJournal(dir)
	if err != nil || saved.State != Restoring ||
		testutil.ReadFile(t, dir, ExeName+OldExt) != "old exe" {
		t.Fatalf("journal %+v %v", saved, err)
	}

	write(t, staging, map[string]string{ExeName: "newer exe"})

	err = swapUnchecked(dir, staging, []string{ExeName}, &Journal{From: "v1.0.0", To: "v1.2.0"})
	if !errors.Is(err, ErrUnfinished) || testutil.ReadFile(t, dir, ExeName+OldExt) != "old exe" {
		t.Errorf("swapped over an unfinished one: %v", err)
	}

	err = restore(dir, saved, osOps())
	if err != nil || testutil.ReadFile(t, dir, ExeName) != "old exe" ||
		testutil.ReadFile(t, dir, DLLName) != "old dll" ||
		testutil.ReadFile(t, dir, "README.md") != "old readme" {
		t.Errorf("restored: %v", err)
	}
}

// No update is swapped in over one swapped in and not confirmed, nor
// over a journal that can't be read; one confirmed or failed is
// replaced.
func TestSwapRefuses(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		journal string
		want    error
	}{
		{`{"state": "pending"}`, ErrUnfinished},
		{`{"state": "restoring"}`, ErrUnfinished},
		{`{"state": "provisional"}`, ErrUnfinished},
		{`{"state": "done"}`, nil},
		{`{`, errJournal},
		{`{"state": "failed"}`, nil},
		{`{"state": "confirmed"}`, nil},
	} {
		dir, staging, files := installed(t)
		write(t, dir, map[string]string{JournalName: tc.journal})

		err := swapUnchecked(dir, staging, files, &Journal{From: "v1.0.0", To: "v1.1.0"})
		if !errors.Is(err, tc.want) ||
			(tc.want != nil) != (testutil.ReadFile(t, dir, ExeName) == "old exe") {
			t.Errorf("%s: %v, exe %q", tc.journal, err, testutil.ReadFile(t, dir, ExeName))
		}
	}
}

// The journal of an update is marked done by its own cleanup only, not
// one of an update after it, and keeps the files of the version
// installed.
func TestFinish(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()
	confirmed := &Journal{
		From: "v1.0.0", To: "v1.1.0", State: Confirmed, Replaced: []string{ExeName},
		Files: []string{DLLName, ExeName}, Told: true,
	}

	for _, now := range []*Journal{
		{From: "v1.1.0", To: "v1.2.0", State: Pending},
		{From: "v1.0.0", To: "v1.1.0", State: Pending},
		{From: "v0.9.0", To: "v1.1.0", State: Confirmed},
	} {
		err := WriteJournal(dir, now)
		if err == nil {
			err = finish(dir, confirmed, osOps())
		}

		read, readErr := ReadJournal(dir)
		if err != nil || readErr != nil || read.State != now.State || read.From != now.From {
			t.Errorf("%+v: %v %+v %v", now, err, read, readErr)
		}
	}

	err := WriteJournal(dir, confirmed)
	if err == nil {
		err = finish(dir, confirmed, osOps())
	}

	read, readErr := ReadJournal(dir)
	if err != nil || readErr != nil || read.State != Done || read.Replaced != nil ||
		!slices.Equal(read.installed("v1.1.0"), confirmed.Files) || !read.Told {
		t.Errorf("its own: %v %+v %v", err, read, readErr)
	}

	err = os.Remove(filepath.Join(dir, JournalName))
	if err == nil {
		err = finish(dir, confirmed, osOps())
	}

	if err != nil {
		t.Errorf("none: %v", err)
	}
}

// The exe goes last: a new exe means all files are new.
func TestSwapExeLast(t *testing.T) {
	t.Parallel()

	dir, staging, files := installed(t)

	var renames []string

	err := swap(dir, staging, files, &Journal{}, failingOps("", &renames))
	if err != nil || len(renames) != 11 || !slices.Equal(renames[len(renames)-3:],
		[]string{ExeName + NewExt, ExeName + OldExt, ExeName}) {
		t.Errorf("%q %v", renames, err)
	}
}

// A file of the zip where the folder has a folder isn't swapped, and
// the version not tried again.
func TestSwapFolder(t *testing.T) {
	t.Parallel()

	dir, staging, files := installed(t)

	err := os.MkdirAll(filepath.Join(dir, "docs", "reference.md"), 0o700)
	if err == nil {
		err = swapUnchecked(dir, staging, files, &Journal{})
	}

	if !errors.Is(err, ErrBadZip) {
		t.Errorf("%v", err)
	}

	j, err := ReadJournal(dir)
	if err != nil || j.State != Failed || testutil.ReadFile(t, dir, ExeName) != "old exe" {
		t.Errorf("journal %+v %v", j, err)
	}
}

// A journal that names a file outside the folder isn't taken.
func TestReadJournal(t *testing.T) {
	t.Parallel()

	for _, body := range []string{
		`{"replaced": ["../x"]}`, `{"added": ["C:/Windows/x"]}`, `{"added": ["a\\..\\..\\x"]}`,
		`{"removed": ["../x"]}`, `{"dirs": ["/x"]}`, `{"files": ["../x"]}`, `{"was": ["..\\x"]}`,
		`{`, strings.Repeat(" ", maxJournal+1),
	} {
		dir := t.TempDir()
		write(t, dir, map[string]string{JournalName: body})

		_, err := ReadJournal(dir)
		if err == nil {
			t.Errorf("%.40s: taken", body)
		}
	}

	dir := t.TempDir()

	_, err := ReadJournal(dir)
	if !errors.Is(err, fs.ErrNotExist) {
		t.Errorf("none: %v", err)
	}
}

// mapsEqual reports whether a and b hold the same.
func mapsEqual(a, b map[string]string) bool {
	if len(a) != len(b) {
		return false
	}

	for k, v := range a {
		if w, ok := b[k]; !ok || w != v {
			return false
		}
	}

	return true
}

// A file missing from the staging folder isn't waited for.
func TestSwapMissingNotRetried(t *testing.T) {
	t.Parallel()

	dir, staging, files := installed(t)

	err := os.Remove(filepath.Join(staging, ExeName))
	if err != nil {
		t.Fatal(err)
	}

	var slept time.Duration

	fops := osOps()
	fops.sleep = func(d time.Duration) { slept += d }

	err = swap(dir, staging, files, &Journal{}, fops)
	if !errors.Is(err, fs.ErrNotExist) || slept != 0 ||
		testutil.ReadFile(t, dir, ExeName) != "old exe" {
		t.Errorf("%v, slept %v", err, slept)
	}
}

// A swap cut short after moving the old exe aside, the new one still
// beside it, whose old exe a virus scanner holds through every try of
// the rollback, leaves the new exe in place rather than none.
func TestRestoreOldHeld(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()
	exe := filepath.Join(dir, ExeName)
	write(t, dir, map[string]string{ExeName + OldExt: "old exe", ExeName + NewExt: "new exe"})

	fops := osOps()
	fops.sleep = func(time.Duration) {}
	fops.rename = func(from, dst string) error {
		if from == exe+OldExt {
			return fs.ErrPermission
		}

		return os.Rename(from, dst)
	}

	err := restore(dir, &Journal{From: "v1", To: "v2", State: Pending, Replaced: []string{ExeName}},
		fops)
	if err == nil || testutil.ReadFile(t, dir, ExeName) != "new exe" ||
		testutil.ReadFile(t, dir, ExeName+OldExt) != "old exe" {
		t.Errorf("%v", err)
	}
}

// swapUnchecked swaps in files of staging into dir, see swap, without
// SwapStaged's check: for the tests of a file taken after the check, as
// by a virus scanner during the swap.
func swapUnchecked(dir, staging string, files []string, j *Journal) error {
	return swapHeld(dir, staging, files, j, nil)
}

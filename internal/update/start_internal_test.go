package update

import (
	"context"
	"errors"
	"io/fs"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"testing/synctest"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/testutil"
)

// installer is the owner of a pending journal in the tests.
func installer() Owner { return Owner{PID: 4242, Started: 133} }

// alive is whether only installer runs.
func alive(o Owner) bool { return o == installer() }

// swapped is an app's folder with the update from v1.0.0 to v1.1.0
// swapped in, by installer.
func swapped(t *testing.T) string {
	t.Helper()

	dir, staging, files := installed(t)

	err := swapUnchecked(dir, staging, files,
		&Journal{From: "v1.0.0", To: "v1.1.0", Installer: installer()})
	if err != nil {
		t.Fatal(err)
	}

	return dir
}

// While the copy that swapped the update in runs, it is its own: a copy
// of the old version, which waited for the single-instance mutex, ends
// for the new one, rather than take the update for one cut short; the
// new version confirms it. Once the installer ended, it was cut short.
func TestRecoverInstalling(t *testing.T) {
	t.Parallel()

	dir := swapped(t)

	for _, self := range []string{"v1.0.0", "v0.9.0"} {
		j, did, err := Recover(dir, self, alive)
		if err != nil || did != Installing || j.State != Pending ||
			testutil.ReadFile(t, dir, ExeName) != "new exe" {
			t.Errorf("%s: %+v %v %v", self, j, did, err)
		}
	}

	j, did, err := Recover(dir, "v1.1.0", alive)
	if err != nil || did != Nothing || j.State != Pending || j.Starts != 0 {
		t.Errorf("new: %+v %v %v", j, did, err)
	}

	// Ended, it was cut short: tried again later, not skipped for good.
	j, did, err = Recover(dir, "v1.0.0", func(Owner) bool { return false })
	if err != nil || did != Restored || j.State != Failed || !j.Retry || !j.Cut ||
		testutil.ReadFile(t, dir, ExeName) != "old exe" {
		t.Errorf("ended: %+v %v %v", j, did, err)
	}
}

// -finish-update confirms the update for now, which the old copy takes
// as confirmed; the first start that gets as far as its tray confirms
// it; starts that don't count, and after maxStarts of them the old
// files come back, the new version handing over to the old one.
func TestRecoverProvisional(t *testing.T) {
	t.Parallel()

	dir := swapped(t)

	_, err := ConfirmFinish(dir, "v1.0.0")
	if !errors.Is(err, ErrUnfinished) {
		t.Errorf("of another version: %v", err)
	}

	j, err := ConfirmFinish(dir, "v1.1.0")
	if err != nil || j.State != Provisional || !Ran(dir, "v1.1.0") || Ran(dir, "v1.2.0") ||
		!Unfinished(dir) {
		t.Fatalf("finish: %+v %v", j, err)
	}

	// The old copy's undo, after it gave up waiting, leaves it.
	err = restore(dir, &Journal{From: "v1.0.0", To: "v1.1.0", State: Pending}, osOps())
	if !errors.Is(err, ErrConfirmed) {
		t.Errorf("undone: %v", err)
	}

	for start := 1; start <= maxStarts; start++ {
		j, did, err := Recover(dir, "v1.1.0", alive)
		if err != nil || did != Nothing || j.State != Provisional || j.Starts != start {
			t.Fatalf("start %d: %+v %v %v", start, j, did, err)
		}
	}

	j, did, err := Recover(dir, "v1.1.0", alive)
	if err != nil || did != HandOver || j.State != Failed ||
		testutil.ReadFile(t, dir, ExeName) != "old exe" {
		t.Errorf("crashed starts: %+v %v %v", j, did, err)
	}

	// One that gets as far as its tray confirms it.
	dir = swapped(t)

	_, err = ConfirmFinish(dir, "v1.1.0")
	if err == nil {
		_, _, err = Recover(dir, "v1.1.0", alive)
	}

	if err != nil {
		t.Fatal(err)
	}

	j, told, err := Started(dir, "v1.1.0")
	if err != nil || told != Updated || j.State != Confirmed || !j.Told {
		t.Errorf("started: %+v %v %v", j, told, err)
	}
}

// A start tells once how the update ended: updated, by the new version;
// not run, or not swapped in yet, by either.
func TestStarted(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		journal Journal
		self    string
		want    StartOutcome
	}{
		{Journal{From: "v1.0.0", To: "v1.1.0", State: Pending}, "v1.1.0", Updated},
		{Journal{From: "v1.0.0", To: "v1.1.0", State: Confirmed}, "v1.1.0", Updated},
		{Journal{From: "v1.0.0", To: "v1.1.0", State: Done}, "v1.1.0", Updated},
		{Journal{From: "v1.0.0", To: "v1.1.0", State: Failed}, "v1.0.0", NotRun},
		{Journal{From: "v1.0.0", To: "v1.1.0", State: Failed}, "v1.1.0", NotRun},
		{Journal{From: "v1.0.0", To: "v1.1.0", State: Failed, Retry: true}, "v1.0.0", NotSwapped},
		{Journal{From: "v1.0.0", To: "v1.1.0", State: Failed}, "v0.9.0", NothingToTell},
		{Journal{From: "v1.0.0", To: "v1.1.0", State: Pending}, "v1.0.0", NothingToTell},
		{Journal{From: "v1.0.0", To: "v1.1.0", State: Confirmed, Told: true}, "v1.1.0", NothingToTell},
	} {
		dir := t.TempDir()

		err := WriteJournal(dir, &tc.journal)
		if err != nil {
			t.Fatal(err)
		}

		_, got, err := Started(dir, tc.self)
		if err != nil || got != tc.want {
			t.Errorf("%+v of %s: %v %v", tc.journal, tc.self, got, err)
		}

		_, again, err := Started(dir, tc.self)
		if err != nil || again != NothingToTell {
			t.Errorf("%+v of %s: told twice: %v %v", tc.journal, tc.self, again, err)
		}
	}

	_, did, err := Started(t.TempDir(), "v1.0.0")
	if !errors.Is(err, fs.ErrNotExist) || did != NothingToTell {
		t.Errorf("none: %v %v", did, err)
	}
}

// A version whose new version didn't run is skipped until a newer one
// comes; one that couldn't be swapped in is tried again after an hour,
// then two, then four, and then no more, at once where it was tried at a
// time ahead of the clock now.
func TestSkip(t *testing.T) {
	t.Parallel()

	last := time.Date(2026, 12, 2, 10, 0, 0, 0, time.UTC)

	for _, tc := range []struct {
		journal *Journal
		now     time.Time
		want    string
	}{
		{nil, last, ""},
		{&Journal{To: "v1.1.0", State: Confirmed}, last, ""},
		{&Journal{To: "v1.1.0", State: Failed}, last.Add(1000 * time.Hour), "v1.1.0"},
		{&Journal{To: "v1.1.0", State: Failed, Retry: true, Tries: 1, At: last}, last, "v1.1.0"},
		{
			&Journal{To: "v1.1.0", State: Failed, Retry: true, Tries: 1, At: last},
			last.Add(time.Hour), "",
		},
		{
			&Journal{To: "v1.1.0", State: Failed, Retry: true, Tries: 3, At: last},
			last.Add(3 * time.Hour), "v1.1.0",
		},
		{
			&Journal{To: "v1.1.0", State: Failed, Retry: true, Tries: 3, At: last},
			last.Add(4 * time.Hour), "",
		},
		{
			&Journal{To: "v1.1.0", State: Failed, Retry: true, Tries: maxTries, At: last},
			last.Add(1000 * time.Hour), "v1.1.0",
		},
		// Tried as the clock was a month ahead, set right since.
		{
			&Journal{To: "v1.1.0", State: Failed, Retry: true, Tries: 1, At: last.Add(720 * time.Hour)},
			last, "",
		},
		{
			&Journal{To: "v1.1.0", State: Failed, Retry: true, Tries: maxTries, At: last.Add(720 * time.Hour)},
			last, "v1.1.0",
		},
	} {
		if got, why := tc.journal.Skip(tc.now); got != tc.want || (got != "") != (why != "") {
			t.Errorf("%+v at %v: %q %q", tc.journal, tc.now, got, why)
		}
	}
}

// Each swap of the same version that fails counts, also when nothing
// could be moved, which keeps no version from being tried again for
// good.
func TestSwapTries(t *testing.T) {
	t.Parallel()

	dir, staging, files := installed(t)

	for try := 1; try <= 2; try++ {
		var renames []string

		restage(t, staging)

		j := &Journal{From: "v1.0.0", To: "v1.1.0"}

		err := swap(dir, staging, files, j, failingOps(ExeName, &renames))
		if !errors.Is(err, fs.ErrPermission) || j.State != Failed || !j.Retry || j.Tries != try {
			t.Errorf("try %d: %v %+v", try, err, j)
		}
	}

	// A folder where a file goes: nothing moved.
	restage(t, staging)
	write(t, dir, map[string]string{"docs/reference.md/x": "x"})

	j := &Journal{From: "v1.0.0", To: "v1.1.0"}

	err := swapUnchecked(dir, staging, files, j)
	if !errors.Is(err, ErrBadZip) || j.State != Failed || !j.Retry || j.Tries != 3 {
		t.Errorf("nothing moved: %v %+v", err, j)
	}
}

// A file Go reports as irregular, as a OneDrive file, which is a reparse
// point, is replaced; a folder or a link isn't.
func TestPlanIrregular(t *testing.T) {
	t.Parallel()

	for mode, ok := range map[fs.FileMode]bool{
		0: true, fs.ModeIrregular: true, fs.ModeDir: false, fs.ModeSymlink: false,
	} {
		fops := osOps()
		fops.lstat = func(name string) (fs.FileInfo, error) {
			return fakeInfo{name: filepath.Base(name), mode: mode}, nil
		}

		j := &Journal{}

		err := plan(t.TempDir(), []string{ExeName}, j, fops)
		if (err == nil) != ok || (ok && !slices.Equal(j.Replaced, []string{ExeName})) {
			t.Errorf("%v: %v %+v", mode, err, j)
		}
	}
}

// fakeInfo is a file's info of a name and a mode.
type fakeInfo struct {
	fs.FileInfo

	name string
	mode fs.FileMode
}

func (f fakeInfo) Name() string      { return f.name }
func (f fakeInfo) Mode() fs.FileMode { return f.mode }
func (f fakeInfo) IsDir() bool       { return f.mode.IsDir() }

// A file of the version before that the newer zip drops goes with the
// old files, and comes back with them; the folders made for added files
// go when the update is undone, and those the dropped files leave empty
// once it is done.
func TestSwapDropped(t *testing.T) {
	t.Parallel()

	dir, staging, files := installed(t)
	write(t, dir, map[string]string{"old/gone.md": "dropped", "kept.md": "not the app's"})

	err := WriteJournal(dir, &Journal{
		From: "v0.9.0", To: "v1.0.0", State: Done,
		Files: []string{"README.md", DLLName, ExeName, "old/gone.md", "missing.md"},
	})
	if err != nil {
		t.Fatal(err)
	}

	j := &Journal{From: "v1.0.0", To: "v1.1.0"}

	err = swapUnchecked(dir, staging, files, j)
	if err != nil || !slices.Equal(j.Removed, []string{"old/gone.md"}) ||
		!slices.Equal(j.Dirs, []string{"docs"}) || testutil.ReadFile(t, dir, "old/gone.md") != "" ||
		testutil.ReadFile(t, dir, "old/gone.md"+OldExt) != "dropped" || len(j.Was) != 5 {
		t.Fatalf("%v %+v", err, j)
	}

	err = restore(dir, j, osOps())
	if err != nil || testutil.ReadFile(t, dir, "old/gone.md") != "dropped" || isDir(dir, "docs") {
		t.Errorf("restored: %v", err)
	}

	// Tried again, from the failed journal, which knows the files still.
	restage(t, staging)

	err = swapUnchecked(dir, staging, files, &Journal{From: "v1.0.0", To: "v1.1.0"})

	j, _ = ReadJournal(dir)
	if err != nil || !slices.Equal(j.Removed, []string{"old/gone.md"}) {
		t.Fatalf("again: %v %+v", err, j)
	}

	err = cleanup(dir, j, osOps())
	if err != nil || isDir(dir, "old") || testutil.ReadFile(t, dir, "kept.md") != "not the app's" ||
		!isDir(dir, "docs") {
		t.Errorf("cleaned: %v", err)
	}
}

// restage puts the new version's files of installed into staging anew,
// as a swap takes them.
func restage(t *testing.T, staging string) {
	t.Helper()

	err := os.RemoveAll(staging)
	if err != nil {
		t.Fatal(err)
	}

	write(t, staging, map[string]string{
		ExeName: "new exe", DLLName: "new dll", "README.md": "new readme",
		"docs/reference.md": "new reference",
	})
}

// isDir reports whether name in dir is a folder.
func isDir(dir, name string) bool {
	info, err := os.Stat(zipPath(dir, name))

	return err == nil && info.IsDir()
}

// The old files of an update confirmed whose cleanup didn't finish go
// as the next update is swapped in, also those it doesn't replace.
func TestSwapOrphans(t *testing.T) {
	t.Parallel()

	dir, staging, files := installed(t)
	write(t, dir, map[string]string{"gone.txt.old": "older", "notes.txt.old": "mine"})

	err := WriteJournal(dir, &Journal{
		From: "v0.9.0", To: "v1.0.0", State: Confirmed, Replaced: []string{"gone.txt", ExeName},
	})
	if err == nil {
		err = swapUnchecked(dir, staging, files, &Journal{From: "v1.0.0", To: "v1.1.0"})
	}

	if err != nil || testutil.ReadFile(t, dir, "gone.txt.old") != "" ||
		testutil.ReadFile(t, dir, "notes.txt.old") != "mine" {
		t.Errorf("%v", err)
	}
}

// Tidy deletes the old files, trying again while one is held, and marks
// the update done; it stops once its context is done.
func TestTidy(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		dir := t.TempDir()
		j := &Journal{From: "v1.0.0", To: "v1.1.0", State: Confirmed, Replaced: []string{"a.exe"}}

		// A folder with a file in it can't be removed, as a running exe
		// can't be on Windows.
		write(t, dir, map[string]string{"a.exe.old/held": "x"})

		err := WriteJournal(dir, j)
		if err != nil {
			t.Fatal(err)
		}

		done := make(chan error)

		go func() { done <- Tidy(t.Context(), dir, j) }()

		time.Sleep(3 * CleanupEvery)
		synctest.Wait()

		err = os.Remove(filepath.Join(dir, "a.exe.old", "held"))
		if err != nil {
			t.Fatal(err)
		}

		err = <-done

		saved, readErr := ReadJournal(dir)
		if err != nil || readErr != nil || saved.State != Done {
			t.Errorf("%v %+v %v", err, saved, readErr)
		}

		write(t, dir, map[string]string{"a.exe.old/held": "x"})

		ctx, cancel := context.WithCancel(t.Context())

		go func() { done <- Tidy(ctx, dir, j) }()

		time.Sleep(CleanupEvery / 2)
		cancel()

		err = <-done
		if !errors.Is(err, context.Canceled) {
			t.Errorf("stopped: %v", err)
		}
	})
}

// The old copy waits for the update to its own new version to have run:
// confirmed, for now or for good, or done; not one pending, failed or
// being undone, nor one to another version, nor none.
func TestRan(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()
	if Ran(dir, "v1.1.0") {
		t.Error("none: ran")
	}

	for state, want := range map[State]bool{
		Pending: false, Provisional: true, Confirmed: true, Done: true, Failed: false,
		Restoring: false,
	} {
		err := WriteJournal(dir, &Journal{From: "v1.0.0", To: "v1.1.0", State: state})
		if err != nil {
			t.Fatal(err)
		}

		if Ran(dir, "v1.1.0") != want || Ran(dir, "v1.2.0") {
			t.Errorf("%s: ran %v", state, !want)
		}
	}

	write(t, dir, map[string]string{JournalName: "{"})

	if Ran(dir, "v1.1.0") {
		t.Error("broken: ran")
	}
}

// An update failed to the version of the journal, for the old version
// put back, also with files still held: not one that ran or is pending,
// nor for another version, nor without a journal.
func TestFailedTo(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()
	if got := FailedTo(dir, "v1.0.0"); got != "" {
		t.Errorf("none: %q", got)
	}

	for state, want := range map[State]string{
		Pending: "", Provisional: "", Confirmed: "", Done: "", Failed: "v1.1.0",
		Restoring: "v1.1.0",
	} {
		err := WriteJournal(dir, &Journal{From: "v1.0.0", To: "v1.1.0", State: state})
		if err != nil {
			t.Fatal(err)
		}

		if got := FailedTo(dir, "v1.0.0"); got != want {
			t.Errorf("%s: %q, want %q", state, got, want)
		}

		for _, self := range []string{"v1.1.0", "v1.2.0"} {
			if got := FailedTo(dir, self); got != "" {
				t.Errorf("%s, of %s: %q", state, self, got)
			}
		}
	}
}

// The exe is back once the update replaced it and its old one is gone
// again.
func TestExeBack(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()
	j := &Journal{Replaced: []string{ExeName}}

	if !exeBack(dir, j, osOps()) || exeBack(dir, &Journal{Replaced: []string{DLLName}}, osOps()) {
		t.Error("back")
	}

	write(t, dir, map[string]string{ExeName + OldExt: "old"})

	if exeBack(dir, j, osOps()) {
		t.Error("back with its old one there")
	}
}

// A provisional update found by a start of another version doesn't keep
// updates waiting: of a version neither, it is forgotten, and the old
// files kept for it, which nothing would remove later, go; of the old
// one, still in memory, the old files are put back, and the new version,
// which ran, is tried again later rather than skipped.
func TestRecoverProvisionalOthers(t *testing.T) {
	t.Parallel()

	dir := swapped(t)

	_, err := ConfirmFinish(dir, "v1.1.0")
	if err != nil {
		t.Fatal(err)
	}

	j, did, err := Recover(dir, "v0.9.0", alive)
	if err != nil || did != Forgotten || j == nil || Unfinished(dir) {
		t.Errorf("another's: %+v %v %v", j, did, err)
	}

	for name := range contents(t, dir) {
		if strings.HasSuffix(name, OldExt) {
			t.Errorf("another's: %s left", name)
		}
	}

	dir = swapped(t)

	_, err = ConfirmFinish(dir, "v1.1.0")
	if err != nil {
		t.Fatal(err)
	}

	j, did, err = Recover(dir, "v1.0.0", alive)
	if err != nil || did != Restored || j.State != Failed || !j.Retry || Unfinished(dir) ||
		testutil.ReadFile(t, dir, ExeName) != "old exe" {
		t.Errorf("the old one's: %+v %v %v", j, did, err)
	}

	if v, _ := j.Skip(time.Now().Add(2 * time.Hour)); v != "" {
		t.Errorf("skipped %s", v)
	}
}

// A start of the new version that ends on its own, e.g. on an error of
// its settings, doesn't count toward putting the old files back; only
// those that crash do.
func TestEndedCleanly(t *testing.T) {
	t.Parallel()

	dir := swapped(t)

	_, err := ConfirmFinish(dir, "v1.1.0")
	if err != nil {
		t.Fatal(err)
	}

	for range maxStarts + 2 {
		_, did, err := Recover(dir, "v1.1.0", alive)
		if err != nil || did != Nothing {
			t.Fatalf("%v %v", did, err)
		}

		took, err := EndedCleanly(dir, "v1.1.0")
		if err != nil || !took {
			t.Fatalf("not taken back: %v", err)
		}
	}

	j, err := ReadJournal(dir)
	if err != nil || j.State != Provisional || j.Starts != 0 {
		t.Errorf("%+v %v", j, err)
	}

	for _, self := range []string{"v1.1.0", "v1.0.0"} {
		took, err := EndedCleanly(dir, self)
		if err != nil || took {
			t.Errorf("%s: taken back %v %v", self, took, err)
		}
	}

	took, err := EndedCleanly(t.TempDir(), "v1.1.0")
	if err != nil || took {
		t.Errorf("none: %v %v", took, err)
	}
}

// A start gives way to an update its installer installs, unless it is
// of the new version; once the installer ended, or without a journal,
// none does.
func TestGivesWay(t *testing.T) {
	t.Parallel()

	dir := swapped(t)
	never := func(time.Duration) { t.Error("waited for an installer it didn't start") }

	for self, want := range map[string]bool{"v1.0.0": true, "v0.9.0": true, "v1.1.0": false} {
		if j, ok := givesWay(dir, self, alive, 1, never); ok != want || (ok && j.To != "v1.1.0") {
			t.Errorf("%s: %v %+v", self, ok, j)
		}
	}

	if _, ok := GivesWay(dir, "v1.0.0", func(Owner) bool { return false }); ok {
		t.Error("gave way to an installer that ended")
	}

	if _, ok := GivesWay(t.TempDir(), "v1.0.0", alive); ok {
		t.Error("gave way without a journal")
	}
}

// The installer that started this copy, as it does that put the old
// files back, but couldn't note so in the journal, which still says
// Pending, is waited for, as it ends right after: then nothing gives
// way, and the next start puts the old files back for good. One that
// doesn't end is given way to, after a while.
func TestGivesWayToParent(t *testing.T) {
	t.Parallel()

	dir := swapped(t)

	j, err := ReadJournal(dir)
	if err != nil {
		t.Fatal(err)
	}

	// The installer's undo, tried twice: the journal can't be written,
	// e.g. as the disk is full, but the old files go back.
	fops := osOps()
	fops.write = func(string, []byte) error { return fs.ErrPermission }

	for range 2 {
		err = restore(dir, j, fops)
	}

	saved, readErr := ReadJournal(dir)
	if !errors.Is(err, fs.ErrPermission) || readErr != nil || saved.State != Pending ||
		testutil.ReadFile(t, dir, ExeName) != "old exe" {
		t.Fatalf("undone: %v %+v %v", err, saved, readErr)
	}

	var slept time.Duration

	sleep := func(d time.Duration) { slept += d }
	endsAfter := func(d time.Duration) func(Owner) bool {
		return func(o Owner) bool { return o == installer() && slept < d }
	}

	j, ok := givesWay(dir, "v1.0.0", endsAfter(time.Second), installer().PID, sleep)
	if ok || j != nil || slept != time.Second {
		t.Errorf("ended after a second: %v %+v, slept %v", ok, j, slept)
	}

	slept = 0

	j, ok = givesWay(dir, "v1.0.0", alive, installer().PID, sleep)
	if !ok || j == nil || slept != installerWait {
		t.Errorf("didn't end: %v %+v, slept %v", ok, j, slept)
	}

	// Its own new version, which it watches, doesn't wait for it.
	slept = 0

	_, ok = givesWay(dir, "v1.1.0", alive, installer().PID, sleep)
	if ok || slept != 0 {
		t.Errorf("new version: %v, slept %v", ok, slept)
	}

	// The installer ended: the start that didn't give way notes it.
	j, did, err := Recover(dir, "v1.0.0", func(Owner) bool { return false })
	if err != nil || did != Restored || j.State != Failed ||
		testutil.ReadFile(t, dir, ExeName) != "old exe" {
		t.Errorf("recovered: %+v %v %v", j, did, err)
	}
}

// A swap cut short, found by the old version's start, goes through the
// tries of one that couldn't be swapped in, not skipped for good, and is
// told as cut short.
func TestRecoverCutShort(t *testing.T) {
	t.Parallel()

	dir := swapped(t)

	j, did, err := Recover(dir, "v1.0.0", nil)
	if err != nil || did != Restored || j.State != Failed || !j.Retry || !j.Cut ||
		testutil.ReadFile(t, dir, ExeName) != "old exe" {
		t.Fatalf("%+v %v %v", j, did, err)
	}

	if v, _ := j.Skip(j.At.Add(firstRetry)); v != "" {
		t.Errorf("skipped after an hour: %s", v)
	}

	_, told, err := Started(dir, "v1.0.0")
	if err != nil || told != CutShort {
		t.Errorf("told %v %v", told, err)
	}
}

// A journal Restoring an update of versions neither of which starts,
// e.g. after a version was extracted by hand, is forgotten: the files
// there, that version's, stay, and only the update's leftovers go.
func TestRecoverRestoringOther(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()
	write(t, dir, map[string]string{
		ExeName: "C exe", DLLName: "C dll", "new.dat": "C new.dat",
		DLLName + OldExt: "A dll", ExeName + NewExt: "B exe", "new.dat" + DiscardExt: "B new.dat",
	})

	err := WriteJournal(dir, &Journal{
		From: "v1.0.0", To: "v1.1.0", State: Restoring,
		Replaced: []string{ExeName, DLLName}, Added: []string{"new.dat"},
	})
	if err != nil {
		t.Fatal(err)
	}

	j, did, err := Recover(dir, "v1.2.0", nil)
	if err != nil || did != Forgotten || j == nil || Unfinished(dir) {
		t.Errorf("%+v %v %v", j, did, err)
	}

	want := map[string]string{ExeName: "C exe", DLLName: "C dll", "new.dat": "C new.dat"}
	if got := contents(t, dir); !mapsEqual(got, want) {
		t.Errorf("files %v, want %v", got, want)
	}
}

// Starts of the new version that each end on an error of their own,
// e.g. a broken setting, don't leave the update unfinished for good,
// which would keep any later update, a fix, from installing: after
// maxCleanEnds of them, the old files come back.
func TestCleanEndsRollBack(t *testing.T) {
	t.Parallel()

	dir := swapped(t)

	_, err := ConfirmFinish(dir, "v1.1.0")
	if err != nil {
		t.Fatal(err)
	}

	var did RecoverOutcome

	for start := 1; start <= 10 && Unfinished(dir); start++ {
		_, did, err = Recover(dir, "v1.1.0", nil)
		if err != nil {
			t.Fatal(err)
		}

		if did == Nothing {
			_, err = EndedCleanly(dir, "v1.1.0")
			if err != nil {
				t.Fatal(err)
			}
		}
	}

	j, err := ReadJournal(dir)
	if err != nil || did != HandOver || j.State != Failed || j.CleanEnds != maxCleanEnds ||
		Unfinished(dir) || testutil.ReadFile(t, dir, ExeName) != "old exe" {
		t.Errorf("%v %+v %v", did, j, err)
	}
}

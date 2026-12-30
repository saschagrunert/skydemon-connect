package update

import (
	"context"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/testutil"
)

// errCrash stands for the process ending, e.g. at a power cut.
var errCrash = errors.New("crash")

// crasher ends the process, as a panic of errCrash, before the crash-th
// rename, remove or journal write of its ops; fail, unless 0, makes the
// fail-th one fail instead, and each try of it again, as of a file held,
// which starts the swap's undo, or, of the journal, every write of it.
// With failWrites, every write of the journal after the fail-th step
// fails too, as on a disk full. n counts the steps, held is the one
// that fails.
type crasher struct {
	crash, fail int
	failWrites  bool
	n           int
	held        string
}

// ops are base's operations, e.g. heldOps's, as c makes them crash or
// fail.
func (c *crasher) ops(base ops) ops {
	fops := base
	fops.rename = func(from, dst string) error {
		err := c.step("rename " + from + " " + dst)
		if err != nil {
			return err
		}

		return base.rename(from, dst)
	}
	fops.remove = func(name string) error {
		err := c.step("remove " + name)
		if err != nil {
			return err
		}

		return base.remove(name)
	}
	fops.write = func(name string, b []byte) error {
		err := c.step("write " + name)
		if err != nil {
			return err
		}

		return base.write(name, b)
	}
	fops.sleep = func(time.Duration) {}

	return fops
}

// step is c's next step, what: a crash, a failure, or nil to go on.
func (c *crasher) step(what string) error {
	c.n++

	switch c.n {
	case c.crash:
		panic(errCrash)
	case c.fail:
		c.held = what
	}

	switch {
	case c.held == "":
	case what == c.held, c.failWrites && strings.HasPrefix(what, "write "):
		return fs.ErrPermission
	}

	return nil
}

// crashes runs fn, and reports whether it crashed, see crasher.
func crashes(fn func()) bool {
	crashed := false

	func() {
		defer func() {
			if r := recover(); r != nil {
				if r != errCrash { //nolint:err113,errorlint // the panic's own value
					panic(r)
				}

				crashed = true
			}
		}()

		fn()
	}()

	return crashed
}

// startAfter is the start of the version whose exe is in dir, after a
// crash, Recover, then, as its tray starts, confirm, and reports which
// version the folder holds then, "" without an exe, when none starts.
func startAfter(t *testing.T, dir string) string {
	t.Helper()

	self := map[string]string{"old exe": "v1.0.0", "new exe": "v1.1.0"}[testutil.ReadFile(t, dir, ExeName)]
	if self == "" {
		return ""
	}

	_, _, err := Recover(dir, self, nil)
	if err != nil && !errors.Is(err, fs.ErrNotExist) {
		t.Fatalf("recover: %v", err)
	}

	_, _, err = confirm(dir, self)
	if err != nil && !errors.Is(err, fs.ErrNotExist) {
		t.Fatalf("confirm: %v", err)
	}

	// The version in the folder now: a new one that started may have put
	// the old one back.
	return map[string]string{"old exe": "v1.0.0", "new exe": "v1.1.0"}[testutil.ReadFile(t, dir, ExeName)]
}

// consistent checks that dir holds one version whole, of self, with a
// journal that says so, or none, or that of the update to it; removed
// is whether the old version has removed.txt, which the new one lacks.
func consistent(t *testing.T, dir, self, where string, removed bool) {
	t.Helper()

	which := map[string]string{"v1.0.0": "old", "v1.1.0": "new"}[self]

	for f, kind := range map[string]string{ExeName: "exe", DLLName: "dll", "README.md": "readme"} {
		if got := testutil.ReadFile(t, dir, f); got != which+" "+kind {
			t.Errorf("%s: %s: %q, of %s", where, f, got, self)
		}
	}

	added := testutil.ReadFile(t, dir, "docs/reference.md")
	if (added != "") != (self == "v1.1.0") {
		t.Errorf("%s: docs/reference.md %q, of %s", where, added, self)
	}

	got := testutil.ReadFile(t, dir, "removed.txt")
	if (got != "") != (removed && self == "v1.0.0") {
		t.Errorf("%s: removed.txt %q, of %s", where, got, self)
	}

	j, err := ReadJournal(dir)

	switch {
	case errors.Is(err, fs.ErrNotExist):
		if self == "v1.1.0" {
			t.Errorf("%s: no journal, the new version unconfirmed", where)
		}
	case err != nil:
		t.Errorf("%s: %v", where, err)
	case j.confirmed() && j.To == self:
	case self == "v1.1.0", j.State != Failed:
		t.Errorf("%s: journal %s, of %s", where, j.State, self)
	}
}

// startsWhole is the check of a crashScene that the next start, of
// whichever exe is there, makes the folder one version whole again, see
// consistent, but for the moment the exe is moved aside and the other
// one not yet in, after a crash, which no start can follow.
func startsWhole(removed bool) func(t *testing.T, dir, where string, crashed bool) {
	return func(t *testing.T, dir, where string, crashed bool) {
		t.Helper()

		self := startAfter(t, dir)

		switch {
		case self != "":
			consistent(t, dir, self, where, removed)
		case !crashed:
			t.Errorf("%s: no exe", where)
		case testutil.ReadFile(t, dir, ExeName+OldExt) != "old exe":
			t.Errorf("%s: no exe, nor its old one", where)
		}
	}
}

// crashScene is a part of an update that TestCrashPoints crashes at each
// of its steps in turn, see crasher, after each of them failed in turn:
// run, with the files held in use, see heldOps, in a folder setup makes,
// with its journal of the update. check checks the folder after it, nil
// for startsWhole; minSteps is how many steps it has at least.
type crashScene struct {
	name       string
	setup      func(t *testing.T) (string, *Journal)
	run        func(dir string, j *Journal, fops ops)
	held       []string
	failWrites bool
	removed    bool
	minSteps   int
	check      func(t *testing.T, dir, where string, crashed bool)
}

// beforeSwap is the setup of the update from v1.0.0 to v1.1.0, see
// installed, with a journal of the update to v1.0.0 before, Done, of
// files, unless nil, and, with removed, removed.txt, which v1.1.0
// lacks.
func beforeSwap(files []string, removed bool) func(t *testing.T) (string, *Journal) {
	return func(t *testing.T) (string, *Journal) {
		t.Helper()

		dir, _, _ := installed(t)
		was := slices.Clone(files)

		if removed {
			was = append(was, "removed.txt")

			write(t, dir, map[string]string{"removed.txt": "old removed"})
		}

		if was != nil {
			err := WriteJournal(dir, &Journal{
				From: "v0.9.0", To: "v1.0.0", State: Done, Files: was,
			})
			if err != nil {
				t.Fatal(err)
			}
		}

		return dir, &Journal{From: "v1.0.0", To: "v1.1.0"}
	}
}

// swapRun swaps the update of j into dir, as installed staged it, and
// tries its undo again, as the installer does, should it be left
// Restoring.
func swapRun(dir string, j *Journal, fops ops) {
	err := swap(dir, filepath.Join(dir, StagingName), stagedFiles(), j, fops)

	for try := 0; err != nil && j.State == Restoring && try < 3; try++ {
		err = restore(dir, j, fops)
	}
}

// afterSwap is the setup of the update from v1.0.0 to v1.1.0 swapped in,
// then then, unless nil, run, which returns its journal.
func afterSwap(then func(t *testing.T, dir string) *Journal) func(*testing.T) (string, *Journal) {
	return func(t *testing.T) (string, *Journal) {
		t.Helper()

		dir, staging, files := installed(t)
		j := &Journal{From: "v1.0.0", To: "v1.1.0"}

		err := swapUnchecked(dir, staging, files, j)
		if err != nil {
			t.Fatal(err)
		}

		if then != nil {
			j = then(t, dir)
		}

		return dir, j
	}
}

// lastStart is the new version's -finish-update, after which maxStarts
// of it didn't get as far as its tray: the next one puts the old files
// back.
func lastStart(t *testing.T, dir string) *Journal {
	t.Helper()

	j, err := ConfirmFinish(dir, "v1.1.0")
	if err == nil {
		j.Starts = maxStarts
		err = WriteJournal(dir, j)
	}

	if err != nil {
		t.Fatal(err)
	}

	return j
}

// tidied checks, after startsWhole, that a Tidy at the new version's
// start, which a crash cut short, or that left files, deletes the old
// files, and notes the update done.
func tidied(t *testing.T, dir, where string, crashed bool) {
	t.Helper()

	startsWhole(false)(t, dir, where, crashed)

	j, err := ReadJournal(dir)
	if err == nil && j.State == Confirmed {
		err = Tidy(t.Context(), dir, j)
	}

	j, readErr := ReadJournal(dir)
	if err != nil || readErr != nil || j.State != Done {
		t.Errorf("%s: tidied: %v %+v %v", where, err, j, readErr)
	}

	for name := range contents(t, dir) {
		if strings.HasSuffix(name, OldExt) {
			t.Errorf("%s: %s left", where, name)
		}
	}
}

// byHand is the update from v1.0.0 to v1.1.0, swapped in, whose undo
// left it Restoring, as SimConnect.dll was held, over which v1.2.0 was
// extracted by hand.
func byHand(t *testing.T, dir string) *Journal {
	t.Helper()

	j, err := ReadJournal(dir)
	if err != nil {
		t.Fatal(err)
	}

	fops := osOps()
	fops.rename = func(from, dst string) error {
		if strings.HasPrefix(filepath.Base(from), DLLName) {
			return fs.ErrPermission
		}

		return os.Rename(from, dst)
	}
	fops.sleep = func(time.Duration) {}

	err = restore(dir, j, fops)
	if j.State != Restoring {
		t.Fatalf("not restoring: %v %+v", err, j)
	}

	write(t, dir, newerFiles())

	return j
}

// newerFiles are the files of v1.2.0, as byHand extracts them.
func newerFiles() map[string]string {
	return map[string]string{
		ExeName: "newer exe", DLLName: "newer dll", "README.md": "newer readme",
		"docs/reference.md": "newer reference",
	}
}

// keptByHand checks that, after the start of v1.2.0, which forgets the
// journal Restoring of the update before it, the next start too, should
// it have crashed, its files stay, and only the update's old, new and
// discarded files are left, if any, which no start loads.
func keptByHand(t *testing.T, dir, where string, _ bool) {
	t.Helper()

	_, _, err := Recover(dir, "v1.2.0", nil)
	if err != nil && !errors.Is(err, fs.ErrNotExist) {
		t.Errorf("%s: recover: %v", where, err)
	}

	if Unfinished(dir) {
		t.Errorf("%s: unfinished", where)
	}

	want := newerFiles()
	want["SkyDemonConnect.log"], want["notes.txt"] = "the log", "mine"

	for name, got := range contents(t, dir) {
		switch {
		case want[name] != "":
			if got != want[name] {
				t.Errorf("%s: %s: %q, want %q", where, name, got, want[name])
			}

			delete(want, name)
		case strings.HasSuffix(name, OldExt), strings.HasSuffix(name, NewExt),
			strings.HasSuffix(name, DiscardExt):
		default:
			t.Errorf("%s: %s left", where, name)
		}
	}

	if len(want) != 0 {
		t.Errorf("%s: missing %v", where, want)
	}
}

// A crash at any point of the swap, or of its undo after a file was
// held, or the journal couldn't be written, of the undo the new version
// does at its last start that didn't get as far as its tray, with its
// files in use, of the cleanup once it did, or of the start of a
// version extracted by hand over an update being undone, leaves the
// folder so that the next start, of whichever exe is there, makes it
// one version again, but for the moment the exe is moved aside and the
// other one not yet in, which no start can follow.
func TestCrashPoints(t *testing.T) {
	t.Parallel()

	files := []string{"README.md", DLLName, ExeName}

	for _, scene := range []crashScene{
		{name: "swap", setup: beforeSwap(nil, false), run: swapRun, minSteps: 8},
		{
			name: "swap, the journal not written after", setup: beforeSwap(nil, false),
			run: swapRun, failWrites: true, minSteps: 8,
		},
		{name: "swap after one done", setup: beforeSwap(files, false), run: swapRun, minSteps: 8},
		{
			name: "swap removing a file", setup: beforeSwap(files, true), run: swapRun,
			removed: true, minSteps: 8,
		},
		{
			name: "after -finish-update", setup: afterSwap(func(t *testing.T, dir string) *Journal {
				t.Helper()

				j, err := ConfirmFinish(dir, "v1.1.0")
				if err != nil {
					t.Fatal(err)
				}

				return j
			}),
			run: func(string, *Journal, ops) {},
		},
		{
			name: "undo at the last start", setup: afterSwap(lastStart), run: startOf("v1.1.0"),
			held: []string{ExeName, DLLName}, minSteps: 8,
		},
		{
			name:  "undo at the last start, the journal not written after",
			setup: afterSwap(lastStart), run: startOf("v1.1.0"),
			held: []string{ExeName, DLLName}, failWrites: true,
		},
		{
			name: "tidy", setup: afterSwap(func(t *testing.T, dir string) *Journal {
				t.Helper()

				j, _, err := confirm(dir, "v1.1.0")
				if err != nil {
					t.Fatal(err)
				}

				return j
			}),
			run: func(dir string, j *Journal, fops ops) {
				// Not tried again: the next start does.
				ctx, cancel := context.WithCancel(context.Background())
				cancel()

				_ = tidy(ctx, dir, j, fops)
			},
			minSteps: 4, check: tidied,
		},
		{
			name: "start of another version, files held", setup: afterSwap(byHand),
			run: startOf("v1.2.0"), held: []string{DLLName + OldExt}, minSteps: 4,
			check: keptByHand,
		},
	} {
		t.Run(scene.name, func(t *testing.T) {
			t.Parallel()

			for fail := 0; ; fail++ {
				c := crashEach(t, scene, fail)

				if fail == 0 && c.n < scene.minSteps {
					t.Errorf("only %d steps", c.n)
				}

				if fail > c.n {
					break
				}
			}
		})
	}
}

// startOf is the run of a crashScene that is the start of version self,
// see Recover.
func startOf(self string) func(dir string, j *Journal, fops ops) {
	return func(dir string, _ *Journal, fops ops) { _, _, _ = recoverWith(dir, self, nil, fops) }
}

// crashEach runs scene, its fail-th step failing, see crasher, crashing
// at each of its steps in turn, and checks the folder after each; it
// returns the crasher of the run that didn't crash.
func crashEach(t *testing.T, scene crashScene, fail int) *crasher {
	t.Helper()

	check := scene.check
	if check == nil {
		check = startsWhole(scene.removed)
	}

	// A crash before the fail-th step is the one of a run without a failure,
	// which was tried: the files of each try take most of the time on Windows.
	for crash := fail + 1; ; crash++ {
		dir, j := scene.setup(t)
		inUse := map[string]bool{}

		for _, f := range scene.held {
			inUse[zipPath(dir, f)] = true
		}

		c := &crasher{crash: crash, fail: fail, failWrites: scene.failWrites}
		crashed := crashes(func() { scene.run(dir, j, c.ops(heldOps(inUse))) })

		check(t, dir, fmt.Sprintf("fail %d, crash %d", fail, crash), crashed)

		if !crashed {
			return c
		}
	}
}

// A crash at any point of an undo after the swap, as the new version
// didn't start, with its files in use or not, leaves the folder so that
// the next start makes it one version again; the exe goes back first.
func TestRestoreCrashPoints(t *testing.T) {
	t.Parallel()

	for _, held := range [][]string{nil, {ExeName, DLLName}} {
		// The journal's write, then the exe's renames: one, or, in use,
		// three, to move it aside.
		exeSteps := 2
		if held != nil {
			exeSteps = 4
		}

		for crash := 1; ; crash++ {
			dir, staging, files := installed(t)
			j := &Journal{From: "v1.0.0", To: "v1.1.0"}

			err := swapUnchecked(dir, staging, files, j)
			if err != nil {
				t.Fatal(err)
			}

			inUse := map[string]bool{}
			for _, f := range held {
				inUse[zipPath(dir, f)] = true
			}

			c := &crasher{crash: crash}
			crashed := crashes(func() { _ = restore(dir, j, c.ops(heldOps(inUse))) })
			where := fmt.Sprintf("held %q, crash %d", held, crash)

			if crashed && crash > exeSteps && testutil.ReadFile(t, dir, ExeName) != "old exe" {
				t.Errorf("%s: the exe isn't back first", where)
			}

			startsWhole(false)(t, dir, where, crashed)

			if !crashed {
				break
			}
		}
	}
}

// heldOps are os's operations, but for the paths in use, e.g. the exe
// running: they can be renamed, not replaced nor removed. Renames are
// tried again without a wait.
func heldOps(inUse map[string]bool) ops {
	fops := osOps()
	fops.rename = func(from, dst string) error {
		if inUse[dst] {
			return fs.ErrPermission
		}

		if inUse[from] {
			delete(inUse, from)
			inUse[dst] = true
		}

		return os.Rename(from, dst)
	}
	fops.remove = func(name string) error {
		if inUse[name] {
			return fs.ErrPermission
		}

		return os.Remove(name)
	}
	fops.sleep = func(time.Duration) {}

	return fops
}

// A rollback by the new version, whose exe runs, waits a while for the
// old exe a virus scanner holds; should that not go back at all, the
// new one goes back in its place, waited for too: an exe is left.
func TestRestoreScannerHolds(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		name               string
		oldHeld, asideHeld int
		want               string
		state              State
	}{
		{"old held a moment", renameTries, 0, "old exe", Failed},
		{"old held, the new a moment", 1 << 20, renameTries + 2, "new exe", Restoring},
	} {
		dir, staging, files := installed(t)
		j := &Journal{From: "v1.0.0", To: "v1.1.0"}

		err := swapUnchecked(dir, staging, files, j)
		if err != nil {
			t.Fatal(err)
		}

		exe := zipPath(dir, ExeName)
		fops := heldOps(map[string]bool{exe: true})
		rename := fops.rename
		refused := map[string]int{}
		fops.rename = func(from, dst string) error {
			if (from == exe+OldExt && refused[from] < tc.oldHeld) ||
				(from == exe+DiscardExt && refused[from] < tc.asideHeld) {
				refused[from]++

				return fs.ErrPermission
			}

			return rename(from, dst)
		}

		err = restore(dir, j, fops)
		if (err == nil) != (tc.state == Failed) || j.State != tc.state ||
			testutil.ReadFile(t, dir, ExeName) != tc.want {
			t.Errorf("%s: %v %+v, exe %q", tc.name, err, j, testutil.ReadFile(t, dir, ExeName))
		}
	}
}

// restore puts back, the exe first, also files in use, e.g. the new exe
// running and its DLL loaded, moving those aside, and notes Restoring
// first, Failed once all is back; removeDiscarded deletes what was moved
// aside once it is no longer in use.
func TestRestoreInUse(t *testing.T) {
	t.Parallel()

	dir, staging, files := installed(t)
	j := &Journal{From: "v1.0.0", To: "v1.1.0"}

	err := swapUnchecked(dir, staging, files, j)
	if err != nil {
		t.Fatal(err)
	}

	inUse := map[string]bool{zipPath(dir, ExeName): true, zipPath(dir, DLLName): true}
	fops := heldOps(inUse)

	var first string

	rename := fops.rename
	fops.rename = func(from, dst string) error {
		if first == "" {
			first = filepath.Base(dst)

			saved, err := ReadJournal(dir)
			if err != nil || saved.State != Restoring {
				t.Errorf("journal %+v %v before the first rename", saved, err)
			}
		}

		return rename(from, dst)
	}

	err = restore(dir, j, fops)
	if err != nil || j.State != Failed || !strings.HasPrefix(first, ExeName) {
		t.Fatalf("%v %+v, first %s", err, j, first)
	}

	for f, want := range map[string]string{
		ExeName: "old exe", DLLName: "old dll", "README.md": "old readme",
		ExeName + DiscardExt: "new exe", DLLName + DiscardExt: "new dll",
		"docs/reference.md": "",
	} {
		if got := testutil.ReadFile(t, dir, f); got != want {
			t.Errorf("%s: %q, want %q", f, got, want)
		}
	}

	write(
		t,
		dir,
		map[string]string{DLLName + ".1" + DiscardExt: "older", "SimConnect.dll.x.discard": "mine"},
	)

	err = removeDiscarded(dir, j, osOps())
	if err != nil || testutil.ReadFile(t, dir, ExeName+DiscardExt) != "" ||
		testutil.ReadFile(t, dir, DLLName+".1"+DiscardExt) != "" ||
		testutil.ReadFile(t, dir, "SimConnect.dll.x.discard") != "mine" {
		t.Errorf("discarded: %v", err)
	}

	saved, err := ReadJournal(dir)
	if err != nil || saved.State != Failed {
		t.Errorf("journal %+v %v", saved, err)
	}
}

// A file in use that can't even be moved aside leaves the journal
// Restoring, the file there as it was.
func TestRestoreHeld(t *testing.T) {
	t.Parallel()

	dir, staging, files := installed(t)
	j := &Journal{From: "v1.0.0", To: "v1.1.0"}

	err := swapUnchecked(dir, staging, files, j)
	if err != nil {
		t.Fatal(err)
	}

	fops := osOps()
	fops.rename = func(from, dst string) error {
		if strings.HasPrefix(filepath.Base(from), DLLName) ||
			strings.HasPrefix(filepath.Base(dst), DLLName) {
			return fs.ErrPermission
		}

		return os.Rename(from, dst)
	}
	fops.sleep = func(time.Duration) {}

	err = restore(dir, j, fops)
	if !errors.Is(err, fs.ErrPermission) || j.State != Restoring ||
		testutil.ReadFile(t, dir, DLLName) != "new dll" ||
		testutil.ReadFile(t, dir, ExeName) != "old exe" {
		t.Errorf("%v %+v", err, j)
	}

	saved, did, err := Recover(dir, "v1.0.0", nil)
	if err != nil || did != Restored || saved.State != Failed ||
		testutil.ReadFile(t, dir, DLLName) != "old dll" {
		t.Errorf("recovered %+v %v", saved, err)
	}
}

// At a start, a pending update of other versions is forgotten, one to
// this version left to confirm, a finished one's discarded files
// deleted.
func TestRecover(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()

	_, _, err := Recover(dir, "v1.0.0", nil)
	if !errors.Is(err, fs.ErrNotExist) {
		t.Errorf("none: %v", err)
	}

	err = WriteJournal(dir, &Journal{From: "v0.9.0", To: "v1.1.0", State: Pending})
	if err != nil {
		t.Fatal(err)
	}

	j, did, err := Recover(dir, "v1.1.0", nil)
	if err != nil || did != Nothing || j.State != Pending {
		t.Errorf("to this one: %+v %v %v", j, did, err)
	}

	_, confirmed, err := confirm(dir, "v1.0.0")
	if err != nil || confirmed {
		t.Errorf("confirmed by another: %v %v", confirmed, err)
	}

	j, did, err = Recover(dir, "v1.0.0", nil)
	if err != nil || did != Forgotten || j == nil {
		t.Errorf("of others: %+v %v %v", j, did, err)
	}

	_, err = ReadJournal(dir)
	if !errors.Is(err, fs.ErrNotExist) {
		t.Errorf("not forgotten: %v", err)
	}

	err = WriteJournal(dir, &Journal{State: Confirmed, Replaced: []string{ExeName}})
	if err != nil {
		t.Fatal(err)
	}

	write(t, dir, map[string]string{ExeName + DiscardExt: "x"})

	_, _, err = Recover(dir, "v1.0.0", nil)
	if err != nil || testutil.ReadFile(t, dir, ExeName+DiscardExt) != "" {
		t.Errorf("discarded: %v", err)
	}

	write(t, dir, map[string]string{JournalName: "{"})

	_, _, err = Recover(dir, "v1.0.0", nil)
	if err == nil || errors.Is(err, fs.ErrNotExist) {
		t.Errorf("broken: %v", err)
	}
}

// An added file in use is moved aside too; a file moved aside whose old
// one then can't be moved back goes back where it was, so that there is
// a file there, the exe above all.
func TestRestoreAside(t *testing.T) {
	t.Parallel()

	dir, staging, files := installed(t)
	j := &Journal{From: "v1.0.0", To: "v1.1.0"}

	err := swapUnchecked(dir, staging, files, j)
	if err != nil {
		t.Fatal(err)
	}

	added := zipPath(dir, "docs/reference.md")
	fops := heldOps(map[string]bool{added: true})
	rename := fops.rename
	fops.rename = func(from, dst string) error {
		// The old exe can't be moved back, e.g. as a scanner holds it.
		if from == zipPath(dir, ExeName+OldExt) {
			return fs.ErrPermission
		}

		return rename(from, dst)
	}

	err = restore(dir, j, fops)
	if !errors.Is(err, fs.ErrPermission) || j.State != Restoring ||
		testutil.ReadFile(t, dir, ExeName) != "new exe" ||
		testutil.ReadFile(t, dir, ExeName+DiscardExt) != "" ||
		testutil.ReadFile(t, dir, "docs/reference.md"+DiscardExt) != "new reference" ||
		testutil.ReadFile(t, dir, "docs/reference.md") != "" {
		t.Errorf("%v %+v", err, j)
	}
}

// An update the new version confirmed just now isn't undone: its files
// stay, and the old ones may be gone already.
func TestRestoreConfirmed(t *testing.T) {
	t.Parallel()

	dir, staging, files := installed(t)
	j := &Journal{From: "v1.0.0", To: "v1.1.0"}

	err := swapUnchecked(dir, staging, files, j)
	if err != nil {
		t.Fatal(err)
	}

	_, confirmed, err := confirm(dir, "v1.1.0")
	if err != nil || !confirmed {
		t.Fatal(err)
	}

	err = restore(dir, j, osOps())
	if !errors.Is(err, ErrConfirmed) || testutil.ReadFile(t, dir, ExeName) != "new exe" {
		t.Errorf("%v", err)
	}

	// One of another update, confirmed, doesn't stop it.
	err = WriteJournal(dir, &Journal{From: "v0.9.0", To: "v1.0.0", State: Confirmed})
	if err == nil {
		err = restore(dir, j, osOps())
	}

	if err != nil || testutil.ReadFile(t, dir, ExeName) != "old exe" {
		t.Errorf("another's: %v", err)
	}
}

// A file is moved aside to the first name free: .discard, then .1, .2
// and so on, and not at all once all are taken.
func TestSetAside(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()
	dst := filepath.Join(dir, ExeName)

	write(t, dir, map[string]string{ExeName + DiscardExt: "x", ExeName + ".1" + DiscardExt: "x"})

	for n := range maxAside - 1 {
		write(t, dir, map[string]string{ExeName: "running"})

		got, err := setAside(dst, osOps())

		want := dst + "." + strconv.Itoa(n+2) + DiscardExt
		if n+2 >= maxAside {
			if !errors.Is(err, fs.ErrExist) {
				t.Errorf("all taken: %q %v", got, err)
			}

			break
		}

		if err != nil || got != want ||
			testutil.ReadFile(t, dir, filepath.Base(want)) != "running" {
			t.Fatalf("%q %v, want %q", got, err, want)
		}
	}
}

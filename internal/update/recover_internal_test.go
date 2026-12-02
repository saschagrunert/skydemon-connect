package update

import (
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"testing"
	"time"
)

// errCrash stands for the process ending, e.g. at a power cut.
var errCrash = errors.New("crash")

// crashOps are os's operations, which end the process, as a panic of
// errCrash, before the crash-th rename or remove; fail, unless 0, makes
// the fail-th one fail instead, and each try of it again, as of a file
// held, which starts the swap's undo.
func crashOps(crash, fail int) ops {
	fops, n, held := osOps(), 0, ""
	step := func(what string) error {
		n++

		switch n {
		case crash:
			panic(errCrash)
		case fail:
			held = what
		}

		if what == held {
			return fs.ErrPermission
		}

		return nil
	}
	fops.rename = func(from, dst string) error {
		err := step("rename " + from + " " + dst)
		if err != nil {
			return err
		}

		return os.Rename(from, dst)
	}
	fops.remove = func(name string) error {
		err := step("remove " + name)
		if err != nil {
			return err
		}

		return os.Remove(name)
	}
	fops.sleep = func(time.Duration) {}

	return fops
}

// swapUntil swaps files of staging into dir with fops, and reports
// whether it crashed.
func swapUntil(dir, staging string, files []string, fops ops) bool {
	return crashes(func() {
		_ = swap(dir, staging, files, &Journal{From: "v1.0.0", To: "v1.1.0"}, fops)
	})
}

// crashes runs fn, and reports whether it crashed, see crashOps.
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
// crash, Recover, then, as its tray starts, Confirm, and reports which
// version the folder holds then, "" without an exe, when none starts.
func startAfter(t *testing.T, dir string) string {
	t.Helper()

	self := map[string]string{"old exe": "v1.0.0", "new exe": "v1.1.0"}[readFile(t, dir, ExeName)]
	if self == "" {
		return ""
	}

	_, _, err := Recover(dir, self, nil)
	if err != nil && !errors.Is(err, fs.ErrNotExist) {
		t.Fatalf("recover: %v", err)
	}

	_, _, err = Confirm(dir, self)
	if err != nil && !errors.Is(err, fs.ErrNotExist) {
		t.Fatalf("confirm: %v", err)
	}

	// The version in the folder now: a new one that started may have put
	// the old one back.
	return map[string]string{"old exe": "v1.0.0", "new exe": "v1.1.0"}[readFile(t, dir, ExeName)]
}

// consistent checks that dir holds one version whole, of self, with a
// journal that says so, or none.
func consistent(t *testing.T, dir, self, where string) {
	t.Helper()

	which := map[string]string{"v1.0.0": "old", "v1.1.0": "new"}[self]

	for f, kind := range map[string]string{ExeName: "exe", DLLName: "dll", "README.md": "readme"} {
		if got := readFile(t, dir, f); got != which+" "+kind {
			t.Errorf("%s: %s: %q, of %s", where, f, got, self)
		}
	}

	added := readFile(t, dir, "docs/reference.md")
	if (added != "") != (self == "v1.1.0") {
		t.Errorf("%s: docs/reference.md %q, of %s", where, added, self)
	}

	j, err := ReadJournal(dir)

	switch {
	case errors.Is(err, fs.ErrNotExist):
		if self == "v1.1.0" {
			t.Errorf("%s: no journal, the new version unconfirmed", where)
		}
	case err != nil:
		t.Errorf("%s: %v", where, err)
	case self == "v1.1.0" && j.State != Confirmed, self == "v1.0.0" && j.State != Failed:
		t.Errorf("%s: journal %s, of %s", where, j.State, self)
	}
}

// A crash at any point of the swap, or of its undo after a file was
// held, leaves the folder so that the next start, of whichever exe is
// there, makes it one version again, but for the moment the exe is
// moved aside and the new one not yet in, which no start can follow.
func TestCrashPoints(t *testing.T) {
	t.Parallel()

	for _, fail := range []int{0, 2, 4, 6} {
		for crash := 1; ; crash++ {
			dir, staging, files := installed(t)
			where := fmt.Sprintf("fail %d, crash %d", fail, crash)

			if !swapUntil(dir, staging, files, crashOps(crash, fail)) {
				self := startAfter(t, dir)
				consistent(t, dir, self, where+", done")

				if fail == 0 && crash < 8 {
					t.Errorf("%s: only %d steps", where, crash)
				}

				break
			}

			self := startAfter(t, dir)
			if self == "" {
				// The exe moved aside, the new one not in yet.
				if readFile(t, dir, ExeName+OldExt) != "old exe" {
					t.Errorf("%s: no exe, nor its old one", where)
				}

				continue
			}

			consistent(t, dir, self, where)
		}
	}
}

// restoreUntil restores j's files into dir with fops, and reports
// whether it crashed.
func restoreUntil(dir string, j *Journal, fops ops) bool {
	return crashes(func() { _ = restore(dir, j, fops) })
}

// A crash at any point of an undo after the swap, as the new version
// didn't start, leaves the folder so that the next start makes it one
// version again.
func TestRestoreCrashPoints(t *testing.T) {
	t.Parallel()

	for crash := 1; ; crash++ {
		dir, staging, files := installed(t)
		j := &Journal{From: "v1.0.0", To: "v1.1.0"}

		err := Swap(dir, staging, files, j)
		if err != nil {
			t.Fatal(err)
		}

		done := !restoreUntil(dir, j, crashOps(crash, 0))
		where := fmt.Sprintf("crash %d", crash)

		if crash > 1 && !done && readFile(t, dir, ExeName) != "old exe" {
			t.Errorf("%s: the exe isn't back first", where)
		}

		consistent(t, dir, startAfter(t, dir), where)

		if done {
			break
		}
	}
}

// heldOps are os's operations, but for the paths in use, e.g. the exe
// running: they can be renamed, not replaced nor removed.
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

	return fops
}

// Restore puts back, the exe first, also files in use, e.g. the new exe
// running and its DLL loaded, moving those aside, and notes Restoring
// first, Failed once all is back; RemoveDiscarded deletes what was moved
// aside once it is no longer in use.
func TestRestoreInUse(t *testing.T) {
	t.Parallel()

	dir, staging, files := installed(t)
	j := &Journal{From: "v1.0.0", To: "v1.1.0"}

	err := Swap(dir, staging, files, j)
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
		if got := readFile(t, dir, f); got != want {
			t.Errorf("%s: %q, want %q", f, got, want)
		}
	}

	write(
		t,
		dir,
		map[string]string{DLLName + ".1" + DiscardExt: "older", "SimConnect.dll.x.discard": "mine"},
	)

	err = RemoveDiscarded(dir, j)
	if err != nil || readFile(t, dir, ExeName+DiscardExt) != "" ||
		readFile(t, dir, DLLName+".1"+DiscardExt) != "" ||
		readFile(t, dir, "SimConnect.dll.x.discard") != "mine" {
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

	err := Swap(dir, staging, files, j)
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

	err = restore(dir, j, fops)
	if !errors.Is(err, fs.ErrPermission) || j.State != Restoring ||
		readFile(t, dir, DLLName) != "new dll" || readFile(t, dir, ExeName) != "old exe" {
		t.Errorf("%v %+v", err, j)
	}

	saved, did, err := Recover(dir, "v1.0.0", nil)
	if err != nil || did != Restored || saved.State != Failed ||
		readFile(t, dir, DLLName) != "old dll" {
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

	_, confirmed, err := Confirm(dir, "v1.0.0")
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
	if err != nil || readFile(t, dir, ExeName+DiscardExt) != "" {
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

	err := Swap(dir, staging, files, j)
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
		readFile(t, dir, ExeName) != "new exe" || readFile(t, dir, ExeName+DiscardExt) != "" ||
		readFile(t, dir, "docs/reference.md"+DiscardExt) != "new reference" ||
		readFile(t, dir, "docs/reference.md") != "" {
		t.Errorf("%v %+v", err, j)
	}
}

// An update the new version confirmed just now isn't undone: its files
// stay, and the old ones may be gone already.
func TestRestoreConfirmed(t *testing.T) {
	t.Parallel()

	dir, staging, files := installed(t)
	j := &Journal{From: "v1.0.0", To: "v1.1.0"}

	err := Swap(dir, staging, files, j)
	if err != nil {
		t.Fatal(err)
	}

	_, confirmed, err := Confirm(dir, "v1.1.0")
	if err != nil || !confirmed {
		t.Fatal(err)
	}

	err = Restore(dir, j)
	if !errors.Is(err, ErrConfirmed) || readFile(t, dir, ExeName) != "new exe" {
		t.Errorf("%v", err)
	}

	// One of another update, confirmed, doesn't stop it.
	err = WriteJournal(dir, &Journal{From: "v0.9.0", To: "v1.0.0", State: Confirmed})
	if err == nil {
		err = Restore(dir, j)
	}

	if err != nil || readFile(t, dir, ExeName) != "old exe" {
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

		if err != nil || got != want || readFile(t, dir, filepath.Base(want)) != "running" {
			t.Fatalf("%q %v, want %q", got, err, want)
		}
	}
}

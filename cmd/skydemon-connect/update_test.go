package main

import (
	"archive/zip"
	"bytes"
	"context"
	"crypto/ed25519"
	"crypto/sha256"
	"errors"
	"fmt"
	"io/fs"
	"log"
	"os"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"testing/synctest"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/logfile"
	"github.com/saschagrunert/skydemon-connect/internal/settingsfile"
	"github.com/saschagrunert/skydemon-connect/internal/testutil"
	"github.com/saschagrunert/skydemon-connect/internal/tray"
	"github.com/saschagrunert/skydemon-connect/internal/update"
	"github.com/saschagrunert/skydemon-connect/internal/win"
)

// settle is a start's handling of the journal in dir, for version self:
// recoverJournal before the feed, confirmJournal as the tray starts. It
// returns the journal then and what the tray tells first.
func settle(dir, self string, l *log.Logger) (*update.Journal, string) {
	note, _ := recoverJournal(dir, self, nil, l)

	j, confirmNote := confirmJournal(dir, self, "", l)
	if note == "" {
		note = confirmNote.text
	}

	return j, note
}

// writeFiles writes files, name to content, into dir.
func writeFiles(t *testing.T, dir string, files map[string]string) {
	t.Helper()

	for name, body := range files {
		p := filepath.Join(dir, filepath.FromSlash(name))

		err := os.MkdirAll(filepath.Dir(p), 0o700)
		if err == nil {
			err = os.WriteFile(p, []byte(body), 0o600)
		}

		if err != nil {
			t.Fatal(err)
		}
	}
}

// oldApp is an app's folder of version v1.0.0, with the new version's
// files staged, and the staged update.
func oldApp(t *testing.T) (string, *update.Staged) {
	t.Helper()

	dir := t.TempDir()
	writeFiles(t, dir, map[string]string{
		"SkyDemonConnect.exe": "old exe", "SimConnect.dll": "old dll", "notes.txt": "mine",
	})

	staging := filepath.Join(dir, update.StagingName)
	writeFiles(t, staging, map[string]string{
		"SkyDemonConnect.exe": "new exe", "SimConnect.dll": "new dll", "docs/new.md": "new",
	})

	v, err := update.ParseVersion("v1.1.0")
	if err != nil {
		t.Fatal(err)
	}

	files := []string{"SimConnect.dll", "SkyDemonConnect.exe", "docs/new.md"}
	sums := map[string][sha256.Size]byte{}

	for _, f := range files {
		sums[f] = sha256.Sum256([]byte(testutil.ReadFile(t, staging, filepath.FromSlash(f))))
	}

	return dir, &update.Staged{
		Version: v, Channel: update.Releases, Dir: staging, Files: files, Sums: sums,
	}
}

// fakeChild is a copy started, which does what run says, then ends.
type fakeChild struct {
	done   chan struct{}
	killed bool
}

func (c *fakeChild) Done() <-chan struct{} { return c.done }

func (c *fakeChild) Kill() error {
	c.killed = true

	return nil
}

// starts records the copies started, and does with each what act says,
// by its options: confirm the update, end, or nothing.
type starts struct {
	mu       sync.Mutex
	args     [][]string
	children []*fakeChild
	act      func(dir string, args []string, c *fakeChild)
	dir      string
}

func (s *starts) start(_ string, args []string) (update.Child, error) {
	s.mu.Lock()
	defer s.mu.Unlock()

	c := &fakeChild{done: make(chan struct{})}

	s.args = append(s.args, args)
	s.children = append(s.children, c)

	if s.act != nil {
		s.act(s.dir, args, c)
	}

	return c, nil
}

// confirmAndEnd is a new version that confirms the update, as its tray
// starts, or for now, as -finish-update does, and then ends.
func confirmAndEnd(dir string, args []string, c *fakeChild) {
	if slices.Contains(args, "-finish-update") {
		_, _ = update.ConfirmFinish(dir, "v1.1.0")

		close(c.done)

		return
	}

	j, err := update.ReadJournal(dir)
	if err == nil && j.State == update.Pending {
		j.State = update.Confirmed
		_ = update.WriteJournal(dir, j)
	}
}

// logs is the log of a, as finish hands it to install: closing it notes
// closed, unless nil, and it is opened again as a's logger.
func logs(a *appUpdate, closed *bool) *update.HandOff {
	return &update.HandOff{
		Shut: func() {
			if closed != nil {
				*closed = true
			}
		},
		Reopen: reopenTo(a),
	}
}

// reopenTo opens the log again as a's logger.
func reopenTo(a *appUpdate) func() (*log.Logger, func()) {
	return func() (*log.Logger, func()) { return a.l, func() {} }
}

// skipped is the version a skips, "" for none.
func skipped(a *appUpdate) string {
	v, _ := a.skip()

	return v
}

// testUpdate is the updates of a copy of version v1.0.0 started with
// args, in dir, starting copies with s, logging to the buffer.
func testUpdate(
	t *testing.T,
	dir string,
	s *starts,
	args ...string,
) (*appUpdate, *testutil.Buffer) {
	t.Helper()

	l, out := testutil.Logger()
	c := flags(t, args...)
	a := newAppUpdate(c, filepath.Join(dir, "SkyDemonConnect.exe"),
		newLiveSettings(c, t.TempDir(), l), func() bool { return false }, l)
	a.self = "v1.0.0"
	a.start, a.release, a.retake = s.start, func() {}, func() error { return nil }
	a.running = func() bool { return false }
	pub, _ := testKey().Public().(ed25519.PublicKey)
	a.keys = &update.Keys{Stable: pub}

	return a, out
}

// A copy started by hand swaps in the update, starts it as it was started
// and is done once it confirmed: the old files wait as .old.
func TestInstallRestart(t *testing.T) {
	t.Parallel()

	dir, staged := oldApp(t)
	s := &starts{act: confirmAndEnd, dir: dir}
	a, out := testUpdate(t, dir, s, "-udp", "127.0.0.1")

	closed := false

	a.install(staged, true, logs(a, &closed))

	j, err := update.ReadJournal(dir)
	if err != nil || j.State != update.Confirmed || j.From != "v1.0.0" || j.To != "v1.1.0" {
		t.Fatalf("journal %+v %v\n%s", j, err, out)
	}

	if !closed || len(s.args) != 1 || !slices.Equal(s.args[0], []string{"-udp", "127.0.0.1"}) {
		t.Errorf("closed %v, started %q", closed, s.args)
	}

	for name, want := range map[string]string{
		"SkyDemonConnect.exe": "new exe", "SkyDemonConnect.exe.old": "old exe",
		"SimConnect.dll.old": "old dll", "docs/new.md": "new", "notes.txt": "mine",
	} {
		if got := testutil.ReadFile(t, dir, name); got != want {
			t.Errorf("%s: %q, want %q", name, got, want)
		}
	}

	if !strings.Contains(out.String(), "update: swapped in v1.1.0: replaced SimConnect.dll "+
		"SkyDemonConnect.exe, added docs/new.md") {
		t.Errorf("log:\n%s", out)
	}

	// The new version's tray, started, tells once, and deletes the old
	// files and the journal.
	synctest.Test(t, func(t *testing.T) {
		started, logs := testUpdate(t, dir, s)
		started.self = "v1.1.0"

		var opened []string

		started.open = func(url string) error {
			opened = append(opened, url)

			return nil
		}
		started.started()

		synctest.Wait()

		// A click on it opens the release's page.
		n := started.next()
		if n == nil || n.text != "Updated to v1.1.0 (Releases)." || n.show == nil {
			t.Fatalf("note %+v", n)
		}

		err = n.show()
		if err != nil || len(opened) != 1 || opened[0] !=
			"https://github.com/saschagrunert/skydemon-connect/releases/tag/v1.1.0" {
			t.Errorf("opened %q, %v", opened, err)
		}

		j, err = update.ReadJournal(dir)
		if testutil.ReadFile(t, dir, "SkyDemonConnect.exe.old") != "" || err != nil ||
			j.State != update.Done {
			t.Errorf("left: %+v %v\n%s", j, err, logs)
		}
	})
}

// A new version that ends before it confirmed, e.g. blocked, or doesn't
// confirm within a minute, is undone: the old files come back, the
// journal says it failed, and a copy started by hand starts again.
func TestInstallFails(t *testing.T) {
	t.Parallel()

	for name, act := range map[string]func(string, []string, *fakeChild){
		"ends":  func(_ string, _ []string, c *fakeChild) { close(c.done) },
		"hangs": nil,
	} {
		synctest.Test(t, func(t *testing.T) {
			dir, staged := oldApp(t)
			s := &starts{act: act, dir: dir}
			a, out := testUpdate(t, dir, s, "-name", "again")

			a.install(staged, true, logs(a, nil))

			for file, want := range map[string]string{
				"SkyDemonConnect.exe": "old exe", "SimConnect.dll": "old dll", "docs/new.md": "",
				"SkyDemonConnect.exe.old": "", "notes.txt": "mine",
			} {
				if got := testutil.ReadFile(t, dir, file); got != want {
					t.Errorf("%s: %s: %q, want %q", name, file, got, want)
				}
			}

			j, err := update.ReadJournal(dir)
			if err != nil || j.State != update.Failed || j.Told || skipped(a) != "v1.1.0" {
				t.Errorf("%s: journal %+v %v", name, j, err)
			}

			if len(s.args) != 2 || !slices.Equal(s.args[1], []string{"-name", "again"}) ||
				(act == nil) != s.children[0].killed || s.children[1].killed {
				t.Errorf("%s: started %q, killed %v", name, s.args, s.children[0].killed)
			}

			if !strings.Contains(out.String(), "update: v1.0.0 back, as v1.1.0 ") {
				t.Errorf("%s: log\n%s", name, out)
			}

			// Its tray tells once.
			_, note := settle(dir, "v1.0.0", a.l)
			if note != "The update to v1.1.0 didn't work, so v1.0.0 stays; "+
				"SkyDemonConnect.previous.log says why." {
				t.Errorf("%s: note %q", name, note)
			}

			_, note = settle(dir, "v1.0.0", a.l)
			if note != "" {
				t.Errorf("%s: told twice: %q", name, note)
			}
		})
	}
}

// A copy MSFS started installs the update as it ends, MSFS closed,
// through -finish-update, keeping -no-route, and starts nothing after.
func TestInstallFinish(t *testing.T) {
	t.Parallel()

	dir, staged := oldApp(t)
	s := &starts{act: confirmAndEnd, dir: dir}
	a, _ := testUpdate(t, dir, s, "-auto", "-no-route")

	a.install(staged, false, logs(a, nil))

	if len(s.args) != 1 || !slices.Equal(s.args[0], []string{"-finish-update", "-no-route"}) ||
		testutil.ReadFile(t, dir, "SkyDemonConnect.exe") != "new exe" {
		t.Errorf("started %q", s.args)
	}

	if got := finishArgs(flags(t)); !slices.Equal(got, []string{"-finish-update"}) {
		t.Errorf("finish args %q", got)
	}

	// -no-route of the settings isn't passed on: -finish-update reads
	// them anew, which the Settings may have turned the routes on in
	// since.
	c := withSettings(flags(t, "-auto"), map[string]string{optNoRoute: "true"})
	if got := finishArgs(&c); !c.noRoute || !slices.Equal(got, []string{"-finish-update"}) {
		t.Errorf("settings' -no-route: finish args %q", got)
	}
}

// A swap that can't be done, e.g. as a virus scanner took the new exe,
// leaves the old version, which a copy started by hand starts again;
// that version isn't downloaded or installed again, so that the copy
// doesn't quit for it again and again, and its tray tells once.
func TestInstallSwapFails(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		dir, staged := oldApp(t)
		s := &starts{dir: dir}
		a, out := testUpdate(t, dir, s)

		// Taken from the staging folder, e.g. by a virus scanner: the
		// swap's check of the staged files fails before it moves any, see
		// update.SwapStaged; a swap that fails midway and puts back what
		// it moved is the update package's test.
		a.swap = func(dir string, staged *update.Staged, j *update.Journal) error {
			err := os.Remove(filepath.Join(staged.Dir, "SkyDemonConnect.exe"))
			if err != nil {
				t.Fatal(err)
			}

			return update.SwapStaged(dir, staged, j)
		}

		a.install(staged, true, logs(a, nil))

		if testutil.ReadFile(t, dir, "SkyDemonConnect.exe") != "old exe" ||
			testutil.ReadFile(t, dir, "SimConnect.dll") != "old dll" || len(s.args) != 1 ||
			skipped(a) != "v1.1.0" ||
			!strings.Contains(out.String(), "couldn't swap in v1.1.0, so v1.0.0 stays") {
			t.Errorf("started %q, failed %q\n%s", s.args, skipped(a), out)
		}

		// The copy started again: v1.1.0 isn't downloaded, nor due, for
		// an hour, unless asked. Its first check waits LaterCheck, as the
		// staging folder was left.
		again, logs := testUpdate(t, dir, s)
		again.u = again.updater(newAppSource(t))
		again.started()
		again.run()

		time.Sleep(update.LaterCheck)
		synctest.Wait()

		if again.u.Staged() != nil || again.due() ||
			!strings.Contains(logs.String(), "v1.1.0 couldn't be swapped in; tried again from") ||
			!strings.HasPrefix(again.notice(), "The update to v1.1.0 couldn't be put in place") {
			t.Errorf("staged again\n%s", logs)
		}

		again.stopChecks()
	})
}

// A staged file changed since it was extracted, e.g. as a virus scanner
// took it, stops the install before anything is swapped: the version is
// held back as one whose files couldn't be swapped in, rather than
// extracted and tried again by each start, and a copy started by hand
// starts again.
func TestInstallStagedChanged(t *testing.T) {
	t.Parallel()

	dir, staged := oldApp(t)
	writeFiles(t, staged.Dir, map[string]string{"SimConnect.dll": "another dll"})

	s := &starts{dir: dir}
	a, out := testUpdate(t, dir, s)

	a.install(staged, true, logs(a, nil))

	j, err := update.ReadJournal(dir)
	if testutil.ReadFile(t, dir, "SimConnect.dll") != "old dll" || len(s.args) != 1 ||
		err != nil || j.State != update.Failed || !j.Retry || skipped(a) != "v1.1.0" ||
		!strings.Contains(out.String(), "v1.1.0 not installed, as its files changed") {
		t.Errorf("started %q, journal %+v %v\n%s", s.args, j, err, out)
	}
}

// restoreSpan is how long update.Installer, putting the old files back, tries to put the old
// files back: (restoreTries-1) × restoreEvery there, 9 × 1s, its first
// try at once. Freed halfway, a file is back at a later try.
const restoreSpan = 9 * time.Second

// heldFile makes the file name in dir one that can't be replaced, as a
// file held on Windows, e.g. by a virus scanner: a folder with a file in
// it, which no file can be renamed onto, and which can't be moved aside
// either, as every name update.Installer, putting the old files back, would move it to is taken, by
// such folders too, which can't be removed. Removing the folder frees
// it.
func heldFile(t *testing.T, dir, name string) {
	t.Helper()

	err := os.Remove(filepath.Join(dir, name))
	if err != nil && !errors.Is(err, fs.ErrNotExist) {
		t.Fatal(err)
	}

	files := map[string]string{name + "/held": "x", name + update.DiscardExt + "/held": "x"}
	for n := 1; n < 100; n++ {
		files[name+"."+strconv.Itoa(n)+update.DiscardExt+"/held"] = "x"
	}

	writeFiles(t, dir, files)
}

// held is a new version, started by install, that fails, holding
// SimConnect.dll as it ends, see heldFile.
func held(t *testing.T, dir string) *starts {
	t.Helper()

	return &starts{dir: dir, act: func(dir string, _ []string, c *fakeChild) {
		heldFile(t, dir, "SimConnect.dll")
		close(c.done)
	}}
}

// A new version that failed may hold a file a moment as it ends: putting
// the old ones back is tried again for a while.
func TestInstallUndoRetried(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		dir, staged := oldApp(t)
		a, out := testUpdate(t, dir, held(t, dir))

		go func() {
			// Halfway between two of its tries, not at one.
			time.Sleep(restoreSpan / 2)

			_ = os.RemoveAll(filepath.Join(dir, "SimConnect.dll"))
		}()

		a.install(staged, false, logs(a, nil))

		j, err := update.ReadJournal(dir)
		if err != nil || j.State != update.Failed ||
			testutil.ReadFile(t, dir, "SimConnect.dll") != "old dll" {
			t.Fatalf("journal %+v %v\n%s", j, err, out)
		}
	})
}

// Still held, the journal says Restoring: nothing is installed
// meanwhile, and the next start puts back the rest, and tells.
func TestInstallUndoHeld(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		dir, staged := oldApp(t)
		a, out := testUpdate(t, dir, held(t, dir))

		a.install(staged, false, logs(a, nil))

		if !update.Unfinished(dir) || testutil.ReadFile(t, dir, "SimConnect.dll.old") != "old dll" {
			t.Fatalf("old file gone\n%s", out)
		}

		_, note := settle(dir, "v1.0.0", a.l)
		if note != fmt.Sprintf(heldText, "v1.1.0") || !update.Unfinished(dir) {
			t.Errorf("still held: %q", note)
		}

		_, note = settle(dir, "v1.0.0", a.l)
		if note != "" || !update.Unfinished(dir) {
			t.Errorf("still held, told twice: %q", note)
		}

		err := os.RemoveAll(filepath.Join(dir, "SimConnect.dll"))
		if err != nil {
			t.Fatal(err)
		}

		_, note = settle(dir, "v1.0.0", a.l)
		if !strings.HasPrefix(note, "The update to v1.1.0 didn't work") || update.Unfinished(dir) ||
			testutil.ReadFile(t, dir, "SimConnect.dll") != "old dll" {
			t.Errorf("not put back: %q", note)
		}
	})
}

// recoverAtStart works in the folder of the exe, if it is known, and the
// tray tells what it found first.
func TestRecoverAtStart(t *testing.T) {
	t.Parallel()

	l := testutil.Log(t)
	dir := t.TempDir()
	writeFiles(t, dir, map[string]string{update.JournalName: "{"})

	if note, next := recoverAtStart("SkyDemonConnect.exe", l); note != "" || next != goOn {
		t.Errorf("without a path: %q %v", note, next)
	}

	for exe, want := range map[string]bool{
		"": false, "SkyDemonConnect.exe": false, filepath.Join(dir, "SkyDemonConnect.exe"): true,
	} {
		if got, ok := exeDir(exe); ok != want || (ok && got != dir) {
			t.Errorf("%q: %q %v", exe, got, ok)
		}
	}

	note, next := recoverAtStart(filepath.Join(dir, "SkyDemonConnect.exe"), l)
	if note != fmt.Sprintf(journalText, update.JournalName) || next != goOn {
		t.Errorf("note %q", note)
	}

	a, _ := testUpdate(t, dir, &starts{})
	a.tell(note)
	a.started()

	if got := a.next(); got == nil || got.text != note || got.title != tray.UpdatesTitle ||
		!got.greets || got.reply || got.show != nil {
		t.Errorf("told %+v", got)
	}

	if got := a.next(); got != nil {
		t.Errorf("told twice: %+v", got)
	}
}

// A swap that failed and couldn't put all old files back at once, e.g.
// as a virus scanner holds one, tries again for a while.
func TestInstallSwapUndoHeld(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		dir, staged := oldApp(t)
		s := &starts{dir: dir}
		a, out := testUpdate(t, dir, s)

		a.swap = func(dir string, _ *update.Staged, j *update.Journal) error {
			err := os.Rename(filepath.Join(dir, "SimConnect.dll"),
				filepath.Join(dir, "SimConnect.dll.old"))
			if err != nil {
				t.Fatal(err)
			}

			heldFile(t, dir, "SimConnect.dll")

			j.State, j.Replaced = update.Restoring, []string{"SimConnect.dll"}

			go func() {
				// Halfway between two of its tries, not at one.
				time.Sleep(restoreSpan / 2)

				_ = os.RemoveAll(filepath.Join(dir, "SimConnect.dll"))
			}()

			return errors.Join(os.ErrPermission, update.WriteJournal(dir, j))
		}

		a.install(staged, false, logs(a, nil))

		j, err := update.ReadJournal(dir)
		if err != nil || j.State != update.Failed ||
			testutil.ReadFile(t, dir, "SimConnect.dll") != "old dll" {
			t.Errorf("journal %+v %v\n%s", j, err, out)
		}
	})
}

// An update being undone is put back by any version's start, e.g. the
// new one's, which MSFS started meanwhile.
func TestSettleJournalRestoring(t *testing.T) {
	t.Parallel()

	dir, _ := oldApp(t)

	err := os.Rename(filepath.Join(dir, "SimConnect.dll"), filepath.Join(dir, "SimConnect.dll.old"))
	if err == nil {
		err = update.WriteJournal(dir, &update.Journal{
			From:     "v1.0.0",
			To:       "v1.1.0",
			State:    update.Restoring,
			Replaced: []string{"SimConnect.dll"},
		})
	}

	if err != nil {
		t.Fatal(err)
	}

	j, note := settle(dir, "v1.1.0", testutil.Log(t))
	if j == nil || j.State != update.Failed ||
		note != "The update to v1.1.0 didn't work, so v1.0.0 stays; "+
			"SkyDemonConnect.previous.log says why." ||
		testutil.ReadFile(t, dir, "SimConnect.dll") != "old dll" {
		t.Errorf("%+v %q", j, note)
	}
}

// An update ready isn't due while one before is unfinished.
func TestNotDueUnfinished(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		dir, _ := oldApp(t)
		a, _ := testUpdate(t, dir, &starts{})

		stagedUpdate(t, a)
		defer a.stopChecks()

		for state, due := range map[update.State]bool{
			update.Pending: false, update.Restoring: false, update.Failed: true,
			update.Confirmed: true,
		} {
			err := update.WriteJournal(
				dir,
				&update.Journal{From: "v0.9.0", To: "v1.0.0", State: state},
			)
			if err != nil {
				t.Fatal(err)
			}

			if got := a.due(); got != due {
				t.Errorf("%s: due %v", state, got)
			}
		}
	})
}

// The journal of a pending update of other versions, e.g. with a copy
// extracted by hand since, is forgotten; none is nothing; a broken one
// is told, and keeps updates from installing.
func TestSettleJournal(t *testing.T) {
	t.Parallel()

	l := testutil.Log(t)
	dir := t.TempDir()

	j, note := settle(dir, "v1.0.0", l)
	if j != nil || note != "" {
		t.Errorf("none: %+v %q", j, note)
	}

	err := update.WriteJournal(dir, &update.Journal{
		From: "v0.9.0", To: "v1.1.0", State: update.Pending, Channel: "unstable",
	})
	if err != nil {
		t.Fatal(err)
	}

	j, note = settle(dir, "v1.0.0", l)

	_, err = update.ReadJournal(dir)
	if j != nil || note != "" || !errors.Is(err, fs.ErrNotExist) {
		t.Errorf("another's: %+v %q %v", j, note, err)
	}

	err = update.WriteJournal(dir, &update.Journal{
		From: "v0.9.0", To: "v1.1.0", State: update.Pending, Channel: "unstable",
	})
	if err != nil {
		t.Fatal(err)
	}

	j, note = settle(dir, "v1.1.0", l)
	if j == nil || j.State != update.Confirmed || note != "Updated to v1.1.0 (Unstable)." {
		t.Errorf("confirmed: %+v %q", j, note)
	}

	writeFiles(t, dir, map[string]string{update.JournalName: "{"})

	j, note = settle(dir, "v1.1.0", l)
	if j != nil || note != fmt.Sprintf(journalText, update.JournalName) ||
		!update.Unfinished(dir) ||
		skipped(&appUpdate{dir: dir}) != "" {
		t.Errorf("broken: %+v %q", j, note)
	}
}

// The journal of an update that the old copy, ended meanwhile, didn't
// undo is undone by the old version's next start.
func TestSettleJournalUndoes(t *testing.T) {
	t.Parallel()

	dir, staged := oldApp(t)

	err := update.SwapStaged(dir, staged, &update.Journal{From: "v1.0.0", To: "v1.1.0"})
	if err != nil {
		t.Fatal(err)
	}

	// The exe swaps last: as if the old copy got that far, then ended.
	err = os.Rename(filepath.Join(dir, "SkyDemonConnect.exe.old"),
		filepath.Join(dir, "SkyDemonConnect.exe"))
	if err != nil {
		t.Fatal(err)
	}

	j, note := settle(dir, "v1.0.0", testutil.Log(t))
	if j == nil || j.State != update.Failed || !j.Retry ||
		note != fmt.Sprintf(cutText, "v1.1.0", "v1.0.0") || skipped(&appUpdate{dir: dir}) == "" ||
		testutil.ReadFile(t, dir, "SimConnect.dll") != "old dll" ||
		testutil.ReadFile(t, dir, "docs/new.md") != "" {
		t.Errorf("%+v %q", j, note)
	}
}

// The old files are deleted once the old copy, which runs a moment
// still, lets go of them; what is left goes at the next start.
func TestCleanupOld(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		dir := t.TempDir()
		j := &update.Journal{State: update.Confirmed, Replaced: []string{"a.exe"}, Told: true}

		// A folder with a file in it can't be removed, as a running exe
		// can't be on Windows.
		writeFiles(t, dir, map[string]string{"a.exe.old/held": "x"})

		err := update.WriteJournal(dir, j)
		if err != nil {
			t.Fatal(err)
		}

		l, out := testutil.Logger()
		done := make(chan struct{})

		go func() {
			cleanupOld(t.Context(), dir, j, l)
			close(done)
		}()

		time.Sleep(3 * update.CleanupEvery)
		synctest.Wait()

		err = os.Remove(filepath.Join(dir, "a.exe.old", "held"))
		if err != nil {
			t.Fatal(err)
		}

		<-done

		saved, err := update.ReadJournal(dir)
		if err != nil || saved.State != update.Done || !strings.Contains(out.String(), "deleted") {
			t.Errorf("journal %+v %v\n%s", saved, err, out)
		}

		err = update.WriteJournal(dir, j)
		if err != nil {
			t.Fatal(err)
		}

		writeFiles(t, dir, map[string]string{"a.exe.old/held": "x"})
		cleanupOld(t.Context(), dir, j, l)

		if !strings.Contains(out.String(), "are left, deleted at the next start") {
			t.Errorf("log\n%s", out)
		}
	})
}

// -finish-update updates the plugin, unless -no-route, confirms the
// update for now and adds to the old copy's log; without an update to
// finish it fails.
func TestFinishUpdate(t *testing.T) {
	t.Parallel()

	for _, noRoute := range []bool{false, true} {
		dir := t.TempDir()
		logs := t.TempDir()
		writeFiles(t, logs, map[string]string{logfile.Name: "the old copy's log\n"})

		err := update.WriteJournal(dir, &update.Journal{
			From: "v1.0.0", To: version, State: update.Pending,
		})
		if err != nil {
			t.Fatal(err)
		}

		args := []string{"-finish-update"}
		if noRoute {
			args = append(args, "-no-route")
		}

		plugins := 0
		exe := filepath.Join(dir, "SkyDemonConnect.exe")

		// The plugin is updated once the update is confirmed, so that a
		// slow one can't make the old copy give up.
		plugin := func(*log.Logger) {
			plugins++

			j, err := update.ReadJournal(dir)
			if err != nil || j.State != update.Provisional {
				t.Errorf("plugin before the confirmation: %+v %v", j, err)
			}
		}

		code := finishUpdate(flags(t, args...), exe, plugin, logs)

		j, err := update.ReadJournal(dir)
		if code != 0 || err != nil || j.State != update.Provisional || j.Told ||
			plugins != map[bool]int{false: 1, true: 0}[noRoute] {
			t.Errorf("no-route %v: code %d, journal %+v %v, plugins %d", noRoute, code, j, err,
				plugins)
		}

		text := testutil.ReadFile(t, logs, logfile.Name)
		if !strings.HasPrefix(text, "the old copy's log\n") ||
			!strings.Contains(text, "MSFS starts it next time") {
			t.Errorf("log %q", text)
		}

		code = finishUpdate(flags(t, args...), exe, func(*log.Logger) { plugins++ }, logs)
		if code != exitError {
			t.Errorf("finished twice: %d", code)
		}
	}

	// An update to another version isn't this one's to finish.
	dir := t.TempDir()

	err := update.WriteJournal(
		dir,
		&update.Journal{From: "v1.0.0", To: "v9.9.9", State: update.Pending},
	)
	if err != nil {
		t.Fatal(err)
	}

	plugins := 0
	exe := filepath.Join(dir, "SkyDemonConnect.exe")

	code := finishUpdate(flags(t, "-finish-update"), exe, func(*log.Logger) { plugins++ }, dir)

	j, err := update.ReadJournal(dir)
	if code != exitError || plugins != 0 || err != nil || j.State != update.Pending {
		t.Errorf("another's: code %d, plugins %d, journal %+v %v", code, plugins, j, err)
	}
}

// testKey signs appSource's SHA256SUMS: never the app's key.
func testKey() ed25519.PrivateKey {
	return ed25519.NewKeyFromSeed(bytes.Repeat([]byte{7}, ed25519.SeedSize))
}

// appSource is an update.Source of one release, v1.1.0, for Releases,
// signed with testKey.
type appSource struct{ zip, sums []byte }

func newAppSource(t *testing.T) *appSource {
	t.Helper()

	var buf bytes.Buffer

	w := zip.NewWriter(&buf)

	for name, body := range map[string]string{
		update.ExeName: "MZ new", update.DLLName: "new dll",
	} {
		out, err := w.Create(name)
		if err == nil {
			_, err = out.Write([]byte(body))
		}

		if err != nil {
			t.Fatal(err)
		}
	}

	err := w.Close()
	if err != nil {
		t.Fatal(err)
	}

	return &appSource{
		zip:  buf.Bytes(),
		sums: fmt.Appendf(nil, "%x  SkyDemonConnect-v1.1.0.zip\n", sha256.Sum256(buf.Bytes())),
	}
}

func (*appSource) Latest(_ context.Context, channel update.Channel) ([]*update.Release, error) {
	if channel != update.Releases {
		return nil, update.ErrNoRelease
	}

	v, err := update.ParseVersion("v1.1.0")
	if err != nil {
		return nil, err
	}

	return []*update.Release{{
		Version: v, Tag: "v1.1.0",
		Zips: []update.Asset{{Name: "SkyDemonConnect-v1.1.0.zip", URL: "zip", Size: 0}},
		Sums: update.Asset{Name: "SHA256SUMS", URL: "sums"},
		Sig:  update.Asset{Name: update.SigName, URL: "sig"},
	}}, nil
}

func (s *appSource) Fetch(_ context.Context, a update.Asset, _ int64) ([]byte, error) {
	switch a.URL {
	case "zip":
		return s.zip, nil
	case "sig":
		return update.Sign(testKey(), s.sums), nil
	}

	return s.sums, nil
}

// updatesWindow is the settings window of a's settings and a.
func updatesWindow(a *appUpdate) *testSettings {
	return &testSettings{
		liveSettings: a.settings, window: &settingsWindow{s: a.settings, updates: a},
	}
}

// channel is the channel the updater would use, Off if unavailable.
func (a *appUpdate) channel() update.Channel {
	ch, _ := a.readChannel()

	return ch
}

// channelField is the Channel field of a's settings window.
func channelField(t *testing.T, a *appUpdate) win.FormField {
	t.Helper()

	return updatesWindow(a).field(t, labelChannel)
}

// notDueWithoutOwner checks that the update a, due, isn't while this
// copy can't tell when it started, which is logged once, out: the tray
// would quit and start again each minute.
func notDueWithoutOwner(t *testing.T, a *appUpdate, out *testutil.Buffer) {
	t.Helper()

	owner := a.owner
	a.owner = func() (update.Owner, error) { return update.Owner{}, errNoStart }
	a.installing.Store(false)

	defer func() { a.owner = owner }()

	for range 2 {
		if a.due() || a.installing.Load() {
			t.Error("due without the owner")
		}
	}

	if n := strings.Count(out.String(), "update: not installed, as this copy can't tell"); n != 1 {
		t.Errorf("logged %d times\n%s", n, out)
	}
}

// errNoStart is a process start that can't be told.
var errNoStart = errors.New("when this process started: access denied")

// The settings window chooses the channel, saved in the settings, and
// checks at once; with an update ready, it is due once MSFS isn't
// running, no flight is live, MSFS didn't start this copy, and it can
// tell when it started.
func TestUpdatesChannel(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		dir := t.TempDir()
		a, out := testUpdate(t, dir, &starts{})

		var running, connected bool

		a.running = func() bool { return running }
		a.connected = func() bool { return connected }
		a.u = a.updater(newAppSource(t))

		f := channelField(t, a)
		if f.Off != "" || f.Chosen != 0 ||
			!slices.Equal(f.Choices, []string{"Releases", "Unstable", "Off"}) {
			t.Fatalf("channel %+v", f)
		}

		if cmd := a.checkUpdates(); cmd.Off != "" {
			t.Errorf("check off: %q", cmd.Off)
		}

		a.run()
		defer a.stopChecks()

		w := updatesWindow(a)

		if msg := w.set(t, map[string]string{labelChannel: "1"}); msg !=
			"Saved: updates: Unstable, checking now." || a.channel() != update.Unstable {
			t.Errorf("unstable: %q", msg)
		}

		synctest.Wait()

		if a.due() {
			t.Error("due without an update")
		}

		msg := w.set(t, map[string]string{labelChannel: "0"})

		synctest.Wait()

		if a.channel() != update.Releases || msg != "Saved: updates: Releases, checking now." ||
			!strings.Contains(a.notice(), "v1.1.0 is downloaded") {
			t.Errorf("releases: %q\n%s", msg, out)
		}

		// Releases is the default, so choosing it takes the line out of
		// the settings.
		values, _, err := readSettings(a.settings.dir)
		if _, ok := values["updates"]; ok || err != nil {
			t.Errorf("settings %v %v", values, err)
		}

		for _, tc := range []struct {
			running, connected, auto, want bool
		}{
			{true, false, false, false},
			{false, true, false, false},
			{false, false, true, false},
			{false, false, false, true},
		} {
			running, connected, a.c.auto = tc.running, tc.connected, tc.auto

			if got := a.due(); got != tc.want || a.installing.Load() != tc.want {
				t.Errorf("%+v: due %v", tc, got)
			}
		}

		notDueWithoutOwner(t, a, out)

		if msg := w.set(t, map[string]string{labelChannel: "2"}); msg !=
			"Saved: updates off, staying at v1.0.0." || a.channel() != update.Off {
			t.Errorf("off: %q", msg)
		}

		if cmd := a.checkUpdates(); cmd.Off != updatesOffOff || channelField(t, a).Chosen != 2 {
			t.Errorf("check off %q", cmd.Off)
		}
	})
}

// An unreadable settings file mustn't bring back the channel at start,
// even with an update already downloaded when the pilot turned it off.
func TestFinishSettingsUnreadable(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		dir, _ := oldApp(t)
		s := &starts{act: confirmAndEnd, dir: dir}
		a, _ := testUpdate(t, dir, s, "-auto")
		stagedUpdate(t, a)
		updatesWindow(a).set(t, map[string]string{labelChannel: "2"})

		if a.u.Staged() != nil {
			t.Fatal("update still due with updates off")
		}

		// A folder in the file's place fails a read on every OS.
		path := filepath.Join(a.settings.dir, settingsfile.Name)

		err := os.Rename(path, path+".backup")
		if err == nil {
			err = os.Mkdir(path, 0o700)
		}

		if err != nil {
			t.Fatal(err)
		}

		if a.finish(func() {}, reopenTo(a)) || len(s.args) != 0 {
			t.Errorf("installed with unreadable settings: %v", s.args)
		}
	})
}

// Checks resume when the file can be read again. An explicit -updates
// takes precedence even while the file can't be read.
func TestChannelSettingsUnreadable(t *testing.T) {
	t.Parallel()

	a, _ := testUpdate(t, t.TempDir(), &starts{})
	a.u = a.updater(newAppSource(t))
	explicit, _ := testUpdate(t, t.TempDir(), &starts{}, "-updates=unstable")
	explicit.settings.dir = a.settings.dir

	writeFiles(t, a.settings.dir, map[string]string{
		settingsfile.Name: strings.Repeat("#", maxSettingsFile+1),
	})

	if a.channel() != update.Off || explicit.channel() != update.Unstable {
		t.Error("unreadable settings should only disable the implicit channel")
	}

	f := channelField(t, a)
	if f.Off != settingsOffText || a.checkUpdates().Off != settingsOffText {
		t.Errorf("unreadable settings: channel %+v, check %q", f, a.checkUpdates().Off)
	}

	writeFiles(t, a.settings.dir, map[string]string{settingsfile.Name: "x\x01\x02y\r\n"})

	if _, ok := a.readChannel(); ok {
		t.Error("used a channel from garbled settings")
	}

	writeFiles(t, a.settings.dir, map[string]string{settingsfile.Name: "updates=unstable\n"})

	if a.channel() != update.Unstable {
		t.Error("channel didn't recover")
	}
}

// Check for updates now checks at once.
func TestCheckUpdates(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		a, _ := testUpdate(t, t.TempDir(), &starts{})
		a.u = a.updater(newAppSource(t))

		a.run()
		defer a.stopChecks()

		cmd := a.checkUpdates()
		if cmd.Off != "" || cmd.Run() != checkingText {
			t.Errorf("check %+v", cmd)
		}

		synctest.Wait()

		if !strings.Contains(a.notice(), "v1.1.0 is downloaded") {
			t.Error("not checked")
		}
	})
}

// An update a check not asked for downloaded is told while MSFS runs,
// once, by the EFB app only, as it installs once MSFS is closed; not while
// MSFS isn't running, as it installs at once then, and "Updated to"
// follows. What Check for updates now finds is a reply.
func TestDownloadedNotice(t *testing.T) {
	t.Parallel()

	for _, running := range []bool{true, false} {
		synctest.Test(t, func(t *testing.T) {
			a, _ := testUpdate(t, t.TempDir(), &starts{})
			a.running = func() bool { return running }
			a.u = a.updater(newAppSource(t))

			a.run()
			defer a.stopChecks()

			synctest.Wait()

			n := a.next()

			switch {
			case !running && n != nil:
				t.Errorf("not running: %+v", n)
			case running && (n == nil || !n.efbOnly || n.reply || n.stale == nil || n.stale() ||
				n.text != "SkyDemonConnect v1.1.0 is downloaded: it installs once MSFS is closed."):
				t.Errorf("running: %+v", n)
			}

			if n := a.next(); n != nil {
				t.Errorf("running %v, told twice: %+v", running, n)
			}

			a.checkUpdates().Run()
			synctest.Wait()

			if n := a.next(); n == nil || !n.reply || !strings.Contains(n.text, "is downloaded") ||
				a.next() != nil {
				t.Errorf("running %v, asked: %+v", running, n)
			}
		})
	}
}

// The channel and Check for updates now say why they can't be used: a
// development build, no exe path, a renamed exe, -updates given.
func TestUpdatesOff(t *testing.T) {
	t.Parallel()

	a, _ := testUpdate(t, t.TempDir(), &starts{})
	if off := channelField(t, a).Off; off != devBuildText || a.checkUpdates().Off != devBuildText {
		t.Errorf("dev build: %q", off)
	}

	a, _ = testUpdate(t, t.TempDir(), &starts{}, "-updates=unstable")
	a.u = a.updater(newAppSource(t))

	if f := channelField(t, a); f.Off != "-updates given at start" || f.Chosen != 1 ||
		a.checkUpdates().Off != "" || a.channel() != update.Unstable {
		t.Errorf("given: %+v", f)
	}

	// Without a folder for the settings, checking works all the same.
	l := testutil.Log(t)
	c := flags(t)
	a = newAppUpdate(c, filepath.Join(t.TempDir(), "SkyDemonConnect.exe"),
		newLiveSettings(c, "", l), nil, l)
	a.self = "v1.0.0"
	a.u = a.updater(newAppSource(t))

	if off := channelField(t, a).Off; off != noFolderText || a.checkUpdates().Off != "" {
		t.Errorf("no folder: %q", off)
	}

	a = newAppUpdate(c, "SkyDemonConnect.exe", newLiveSettings(c, "", l), nil, l)

	if off := a.off(nil); off != noExeText || a.due() || a.finish(nil, nil) {
		t.Errorf("no exe: %q", off)
	}

	// A renamed exe would start itself again after the swap: the zip
	// installs SkyDemonConnect.exe. In any case, the name is the same.
	renamed := filepath.Join(t.TempDir(), "SDC.exe")
	a = newAppUpdate(c, renamed, newLiveSettings(c, "", l), nil, l)
	a.unusable = updaterOff(renamed, "v1.0.0")
	a.u = nil

	if off := a.checkUpdates().Off; off != renamedText || a.due() || a.finish(nil, nil) {
		t.Errorf("renamed: %q", off)
	}

	if off := updaterOff(filepath.Join(t.TempDir(), "skydemonconnect.EXE"), "v1.0.0"); off != "" {
		t.Errorf("other case: off: %q", off)
	}

	// A development build says so, renamed or not.
	a = newAppUpdate(c, renamed, newLiveSettings(c, "", l), nil, l)
	if off := a.checkUpdates().Off; off != devBuildText {
		t.Errorf("renamed development build: %q", off)
	}
}

// stagedUpdate is a with v1.1.0 of newAppSource ready to install, its
// checks stopped.
func stagedUpdate(t *testing.T, a *appUpdate) {
	t.Helper()

	a.u = a.updater(newAppSource(t))
	a.run()
	a.u.CheckNow()

	synctest.Wait()

	if a.u.Staged() == nil {
		t.Fatal("nothing staged")
	}
}

// An update ready is installed as a copy MSFS started ends, MSFS closed,
// or by a copy whose tray quit for it; nothing is at the end of a copy
// started by hand, which the tray didn't end for it, nor, by any, as
// Windows ends the session.
func TestFinish(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		args              []string
		installing, ended bool
		want              bool
	}{
		{nil, false, false, false},
		{nil, true, false, true},
		{nil, true, true, false},
		{[]string{"-auto"}, false, false, true},
		{[]string{"-auto"}, false, true, false},
	} {
		synctest.Test(t, func(t *testing.T) {
			dir, _ := oldApp(t)
			s := &starts{act: confirmAndEnd, dir: dir}
			a, out := testUpdate(t, dir, s, tc.args...)

			stagedUpdate(t, a)
			a.installing.Store(tc.installing)
			a.ended.Store(tc.ended)

			closed := false
			got := a.finish(func() { closed = true }, reopenTo(a))

			if got != tc.want || closed != tc.want || (len(s.args) == 1) != tc.want ||
				(testutil.ReadFile(t, dir, "SkyDemonConnect.exe") == "MZ new") != tc.want {
				t.Errorf("%+v: finished %v, started %q\n%s", tc, got, s.args, out)
			}
		})
	}
}

// Checks that don't end within checksWait keep the update from being
// installed: a copy MSFS started leaves it for later, one started by hand
// starts again.
func TestFinishChecksStuck(t *testing.T) {
	t.Parallel()

	for _, auto := range []bool{true, false} {
		synctest.Test(t, func(t *testing.T) {
			dir, _ := oldApp(t)
			s := &starts{act: confirmAndEnd, dir: dir}

			var args []string
			if auto {
				args = []string{"-auto"}
			}

			a, out := testUpdate(t, dir, s, args...)

			stagedUpdate(t, a)
			a.installing.Store(!auto)

			stuck := make(chan struct{})
			defer close(stuck)

			a.work.Go(func() { <-stuck })

			start := time.Now()
			got := a.finish(func() {}, reopenTo(a))

			if got == auto || time.Since(start) != checksWait ||
				testutil.ReadFile(t, dir, "SkyDemonConnect.exe") == "MZ new" ||
				!strings.Contains(out.String(), "gave up waiting for the update's checks") {
				t.Errorf("auto %v: finished %v after %v, started %q\n%s", auto, got,
					time.Since(start), s.args, out)
			}
		})
	}
}

// A copy MSFS started waits for MSFS to be gone, as it closes, before it
// installs the update, and leaves it for later if it isn't, or if MSFS
// runs after a Quit.
func TestFinishWaitsForMSFS(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		closed, closes bool
		wait           time.Duration
	}{
		{closed: true, closes: true, wait: msfsExitWait / 2},
		{closed: true, closes: false, wait: msfsExitWait},
		// A Quit while MSFS runs isn't kept waiting.
		{closed: false, closes: false, wait: 0},
	} {
		synctest.Test(t, func(t *testing.T) {
			dir, _ := oldApp(t)
			s := &starts{act: confirmAndEnd, dir: dir}
			a, out := testUpdate(t, dir, s, "-auto")

			stagedUpdate(t, a)

			start := time.Now()
			a.running = func() bool { return !tc.closes || time.Since(start) < msfsExitWait/2 }
			a.msfsClosed = func() bool { return tc.closed }

			got := a.finish(func() {}, reopenTo(a))

			if got != tc.closes || (len(s.args) == 1) != tc.closes || time.Since(start) != tc.wait {
				t.Errorf("%+v: finished %v after %v, started %q\n%s", tc, got, time.Since(start),
					s.args, out)
			}

			if !tc.closes && !strings.Contains(out.String(), "MSFS still runs, so v1.1.0 is "+
				"installed later") {
				t.Errorf("%+v: log\n%s", tc, out)
			}
		})
	}
}

// The end of a copy MSFS started fits in what a copy MSFS starts again
// waits for it: the routes' wait for MSFS and the plugin's install, or,
// where MSFS didn't close in time, which installs nothing, that wait and
// the update's own, each with the update's checks and a moment to close.
func TestEndWithinInstanceWait(t *testing.T) {
	t.Parallel()

	for _, end := range []time.Duration{
		routesWait + checksWait + time.Second,
		msfsExitWait + checksWait + msfsExitWait + time.Second,
	} {
		if end > instanceWait {
			t.Errorf("an end of %v, but instanceWait is %v", end, instanceWait)
		}
	}
}

// Windows ending the session while a copy MSFS started waits for MSFS
// to be gone stops the wait, and nothing is installed; once the routes'
// end waited for MSFS already, the update doesn't wait again.
func TestFinishSessionEndsInWait(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		dir, _ := oldApp(t)
		s := &starts{act: confirmAndEnd, dir: dir}
		a, out := testUpdate(t, dir, s, "-auto")

		stagedUpdate(t, a)

		start := time.Now()
		a.running = func() bool {
			if time.Since(start) >= time.Second {
				a.endSession()
			}

			return time.Since(start) < 2*time.Second
		}
		a.msfsClosed = func() bool { return true }

		got := a.finish(func() {}, reopenTo(a))

		if got || len(s.args) != 0 || time.Since(start) >= 2*time.Second ||
			testutil.ReadFile(t, dir, "SkyDemonConnect.exe") == "MZ new" {
			t.Errorf("finished %v after %v, started %q\n%s", got, time.Since(start), s.args, out)
		}
	})

	synctest.Test(t, func(t *testing.T) {
		dir, _ := oldApp(t)
		s := &starts{act: confirmAndEnd, dir: dir}
		a, out := testUpdate(t, dir, s, "-auto")

		stagedUpdate(t, a)

		start := time.Now()
		a.running = func() bool { return true }
		a.msfsClosed = func() bool { return true }
		a.msfsGone = func() bool { return true }

		if got := a.finish(func() {}, reopenTo(a)); got || time.Since(start) != 0 {
			t.Errorf("waited again: finished %v after %v\n%s", got, time.Since(start), out)
		}
	})

	// The session ends just as MSFS is gone, which the wait sees first:
	// no install either.
	synctest.Test(t, func(t *testing.T) {
		dir, _ := oldApp(t)
		s := &starts{act: confirmAndEnd, dir: dir}
		a, out := testUpdate(t, dir, s, "-auto")

		stagedUpdate(t, a)

		a.running = func() bool {
			a.endSession()

			return false
		}
		a.msfsClosed = func() bool { return true }

		got := a.finish(func() {}, reopenTo(a))
		if got || len(s.args) != 0 || testutil.ReadFile(t, dir, "SkyDemonConnect.exe") == "MZ new" {
			t.Errorf("gone as it ended: finished %v, started %q\n%s", got, s.args, out)
		}
	})
}

// A copy whose folder can't take an update stops checking, and the
// channel and Check for updates now say why.
func TestUpdatesNotWritable(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		// A file, which can't hold the update's folder, as a folder that
		// is read-only.
		dir := filepath.Join(t.TempDir(), "file")
		writeFiles(t, filepath.Dir(dir), map[string]string{"file": "x"})

		a, out := testUpdate(t, dir, &starts{})
		a.u = a.updater(newAppSource(t))
		a.run()

		synctest.Wait()

		if off := a.off(nil); off != notWritableText || a.checkUpdates().Off != notWritableText ||
			!strings.HasPrefix(a.notice(), "Updates can't be installed") {
			t.Errorf("off %q\n%s", off, out)
		}

		a.stopChecks()
	})
}

// -updates given goes before the settings', which the window can't
// change then.
func TestUpdatesGiven(t *testing.T) {
	t.Parallel()

	a, _ := testUpdate(t, t.TempDir(), &starts{}, "-updates=unstable")

	err := a.settings.save(settingsfile.Setting{Name: "updates", Value: "off"})
	if err != nil {
		t.Fatal(err)
	}

	if a.channel() != update.Unstable {
		t.Errorf("channel %v", a.channel())
	}

	plain, _ := testUpdate(t, t.TempDir(), &starts{})

	err = plain.settings.save(settingsfile.Setting{Name: "updates", Value: "off"})
	if err != nil {
		t.Fatal(err)
	}

	if plain.channel() != update.Off {
		t.Errorf("settings' channel %v", plain.channel())
	}
}

// The cleanup of the update before stops once an update is installed:
// it doesn't wait out its tries, nor remove the new update's journal.
func TestCleanupStops(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		dir := t.TempDir()
		j := &update.Journal{
			From: "v0.9.0", To: "v1.0.0", State: update.Confirmed, Replaced: []string{"a.exe"},
		}

		writeFiles(t, dir, map[string]string{"a.exe.old/held": "x"})

		err := update.WriteJournal(dir, j)
		if err != nil {
			t.Fatal(err)
		}

		a, out := testUpdate(t, dir, &starts{})
		a.started()

		time.Sleep(update.CleanupEvery)

		start := time.Now()

		a.stopChecks()

		if time.Since(start) != 0 || strings.Contains(out.String(), "are left") {
			t.Errorf("waited %v\n%s", time.Since(start), out)
		}

		// A cleanup that ends after a new update was swapped in leaves
		// its journal.
		next := &update.Journal{From: "v1.0.0", To: "v1.1.0", State: update.Pending}

		err = update.WriteJournal(dir, next)
		if err == nil {
			err = os.RemoveAll(filepath.Join(dir, "a.exe.old"))
		}

		if err != nil {
			t.Fatal(err)
		}

		cleanupOld(t.Context(), dir, j, a.l)

		if !update.Unfinished(dir) {
			t.Error("the new update's journal removed")
		}
	})
}

// An update isn't installed over one before that is unfinished, as MSFS's
// copy may find at its end; it waits, and isn't marked as failed.
func TestInstallWaitsUnfinished(t *testing.T) {
	t.Parallel()

	dir, staged := oldApp(t)
	s := &starts{dir: dir}
	a, out := testUpdate(t, dir, s, "-auto")

	err := update.WriteJournal(dir, &update.Journal{
		From: "v0.9.0", To: "v1.0.0", State: update.Restoring,
	})
	if err != nil {
		t.Fatal(err)
	}

	a.install(staged, false, logs(a, nil))

	if len(s.args) != 0 || !update.Unfinished(dir) || skipped(a) != "" ||
		!strings.Contains(out.String(), "update: v1.1.0 waits: ") {
		t.Errorf("started %q\n%s", s.args, out)
	}
}

// A copy started by hand whose tray quit for an update starts again
// without it if there is none any more, e.g. as the channel changed, or
// MSFS started meanwhile.
func TestFinishNoneAfterAll(t *testing.T) {
	t.Parallel()

	for _, msfs := range []bool{false, true} {
		synctest.Test(t, func(t *testing.T) {
			dir, _ := oldApp(t)
			s := &starts{dir: dir}
			a, out := testUpdate(t, dir, s, "-name", "again")

			if msfs {
				stagedUpdate(t, a)

				a.running = func() bool { return true }
			} else {
				a.u = a.updater(newAppSource(t))
			}

			a.installing.Store(true)

			closed := false
			got := a.finish(func() { closed = true }, reopenTo(a))

			if !got || !closed || len(s.args) != 1 ||
				!slices.Equal(s.args[0], []string{"-name", "again"}) ||
				testutil.ReadFile(t, dir, "SkyDemonConnect.exe") != "old exe" {
				t.Errorf("msfs %v: %v, started %q\n%s", msfs, got, s.args, out)
			}
		})
	}
}

// The single-instance mutex goes before the new copy starts, which would
// else find this one running.
func TestReleaseBeforeStart(t *testing.T) {
	t.Parallel()

	dir, staged := oldApp(t)

	var order []string

	s := &starts{dir: dir, act: func(dir string, args []string, c *fakeChild) {
		order = append(order, "start")

		confirmAndEnd(dir, args, c)
	}}
	a, _ := testUpdate(t, dir, s)

	a.release = func() { order = append(order, "release") }

	a.install(staged, true, logs(a, nil))

	if !slices.Equal(order, []string{"release", "start"}) {
		t.Errorf("order %q", order)
	}
}

// slowSource is a source whose check ends only a second after it is
// told to stop, and notes that it ended.
type slowSource struct {
	update.Source

	ended atomic.Bool
}

func (s *slowSource) Latest(ctx context.Context, _ update.Channel) ([]*update.Release, error) {
	<-ctx.Done()
	time.Sleep(time.Second)
	s.ended.Store(true)

	return nil, fmt.Errorf("slow: %w", ctx.Err())
}

// stopChecks waits for the checks and the cleanup to end, so that
// nothing of theirs happens during the install.
func TestStopChecksWaits(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		dir := t.TempDir()
		j := &update.Journal{
			From: "v0.9.0", To: "v1.0.0", State: update.Confirmed, Replaced: []string{"a.exe"},
			Told: true,
		}

		writeFiles(t, dir, map[string]string{"a.exe.old/held": "x"})

		err := update.WriteJournal(dir, j)
		if err != nil {
			t.Fatal(err)
		}

		src := &slowSource{Source: newAppSource(t)}
		a, out := testUpdate(t, dir, &starts{})
		a.u = a.updater(src)
		a.started()
		a.run()
		a.u.CheckNow()

		synctest.Wait()

		a.stopChecks()

		if !src.ended.Load() {
			t.Error("the check still runs")
		}

		before := out.String()

		time.Sleep(update.Every)
		synctest.Wait()

		if out.String() != before {
			t.Errorf("after stopChecks:\n%s", strings.TrimPrefix(out.String(), before))
		}
	})
}

// Without its own path, a copy reads no journal, not even one in the
// folder it runs in, e.g. MSFS's. Not in parallel: t.Chdir changes the
// process's folder.
func TestRecoverAtStartNoPath(t *testing.T) {
	dir := t.TempDir()
	writeFiles(t, dir, map[string]string{update.JournalName: "{"})
	t.Chdir(dir)

	for _, exe := range []string{"", "SkyDemonConnect.exe"} {
		if note, next := recoverAtStart(exe, testutil.Log(t)); note != "" || next != goOn {
			t.Errorf("%q: %q %v", exe, note, next)
		}
	}
}

// A new version that finds the update being undone, and so puts the old
// one's files back, its exe too, starts that in its place, as it was
// started, before it touches anything else.
func TestRecoverHandsOver(t *testing.T) {
	t.Parallel()

	dir, staged := oldApp(t)

	j := &update.Journal{From: "v1.0.0", To: "v1.1.0"}

	err := update.SwapStaged(dir, staged, j)
	if err == nil {
		j.State = update.Restoring
		err = update.WriteJournal(dir, j)
	}

	if err != nil {
		t.Fatal(err)
	}

	l, out := testutil.Logger()

	note, next := recoverJournal(dir, "v1.1.0", nil, l)
	if note != "" || next != handBack ||
		testutil.ReadFile(t, dir, "SkyDemonConnect.exe") != "old exe" {
		t.Fatalf("%q %v\n%s", note, next, out)
	}

	var order []string

	s := &starts{dir: dir, act: func(string, []string, *fakeChild) {
		order = append(order, "start")
	}}
	exe := filepath.Join(dir, "SkyDemonConnect.exe")

	release := func() { order = append(order, "release") }

	if handOver(exe, []string{"-auto"}, s.start, release, l) != nil ||
		!slices.Equal(order, []string{"release", "start"}) ||
		!slices.Equal(s.args[0], []string{"-auto"}) {
		t.Errorf("order %q, args %q", order, s.args)
	}

	// The old version, started so, tells.
	_, note = settle(dir, "v1.0.0", l)
	if !strings.HasPrefix(note, "The update to v1.1.0 didn't work") {
		t.Errorf("old version's note %q", note)
	}

	// The old version itself putting its files back stays.
	dir, staged = oldApp(t)
	j = &update.Journal{From: "v1.0.0", To: "v1.1.0"}

	err = update.SwapStaged(dir, staged, j)
	if err != nil {
		t.Fatal(err)
	}

	_, next = recoverJournal(dir, "v1.0.0", nil, l)
	if next != goOn {
		t.Error("the old version hands over to itself")
	}

	failing := func(string, []string) (update.Child, error) { return nil, errSim }
	if handOver(exe, nil, failing, func() {}, l) == nil {
		t.Error("handed over without a start")
	}
}

// Only a confirmed update's old files are deleted as the tray starts;
// a failed one's are the old version's own.
func TestStartedCleansConfirmedOnly(t *testing.T) {
	t.Parallel()

	for state, cleaned := range map[update.State]bool{
		update.Confirmed: true, update.Failed: false,
	} {
		synctest.Test(t, func(t *testing.T) {
			dir := t.TempDir()
			writeFiles(t, dir, map[string]string{"SkyDemonConnect.exe.old": "old"})

			err := update.WriteJournal(dir, &update.Journal{
				From: "v0.9.0", To: "v1.0.0", State: state, Told: true,
				Replaced: []string{"SkyDemonConnect.exe"},
			})
			if err != nil {
				t.Fatal(err)
			}

			a, _ := testUpdate(t, dir, &starts{})
			a.started()

			synctest.Wait()

			if (testutil.ReadFile(t, dir, "SkyDemonConnect.exe.old") == "") != cleaned {
				t.Errorf("%s: cleaned %v", state, !cleaned)
			}

			a.stopChecks()
		})
	}
}

// A new version that confirms just as it is ended for taking too long
// keeps the update, and a copy started by hand starts it again.
func TestInstallConfirmedLate(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		dir, staged := oldApp(t)

		var late *fakeChild

		s := &starts{dir: dir, act: func(_ string, _ []string, c *fakeChild) {
			if late == nil {
				late = c
			}
		}}
		a, out := testUpdate(t, dir, s)

		start := a.start
		a.start = func(exe string, args []string) (update.Child, error) {
			c, err := start(exe, args)

			return &confirmingKill{Child: c, dir: dir}, err
		}

		a.install(staged, true, logs(a, nil))

		j, err := update.ReadJournal(dir)
		if err != nil || j.State != update.Provisional || len(s.args) != 2 ||
			testutil.ReadFile(t, dir, "SkyDemonConnect.exe") != "new exe" ||
			!strings.Contains(out.String(), "confirmed as it was ended") {
			t.Errorf("journal %+v %v, started %q\n%s", j, err, s.args, out)
		}
	})
}

// confirmingKill is a child that confirms the update as it is killed.
type confirmingKill struct {
	update.Child

	dir string
}

func (c *confirmingKill) Kill() error {
	confirmAndEnd(c.dir, []string{"-finish-update"}, &fakeChild{done: make(chan struct{})})

	err := c.Child.Kill()
	if err != nil {
		return fmt.Errorf("kill: %w", err)
	}

	return nil
}

// A copy started while the old one waited for the new holds the
// single-instance mutex: it settles the update at its start, and the old
// copy neither undoes it nor starts again. Neither does one that can't
// tell whether another copy runs, which leaves it to the next start.
func TestInstallNoRetake(t *testing.T) {
	t.Parallel()

	for _, held := range []error{errOtherCopy, errSim} {
		synctest.Test(t, func(t *testing.T) {
			dir, staged := oldApp(t)
			s := &starts{dir: dir, act: func(_ string, _ []string, c *fakeChild) { close(c.done) }}
			a, out := testUpdate(t, dir, s)

			a.retake = func() error { return held }

			a.install(staged, true, logs(a, nil))

			j, err := update.ReadJournal(dir)
			if err != nil || j.State != update.Pending || len(s.args) != 1 ||
				testutil.ReadFile(t, dir, "SkyDemonConnect.exe") != "new exe" ||
				!strings.Contains(out.String(), "not undone here, as "+held.Error()) {
				t.Errorf("%v: journal %+v %v, started %q\n%s", held, j, err, s.args, out)
			}
		})
	}
}

// The old copy takes the single-instance mutex again before it undoes
// the update, and lets go of it once more before it starts itself again.
func TestUndoHoldsMutex(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		dir, staged := oldApp(t)

		var order []string

		s := &starts{dir: dir, act: func(_ string, _ []string, c *fakeChild) {
			order = append(order, "start")

			close(c.done)
		}}
		a, _ := testUpdate(t, dir, s)

		a.release = func() { order = append(order, "release") }
		a.retake = func() error {
			order = append(order, "retake")

			return nil
		}

		a.install(staged, true, logs(a, nil))

		want := []string{"release", "start", "retake", "release", "start"}
		if !slices.Equal(order, want) {
			t.Errorf("order %q, want %q", order, want)
		}
	})
}

// A new version that can't put the old one's exe back, as it is held,
// doesn't hand over: it tells, and the next start tries again.
func TestRecoverExeHeld(t *testing.T) {
	t.Parallel()

	dir, staged := oldApp(t)

	j := &update.Journal{From: "v1.0.0", To: "v1.1.0"}

	err := update.SwapStaged(dir, staged, j)
	if err == nil {
		j.State = update.Restoring
		err = update.WriteJournal(dir, j)
	}

	if err != nil {
		t.Fatal(err)
	}

	heldFile(t, dir, "SkyDemonConnect.exe")

	note, next := recoverJournal(dir, "v1.1.0", nil, testutil.Log(t))
	if next != goOn || note != fmt.Sprintf(heldText, "v1.1.0") || !update.Unfinished(dir) {
		t.Errorf("%q %v", note, next)
	}
}

// A copy of the old version that waited for the single-instance mutex,
// and takes it as the old copy lets go of it for the new one, gives way
// while the old copy runs, rather than take the update for one cut short
// and put the old files back as the new version confirms it.
func TestInstallGiveWay(t *testing.T) {
	t.Parallel()

	dir, staged := oldApp(t)
	installer := update.Owner{PID: 4242, Started: 133}
	alive := func(o update.Owner) bool { return o == installer }

	var (
		next atStart
		out  *testutil.Buffer
	)

	s := &starts{dir: dir, act: func(dir string, args []string, c *fakeChild) {
		var l *log.Logger

		l, out = testutil.Logger()
		_, next = recoverJournal(dir, "v1.0.0", alive, l)

		confirmAndEnd(dir, args, c)
	}}
	a, installed := testUpdate(t, dir, s)
	a.owner = func() (update.Owner, error) { return installer, nil }

	a.install(staged, true, logs(a, nil))

	j, err := update.ReadJournal(dir)
	if next != giveWay || err != nil || j.State != update.Confirmed ||
		testutil.ReadFile(t, dir, "SkyDemonConnect.exe") != "new exe" ||
		!strings.Contains(out.String(), "process 4242 installs v1.1.0 right now") {
		t.Errorf("next %v, journal %+v %v\n%s\n%s", next, j, err, installed, out)
	}
}

// -finish-update adds to the log the journal names, the installer's own
// as the main log was busy, if it is one of the logs; else to the main
// log.
func TestFinishUpdateLog(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		name, log, want string
	}{
		{"own", "SkyDemonConnect.123.log", "SkyDemonConnect.123.log"},
		{"main", logfile.Name, logfile.Name},
		{"not a log", "notes.txt", logfile.Name},
		{"none", "", logfile.Name},
	} {
		dir, logs := t.TempDir(), t.TempDir()
		writeFiles(t, logs, map[string]string{
			"SkyDemonConnect.123.log": "own\n", logfile.Name: "main\n", "notes.txt": "mine\n",
		})

		path := ""
		if tc.log != "" {
			path = filepath.Join(logs, tc.log)
		}

		err := update.WriteJournal(dir, &update.Journal{
			From: "v1.0.0", To: version, State: update.Pending, Log: path,
		})
		if err != nil {
			t.Fatal(err)
		}

		code := finishUpdate(flags(t, "-finish-update", "-no-route"),
			filepath.Join(dir, "SkyDemonConnect.exe"), func(*log.Logger) {}, logs)

		got := testutil.ReadFile(t, logs, tc.want)
		notes := testutil.ReadFile(t, logs, "notes.txt")

		if code != 0 || !strings.Contains(got, "MSFS starts it next time") ||
			!strings.HasSuffix(got, " bye\n") || notes != "mine\n" {
			t.Errorf("%s: code %d, %s: %q", tc.name, code, tc.want, got)
		}
	}
}

// The balloon of an update that failed names the log that says why: the
// installer's own of an earlier version, as the main log was busy, the
// installer's by its path in another folder than this copy's log, or
// else the one before.
func TestLogOf(t *testing.T) {
	t.Parallel()

	here := filepath.Join("x", logfile.Name)
	elsewhere := filepath.Join("y", logfile.Name)

	for _, tc := range []struct{ path, logPath, want string }{
		{"", "", logfile.Previous},
		{"", here, logfile.Previous},
		{here, "", logfile.Previous},
		{here, here, logfile.Previous},
		{elsewhere, here, elsewhere},
		{filepath.Join("X", logfile.Name), here, logfile.Previous}, // as Windows has folders
		{filepath.Join("x", "SkyDemonConnect.9.log"), "", "SkyDemonConnect.9.log"},
	} {
		if got := logOf(&update.Journal{Log: tc.path}, tc.logPath); got != tc.want {
			t.Errorf("%q, %q: %q, want %q", tc.path, tc.logPath, got, tc.want)
		}
	}
}

// A copy that can't start itself again logs that to its log, opened
// again.
func TestStartAgainFails(t *testing.T) {
	t.Parallel()

	a, _ := testUpdate(t, t.TempDir(), &starts{})
	a.start = update.StartChild
	a.exe = filepath.Join(t.TempDir(), "missing.exe")

	l, out := testutil.Logger()
	closed := 0
	h := &update.HandOff{
		Shut:   func() {},
		Reopen: func() (*log.Logger, func()) { return l, func() { closed++ } },
	}

	a.startAgain(h)
	h.Close()

	if !strings.Contains(out.String(), "update: start again: start ") || closed != 1 {
		t.Errorf("closed %d\n%s", closed, out)
	}
}

// The log opened again is closed before this version starts again, so
// that the copy started can move it aside, and once more as finish ends.
func TestHandOffClosesLog(t *testing.T) {
	t.Parallel()

	var order []string

	h := &update.HandOff{
		Shut: func() { order = append(order, "shut") },
		Reopen: func() (*log.Logger, func()) {
			order = append(order, "reopen")

			return testutil.Log(t), func() { order = append(order, "close") }
		},
	}

	a, _ := testUpdate(t, t.TempDir(), &starts{act: func(string, []string, *fakeChild) {
		order = append(order, "start")
	}})

	h.Again().Print("the update failed")
	a.startAgain(h)
	h.Close()

	if want := []string{"reopen", "close", "start"}; !slices.Equal(order, want) {
		t.Errorf("order %q, want %q", order, want)
	}
}

// A start of the new version that ends on an error of its own takes back
// its count toward putting the old version back, and says so; without a
// path, or a journal, nothing happens.
func TestEndedCleanly(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()

	err := update.WriteJournal(dir, &update.Journal{
		From: "v1.0.0", To: version, State: update.Provisional, Starts: 2,
	})
	if err != nil {
		t.Fatal(err)
	}

	l, out := testutil.Logger()
	endedCleanly(filepath.Join(dir, "SkyDemonConnect.exe"), l)
	endedCleanly("SkyDemonConnect.exe", l)
	endedCleanly(filepath.Join(t.TempDir(), "SkyDemonConnect.exe"), l)

	j, err := update.ReadJournal(dir)
	if err != nil || j.Starts != 1 || strings.Count(out.String(), "doesn't count") != 1 {
		t.Errorf("%+v %v\n%s", j, err, out)
	}
}

// An update undone after starts of its new version that logfile.Crashed names
// the crash log kept then, as the log before is of the short start that
// put the old version back; one kept long before isn't named.
func TestLogOfCrashed(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()
	logPath := filepath.Join(dir, logfile.Name)
	writeFiles(t, dir, map[string]string{logfile.Crash: "panic: boom\n"})

	j := &update.Journal{Starts: 4, At: time.Now()}
	if got := logOf(j, logPath); got != logfile.Crash {
		t.Errorf("logfile.Crashed: %q", got)
	}

	j.At = time.Now().Add(time.Hour)
	if got := logOf(j, logPath); got != logfile.Previous {
		t.Errorf("an old crash log: %q", got)
	}

	j.At, j.Starts = time.Now(), 0
	if got := logOf(j, logPath); got != logfile.Previous {
		t.Errorf("not undone after starts: %q", got)
	}
}

// The starts of a new version are told while they are counted, until its
// tray confirms it, not at each start after that.
func TestRecoverJournalTellsStarts(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		state update.State
		told  bool
	}{
		{update.Provisional, true},
		{update.Confirmed, false},
		{update.Done, false},
	} {
		dir := t.TempDir()

		err := update.WriteJournal(dir, &update.Journal{
			From: "v1.0.0", To: "v1.1.0", State: tc.state, Starts: 1,
		})
		if err != nil {
			t.Fatal(err)
		}

		l, buf := testutil.Logger()
		recoverJournal(dir, "v1.1.0", nil, l)

		if told := strings.Contains(buf.String(), "since the update from v1.0.0"); told != tc.told {
			t.Errorf("%s: told %v: %q", tc.state, told, buf.String())
		}
	}
}

// notice is the text of next, "" for nothing.
func (a *appUpdate) notice() string {
	if n := a.next(); n != nil {
		return n.text
	}

	return ""
}

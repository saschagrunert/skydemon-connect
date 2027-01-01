package appupdate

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
	"github.com/saschagrunert/skydemon-connect/internal/testutil"
	"github.com/saschagrunert/skydemon-connect/internal/tray"
	"github.com/saschagrunert/skydemon-connect/internal/update"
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

// oldApp is an app's folder of version v1.0.0, with the new version's
// files staged, and the staged update.
func oldApp(t *testing.T) (string, *update.Staged) {
	t.Helper()

	dir := t.TempDir()
	testutil.WriteFiles(t, dir, map[string]string{
		"SkyDemonConnect.exe": "old exe", "SimConnect.dll": "old dll", "notes.txt": "mine",
	})

	staging := filepath.Join(dir, update.StagingName)
	testutil.WriteFiles(t, staging, map[string]string{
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
func logs(a *Updates, closed *bool) *update.HandOff {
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
func reopenTo(a *Updates) func() (*log.Logger, func()) {
	return func() (*log.Logger, func()) { return a.l, func() {} }
}

// skipped is the version a skips, "" for none.
func skipped(a *Updates) string {
	v, _ := a.skip()

	return v
}

// testUpdate is the updates of a copy of version v1.0.0 started with
// args, in dir, starting copies with s, logging to the buffer: with
// -auto, MSFS started it, and -no-route is passed on to -finish-update.
// Its channel is Releases. Its updater is a development build's, which
// never checks, until a test makes its own, see updater.
func testUpdate(
	t *testing.T,
	dir string,
	s *starts,
	args ...string,
) (*Updates, *testutil.Buffer) {
	t.Helper()

	l, out := testutil.Logger()
	finishArgs := []string{"-finish-update"}

	if slices.Contains(args, "-no-route") {
		finishArgs = append(finishArgs, "-no-route")
	}

	a := New(&Config{
		Log: l, Version: "dev", Exe: filepath.Join(dir, "SkyDemonConnect.exe"),
		Auto: slices.Contains(args, "-auto"), Args: args, FinishArgs: finishArgs,
		Channel:   func() (update.Channel, bool) { return update.Releases, true },
		Running:   func() bool { return false },
		Connected: func() bool { return false },
		Start:     s.start, Release: func() {}, Retake: func() error { return nil },
		Owner: func() (update.Owner, error) { return update.Owner{PID: 1, Started: 1}, nil },
		Swap:  update.SwapStaged,
		Waits: Waits{
			Checks: 4 * time.Second, SessionEnd: 3 * time.Second, MSFSExit: msfsExitWait,
			MSFSPoll: 250 * time.Millisecond,
		},
	})
	a.cfg.Version = "v1.0.0"
	pub, _ := testKey().Public().(ed25519.PublicKey)
	a.keys = &update.Keys{Stable: pub}

	return a, out
}

// msfsExitWait is the app's Waits.MSFSExit.
const msfsExitWait = 8 * time.Second

// testChannel is the channel of the updates, as a test sets it, and
// whether it can be told, see Config.Channel.
type testChannel struct {
	ch     atomic.Int64
	unread atomic.Bool
}

// useChannel has a read its channel of the test's, Releases at first,
// before its updater is made.
func useChannel(a *Updates) *testChannel {
	c := new(testChannel)
	a.cfg.Channel = c.read

	return c
}

// read is the channel set, see Config.Channel.
func (c *testChannel) read() (update.Channel, bool) {
	return update.Channel(c.ch.Load()), !c.unread.Load()
}

// set sets the channel.
func (c *testChannel) set(ch update.Channel) { c.ch.Store(int64(ch)) }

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
		started.cfg.Version = "v1.1.0"

		var opened []string

		started.cfg.Open = func(url string) error {
			opened = append(opened, url)

			return nil
		}
		started.Started()

		synctest.Wait()

		// A click on it opens the release's page.
		n := started.Next()
		if n == nil || n.Text != "Updated to v1.1.0 (Releases)." || n.Show == nil {
			t.Fatalf("note %+v", n)
		}

		err = n.Show()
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
		a.cfg.Swap = func(dir string, staged *update.Staged, j *update.Journal) error {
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
		again.Started()
		again.Run()

		time.Sleep(update.LaterCheck)
		synctest.Wait()

		if again.u.Staged() != nil || again.Due() ||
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
	testutil.WriteFiles(t, staged.Dir, map[string]string{"SimConnect.dll": "another dll"})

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

	testutil.WriteFiles(t, dir, files)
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

// Recover works in the folder of the exe, if it is known, and the
// tray tells what it found first.
func TestRecoverAtStart(t *testing.T) {
	t.Parallel()

	l := testutil.Log(t)
	dir := t.TempDir()
	testutil.WriteFiles(t, dir, map[string]string{update.JournalName: "{"})

	if note, next := Recover("SkyDemonConnect.exe", "v1.0.0", nil, l); note != "" ||
		next != GoOn {
		t.Errorf("without a path: %q %v", note, next)
	}

	for exe, want := range map[string]bool{
		"": false, "SkyDemonConnect.exe": false, filepath.Join(dir, "SkyDemonConnect.exe"): true,
	} {
		if got, ok := ExeDir(exe); ok != want || (ok && got != dir) {
			t.Errorf("%q: %q %v", exe, got, ok)
		}
	}

	note, next := Recover(filepath.Join(dir, "SkyDemonConnect.exe"), "v1.0.0", nil, l)
	if note != fmt.Sprintf(journalText, update.JournalName) || next != GoOn {
		t.Errorf("note %q", note)
	}

	a, _ := testUpdate(t, dir, &starts{})
	a.Tell(note)
	a.Started()

	if got := a.Next(); got == nil || got.Text != note || got.Title != tray.UpdatesTitle ||
		!got.Greets || got.Reply || got.Show != nil {
		t.Errorf("told %+v", got)
	}

	if got := a.Next(); got != nil {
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

		a.cfg.Swap = func(dir string, _ *update.Staged, j *update.Journal) error {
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

			if got := a.Due(); got != due {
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

	testutil.WriteFiles(t, dir, map[string]string{update.JournalName: "{"})

	j, note = settle(dir, "v1.1.0", l)
	if j != nil || note != fmt.Sprintf(journalText, update.JournalName) ||
		!update.Unfinished(dir) ||
		skipped(&Updates{dir: dir}) != "" {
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
		note != fmt.Sprintf(cutText, "v1.1.0", "v1.0.0") || skipped(&Updates{dir: dir}) == "" ||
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
		testutil.WriteFiles(t, dir, map[string]string{"a.exe.old/held": "x"})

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

		testutil.WriteFiles(t, dir, map[string]string{"a.exe.old/held": "x"})
		cleanupOld(t.Context(), dir, j, l)

		if !strings.Contains(out.String(), "are left, deleted at the next start") {
			t.Errorf("log\n%s", out)
		}
	})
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

// notDueWithoutOwner checks that the update a, due, isn't while this
// copy can't tell when it started, which is logged once, out: the tray
// would quit and start again each minute.
func notDueWithoutOwner(t *testing.T, a *Updates, out *testutil.Buffer) {
	t.Helper()

	owner := a.cfg.Owner
	a.cfg.Owner = func() (update.Owner, error) { return update.Owner{}, errNoStart }
	a.installing.Store(false)

	defer func() { a.cfg.Owner = owner }()

	for range 2 {
		if a.Due() || a.installing.Load() {
			t.Error("due without the owner")
		}
	}

	if n := strings.Count(out.String(), "update: not installed, as this copy can't tell"); n != 1 {
		t.Errorf("logged %d times\n%s", n, out)
	}
}

// errNoStart is a process start that can't be told; errOtherCopy the
// single-instance mutex, which another copy took meanwhile, and
// errNoMutex one that can't be taken.
var (
	errNoStart   = errors.New("when this process started: access denied")
	errOtherCopy = errors.New("another copy started meanwhile")
	errNoMutex   = errors.New("no mutex")
)

// With an update ready, of the channel now, which the checks take as it
// changes, it is due once MSFS isn't running, no flight is live, MSFS
// didn't start this copy, and it can tell when it started.
func TestUpdatesChannel(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		dir := t.TempDir()
		a, out := testUpdate(t, dir, &starts{})

		var running, connected bool

		a.cfg.Running = func() bool { return running }
		a.cfg.Connected = func() bool { return connected }
		channel := useChannel(a)
		a.u = a.updater(newAppSource(t))

		if cmd := a.CheckUpdates(); cmd.Off != "" {
			t.Errorf("check off: %q", cmd.Off)
		}

		a.Run()
		defer a.stopChecks()

		channel.set(update.Unstable)
		a.CheckNow()
		synctest.Wait()

		if a.Due() {
			t.Error("due without an update")
		}

		channel.set(update.Releases)
		a.CheckNow()
		synctest.Wait()

		if !strings.Contains(a.notice(), "v1.1.0 is downloaded") {
			t.Errorf("releases\n%s", out)
		}

		for _, tc := range []struct {
			running, connected, auto, want bool
		}{
			{true, false, false, false},
			{false, true, false, false},
			{false, false, true, false},
			{false, false, false, true},
		} {
			running, connected, a.cfg.Auto = tc.running, tc.connected, tc.auto

			if got := a.Due(); got != tc.want || a.installing.Load() != tc.want {
				t.Errorf("%+v: due %v", tc, got)
			}
		}

		notDueWithoutOwner(t, a, out)

		channel.set(update.Off)

		if cmd := a.CheckUpdates(); cmd.Off != updatesOffOff || a.Due() {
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
		channel := useChannel(a)
		stagedUpdate(t, a)
		channel.set(update.Off)

		if a.u.Staged() != nil {
			t.Fatal("update still due with updates off")
		}

		channel.unread.Store(true)

		if a.Finish(func() {}, reopenTo(a)) || len(s.args) != 0 {
			t.Errorf("installed with unreadable settings: %v", s.args)
		}

		if cmd := a.CheckUpdates(); cmd.Off != SettingsOffText {
			t.Errorf("check off %q", cmd.Off)
		}
	})
}

// Check for updates now checks at once.
func TestCheckUpdates(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		a, _ := testUpdate(t, t.TempDir(), &starts{})
		a.u = a.updater(newAppSource(t))

		a.Run()
		defer a.stopChecks()

		cmd := a.CheckUpdates()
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
			a.cfg.Running = func() bool { return running }
			a.u = a.updater(newAppSource(t))

			a.Run()
			defer a.stopChecks()

			synctest.Wait()

			n := a.Next()

			switch {
			case !running && n != nil:
				t.Errorf("not running: %+v", n)
			case running && (n == nil || !n.EFBOnly || n.Reply || n.Stale == nil || n.Stale() ||
				n.Text != "SkyDemonConnect v1.1.0 is downloaded: it installs once MSFS is closed."):
				t.Errorf("running: %+v", n)
			}

			if n := a.Next(); n != nil {
				t.Errorf("running %v, told twice: %+v", running, n)
			}

			a.CheckUpdates().Run()
			synctest.Wait()

			if n := a.Next(); n == nil || !n.Reply || !strings.Contains(n.Text, "is downloaded") ||
				a.Next() != nil {
				t.Errorf("running %v, asked: %+v", running, n)
			}
		})
	}
}

// Check for updates now says why it can't be used: a development build,
// no exe path, a renamed exe.
func TestUpdatesOff(t *testing.T) {
	t.Parallel()

	a, _ := testUpdate(t, t.TempDir(), &starts{})
	if off := a.CheckOff(); off != devBuildText || a.CheckUpdates().Off != devBuildText {
		t.Errorf("dev build: %q", off)
	}

	l := testutil.Log(t)
	a = New(&Config{Log: l, Version: "dev", Exe: "SkyDemonConnect.exe"})

	if off := a.CheckOff(); off != noExeText || a.Due() || a.Finish(nil, nil) {
		t.Errorf("no exe: %q", off)
	}

	// A renamed exe would start itself again after the swap: the zip
	// installs SkyDemonConnect.exe. In any case, the name is the same.
	renamed := filepath.Join(t.TempDir(), "SDC.exe")
	a = New(&Config{Log: l, Version: "v1.0.0", Exe: renamed})

	if off := a.CheckUpdates().Off; off != renamedText || a.Due() || a.Finish(nil, nil) {
		t.Errorf("renamed: %q", off)
	}

	if off := updaterOff(filepath.Join(t.TempDir(), "skydemonconnect.EXE"), "v1.0.0"); off != "" {
		t.Errorf("other case: off: %q", off)
	}

	// A development build says so, renamed or not.
	a = New(&Config{Log: l, Version: "dev", Exe: renamed})
	if off := a.CheckUpdates().Off; off != devBuildText {
		t.Errorf("renamed development build: %q", off)
	}
}

// Updates turned off for this run, e.g. as others may change the exe's
// folder, drop a working updater before Run: nothing is checked or
// installed, not even after the tray quit for an update, and no journal
// is written.
func TestTurnOff(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		dir := t.TempDir()
		testutil.WriteFiles(t, dir, map[string]string{"SkyDemonConnect.exe": "old exe"})

		s := &starts{act: confirmAndEnd, dir: dir}
		a, out := testUpdate(t, dir, s)
		a.u = a.updater(newAppSource(t))

		if off := a.CheckOff(); off != "" {
			t.Fatalf("off before: %q", off)
		}

		const why = "others may change its folder"

		a.TurnOff(why)
		a.Run()
		a.CheckNow()
		a.CheckUpdates().Run()

		synctest.Wait()

		a.Started()
		a.installing.Store(true) // as Due has it once the tray quits

		if a.u != nil || a.CheckOff() != why || a.CheckUpdates().Off != why || a.Due() ||
			a.Next() != nil {
			t.Errorf("updater kept %v, off %q, check off %q", a.u != nil, a.CheckOff(),
				a.CheckUpdates().Off)
		}

		if a.Finish(func() {}, reopenTo(a)) {
			t.Error("finished an update")
		}

		_, err := update.ReadJournal(dir)
		if err == nil || len(s.args) != 0 ||
			testutil.ReadFile(t, dir, "SkyDemonConnect.exe") != "old exe" {
			t.Errorf("journal: %v, started %q\n%s", err, s.args, out)
		}
	})
}

// stagedUpdate is a with v1.1.0 of newAppSource ready to install, its
// checks stopped.
func stagedUpdate(t *testing.T, a *Updates) {
	t.Helper()

	a.u = a.updater(newAppSource(t))
	a.Run()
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
			got := a.Finish(func() { closed = true }, reopenTo(a))

			if got != tc.want || closed != tc.want || (len(s.args) == 1) != tc.want ||
				(testutil.ReadFile(t, dir, "SkyDemonConnect.exe") == "MZ new") != tc.want {
				t.Errorf("%+v: finished %v, started %q\n%s", tc, got, s.args, out)
			}
		})
	}
}

// A copy whose tray quit to start again does so, as it was started, with
// its log and the single-instance mutex let go of first, also one that
// can't update itself, and one MSFS starts while no MSFS runs; an update
// ready stays for the copy started. Not one MSFS started once MSFS
// closed, nor as Windows ends the session.
func TestFinishRestart(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		name                        string
		args                        []string
		msfs, closed, renamed, ends bool
		want                        bool
	}{
		{name: "by hand", args: []string{"-name", "again"}, want: true},
		{name: "by hand, MSFS runs", msfs: true, want: true},
		{name: "renamed", renamed: true, want: true},
		{name: "by MSFS", args: []string{"-auto"}, msfs: true, want: true},
		{name: "by MSFS, renamed", args: []string{"-auto"}, renamed: true, want: true},
		{name: "as by MSFS, which doesn't run", args: []string{"-auto"}, want: true},
		{name: "by MSFS, which closed", args: []string{"-auto"}, msfs: true, closed: true},
		{name: "session ends", ends: true},
	} {
		synctest.Test(t, func(t *testing.T) {
			dir, _ := oldApp(t)

			var order []string

			s := &starts{dir: dir, act: func(string, []string, *fakeChild) {
				order = append(order, "start")
			}}
			a, out := testUpdate(t, dir, s, tc.args...)

			if tc.renamed {
				a.TurnOff(renamedText)
			} else {
				stagedUpdate(t, a)
			}

			a.cfg.Running = func() bool { return tc.msfs }
			a.cfg.MSFSClosed = func() bool { return tc.closed }
			a.cfg.Release = func() { order = append(order, "release") }
			a.ended.Store(tc.ends)

			a.RestartAtEnd()

			got := a.Finish(func() { order = append(order, "close") }, reopenTo(a))

			var want []string
			if tc.want {
				want = []string{"close", "release", "start"}
			}

			if got != tc.want || !slices.Equal(order, want) ||
				(tc.want && !slices.Equal(s.args[0], tc.args)) ||
				testutil.ReadFile(t, dir, "SkyDemonConnect.exe") != "old exe" {
				t.Errorf("%s: %v, %q, started %q\n%s", tc.name, got, order, s.args, out)
			}
		})
	}
}

// A copy the pilot has start again that can't be started says so in a
// box, with the log, which says why, let go of for the copy the pilot
// starts; one that can be started shows none.
func TestFinishRestartFails(t *testing.T) {
	t.Parallel()

	for _, fails := range []bool{true, false} {
		dir, _ := oldApp(t)
		s := &starts{dir: dir}
		a, out := testUpdate(t, dir, s)

		var order []string

		a.cfg.Start = func(exe string, args []string) (update.Child, error) {
			if fails {
				return nil, fs.ErrNotExist
			}

			return s.start(exe, args)
		}
		a.cfg.ShowError = func(text string) { order = append(order, text) }

		a.RestartAtEnd()
		a.Finish(func() {}, func() (*log.Logger, func()) {
			return a.l, func() { order = append(order, "log closed") }
		})

		var want []string
		if fails {
			want = []string{"log closed", notRestartedText}
		}

		if !slices.Equal(order, want) ||
			strings.Contains(out.String(), "update: start again: ") != fails {
			t.Errorf("fails %v: %q, log:\n%s", fails, order, out)
		}
	}
}

// Checks that don't end within Waits.Checks keep the update from being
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
			got := a.Finish(func() {}, reopenTo(a))

			// The log tells why nothing was installed.
			why := "update: the update's checks didn't stop; starting again"
			if auto {
				why = "update: the update's checks didn't stop, so v1.1.0 is installed later"
			}

			if got == auto || time.Since(start) != a.cfg.Waits.Checks ||
				testutil.ReadFile(t, dir, "SkyDemonConnect.exe") == "MZ new" ||
				!strings.Contains(out.String(), "gave up waiting for the update's checks") ||
				!strings.Contains(out.String(), why) {
				t.Errorf("auto %v: finished %v after %v, started %q\n%s", auto, got,
					time.Since(start), s.args, out)
			}
		})
	}
}

// An end that installs nothing only tells the checks to stop, without
// waiting for them: a copy started by hand whose tray didn't quit for an
// update, one MSFS started without an update ready, and any as Windows
// ends the session, where the wait would take Windows' time.
func TestFinishNoWait(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		name              string
		args              []string
		staged            bool
		installing, ended bool
	}{
		{"by hand", nil, true, false, false},
		{"by MSFS, none ready", []string{"-auto"}, false, false, false},
		{"session ends, by hand", nil, true, true, true},
		{"session ends, by MSFS", []string{"-auto"}, true, false, true},
	} {
		synctest.Test(t, func(t *testing.T) {
			dir, _ := oldApp(t)
			s := &starts{act: confirmAndEnd, dir: dir}
			a, out := testUpdate(t, dir, s, tc.args...)

			if tc.staged {
				stagedUpdate(t, a)
			} else {
				a.u = a.updater(newAppSource(t))
			}

			a.installing.Store(tc.installing)

			if tc.ended {
				a.EndSession()
			}

			stuck := make(chan struct{})
			defer close(stuck)

			a.work.Go(func() { <-stuck })

			start := time.Now()
			got := a.Finish(func() {}, reopenTo(a))

			if got || time.Since(start) != 0 || len(s.args) != 0 || a.context().Err() == nil ||
				strings.Contains(out.String(), "gave up waiting") {
				t.Errorf("%s: finished %v after %v, checks told %v, started %q\n%s", tc.name, got,
					time.Since(start), a.context().Err() != nil, s.args, out)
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
			a.cfg.Running = func() bool { return !tc.closes || time.Since(start) < msfsExitWait/2 }
			a.cfg.MSFSClosed = func() bool { return tc.closed }

			got := a.Finish(func() {}, reopenTo(a))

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
		a.cfg.Running = func() bool {
			if time.Since(start) >= time.Second {
				a.EndSession()
			}

			return time.Since(start) < 2*time.Second
		}
		a.cfg.MSFSClosed = func() bool { return true }

		got := a.Finish(func() {}, reopenTo(a))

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
		a.cfg.Running = func() bool { return true }
		a.cfg.MSFSClosed = func() bool { return true }
		a.cfg.MSFSGone = func() bool { return true }

		if got := a.Finish(func() {}, reopenTo(a)); got || time.Since(start) != 0 {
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

		a.cfg.Running = func() bool {
			a.EndSession()

			return false
		}
		a.cfg.MSFSClosed = func() bool { return true }

		got := a.Finish(func() {}, reopenTo(a))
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
		testutil.WriteFiles(t, filepath.Dir(dir), map[string]string{"file": "x"})

		a, out := testUpdate(t, dir, &starts{})
		a.u = a.updater(newAppSource(t))
		a.Run()

		synctest.Wait()

		if off := a.CheckOff(); off != notWritableText || a.CheckUpdates().Off != notWritableText ||
			!strings.HasPrefix(a.notice(), "Updates can't be installed") {
			t.Errorf("off %q\n%s", off, out)
		}

		a.stopChecks()
	})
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

		testutil.WriteFiles(t, dir, map[string]string{"a.exe.old/held": "x"})

		err := update.WriteJournal(dir, j)
		if err != nil {
			t.Fatal(err)
		}

		a, out := testUpdate(t, dir, &starts{})
		a.Started()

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

				a.cfg.Running = func() bool { return true }
			} else {
				a.u = a.updater(newAppSource(t))
			}

			a.installing.Store(true)

			closed := false
			got := a.Finish(func() { closed = true }, reopenTo(a))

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

	a.cfg.Release = func() { order = append(order, "release") }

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

		testutil.WriteFiles(t, dir, map[string]string{"a.exe.old/held": "x"})

		err := update.WriteJournal(dir, j)
		if err != nil {
			t.Fatal(err)
		}

		src := &slowSource{Source: newAppSource(t)}
		a, out := testUpdate(t, dir, &starts{})
		a.u = a.updater(src)
		a.Started()
		a.Run()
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
	testutil.WriteFiles(t, dir, map[string]string{update.JournalName: "{"})
	t.Chdir(dir)

	for _, exe := range []string{"", "SkyDemonConnect.exe"} {
		if note, next := Recover(exe, "v1.0.0", nil, testutil.Log(t)); note != "" ||
			next != GoOn {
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
	if note != "" || next != HandBack ||
		testutil.ReadFile(t, dir, "SkyDemonConnect.exe") != "old exe" ||
		!strings.Contains(out.String(), "as the update didn't work\n") {
		t.Fatalf("%q %v\n%s", note, next, out)
	}

	var order []string

	s := &starts{dir: dir, act: func(string, []string, *fakeChild) {
		order = append(order, "start")
	}}
	exe := filepath.Join(dir, "SkyDemonConnect.exe")

	release := func() { order = append(order, "release") }

	if HandOver(exe, []string{"-auto"}, s.start, release, l) != nil ||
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
	if next != GoOn {
		t.Error("the old version hands over to itself")
	}

	failing := func(string, []string) (update.Child, error) { return nil, errNoStart }
	if HandOver(exe, nil, failing, func() {}, l) == nil {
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
			testutil.WriteFiles(t, dir, map[string]string{"SkyDemonConnect.exe.old": "old"})

			err := update.WriteJournal(dir, &update.Journal{
				From: "v0.9.0", To: "v1.0.0", State: state, Told: true,
				Replaced: []string{"SkyDemonConnect.exe"},
			})
			if err != nil {
				t.Fatal(err)
			}

			a, _ := testUpdate(t, dir, &starts{})
			a.Started()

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

		start := a.cfg.Start
		a.cfg.Start = func(exe string, args []string) (update.Child, error) {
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

	for _, held := range []error{errOtherCopy, errNoMutex} {
		synctest.Test(t, func(t *testing.T) {
			dir, staged := oldApp(t)
			s := &starts{dir: dir, act: func(_ string, _ []string, c *fakeChild) { close(c.done) }}
			a, out := testUpdate(t, dir, s)

			a.cfg.Retake = func() error { return held }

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

		a.cfg.Release = func() { order = append(order, "release") }
		a.cfg.Retake = func() error {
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
// doesn't hand over: it tells, and the next start tries again. Why each
// held file stays is logged on the one line.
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
	heldFile(t, dir, "SimConnect.dll")

	l, out := testutil.Logger()

	note, next := recoverJournal(dir, "v1.1.0", nil, l)
	if next != GoOn || note != fmt.Sprintf(heldText, "v1.1.0") || !update.Unfinished(dir) {
		t.Errorf("%q %v", note, next)
	}

	if logged := out.String(); strings.Count(logged, "\n") != 1 ||
		!strings.Contains(logged, "SkyDemonConnect.exe") ||
		!strings.Contains(logged, "SimConnect.dll") {
		t.Errorf("log %q", logged)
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
		next AtStart
		out  *testutil.Buffer
	)

	s := &starts{dir: dir, act: func(dir string, args []string, c *fakeChild) {
		var l *log.Logger

		l, out = testutil.Logger()
		_, next = recoverJournal(dir, "v1.0.0", alive, l)

		confirmAndEnd(dir, args, c)
	}}
	a, installed := testUpdate(t, dir, s)
	a.cfg.Owner = func() (update.Owner, error) { return installer, nil }

	a.install(staged, true, logs(a, nil))

	j, err := update.ReadJournal(dir)
	if next != GiveWay || err != nil || j.State != update.Confirmed ||
		testutil.ReadFile(t, dir, "SkyDemonConnect.exe") != "new exe" ||
		!strings.Contains(out.String(), "process 4242 installs v1.1.0 right now") {
		t.Errorf("next %v, journal %+v %v\n%s\n%s", next, j, err, installed, out)
	}
}

// The balloon of an update that failed names the log that says why: the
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
	a.cfg.Start = update.StartChild
	a.cfg.Exe = filepath.Join(t.TempDir(), "missing.exe")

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
		From: "v1.0.0", To: "v1.1.0", State: update.Provisional, Starts: 2,
	})
	if err != nil {
		t.Fatal(err)
	}

	l, out := testutil.Logger()
	EndedCleanly(filepath.Join(dir, "SkyDemonConnect.exe"), "v1.1.0", l)
	EndedCleanly("SkyDemonConnect.exe", "v1.1.0", l)
	EndedCleanly(filepath.Join(t.TempDir(), "SkyDemonConnect.exe"), "v1.1.0", l)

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
	testutil.WriteFiles(t, dir, map[string]string{logfile.Crash: "panic: boom\n"})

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
func (a *Updates) notice() string {
	if n := a.Next(); n != nil {
		return n.Text
	}

	return ""
}

package update

import (
	"errors"
	"io/fs"
	"os"
	"path/filepath"
	"testing"
	"testing/synctest"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/testutil"
)

// StartChild starts a program, here the test binary running no test,
// whose end Done tells; a program that can't start is an error.
func TestStartChild(t *testing.T) {
	t.Parallel()

	c, err := StartChild(os.Args[0], []string{"-test.run=^$"})
	if err != nil {
		t.Fatal(err)
	}

	select {
	case <-c.Done():
	case <-time.After(time.Minute):
		_ = c.Kill()

		t.Fatal("didn't end")
	}

	_, err = StartChild(filepath.Join(t.TempDir(), "missing.exe"), nil)
	if err == nil {
		t.Error("started what isn't there")
	}
}

// watchedChild is a new version started, which ends as it is killed,
// confirming the update first with confirmOnKill.
type watchedChild struct {
	done          chan struct{}
	killed        bool
	confirmOnKill func()
}

func (c *watchedChild) Done() <-chan struct{} { return c.done }

func (c *watchedChild) Kill() error {
	c.killed = true

	if c.confirmOnKill != nil {
		c.confirmOnKill()
	}

	close(c.done)

	return nil
}

// awaitConfirm returns once the new version confirmed the update, or ended
// without, and ends one that doesn't confirm within confirmWait, unless
// it confirmed just then.
func TestAwaitConfirm(t *testing.T) {
	t.Parallel()

	confirm := func(dir string) func() {
		return func() {
			_ = WriteJournal(dir, &Journal{From: "v1.0.0", To: "v1.1.0", State: Confirmed})
		}
	}

	for _, tc := range []struct {
		name   string
		act    func(dir string, c *watchedChild)
		want   error
		killed bool
	}{
		{
			name: "confirms",
			act: func(dir string, _ *watchedChild) {
				time.Sleep(confirmWait / 2)
				confirm(dir)()
			},
		},
		{
			name: "ends",
			act:  func(_ string, c *watchedChild) { close(c.done) },
			want: errEnded,
		},
		{name: "hangs", want: errNotRun, killed: true},
		{
			name:   "confirms as it is killed",
			act:    func(dir string, c *watchedChild) { c.confirmOnKill = confirm(dir) },
			want:   ErrConfirmedLate,
			killed: true,
		},
	} {
		synctest.Test(t, func(t *testing.T) {
			dir := t.TempDir()
			c := &watchedChild{done: make(chan struct{})}

			err := WriteJournal(dir, &Journal{From: "v1.0.0", To: "v1.1.0", State: Pending})
			if err != nil {
				t.Fatal(err)
			}

			if tc.act != nil {
				go tc.act(dir, c)
			}

			synctest.Wait()

			err = awaitConfirm(dir, c, "v1.1.0")
			if !errors.Is(err, tc.want) || c.killed != tc.killed {
				t.Errorf("%s: %v, killed %v", tc.name, err, c.killed)
			}
		})
	}
}

// restoreRetrying doesn't try again an update its new version confirmed
// meanwhile: it stays, at once.
func TestRestoreRetryingConfirmed(t *testing.T) {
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

	slept := 0
	fops := osOps()
	fops.sleep = func(time.Duration) { slept++ }

	err = restoreRetrying(dir, j, fops)
	if !errors.Is(err, ErrConfirmed) || slept != 0 ||
		testutil.ReadFile(t, dir, ExeName) != "new exe" {
		t.Errorf("%v, slept %d", err, slept)
	}
}

// restoreRetrying tries again while a file is held, e.g. by the new
// version as it ends, and gives up after restoreTries, leaving the
// journal Restoring for the next start.
func TestRestoreRetrying(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		name   string
		freeAt int
		state  State
	}{
		{"held a moment", restoreTries / 2, Failed},
		{"held", restoreTries + 1, Restoring},
	} {
		dir, staging, files := installed(t)
		j := &Journal{From: "v1.0.0", To: "v1.1.0"}

		err := swapUnchecked(dir, staging, files, j)
		if err != nil {
			t.Fatal(err)
		}

		dll := filepath.Join(dir, DLLName)
		held, slept := true, 0
		fops := osOps()
		fops.rename = func(from, to string) error {
			if held && (from == dll || to == dll) {
				return fs.ErrPermission
			}

			return os.Rename(from, to)
		}
		fops.sleep = func(d time.Duration) {
			if d != restoreEvery {
				return
			}

			slept++
			held = slept < tc.freeAt
		}

		err = restoreRetrying(dir, j, fops)
		if j.State != tc.state || (tc.state == Failed) != (err == nil) {
			t.Errorf("%s: %v %v, slept %d", tc.name, j.State, err, slept)
		}

		if tc.state == Restoring && slept != restoreTries-1 {
			t.Errorf("%s: slept %d times, want %d", tc.name, slept, restoreTries-1)
		}

		if tc.state == Failed && testutil.ReadFile(t, dir, DLLName) != "old dll" {
			t.Errorf("%s: dll not back", tc.name)
		}
	}
}

// awaitPolls waits for confirmPolls looks, not for confirmWait by the
// clock, which goes on while the PC sleeps: the new version that
// confirms as the PC woke is taken, not ended. One that never confirms is
// ended after confirmPolls looks.
func TestAwaitPollsAsleep(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		name     string
		confirms bool
		want     error
	}{
		{"confirms", true, nil},
		{"hangs", false, errNotRun},
	} {
		synctest.Test(t, func(t *testing.T) {
			dir := t.TempDir()
			c := &watchedChild{done: make(chan struct{})}
			polls := make(chan time.Time)

			go func() {
				polls <- time.Now()

				// Asleep, for far longer than confirmWait.
				time.Sleep(10 * confirmWait)

				polls <- time.Now()

				if tc.confirms {
					_ = WriteJournal(dir, &Journal{From: "v1.0.0", To: "v1.1.0", State: Confirmed})
				}

				for range confirmPolls - 2 {
					select {
					case polls <- time.Now():
					case <-t.Context().Done():
						return
					}
				}
			}()

			err := awaitPolls(dir, c, "v1.1.0", polls)
			if !errors.Is(err, tc.want) || c.killed == tc.confirms {
				t.Errorf("%s: %v, killed %v", tc.name, err, c.killed)
			}
		})
	}
}

package update

import (
	"errors"
	"log"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"testing/synctest"

	"github.com/saschagrunert/skydemon-connect/internal/testutil"
)

// testInstaller is an Installer in dir, of v1.0.0, that notes in order
// what it does, swapping as swap does and starting as start does.
func testInstaller(
	t *testing.T,
	dir string,
	order *[]string,
	swap func(dir string, s *Staged, j *Journal) error,
	start func(args []string) (Child, error),
) (*Installer, *testutil.Buffer) {
	t.Helper()

	var out testutil.Buffer

	return &Installer{
		Dir: dir, Exe: "SkyDemonConnect.exe", Self: "v1.0.0", LogPath: "",
		Args: []string{"-auto"}, Finish: []string{"-finish-update"},
		Start: func(_ string, args []string) (Child, error) {
			*order = append(*order, "start "+strings.Join(args, " "))

			return start(args)
		},
		Release: func() { *order = append(*order, "release") },
		Retake: func() error {
			t.Error("took the mutex again")

			return nil
		},
		Owner: func() (Owner, error) { return Owner{PID: 1, Started: 1}, nil },
		Swap:  swap,
		Log:   log.New(&out, "", 0),
	}, &out
}

// testHandOff notes in order as it closes the log and opens it again.
func testHandOff(order *[]string, l *log.Logger) *HandOff {
	return &HandOff{
		Shut: func() { *order = append(*order, "shut") },
		Reopen: func() (*log.Logger, func()) {
			*order = append(*order, "reopen")

			return l, func() { *order = append(*order, "close") }
		},
	}
}

// A copy MSFS started swaps the update in, closes its log, lets go of the
// mutex, and starts the new version's -finish-update, which confirms it.
func TestInstallerInstalls(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		dir := t.TempDir()

		var order []string

		installer, out := testInstaller(t, dir, &order,
			func(dir string, _ *Staged, j *Journal) error {
				j.State = Pending

				return WriteJournal(dir, j)
			},
			func([]string) (Child, error) {
				err := WriteJournal(dir, &Journal{From: "v1.0.0", To: "v1.1.0", State: Confirmed})

				return &watchedChild{done: make(chan struct{})}, err
			})

		h := testHandOff(&order, installer.Log)
		installer.Install(
			&Staged{Version: mustParse(t, "v1.1.0"), Channel: Releases, Dir: t.TempDir()}, false, h)
		h.Close()

		want := []string{"shut", "release", "start -finish-update"}
		if !slices.Equal(order, want) ||
			!strings.Contains(out.String(), "swapped in v1.1.0: replaced none, added none") {
			t.Errorf("order %q, want %q\n%s", order, want, out)
		}
	})
}

// A swap that fails, for a copy started by hand, logs why, and when it
// is tried again, and starts this version again with its own options,
// its log closed and the mutex let go.
func TestInstallerSwapFails(t *testing.T) {
	t.Parallel()

	var order []string

	installer, out := testInstaller(t, t.TempDir(), &order,
		func(dir string, s *Staged, j *Journal) error {
			return stopped(dir, s.Files, j, ErrChanged, osOps())
		},
		func([]string) (Child, error) { return &watchedChild{done: make(chan struct{})}, nil })

	h := testHandOff(&order, installer.Log)
	staging := t.TempDir()
	installer.Install(
		&Staged{Version: mustParse(t, "v1.1.0"), Channel: Releases, Dir: staging}, true, h)
	h.Close()

	// The try marked, so that the start after it waits, see LaterCheck.
	_, err := os.Stat(filepath.Join(staging, triedName))

	want := []string{"shut", "release", "start -auto"}
	if !slices.Equal(order, want) || err != nil ||
		!strings.Contains(out.String(), "v1.1.0 not installed, as its files changed since they "+
			"were checked, so v1.0.0 stays, and v1.1.0 couldn't be swapped in; tried again from") {
		t.Errorf("order %q, want %q, marked %v\n%s", order, want, err, out)
	}
}

// A swap that fails before it began waits for the next try, and one that
// failed while it put the old files back tells that the next start puts
// back the rest, as one still can't, here as its folder is gone.
func TestInstallerSwapFailedStates(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		state State
		want  string
	}{
		{Pending, "update: v1.1.0 waits: " + errOffline.Error()},
		{Restoring, "update: couldn't swap in v1.1.0, and the files of v1.0.0 aren't all back " +
			"yet; the next start puts back the rest: " + errOffline.Error()},
	} {
		synctest.Test(t, func(t *testing.T) {
			var order []string

			installer, out := testInstaller(
				t,
				filepath.Join(t.TempDir(), "gone"),
				&order,
				func(string, *Staged, *Journal) error { return errOffline },
				func([]string) (Child, error) { return &watchedChild{done: make(chan struct{})}, nil },
			)

			j := &Journal{From: "v1.0.0", To: "v1.1.0", State: tc.state}
			installer.swapFailed(
				&Staged{Version: mustParse(t, "v1.1.0"), Channel: Releases, Dir: t.TempDir()}, j,
				errOffline)

			if !strings.Contains(out.String(), tc.want) {
				t.Errorf("%s: log\n%s\nwant %q", tc.state, out, tc.want)
			}
		})
	}
}

// A new version that doesn't start has the old files put back, and this
// version started again, which is logged to the log opened again.
func TestInstallerStartFails(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()

	var order []string

	starts := 0
	installer, out := testInstaller(t, dir, &order,
		func(dir string, _ *Staged, j *Journal) error {
			j.State = Pending

			return WriteJournal(dir, j)
		},
		func([]string) (Child, error) {
			starts++
			if starts == 1 {
				return nil, errOffline
			}

			return &watchedChild{done: make(chan struct{})}, nil
		})
	installer.Retake = func() error {
		order = append(order, "retake")

		return nil
	}

	h := testHandOff(&order, installer.Log)
	installer.Install(
		&Staged{Version: mustParse(t, "v1.2.0"), Channel: Releases, Dir: t.TempDir()}, true, h)
	h.Close()

	want := []string{
		"shut", "release", "start -auto", "retake", "reopen", "release", "close", "start -auto",
	}
	if !slices.Equal(order, want) ||
		!strings.Contains(out.String(), "update: v1.0.0 back, as v1.2.0 "+errOffline.Error()) {
		t.Errorf("order %q, want %q\n%s", order, want, out)
	}
}

// A swap that failed with several errors, e.g. its own and the restore's,
// is logged on one line, which gives each line its time and prefix.
func TestSwapFailedOneLine(t *testing.T) {
	t.Parallel()

	var order []string

	installer, out := testInstaller(t, t.TempDir(), &order, nil, nil)
	installer.swapFailed(&Staged{Version: mustParse(t, "v1.1.0"), Channel: Releases},
		&Journal{State: Pending}, errors.Join(errOffline, os.ErrPermission))

	if got := out.String(); strings.Count(got, "\n") != 1 ||
		!strings.Contains(got, "update: v1.1.0 waits: offline; permission denied") {
		t.Errorf("log %q", got)
	}
}

// A new version that didn't confirm the update, whose old files can't
// all be put back either, is logged on one line with both errors.
func TestWatchFailedOneLine(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		var order []string

		installer, out := testInstaller(t, filepath.Join(t.TempDir(), "gone"), &order, nil, nil)
		installer.Retake = func() error { return nil }

		h := testHandOff(&order, installer.Log)
		installer.watchFailed(&Staged{Version: mustParse(t, "v1.1.0"), Channel: Releases},
			&Journal{From: "v1.0.0", To: "v1.1.0", State: Pending}, errOffline, false, h)
		h.Close()

		if got := out.String(); strings.Count(got, "\n") != 1 ||
			!strings.Contains(got, "update: v1.0.0 ") ||
			!strings.Contains(got, " as v1.1.0 offline; ") {
			t.Errorf("log %q", got)
		}
	})
}

// Without its own start, which the journal needs for a copy started
// meanwhile to give way, nothing is swapped in: that is logged, and this
// version starts again.
func TestInstallerNoOwner(t *testing.T) {
	t.Parallel()

	var order []string

	installer, out := testInstaller(t, t.TempDir(), &order,
		func(string, *Staged, *Journal) error {
			t.Error("swapped in without the owner")

			return nil
		},
		func([]string) (Child, error) { return &watchedChild{done: make(chan struct{})}, nil })
	installer.Owner = func() (Owner, error) { return Owner{}, errOffline }

	h := testHandOff(&order, installer.Log)
	staging := t.TempDir()
	installer.Install(
		&Staged{Version: mustParse(t, "v1.1.0"), Channel: Releases, Dir: staging}, true, h)
	h.Close()

	_, err := os.Stat(filepath.Join(staging, triedName))

	want := []string{"shut", "release", "start -auto"}
	if !slices.Equal(order, want) || err != nil ||
		!strings.Contains(out.String(),
			"v1.1.0 not installed, so v1.0.0 stays: "+errOffline.Error()) {
		t.Errorf("order %q, want %q, marked %v\n%s", order, want, err, out)
	}
}

// mustParse is v as a Version.
func mustParse(t *testing.T, v string) Version {
	t.Helper()

	got, err := ParseVersion(v)
	if err != nil {
		t.Fatal(err)
	}

	return got
}

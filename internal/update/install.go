package update

import (
	"errors"
	"log"
	"strings"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/prose"
)

// HandOff is the log of a copy that installs an update: closed, by Shut,
// before the new version starts, which opens it anew, and opened again,
// by Reopen, to add to, should the update fail, and closed once more
// before this version starts again, or as the copy ends, see Close.
type HandOff struct {
	Shut   func()
	Reopen func() (*log.Logger, func())

	l    *log.Logger
	done func()
}

// Again is a logger to the log, opened again once.
func (h *HandOff) Again() *log.Logger {
	if h.l == nil {
		h.l, h.done = h.Reopen()
	}

	return h.l
}

// Close closes the log opened again, if it is.
func (h *HandOff) Close() {
	if h.done != nil {
		h.done()
	}

	h.l, h.done = nil, nil
}

// Installer installs a staged update over the copy that runs: it swaps
// the files, starts the new version, waits for it to confirm that it
// runs, and puts the old files back otherwise.
type Installer struct {
	// Dir is the exe's folder, Exe the exe, Self this copy's version and
	// LogPath its log, which the journal names for -finish-update.
	Dir, Exe, Self, LogPath string
	// Args are the options this copy was started with, Finish those of
	// the new version's -finish-update.
	Args, Finish []string
	// Start starts a copy of the exe, Release lets go of the
	// single-instance mutex for it, Retake takes it again, nil if it
	// could, else why not, e.g. as another copy holds it, or it can't
	// tell, Owner is this process, for the journal, or why it can't
	// tell, and Swap is SwapStaged: the real ones, or a test's.
	Start   func(exe string, args []string) (Child, error)
	Release func()
	Retake  func() error
	Owner   func() (Owner, error)
	Swap    func(dir string, s *Staged, j *Journal) error
	Log     *log.Logger
}

// Install swaps in s, starts it, and waits for it to confirm that it runs;
// otherwise it puts the old files back, and, with restart, starts this
// version again, as it does without swapping where in.Owner fails. With
// restart the new version starts with in.Args, as a copy started by hand
// whose tray quit for it, else with in.Finish, as a copy MSFS started
// ends.
func (in *Installer) Install(s *Staged, restart bool, h *HandOff) {
	// Left should the swap fail, also before it begins, as with
	// ErrChanged, which starts this version again: its first check then
	// waits, see LaterCheck.
	markTried(s.Dir)

	owner, err := in.Owner()
	if err == nil {
		j := &Journal{
			From: in.Self, To: s.Version.String(), Channel: s.Channel.String(), Installer: owner,
			Log: in.LogPath,
		}

		in.swapIn(s, j, restart, h)

		return
	}

	// Without its start, the journal would tell a copy started meanwhile
	// that this one ended, which then wouldn't give way to it.
	in.Log.Printf("update: %s not installed, so %s stays: %v", s.Version, in.Self, err)

	if restart {
		h.Shut()
		in.Release()
		in.StartAgain(h)
	}
}

// StartAgain starts this copy's exe again, as it was started, with the
// log closed, which the copy started opens, and reports whether it could,
// which the log says if not.
func (in *Installer) StartAgain(h *HandOff) bool {
	h.Close()

	_, err := in.Start(in.Exe, in.Args)
	if err != nil {
		h.Again().Printf("update: start again: %v", err)
	}

	return err == nil
}

// swapIn is Install of s, with j its journal, once it is known.
func (in *Installer) swapIn(s *Staged, j *Journal, restart bool, h *HandOff) {
	err := in.Swap(in.Dir, s, j)
	if err != nil {
		in.swapFailed(s, j, err)

		if restart {
			h.Shut()
			in.Release()
			in.StartAgain(h)
		}

		return
	}

	args := in.Args
	if !restart {
		args = in.Finish
	}

	in.Log.Printf("update: swapped in %s: replaced %s, added %s, removed %s, the old files kept "+
		"with %s until it runs; starting %s %s", s.Version, ListText(j.Replaced),
		ListText(j.Added), ListText(j.Removed), OldExt, in.Exe, strings.Join(args, " "))
	h.Shut()
	in.Release()

	err = in.watch(args, j.To)
	if err != nil {
		in.watchFailed(s, j, err, restart, h)
	}
}

// watchFailed undoes the update of s, of j, whose new version didn't
// confirm it, with err, and starts this version again, with restart:
// unless the new version confirmed it after all, or another copy started
// meanwhile, which settles it itself, or this copy can't take the
// single-instance mutex again, which leaves it to the next start.
func (in *Installer) watchFailed(s *Staged, j *Journal, err error, restart bool, h *HandOff) {
	if errors.Is(err, ErrConfirmedLate) {
		// It stays, but doesn't run: started anew, as it was.
		h.Again().Printf("update: %s %s", s.Version, prose.OneLineErr(err))

		if restart {
			in.StartAgain(h)
		}

		return
	}

	// A copy started meanwhile holds the mutex: the new version, as the
	// files are, which confirms the update or, after its starts failed,
	// undoes it; or another copy of this one, which gives way while this
	// process runs, and puts the old files back at the next start once it
	// ended. Without the mutex, as it can't tell, this copy doesn't touch
	// the files either: a copy may run that does.
	held := in.Retake()
	if held != nil {
		h.Again().Printf("update: %s %s; not undone here, as %v: the copy running settles it, "+
			"or the next start", s.Version, prose.OneLineErr(err), held)

		return
	}

	restoreErr := restoreGuarded(in.Dir, j)
	err = errors.Join(err, restoreErr)

	switch {
	case errors.Is(restoreErr, ErrConfirmed):
		// Confirmed after all, as the watch gave up: nothing put back.
		h.Again().Printf("update: %s stays, as %s", s.Version, prose.OneLineErr(restoreErr))
	case j.State == Restoring:
		h.Again().Printf("update: %s not all back yet, as %s %s; the next start puts back the "+
			"rest", in.Self, s.Version, prose.OneLineErr(err))
	default:
		h.Again().Printf("update: %s back, as %s %s", in.Self, s.Version, prose.OneLineErr(err))
	}

	if restart {
		in.Release()
		in.StartAgain(h)
	}
}

// swapFailed logs, and undoes, a swap of s, of j, that failed with err.
func (in *Installer) swapFailed(s *Staged, j *Journal, err error) {
	if j.State == Restoring {
		err = errors.Join(err, restoreGuarded(in.Dir, j))
	}

	switch {
	case j.State == Restoring:
		in.Log.Printf("update: couldn't swap in %s, and the files of %s aren't all back yet; "+
			"the next start puts back the rest: %s", s.Version, in.Self, prose.OneLineErr(err))

		return
	case j.State != Failed:
		in.Log.Printf("update: %s waits: %s", s.Version, prose.OneLineErr(err))

		return
	}

	next, why := j.Skip(time.Now())
	if next == "" {
		why = "is tried again"
	}

	what := "couldn't swap in " + s.Version.String()
	if errors.Is(err, ErrChanged) {
		what = s.Version.String() + " not installed, as its files changed since they were checked"
	}

	in.Log.Printf("update: %s, so %s stays, and %s %s: %s", what, in.Self, s.Version, why,
		prose.OneLineErr(err))
}

// watch starts the new version with args and waits until it confirmed
// the update to version want, see awaitConfirm.
func (in *Installer) watch(args []string, want string) error {
	p, err := in.Start(in.Exe, args)
	if err != nil {
		return err
	}

	return awaitConfirm(in.Dir, p, want)
}

// ListText is names joined, "none" for none, for a log line.
func ListText(names []string) string {
	if len(names) == 0 {
		return "none"
	}

	return strings.Join(names, " ")
}

package appupdate

import (
	"fmt"
	"log"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/background"
	"github.com/saschagrunert/skydemon-connect/internal/update"
)

// Finish installs the update ready, once the tray ended and the feed
// stopped. A copy whose tray quit for it installs it and starts the new
// version as this copy was started. A copy MSFS started installs it once
// MSFS closed, through the new version's -finish-update, so that MSFS
// starts that next time. An update not installed stays for the next
// start. A copy whose tray quit to start again, see RestartAtEnd, only
// does that: the copy started installs an update ready.
//
// closeLog closes the log, which the new version opens. reopen appends
// to it again, should the update fail, and returns how to close it
// again. Finish reports whether it went on to install or to start
// again, for the tests.
func (a *Updates) Finish(closeLog func(), reopen func() (*log.Logger, func())) bool {
	if a.restarts() {
		return a.finishAgain(closeLog, reopen)
	}

	if a.u == nil {
		return false
	}

	// Nothing is installed as Windows ends the session, nor by a copy
	// started by hand whose tray didn't quit for it, nor without an
	// update ready. The checks are only told to stop then: waiting for
	// them would delay the end for nothing, past Windows' time at a
	// session's end.
	restart := a.installing.Load()
	if a.ended.Load() || (!restart && (!a.cfg.Auto || a.u.Staged() == nil)) {
		a.cancelChecks()

		return false
	}

	stopped := a.stopChecks()

	// Windows may have ended the session during the wait.
	if a.ended.Load() {
		return false
	}

	h := &update.HandOff{Shut: closeLog, Reopen: reopen}

	defer h.Close()

	if restart {
		a.restart(stopped, h)

		return true
	}

	return a.installAtEnd(stopped, h)
}

// RestartAtEnd notes that the tray quits to start this copy again, as it
// was started, once Finish is called, e.g. for settings that apply from
// the next start: also a copy that can't update itself.
func (a *Updates) RestartAtEnd() { a.again.Store(true) }

// restarts reports whether Finish starts this copy again, see
// RestartAtEnd: not one that ends as MSFS closed, which would wait for
// the next MSFS.
func (a *Updates) restarts() bool {
	return a.again.Load() && (a.cfg.MSFSClosed == nil || !a.cfg.MSFSClosed())
}

// finishAgain is Finish of a copy that starts again, see restarts. One
// that can't be started is told in a box, as the pilot asked for it, with
// the log let go of, for the copy the pilot starts then.
func (a *Updates) finishAgain(closeLog func(), reopen func() (*log.Logger, func())) bool {
	a.stopChecks()

	// Windows ends the session.
	if a.ended.Load() {
		return false
	}

	h := &update.HandOff{Shut: closeLog, Reopen: reopen}

	defer h.Close()

	a.l.Printf("update: starting again, as asked in the settings window")
	h.Shut()
	a.cfg.Release()

	if !a.startAgain(h) && a.cfg.ShowError != nil {
		h.Close()
		a.cfg.ShowError(notRestartedText)
	}

	return true
}

// installAtEnd installs the update ready as a copy MSFS started ends,
// once MSFS is gone, and reports whether it went on to. Not while the
// checks run, as stopped tells: they may still change its files.
func (a *Updates) installAtEnd(stopped bool, h *update.HandOff) bool {
	// Read again: the checks may have changed it before they stopped.
	s := a.u.Staged()

	switch {
	case s == nil:
		return false
	case !stopped:
		a.l.Printf("update: the update's checks didn't stop, so %s is installed later: it "+
			"stays downloaded for the next start", s.Version)

		return false
	}

	msfsGone := background.Gone(a.cfg.Running, a.exitWait(), a.cfg.Waits.MSFSPoll, a.endedCh)

	switch {
	case a.ended.Load():
		// Windows ends the session, which stopped the wait for MSFS.
		return false
	case !msfsGone:
		a.l.Printf("update: MSFS still runs, so %s is installed later: it stays downloaded for "+
			"the next start", s.Version)

		return false
	}

	a.install(s, false, h)

	return true
}

// restart installs the update ready, for a copy started by hand whose
// tray quit for it, and starts the new version. While there is none to
// install, it starts this copy again instead: e.g. as the channel changed
// in the settings file, or MSFS started meanwhile, or as the checks
// didn't stop, as stopped tells, and may still change its files.
func (a *Updates) restart(stopped bool, h *update.HandOff) {
	why := "the update's checks didn't stop"

	if stopped {
		running := a.cfg.Running()
		if s := a.u.Staged(); s != nil && !running {
			a.install(s, true, h)

			return
		}

		why = fmt.Sprintf("none to install now, MSFS running %v", running)
	}

	a.l.Printf("update: %s; starting again", why)
	h.Shut()
	a.cfg.Release()
	a.startAgain(h)
}

// exitWait is how long a copy MSFS started waits, as it ends, for MSFS
// to be gone: Waits.MSFSExit as MSFS closed, which takes a moment; none
// after a Quit, while MSFS runs, nor once the routes' end saw it gone
// already, as it then updated the plugin: MSFS running by now was
// started again. Where the routes' end waited in vain, and so installed
// nothing, this waits once more, as within the app's wait for another
// copy to end: Waits.MSFSExit, Waits.Checks and Waits.MSFSExit again,
// and a moment to close.
func (a *Updates) exitWait() time.Duration {
	if a.cfg.MSFSGone != nil && a.cfg.MSFSGone() {
		return 0
	}

	if a.cfg.MSFSClosed != nil && a.cfg.MSFSClosed() {
		return a.cfg.Waits.MSFSExit
	}

	return 0
}

// installer installs an update over this copy, see update.Installer.
func (a *Updates) installer() *update.Installer {
	return &update.Installer{
		Dir: a.dir, Exe: a.cfg.Exe, Self: a.cfg.Version, LogPath: a.cfg.LogPath,
		Args: a.cfg.Args, Finish: a.cfg.FinishArgs,
		Start: a.cfg.Start, Release: a.cfg.Release, Retake: a.cfg.Retake,
		Owner: a.cfg.Owner, Swap: a.cfg.Swap,
		Log: a.l,
	}
}

// install swaps in s, starts it, and waits for it to confirm that it
// runs, see update.Installer.Install.
func (a *Updates) install(s *update.Staged, restart bool, h *update.HandOff) {
	a.installer().Install(s, restart, h)
}

// startAgain starts this copy's exe again, as it was started, and reports
// whether it could, see update.Installer.StartAgain.
func (a *Updates) startAgain(h *update.HandOff) bool {
	return a.installer().StartAgain(h)
}

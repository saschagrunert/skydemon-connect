package main

import (
	"log"
	"path/filepath"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/logfile"
	"github.com/saschagrunert/skydemon-connect/internal/update"
)

// finish installs the update ready, once the tray ended and the feed
// stopped: when the tray quit for it, starting the new version as this
// copy was started; or as a copy MSFS started ends, MSFS closed, through
// the new version's -finish-update, so that MSFS starts it next time.
// Nothing is installed as Windows ends the session; an update not
// installed stays for the next start. closeLog closes the log, which
// the new version opens, and reopen appends to it again, should the
// update fail, and returns how to close it again. It reports whether it
// went on to install or to start again, which closes the log, but for
// the install of a copy MSFS started whose swap failed, or didn't begin,
// see update.Installer.Install, which leaves the log open.
func (a *appUpdate) finish(closeLog func(), reopen func() (*log.Logger, func())) bool {
	if a.u == nil {
		return false
	}

	stopped := a.stopChecks()

	// As Windows ends the session, nothing is started, nor installed.
	restart := a.installing.Load()
	if a.ended.Load() || (!restart && !a.c.auto) {
		return false
	}

	s := a.u.Staged()
	if !stopped {
		// Still running, they may change its files: the copy started by
		// hand starts again, as without one to install.
		s = nil
	}

	h := &update.HandOff{Shut: closeLog, Reopen: reopen}

	defer h.Close()

	switch {
	case restart:
		a.restart(s, h)

		return true
	case s == nil:
		return false
	}

	msfsGone := gone(a.running, a.exitWait(), msfsExitPoll, a.endedCh)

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

// restart installs s, for a copy started by hand whose tray quit for it,
// and starts the new version; or, if there is none to install any more,
// e.g. as the channel changed in the settings file, or MSFS started
// meanwhile, starts this one again: it waits for the next time.
func (a *appUpdate) restart(s *update.Staged, h *update.HandOff) {
	running := a.running()
	if s != nil && !running {
		a.install(s, true, h)

		return
	}

	a.l.Printf("update: none to install now, MSFS running %v; starting again", running)
	h.Shut()
	a.release()
	a.startAgain(h)
}

// exitWait is how long a copy MSFS started waits, as it ends, for MSFS
// to be gone: msfsExitWait as MSFS closed, which takes a moment; none
// after a Quit, while MSFS runs, nor once the routes' end saw it gone
// already, as it then updated the plugin, for up to pluginInstallWait:
// MSFS running by now was started again. Where the routes' end waited
// in vain, and so installed nothing, this waits once more, as within
// instanceWait: msfsExitWait, checksWait and msfsExitWait again, and a
// moment to close.
func (a *appUpdate) exitWait() time.Duration {
	if a.msfsGone != nil && a.msfsGone() {
		return 0
	}

	if a.msfsClosed != nil && a.msfsClosed() {
		return msfsExitWait
	}

	return 0
}

// installer installs an update over this copy, see update.Installer.
func (a *appUpdate) installer() *update.Installer {
	return &update.Installer{
		Dir: a.dir, Exe: a.exe, Self: a.self, LogPath: a.logPath,
		Args: a.c.args, Finish: finishArgs(a.c),
		Start: a.start, Release: a.release, Retake: a.retake, Owner: a.owner, Swap: a.swap,
		Log: a.l,
	}
}

// install swaps in s, starts it, and waits for it to confirm that it
// runs, see update.Installer.Install.
func (a *appUpdate) install(s *update.Staged, restart bool, h *update.HandOff) {
	a.installer().Install(s, restart, h)
}

// startAgain starts this copy's exe again, as it was started, see
// update.Installer.StartAgain.
func (a *appUpdate) startAgain(h *update.HandOff) {
	a.installer().StartAgain(h)
}

// finishArgs are the options of the new version's -finish-update, of
// the copy c: -no-route keeps the plugin as it is, if given on the
// command line; -finish-update reads the settings itself, which may have
// turned the routes on since this copy started.
func finishArgs(c *config) []string {
	args := []string{"-finish-update"}
	if c.noRoute && c.given[optNoRoute] {
		args = append(args, "-"+optNoRoute)
	}

	return args
}

// finishUpdate is -finish-update: the new version, started by the old as
// it ended with MSFS, confirms the update for now, see
// update.ConfirmFinish, and updates the plugin, unless -no-route, while
// MSFS is closed, logging to the log the old one wrote, as the journal
// names it, or else to that of dirs. It shows nothing. The update is
// confirmed for good by the first start that gets as far as its tray,
// and undone after a few that don't.
func finishUpdate(c *config, exe string, plugin func(*log.Logger), dirs ...string) int {
	dir := filepath.Dir(exe)
	j, readErr := update.ReadJournal(dir)

	path := ""
	if readErr == nil {
		path = j.Log
	}

	l, closeLog := logfile.AppendIn(path, dirs...)
	defer closeLog()

	// Confirmed first: the old copy waits for that, and a slow update of
	// the plugin mustn't make it give up.
	j, err := update.ConfirmFinish(dir, version)
	if err != nil {
		l.Printf("update: %s -finish-update: %v", version, err)

		return exitError
	}

	l.Printf("update: %s ran, updated from %s; MSFS starts it next time, which confirms it",
		version, j.From)

	if !c.noRoute {
		plugin(l)
	}

	return 0
}

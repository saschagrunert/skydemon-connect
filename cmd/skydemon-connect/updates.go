package main

import (
	"log"
	"path/filepath"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/appupdate"
	"github.com/saschagrunert/skydemon-connect/internal/logfile"
	"github.com/saschagrunert/skydemon-connect/internal/update"
)

// The tray's updates, see internal/appupdate, wired to the copy's
// options, its settings and the system.

// checksWait is how long the end waits for the update's checks and
// cleanup to end, which they do at once, as a rule, once told: within
// what instanceWait leaves over routesWait, less a moment to close and
// log, so that a copy MSFS started again meanwhile still finds this one
// gone.
const checksWait = instanceWait - routesWait - time.Second

// updateConfig is the config of the updates of the copy c, of exe, whose
// settings are s, asking GitHub, with connected telling whether a flight
// may be live.
func updateConfig(
	c *config,
	exe string,
	s *liveSettings,
	connected func() bool,
	l *log.Logger,
) *appupdate.Config {
	return &appupdate.Config{
		Log:        l,
		Version:    version,
		Exe:        longExe(exe),
		Auto:       c.auto,
		Args:       c.args,
		FinishArgs: finishArgs(c),
		Channel:    readChannel(c, s),
		Running:    msfsRunning,
		Connected:  connected,
		Source:     update.NewClient(userAgent()),
		Start:      update.StartChild,
		Release:    releaseInstance,
		Retake:     retakeInstance,
		Owner:      selfOwner,
		Swap:       update.SwapStaged,
		Open:       openBrowser,
		ShowError:  func(text string) { showUnlessLogged(text, false) },
		Waits: appupdate.Waits{
			Checks: checksWait, SessionEnd: sessionEndWait, MSFSExit: msfsExitWait,
			MSFSPoll: msfsExitPoll,
		},
	}
}

// longExe is exe by its long name, as os.Executable may give the short
// one, e.g. SKYDEM~1.EXE: the new exe the swap puts there may not get
// the old one's short name, and is started by exe. Only the updates take
// it; exe.xml keeps the path the copy was started by.
func longExe(exe string) string {
	if _, ok := appupdate.ExeDir(exe); !ok {
		return exe
	}

	long, _ := longName(exe)

	return long
}

// readChannel is what tells the channel now, of the copy c, from
// -updates or the settings s, see appupdate.Config.Channel. While the
// file can't be read, neither check nor install a download. The pilot
// may have turned updates off since start.
func readChannel(c *config, s *liveSettings) func() (update.Channel, bool) {
	return func() (update.Channel, bool) {
		if s == nil || c.given[optUpdates] {
			return c.updates, true
		}

		now, _, err := s.current()
		s.logReadErr(err)

		if err != nil {
			return update.Off, false
		}

		return now.updates, true
	}
}

// recoverAtStart is appupdate.Recover of the copy of exe, of this
// version, before the app loads any of its files.
func recoverAtStart(exe string, l *log.Logger) (string, appupdate.AtStart) {
	return appupdate.Recover(exe, version, processAlive, l)
}

// endedCleanly is appupdate.EndedCleanly of the copy of exe, of this
// version.
func endedCleanly(exe string, l *log.Logger) {
	appupdate.EndedCleanly(exe, version, l)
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

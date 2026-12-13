package main

import (
	"context"
	"log"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/logfile"
)

// msfsProcess is MSFS, which started this copy with -auto, opened to be
// watched.
type msfsProcess interface {
	// UntilExits returns a context that is done when MSFS exits, and
	// whether MSFS is watched; l tells why not.
	UntilExits(ctx context.Context, l *log.Logger) (context.Context, bool)
	// Exited reports whether MSFS exited already.
	Exited() bool
	// GaveUp reports whether watching MSFS gave up, e.g. as its exit code
	// can't be read: its exit then ends the app no more.
	GaveUp() bool
}

// closedMeanwhile reports whether MSFS, which started this copy with
// -auto, closed already, e.g. while the start waited for another copy,
// and logs that as logfile.Other in the first of dirs it can: starting
// would move the log aside, update the plugin and show the icon, only to
// quit.
func closedMeanwhile(c *config, dirs ...string) bool {
	if !c.auto || c.msfs == nil || !c.msfs.Exited() {
		return false
	}

	if c.waited == 0 {
		logfile.Writef(dirs, "SkyDemonConnect %s: MSFS closed before the start; exiting", version)
	} else {
		logfile.Writef(dirs, "SkyDemonConnect %s: MSFS closed while waiting %v for another "+
			"copy; exiting", version, c.waited.Round(time.Second))
	}

	return true
}

// logAlreadyRunning logs that another copy still runs after waited,
// asked to quit or not, which a start by MSFS or at logon doesn't show,
// as logfile.Other in the first of dirs it can: that copy's icon may not
// be in the tray, e.g. of one in a console window. The logs, the copy
// running's, it leaves alone.
func logAlreadyRunning(waited time.Duration, asked bool, dirs ...string) {
	other := "another copy"
	if asked {
		other += ", asked to quit as MSFS runs as administrator,"
	}

	logfile.Writef(dirs, "SkyDemonConnect %s: %s is running after waiting %v; exiting",
		version, other, waited.Round(time.Second))
}

// othersGone reports whether no other copy runs, as running tells,
// waiting up to wait for one to end, how long it waited, 0 when none
// ran, and whether it asked that one to quit: quit, unless nil, asks it,
// see takeOver, and the wait then lasts takeOverWait at least from then.
// Until it could ask, it asks again at each look: a copy just started
// may not have its tray window yet.
func othersGone(running, quit func() bool, wait time.Duration) (bool, time.Duration, bool) {
	if !running() {
		return true, 0, false
	}

	start := time.Now()
	asked := false

	for running() {
		if quit != nil && !asked && quit() {
			asked = true
			wait = max(wait, time.Since(start)+takeOverWait)
		}

		if time.Since(start) >= wait {
			return false, time.Since(start), asked
		}

		time.Sleep(instancePoll)
	}

	return true, time.Since(start), asked
}

// takeOver is othersGone's quit: quit for a start by MSFS (auto) that
// runs elevated, as MSFS runs as administrator then, which a copy running
// unelevated, e.g. one started by hand, can't reach; nil, to wait only,
// for any other start.
func takeOver(auto bool, elevated, quit func() bool) func() bool {
	if auto && elevated() {
		return quit
	}

	return nil
}

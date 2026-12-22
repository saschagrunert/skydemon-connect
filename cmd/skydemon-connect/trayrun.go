package main

import (
	"context"
	"errors"
	"log"
	"os"
	"path/filepath"

	"github.com/saschagrunert/skydemon-connect/internal/appupdate"
	"github.com/saschagrunert/skydemon-connect/internal/balloon"
	"github.com/saschagrunert/skydemon-connect/internal/exexml"
	"github.com/saschagrunert/skydemon-connect/internal/feed"
	"github.com/saschagrunert/skydemon-connect/internal/logfile"
	"github.com/saschagrunert/skydemon-connect/internal/notice"
	"github.com/saschagrunert/skydemon-connect/internal/tray"
	"github.com/saschagrunert/skydemon-connect/internal/update"
)

// errOtherCopy is the single-instance mutex, which another copy took
// meanwhile, see retakeInstance.
var errOtherCopy = errors.New("another copy started meanwhile")

// msfsRestartEnv is set for the copy that restarts this one, see
// tray.Options.Restart, while MSFS has yet to restart for the plugin: it
// finds the plugin installed already, and couldn't tell else.
const msfsRestartEnv = "SKYDEMONCONNECT_MSFS_RESTART"

// tookMSFSRestart reports whether msfsRestartEnv is set, and unsets it,
// so that no other program started inherits it.
func tookMSFSRestart(l *log.Logger) bool {
	_, set := os.LookupEnv(msfsRestartEnv)
	if set {
		err := os.Unsetenv(msfsRestartEnv)
		if err != nil {
			l.Printf("startup: %v", err)
		}
	}

	return set
}

// restarter has updates start this copy again at its end, telling the
// copy started whether MSFS has yet to restart, as msfsRestart tells,
// see msfsRestartEnv.
func restarter(updates *appupdate.Updates, msfsRestart func() bool, l *log.Logger) func() {
	return func() {
		if msfsRestart() {
			err := os.Setenv(msfsRestartEnv, "1")
			if err != nil {
				l.Printf("tray: %v", err)
			}
		}

		updates.RestartAtEnd()
	}
}

// logDirsOf is logDirs with app, the app's own folder, exposed, whether
// a copy run as administrator is in a folder others may change, and
// trusted, which tells whether a folder is the user's own.
func logDirsOf(exe, app string, exposed bool, trusted func(string) bool) []string {
	// Rather none than the exe's, where a link may lead elsewhere.
	switch {
	case exposed && app == "":
		return nil
	case exposed:
		return []string{app}
	}

	var dirs []string
	if exe != "" {
		dirs = append(dirs, filepath.Dir(exe))
	}

	switch {
	case app == "":
	case len(dirs) > 0 && !trusted(dirs[0]):
		dirs = append([]string{app}, dirs...)
	default:
		dirs = append(dirs, app)
	}

	return dirs
}

// trayEnv is what runTray works with: the system's, see systemTray, or a
// test's.
type trayEnv struct {
	// logDirs are where the log goes, see logDirs, and exposed who else
	// may change the exe or its folder, of a copy run as administrator,
	// "" for none, see exeExposure: the updates are off then. logAside
	// is where the log goes while it is busy where it would, see
	// logfile.OpenAside: appDir, "" for none.
	logDirs  []string
	exposed  string
	logAside string
	// elevated tells whether this copy runs as administrator.
	elevated func() (bool, error)
	// givesWay is givesWay, recover recoverAtStart; start and release
	// are appupdate.HandOver's, and retake takes the single-instance
	// mutex again when that failed, nil if it could, see retakeInstance.
	givesWay func(exe string) (*update.Journal, bool)
	recover  func(exe string, l *log.Logger) (string, appupdate.AtStart)
	start    func(exe string, args []string) (update.Child, error)
	release  func()
	retake   func() error
	// sim and routes run the feed's input, tray the tray until it quits.
	sim    simFunc
	routes routesFunc
	tray   func(*tray.Options) error
	// sessionEnd is onSessionEnd, or a test's: it tells the session's end
	// also once the tray's window is gone, as the app stops or installs
	// an update.
	sessionEnd func(end, closed func()) error
	// updates, unless nil, makes the updates of their config in place of
	// appupdate.New, e.g. to see them before they run.
	updates func(*appupdate.Config) *appupdate.Updates
	// noticesDir keeps the notices not told as the app quits for the next
	// start, see notice.Hub.KeepIn: appDir, "" for none, as in tests.
	noticesDir string
}

// gaveWay reports whether the copy of exe ends at once for an update's
// installer that runs right now, see givesWay, without a log: the
// installer's tells. It asks before the log is opened, which would move
// the installer's aside, and the new version's start then once more, out
// of reach. Not where others may change the exe's folder, whose journal
// is left alone, see recoverAt: one they put there could end each start.
func (env *trayEnv) gaveWay(exe string) bool {
	_, ok := env.givesWay(exe)

	return ok && env.exposed == ""
}

// runTrayWith is runTray in env.
func runTrayWith(c *config, exe string, env *trayEnv) int {
	if env.gaveWay(exe) {
		return 0
	}

	tlog := openTrayLog(env.logAside, env.logDirs)
	l, logPath, logged := tlog.l, tlog.path, c.auto && tlog.File != nil

	defer tlog.file.Close()

	logStart(l, c, tlog.Busy, logPath, env.elevated)

	crashed := tlog.crashWarning()

	// Before anything loads SimConnect.dll, which an update may put back;
	// a new version that put the old one back starts that in its place,
	// and a copy started as another installs an update gives way.
	note, next := env.recoverAt(exe, l)
	if next == appupdate.GiveWay ||
		(next == appupdate.HandBack && tlog.handBack(exe, c.args, env)) {
		return 0
	}

	// Cancelled as this returns, after r.stop, which is deferred later:
	// what watches the feed, e.g. MSFS's end, ends with it. Not before
	// the update's finish, whose msfsClosed (see msfsExited) tells MSFS
	// closed only while this parent isn't done.
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()

	c.msfsRestart = tookMSFSRestart(l)
	c.failedUpdate = env.failedUpdate(exe)

	r, err := startWatched(ctx, c, env.sim, env.routes, l)
	if err != nil {
		l.Printf("startup: %v", err)
		env.endedCleanly(exe, l)
		showUnlessLogged(err.Error(), logged)

		return exitError
	}
	defer r.stop()

	updates := env.startUpdates(c, exe, r, logPath, note, crashed, l)

	env.watchSessionEnd(r, updates, l)

	opts := trayOptions(c, r, updates, exe, logPath, l)
	if env.exposed != "" {
		// It would run what others put there as administrator.
		opts.Restart = nil
	}

	err = env.tray(opts)
	if err != nil {
		l.Printf("tray: %v", err)
		r.stop() // nothing is sent while the error shows
		// The notices not told are logged, and kept for the next start,
		// as on a quit.
		r.notices.Keep()
		showUnlessLogged(trayFailedText(err, logPath), logged)

		return exitError
	}

	r.stop() // before logfile.ByeLine: the log then ends with the shutdown

	// Once the route server stopped: the EFB app tells nothing more.
	r.notices.Keep()

	// The update's own lines, or a start again's, see
	// tray.Options.Restart, end the log instead, and close it.
	updates.Finish(tlog.file.Close, tlog.again)

	return 0
}

// startUpdates starts the updates of the copy c, of exe, with r running,
// logging to logPath, telling note, unless "", and crashed, see
// startNotices.
func (env *trayEnv) startUpdates(
	c *config,
	exe string,
	r *running,
	logPath, note string,
	crashed *notice.Notice,
	l *log.Logger,
) *appupdate.Updates {
	cfg := updateConfig(c, exe, r.settings,
		func() bool { return c.demo || r.feed.Status().Connected }, l)
	cfg.MSFSClosed = r.msfsEnd.closed
	cfg.MSFSGone = r.msfsEnd.gone
	cfg.LogPath = logPath

	newUpdates := appupdate.New
	if env.updates != nil {
		newUpdates = env.updates
	}

	updates := newUpdates(cfg)
	updates.Tell(note)
	env.turnOff(updates, r.notices)
	env.startNotices(r.notices, updates, crashed)
	updates.Run()

	return updates
}

// recoverAt is env.recover of the copy of exe, see recoverAtStart, but
// where others may change the exe's folder, see trayEnv.exposed: the
// updates are off then, also what the journal there tells to do, as the
// log says.
func (env *trayEnv) recoverAt(exe string, l *log.Logger) (string, appupdate.AtStart) {
	if env.exposed == "" {
		return env.recover(exe, l)
	}

	l.Printf("startup: run as administrator, and others may change %s; the updates are off "+
		"for this run, and the log is kept out of it", env.exposed)

	return "", appupdate.GoOn
}

// failedUpdate is the version whose update of the copy of exe failed, see
// update.FailedTo, "" for none, or where others may change the exe's
// folder, whose journal it leaves alone, see recoverAt.
func (env *trayEnv) failedUpdate(exe string) string {
	dir, ok := appupdate.ExeDir(exe)
	if !ok || env.exposed != "" {
		return ""
	}

	return update.FailedTo(dir, version)
}

// endedCleanly is endedCleanly of the copy of exe, but where others may
// change the exe's folder, whose journal it leaves alone, see recoverAt.
func (env *trayEnv) endedCleanly(exe string, l *log.Logger) {
	if env.exposed == "" {
		endedCleanly(exe, l)
	}
}

// startNotices has notices warn of crashed, unless nil, see
// trayLog.crashWarning, ask updates for theirs, and keep those not told
// in env.noticesDir, holding again those kept there before, see
// notice.Hub.KeepIn.
func (env *trayEnv) startNotices(
	notices *notice.Hub,
	updates *appupdate.Updates,
	crashed *notice.Notice,
) {
	notices.Add(crashed)
	notices.AddSource(updates.Next)
	notices.Dir = env.noticesDir
	notices.RestoreFrom(notices.Dir)
}

// turnOff turns updates off where others may change the exe's folder,
// see trayEnv.exposed, and tells so once, by notices, as a warning of
// this run's state only: the next start finds out anew.
func (env *trayEnv) turnOff(updates *appupdate.Updates, notices *notice.Hub) {
	if env.exposed != "" {
		updates.TurnOff(exposedOffText)

		n := greetingWarning(exposedTitle, exposedNote)
		n.Stale = notice.ThisRun
		notices.Add(n)
	}
}

// The titles of the warnings at the start: that the run before stopped
// unexpectedly, see trayLog.crashWarning, and that others may change the
// exe's folder, see exposedNote.
const (
	crashedTitle = "SkyDemonConnect stopped unexpectedly"
	exposedTitle = "SkyDemonConnect folder not safe"
)

// greetingWarning is the warning of text, titled title, which the tray
// may show in place of its welcome, see notice.Notice.Greets; nil for "".
func greetingWarning(title, text string) *notice.Notice {
	n := notice.Warning("", text)
	if n != nil {
		n.Title, n.Greets = title, true
	}

	return n
}

// helpOpener opens the docs' page of problems, as of this build, with open,
// openBrowser or a test's, in the background, for the tray's Help…: one
// that doesn't open is told with its address.
func helpOpener(open func(string) error, l *log.Logger) func(func(string, bool)) {
	page := docsURL("docs/troubleshooting.md", "common-problems")

	return func(report func(string, bool)) {
		go func() {
			err := open(page)
			if err != nil {
				l.Printf("tray: open %s: %v", page, err)
				report("Couldn't open the browser. The help is at "+page, true)
			}
		}()
	}
}

// trayLog is the log of a tray's copy, see openTrayLog.
type trayLog struct {
	logfile.Opened

	file *logfile.File
	l    *log.Logger
	path string
}

// openTrayLog starts the log of a tray's copy in the first of dirs it
// can, or in aside while it is busy there, see logfile.OpenAside, which a
// panic's stack goes to as well: the GUI subsystem has no standard error
// to print it to.
func openTrayLog(aside string, dirs []string) *trayLog {
	opened := logfile.OpenAside(aside, dirs...)
	lf := logfile.Attach(opened.File)

	return &trayLog{Opened: opened, file: lf, l: lf.Logger(), path: lf.Path()}
}

// again opens the log closed again, to append to, for the same logger,
// and returns it and how to close it once more.
func (tlog *trayLog) again() (*log.Logger, func()) {
	tlog.file.Reopen()

	return tlog.l, tlog.file.Close
}

// handBack starts the old version of exe, whose files this copy put
// back, with args, in its place, see appupdate.HandOver, with the log
// closed, so that the old version moves it aside as usual; and reports
// whether this copy is to end. If the old version didn't start, this copy
// takes the single-instance mutex again, and goes on, its log opened again saying
// why; unless another copy started meanwhile, which then runs instead,
// or it can't tell, as a copy may run: logfile.Other says so, as the log
// may be that copy's now.
func (tlog *trayLog) handBack(exe string, args []string, env *trayEnv) bool {
	err := appupdate.HandOver(exe, args, env.start, func() {
		tlog.file.Close()
		env.release()
	}, tlog.l)
	if err == nil {
		return true
	}

	held := env.retake()
	if held != nil {
		logfile.Writef(env.logDirs, "SkyDemonConnect %s: the old version didn't start (%v), and "+
			"%v; this copy ends", version, err, held)

		return true
	}

	tlog.file.Reopen()
	tlog.l.Printf("update: the old version didn't start, so this copy goes on: %v", err)

	return false
}

// crashWarning is the warning of the run before, if it stopped
// unexpectedly, see logfile.KeepCrash; nil else. It is kept for the next
// start if not told, see notice.Hub.KeepIn, unless it names the log
// before, which that start renames: as the log couldn't be kept.
func (tlog *trayLog) crashWarning() *notice.Notice {
	if !tlog.Rotated {
		return nil
	}

	note, err := logfile.KeepCrash(filepath.Dir(tlog.path))

	switch {
	case note == "":
		return nil
	case err != nil:
		tlog.l.Printf("startup: the run before stopped unexpectedly; its log couldn't be "+
			"kept as %s: %v", logfile.Crash, err)
	default:
		tlog.l.Printf("startup: the run before stopped unexpectedly; its log is kept as %s",
			logfile.Crash)
	}

	n := greetingWarning(crashedTitle, note)
	if err != nil {
		n.Stale = notice.ThisRun
	}

	return n
}

// logStart logs the start of c, to the log at logPath, which is in the
// folder aside, see logfile.OpenAside, as busy, unless nil, tells: it
// says why, and the start line where it is, as the main log tells nothing of this start. It
// also logs whether this copy runs as administrator, as elevated tells.
func logStart(
	l *log.Logger,
	c *config,
	busy error,
	logPath string,
	elevated func() (bool, error),
) {
	if busy == nil {
		l.Printf("SkyDemonConnect %s starting (%s)", version, optionsText(c))
	} else {
		l.Printf("SkyDemonConnect %s starting (%s), logging to %s", version, optionsText(c),
			logPath)
		l.Print(logfile.BusyText(busy))
	}

	switch is, err := elevated(); {
	case err != nil:
		l.Printf("startup: can't tell whether this copy runs as administrator: %v", err)
	case is:
		l.Print("startup: this copy runs as administrator")
	default:
		l.Print("startup: this copy runs without administrator rights")
	}
}

// watchSessionEnd has the session's end told also once the tray's window
// is gone, see trayEnv.sessionEnd: the tray's window, which a close goes
// to as well, tells it while the tray runs; this, on a thread of its
// own, also after, while the app stops or installs an update.
func (env *trayEnv) watchSessionEnd(r *running, updates *appupdate.Updates, l *log.Logger) {
	err := env.sessionEnd(sessionEnder(r, updates, l), func() {})
	if err != nil {
		l.Printf("tray: logoff and shutdown during the end go unnoticed: %v", err)
	}
}

// sessionEnder is how the app ends as Windows ends the session, told by
// the tray's window or the session's own, see trayEnv.sessionEnd, each
// of which may end the process once it returned: it logs that once,
// before logfile.ByeLine, which may not come; installs no update; and
// returns once the work stopped, also when called again, and the notices
// not told were kept, as a quit keeps them, see notice.Hub.KeepIn: a file
// written at once, well within Windows' time.
func sessionEnder(r *running, updates *appupdate.Updates, l *log.Logger) func() {
	return func() {
		if updates.EndSession() {
			l.Print(logfile.SessionEndLine)
		}

		r.endSession()
		r.notices.Keep()
	}
}

// trayOptions are the tray's for the running feed r, with updates.
func trayOptions(
	c *config,
	r *running,
	updates *appupdate.Updates,
	exe, logPath string,
	l *log.Logger,
) *tray.Options {
	window := &settingsWindow{s: r.settings, msfs: nil, logon: nil, updates: updates}

	var (
		msfsStarts func() bool
		restart    func()
	)

	// Without the exe's own path, there is nothing to write to exe.xml,
	// nor to the Run key, nor to start again.
	if filepath.IsAbs(exe) {
		start := &msfsStart{
			exe:      exe,
			installs: exexml.Find,
			saved:    r.settings.optionsSaved,
			save:     r.settings.saveOptions,
			moved:    r.settings.optionsMoved,
			exposed:  func() string { return exposure(exe, systemAccess()) },
			tidied:   func() string { return tidiedFolder(longExe(exe), tidiedDirs()) },
			log:      l,
		}
		window.msfs = start
		window.logon = newLogonStart(exe, r.settings, l)
		msfsStarts = func() bool { return start.state().state == exexml.Ours }
		restart = restarter(updates, r.status.msfsRestart, l)
	}

	return &tray.Options{
		Feed:         r.feed,
		Quit:         r.quit,
		MSFSStarts:   msfsStarts,
		Settings:     window.window,
		Restart:      restart,
		Destinations: r.status.destinations,
		RouteStatus:  r.status.routeStatus,
		VATSIM:       r.forms.vatsim,
		SimBrief:     r.forms.simbrief,
		FormRoutes:   r.forms.formRoutes,
		UseRoute:     r.forms.useRoute,
		MSFSPlan:     r.forms.msfsPlan,
		Window:       r.forms.window,
		Import:       r.simbriefImport.importPlan,
		SessionEnd:   sessionEnder(r, updates, l),
		Version:      version,
		LogPath:      logPath,
		Help:         helpOpener(openBrowser, l),
		Log:          l,
		Auto:         c.auto || c.logon,

		PluginInstalled: r.status.pluginInstalled,
		CheckUpdates:    updates.CheckUpdates,
		// The notices, see notice.Hub, the updates' among them, see
		// runTrayWith: while MSFS runs, the EFB app tells them, the feed's
		// problem too, instead of balloons.
		Greeting:  r.notices.Greeting,
		Balloons:  []func() *balloon.Balloon{r.notices.Next},
		Quiet:     r.notices.QuietProblem(feedFails(r.feed)),
		UpdateDue: updates.Due,
		Started:   updates.Started,
	}
}

// feedFails reports whether f still fails with problem, the text of its
// status, see notice.Hub.QuietProblem.
func feedFails(f *feed.Feed) func(problem string) bool {
	return func(problem string) bool {
		st := f.Status()

		return st.Kind == feed.Failed && st.Err == problem
	}
}

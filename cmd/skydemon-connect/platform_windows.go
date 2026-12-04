//go:build windows

package main

import (
	"context"
	"errors"
	"fmt"
	"log"
	"os"
	"path/filepath"
	"runtime/debug"
	"syscall"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/exexml"
	"github.com/saschagrunert/skydemon-connect/internal/fileio"
	"github.com/saschagrunert/skydemon-connect/internal/gtn"
	"github.com/saschagrunert/skydemon-connect/internal/logfile"
	"github.com/saschagrunert/skydemon-connect/internal/plugin"
	"github.com/saschagrunert/skydemon-connect/internal/simconnect"
	"github.com/saschagrunert/skydemon-connect/internal/tray"
	"github.com/saschagrunert/skydemon-connect/internal/update"
	"github.com/saschagrunert/skydemon-connect/internal/win"
)

// tempDirText is shown when the exe runs from inside an archive.
const tempDirText = "SkyDemonConnect is running from inside the zip or a temporary folder." +
	` Extract the zip to a folder of its own first, e.g. %LOCALAPPDATA%\Programs\SkyDemonConnect.`

// prepare restricts where DLLs are loaded from, before anything, e.g. the
// -help message box, loads one, and returns why it couldn't.
func prepare() error {
	err := win.RestrictDLLSearch()
	if err != nil {
		return fmt.Errorf("DLLs not restricted to System32: %w", err)
	}

	return nil
}

// startEnv is what run works with: the system's, see systemStart, or a
// test's.
type startEnv struct {
	// exe is the exe's path, "" if unknown.
	exe string
	// alreadyRunning takes the single-instance mutex, see
	// win.AlreadyRunning; elevated and quitOther are takeOver's;
	// trayShown tells whether another copy's tray window is there, see
	// tray.Shown; show shows a box.
	alreadyRunning, elevated, quitOther, trayShown func() bool
	openMSFS                                       func() msfsProcess
	show                                           func(text string)
	// finishUpdate, tray and console run the copy: -finish-update, the
	// tray, or -console.
	finishUpdate, tray, console func(c *config, exe string) int
}

// systemStart is the system's startEnv.
func systemStart() startEnv {
	// Without the exe's path, "Start with MSFS" is off and the log goes to
	// %LOCALAPPDATA%, not to MSFS's folder.
	exe := exePath()

	return startEnv{
		exe: exe, alreadyRunning: win.AlreadyRunning, elevated: win.Elevated,
		quitOther: tray.QuitUnelevated, trayShown: tray.Shown, openMSFS: openMSFS,
		show: win.ShowInfo,
		finishUpdate: func(c *config, exe string) int {
			return finishUpdate(c, exe, updatePlugin, logDirs(exe)...)
		},
		tray: runTray, console: runConsoleWindow,
	}
}

// run starts the tray, or a console window with -console. The binary is
// built for the GUI subsystem, so without -console no window appears.
func run(c *config) int { return runWith(c, systemStart()) }

// runWith is run in env.
func runWith(c *config, env startEnv) int {
	exe := env.exe

	// Started by the update, which waits for it: no box, no other copy to
	// wait for.
	if c.finishUpdate {
		return env.finishUpdate(c, exe)
	}

	// One instance only: a double-click and exe.xml would otherwise both
	// send. Checked before the log is opened, so as not to touch the
	// running instance's log.
	wait := othersWait(c, env)

	// Started by an MSFS run as administrator, the copy running quits for
	// this one, if it can't reach MSFS.
	quit := takeOver(c.auto, env.elevated, env.quitOther)

	ok, waited, asked := othersGone(env.alreadyRunning, quit, wait)
	if !ok {
		switch {
		case c.auto:
			// Started by MSFS, so silently: a log of its own says why
			// nothing happened.
			logAlreadyRunning(exe, waited, asked)
		case len(c.args) > 0:
			env.show("SkyDemonConnect is already running; quit it to start it with " +
				"these options. " + tray.IconHint)
		default:
			env.show("SkyDemonConnect is already running. " + tray.IconHint)
		}

		return 0
	}

	c.waited, c.askedOther = waited, asked

	if closedMeanwhile(c, logDirs(exe)...) {
		return 0
	}

	// Run from inside the zip, the DLL is missing and "Start with MSFS"
	// would write a path that is gone tomorrow.
	if insideArchive(filepath.Dir(exe), tempDirs()) {
		notStarted(tempDirText, c.auto, exe)

		return exitError
	}

	if c.console {
		return env.console(c, exe)
	}

	return env.tray(c, exe)
}

// othersWait is how long the start of c in env waits for another copy to
// end: a copy quit or closed with MSFS just now may still be ending. One
// whose tray window is there isn't, e.g. one whose icon Windows 11 hides,
// double-clicked again: the box then shows at once. A start by MSFS
// waits longer, see instanceWait, and opens MSFS first, so that MSFS
// closing meanwhile still ends it.
func othersWait(c *config, env startEnv) time.Duration {
	switch {
	case c.auto:
		c.msfs = env.openMSFS()

		return instanceWait
	case env.trayShown():
		return 0
	}

	return startWait
}

// exePath is the exe's path, "" if unknown.
func exePath() string {
	exe, err := os.Executable()
	if err != nil {
		return ""
	}

	return exe
}

// logAlreadyRunning logs, to a log of this process's own, that another
// copy still runs after waited, asked to quit or not, which an -auto
// start doesn't show.
func logAlreadyRunning(exe string, waited time.Duration, asked bool) {
	other := "another copy"
	if asked {
		other += ", asked to quit as MSFS runs as administrator,"
	}

	logfile.Ownf(logDirs(exe), "SkyDemonConnect %s: %s is running after waiting %v; exiting",
		version, other, waited.Round(time.Second))
}

// notStarted tells why the app didn't start, text: in a box, or, started
// by MSFS (auto), in a log of this process's own, see showUnlessLogged.
func notStarted(text string, auto bool, exe string) {
	showUnlessLogged(text, auto && logNotStarted(text, logDirs(exe)...))
}

// showUnlessLogged shows the error text in a box, unless logged: MSFS
// started the app, and a log has it. A box would wait unseen at the sim's
// start, and keep the single-instance mutex, so that MSFS's next start
// would find the app still running. Without any log, the box shows all
// the same: nothing else would tell.
func showUnlessLogged(text string, logged bool) {
	if !logged {
		win.ShowError(text)
	}
}

// addrInUse reports whether err is of a port another program listens on:
// Winsock's WSAEADDRINUSE, which syscall.EADDRINUSE is not on Windows, or
// WSAEACCES, as for a port another user's program listens on at all
// addresses, or one Windows reserves, e.g. for Hyper-V.
func addrInUse(err error) bool {
	const (
		wsaeAddrInUse = 10048
		wsaeAccess    = 10013
	)

	return errors.Is(err, syscall.Errno(wsaeAddrInUse)) ||
		errors.Is(err, syscall.Errno(wsaeAccess))
}

// gtnCheck is gtnCheckOf for this process.
func gtnCheck(programData string) func(string) error {
	return gtnCheckOf(win.SelfElevated, programData)
}

// gtnCheckOf is, for a copy run as administrator, as elevated tells, or
// one that can't tell, the check of the TDS GTNXi's folder below
// programData before each write there, see gtn.CheckFolder; nil for any
// other, which writes with its user's rights only.
func gtnCheckOf(elevated func() (bool, error), programData string) func(string) error {
	is, err := elevated()
	if !is && err == nil {
		return nil
	}

	return func(dir string) error {
		return gtn.CheckFolder(programData, dir, fileio.IsLink, win.OthersWhoCanReplace)
	}
}

// pluginOwners is pluginOwnersOf for this process.
func pluginOwners() *plugin.Owners { return pluginOwnersOf(win.SelfElevated) }

// pluginOwnersOf is, for a copy run as administrator, as elevated tells,
// or one that can't tell, how the plugin's install tells links and owners
// below the Community folder, see plugin.Install; nil for any other,
// which writes with its user's rights only.
func pluginOwnersOf(elevated func() (bool, error)) *plugin.Owners {
	is, err := elevated()
	if !is && err == nil {
		return nil
	}

	return &plugin.Owners{
		Linked: fileio.IsLink, Others: win.OthersWhoCanReplace, Above: win.OthersWhoCanMove,
	}
}

// openMSFS opens MSFS, the parent process, for watching.
func openMSFS() msfsProcess { return win.OpenMSFS() }

// onSessionEnd calls fn at logoff or shutdown, before Windows ends the
// process, and closed when the app is asked to close, e.g. by taskkill
// without /F. Without it, which only a failing window leads to, the app
// is ended as before: the sim's session times out, the COM port is
// closed by Windows. It returns why it can't.
func onSessionEnd(fn, closed func()) error {
	err := win.OnSessionEnd(fn, closed)
	if err != nil {
		return fmt.Errorf("session end: %w", err)
	}

	return nil
}

// runConsoleWindow runs the console mode in a console window of its own.
// Errors are shown in a message box too, the window closes on exit, or,
// started by MSFS, logged, see notStarted.
func runConsoleWindow(c *config, exe string) int {
	out, err := win.Console()
	if err != nil {
		notStarted(err.Error(), c.auto, exe)

		return exitError
	}

	// Standard error isn't valid in a GUI-subsystem process: a panic goes
	// to the console instead. A conhost window closes as the process
	// exits, so the text only stays where the console outlives it, e.g. in
	// Windows Terminal.
	_ = debug.SetCrashOutput(out, debug.CrashOptions{})

	err = runConsoleUntilInterrupt(c, out)
	if err != nil {
		notStarted(err.Error(), c.auto, exe)

		return exitError
	}

	return 0
}

// logDirs are where the log goes: next to the exe, as when started via
// exe.xml the working directory is MSFS's, or in a read-only folder to
// appDir, in %LOCALAPPDATA%; appDir first, should the exe's folder fail
// trustedDir, as another user may have made it; appDir only for a copy
// run as administrator from a folder others may change, see
// exeExposure.
func logDirs(exe string) []string { return logDirsWith(exe, exeExposure) }

// logDirsWith is logDirs with exposure telling who else may change the
// exe or its folder, see exeExposure.
func logDirsWith(exe string, exposure func(exe string) string) []string {
	return logDirsOf(exe, appDir(), exposure(exe) != "", trustedDir)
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

// exeExposure is elevatedExposure of this process, of exe: who else may
// change it or its folder, "" for none or a copy not run as
// administrator.
func exeExposure(exe string) string {
	return elevatedExposure(exe, win.SelfElevated, systemAccess())
}

// systemAccess is what Windows tells exposure of a path.
func systemAccess() access {
	return access{change: win.OthersWhoCanChange, move: win.OthersWhoCanMove, linked: fileio.IsLink}
}

// trustedDir reports whether dir, the exe's folder, is no link, and
// belongs to Administrators, SYSTEM or this user: no other user of the
// PC made it, with a link of the log's name in it that leads elsewhere.
// Its owner alone doesn't keep others from changing it, by its access
// list, e.g. one directly under a drive: for a copy run as
// administrator, which would write through such a link with its rights,
// logDirs checks that too, see exeExposure.
func trustedDir(dir string) bool {
	link, err := fileio.IsLink(dir)
	if err != nil || link {
		return false
	}

	owned, err := win.TrustedOwner(dir)

	return err == nil && owned
}

// trayEnv is what runTray works with: the system's, see systemTray, or a
// test's.
type trayEnv struct {
	// logDirs are where the log goes, see logDirs, and exposed who else
	// may change the exe or its folder, of a copy run as administrator,
	// "" for none, see exeExposure: the updates are off then.
	logDirs []string
	exposed string
	// elevated tells whether this copy runs as administrator.
	elevated func() (bool, error)
	// givesWay is givesWay, recover recoverAtStart; start and release
	// are handOver's, and retake takes the single-instance mutex again
	// when that failed, see retakeInstance.
	givesWay func(exe string) (*update.Journal, bool)
	recover  func(exe string, l *log.Logger) (string, atStart)
	start    func(exe string, args []string) (update.Child, error)
	release  func()
	retake   func() bool
	// sim and routes run the feed's input, tray the tray until it quits.
	sim    simFunc
	routes routesFunc
	tray   func(*tray.Options) error
	// updates, unless nil, sees the updates before they run.
	updates func(*appUpdate)
}

// systemTray is the system's trayEnv for the copy of exe.
func systemTray(exe string) trayEnv {
	exposed := exeExposure(exe)

	return trayEnv{
		logDirs: logDirsOf(exe, appDir(), exposed != "", trustedDir), exposed: exposed,
		elevated: win.SelfElevated, givesWay: givesWay,
		recover: recoverAtStart, start: update.StartChild, release: releaseInstance,
		retake: retakeInstance, sim: simconnect.Run, routes: runRoutes, tray: tray.Run,
	}
}

func runTray(c *config, exe string) int { return runTrayWith(c, exe, systemTray(exe)) }

// runTrayWith is runTray in env.
func runTrayWith(c *config, exe string, env trayEnv) int {
	// Before the log is opened, which would move the installer's aside,
	// and the new version's start then once more, out of reach.
	if j, ok := env.givesWay(exe); ok {
		logfile.Ownf(env.logDirs, "SkyDemonConnect %s: process %d installs %s right now; "+
			"this copy ends for it", version, j.Installer.PID, j.To)

		return 0
	}

	tlog := openTrayLog(env.logDirs)
	l, logPath, logged := tlog.l, tlog.path, c.auto && tlog.File != nil

	defer tlog.close()

	logStart(l, c, tlog.Busy, logPath, env.elevated)

	crashNote := tlog.crashNote()

	// Before anything loads SimConnect.dll, which an update may put back;
	// a new version that put the old one back starts that in its place,
	// and a copy started as another installs an update gives way.
	note, next := env.recoverAt(exe, l)
	if next == giveWay || (next == handBack && tlog.handBack(exe, c.args, env)) {
		return 0
	}

	r, err := startWatched(context.Background(), c, env.sim, env.routes, l)
	if err != nil {
		l.Printf("startup: %v", err)
		env.endedCleanly(exe, l)
		showUnlessLogged(err.Error(), logged)

		return exitError
	}
	defer r.stop()

	updates := newAppUpdate(c, exe, r.settings,
		func() bool { return c.demo || r.feed.Status().Connected }, l)
	updates.msfsClosed = r.msfsClosed
	updates.logPath = logPath
	updates.tell(crashNote)
	updates.tell(note)
	env.turnOff(updates)

	if env.updates != nil {
		env.updates(updates)
	}

	updates.run()

	err = env.tray(trayOptions(c, r, updates, exe, logPath, l))
	if err != nil {
		l.Printf("tray: %v", err)
		r.stop() // nothing is sent while the error shows
		showUnlessLogged(trayFailedText(err, logPath), logged)

		return exitError
	}

	r.stop() // before logfile.ByeLine: the log then ends with the shutdown

	// The update's own lines end the log instead, and close it.
	updates.finish(tlog.close, func() (*log.Logger, func()) { return logfile.AppendFile(logPath) })

	return 0
}

// recoverAt is env.recover of the copy of exe, see recoverAtStart, but
// where others may change the exe's folder, see trayEnv.exposed: the
// updates are off then, also what the journal there tells to do, as the
// log says.
func (env *trayEnv) recoverAt(exe string, l *log.Logger) (string, atStart) {
	if env.exposed == "" {
		return env.recover(exe, l)
	}

	l.Printf("startup: run as administrator, and others may change %s; the updates are off "+
		"for this run, and the log is kept out of it", env.exposed)

	return "", goOn
}

// endedCleanly is endedCleanly of the copy of exe, but where others may
// change the exe's folder, whose journal it leaves alone, see recoverAt.
func (env *trayEnv) endedCleanly(exe string, l *log.Logger) {
	if env.exposed == "" {
		endedCleanly(exe, l)
	}
}

// turnOff turns updates off where others may change the exe's folder,
// see trayEnv.exposed, and tells so once.
func (env *trayEnv) turnOff(updates *appUpdate) {
	if env.exposed != "" {
		updates.exposedOff()
		updates.tell(exposedNote)
	}
}

// trayLog is the log of a tray's copy, see openTrayLog.
type trayLog struct {
	logfile.Opened

	l      *log.Logger
	path   string
	closed bool
}

// openTrayLog starts the log of a tray's copy in the first of dirs it
// can, see logfile.Open, which a panic's stack goes to as well: the GUI
// subsystem has no standard error to print it to.
func openTrayLog(dirs []string) *trayLog {
	tlog := &trayLog{Opened: logfile.Open(dirs...)}
	tlog.l = logfile.New(tlog.File)

	if tlog.File != nil {
		tlog.path = tlog.File.Name()
		_ = debug.SetCrashOutput(tlog.File, debug.CrashOptions{})
	}

	return tlog
}

// close ends the log, once, with logfile.ByeLine, which tells the next start
// that this one ended as it should, and lets go of it: the new version
// of an update opens it anew.
func (tlog *trayLog) close() {
	if tlog.File == nil || tlog.closed {
		return
	}

	tlog.l.Print(logfile.ByeLine)
	logfile.CloseFile(tlog.File)

	tlog.closed = true
}

// reopen opens the log closed again, to append to, for the same logger.
func (tlog *trayLog) reopen() {
	if !tlog.closed {
		return
	}

	f, err := os.OpenFile(tlog.path, os.O_APPEND|os.O_WRONLY, logfile.Mode)
	if err != nil {
		return
	}

	tlog.File, tlog.closed = f, false
	tlog.l.SetOutput(f)
	_ = debug.SetCrashOutput(f, debug.CrashOptions{})
}

// handBack starts the old version of exe, whose files this copy put
// back, with args, in its place, see handOver, with the log closed, so
// that the old version moves it aside as usual; and reports whether this
// copy is to end. If the old version didn't start, this copy takes the
// single-instance mutex again, and goes on, its log opened again saying
// why; unless another copy started meanwhile, which then runs instead:
// a log of this process's own says so, as the log is that copy's now.
func (tlog *trayLog) handBack(exe string, args []string, env trayEnv) bool {
	err := handOver(exe, args, env.start, func() {
		tlog.close()
		env.release()
	}, tlog.l)
	if err == nil {
		return true
	}

	if !env.retake() {
		logfile.Ownf(env.logDirs, "SkyDemonConnect %s: the old version didn't start (%v), and "+
			"another copy started meanwhile; this copy ends for it", version, err)

		return true
	}

	tlog.reopen()
	tlog.l.Printf("update: the old version didn't start, so this copy goes on: %v", err)

	return false
}

// crashNote is what to tell of the run before, if it stopped
// unexpectedly, see logfile.KeepCrash; "" else.
func (tlog *trayLog) crashNote() string {
	if !tlog.Rotated {
		return ""
	}

	note := logfile.KeepCrash(filepath.Dir(tlog.path))
	if note != "" {
		tlog.l.Printf("startup: the run before stopped unexpectedly; its log is kept as %s",
			logfile.Crash)
	}

	return note
}

// logStart logs the start of c, to the log at logPath, which is this
// process's own as busy, unless nil, tells: it says why, and the start
// line where it is, as the main log tells nothing of this start. It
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

// givesWay reports whether the copy of exe is to end at once, for an
// update another copy installs right now, see update.GivesWay, and
// returns its journal.
func givesWay(exe string) (*update.Journal, bool) {
	dir, ok := exeDir(exe)
	if !ok {
		return nil, false
	}

	return update.GivesWay(dir, version, processAlive)
}

// selfOwner is this process, for the journal of an update it installs.
func selfOwner() update.Owner {
	started, _ := win.SelfStarted()

	return update.Owner{PID: os.Getpid(), Started: started}
}

// processAlive reports whether o still runs: the process of its PID,
// started when it did.
func processAlive(o update.Owner) bool {
	started, err := win.ProcessStarted(o.PID)

	return err == nil && o.Started != 0 && started == o.Started
}

// trayOptions are the tray's for the running feed r, with updates.
func trayOptions(
	c *config,
	r *running,
	updates *appUpdate,
	exe, logPath string,
	l *log.Logger,
) *tray.Options {
	var (
		msfsState  func() tray.MSFSStart
		toggleMSFS func() tray.Toggled
	)

	// Without the exe's own path, there is nothing to write to exe.xml.
	if filepath.IsAbs(exe) {
		start := &msfsStart{
			exe:      exe,
			installs: exexml.Find,
			saved:    r.settings.optionsSaved,
			save:     r.settings.saveOptions,
			moved:    r.settings.optionsMoved,
			exposed:  func() string { return exposure(exe, systemAccess()) },
			tidied:   func() string { return tidiedFolder(exe, tidiedDirs()) },
			log:      l,
		}
		msfsState, toggleMSFS = start.state, start.toggle
	}

	return &tray.Options{
		Feed:         r.feed,
		Quit:         r.quit,
		MSFSStart:    msfsState,
		ToggleMSFS:   toggleMSFS,
		Settings:     r.settings.items,
		Destinations: r.destinations,
		RouteStatus:  r.routeStatus,
		VATSIM:       r.vatsim,
		SimBrief:     r.simbrief,
		MSFSPlan:     r.msfsPlan,
		Import:       r.importSimBrief,
		SessionEnd: func() {
			// Before the window procedure returns, after which Windows
			// may end the process before logfile.ByeLine.
			l.Print(logfile.SessionEndLine)
			updates.ended.Store(true)
			r.endSession()
		},
		Version: version,
		LogPath: logPath,
		Log:     l,
		Auto:    c.auto,

		PluginInstalled: r.pluginInstalled,
		Updates:         updates.items,
		Greeting:        updates.balloon,
		// In their order: warnings before a file saved, which the pilot
		// asked for, before what the updates and the routes tell.
		Balloons: []func() *tray.Balloon{
			r.warning, r.notices, r.saved, updates.balloon, r.routesProblem,
		},
		UpdateDue: updates.due,
		Started:   updates.started,
	}
}

// reportUsage tells of a wrong option. Started by MSFS (-auto), where a box
// would wait unseen at the sim's start, it goes to a log of this process's
// own instead, unless none can be written. It comes before the
// single-instance mutex is taken: a box doesn't keep it.
func reportUsage(text string, auto bool) {
	if auto && logUsage(text, logDirs(exePath())...) {
		return
	}

	notify(text, true)
}

func notify(text string, isErr bool) {
	if isErr {
		win.ShowError(text)
	} else {
		win.ShowInfo(text)
	}
}

// tidiedDirs are the user's folders that are no place to keep the exe,
// see tidiedFolder: those Windows can't find are left out.
func tidiedDirs() []namedDir {
	var dirs []namedDir

	for _, known := range []struct {
		name   string
		folder func() (string, error)
	}{
		{"Downloads", win.Downloads}, {"the Desktop", win.Desktop},
	} {
		dir, err := known.folder()
		if err == nil {
			dirs = append(dirs, namedDir{name: known.name, dir: dir})
		}
	}

	return dirs
}

// documentsDir is the user's Documents folder, wherever it is.
func documentsDir() (string, error) {
	dir, err := win.Documents()
	if err != nil {
		return "", fmt.Errorf("documents: %w", err)
	}

	return dir, nil
}

// updatePlugin updates the plugin for -finish-update, while MSFS is
// closed.
func updatePlugin(l *log.Logger) {
	installPlugin(exexml.Find(), pluginTokenCopy(), l, !msfsRunning())
}

// releaseInstance lets go of the single-instance mutex, for the copy an
// update starts.
func releaseInstance() { win.ReleaseInstance() }

// retakeInstance takes the single-instance mutex again, once the copy an
// update started ended, and reports whether it could: no other copy
// started meanwhile.
func retakeInstance() bool { return !win.AlreadyRunning() }

// msfsRunning reports whether MSFS runs on this PC.
func msfsRunning() bool { return win.MSFSRunning() }

// openBrowser opens a URL in the default browser.
func openBrowser(u string) error { return win.OpenURL(u) }

// openFile opens a file in the program registered for its kind.
func openFile(path string) error { return win.Open(path) }

// showFile shows a file in a window of Explorer, selected.
func showFile(path string) error { return win.ShowInExplorer(path) }

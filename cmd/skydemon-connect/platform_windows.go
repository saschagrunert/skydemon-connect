//go:build windows

package main

import (
	"errors"
	"fmt"
	"log"
	"os"
	"path/filepath"
	"syscall"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/appupdate"
	"github.com/saschagrunert/skydemon-connect/internal/efbwindow"
	"github.com/saschagrunert/skydemon-connect/internal/exexml"
	"github.com/saschagrunert/skydemon-connect/internal/fileio"
	"github.com/saschagrunert/skydemon-connect/internal/flightplan"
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
	alreadyRunning                 func() (bool, error)
	elevated, quitOther, trayShown func() bool
	openMSFS                       func() msfsProcess
	show                           func(text string)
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

	// A start by MSFS opens MSFS before it waits for another copy, so that
	// MSFS closing meanwhile still ends it.
	if c.auto {
		c.msfs = env.openMSFS()
	}

	// One instance only: a double-click and exe.xml would otherwise both
	// send. Checked before the log is opened, so as not to touch the
	// running instance's log.
	wait := othersWait(c, env)

	// Started by an MSFS run as administrator, the copy running quits for
	// this one, if it can't reach MSFS.
	quit := takeOver(c.auto, env.elevated, env.quitOther)

	// A mutex it can't tell of, e.g. as an object of another kind has its
	// name, which would keep this copy from ever starting, isn't taken for
	// another copy: it runs without, which the log says.
	var noMutex error

	ok, waited, asked := othersGone(func() bool {
		running, err := env.alreadyRunning()
		noMutex = err

		return running
	}, quit, wait)
	if !ok {
		tellRunning(c, env, waited, asked)

		return 0
	}

	c.waited, c.askedOther, c.noMutex = waited, asked, noMutex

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

// tellRunning tells that another copy still runs, see othersGone for
// waited and asked: in a box, or in the other log for a start by MSFS
// or by Windows at logon, which is silent. That log says why nothing
// happened. The box sends the user to the tray icon only while that
// copy's tray window is there: one in a console window has none, nor
// has a tray copy still starting, e.g. as it puts back an update's old
// files, and a tray copy closes its window first as it ends.
func tellRunning(c *config, env startEnv, waited time.Duration, asked bool) {
	if c.auto || c.logon {
		logAlreadyRunning(waited, asked, logDirs(env.exe)...)

		return
	}

	const noIcon = "SkyDemonConnect is already running, but without a tray icon, " +
		"e.g. in a console window, or it is still starting or ending: close it, or wait " +
		"a moment,"

	options := len(c.args) > 0

	switch shown := env.trayShown(); {
	case shown && options:
		env.show("SkyDemonConnect is already running; quit it to start it with " +
			"these options. " + tray.IconHint)
	case shown:
		env.show("SkyDemonConnect is already running. " + tray.IconHint)
	case options:
		env.show(noIcon + " to start it with these options.")
	default:
		env.show(noIcon + " first.")
	}
}

// othersWait is how long the start of c in env waits for another copy to
// end: a copy quit or closed with MSFS just now may still be ending. One
// whose tray window is there isn't, e.g. one whose icon Windows 11 hides,
// double-clicked again: the box then shows at once. A start by MSFS
// waits longer, see instanceWait.
func othersWait(c *config, env startEnv) time.Duration {
	switch {
	case c.auto:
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

// notStarted tells why the app didn't start, text: in a box, or, started
// by MSFS (auto), in logfile.Other next to the log of exe, see
// showUnlessLogged.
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
func gtnCheck(programData string) *folderCheck {
	return gtnCheckOf(win.ElevatedOrUnknown(), programData)
}

// gtnCheckOf is the check of the TDS GTNXi's folder below programData
// before each write there, see gtn.CheckFolder: of links and owners for a
// copy run as administrator, or one that can't tell, as elevated tells,
// see win.ElevatedOrUnknown; of links only for any other, which writes
// with its user's rights only, but mustn't be led by another user's
// junction in %PROGRAMDATA% into a folder only this user may write to.
func gtnCheckOf(elevated bool, programData string) *folderCheck {
	if !elevated {
		return &folderCheck{
			safe: func(dir string) error {
				return gtn.CheckFolder(programData, dir, fileio.IsLink, nil)
			},
			told: "for links before each write",
		}
	}

	return &folderCheck{
		safe: func(dir string) error {
			return gtn.CheckFolder(programData, dir, fileio.IsLink, win.OthersWhoCanReplace)
		},
		told: "for links and other owners before each write, as this copy runs as " +
			"administrator or can't tell whether it does",
	}
}

// pluginOwners is pluginOwnersOf for this process.
func pluginOwners() *plugin.Owners { return pluginOwnersOf(win.ElevatedOrUnknown()) }

// pluginOwnersOf is, for a copy run as administrator, or one that can't
// tell, as elevated tells, see win.ElevatedOrUnknown, how the plugin's
// install tells links and owners below the Community folder, see
// plugin.Owners; nil for any other, which writes with its user's rights
// only.
func pluginOwnersOf(elevated bool) *plugin.Owners {
	if !elevated {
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
// is ended as before: the sim's session times out. It returns why it
// can't.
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
	logfile.CrashTo(out)

	// In a box, as the console window closes as the process ends.
	if why := consoleGaveWay(exe, givesWay, exeExposure); why != "" {
		notStarted(why, c.auto, exe)

		return 0
	}

	err = runConsoleUntilInterrupt(c, out)
	if err != nil {
		notStarted(err.Error(), c.auto, exe)

		return exitError
	}

	return 0
}

// windowsVersion is which Windows runs, see win.Version.
func windowsVersion() string { return win.Version() }

// runsElevated tells whether this copy runs as administrator.
func runsElevated() (bool, error) { return win.SelfElevated() }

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

// exeExposure is elevatedExposure of this process, of exe: who else may
// change it or its folder, "" for none or a copy not run as
// administrator.
func exeExposure(exe string) string {
	return elevatedExposure(exe, win.ElevatedOrUnknown(), systemAccess())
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

// systemTray is the system's trayEnv for the copy of exe.
func systemTray(exe string) *trayEnv {
	exposed := exeExposure(exe)

	return &trayEnv{
		logDirs: logDirsOf(exe, appDir(), exposed != "", trustedDir), exposed: exposed,
		elevated: win.SelfElevated, givesWay: givesWay,
		recover: recoverAtStart, start: update.StartChild, release: releaseInstance,
		retake: retakeInstance, sim: simconnect.Run, routes: runRoutes, tray: tray.Run,
		sessionEnd: onSessionEnd, noticesDir: appDir(), logAside: appDir(),
	}
}

func runTray(c *config, exe string) int { return runTrayWith(c, exe, systemTray(exe)) }

// givesWay reports whether the copy of exe is to end at once, for an
// update another copy installs right now, see update.GivesWay, and
// returns its journal.
func givesWay(exe string) (*update.Journal, bool) {
	dir, ok := appupdate.ExeDir(exe)
	if !ok {
		return nil, false
	}

	return update.GivesWay(dir, version, processAlive)
}

// selfOwner is this process, for the journal of an update it installs,
// or why it can't tell when it started.
func selfOwner() (update.Owner, error) {
	started, err := win.SelfStarted()
	if err != nil {
		return update.Owner{}, fmt.Errorf("when this process started: %w", err)
	}

	return update.Owner{PID: os.Getpid(), Started: started}, nil
}

// processAlive reports whether o still runs: the process of its PID,
// started when it did.
func processAlive(o update.Owner) bool {
	started, err := win.ProcessStarted(o.PID)

	return err == nil && o.Started != 0 && started == o.Started
}

// reportUsage tells of a wrong option in a box, also as MSFS starts it
// (-auto), and in logfile.Other, see logUsage: MSFS's entry, or a
// shortcut, stays wrong until the pilot mends it, e.g. with an option this
// version no longer has, and nothing else tells why the app doesn't run,
// or why the update to it was undone. It comes before the single-instance
// mutex is taken: a box doesn't keep it.
func reportUsage(text string, auto bool) {
	logUsage(text, auto, logDirs(exePath())...)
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
// update started ended: nil if it could, errOtherCopy if another copy
// started meanwhile, or why it can't tell, which doesn't count as none,
// unless this copy never held the mutex: it ran without from its start,
// see runWith, and so it may again.
func retakeInstance() error {
	running, err := win.AlreadyRunning()

	switch {
	case errors.Is(err, win.ErrNoInstance) && !win.HeldInstance():
		return nil
	case err != nil:
		return err
	case running:
		return errOtherCopy
	}

	return nil
}

// msfsRunning reports whether MSFS runs on this PC.
func msfsRunning() bool { return win.MSFSRunning() }

// udpProcesses are the processes running, with their UDP ports.
func udpProcesses() ([]win.UDPProcess, error) { return win.UDPProcesses() }

// msfsStarted is when the MSFS 2024 running started, see win.MSFSStarted.
func msfsStarted() (int64, error) { return win.MSFSStarted() }

// copyText puts text on the clipboard.
func copyText(text string) error { return win.CopyText(text) }

// openBrowser opens a URL in the default browser.
func openBrowser(u string) error { return win.OpenURL(u) }

// openWindow opens page, the EFB app's, in a window of its own of the
// default browser, with a profile in the folder profile, see browserArgs;
// efbwindow.URL as openBrowser where that isn't known of the browser, or
// fails, and in a copy run as administrator, which would start the browser
// so too.
func openWindow(page, profile string) error {
	exe, err := win.BrowserExe()
	if err != nil || win.ElevatedOrUnknown() {
		return win.OpenURL(efbwindow.URL)
	}

	args := browserArgs(exe, page, profile)
	if args == nil || win.Start(exe, args...) != nil {
		return win.OpenURL(efbwindow.URL)
	}

	return nil
}

// systemWindows are the PC's windows, for the pin of the EFB app's page.
func systemWindows() windowCalls {
	return windowCalls{
		visible: win.VisibleWindows, title: win.WindowText, exe: win.WindowExe,
		onTop: win.OnTop, setOnTop: win.SetOnTop,
	}
}

// openFile opens a file in the program registered for its kind.
func openFile(path string) error { return win.Open(path) }

// routeProgram is the exe of the program that opens SkyDemon's routes, or
// why there is none, and openRoute opens one in it.
func routeProgram() (string, error) { return win.ProgramFor(flightplan.RouteExt) }

func openRoute(path string) error { return win.OpenQuiet(path) }

// showFile shows a file in a window of Explorer, selected.
func showFile(path string) error { return win.ShowInExplorer(path) }

// newLogonStart is Start with Windows for exe, in the user's Run key,
// saving the options it was started with in s.
func newLogonStart(exe string, s *liveSettings, l *log.Logger) *logonStart {
	return &logonStart{
		read: win.LogonStart, set: win.SetLogonStart, remove: win.RemoveLogonStart,
		exposed: func() string { return exposure(exe, systemAccess()) },
		tidied:  func() string { return tidiedFolder(longExe(exe), tidiedDirs()) },
		saved:   s.optionsSaved,
		save:    s.saveOptions,
		off:     func() string { return logonOff(win.ElevatedOrUnknown, win.DesktopIsSelf) },
		log:     l,
		exe:     exe,
	}
}

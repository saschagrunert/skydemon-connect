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
	"github.com/saschagrunert/skydemon-connect/internal/gtn"
	"github.com/saschagrunert/skydemon-connect/internal/simconnect"
	"github.com/saschagrunert/skydemon-connect/internal/tray"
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

// run starts the tray, or a console window with -console. The binary is
// built for the GUI subsystem, so without -console no window appears.
func run(c *config) int {
	// Without the exe's path, "Start with MSFS" is off and the log goes to
	// %LOCALAPPDATA%, not to MSFS's folder.
	exe := exePath()

	// Started by the update, which waits for it: no box, no other copy to
	// wait for.
	if c.finishUpdate {
		return finishUpdate(c, exe, updatePlugin, logDirs(exe)...)
	}

	// One instance only: a double-click and exe.xml would otherwise both
	// send. Checked before the log is opened, so as not to touch the
	// running instance's log. A copy quit or closed with MSFS just now
	// may still be ending.
	wait := startWait
	if c.auto {
		wait = instanceWait
		// Opened before the wait: MSFS closing meanwhile still ends
		// this copy.
		c.msfs = openMSFS()
	}

	// Started by an MSFS run as administrator, the copy running quits for
	// this one, if it can't reach MSFS.
	quit := takeOver(c.auto, win.Elevated, tray.QuitUnelevated)

	ok, waited, asked := othersGone(win.AlreadyRunning, quit, wait)
	if !ok {
		switch {
		case c.auto:
			// Started by MSFS, so silently: a log of its own says why
			// nothing happened.
			logAlreadyRunning(exe, waited, asked)
		case len(os.Args) > 1:
			win.ShowInfo("SkyDemonConnect is already running; quit it to start it with " +
				"these options. " + tray.IconHint)
		default:
			win.ShowInfo("SkyDemonConnect is already running. " + tray.IconHint)
		}

		return 0
	}

	c.waited, c.askedOther = waited, asked

	if closedMeanwhile(c, logDirs(exe)...) {
		return 0
	}

	// Run from inside the zip, the DLL is missing and "Start with MSFS"
	// would write a path that is gone tomorrow.
	if insideArchive(filepath.Dir(exe)) {
		notStarted(tempDirText, c.auto, exe)

		return exitError
	}

	if c.console {
		return runConsoleWindow(c, exe)
	}

	return runTray(c, exe)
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

	logOwnf(logDirs(exe), "SkyDemonConnect %s: %s is running after waiting %v; exiting",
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
		return gtn.CheckFolder(programData, dir, win.IsReparsePoint, win.TrustedOwner)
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
// appDir, in %LOCALAPPDATA%.
func logDirs(exe string) []string {
	var dirs []string
	if exe != "" {
		dirs = append(dirs, filepath.Dir(exe))
	}

	if dir := appDir(); dir != "" {
		dirs = append(dirs, dir)
	}

	return dirs
}

func runTray(c *config, exe string) int {
	opened := openLog(logDirs(exe)...)
	logFile, busy := opened.file, opened.busy
	l, logPath := newLogger(logFile), ""

	if logFile != nil {
		defer func() { _ = logFile.Close() }()

		logPath = logFile.Name()

		// A panic's stack goes to the log too: the GUI subsystem has no
		// standard error to print it to.
		_ = debug.SetCrashOutput(logFile, debug.CrashOptions{})
	}

	logStart(l, c, busy, logPath)

	// Before anything loads SimConnect.dll, which an update may put back;
	// a new version that put the old one back starts that in its place.
	note, back := recoverAtStart(exe, l)
	if back && handOver(exe, c.args, startChild, releaseInstance, l) {
		return 0
	}

	r, err := startWatched(context.Background(), c, simconnect.Run, runRoutes, l)
	if err != nil {
		l.Printf("startup: %v", err)
		showUnlessLogged(err.Error(), c.auto && logFile != nil)

		return exitError
	}
	defer r.stop()

	updates := newAppUpdate(c, exe, r.settings,
		func() bool { return c.demo || r.feed.Status().Connected }, l)
	updates.msfsClosed = r.msfsClosed
	updates.tell(note)
	updates.run()

	err = tray.Run(trayOptions(c, r, updates, exe, logPath, l))
	if err != nil {
		l.Printf("tray: %v", err)
		r.stop() // nothing is sent while the error shows
		showUnlessLogged(trayFailedText(err, logPath), c.auto && logFile != nil)

		return exitError
	}

	r.stop() // before "bye": the log then ends with the shutdown

	// The update's own lines end the log instead. Closing a nil file
	// only fails.
	closeLog := func() { _ = logFile.Close() }

	if !updates.finish(closeLog, func() *log.Logger { return reopenLog(logPath) }) {
		l.Printf("bye")
	}

	return 0
}

// logStart logs the start of c, to the log at logPath, which is this
// process's own as busy, unless nil, tells: it says why, and the start
// line where it is, as the main log tells nothing of this start.
func logStart(l *log.Logger, c *config, busy error, logPath string) {
	if busy == nil {
		l.Printf("SkyDemonConnect %s starting (%s)", version, optionsText(c))

		return
	}

	l.Printf("SkyDemonConnect %s starting (%s), logging to %s", version, optionsText(c), logPath)
	l.Print(busyText(busy))
}

// reopenLog is a logger that appends to the log at path again, once
// closed; one that discards without.
func reopenLog(path string) *log.Logger {
	l, _ := appendLogFile(path)

	return l
}

// trayOptions are the tray's for the running feed r, with updates.
func trayOptions(
	c *config,
	r *running,
	updates *appUpdate,
	exe, logPath string,
	l *log.Logger,
) *tray.Options {
	return &tray.Options{
		Feed:         r.feed,
		Quit:         r.quit,
		OptionsSaved: r.settings.optionsSaved,
		SaveOptions:  r.settings.saveOptions,
		Settings:     r.settings.items,
		Destinations: r.destinations,
		VATSIM:       r.vatsim,
		SimBrief:     r.simbrief,
		MSFSPlan:     r.msfsPlan,
		Import:       r.importSimBrief,
		SessionEnd: func() {
			updates.ended.Store(true)
			r.endSession()
		},
		Version: version,
		LogPath: logPath,
		ExePath: exe,
		Log:     l,
		Auto:    c.auto,

		PluginInstalled: r.pluginInstalled,
		RoutesProblem:   r.routesProblem,
		Updates:         updates.items,
		Notice:          updates.notice,
		UpdateDue:       updates.due,
		Started:         updates.started,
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
func updatePlugin(l *log.Logger) { installPlugin(exexml.Find(), l, !msfsRunning()) }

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

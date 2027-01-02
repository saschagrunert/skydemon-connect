//go:build !windows

package main

import (
	"context"
	"errors"
	"fmt"
	"log"
	"os"
	"path/filepath"
	"syscall"

	"github.com/saschagrunert/skydemon-connect/internal/plugin"
	"github.com/saschagrunert/skydemon-connect/internal/update"
	"github.com/saschagrunert/skydemon-connect/internal/win"
)

// prepare has nothing to do outside Windows.
func prepare() error { return nil }

// Outside Windows there is no simulator; the console mode is useful with
// -demo for testing.
func run(c *config) int {
	err := runConsoleUntilInterrupt(c, os.Stdout)
	if err != nil {
		notify(err.Error(), true)

		return exitError
	}

	return 0
}

// onSessionEnd has no session end or close to wait for outside Windows:
// SIGTERM covers both.
func onSessionEnd(_, _ func()) error { return nil }

// gtnCheck checks nothing outside Windows, where the TDS GTNXi isn't.
func gtnCheck(string) *folderCheck { return nil }

// pluginOwners asks nothing outside Windows, where MSFS isn't.
func pluginOwners() *plugin.Owners { return nil }

// addrInUse reports whether err is of a port another program listens on.
func addrInUse(err error) bool { return errors.Is(err, syscall.EADDRINUSE) }

// releaseInstance has no single-instance mutex to let go of outside
// Windows.
func releaseInstance() {}

// retakeInstance has none to take again either: it always can.
func retakeInstance() error { return nil }

// selfOwner is this process, for an update's journal: outside Windows,
// where nothing is installed, without its start.
func selfOwner() (update.Owner, error) { return update.Owner{PID: os.Getpid(), Started: 0}, nil }

// processAlive tells no process alive outside Windows, where no update
// is installed.
func processAlive(update.Owner) bool { return false }

// noMSFS is the MSFS outside Windows: none, never watched.
type noMSFS struct{}

func (noMSFS) UntilExits(ctx context.Context, _ *log.Logger) (context.Context, bool) {
	return ctx, false
}

func (noMSFS) Exited() bool { return false }

func (noMSFS) GaveUp() bool { return false }

// openMSFS has no MSFS to watch outside Windows.
func openMSFS() msfsProcess { return noMSFS{} }

// reportUsage tells of a wrong option on standard error: outside Windows
// there is no box to wait unseen.
func reportUsage(text string, _ bool) { notify(text, true) }

func notify(text string, isErr bool) {
	out := os.Stdout
	if isErr {
		out = os.Stderr
	}

	_, _ = fmt.Fprintln(out, text)
}

// documentsDir is the Documents folder in the home folder.
func documentsDir() (string, error) {
	home, err := os.UserHomeDir()
	if err != nil {
		return "", fmt.Errorf("no Documents folder: %w", err)
	}

	return filepath.Join(home, "Documents"), nil
}

// msfsRunning: MSFS runs on Windows only.
func msfsRunning() bool { return false }

// udpProcesses are none: SkyDemon runs on Windows only.
func udpProcesses() ([]win.UDPProcess, error) { return nil, nil }

// msfsStarted: none did, see msfsRunning.
func msfsStarted() (int64, error) { return 0, nil }

// windowsVersion is none outside Windows.
func windowsVersion() string { return "" }

// runsElevated: nothing does outside Windows.
func runsElevated() (bool, error) { return false, nil }

var errNoBrowser = errors.New("no browser to open outside Windows")

var errNoClipboard = errors.New("no clipboard outside Windows")

// copyText copies nothing outside Windows.
func copyText(string) error { return errNoClipboard }

// openBrowser opens nothing outside Windows, where the app runs for tests.
func openBrowser(string) error { return errNoBrowser }

// openWindow opens nothing outside Windows either.
func openWindow(_, _ string) error { return errNoBrowser }

// systemWindows are none outside Windows, so that the rest isn't asked.
func systemWindows() windowCalls {
	return windowCalls{visible: func(string) []uintptr { return nil }}
}

// openFile opens nothing outside Windows either.
func openFile(string) error { return errNoBrowser }

// routeProgram and openRoute have no program outside Windows either.
func routeProgram() (string, error) { return "", errNoBrowser }

func openRoute(string) error { return errNoBrowser }

// showFile shows nothing outside Windows either.
func showFile(string) error { return errNoBrowser }

// longName is path: only Windows has short names.
func longName(path string) (string, bool) { return path, true }

// showUnlessLogged prints the error text, unless logged: outside Windows
// there is no box.
func showUnlessLogged(text string, logged bool) {
	if !logged {
		notify(text, true)
	}
}

// systemAccess tells exposure of no one outside Windows, where nothing
// runs as administrator.
func systemAccess() access {
	return access{
		change: func(string) ([]string, error) { return nil, nil },
		move:   func(string) ([]string, error) { return nil, nil },
		linked: func(string) (bool, error) { return false, nil },
	}
}

// tidiedDirs are none outside Windows, see tidiedFolder.
func tidiedDirs() []namedDir { return nil }

// newLogonStart has no Start with Windows outside Windows.
func newLogonStart(string, *liveSettings, *log.Logger) *logonStart { return nil }

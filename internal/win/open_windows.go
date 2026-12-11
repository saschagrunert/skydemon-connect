//go:build windows

package win

import (
	"context"
	"errors"
	"fmt"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"syscall"
	"unsafe"
)

var (
	procShellExecuteExW            = shell32.NewProc("ShellExecuteExW")
	procCoInitializeEx             = ole32.NewProc("CoInitializeEx")
	procCoUninitialize             = ole32.NewProc("CoUninitialize")
	procGetSystemWindowsDirectoryW = kernel32.NewProc("GetSystemWindowsDirectoryW")
	procGetShellWindow             = user32.NewProc("GetShellWindow")
)

const (
	// coinitShell is COINIT_APARTMENTTHREADED | COINIT_DISABLE_OLE1DDE,
	// as ShellExecute wants it.
	coinitShell  = 0x2 | 0x4
	swShowNormal = 1
	// seeMaskNoAsync (SEE_MASK_NOASYNC) makes ShellExecuteEx finish before
	// it returns, as COM is torn down right after; seeMaskFlagNoUI
	// (SEE_MASK_FLAG_NO_UI) keeps its boxes away, also "Open with".
	seeMaskNoAsync  = 0x00000100
	seeMaskFlagNoUI = 0x00000400
)

var errNotOpened = errors.New("ShellExecuteEx failed")

// shellExecuteInfo is SHELLEXECUTEINFOW.
type shellExecuteInfo struct {
	Size       uint32
	Mask       uint32
	Wnd        uintptr
	Verb       *uint16
	File       *uint16
	Parameters *uint16
	Directory  *uint16
	Show       int32
	InstApp    uintptr
	IDList     uintptr
	Class      *uint16
	KeyClass   uintptr
	HotKey     uint32
	// Icon is the union of hIcon and hMonitor.
	Icon    uintptr
	Process uintptr
}

// Open opens a file in the program registered for its kind, or lets
// Windows ask for one. It may block while that starts. ShellExecuteEx may
// use shell extensions that need COM: the calling goroutine is locked to
// its OS thread for the call, and COM is set up on that thread and torn
// down after. A thread that has COM already, e.g. the tray's, keeps it.
// A process run as administrator, or one that can't tell, opens it
// through Explorer instead, see viaExplorer, if the desktop's Explorer
// runs as this process's user.
func Open(file string) error { return systemLauncher().open(file, seeMaskNoAsync) }

// OpenURL opens a URL in the default browser, as Open. With
// ShellExecuteEx, Windows shows no box of its own: a failure is the
// caller's to tell. Through Explorer, Windows may show its own, e.g.
// without a browser, and a failure after Explorer started isn't told.
func OpenURL(u string) error {
	return systemLauncher().open(u, seeMaskNoAsync|seeMaskFlagNoUI)
}

// launcher opens files and URLs: with shell, ShellExecuteEx, or, while
// elevated tells this process runs as administrator and desktopIsSelf
// that the desktop's Explorer runs as its user, with explorer.
type launcher struct {
	elevated, desktopIsSelf func() bool
	shell                   func(target string, mask uint32) error
	explorer                func(target string) error
}

// systemLauncher is the system's launcher.
func systemLauncher() launcher {
	return launcher{
		elevated: ElevatedOrUnknown, desktopIsSelf: desktopIsSelf,
		shell: shellExecute, explorer: viaExplorer,
	}
}

// open opens target, with the ShellExecuteEx flags mask unless through
// Explorer.
func (l launcher) open(target string, mask uint32) error {
	if l.elevated() && l.desktopIsSelf() {
		return l.explorer(target)
	}

	return l.shell(target, mask)
}

// DesktopIsSelf is desktopIsSelf: e.g. for what the user's own settings,
// such as the Run key, would reach.
func DesktopIsSelf() bool { return desktopIsSelf() }

// desktopIsSelf reports whether the desktop's Explorer, the process of
// the shell's window, runs as this process's user; false where that
// can't be told. MSFS run as administrator with another account's
// password runs the app as that account, whose files, e.g. the settings
// in its %LOCALAPPDATA%, the desktop's user may not read: Explorer would
// open them as that user.
func desktopIsSelf() bool {
	hwnd, _, _ := procGetShellWindow.Call()
	if hwnd == 0 {
		return false
	}

	pid := WindowProcess(hwnd)
	if pid == 0 {
		return false
	}

	theirs, err := processUserSID(pid)
	if err != nil {
		return false
	}

	ours, err := userSID()

	return err == nil && ours == theirs
}

var (
	errExplorer = errors.New("couldn't start Explorer")
	errQuote    = errors.New("has a quote, which Explorer can't be given")
)

// viaExplorer opens target as the user's own Explorer does, without
// administrator rights. A process run as administrator, e.g. one that an
// MSFS run so started, would else start the browser or the editor as
// administrator too, and with a browser not yet running, the whole
// browser session. Explorer started with a file or a URL hands it to the
// Explorer that runs the desktop, unelevated, and ends. Of the two known
// ways, it is the simple one: the other, IShellDispatch2.ShellExecute of
// the desktop's shell view, takes a chain of COM calls through vtables,
// with VARIANT and BSTR values, that nothing else here needs, and can't
// be tried without a desktop. Explorer drops the verb, but "open" is the
// only one used, and tells nothing of a failure after it started: it
// ends with 1 either way. Not tried on a PC: Explorer set to open folder
// windows in a separate process, and the longest URLs, e.g. VATSIM's of
// up to 2000 characters, see vatsim's maxURL, on Explorer's command
// line.
func viaExplorer(target string) error { return startExplorer(target, explorerArgs) }

// ShowInExplorer opens a window of Explorer at the file path, selected,
// as the user's own Explorer does, see viaExplorer.
func ShowInExplorer(path string) error { return startExplorer(path, selectArgs) }

// startExplorer starts Explorer with the command line args makes of
// target, without waiting for it: see viaExplorer.
func startExplorer(target string, args func(string) string) error {
	if strings.ContainsRune(target, '"') {
		return fmt.Errorf("%s %w", target, errQuote)
	}

	dir, err := windowsDir()
	if err != nil {
		return fmt.Errorf("%w: %w", errExplorer, err)
	}

	// Its full path, not one PATH or the working directory, e.g. MSFS's,
	// offers.
	cmd := exec.CommandContext(context.Background(), //nolint:gosec // Windows' own Explorer
		filepath.Join(dir, "explorer.exe"))
	cmd.SysProcAttr = &syscall.SysProcAttr{CmdLine: args(target)}

	err = cmd.Start()
	if err != nil {
		return fmt.Errorf("%w: %w", errExplorer, err)
	}

	// Not waited for: only its handle is let go of.
	_ = cmd.Process.Release()

	return nil
}

// selectArgs is Explorer's command line to show path, selected, quoted
// whole, as explorerArgs does.
func selectArgs(path string) string { return `explorer.exe /select,"` + path + `"` }

// explorerArgs is Explorer's command line to open target: quoted whole,
// as Explorer takes a comma for the end of an argument, e.g. in a folder
// "Smith, John".
func explorerArgs(target string) string { return `explorer.exe "` + target + `"` }

// windowsDir is the Windows folder, where explorer.exe is.
func windowsDir() (string, error) {
	dir, err := utf16Call(func(buf []uint16) (uint32, error) {
		n, _, err := procGetSystemWindowsDirectoryW.Call(uintptr(unsafe.Pointer(&buf[0])),
			uintptr(len(buf)))
		if n == 0 {
			return 0, err //nolint:wrapcheck // wrapped below
		}

		return uint32(n), nil //nolint:gosec // a path's length
	})
	if err != nil {
		return "", fmt.Errorf("GetSystemWindowsDirectory: %w", err)
	}

	return dir, nil
}

// InitShellCOM sets up COM on the calling thread, which must stay
// locked to its goroutine, as ShellExecute wants it, and returns what
// undoes that. S_OK and S_FALSE both need a CoUninitialize; a failure,
// e.g. a thread set up another way, doesn't, and its undo does nothing.
func InitShellCOM() func() {
	r, _, _ := procCoInitializeEx.Call(0, coinitShell)
	if int32(r) < 0 { //nolint:gosec // HRESULT, negative on failure
		return func() {}
	}

	return func() { _, _, _ = procCoUninitialize.Call() }
}

// shellExecute opens target with ShellExecuteEx, with the flags mask.
func shellExecute(target string, mask uint32) error {
	runtime.LockOSThread()

	defer runtime.UnlockOSThread()

	// A target with a NUL in it opens nothing, not the part before.
	file, err := syscall.UTF16PtrFromString(target)
	if err != nil {
		return fmt.Errorf("%w: %w", errNotOpened, err)
	}

	defer InitShellCOM()()

	info := shellExecuteInfo{
		Mask: mask,
		Verb: UTF16Ptr("open"),
		File: file,
		Show: swShowNormal,
	}
	info.Size = uint32(unsafe.Sizeof(info))

	ok, _, err := procShellExecuteExW.Call(uintptr(unsafe.Pointer(&info)))
	if ok == 0 {
		return fmt.Errorf("%w: %w", errNotOpened, err)
	}

	return nil
}

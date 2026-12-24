//go:build windows

package win

import (
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"syscall"
	"testing"
	"unsafe"
)

// alreadyRunning is AlreadyRunning of the mutex named mutex, which it
// keeps open, if it made it, until the process ends; it fails t if it
// can't tell.
func alreadyRunning(t *testing.T, mutex string) bool {
	t.Helper()

	_, running, err := createInstance(mutex)
	if err != nil {
		t.Fatal(err)
	}

	return running
}

// This process's elevation reads the same by its own handle and by its
// PID, as another's is read; a PID of none is an error.
func TestElevated(t *testing.T) {
	t.Parallel()

	elevated, err := ProcessElevated(uint32(os.Getpid()))
	if err != nil || elevated != Elevated() {
		t.Errorf("by PID %v, %v; by handle %v", elevated, err, Elevated())
	}

	_, err = ProcessElevated(0)
	if err == nil {
		t.Error("PID 0: no error")
	}

	if ElevatedOrUnknown() != elevated {
		t.Errorf("elevated or unknown %v, elevated %v", ElevatedOrUnknown(), elevated)
	}
}

// A check that guards a copy run as administrator takes one that can't
// tell as such.
func TestElevatedOrUnknown(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		elevated bool
		err      error
		want     bool
	}{
		{false, nil, false},
		{true, nil, true},
		{false, syscall.ERROR_ACCESS_DENIED, true},
	} {
		if got := elevatedOrUnknown(tc.elevated, tc.err); got != tc.want {
			t.Errorf("elevatedOrUnknown(%v, %v) = %v, want %v", tc.elevated, tc.err, got, tc.want)
		}
	}
}

func TestAlreadyRunning(t *testing.T) {
	t.Parallel()

	name := fmt.Sprintf(`Local\SkyDemonConnectTest%d`, os.Getpid())

	if alreadyRunning(t, name) {
		t.Fatal("first call: already running")
	}

	if !alreadyRunning(t, name) {
		t.Error("second call: not running")
	}
}

// Asked again while this process holds the mutex, AlreadyRunning doesn't
// take its own for another instance's; once let go, it takes it again.
// Not parallel: it takes the app's own mutex, which a copy of the app
// running on this PC holds, which skips it.
//
//nolint:paralleltest // the process's one mutex
func TestAlreadyRunningOwn(t *testing.T) {
	running, err := AlreadyRunning()
	if err != nil || running {
		t.Skipf("the app's mutex is held, or can't be told: %v, %v", running, err)
	}

	defer ReleaseInstance()

	running, err = AlreadyRunning()
	if running || err != nil {
		t.Errorf("again: %v, %v", running, err)
	}

	ReleaseInstance()

	running, err = AlreadyRunning()
	if running || err != nil || !HeldInstance() {
		t.Errorf("after letting go: %v, %v", running, err)
	}
}

// A mutex whose name an object of another kind has can't tell whether
// another instance runs: not taken for none running, which would let a
// second copy run without the mutex.
func TestAlreadyRunningCantTell(t *testing.T) {
	t.Parallel()

	name := fmt.Sprintf(`Local\SkyDemonConnectTestEvent%d`, os.Getpid())

	event, _, err := kernel32.NewProc("CreateEventW").Call(0, 1, 0,
		uintptr(unsafe.Pointer(UTF16Ptr(name))))
	if event == 0 {
		t.Fatal(err)
	}

	defer func() { _ = syscall.CloseHandle(syscall.Handle(event)) }()

	h, running, err := createInstance(name)
	if h != 0 || running || !errors.Is(err, ErrNoInstance) {
		t.Errorf("handle %d, running %v, %v", h, running, err)
	}
}

// A call that found the mutex doesn't keep it: once the instance that
// holds it ends, the next call takes it, as a start by MSFS asks again
// while another copy ends.
func TestAlreadyRunningLetsGo(t *testing.T) {
	t.Parallel()

	name := fmt.Sprintf(`Local\SkyDemonConnectTestLetsGo%d`, os.Getpid())

	other, _, err := procCreateMutexW.Call(0, 0, uintptr(unsafe.Pointer(UTF16Ptr(name))))
	if other == 0 {
		t.Fatal(err)
	}

	if !alreadyRunning(t, name) {
		t.Fatal("not running while held")
	}

	_ = syscall.CloseHandle(syscall.Handle(other))

	if alreadyRunning(t, name) {
		t.Error("still running once the holder let go")
	}
}

// shellExecuteInfo is as large as SHELLEXECUTEINFOW, which ShellExecuteEx
// checks by its Size.
func TestShellExecuteInfoSize(t *testing.T) {
	t.Parallel()

	want := map[string]uintptr{"amd64": 112, "arm64": 112, "386": 60}[runtime.GOARCH]
	if got := unsafe.Sizeof(shellExecuteInfo{}); want != 0 && got != want {
		t.Errorf("size %d, want %d", got, want)
	}
}

// A string with a NUL in it is cut there for a Win32 call, as the call
// would read it, not made empty; a target to open with one opens
// nothing.
func TestUTF16PtrNUL(t *testing.T) {
	t.Parallel()

	for s, want := range map[string]string{"open": "open", "Run\x00x": "Run", "\x00x": ""} {
		p := UTF16Ptr(s)
		if got := syscall.UTF16ToString(unsafe.Slice(p, len(want)+1)); got != want {
			t.Errorf("%q: %q, want %q", s, got, want)
		}
	}

	err := shellExecute("https://example.com\x00x", 0)
	if !errors.Is(err, errNotOpened) {
		t.Errorf("opened a target with a NUL: %v", err)
	}
}

// A copy run as administrator opens through Explorer, which runs
// unelevated, while the desktop's Explorer runs as its user; any other,
// e.g. one run as another account, MSFS's administrator, whose files the
// desktop's user may not read, with ShellExecuteEx and the flags asked
// for.
func TestLauncher(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		elevated, sameUser bool
		want               string
	}{
		{false, true, `shell C:\x.log 0x100`},
		{true, true, `explorer C:\x.log`},
		{true, false, `shell C:\x.log 0x100`},
	} {
		var got []string

		l := launcher{
			elevated:      func() bool { return tc.elevated },
			desktopIsSelf: func() bool { return tc.sameUser },
			shell: func(target string, mask uint32) error {
				got = append(got, fmt.Sprintf("shell %s %#x", target, mask))

				return nil
			},
			explorer: func(target string) error {
				got = append(got, "explorer "+target)

				return nil
			},
		}

		err := l.open(`C:\x.log`, seeMaskNoAsync)
		if err != nil {
			t.Fatal(err)
		}

		if len(got) != 1 || got[0] != tc.want {
			t.Errorf("elevated %v, same user %v: %q, want %q", tc.elevated, tc.sameUser, got,
				tc.want)
		}
	}

	// A process's user is read by its PID as desktopIsSelf reads
	// Explorer's: this one's is this user. Whose the desktop's Explorer
	// is depends on the PC, e.g. CI's runner: only logged.
	sid, err := processUserSID(uint32(os.Getpid()))
	self, selfErr := userSID()

	if err != nil || selfErr != nil || sid != self {
		t.Errorf("this process's user %q, %v; want %q, %v", sid, err, self, selfErr)
	}

	t.Logf("the desktop's Explorer runs as this user: %v", desktopIsSelf())
}

// Explorer is in the Windows folder, and gets the target quoted whole;
// one with a quote, which no path and no URL made here has, isn't
// started.
func TestExplorer(t *testing.T) {
	t.Parallel()

	dir, err := windowsDir()
	if err != nil {
		t.Fatal(err)
	}

	_, err = os.Stat(filepath.Join(dir, "explorer.exe"))
	if err != nil {
		t.Errorf("explorer.exe: %v", err)
	}

	if got := explorerArgs(`C:\Users\Smith, John\x.log`); got !=
		`explorer.exe "C:\Users\Smith, John\x.log"` {
		t.Errorf("command line %s", got)
	}

	if got := selectArgs(`C:\Users\Smith, John\x.aircraft`); got !=
		`explorer.exe /select,"C:\Users\Smith, John\x.aircraft"` {
		t.Errorf("command line to show a file %s", got)
	}

	err = viaExplorer(`C:\x".log`)
	if !errors.Is(err, errQuote) {
		t.Errorf("with a quote: %v", err)
	}

	err = ShowInExplorer(`C:\x".aircraft`)
	if !errors.Is(err, errQuote) {
		t.Errorf("shown with a quote: %v", err)
	}
}

// A kind of file no program is registered for has none, not the one that
// asks for one: which have, depends on the PC, so it is only logged.
func TestProgramFor(t *testing.T) {
	t.Parallel()

	exe, err := ProgramFor(".skydemonconnect-test")
	if exe != "" || !errors.Is(err, errNoProgram) {
		t.Errorf("%q, %v", exe, err)
	}

	exe, err = ProgramFor(".txt")
	t.Logf(".txt: %q, %v", exe, err)
}

// Every Win32 procedure exists: NewProc only looks a name up on the first
// call, which a typo would turn into a panic on a user's PC.
func TestProcsExist(t *testing.T) {
	t.Parallel()

	for _, p := range []*syscall.LazyProc{
		procMessageBoxW, procCreateMutexW, procAllocConsole,
		procSetDefaultDllDirectories, procQueryFullProcessImageNameW,
		procGetModuleHandleW, procRegisterClassExW, procCreateWindowExW,
		procDefWindowProcW, procGetMessageW, procDispatchMessageW,
		procShellExecuteExW, procCoInitializeEx, procCoUninitialize,
		procSetConsoleMode, procSHGetKnownFolderPath, procCoTaskMemFree,
		procGetNamedSecurityInfoW, procGetSystemWindowsDirectoryW, procGetShellWindow,
		procGetWindowThreadProcessID, procTranslateMessage, procPostMessageW,
		procSetForegroundWindow, procPostQuitMessage, procDestroyWindow, procFindWindowW,
		procSetTimer, procKillTimer, procRegisterWindowMessageW, procChangeWindowMsgFilter,
		procCreatePopupMenu, procAppendMenuW, procTrackPopupMenu, procEndMenu,
		procDestroyMenu, procGetCursorPos, procCreateIconIndirect, procDestroyIcon,
		procGetSystemMetrics, procGetDpiForWindow, procGetSystemMetricsForDpi,
		procCreateDIBSection, procCreateBitmap, procDeleteObject, procShellNotifyIconW,
		procAssocQueryStringW, procFindWindowExW, procIsWindowVisible, procGetWindowLongW,
		procSetWindowPos,
	} {
		err := p.Find()
		if err != nil {
			t.Error(err)
		}
	}
}

// The Documents, Downloads and Desktop folders are found, as absolute
// paths.
func TestKnownFolders(t *testing.T) {
	t.Parallel()

	for name, folder := range map[string]func() (string, error){
		"Documents": Documents, "Downloads": Downloads, "Desktop": Desktop,
	} {
		dir, err := folder()
		if err != nil || !filepath.IsAbs(dir) {
			t.Errorf("%s: %q, %v", name, dir, err)
		}
	}
}

// A junction, its folder and the folder of this user's it points to are
// this user's, or the administrators' when the test runs elevated, as on
// CI.
func TestOwner(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()
	target := filepath.Join(dir, "Target")
	link := filepath.Join(dir, "Junction")

	err := os.Mkdir(target, 0o700)
	if err != nil {
		t.Fatal(err)
	}

	//nolint:gosec // the test's own folders
	out, err := exec.CommandContext(t.Context(), "cmd", "/c", "mklink", "/J", link, target).
		CombinedOutput()
	if err != nil {
		t.Skipf("junctions can't be made: %v: %s", err, out)
	}

	for _, path := range []string{dir, target, link} {
		trusted, err := TrustedOwner(path)
		if err != nil || !trusted {
			t.Errorf("%s: trusted %v, %v", path, trusted, err)
		}
	}

	_, err = TrustedOwner(filepath.Join(dir, "Missing"))
	if err == nil {
		t.Error("the owner of none: no error")
	}
}

// This process's user has a SID, of the NT authority.
func TestUserSID(t *testing.T) {
	t.Parallel()

	sid, err := userSID()
	if err != nil || !strings.HasPrefix(sid, "S-1-5-") {
		t.Errorf("SID %q, %v", sid, err)
	}
}

// A path that can't be one, with a NUL, is an error, not a folder safe.
func TestOwnerOfNoPath(t *testing.T) {
	t.Parallel()

	const bad = "C:\\a\x00b"

	sid, err := ownerSID(bad)
	if err == nil || sid != "" {
		t.Errorf("owner %q, %v", sid, err)
	}

	trusted, err := TrustedOwner(bad)
	if err == nil || trusted {
		t.Errorf("trusted %v, %v", trusted, err)
	}
}

// The session window can be created; the session end itself can't be
// tested.
func TestOnSessionEnd(t *testing.T) {
	t.Parallel()

	err := OnSessionEnd(func() { t.Error("called without a session end") },
		func() { t.Error("called without a close") })
	if err != nil {
		t.Fatal(err)
	}
}

// The session window's procedure lets the session end, calls fn as it
// ends and closed on WM_CLOSE, e.g. from taskkill without /F, which it
// handles itself, so that the window stays.
func TestSessionProc(t *testing.T) {
	t.Parallel()

	var ended, closed int

	proc := sessionProc(func() { ended++ }, func() { closed++ })

	for _, step := range []struct {
		message       uint32
		wparam, want  uintptr
		ended, closed int
	}{
		{WMQueryEndSession, 0, 1, 0, 0},
		{WMEndSession, 0, 0, 0, 0}, // the session goes on
		{WMEndSession, 1, 0, 1, 0},
		{WMClose, 0, 0, 1, 1},
	} {
		if r := proc(0, step.message, step.wparam, 0); r != step.want ||
			ended != step.ended || closed != step.closed {
			t.Errorf("message %#x, wparam %d: returned %d, ended %d, closed %d times",
				step.message, step.wparam, r, ended, closed)
		}
	}
}

// A system DLL is loaded by its full path in System32, the folder
// explorer.exe's Windows folder holds.
func TestSystemDLL(t *testing.T) {
	t.Parallel()

	windows, err := windowsDir()
	if err != nil {
		t.Fatal(err)
	}

	dll := SystemDLL("user32.dll")
	if !strings.EqualFold(dll.Name, filepath.Join(windows, "System32", "user32.dll")) {
		t.Errorf("user32.dll at %q", dll.Name)
	}

	for _, d := range []*syscall.LazyDLL{dll, SystemDLL("gdi32.dll"), ole32, kernel32} {
		err := d.Load()
		if err != nil {
			t.Errorf("%s: %v", d.Name, err)
		}
	}
}

//go:build windows

package win

import (
	"fmt"
	"os"
	"path/filepath"
	"runtime"
	"syscall"
	"testing"
	"unsafe"
)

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
}

func TestAlreadyRunning(t *testing.T) {
	t.Parallel()

	name := fmt.Sprintf(`Local\SkyDemonConnectTest%d`, os.Getpid())

	if alreadyRunning(name) {
		t.Fatal("first call: already running")
	}

	if !alreadyRunning(name) {
		t.Error("second call: not running")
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

	if !alreadyRunning(name) {
		t.Fatal("not running while held")
	}

	_ = syscall.CloseHandle(syscall.Handle(other))

	if alreadyRunning(name) {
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
	} {
		err := p.Find()
		if err != nil {
			t.Error(err)
		}
	}
}

// The Documents folder is found, as an absolute path.
func TestDocuments(t *testing.T) {
	t.Parallel()

	dir, err := Documents()
	if err != nil || !filepath.IsAbs(dir) {
		t.Errorf("Documents: %q, %v", dir, err)
	}
}

// The session window can be created; the session end itself can't be
// tested.
func TestOnSessionEnd(t *testing.T) {
	t.Parallel()

	err := OnSessionEnd(func() { t.Error("called without a session end") })
	if err != nil {
		t.Fatal(err)
	}
}

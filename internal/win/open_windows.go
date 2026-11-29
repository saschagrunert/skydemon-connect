//go:build windows

package win

import (
	"errors"
	"fmt"
	"runtime"
	"unsafe"
)

var (
	procShellExecuteExW = shell32.NewProc("ShellExecuteExW")
	procCoInitializeEx  = ole32.NewProc("CoInitializeEx")
	procCoUninitialize  = ole32.NewProc("CoUninitialize")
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
func Open(file string) error { return open(file, seeMaskNoAsync) }

// OpenURL opens a URL in the default browser, as Open, without any box
// of Windows': a failure is the caller's to tell.
func OpenURL(u string) error { return open(u, seeMaskNoAsync|seeMaskFlagNoUI) }

func open(target string, mask uint32) error {
	runtime.LockOSThread()

	defer runtime.UnlockOSThread()

	// S_OK and S_FALSE both need a CoUninitialize; a failure, e.g. a
	// thread set up another way, doesn't.
	r, _, _ := procCoInitializeEx.Call(0, coinitShell)
	if int32(r) >= 0 { //nolint:gosec // HRESULT, negative on failure
		defer func() { _, _, _ = procCoUninitialize.Call() }()
	}

	info := shellExecuteInfo{
		Mask: mask,
		Verb: UTF16Ptr("open"),
		File: UTF16Ptr(target),
		Show: swShowNormal,
	}
	info.Size = uint32(unsafe.Sizeof(info))

	ok, _, err := procShellExecuteExW.Call(uintptr(unsafe.Pointer(&info)))
	if ok == 0 {
		return fmt.Errorf("%w: %w", errNotOpened, err)
	}

	return nil
}

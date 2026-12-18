//go:build windows

package win

import (
	"fmt"
	"syscall"
	"unsafe"
)

var (
	procGetModuleHandleW         = kernel32.NewProc("GetModuleHandleW")
	procRegisterClassExW         = user32.NewProc("RegisterClassExW")
	procCreateWindowExW          = user32.NewProc("CreateWindowExW")
	procDefWindowProcW           = user32.NewProc("DefWindowProcW")
	procGetMessageW              = user32.NewProc("GetMessageW")
	procTranslateMessage         = user32.NewProc("TranslateMessage")
	procDispatchMessageW         = user32.NewProc("DispatchMessageW")
	procPostMessageW             = user32.NewProc("PostMessageW")
	procSetForegroundWindow      = user32.NewProc("SetForegroundWindow")
	procGetWindowThreadProcessID = user32.NewProc("GetWindowThreadProcessId")
	procPostQuitMessage          = user32.NewProc("PostQuitMessage")
	procDestroyWindow            = user32.NewProc("DestroyWindow")
	procFindWindowW              = user32.NewProc("FindWindowW")
	procSetTimer                 = user32.NewProc("SetTimer")
	procKillTimer                = user32.NewProc("KillTimer")
	procRegisterWindowMessageW   = user32.NewProc("RegisterWindowMessageW")
	procChangeWindowMsgFilter    = user32.NewProc("ChangeWindowMessageFilterEx")
)

// WndClassEx is WNDCLASSEXW.
type WndClassEx struct {
	Size       uint32
	Style      uint32
	WndProc    uintptr
	ClsExtra   int32
	WndExtra   int32
	Instance   uintptr
	Icon       uintptr
	Cursor     uintptr
	Background uintptr
	MenuName   *uint16
	ClassName  *uint16
	IconSm     uintptr
}

// Msg is MSG.
type Msg struct {
	Hwnd    uintptr
	Message uint32
	WParam  uintptr
	LParam  uintptr
	Time    uint32
	Pt      struct{ X, Y int32 }
	Private uint32
}

// The sizes of the 64-bit SDK: a layout that differs fails the build.
var (
	_ [80]byte = [unsafe.Sizeof(WndClassEx{})]byte{}
	_ [48]byte = [unsafe.Sizeof(Msg{})]byte{}
)

// WindowProc is a window procedure. message is a UINT: as a uint32, the
// undefined upper half of its 64-bit register is ignored.
type WindowProc func(hwnd uintptr, message uint32, wparam, lparam uintptr) uintptr

// HiddenWindow registers the window class class, whose procedure is proc,
// and creates its window, titled title, "" for none: top-level, never
// shown, with no WS_VISIBLE and no taskbar button. It belongs to the
// calling thread, which serves it, see MessageLoop. Windows allows a
// limited number of callbacks, and a class is registered once: call it
// once per class and process.
func HiddenWindow(class, title string, proc WindowProc) (uintptr, error) {
	inst, _, _ := procGetModuleHandleW.Call(0)
	cls := UTF16Ptr(class)

	wc := WndClassEx{WndProc: syscall.NewCallback(proc), Instance: inst, ClassName: cls}
	wc.Size = uint32(unsafe.Sizeof(wc))

	r, _, err := procRegisterClassExW.Call(uintptr(unsafe.Pointer(&wc)))
	if r == 0 {
		return 0, fmt.Errorf("RegisterClassEx: %w", err)
	}

	// Converted to uintptr in the call only, which keeps it alive.
	var name *uint16
	if title != "" {
		name = UTF16Ptr(title)
	}

	hwnd, _, err := procCreateWindowExW.Call(0, uintptr(unsafe.Pointer(cls)),
		uintptr(unsafe.Pointer(name)), 0, 0, 0, 0, 0, 0, 0, inst, 0)
	if hwnd == 0 {
		return 0, fmt.Errorf("CreateWindowEx: %w", err)
	}

	return hwnd, nil
}

// DefWindowProc is Windows' own handling of a message a window procedure
// leaves be.
func DefWindowProc(hwnd uintptr, message uint32, wparam, lparam uintptr) uintptr {
	r, _, _ := procDefWindowProcW.Call(hwnd, uintptr(message), wparam, lparam)

	return r
}

// MessageLoop serves the windows of the calling thread until WM_QUIT, or
// until GetMessage fails, which it returns.
func MessageLoop() error {
	var message Msg

	for {
		r, _, err := procGetMessageW.Call(uintptr(unsafe.Pointer(&message)), 0, 0, 0)

		switch int32(r) { //nolint:gosec // BOOL, -1 on error
		case 0:
			return nil
		case -1:
			return fmt.Errorf("GetMessage: %w", err)
		}

		_, _, _ = procTranslateMessage.Call(uintptr(unsafe.Pointer(&message)))
		_, _, _ = procDispatchMessageW.Call(uintptr(unsafe.Pointer(&message)))
	}
}

// PostMessage posts message to the window hwnd, from any goroutine, and
// reports whether it worked.
func PostMessage(hwnd uintptr, message uint32) bool {
	r, _, _ := procPostMessageW.Call(hwnd, uintptr(message), 0, 0)

	return r != 0
}

// SetForeground brings the window hwnd to the foreground.
func SetForeground(hwnd uintptr) { _, _, _ = procSetForegroundWindow.Call(hwnd) }

// WindowProcess is the process of the window hwnd, 0 if unknown.
func WindowProcess(hwnd uintptr) uint32 {
	var pid uint32

	_, _, _ = procGetWindowThreadProcessID.Call(hwnd, uintptr(unsafe.Pointer(&pid)))

	return pid
}

// PostQuit ends the calling thread's MessageLoop, once it has served the
// messages before.
func PostQuit() { _, _, _ = procPostQuitMessage.Call(0) }

// DestroyWindow destroys the window hwnd, which belongs to the calling
// thread.
func DestroyWindow(hwnd uintptr) { _, _, _ = procDestroyWindow.Call(hwnd) }

// FindWindow is the top-level window of the class class, of any process,
// 0 for none.
func FindWindow(class string) uintptr {
	hwnd, _, _ := procFindWindowW.Call(uintptr(unsafe.Pointer(UTF16Ptr(class))), 0)

	return hwnd
}

// SetTimer sets the timer id of the window hwnd, which sends it WM_TIMER
// every ms milliseconds until KillTimer.
func SetTimer(hwnd, id uintptr, ms uint32) error {
	r, _, err := procSetTimer.Call(hwnd, id, uintptr(ms), 0)
	if r == 0 {
		return fmt.Errorf("SetTimer: %w", err)
	}

	return nil
}

// KillTimer stops the timer id of the window hwnd, see SetTimer.
func KillTimer(hwnd, id uintptr) { _, _, _ = procKillTimer.Call(hwnd, id) }

// RegisterWindowMessage is the message of the name name, the same in each
// process that registers it, 0 if it can't be registered.
func RegisterWindowMessage(name string) uintptr {
	message, _, _ := procRegisterWindowMessageW.Call(uintptr(unsafe.Pointer(UTF16Ptr(name))))

	return message
}

// AllowMessage lets message through to the window hwnd from processes of
// a lower integrity level, e.g. from an unelevated Explorer to a window
// of an elevated process, which UIPI would drop it from otherwise.
func AllowMessage(hwnd, message uintptr) {
	const msgfltAllow = 1 // MSGFLT_ALLOW

	_, _, _ = procChangeWindowMsgFilter.Call(hwnd, message, msgfltAllow, 0)
}

//go:build windows

package win

import (
	"fmt"
	"runtime"
	"syscall"
	"unsafe"
)

var (
	procGetModuleHandleW = kernel32.NewProc("GetModuleHandleW")
	procRegisterClassExW = user32.NewProc("RegisterClassExW")
	procCreateWindowExW  = user32.NewProc("CreateWindowExW")
	procDefWindowProcW   = user32.NewProc("DefWindowProcW")
	procGetMessageW      = user32.NewProc("GetMessageW")
	procDispatchMessageW = user32.NewProc("DispatchMessageW")
)

// OnSessionEnd calls fn when Windows ends the session (logoff, shutdown or
// restart), before it ends the process; fn should return once the app has
// shut down. The console's control events don't do this: Windows doesn't
// send logoff or shutdown to a process that loaded user32.dll, as
// SimConnect.dll does. A hidden top-level window gets WM_ENDSESSION
// instead; a message-only window wouldn't. That window also gets
// WM_CLOSE, e.g. from taskkill without /F: closed is called then, and
// should only start the shutdown, as the window keeps serving the
// session's end. It returns an error if that window can't be created.
// Call it once.
func OnSessionEnd(fn, closed func()) error {
	errc := make(chan error, 1)

	go func() {
		// The window belongs to this thread, which serves it as long as
		// the process lives.
		runtime.LockOSThread()

		err := sessionWindow(sessionProc(fn, closed))
		errc <- err

		if err != nil {
			return
		}

		var message Msg

		for {
			r, _, _ := procGetMessageW.Call(uintptr(unsafe.Pointer(&message)), 0, 0, 0)
			if int32(r) <= 0 { //nolint:gosec // GetMessage's BOOL is -1, 0 or more
				return
			}

			_, _, _ = procDispatchMessageW.Call(uintptr(unsafe.Pointer(&message)))
		}
	}()

	return <-errc
}

// sessionProc is the session window's procedure: it calls fn on
// WM_ENDSESSION, and closed on WM_CLOSE, which would otherwise destroy
// the window, ending the notice of the session's end.
func sessionProc(
	fn, closed func(),
) func(hwnd uintptr, message uint32, wparam, lparam uintptr) uintptr {
	// message is a UINT: as a uint32, the undefined upper half of its
	// 64-bit register is ignored, as in internal/tray.
	return func(hwnd uintptr, message uint32, wparam, lparam uintptr) uintptr {
		switch message {
		case WMQueryEndSession:
			return 1 // nothing to save: the session may end
		case WMEndSession:
			if wparam != 0 {
				fn()
			}

			return 0
		case WMClose:
			closed()

			return 0
		}

		r, _, _ := procDefWindowProcW.Call(hwnd, uintptr(message), wparam, lparam)

		return r
	}
}

// sessionWindow creates the hidden window whose procedure is proc.
func sessionWindow(proc func(hwnd uintptr, message uint32, wparam, lparam uintptr) uintptr) error {
	inst, _, _ := procGetModuleHandleW.Call(0)
	cls := UTF16Ptr("SkyDemonConnectSession")

	wc := WndClassEx{WndProc: syscall.NewCallback(proc), Instance: inst, ClassName: cls}
	wc.Size = uint32(unsafe.Sizeof(wc))

	r, _, err := procRegisterClassExW.Call(uintptr(unsafe.Pointer(&wc)))
	if r == 0 {
		return fmt.Errorf("RegisterClassEx: %w", err)
	}

	// Top-level, never shown: no WS_VISIBLE, and no taskbar button.
	hwnd, _, err := procCreateWindowExW.Call(
		0, uintptr(unsafe.Pointer(cls)), 0, 0, 0, 0, 0, 0, 0, 0, inst, 0)
	if hwnd == 0 {
		return fmt.Errorf("CreateWindowEx: %w", err)
	}

	return nil
}

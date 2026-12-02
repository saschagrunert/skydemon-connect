//go:build windows

package win

import "runtime"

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

		_, err := HiddenWindow("SkyDemonConnectSession", "", sessionProc(fn, closed))
		errc <- err

		if err != nil {
			return
		}

		_ = MessageLoop()
	}()

	return <-errc
}

// sessionProc is the session window's procedure: it calls fn on
// WM_ENDSESSION, and closed on WM_CLOSE, which would otherwise destroy
// the window, ending the notice of the session's end.
func sessionProc(fn, closed func()) WindowProc {
	return func(hwnd uintptr, message uint32, wparam, lparam uintptr) uintptr {
		if r, ok := EndSession(message, wparam, fn); ok {
			return r
		}

		if message == WMClose {
			closed()

			return 0
		}

		return DefWindowProc(hwnd, message, wparam, lparam)
	}
}

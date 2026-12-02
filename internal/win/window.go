package win

// Window messages that both of the app's windows handle.
const (
	WMClose           = 0x0010
	WMQueryEndSession = 0x0011
	WMEndSession      = 0x0016
)

// EndSession is a window procedure's answer to Windows ending the session
// (logoff, shutdown): WM_QUERYENDSESSION lets it end, and WM_ENDSESSION
// calls end when ending, its wparam, tells that it does. ok is false for
// the other messages, which the procedure handles itself.
func EndSession(message uint32, ending uintptr, end func()) (uintptr, bool) {
	switch message {
	case WMQueryEndSession:
		return 1, true // the session may end
	case WMEndSession:
		if ending != 0 {
			end()
		}

		return 0, true
	}

	return 0, false
}

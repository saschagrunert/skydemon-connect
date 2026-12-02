package win

import "testing"

// The session may end, and end is called as it ends, only then; other
// messages are left to the window procedure.
func TestEndSession(t *testing.T) {
	t.Parallel()

	var ended int

	for _, step := range []struct {
		message      uint32
		ending, want uintptr
		ok           bool
		ended        int
	}{
		{WMQueryEndSession, 0, 1, true, 0},
		{WMEndSession, 0, 0, true, 0}, // the session goes on
		{WMEndSession, 1, 0, true, 1},
		{WMClose, 0, 0, false, 1},
	} {
		r, ok := EndSession(step.message, step.ending, func() { ended++ })
		if r != step.want || ok != step.ok || ended != step.ended {
			t.Errorf("message %#x, ending %d: returned %d, %v, ended %d times",
				step.message, step.ending, r, ok, ended)
		}
	}
}

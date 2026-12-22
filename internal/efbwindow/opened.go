package efbwindow

import "time"

// MSFSURL is the page for a window of its own that is opened by itself as
// MSFS starts: the page then says so as it asks, by withParam, and closes
// itself once MSFS closed, see Window.MSFSClosed. A window opened by the
// pilot is at URL, and stays. The browser keeps the place of both as one's.
const MSFSURL = URL + "?" + withParam + "=" + withMSFS

const (
	withParam = "with"
	withMSFS  = "msfs"
	// closeHeader tells such a page to close its window.
	closeHeader = "Skydemonconnect-Close"
)

// openings tell the windows opened by themselves as MSFS started from the
// pilot's.
type openings struct {
	// withMSFS is when a page at MSFSURL asked last, and byPilot when
	// another did, zero for never.
	withMSFS, byPilot time.Time
	// closing is whether MSFS closed, and told, nil once closed, is closed
	// as the first page learns of it.
	closing bool
	told    chan struct{}
}

// Opened reports whether a window is open: not one told to close.
func (w *Window) Opened() bool {
	w.mu.Lock()
	defer w.mu.Unlock()

	now := time.Now()

	return now.Sub(w.openings.withMSFS) < openFor || now.Sub(w.openings.byPilot) < openFor
}

// MSFSStarted has the windows opened from now on stay.
func (w *Window) MSFSStarted() {
	w.mu.Lock()
	defer w.mu.Unlock()

	w.openings.closing = false
}

// MSFSClosed has the windows at MSFSURL close themselves, as they ask next,
// and returns a channel that is closed once one was told so: at once where
// none asks these seconds.
func (w *Window) MSFSClosed() <-chan struct{} {
	w.mu.Lock()
	defer w.mu.Unlock()

	told := make(chan struct{})
	w.openings.closing, w.openings.told = true, told

	if time.Since(w.openings.withMSFS) >= openFor {
		close(told)

		w.openings.told = nil
	}

	return told
}

// closes notes that a page asked, one at MSFSURL as with tells, and reports
// whether it is to close, which it then counts as.
func (w *Window) closes(with bool) bool {
	w.mu.Lock()
	defer w.mu.Unlock()

	opened := &w.openings

	switch {
	case !with:
		opened.byPilot = time.Now()
	case !opened.closing:
		opened.withMSFS = time.Now()
	default:
		opened.withMSFS = time.Time{}

		if opened.told != nil {
			close(opened.told)

			opened.told = nil
		}
	}

	return with && opened.closing
}

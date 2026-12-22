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
	// hiddenAsks is how seldom a page asks at least: a browser has one that
	// was hidden for some minutes, e.g. behind another window, ask once a
	// minute, some seconds late at times.
	hiddenAsks = 65 * time.Second
)

// openings tell the windows opened by themselves as MSFS started from the
// pilot's.
type openings struct {
	// withMSFS is how a page at MSFSURL asked, and byPilot how another did.
	withMSFS, byPilot asking
	// closing is whether MSFS closed, and told, nil once closed, is closed
	// as the first page learns of it.
	closing bool
	told    chan struct{}
}

// asking is when a page asked last, zero for never, and how long after the
// time before.
type asking struct {
	last time.Time
	gap  time.Duration
}

// ask notes that the page asked now.
func (a *asking) ask(now time.Time) { a.last, a.gap = now, now.Sub(a.last) }

// open reports whether the page still asks at now, as often as it did, or
// late by openFor: one that asked twice a second counts as closed after
// that, one the browser hides after hiddenAsks.
func (a *asking) open(now time.Time) bool {
	since := now.Sub(a.last)

	return since-openFor < a.gap && since < hiddenAsks
}

// Opened reports whether a window is open, also one hidden, as far as it
// asked: not one told to close.
func (w *Window) Opened() bool {
	w.mu.Lock()
	defer w.mu.Unlock()

	now := time.Now()

	return w.openings.withMSFS.open(now) || w.openings.byPilot.open(now)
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

	if time.Since(w.openings.withMSFS.last) >= openFor {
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
		opened.byPilot.ask(time.Now())
	case !opened.closing:
		opened.withMSFS.ask(time.Now())
	default:
		opened.withMSFS = asking{}

		if opened.told != nil {
			close(opened.told)

			opened.told = nil
		}
	}

	return with && opened.closing
}

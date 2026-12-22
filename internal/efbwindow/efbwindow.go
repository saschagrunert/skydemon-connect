// Package efbwindow serves the EFB app's page to a window of the PC's
// browser, on a port of its own, see URL.
//
// The browser draws the page by the EFB app's own script, as it is in the
// plugin's package, of what the EFB app in the sim hands over: the values
// its page shows, as JSON, not HTML. The EFB app does so only while a
// window is open: the page asks for them again and again, see Window, and
// the route server tells the EFB app with each of its answers, see
// routeserver.Window. Each hand-over is proven with the token the plugin
// was installed with, see Proof, which the page in the browser never gets.
//
// A tap in the browser that acts on the sim or the PC goes the other way,
// see Tap: by its name to the EFB app, in the answer to its next
// hand-over, which does what the same tap on its own page does.
package efbwindow

import (
	"crypto/rand"
	"log"
	"sync"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/routeserver/pace"
)

const (
	// openFor is how long after the page asked last a window counts as
	// open: the page asks twice a second, one hidden at times less often.
	openFor = 5 * time.Second
	// newsFor is how long what the EFB app handed over is shown as of now,
	// and how long it gets for the first of a window: it asks for the route
	// every 3 s, which tells it of the window, and then hands over each
	// second.
	newsFor = 10 * time.Second
	// logAgain is how long none was open before another is logged: a
	// browser has a hidden page ask once a minute only.
	logAgain = 10 * time.Minute
)

// news is what the page in the browser is told of what it shows, in
// newsHeader.
type news string

const (
	// newsPage: the EFB app hands the page over.
	newsPage news = "page"
	// newsWaiting: the window was just opened, see newsFor.
	newsWaiting news = "waiting"
	// newsNone: the EFB app hands nothing over, e.g. as MSFS isn't running,
	// or without a flight.
	newsNone news = "none"
	// newsOther: it asks, but is of another version of SkyDemonConnect's,
	// by its plugin's ID, from before an update, until MSFS starts again.
	newsOther news = "other"
)

// Config is what a Window works with.
type Config struct {
	Log *log.Logger
	// Plugin is the ID of the plugin whose EFB app's files Files are, by
	// which the page draws what the EFB app hands over: that must be of
	// the same, see plugin.ID.
	Plugin string
	Files  *Files
}

// Window is what the EFB app in the sim handed over for its page's window
// in the browser, and whether one is open.
type Window struct {
	cfg Config

	mu sync.Mutex
	// challenge names the window open, anew for each opened after none
	// was: a hand-over for one before is refused, see take. opened is when
	// it was opened, and asked when its page asked last.
	challenge     string
	opened, asked time.Time
	// from is the EFB app whose page is shown, of two tablets' the first,
	// until it stops, and counts the number of the last hand-over of each,
	// by its ID, for the window open.
	from   string
	counts map[string]uint64
	// page is what was handed over last, nil for none, and number counts
	// them; taken is when, and other when an EFB app of another version
	// asked or handed one over last.
	page         []byte
	number       int
	taken, other time.Time
	// started is when the last hand-over began, see tooSoon, and asks how
	// often the page asked since second, see askedTooOften.
	started time.Time
	asks    int
	second  time.Time
	// taps are those of the last tapSeen, in their order.
	taps []*waitingTap
	// openings are the windows opened by themselves, and the pilot's.
	openings openings

	// refused limits how often a hand-over refused is logged.
	refused pace.Log
}

// New is a Window of cfg, none open yet.
func New(cfg Config) *Window { return &Window{cfg: cfg} }

// Challenge is what the EFB app's hand-overs are to name, see Proof, ""
// while no window is open: the route server asks with each of its answers
// to the EFB app, whose plugin's ID is id. One of another version is noted,
// also one from before there was a window, which hands nothing over.
func (w *Window) Challenge(id string) string {
	w.mu.Lock()
	defer w.mu.Unlock()

	now := time.Now()
	if !w.openLocked(now) {
		return ""
	}

	if id != w.cfg.Plugin {
		w.other = now
	}

	return w.challenge
}

// openLocked reports whether a window is open at now.
func (w *Window) openLocked(now time.Time) bool {
	return w.challenge != "" && now.Sub(w.asked) < openFor
}

// ask notes that the page in the browser asked, which opens the window,
// and returns what to tell it, and the page to show with its number, nil
// without one.
func (w *Window) ask() (news, []byte, int) {
	w.mu.Lock()
	defer w.mu.Unlock()

	now := time.Now()
	if !w.openLocked(now) {
		if now.Sub(w.asked) >= logAgain {
			w.cfg.Log.Print("window: the EFB app's page is open in the PC's browser")
		}

		w.challenge = rand.Text()
		w.opened = now
		w.from, w.counts = "", map[string]uint64{}
	}

	w.asked = now

	told := w.newsLocked(now)
	if told != newsPage {
		w.page = nil
	}

	return told, w.page, w.number
}

// newsLocked is what the page is told at now.
func (w *Window) newsLocked(now time.Time) news {
	switch {
	case w.page != nil && now.Sub(w.taken) < newsFor:
		return newsPage
	case now.Sub(w.other) < newsFor:
		return newsOther
	case now.Sub(w.opened) < newsFor:
		return newsWaiting
	}

	return newsNone
}

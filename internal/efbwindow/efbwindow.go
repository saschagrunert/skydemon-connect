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
// hand-over, which does what the same tap on its own page does. The pin,
// which keeps the window on top, is the page's own, see Config.Pin.
//
// The same port leads the browser on to an address too long for Windows to
// open, see LeadTo.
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
	// open: the page asks twice a second, one the browser hides once a
	// second.
	openFor = 5 * time.Second
	// newsFor is how long what the EFB app handed over is shown as of now,
	// and how long it gets for the first of a window: it asks for the route
	// every 3 s, which tells it of the window, and then hands over each
	// second.
	newsFor = 10 * time.Second
	// logAgain is how long none was open before another is logged, so not
	// each reload.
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
	// newsRestart, newsTray and newsOff: why it can't, see Obstacle.
	newsRestart news = "restart"
	newsTray    news = "tray"
	newsOff     news = "off"
)

// Obstacle is why the EFB app can't hand its page over, as far as the rest
// of SkyDemonConnect knows, see Config.Obstacle.
type Obstacle int

const (
	// None is nothing known.
	None Obstacle = iota
	// Restart is that MSFS runs without it until it starts again.
	Restart
	// SeeTray is another reason, which the tray menu tells.
	SeeTray
	// RoutesOff is that SkyDemon routes are off, with which the EFB app of
	// a version before isn't updated. One of this version hands over.
	RoutesOff
)

// Config is what a Window works with.
type Config struct {
	Log *log.Logger
	// Plugin is the ID of the plugin whose EFB app's files Files are, by
	// which the page draws what the EFB app hands over: that must be of
	// the same, see plugin.ID and Challenge.
	Plugin string
	Files  *Files
	// Obstacle tells why the EFB app can't hand its page over, nil for
	// never. It is asked as the page is, and must not ask the Window.
	Obstacle func() Obstacle
	// Pinned reports whether the page's window is kept on top of the
	// others, asked each time the page asks, and Pin has it so, or no
	// longer, or returns why not, see pinPath.
	Pinned func() bool
	Pin    func(on bool) error
}

// Window is what the EFB app in the sim handed over for its page's window
// in the browser, and whether one is open.
type Window struct {
	cfg Config

	mu sync.Mutex
	// challenge names the window open, anew for each opened after none
	// was: a hand-over for one before is refused, see expect. opened is when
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
	// asked last.
	page         []byte
	number       int
	taken, other time.Time
	// earlier are the earlier flights of a page, as the EFB app earlierOf
	// handed them over last for the window open, nil for none: see
	// wholeLocked.
	earlier   []byte
	earlierOf string
	// started is when the last hand-over began, see handEvery, and asks how
	// often the page asked since second, see askedTooOften.
	started time.Time
	asks    int
	second  time.Time
	// taps are those of the last tapSeen, in their order.
	taps []*waitingTap
	// led is where the address of LeadTo leads.
	led lead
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
// and gets none, as the page couldn't draw what it hands over.
func (w *Window) Challenge(id string) string {
	w.mu.Lock()
	defer w.mu.Unlock()

	now := time.Now()
	if !w.openLocked(now) {
		return ""
	}

	if id != w.cfg.Plugin {
		w.other = now

		return ""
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
		w.earlier, w.earlierOf = nil, ""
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
	if w.page != nil && now.Sub(w.taken) < newsFor {
		return newsPage
	}

	obstacle := None
	if w.cfg.Obstacle != nil {
		obstacle = w.cfg.Obstacle()
	}

	switch {
	case now.Sub(w.other) < newsFor && obstacle == RoutesOff:
		return newsOff
	case now.Sub(w.other) < newsFor:
		return newsOther
	case obstacle == Restart:
		return newsRestart
	case obstacle == SeeTray:
		return newsTray
	case now.Sub(w.opened) < newsFor:
		return newsWaiting
	}

	return newsNone
}

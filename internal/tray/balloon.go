package tray

import (
	"time"
	"unicode/utf16"

	"github.com/saschagrunert/skydemon-connect/internal/feed"
	"github.com/saschagrunert/skydemon-connect/internal/prose"
)

// Balloon is a balloon to show, see Options.Balloons: Title and Text,
// with a warning's icon with Warning, which is logged too. A click on it
// calls Show, if set, e.g. to show a file saved in Explorer, whose error
// a box tells.
type Balloon struct {
	Title, Text string
	Warning     bool
	Show        func() error
}

// balloons are the tray's balloons: the one pending, shown last and
// the restart one due.
type balloons struct {
	// pending is the latest balloon that couldn't be shown without the
	// icon, e.g. that SimConnect.dll is missing; shown once it is added.
	// It is sent again retried times so far, at most maxBalloonRetries,
	// e.g. after it failed with the icon there.
	pending *balloonText
	retried int
	// pendingClick is what a click on the balloon pending does once it is
	// shown, see clicked.
	pendingClick func() error
	// problemShown is the problem whose balloon was shown last, "" when
	// the last was another's; it is taken back once the problem is over.
	problemShown string
	// clicked is what a click on the balloon shown last does, nil for
	// nothing: see Balloon.
	clicked func() error
	// shownAt is when the last balloon was shown. restartDue: the plugin
	// was installed while MSFS ran, and the balloon saying to restart
	// MSFS waits for the others, see sayRestart.
	shownAt    time.Time
	restartDue bool
}

// maxBalloonRetries is how often a pending balloon is sent again, by
// showIcon or by refresh once a second: one that keeps failing, e.g. as
// Explorer times out but shows it all the same, isn't sent all flight.
const maxBalloonRetries = 3

// showPending shows the balloon pending, if the icon is there: once it was
// added, or after a balloon failed, at a later refresh, maxBalloonRetries
// times at most. After that it counts as gone, maybe shown all the same,
// so that later balloons, e.g. the one saying to restart MSFS, which
// waits for none to be pending, still show.
func (t *tray) showPending() {
	if !t.added || t.pending == nil {
		return
	}

	if t.retried >= maxBalloonRetries {
		t.opts.Log.Printf("tray: balloon %q not shown, giving up", t.pending.title)
		t.shown(*t.pending, t.pendingClick)

		return
	}

	t.retried++
	t.balloonWith(*t.pending, t.pendingClick)
}

// dropStaleProblem forgets a queued problem balloon once st is no longer
// that problem: one that is over by the time the icon is there isn't news.
// One shown is taken back, as Windows may still hold it, e.g. during a
// full-screen game or do not disturb, and show it once over.
func (t *tray) dropStaleProblem(st feed.Status) {
	if p := t.pending; p != nil && p.flags == niifError && stale(st, p.text) {
		t.pending, t.pendingClick = nil, nil
	}

	if t.problemShown != "" && stale(st, t.problemShown) {
		t.problemShown = ""
		t.takeBack()
	}
}

// stale reports whether st is no longer the feed failing with problem.
func stale(st feed.Status, problem string) bool {
	return st.Kind != feed.Failed || st.Err != problem
}

// takeBack removes the balloon shown, or held by Windows to show later:
// a balloon without text, the documented way.
func (t *tray) takeBack() {
	if !t.added {
		return
	}

	t.nid.infoFlags, t.nid.infoTitle, t.nid.info = 0, "", ""

	if !t.shell(nimModify, nifInfo) {
		t.opts.Log.Printf("tray: the problem's balloon couldn't be taken back")
	}
}

// balloonText is a balloon to show.
type balloonText struct {
	title, text string
	flags       uint32
}

// balloon shows a balloon at the icon. Without the icon, there is nothing
// to show it at: the latest one is kept until showIcon added the icon. One
// that fails with the icon there is kept too, for refresh to try again.
func (t *tray) balloon(title, text string, flags uint32) {
	t.balloonWith(balloonText{title: title, text: text, flags: flags}, nil)
}

// balloonWith is balloon of b, which a click on then does click, nil for
// nothing, also once shown later: see clicked.
func (t *tray) balloonWith(b balloonText, click func() error) {
	// Cut for Windows only: b stays whole, as the problem it tells is
	// compared with it, see dropStaleProblem.
	t.nid.infoFlags = b.flags
	t.nid.infoTitle = fitUTF16(b.title, maxBalloonTitle)
	t.nid.info = fitUTF16(b.text, MaxBalloon)
	t.clicked = nil

	if t.added && t.shell(nimModify, nifInfo) {
		t.shown(b, click)

		return
	}

	if t.pending == nil || *t.pending != b {
		t.retried = 0
	}

	t.pending, t.pendingClick = &b, click
}

// shown notes b as shown, or maybe shown, which a click on does click:
// nothing is pending, and a problem's balloon is the one to take back
// once it is over.
func (t *tray) shown(b balloonText, click func() error) {
	t.pending, t.pendingClick, t.shownAt = nil, nil, time.Now()
	t.clicked = click

	t.problemShown = ""
	if b.flags == niifError {
		t.problemShown = b.text
	}
}

// balloonClicked does what a click on the balloon shown last does, if
// anything, see Balloon, once; a failure is told in a box.
func (t *tray) balloonClicked() {
	clicked := t.clicked
	if clicked == nil {
		return
	}

	t.clicked = nil

	err := clicked()
	if err != nil {
		t.opts.Log.Printf("tray: balloon click: %v", err)
		t.owned(prose.Sentence(err), true)
	}
}

// sayNext shows the first balloon Balloons has, if any, while none waits
// for the icon; they wait meanwhile. It reports whether it showed one.
func (t *tray) sayNext() bool {
	if t.pending != nil {
		return false
	}

	for _, next := range t.opts.Balloons {
		if next == nil {
			continue
		}

		if b := next(); b != nil {
			t.say(b)

			return true
		}
	}

	return false
}

// say shows b, see Balloon.
func (t *tray) say(b *Balloon) {
	flags := uint32(niifInfo)
	if b.Warning {
		flags = niifWarning

		t.opts.Log.Printf("tray: warning: %s", b.Text)
	}

	t.balloonWith(balloonText{title: b.Title, text: b.Text, flags: flags}, b.Show)
}

// balloonGap is how long a balloon is left at least before one that a
// tick asks for, e.g. a warning or the one saying to restart MSFS,
// replaces it: long enough to be read.
const balloonGap = 10 * time.Second

// sayRestart says to restart MSFS once the plugin was installed while it
// ran, as a balloon of its own, without taking another's place: not
// while one waits for the icon, nor while there is a problem, whose
// balloon matters more; tick holds it within balloonGap of the last one
// shown. It reports whether it showed one.
func (t *tray) sayRestart() bool {
	if t.pluginInstalled() {
		t.restartDue = true
	}

	if !t.restartDue || t.pending != nil || t.status.last == feed.Failed {
		return false
	}

	t.restartDue = false
	t.balloon(restartTitle, restartText, niifInfo)

	return true
}

// maxBalloonTitle is the size of NOTIFYICONDATAW's szInfoTitle, with its
// NUL.
const maxBalloonTitle = 64

// fitUTF16 is s cut with an ellipsis to fewer UTF-16 units than size,
// which holds its NUL too, if it has as many: Windows would cut it
// without one, maybe in the middle of what it advises.
func fitUTF16(s string, size int) string {
	units := 0
	for _, r := range s {
		units += utf16.RuneLen(r)
	}

	if units < size {
		return s
	}

	units = 1 // prose.Ellipsis, of one unit

	for i, r := range s {
		units += utf16.RuneLen(r)
		if units >= size {
			return s[:i] + prose.Ellipsis
		}
	}

	return s
}

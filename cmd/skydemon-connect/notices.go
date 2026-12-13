package main

import (
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"log"
	"os"
	"path/filepath"
	"slices"
	"sync"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/feed"
	"github.com/saschagrunert/skydemon-connect/internal/prose"
	"github.com/saschagrunert/skydemon-connect/internal/route"
	"github.com/saschagrunert/skydemon-connect/internal/tray"
	"github.com/saschagrunert/skydemon-connect/internal/update"
	"github.com/saschagrunert/skydemon-connect/internal/userfolders"
)

// What the app tells the pilot unprompted goes through one hub, see
// noticeHub: while MSFS isn't running, as tray balloons; while it runs,
// also in its menus, nothing pops up on Windows, and the EFB app shows
// them instead, as toasts, by the route server's answers. What the EFB
// app didn't show by the time MSFS closes, e.g. as no flight started, is
// a balloon then; what isn't told by the time the app quits, e.g. with
// MSFS, is logged, and kept for the next start, see keepIn. Replies to
// the pilot's own clicks in the tray are balloons all the same: they were
// asked for; so is what the EFB app can't get, e.g. as the routes aren't
// served.

// notice is something to tell the pilot, once.
type notice struct {
	// id tells it from the others, set by the hub, see noticeHub.add, as
	// made, when it was made, unless kept from a start before.
	id   int64
	made time.Time
	// key, unless "", is what a newer notice of the same key replaces it
	// by, while it isn't shown yet.
	key string
	// title is its balloon's, text what it says, a warning with warning;
	// a click on its balloon calls show, if set, e.g. to show a file in
	// Explorer.
	title, text string
	warning     bool
	show        func() error
	// file and page are what show shows in Explorer, or opens in the
	// browser, if either: a notice kept for the next start, see keepIn,
	// gets its show anew by them.
	file, page string
	// stale, unless nil, reports whether it is no longer news, e.g. a
	// problem that is over, or a plan that no longer waits: it is
	// dropped then, unless shown already. thisRun, for one of this run's
	// state only, which the next start finds out anew.
	stale func() bool
	// trayOnly: told in a balloon only, never by the EFB app, e.g. of
	// the aircraft profile the EFB app had made, whose card says so: it
	// is dropped while MSFS runs. efbOnly: told by the EFB app only, e.g.
	// that an update installs once MSFS is closed: it is dropped once
	// MSFS isn't running.
	trayOnly, efbOnly bool
	// noEFB: the EFB app can't get it, e.g. as the routes aren't served:
	// a balloon also while MSFS runs.
	noEFB bool
	// greets: the tray may show it in place of its welcome, see
	// noticeHub.greeting, e.g. of the update just installed.
	greets bool
	// reply: it answers the pilot's click, e.g. Check for updates now:
	// a balloon, also while MSFS runs.
	reply bool
}

// balloon is n's balloon.
func (n *notice) balloon() *tray.Balloon {
	return &tray.Balloon{
		Title: n.title, Text: prose.CutEllipsis(n.text, tray.MaxBalloon-1), Warning: n.warning,
		Show: n.show,
	}
}

// warningNotice is the notice that warns of text, of key, nil for "".
func warningNotice(key, text string) *notice {
	if text == "" {
		return nil
	}

	return &notice{key: key, title: tray.WarningTitle, text: text, warning: true}
}

// thisRun is the stale check of a notice of this run's state only, e.g.
// that SkyDemon's Routes folder can't be found: it holds while the app
// runs, but isn't kept for the next start, see keepIn, which finds out
// anew, and may find it over.
func thisRun() bool { return false }

// runWarning is warningNotice of this run's state only, see thisRun.
func runWarning(key, text string) *notice {
	n := warningNotice(key, text)
	if n != nil {
		n.stale = thisRun
	}

	return n
}

const (
	// maxHeld is how many notices the hub holds at most, not shown yet:
	// the oldest goes for a newer one.
	maxHeld = 16
	// runningFor is how long the hub takes MSFS for running, or not, as
	// asked last, see msfsRuns: a look at the processes each second, all
	// flight long, while a notice waits for the EFB app, isn't needed.
	runningFor = 5 * time.Second
	// maxNoticeText is how long a notice's text for the EFB app is at
	// most, in bytes, as a balloon's.
	maxNoticeText = tray.MaxBalloon - 1
)

// noticeHub holds the notices not shown yet, and tells each once, see
// the top of this file: next gives the tray its balloons, forEFB the EFB
// app its toasts. Producers add them, or are asked for them, see
// addSource, as the tray or the EFB app asks.
type noticeHub struct {
	log *log.Logger
	// running reports whether MSFS runs: msfsRunning, or a test's; clock
	// is the time: time.Now, or a test's.
	running func() bool
	clock   func() time.Time
	// since is when the app started, in milliseconds since 1970, from
	// which the notices' IDs count, so that those of a copy started
	// anew, e.g. after an update, are new to an EFB app that saw the old
	// one's.
	since int64
	// private is a text for the EFB app, without the user's folders, see
	// hideUserFolders; nil leaves it as it is.
	private func(string) string
	// showFile shows a file in Explorer, and open a page in the browser,
	// for a notice kept from a start before, see restoreFrom: showFile
	// and openBrowser, or a test's.
	showFile, open func(string) error
	// unreachable, unless nil, reports whether the EFB app can't get the
	// notices now, as no route server serves them, see quietProblem.
	unreachable func() bool
	// dir is where the notices not told are kept as the app quits, or
	// Windows ends the session, see keepIn: appDir, "" for none; kept
	// keeps them once, see keep.
	dir  string
	kept sync.Once
	// replies are the balloons that answer the pilot's clicks, see
	// notice.reply.
	replies balloonQueue

	// pumping is held while the sources are asked, one at a time.
	pumping sync.Mutex
	sources []func() *notice

	mu sync.Mutex
	// count counts the notices added, held those not shown yet, oldest
	// first.
	count int64
	held  []*notice
	// runs is whether MSFS ran as asked at runsAt, see msfsRuns.
	runs   bool
	runsAt time.Time
}

// newNoticeHub is the hub of an app started now, of MSFS running as
// running tells, logging to l.
func newNoticeHub(running func() bool, l *log.Logger) *noticeHub {
	return &noticeHub{
		log: l, running: running, clock: time.Now, since: time.Now().UnixMilli(),
		private: hideUserFolders, showFile: showFile, open: openBrowser,
	}
}

// addSource has the hub ask src for notices, nil for none, as the tray
// or the EFB app asks for them, in the order added: e.g. the GTN's
// warnings, which src takes once.
func (h *noticeHub) addSource(src func() *notice) {
	if h == nil {
		return
	}

	h.pumping.Lock()
	defer h.pumping.Unlock()

	h.sources = append(h.sources, src)
}

// add holds n, unless nil, in place of one of its key not shown yet, or
// as a balloon of the replies, see notice.reply; not while another of its
// title and text is held that isn't stale, e.g. one kept from the start
// before that this one made anew. The stale checks are asked without the
// hub's lock, see prune.
func (h *noticeHub) add(n *notice) {
	if h == nil || n == nil {
		return
	}

	if n.reply {
		h.reply(n.balloon())

		return
	}

	if h.heldAlready(n) {
		return
	}

	h.mu.Lock()
	defer h.mu.Unlock()

	h.count++
	n.id = h.since + h.count

	if n.made.IsZero() {
		n.made = h.clock()
	}

	if len(h.held) >= maxHeld {
		h.log.Printf("notices: too many, not told: %s", h.held[0].text)
		h.held = slices.Delete(h.held, 0, 1)
	}

	h.held = append(h.held, n)
}

// heldAlready drops the notices held of n's key, if any, and reports
// whether another of its title and text is held that isn't stale, see
// add.
func (h *noticeHub) heldAlready(n *notice) bool {
	h.mu.Lock()

	if n.key != "" {
		h.drop(func(held *notice) bool { return held.key == n.key })
	}

	var same []*notice

	for _, held := range h.held {
		if held.title == n.title && held.text == n.text {
			same = append(same, held)
		}
	}
	h.mu.Unlock()

	return slices.ContainsFunc(same, func(held *notice) bool {
		return held.stale == nil || !held.stale()
	})
}

// forget drops the notices held of key, not shown yet, e.g. that openAIP
// refused a key changed since.
func (h *noticeHub) forget(key string) {
	if h == nil {
		return
	}

	h.mu.Lock()
	defer h.mu.Unlock()

	h.drop(func(n *notice) bool { return n.key == key })
}

// reply holds b, a reply to the pilot's click, for the tray, in place of
// one of its title not shown yet.
func (h *noticeHub) reply(b *tray.Balloon) {
	if h != nil {
		h.replies.add(b)
	}
}

// pump asks the sources for their notices, and adds them.
func (h *noticeHub) pump() {
	h.pumping.Lock()
	defer h.pumping.Unlock()

	for _, src := range h.sources {
		for n := src(); n != nil; n = src() {
			h.add(n)
		}
	}
}

// prune drops the notices held that went stale. Their stale funcs are
// asked without the hub's lock: they may take others.
func (h *noticeHub) prune() {
	h.mu.Lock()
	held := slices.Clone(h.held)
	h.mu.Unlock()

	var stale []int64

	for _, n := range held {
		if n.stale != nil && n.stale() {
			stale = append(stale, n.id)
		}
	}

	if len(stale) == 0 {
		return
	}

	h.mu.Lock()
	defer h.mu.Unlock()

	h.drop(func(n *notice) bool { return slices.Contains(stale, n.id) })
}

// drop drops the notices held that gone reports, with h.mu held, and
// returns them.
func (h *noticeHub) drop(gone func(*notice) bool) []*notice {
	var dropped, kept []*notice

	for _, n := range h.held {
		if gone(n) {
			dropped = append(dropped, n)
		} else {
			kept = append(kept, n)
		}
	}

	h.held = kept

	return dropped
}

// msfsRuns reports whether MSFS runs, as asked within runningFor.
func (h *noticeHub) msfsRuns() bool {
	now := h.clock()

	h.mu.Lock()

	if age := now.Sub(h.runsAt); !h.runsAt.IsZero() && age >= 0 && age < runningFor {
		runs := h.runs
		h.mu.Unlock()

		return runs
	}
	h.mu.Unlock()

	runs := h.running()

	h.mu.Lock()
	h.runs, h.runsAt = runs, now
	h.mu.Unlock()

	return runs
}

// efbUnreachable reports whether the EFB app can't get the notices now,
// see unreachable; asked without the hub's lock, as it takes others.
func (h *noticeHub) efbUnreachable() bool {
	return h.unreachable != nil && h.unreachable()
}

// waiting reports whether notices are held.
func (h *noticeHub) waiting() bool {
	h.mu.Lock()
	defer h.mu.Unlock()

	return len(h.held) > 0
}

// next is the tray's next balloon, nil for none, see tray.Options.Balloons:
// a reply to the pilot's click first, then, while MSFS isn't running, the
// oldest notice held. While it runs, the notices wait for the EFB app,
// but those only for the tray, which are dropped, and those it can't get,
// see notice.noEFB, which are balloons, as are all while no route server
// can hand them to it, see unreachable; once it isn't, those only for the
// EFB app are dropped.
func (h *noticeHub) next() *tray.Balloon {
	if h == nil {
		return nil
	}

	h.pump()

	if b := h.replies.take(); b != nil {
		return b
	}

	h.prune()

	if !h.waiting() {
		return nil
	}

	running := h.msfsRuns()
	unreachable := running && h.efbUnreachable()

	h.mu.Lock()
	defer h.mu.Unlock()

	if running {
		for _, n := range h.drop(func(n *notice) bool { return n.trayOnly }) {
			h.log.Printf("notices: not told, as MSFS runs: %s", n.text)
		}
	} else {
		h.drop(func(n *notice) bool { return n.efbOnly })
	}

	i := slices.IndexFunc(h.held, func(n *notice) bool {
		return !running || unreachable || n.noEFB
	})
	if i < 0 {
		return nil
	}

	n := h.held[i]
	h.held = slices.Delete(h.held, i, i+1)

	return n.balloon()
}

// greeting is the balloon the tray shows in place of its welcome, nil for
// none: the oldest notice that greets, see notice.greets, while MSFS
// isn't running.
func (h *noticeHub) greeting() *tray.Balloon {
	if h == nil {
		return nil
	}

	h.pump()
	h.prune()

	if !h.waiting() || h.msfsRuns() {
		return nil
	}

	h.mu.Lock()
	defer h.mu.Unlock()

	i := slices.IndexFunc(h.held, func(n *notice) bool { return n.greets && !n.efbOnly })
	if i < 0 {
		return nil
	}

	n := h.held[i]
	h.held = slices.Delete(h.held, i, i+1)

	return n.balloon()
}

// forEFB is what the EFB app is to show, see routeserver.Config.Notices:
// the notices held for it, the oldest first, but those up to seen, the
// highest ID it showed, 0 for none, which are done, and logged so. A seen
// beyond the highest ID given to a notice drops none: no EFB app showed
// that, e.g. a number another program made up, or one of a copy whose
// clock was ahead. An EFB app that keeps such a seen, the latter's, shows
// none of these either, see PcNotices in its notices.js: they are balloons
// once MSFS closes, see next. Their texts are without the user's folders,
// see hideUserFolders.
func (h *noticeHub) forEFB(seen int64) []route.Notice {
	if h == nil {
		return nil
	}

	h.pump()
	h.prune()

	h.mu.Lock()

	if seen > h.since+h.count {
		seen = 0
	}

	forEFB := func(n *notice) bool { return !n.trayOnly && !n.noEFB }
	shown := h.drop(func(n *notice) bool { return forEFB(n) && n.id <= seen })

	var out []route.Notice

	for _, n := range h.held {
		if forEFB(n) {
			out = append(out, route.Notice{ID: n.id, Text: n.text, Warning: n.warning})
		}
	}
	h.mu.Unlock()

	for _, n := range shown {
		h.log.Printf("notices: the EFB app showed: %s", n.text)
	}

	for i := range out {
		if h.private != nil {
			out[i].Text = h.private(out[i].Text)
		}

		out[i].Text = prose.CutEllipsis(out[i].Text, maxNoticeText)
	}

	return out
}

// quietProblem is the tray's Quiet, see tray.Options.Quiet: while MSFS
// runs, the feed's problem, as status tells it, is a warning for the EFB
// app instead of the tray's balloon, held until it is over; not while the
// EFB app can't get it, see unreachable.
func (h *noticeHub) quietProblem(status func() feed.Status) func(problem string) bool {
	return func(problem string) bool {
		if h == nil || h.efbUnreachable() || !h.msfsRuns() {
			return false
		}

		h.add(&notice{
			key: "problem", title: tray.ProblemTitle, text: problem, warning: true,
			stale: func() bool {
				st := status()

				return st.Kind != feed.Failed || st.Err != problem
			},
		})

		return true
	}
}

// noticesKeptFile, in appDir, keeps the notices not told as the app
// quit, for the next start, see keepIn; keptFor is how long after it was
// made a notice kept is told then, at most.
const (
	noticesKeptFile = "notices-kept.json"
	keptFor         = 24 * time.Hour
)

// keptNotice is a notice as noticesKeptFile keeps it: what it is made of
// but its stale check, which can't be judged at another start, and its
// show, which file and page make anew.
type keptNotice struct {
	Made     time.Time `json:"made"`
	Key      string    `json:"key,omitempty"`
	Title    string    `json:"title"`
	Text     string    `json:"text"`
	Warning  bool      `json:"warning,omitempty"`
	File     string    `json:"file,omitempty"`
	Page     string    `json:"page,omitempty"`
	TrayOnly bool      `json:"trayOnly,omitempty"`
	EFBOnly  bool      `json:"efbOnly,omitempty"`
	NoEFB    bool      `json:"noEfb,omitempty"`
	Greets   bool      `json:"greets,omitempty"`
}

// keepIn logs each notice not told as the app quits, e.g. with MSFS, the
// replies too, and keeps those without a stale check in noticesKeptFile
// in dir, unless "", for the next start, see restoreFrom: whether one
// with a stale check still holds can't be judged then. The file is
// written whole or not at all, of as many of the newest as fit
// userfolders.MaxAppFile, which restoreFrom reads, the others logged; without a
// notice to keep, none is written.
func (h *noticeHub) keepIn(dir string) {
	if h == nil {
		return
	}

	h.pump()
	h.prune()

	for b := h.replies.take(); b != nil; b = h.replies.take() {
		h.log.Printf("notices: not told, as the app quits: %s", b.Text)
	}

	h.mu.Lock()
	held := h.held
	h.held = nil
	h.mu.Unlock()

	var kept []keptNotice

	for _, n := range held {
		if n.stale != nil || dir == "" {
			h.log.Printf("notices: not told, as the app quits: %s", n.text)

			continue
		}

		h.log.Printf("notices: not told, kept for the next start: %s", n.text)
		kept = append(kept, keptNotice{
			Made: n.made, Key: n.key, Title: n.title, Text: n.text, Warning: n.warning,
			File: n.file, Page: n.page, TrayOnly: n.trayOnly, EFBOnly: n.efbOnly,
			NoEFB: n.noEFB, Greets: n.greets,
		})
	}

	b := h.fitted(kept)
	if b == nil {
		return
	}

	err := userfolders.WriteAppFile(dir, noticesKeptFile, string(b))
	if err != nil {
		h.log.Printf("notices: couldn't keep them for the next start: %v", err)
	}
}

// fitted is kept as noticesKeptFile holds it, of as many of the newest
// as fit userfolders.MaxAppFile, the others logged; nil for none.
func (h *noticeHub) fitted(kept []keptNotice) []byte {
	for ; len(kept) > 0; kept = kept[1:] {
		b, err := json.Marshal(kept)
		if err != nil {
			h.log.Printf("notices: couldn't keep them for the next start: %v", err)

			return nil
		}

		b = append(b, "\r\n"...)
		if len(b) <= userfolders.MaxAppFile {
			return b
		}

		h.log.Printf("notices: too many to keep, not kept: %s", kept[0].Text)
	}

	return nil
}

// keep is keepIn of the hub's dir, once: Windows ending the session
// calls it from two threads, and the quit after; each returns once the
// file is written, and none writes it again with fewer, or other,
// notices.
func (h *noticeHub) keep() {
	if h != nil {
		h.kept.Do(func() { h.keepIn(h.dir) })
	}
}

// restoreFrom holds again the notices noticesKeptFile in dir, unless "",
// kept as the app quit before, see keepIn, those made within keptFor,
// the others logged, and removes the file.
func (h *noticeHub) restoreFrom(dir string) {
	if h == nil || dir == "" {
		return
	}

	kept, ok := h.readKept(filepath.Join(dir, noticesKeptFile))
	if !ok {
		return
	}

	now := h.clock()

	for _, entry := range kept {
		if age := now.Sub(entry.Made); age < 0 || age >= keptFor {
			h.log.Printf("notices: kept from before, too old to tell: %s", entry.Text)

			continue
		}

		file, page := h.keptLinks(entry.File, entry.Page)

		h.add(&notice{
			made: entry.Made, key: entry.Key, title: entry.Title, text: entry.Text,
			warning: entry.Warning, show: h.showing(file, page), file: file, page: page,
			trayOnly: entry.TrayOnly, efbOnly: entry.EFBOnly, noEFB: entry.NoEFB,
			greets: entry.Greets,
		})
	}

	err := userfolders.RemoveAppFile(dir, noticesKeptFile)
	if err != nil {
		h.log.Printf("notices: %v", err)
	}
}

// readKept is the notices the file at path keeps, see keepIn, and
// whether it is there: one that can't be read, logged, keeps none.
func (h *noticeHub) readKept(path string) ([]keptNotice, bool) {
	text, err := userfolders.ReadAppFile(path)

	switch {
	case errors.Is(err, fs.ErrNotExist):
		return nil, false
	case err != nil:
		h.log.Printf("notices: %v", err)

		return nil, true
	}

	var kept []keptNotice

	err = json.Unmarshal([]byte(text), &kept)
	if err != nil {
		h.log.Printf("notices: %s can't be read: %v", path, err)

		return nil, true
	}

	return kept, true
}

// showing is what shows file in Explorer, or else opens page in the
// browser, nil for neither.
func (h *noticeHub) showing(file, page string) func() error {
	if file != "" {
		return showingFile(h.showFile, file)
	}

	return openingPage(h.open, page)
}

// showingFile is what shows file in Explorer with show, nil for "", for a
// balloon's click.
func showingFile(show func(string) error, file string) func() error {
	if file == "" {
		return nil
	}

	return func() error {
		err := show(file)
		if err != nil {
			return fmt.Errorf("couldn't show %s in Explorer: %w", file, err)
		}

		return nil
	}
}

// openingPage is what opens page in the browser with open, nil for "",
// for a balloon's click.
func openingPage(open func(string) error, page string) func() error {
	if page == "" {
		return nil
	}

	return func() error {
		err := open(page)
		if err != nil {
			return fmt.Errorf("couldn't open %s in the browser: %w", page, err)
		}

		return nil
	}
}

// keptLinks is file and page, of a notice kept from a start before, as
// far as a click may show or open them: a file by its full path on this
// PC, a page of the app's releases; the others logged, and "". The kept
// file is the user's own, but nothing else would check what a click
// hands to Explorer or the browser: a share's path, \\host\share\...,
// would have Windows sign in to that host, telling it the user's
// credentials, so is never shown. That drops the click of a kept notice
// of a file there too, e.g. an aircraft profile saved in a Documents
// folder redirected to a share, which this run's notice still shows; a drive
// letter mapped to the share passes.
func (h *noticeHub) keptLinks(file, page string) (string, string) {
	if file != "" && (!filepath.IsAbs(file) || onShare(file)) {
		h.log.Printf("notices: kept from before, not a full path on this PC, not shown: %q", file)

		file = ""
	}

	if page != "" && !update.IsReleasePage(page) {
		h.log.Printf("notices: kept from before, not a release page, not opened: %q", page)

		page = ""
	}

	return file, page
}

// onShare reports whether path starts with two separators, either kind,
// as a share's, \\host\share, or a device's, \\?\ or \\.\, does, or
// with an NT path's \??\, which may lead to a share too.
func onShare(path string) bool {
	sep := func(c byte) bool { return c == '\\' || c == '/' }

	return len(path) >= 2 && sep(path[0]) && (sep(path[1]) || path[1] == '?')
}

// hideUserFolders is text without the user's folders, see
// userfolders.Hide, for the EFB app: any MSFS package may ask as it does, and read the
// answer.
func hideUserFolders(text string) string {
	docs, _ := documentsDir()
	home, _ := os.UserHomeDir()

	return userfolders.Hide(text, docs, appDir(), home)
}

// balloonQueue holds the balloons for the tray to show, see
// tray.Options.Balloons, in the order given, one per title: one not shown
// yet gives way to a newer one of its title, in its place, so that each
// reply's latest waits, never one of another's. They are the replies to
// the pilot's clicks, e.g. what Check SimBrief now found, see
// noticeHub.reply.
type balloonQueue struct {
	mu sync.Mutex
	bs []*tray.Balloon
}

// add holds b, unless nil, after those not shown yet, in place of the
// one of its title.
func (q *balloonQueue) add(b *tray.Balloon) {
	if q == nil || b == nil {
		return
	}

	q.mu.Lock()
	defer q.mu.Unlock()

	for i, held := range q.bs {
		if held.Title == b.Title {
			q.bs[i] = b

			return
		}
	}

	q.bs = append(q.bs, b)
}

// take is the first balloon held, nil for none, once.
func (q *balloonQueue) take() *tray.Balloon {
	if q == nil {
		return nil
	}

	q.mu.Lock()
	defer q.mu.Unlock()

	if len(q.bs) == 0 {
		return nil
	}

	b := q.bs[0]
	q.bs = q.bs[1:]

	return b
}

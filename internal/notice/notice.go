// Package notice holds what the app tells the pilot unprompted, and
// tells each once.
//
// It all goes through one hub, see Hub: while MSFS isn't running, as
// tray balloons; while it runs, also in its menus, nothing pops up on
// Windows, and the EFB app shows them instead, as toasts, by the route
// server's answers. What the EFB app didn't show by the time MSFS
// closes, e.g. as no flight started, is a balloon then; what isn't told
// by the time the app quits, e.g. with MSFS, is logged, and kept for the
// next start, see Hub.KeepIn. Replies to the pilot's own clicks in the
// tray are balloons all the same: they were asked for; so is what the
// EFB app can't get, e.g. as the routes aren't served.
package notice

import (
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"log"
	"path/filepath"
	"slices"
	"sync"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/balloon"
	"github.com/saschagrunert/skydemon-connect/internal/fileio"
	"github.com/saschagrunert/skydemon-connect/internal/prose"
	"github.com/saschagrunert/skydemon-connect/internal/route"
	"github.com/saschagrunert/skydemon-connect/internal/tray"
	"github.com/saschagrunert/skydemon-connect/internal/update"
	"github.com/saschagrunert/skydemon-connect/internal/userfolders"
)

// Notice is something to tell the pilot, once.
type Notice struct {
	// id tells it from the others, set by the hub, see Hub.Add, as
	// made, when it was made, unless kept from a start before.
	id   int64
	made time.Time
	// Key, unless "", is what a newer notice of the same key replaces it
	// by, while it isn't shown yet.
	Key string
	// Title is its balloon's, Text what it says, a warning with Warning;
	// a click on its balloon calls Show, if set, e.g. to show a file in
	// Explorer.
	Title, Text string
	Warning     bool
	Show        func() error
	// File and Page are what Show shows in Explorer, or opens in the
	// browser, if either: a notice kept for the next start, see
	// Hub.KeepIn, gets its Show anew by them.
	File, Page string
	// Stale, unless nil, reports whether it is no longer news, e.g. a
	// problem that is over, or a plan that no longer waits: it is
	// dropped then, unless shown already. ThisRun, for one of this run's
	// state only, which the next start finds out anew.
	Stale func() bool
	// TrayOnly: told in a balloon only, never by the EFB app, e.g. of
	// the aircraft profile the EFB app had made, whose card says so: it
	// is dropped while MSFS runs. EFBOnly: told by the EFB app only, e.g.
	// that an update installs once MSFS is closed: it is dropped once
	// MSFS isn't running.
	TrayOnly, EFBOnly bool
	// NoEFB: the EFB app can't get it, e.g. as the routes aren't served:
	// a balloon also while MSFS runs.
	NoEFB bool
	// Greets: the tray may show it in place of its welcome, see
	// Hub.Greeting, e.g. of the update just installed.
	Greets bool
	// Reply: it answers the pilot's click, e.g. Check for updates now:
	// a balloon, also while MSFS runs.
	Reply bool
}

// balloon is n's balloon.
func (n *Notice) balloon() *balloon.Balloon {
	return &balloon.Balloon{
		Title: n.Title, Text: prose.CutEllipsis(n.Text, balloon.MaxText-1), Warning: n.Warning,
		Show: n.Show,
	}
}

// Warning is the notice that warns of text, of key, nil for "".
func Warning(key, text string) *Notice {
	if text == "" {
		return nil
	}

	return &Notice{Key: key, Title: tray.WarningTitle, Text: text, Warning: true}
}

// ThisRun is the stale check of a notice of this run's state only, e.g.
// that SkyDemon's Routes folder can't be found: it holds while the app
// runs, but isn't kept for the next start, see Hub.KeepIn, which finds
// out anew, and may find it over.
func ThisRun() bool { return false }

// RunWarning is Warning of this run's state only, see ThisRun.
func RunWarning(key, text string) *Notice {
	n := Warning(key, text)
	if n != nil {
		n.Stale = ThisRun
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
	maxNoticeText = balloon.MaxText - 1
)

// Config is what a hub works with.
type Config struct {
	// Running reports whether MSFS runs.
	Running func() bool
	Log     *log.Logger
	// Private is a text for the EFB app, without the user's folders;
	// nil leaves it as it is.
	Private func(string) string
	// ShowFile shows a file in Explorer, and Open opens a page in the
	// browser, for a notice kept from a start before, see RestoreFrom.
	ShowFile, Open func(string) error
}

// Hub holds the notices not shown yet, and tells each once, see the
// package's doc: Next gives the tray its balloons, ForEFB the EFB app its
// toasts. Producers add them, or are asked for them, see AddSource, as
// the tray or the EFB app asks.
type Hub struct {
	log *log.Logger
	// running reports whether MSFS runs: Config.Running, or a test's;
	// clock is the time: time.Now, or a test's.
	running func() bool
	clock   func() time.Time
	// since is when the app started, in milliseconds since 1970, from
	// which the notices' IDs count, so that those of a copy started
	// anew, e.g. after an update, are new to an EFB app that saw the old
	// one's.
	since int64
	// private, showFile and open are Config's, or a test's.
	private        func(string) string
	showFile, open func(string) error
	// Unreachable, unless nil, reports whether the EFB app can't get the
	// notices now, as no route server serves them, see QuietProblem.
	Unreachable func() bool
	// Dir is where the notices not told are kept as the app quits, or
	// Windows ends the session, see KeepIn: the app's folder, "" for
	// none; kept keeps them once, see Keep.
	Dir  string
	kept sync.Once
	// replies are the balloons that answer the pilot's clicks, see
	// Notice.Reply.
	replies balloonQueue

	// pumping is held while the sources are asked, one at a time.
	pumping sync.Mutex
	sources []func() *Notice

	mu sync.Mutex
	// count counts the notices added, held those not shown yet, oldest
	// first.
	count int64
	held  []*Notice
	// runs is whether MSFS ran as asked at runsAt, see msfsRuns.
	runs   bool
	runsAt time.Time
}

// New is the hub of an app started now, of c.
func New(c *Config) *Hub {
	return &Hub{
		log: c.Log, running: c.Running, clock: time.Now, since: time.Now().UnixMilli(),
		private: c.Private, showFile: c.ShowFile, open: c.Open,
	}
}

// AddSource has the hub ask src for notices, nil for none, as the tray
// or the EFB app asks for them, in the order added: e.g. the GTN's
// warnings, which src takes once.
func (h *Hub) AddSource(src func() *Notice) {
	if h == nil {
		return
	}

	h.pumping.Lock()
	defer h.pumping.Unlock()

	h.sources = append(h.sources, src)
}

// Add holds n, unless nil, in place of one of its key not shown yet, or
// as a balloon of the replies, see Notice.Reply; not while another of its
// title and text is held that isn't stale, e.g. one kept from the start
// before that this one made anew. The stale checks are asked without the
// hub's lock, see prune.
func (h *Hub) Add(n *Notice) {
	if h == nil || n == nil {
		return
	}

	if n.Reply {
		h.Reply(n.balloon())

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
		h.log.Printf("notices: too many, not told: %s", h.held[0].Text)
		h.held = slices.Delete(h.held, 0, 1)
	}

	h.held = append(h.held, n)
}

// Forget drops the notices held of key, not shown yet, e.g. that openAIP
// refused a key changed since.
func (h *Hub) Forget(key string) {
	if h == nil {
		return
	}

	h.mu.Lock()
	defer h.mu.Unlock()

	h.drop(func(n *Notice) bool { return n.Key == key })
}

// Reply holds b, a reply to the pilot's click, for the tray, in place of
// one of its title not shown yet.
func (h *Hub) Reply(b *balloon.Balloon) {
	if h != nil {
		h.replies.add(b)
	}
}

// Take is the oldest notice held, nil for none, taken out, after the
// sources were asked. Only tests call it, for what the app's parts tell:
// it skips the rules of Next, Greeting and ForEFB, whether MSFS runs, the
// replies, and the notices for the tray or the EFB app alone, and it
// leaves stale ones in.
func (h *Hub) Take() *Notice {
	h.pump()

	h.mu.Lock()
	defer h.mu.Unlock()

	if len(h.held) == 0 {
		return nil
	}

	n := h.held[0]
	h.held = h.held[1:]

	return n
}

// Next is the tray's next balloon, nil for none, see tray.Options.Balloons:
// a reply to the pilot's click first, then, while MSFS isn't running, the
// oldest notice held. While it runs, the notices wait for the EFB app,
// but those only for the tray, which are dropped, and those it can't get,
// see Notice.NoEFB, which are balloons, as are all while no route server
// can hand them to it, see Unreachable; once it isn't, those only for the
// EFB app are dropped.
func (h *Hub) Next() *balloon.Balloon {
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
		for _, n := range h.drop(func(n *Notice) bool { return n.TrayOnly }) {
			h.log.Printf("notices: not told, as MSFS runs: %s", n.Text)
		}
	} else {
		h.drop(func(n *Notice) bool { return n.EFBOnly })
	}

	i := slices.IndexFunc(h.held, func(n *Notice) bool {
		return !running || unreachable || n.NoEFB
	})
	if i < 0 {
		return nil
	}

	n := h.held[i]
	h.held = slices.Delete(h.held, i, i+1)

	return n.balloon()
}

// Greeting is the balloon the tray shows in place of its welcome, nil for
// none: the oldest notice that greets, see Notice.Greets, while MSFS
// isn't running.
func (h *Hub) Greeting() *balloon.Balloon {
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

	i := slices.IndexFunc(h.held, func(n *Notice) bool { return n.Greets && !n.EFBOnly })
	if i < 0 {
		return nil
	}

	n := h.held[i]
	h.held = slices.Delete(h.held, i, i+1)

	return n.balloon()
}

// ForEFB is what the EFB app is to show, see routeserver.Config.Notices:
// the notices held for it, the oldest first, but those up to seen, the
// highest ID it showed, 0 for none, which are done, and logged so. A seen
// beyond the highest ID given to a notice drops none: no EFB app showed
// that, e.g. a number another program made up, or one of a copy whose
// clock was ahead. An EFB app that keeps such a seen, the latter's, shows
// none of these either, see PcNotices in its notices.js: they are balloons
// once MSFS closes, see Next. Their texts are without the user's folders,
// see Config.Private.
func (h *Hub) ForEFB(seen int64) []route.Notice {
	if h == nil {
		return nil
	}

	h.pump()
	h.prune()

	h.mu.Lock()

	if seen > h.since+h.count {
		seen = 0
	}

	forEFB := func(n *Notice) bool { return !n.TrayOnly && !n.NoEFB }
	shown := h.drop(func(n *Notice) bool { return forEFB(n) && n.id <= seen })

	var out []route.Notice

	for _, n := range h.held {
		if forEFB(n) {
			out = append(out, route.Notice{ID: n.id, Text: n.Text, Warning: n.Warning})
		}
	}
	h.mu.Unlock()

	for _, n := range shown {
		h.log.Printf("notices: the EFB app showed: %s", n.Text)
	}

	for i := range out {
		if h.private != nil {
			out[i].Text = h.private(out[i].Text)
		}

		out[i].Text = prose.CutEllipsis(out[i].Text, maxNoticeText)
	}

	return out
}

// QuietProblem is the tray's Quiet, see tray.Options.Quiet: while MSFS
// runs, the feed's problem is a warning for the EFB app instead of the
// tray's balloon, held while failing reports that the feed still fails
// with it; not while the EFB app can't get it, see Unreachable.
func (h *Hub) QuietProblem(failing func(problem string) bool) func(problem string) bool {
	return func(problem string) bool {
		if h == nil || h.efbUnreachable() || !h.msfsRuns() {
			return false
		}

		h.Add(&Notice{
			Key: "problem", Title: tray.ProblemTitle, Text: problem, Warning: true,
			Stale: func() bool { return !failing(problem) },
		})

		return true
	}
}

// KeptFile, in the app's folder, keeps the notices not told as the app
// quit, for the next start, see KeepIn; keptFor is how long after it was
// made a notice kept is told then, at most.
const (
	KeptFile = "notices-kept.json"
	keptFor  = 24 * time.Hour
)

// keptNotice is a notice as KeptFile keeps it: what it is made of but
// its stale check, which can't be judged at another start, and its show,
// which file and page make anew.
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

// KeepIn logs each notice not told as the app quits, e.g. with MSFS, the
// replies too, and keeps those without a stale check in KeptFile in dir,
// unless "", for the next start, see RestoreFrom: whether one with a
// stale check still holds can't be judged then. The file is written
// whole or not at all, of as many of the newest as fit
// userfolders.MaxAppFile, which RestoreFrom reads, the others logged;
// without a notice to keep, none is written.
func (h *Hub) KeepIn(dir string) {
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
		if n.Stale != nil || dir == "" {
			h.log.Printf("notices: not told, as the app quits: %s", n.Text)

			continue
		}

		h.log.Printf("notices: not told, kept for the next start: %s", n.Text)
		kept = append(kept, keptNotice{
			Made: n.made, Key: n.Key, Title: n.Title, Text: n.Text, Warning: n.Warning,
			File: n.File, Page: n.Page, TrayOnly: n.TrayOnly, EFBOnly: n.EFBOnly,
			NoEFB: n.NoEFB, Greets: n.Greets,
		})
	}

	b := h.fitted(kept)
	if b == nil {
		return
	}

	err := userfolders.WriteAppFile(dir, KeptFile, string(b))
	if err != nil {
		h.log.Printf("notices: couldn't keep them for the next start: %v", err)
	}
}

// Keep is KeepIn of the hub's Dir, once: Windows ending the session
// calls it from two threads, and the quit after; each returns once the
// file is written, and none writes it again with fewer, or other,
// notices.
func (h *Hub) Keep() {
	if h != nil {
		h.kept.Do(func() { h.KeepIn(h.Dir) })
	}
}

// RestoreFrom holds again the notices KeptFile in dir, unless "", kept
// as the app quit before, see KeepIn, those made within keptFor, the
// others logged, and removes the file.
func (h *Hub) RestoreFrom(dir string) {
	if h == nil || dir == "" {
		return
	}

	kept, ok := h.readKept(filepath.Join(dir, KeptFile))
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

		h.Add(&Notice{
			made: entry.Made, Key: entry.Key, Title: entry.Title, Text: entry.Text,
			Warning: entry.Warning, Show: h.showing(file, page), File: file, Page: page,
			TrayOnly: entry.TrayOnly, EFBOnly: entry.EFBOnly, NoEFB: entry.NoEFB,
			Greets: entry.Greets,
		})
	}

	err := userfolders.RemoveAppFile(dir, KeptFile)
	if err != nil {
		h.log.Printf("notices: %v", err)
	}
}

// heldAlready drops the notices held of n's key, if any, and reports
// whether another of its title and text is held that isn't stale, see
// Add.
func (h *Hub) heldAlready(n *Notice) bool {
	h.mu.Lock()

	if n.Key != "" {
		h.drop(func(held *Notice) bool { return held.Key == n.Key })
	}

	var same []*Notice

	for _, held := range h.held {
		if held.Title == n.Title && held.Text == n.Text {
			same = append(same, held)
		}
	}
	h.mu.Unlock()

	return slices.ContainsFunc(same, func(held *Notice) bool {
		return held.Stale == nil || !held.Stale()
	})
}

// pump asks the sources for their notices, and adds them.
func (h *Hub) pump() {
	h.pumping.Lock()
	defer h.pumping.Unlock()

	for _, src := range h.sources {
		for n := src(); n != nil; n = src() {
			h.Add(n)
		}
	}
}

// prune drops the notices held that went stale. Their stale funcs are
// asked without the hub's lock: they may take others.
func (h *Hub) prune() {
	h.mu.Lock()
	held := slices.Clone(h.held)
	h.mu.Unlock()

	var stale []int64

	for _, n := range held {
		if n.Stale != nil && n.Stale() {
			stale = append(stale, n.id)
		}
	}

	if len(stale) == 0 {
		return
	}

	h.mu.Lock()
	defer h.mu.Unlock()

	h.drop(func(n *Notice) bool { return slices.Contains(stale, n.id) })
}

// drop drops the notices held that gone reports, with h.mu held, and
// returns them.
func (h *Hub) drop(gone func(*Notice) bool) []*Notice {
	var dropped, kept []*Notice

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
func (h *Hub) msfsRuns() bool {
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
// see Unreachable; asked without the hub's lock, as it takes others.
func (h *Hub) efbUnreachable() bool {
	return h.Unreachable != nil && h.Unreachable()
}

// waiting reports whether notices are held.
func (h *Hub) waiting() bool {
	h.mu.Lock()
	defer h.mu.Unlock()

	return len(h.held) > 0
}

// fitted is kept as KeptFile holds it, of as many of the newest as fit
// userfolders.MaxAppFile, the others logged; nil for none.
func (h *Hub) fitted(kept []keptNotice) []byte {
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

// readKept is the notices the file at path keeps, see KeepIn, and
// whether it was read, to be removed: one too large, or damaged, logged,
// keeps none. It is read again for a moment while another program has it
// open, e.g. a virus scanner as Windows starts; one that still can't be
// read, logged, isn't removed: it is read again at the next start, unless
// notices held as the app quits take its place, see KeepIn.
func (h *Hub) readKept(path string) ([]keptNotice, bool) {
	text, err := userfolders.ReadAppFileWhileInUse(path, userfolders.MaxAppFile)

	switch {
	case errors.Is(err, fs.ErrNotExist):
		return nil, false
	case errors.Is(err, fileio.ErrTooBig):
		h.log.Printf("notices: %v", err)

		return nil, true
	case err != nil:
		h.log.Printf("notices: %v: kept for the next start", err)

		return nil, false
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
func (h *Hub) showing(file, page string) func() error {
	if file != "" {
		return ShowingFile(h.showFile, file)
	}

	return OpeningPage(h.open, page)
}

// ShowingFile is what shows file in Explorer with show, nil for "", for a
// balloon's click.
func ShowingFile(show func(string) error, file string) func() error {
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

// OpeningPage is what opens page in the browser with open, nil for "",
// for a balloon's click.
func OpeningPage(open func(string) error, page string) func() error {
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
func (h *Hub) keptLinks(file, page string) (string, string) {
	if file != "" && (!filepath.IsAbs(file) || fileio.OnShare(file)) {
		h.log.Printf("notices: kept from before, not a full path on this PC, not shown: %q", file)

		file = ""
	}

	if page != "" && !update.IsReleasePage(page) {
		h.log.Printf("notices: kept from before, not a release page, not opened: %q", page)

		page = ""
	}

	return file, page
}

// balloonQueue holds the balloons for the tray to show, see
// tray.Options.Balloons, in the order given, one per title: one not shown
// yet gives way to a newer one of its title, in its place, so that each
// reply's latest waits, never one of another's. They are the replies to
// the pilot's clicks, e.g. what Check SimBrief now found, see Hub.Reply.
type balloonQueue struct {
	mu sync.Mutex
	bs []*balloon.Balloon
}

// add holds b, unless nil, after those not shown yet, in place of the
// one of its title.
func (q *balloonQueue) add(b *balloon.Balloon) {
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
func (q *balloonQueue) take() *balloon.Balloon {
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

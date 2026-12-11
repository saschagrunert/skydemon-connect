package main

import (
	"errors"
	"io/fs"
	"os"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/feed"
	"github.com/saschagrunert/skydemon-connect/internal/route"
	"github.com/saschagrunert/skydemon-connect/internal/simbriefimport"
	"github.com/saschagrunert/skydemon-connect/internal/testutil"
	"github.com/saschagrunert/skydemon-connect/internal/tray"
	"github.com/saschagrunert/skydemon-connect/internal/update"
	"github.com/saschagrunert/skydemon-connect/internal/userfolders"
)

// A balloonQueue hands out its balloons in the order given, once, the
// latest of each title: one reply never takes the place of another's,
// e.g. Check SimBrief now's that of Check for updates now.
func TestBalloonQueue(t *testing.T) {
	t.Parallel()

	var none *balloonQueue

	none.add(&tray.Balloon{Title: "x"})

	if none.take() != nil {
		t.Error("nil queue took a balloon")
	}

	queue := new(balloonQueue)
	queue.add(nil)
	queue.add(&tray.Balloon{Title: tray.UpdatesTitle, Text: "1"})
	queue.add(&tray.Balloon{Title: simbriefimport.CheckTitle, Text: "plan 1"})
	queue.add(&tray.Balloon{Title: tray.UpdatesTitle, Text: "2"})
	queue.add(&tray.Balloon{Title: simbriefimport.CheckTitle, Text: "plan 2"})

	for _, want := range []string{"2", "plan 2"} {
		if b := queue.take(); b == nil || b.Text != want {
			t.Errorf("took %+v, want %q", b, want)
		}
	}

	if b := queue.take(); b != nil {
		t.Errorf("took %+v once all were", b)
	}
}

// testHub is a hub whose MSFS runs as running says, asked anew at each
// call, as its clock moves on by runningFor each time.
func testHub(t *testing.T, running *atomic.Bool) *noticeHub {
	t.Helper()

	h := newNoticeHub(running.Load, testutil.Log(t))
	h.private = nil

	var now atomic.Int64

	h.clock = func() time.Time { return time.Unix(0, now.Add(int64(runningFor))) }

	return h
}

// takeNotice is the oldest notice h holds, nil for none, taken out, as
// the tray or the EFB app would, whatever MSFS does.
func takeNotice(h *noticeHub) *notice {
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

// texts are the texts of notices.
func texts[T any](notices []T, text func(T) string) []string {
	out := make([]string, 0, len(notices))
	for _, n := range notices {
		out = append(out, text(n))
	}

	return out
}

// While MSFS isn't running, a notice is a balloon, once; while it runs,
// none pops up, and the EFB app gets it until it showed it, by its ID,
// which grows across the app's run: also an EFB app loaded anew doesn't
// get it again. A newer notice of a key replaces one not shown yet.
func TestNoticeHubRouting(t *testing.T) {
	t.Parallel()

	var running atomic.Bool

	h := testHub(t, &running)

	h.add(nil)
	h.add(warningNotice("", ""))
	h.add(warningNotice("", "careful"))

	b := h.next()
	if b == nil || b.Text != "careful" || !b.Warning || b.Title != tray.WarningTitle {
		t.Errorf("closed: %+v", b)
	}

	if b := h.next(); b != nil || h.forEFB(0) != nil {
		t.Errorf("told twice: %+v", b)
	}

	running.Store(true)
	h.add(&notice{key: "k", title: "T", text: "old"})
	h.add(&notice{key: "k", title: "T", text: "new"})
	h.add(&notice{title: "T", text: "other", warning: true})

	if b := h.next(); b != nil {
		t.Errorf("running: balloon %+v", b)
	}

	got := h.forEFB(0)
	if len(got) != 2 || got[0].Text != "new" || got[1].Text != "other" || got[0].Warning ||
		!got[1].Warning || got[0].ID <= h.since || got[1].ID <= got[0].ID {
		t.Fatalf("for the EFB app: %+v", got)
	}

	// Shown, the first: the second, again, also to an EFB app loaded
	// anew, which saw none.
	if again := h.forEFB(got[0].ID); len(again) != 1 || again[0] != got[1] {
		t.Errorf("after the first shown: %+v", again)
	}

	if again := h.forEFB(0); len(again) != 1 || again[0] != got[1] {
		t.Errorf("anew: %+v", again)
	}

	// Beyond the IDs given out, as no EFB app saw, e.g. another
	// program's: ignored, not all dropped.
	if again := h.forEFB(got[1].ID + 1); len(again) != 1 || again[0] != got[1] {
		t.Errorf("beyond: %+v", again)
	}

	if again := h.forEFB(got[1].ID); again != nil {
		t.Errorf("all shown: %+v", again)
	}

	// Not shown by the time MSFS closes, e.g. without a flight: balloons
	// then, in their order.
	h.add(&notice{title: "T", text: "1"})
	h.add(&notice{title: "T", text: "2"})
	running.Store(false)

	for _, want := range []string{"1", "2"} {
		if b := h.next(); b == nil || b.Text != want {
			t.Errorf("at close: %+v, want %q", b, want)
		}
	}

	if b := h.next(); b != nil {
		t.Errorf("at close, once: %+v", b)
	}
}

// A notice gone stale isn't told; one only for the tray isn't while MSFS
// runs, nor one only for the EFB app once it doesn't; replies are
// balloons also while it runs, before any notice.
func TestNoticeHubKinds(t *testing.T) {
	t.Parallel()

	var (
		running atomic.Bool
		over    atomic.Bool
	)

	h := testHub(t, &running)
	stale := over.Load

	running.Store(true)
	h.add(&notice{title: "T", text: "stale", stale: stale})
	h.add(&notice{title: "T", text: "tray", trayOnly: true})
	h.add(&notice{title: "T", text: "efb", efbOnly: true})
	h.add(&notice{title: "T", text: "asked", reply: true})

	if got := texts(h.forEFB(0), noticeText); strings.Join(got, ",") != "stale,efb" {
		t.Errorf("for the EFB app: %q", got)
	}

	if b := h.next(); b == nil || b.Text != "asked" {
		t.Errorf("reply: %+v", b)
	}

	// The tray's is dropped while MSFS runs.
	if b := h.next(); b != nil {
		t.Errorf("running: %+v", b)
	}

	over.Store(true)

	if got := h.forEFB(0); len(got) != 1 || got[0].Text != "efb" {
		t.Errorf("stale: %+v", got)
	}

	running.Store(false)

	if b := h.next(); b != nil {
		t.Errorf("closed: %+v, want none", b)
	}

	h.add(&notice{title: "T", text: "tray", trayOnly: true})

	if b := h.next(); b == nil || b.Text != "tray" {
		t.Errorf("closed, the tray's: %+v", b)
	}

	var nilHub *noticeHub

	nilHub.add(&notice{text: "x"})
	nilHub.reply(&tray.Balloon{})
	nilHub.addSource(func() *notice { return nil })

	if nilHub.next() != nil || nilHub.greeting() != nil || nilHub.forEFB(0) != nil ||
		nilHub.quietProblem(nil)("x") {
		t.Error("nil hub told")
	}
}

// noticeText is n's text.
func noticeText(n route.Notice) string { return n.Text }

// The tray greets with the oldest notice that greets, e.g. of the update
// just installed, while MSFS isn't running; the sources are asked in
// their order, as the tray or the EFB app asks; and the EFB app gets the
// texts without the user's folders, cut as a balloon's.
func TestNoticeHubGreetingAndSources(t *testing.T) {
	t.Parallel()

	var running atomic.Bool

	h := testHub(t, &running)

	var asked []string

	source := func(name string, notices ...*notice) func() *notice {
		return func() *notice {
			asked = append(asked, name)

			if len(notices) == 0 {
				return nil
			}

			n := notices[0]
			notices = notices[1:]

			return n
		}
	}

	h.addSource(source("a", &notice{title: "T", text: "warning"}))
	h.addSource(source("b", &notice{title: "T", text: "updated", greets: true},
		&notice{title: tray.UpdatesTitle, text: "up to date", reply: true}))

	running.Store(true)

	if b := h.greeting(); b != nil {
		t.Errorf("running: greeting %+v", b)
	}

	if want := "a,a,b,b,b"; strings.Join(asked, ",") != want {
		t.Errorf("asked %q, want %q", asked, want)
	}

	running.Store(false)

	if b := h.greeting(); b == nil || b.Text != "updated" {
		t.Errorf("greeting %+v", b)
	}

	if b := h.greeting(); b != nil {
		t.Errorf("greeting again %+v", b)
	}

	for _, want := range []string{"up to date", "warning"} {
		if b := h.next(); b == nil || b.Text != want {
			t.Errorf("next %+v, want %q", b, want)
		}
	}

	h.private = func(text string) string { return strings.ReplaceAll(text, "secret", "X") }
	h.add(&notice{text: "a secret " + strings.Repeat("x", tray.MaxBalloon)})

	got := h.forEFB(0)
	if len(got) != 1 || !strings.HasPrefix(got[0].Text, "a X x") ||
		len(got[0].Text) > maxNoticeText {
		t.Errorf("for the EFB app: %+v", got)
	}
}

// The hub holds maxHeld notices at most, dropping the oldest; it asks
// whether MSFS runs at most every runningFor.
func TestNoticeHubBounds(t *testing.T) {
	t.Parallel()

	h := newNoticeHub(func() bool { return true }, testutil.Log(t))

	for i := range maxHeld + 2 {
		h.add(&notice{text: strconv.Itoa(i)})
	}

	if got := h.forEFB(0); len(got) != maxHeld || got[0].Text != "2" {
		t.Errorf("held %d, the first %+v", len(got), got[0])
	}

	asks := 0
	now := time.Unix(1000, 0)
	h.running = func() bool {
		asks++

		return asks%2 == 1
	}
	h.clock = func() time.Time { return now }

	for range 3 {
		if !h.msfsRuns() {
			t.Error("not running, as asked first")
		}
	}

	now = now.Add(runningFor)

	if h.msfsRuns() || asks != 2 {
		t.Errorf("asked %d times", asks)
	}
}

// While MSFS runs, the feed's problem is a warning for the EFB app, not
// the tray's balloon, until it is over; else the tray tells it.
func TestNoticeHubQuietProblem(t *testing.T) {
	t.Parallel()

	var (
		running atomic.Bool
		status  atomic.Pointer[feed.Status]
	)

	h := testHub(t, &running)

	status.Store(&feed.Status{Kind: feed.Failed, Err: "SimConnect.dll not found"})

	quiet := h.quietProblem(func() feed.Status { return *status.Load() })

	if quiet("SimConnect.dll not found") || h.waiting() {
		t.Error("quiet while MSFS isn't running")
	}

	running.Store(true)

	// The EFB app can't get it, e.g. as the routes' port is taken.
	var unreachable atomic.Bool

	unreachable.Store(true)

	h.unreachable = unreachable.Load

	if quiet("SimConnect.dll not found") || h.waiting() {
		t.Error("quiet while the EFB app can't get it")
	}

	unreachable.Store(false)

	if !quiet("SimConnect.dll not found") {
		t.Error("not quiet while MSFS runs")
	}

	got := h.forEFB(0)
	if len(got) != 1 || got[0].Text != "SimConnect.dll not found" || !got[0].Warning {
		t.Errorf("for the EFB app: %+v", got)
	}

	status.Store(&feed.Status{Kind: feed.Sending})

	if got := h.forEFB(0); got != nil {
		t.Errorf("over: %+v", got)
	}
}

// What the EFB app can't get, e.g. as the routes aren't served, is a
// balloon also while MSFS runs, before the notices that wait for it.
func TestNoticeHubNoEFB(t *testing.T) {
	t.Parallel()

	var running atomic.Bool

	h := testHub(t, &running)

	running.Store(true)
	h.add(&notice{title: "T", text: "for the EFB app"})
	h.add(&notice{title: "T", text: "port taken", noEFB: true})

	if b := h.next(); b == nil || b.Text != "port taken" {
		t.Errorf("running: %+v", b)
	}

	if b := h.next(); b != nil {
		t.Errorf("running, again: %+v", b)
	}

	h.add(&notice{title: "T", text: "unreachable", noEFB: true})

	if got := texts(h.forEFB(0), noticeText); strings.Join(got, ",") != "for the EFB app" {
		t.Errorf("for the EFB app: %q", got)
	}
}

// While no route server can hand the notices to the EFB app, e.g. as
// the routes' port is taken, those for it are balloons too while MSFS
// runs, instead of waiting for it.
func TestNoticeHubUnreachable(t *testing.T) {
	t.Parallel()

	var running, unreachable atomic.Bool

	h := testHub(t, &running)
	h.unreachable = unreachable.Load

	running.Store(true)
	h.add(&notice{title: "T", text: "for the EFB app"})
	h.add(&notice{title: "T", text: "for the EFB app only", efbOnly: true})

	if b := h.next(); b != nil {
		t.Errorf("reachable: %+v", b)
	}

	// Those only for the tray are still dropped while MSFS runs; those
	// only for the EFB app are balloons too, as it can't tell them.
	h.add(&notice{title: "T", text: "for the tray only", trayOnly: true})
	unreachable.Store(true)

	for _, want := range []string{"for the EFB app", "for the EFB app only"} {
		if b := h.next(); b == nil || b.Text != want {
			t.Errorf("unreachable: %+v, want %q", b, want)
		}
	}

	if h.waiting() {
		t.Error("still held")
	}
}

// As the app quits, the notices not told are logged; those without a
// stale check are kept for the next start, whose notices are those, made
// within keptFor, with their clicks; the file is removed then. Without a
// folder, or one to keep, no file is written.
func TestNoticeHubKept(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()
	l, out := testutil.Logger()
	now := time.Date(2026, 12, 9, 12, 0, 0, 0, time.UTC)

	h := newNoticeHub(func() bool { return true }, l)
	h.clock = func() time.Time { return now }

	h.add(&notice{
		title: "T", text: "imported", file: filepath.Join(dir, "SimBrief.flightplan"), show: nil,
	})
	h.add(&notice{
		title: tray.UpdatesTitle, text: "Updated", page: update.ReleasePage("v1.2.3", ""),
		greets: true,
	})
	h.add(&notice{title: "T", text: "waits", stale: func() bool { return false }})
	h.add(&notice{made: now.Add(-keptFor), title: "T", text: "old"})
	h.reply(&tray.Balloon{Title: simbriefimport.CheckTitle, Text: "asked"})

	h.keepIn(dir)

	log := out.String()
	for _, want := range []string{
		"notices: not told, as the app quits: asked\n",
		"notices: not told, as the app quits: waits\n",
		"notices: not told, kept for the next start: imported\n",
		"notices: not told, kept for the next start: Updated\n",
	} {
		if !strings.Contains(log, want) {
			t.Errorf("log %q, want %q", log, want)
		}
	}

	if h.waiting() || h.next() != nil {
		t.Error("held after the quit")
	}

	// The next start.
	var shown, opened []string

	next := newNoticeHub(func() bool { return false }, l)
	next.clock = func() time.Time { return now.Add(time.Hour) }
	next.showFile = func(path string) error {
		shown = append(shown, path)

		return nil
	}
	next.open = func(page string) error {
		opened = append(opened, page)

		return nil
	}

	next.restoreFrom(dir)

	if b := next.greeting(); b == nil || b.Text != "Updated" || b.Show == nil || b.Show() != nil {
		t.Errorf("greeting %+v", b)
	}

	b := next.next()
	if b == nil || b.Text != "imported" || b.Show == nil || b.Show() != nil ||
		next.next() != nil || len(shown) != 1 || len(opened) != 1 ||
		!strings.Contains(out.String(), "too old to tell: old") {
		t.Errorf("restored %+v, shown %q, opened %q\n%s", b, shown, opened, out)
	}

	_, err := os.Stat(filepath.Join(dir, noticesKeptFile))
	if !errors.Is(err, fs.ErrNotExist) {
		t.Errorf("file left: %v", err)
	}

	// Nothing to keep, or no folder: no file.
	next.add(&notice{text: "x", stale: func() bool { return false }})
	next.keepIn(dir)
	next.add(&notice{text: "y"})
	next.keepIn("")
	next.restoreFrom(dir)

	if next.waiting() {
		t.Error("kept without a notice to keep, or a folder")
	}
}

// The EFB app can't get the notices while no route server runs, or one
// that can't prove its answers: the routes' port taken, the token
// unread.
func TestNoticesUnreachable(t *testing.T) {
	t.Parallel()

	links := testLinks(t, nil)
	links.saved = new(savedFile)
	h := noticesOf(&links)

	if h.unreachable() {
		t.Error("unreachable at first")
	}

	links.problems.set(problemRefused)

	if h.unreachable() {
		t.Error("unreachable with the plugin's update refused")
	}

	links.problems.set(problemPort)

	if !h.unreachable() {
		t.Error("reachable with the port taken")
	}

	links.problems.portFree()
	links.problems.set(problemToken)

	if !h.unreachable() {
		t.Error("reachable with the token unread")
	}

	// The plugin installed anew with the new token, see newUpkeep.
	links.problems.end(problemToken)

	if h.unreachable() {
		t.Error("unreachable once the plugin has the token")
	}

	links.problems.set(problemServe)

	if !h.unreachable() {
		t.Error("reachable with the port not listened on")
	}

	links.problems = new(routeProblems)
	links.server.servesOff(noDocumentsLine)

	if h.unreachable() {
		t.Error("unreachable with a server that tells why in the route server's place")
	}

	links.server.servesOff("")

	if !h.unreachable() {
		t.Error("reachable without a route server")
	}
}

// A kept notice's click shows a file only by its full path on this PC, not
// a share's, and opens a page only of the app's releases: others are
// dropped from it, logged.
func TestNoticeHubKeptLinks(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()
	file := filepath.Join(dir, "plan.flightplan")
	page := update.ReleasePage("v1.2.3", "")
	now := time.Now().UTC().Format(time.RFC3339)
	writeFiles(t, dir, map[string]string{noticesKeptFile: `[` +
		`{"made":"` + now + `","title":"T","text":"file","file":` + strconv.Quote(file) + `},` +
		`{"made":"` + now + `","title":"T","text":"page","page":"` + page + `"},` +
		`{"made":"` + now + `","title":"T","text":"relative","file":"plan.flightplan"},` +
		`{"made":"` + now + `","title":"T","text":"share","file":"\\\\host\\share\\x"},` +
		`{"made":"` + now + `","title":"T","text":"slashes","file":"//host/share/x"},` +
		`{"made":"` + now + `","title":"T","text":"nt","file":"/??/UNC/host/share/x"},` +
		`{"made":"` + now + `","title":"T","text":"elsewhere","page":"https://example.com/"}]`})

	var shown, opened []string

	l, out := testutil.Logger()
	h := newNoticeHub(func() bool { return false }, l)
	h.showFile = func(f string) error {
		shown = append(shown, f)

		return nil
	}
	h.open = func(p string) error {
		opened = append(opened, p)

		return nil
	}
	h.restoreFrom(dir)

	for b := h.next(); b != nil; b = h.next() {
		if (b.Show != nil) != (b.Text == "file" || b.Text == "page") {
			t.Errorf("%s: click %v", b.Text, b.Show != nil)
		}

		if b.Show != nil && b.Show() != nil {
			t.Errorf("%s: click failed", b.Text)
		}
	}

	if !slices.Equal(shown, []string{file}) || !slices.Equal(opened, []string{page}) ||
		strings.Count(out.String(), "not a full path on this PC") != 4 ||
		!strings.Contains(out.String(), "not a release page") {
		t.Errorf("shown %q, opened %q, log:\n%s", shown, opened, out.String())
	}
}

// A notice of this run's state only isn't kept for the next start, which
// finds out anew, e.g. that SkyDemon's Routes folder is found by then.
func TestNoticeHubThisRun(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()
	l, out := testutil.Logger()
	h := newNoticeHub(func() bool { return true }, l)

	h.add(runWarning("", noRoutesFolderText))
	h.keepIn(dir)

	_, err := os.Stat(filepath.Join(dir, noticesKeptFile))
	if !errors.Is(err, fs.ErrNotExist) ||
		!strings.Contains(out.String(), "not told, as the app quits: "+noRoutesFolderText) {
		t.Errorf("kept: %v\n%s", err, out.String())
	}
}

// A notice of the title and text of one held isn't held again, e.g. one
// kept from the start before that this one made anew.
func TestNoticeHubSame(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()
	h := newNoticeHub(func() bool { return true }, testutil.Log(t))

	h.add(warningNotice("", exposedNote))
	h.keepIn(dir)

	next := newNoticeHub(func() bool { return true }, testutil.Log(t))
	next.add(warningNotice("", exposedNote))
	next.restoreFrom(dir)
	next.add(warningNotice("", exposedNote))
	next.add(&notice{title: tray.UpdatesTitle, text: exposedNote})

	if got := next.forEFB(0); len(got) != 2 {
		t.Errorf("held %+v", got)
	}
}

// What is kept is always as much as restoreFrom reads: the newest, the
// others logged.
func TestNoticeHubKeptBound(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()
	l, out := testutil.Logger()
	h := newNoticeHub(func() bool { return true }, l)

	for i := range maxHeld {
		h.add(&notice{
			title: "T", text: strconv.Itoa(i) + strings.Repeat("x", tray.MaxBalloon),
			file: `C:\` + strings.Repeat("f", 200),
		})
	}

	h.keepIn(dir)

	info, err := os.Stat(filepath.Join(dir, noticesKeptFile))
	if err != nil || info.Size() > userfolders.MaxAppFile ||
		!strings.Contains(out.String(), "too many to keep, not kept: 0x") {
		t.Fatalf("kept %v, %v\n%s", info, err, out)
	}

	next := newNoticeHub(func() bool { return true }, l)
	next.restoreFrom(dir)

	got := next.forEFB(0)
	if len(got) == 0 || !strings.HasPrefix(got[len(got)-1].Text, strconv.Itoa(maxHeld-1)) {
		t.Errorf("restored %d", len(got))
	}
}

// A held notice gone stale, not pruned yet, doesn't keep its successor
// of the same title and text out: e.g. the same route generated anew
// while its plan before waited.
func TestNoticeHubStaleSame(t *testing.T) {
	t.Parallel()

	var over atomic.Bool

	h := newNoticeHub(func() bool { return true }, testutil.Log(t))
	h.add(&notice{key: "k", title: "T", text: "waits", stale: over.Load})
	h.add(&notice{title: "T", text: "same", stale: over.Load})

	over.Store(true)
	h.add(&notice{key: "k", title: "T", text: "waits"})
	h.add(&notice{title: "T", text: "same"})

	if got := texts(h.forEFB(0), noticeText); strings.Join(got, ",") != "waits,same" {
		t.Errorf("for the EFB app: %q", got)
	}
}

// The notices are kept once: callers at the same time, as Windows ends
// the session from two threads, each return once the file is written,
// and none after writes it again, e.g. with a notice that came since.
func TestNoticeHubKeepOnce(t *testing.T) {
	t.Parallel()

	h := newNoticeHub(func() bool { return true }, testutil.Log(t))
	h.dir = t.TempDir()
	h.add(&notice{title: "T", text: "first"})

	var wg sync.WaitGroup

	for range 2 {
		wg.Go(func() {
			h.keep()

			_, err := os.Stat(filepath.Join(h.dir, noticesKeptFile))
			if err != nil {
				t.Errorf("returned before the file was written: %v", err)
			}
		})
	}

	wg.Wait()

	h.add(&notice{title: "T", text: "later"})
	h.keep()

	text := testutil.ReadFile(t, h.dir, noticesKeptFile)
	if !strings.Contains(text, `"first"`) || strings.Contains(text, "later") {
		t.Errorf("kept %s", text)
	}

	var none *noticeHub

	none.keep()
}

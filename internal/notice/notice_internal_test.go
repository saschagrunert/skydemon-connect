package notice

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

	"github.com/saschagrunert/skydemon-connect/internal/balloon"
	"github.com/saschagrunert/skydemon-connect/internal/route"
	"github.com/saschagrunert/skydemon-connect/internal/testutil"
	"github.com/saschagrunert/skydemon-connect/internal/tray"
	"github.com/saschagrunert/skydemon-connect/internal/update"
	"github.com/saschagrunert/skydemon-connect/internal/userfolders"
)

// simbriefTitle is the title of the replies to Import latest SimBrief
// plan.
const simbriefTitle = "SimBrief plan"

// A balloonQueue hands out its balloons in the order given, once, the
// latest of each title: one reply never takes the place of another's,
// e.g. Import latest SimBrief plan's that of Check for updates now.
func TestBalloonQueue(t *testing.T) {
	t.Parallel()

	var none *balloonQueue

	none.add(&balloon.Balloon{Title: "x"})

	if none.take() != nil {
		t.Error("nil queue took a balloon")
	}

	queue := new(balloonQueue)
	queue.add(nil)
	queue.add(&balloon.Balloon{Title: tray.UpdatesTitle, Text: "1"})
	queue.add(&balloon.Balloon{Title: simbriefTitle, Text: "plan 1"})
	queue.add(&balloon.Balloon{Title: tray.UpdatesTitle, Text: "2"})
	queue.add(&balloon.Balloon{Title: simbriefTitle, Text: "plan 2"})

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
func testHub(t *testing.T, running *atomic.Bool) *Hub {
	t.Helper()

	h := New(&Config{Running: running.Load, Log: testutil.Log(t)})

	var now atomic.Int64

	h.clock = func() time.Time { return time.Unix(0, now.Add(int64(runningFor))) }

	return h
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

	h.Add(nil)
	h.Add(Warning("", ""))
	h.Add(Warning("", "careful"))

	b := h.Next()
	if b == nil || b.Text != "careful" || !b.Warning || b.Title != tray.WarningTitle {
		t.Errorf("closed: %+v", b)
	}

	if b := h.Next(); b != nil || h.ForEFB(0) != nil {
		t.Errorf("told twice: %+v", b)
	}

	running.Store(true)
	h.Add(&Notice{Key: "k", Title: "T", Text: "old"})
	h.Add(&Notice{Key: "k", Title: "T", Text: "new"})
	h.Add(&Notice{Title: "T", Text: "other", Warning: true})

	if b := h.Next(); b != nil {
		t.Errorf("running: balloon %+v", b)
	}

	got := h.ForEFB(0)
	if len(got) != 2 || got[0].Text != "new" || got[1].Text != "other" || got[0].Warning ||
		!got[1].Warning || got[0].ID <= h.since || got[1].ID <= got[0].ID {
		t.Fatalf("for the EFB app: %+v", got)
	}

	// Shown, the first: the second, again, also to an EFB app loaded
	// anew, which saw none.
	if again := h.ForEFB(got[0].ID); len(again) != 1 || again[0] != got[1] {
		t.Errorf("after the first shown: %+v", again)
	}

	if again := h.ForEFB(0); len(again) != 1 || again[0] != got[1] {
		t.Errorf("anew: %+v", again)
	}

	// Beyond the IDs given out, as no EFB app saw, e.g. another
	// program's: ignored, not all dropped.
	if again := h.ForEFB(got[1].ID + 1); len(again) != 1 || again[0] != got[1] {
		t.Errorf("beyond: %+v", again)
	}

	if again := h.ForEFB(got[1].ID); again != nil {
		t.Errorf("all shown: %+v", again)
	}

	// Not shown by the time MSFS closes, e.g. without a flight: balloons
	// then, in their order.
	h.Add(&Notice{Title: "T", Text: "1"})
	h.Add(&Notice{Title: "T", Text: "2"})
	running.Store(false)

	for _, want := range []string{"1", "2"} {
		if b := h.Next(); b == nil || b.Text != want {
			t.Errorf("at close: %+v, want %q", b, want)
		}
	}

	if b := h.Next(); b != nil {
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
	h.Add(&Notice{Title: "T", Text: "stale", Stale: stale})
	h.Add(&Notice{Title: "T", Text: "tray", TrayOnly: true})
	h.Add(&Notice{Title: "T", Text: "efb", EFBOnly: true})
	h.Add(&Notice{Title: "T", Text: "asked", Reply: true})

	if got := texts(h.ForEFB(0), noticeText); strings.Join(got, ",") != "stale,efb" {
		t.Errorf("for the EFB app: %q", got)
	}

	if b := h.Next(); b == nil || b.Text != "asked" {
		t.Errorf("reply: %+v", b)
	}

	// The tray's is dropped while MSFS runs.
	if b := h.Next(); b != nil {
		t.Errorf("running: %+v", b)
	}

	over.Store(true)

	if got := h.ForEFB(0); len(got) != 1 || got[0].Text != "efb" {
		t.Errorf("stale: %+v", got)
	}

	running.Store(false)

	if b := h.Next(); b != nil {
		t.Errorf("closed: %+v, want none", b)
	}

	h.Add(&Notice{Title: "T", Text: "tray", TrayOnly: true})

	if b := h.Next(); b == nil || b.Text != "tray" {
		t.Errorf("closed, the tray's: %+v", b)
	}

	var nilHub *Hub

	nilHub.Add(&Notice{Text: "x"})
	nilHub.Reply(&balloon.Balloon{})
	nilHub.AddSource(func() *Notice { return nil })

	if nilHub.Next() != nil || nilHub.Greeting() != nil || nilHub.ForEFB(0) != nil ||
		nilHub.QuietProblem(nil)("x") {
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

	source := func(name string, notices ...*Notice) func() *Notice {
		return func() *Notice {
			asked = append(asked, name)

			if len(notices) == 0 {
				return nil
			}

			n := notices[0]
			notices = notices[1:]

			return n
		}
	}

	h.AddSource(source("a", &Notice{Title: "T", Text: "warning"}))
	h.AddSource(source("b", &Notice{Title: "T", Text: "updated", Greets: true},
		&Notice{Title: tray.UpdatesTitle, Text: "up to date", Reply: true}))

	running.Store(true)

	if b := h.Greeting(); b != nil {
		t.Errorf("running: greeting %+v", b)
	}

	if want := "a,a,b,b,b"; strings.Join(asked, ",") != want {
		t.Errorf("asked %q, want %q", asked, want)
	}

	running.Store(false)

	if b := h.Greeting(); b == nil || b.Text != "updated" {
		t.Errorf("greeting %+v", b)
	}

	if b := h.Greeting(); b != nil {
		t.Errorf("greeting again %+v", b)
	}

	for _, want := range []string{"up to date", "warning"} {
		if b := h.Next(); b == nil || b.Text != want {
			t.Errorf("next %+v, want %q", b, want)
		}
	}

	h.private = func(text string) string { return strings.ReplaceAll(text, "secret", "X") }
	h.Add(&Notice{Text: "a secret " + strings.Repeat("x", balloon.MaxText)})

	got := h.ForEFB(0)
	if len(got) != 1 || !strings.HasPrefix(got[0].Text, "a X x") ||
		len(got[0].Text) > maxNoticeText {
		t.Errorf("for the EFB app: %+v", got)
	}
}

// The hub holds maxHeld notices at most, dropping the oldest; it asks
// whether MSFS runs at most every runningFor.
func TestNoticeHubBounds(t *testing.T) {
	t.Parallel()

	h := New(&Config{Running: func() bool { return true }, Log: testutil.Log(t)})

	for i := range maxHeld + 2 {
		h.Add(&Notice{Text: strconv.Itoa(i)})
	}

	if got := h.ForEFB(0); len(got) != maxHeld || got[0].Text != "2" {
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
		failing atomic.Pointer[string]
	)

	h := testHub(t, &running)

	problem := "SimConnect.dll not found"
	failing.Store(&problem)

	quiet := h.QuietProblem(func(p string) bool { return *failing.Load() == p })

	if quiet("SimConnect.dll not found") || h.waiting() {
		t.Error("quiet while MSFS isn't running")
	}

	running.Store(true)

	// The EFB app can't get it, e.g. as the routes' port is taken.
	var unreachable atomic.Bool

	unreachable.Store(true)

	h.Unreachable = unreachable.Load

	if quiet("SimConnect.dll not found") || h.waiting() {
		t.Error("quiet while the EFB app can't get it")
	}

	unreachable.Store(false)

	if !quiet("SimConnect.dll not found") {
		t.Error("not quiet while MSFS runs")
	}

	got := h.ForEFB(0)
	if len(got) != 1 || got[0].Text != "SimConnect.dll not found" || !got[0].Warning {
		t.Errorf("for the EFB app: %+v", got)
	}

	over := ""
	failing.Store(&over)

	if got := h.ForEFB(0); got != nil {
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
	h.Add(&Notice{Title: "T", Text: "for the EFB app"})
	h.Add(&Notice{Title: "T", Text: "port taken", NoEFB: true})

	if b := h.Next(); b == nil || b.Text != "port taken" {
		t.Errorf("running: %+v", b)
	}

	if b := h.Next(); b != nil {
		t.Errorf("running, again: %+v", b)
	}

	h.Add(&Notice{Title: "T", Text: "unreachable", NoEFB: true})

	if got := texts(h.ForEFB(0), noticeText); strings.Join(got, ",") != "for the EFB app" {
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
	h.Unreachable = unreachable.Load

	running.Store(true)
	h.Add(&Notice{Title: "T", Text: "for the EFB app"})
	h.Add(&Notice{Title: "T", Text: "for the EFB app only", EFBOnly: true})

	if b := h.Next(); b != nil {
		t.Errorf("reachable: %+v", b)
	}

	// Those only for the tray are still dropped while MSFS runs; those
	// only for the EFB app are balloons too, as it can't tell them.
	h.Add(&Notice{Title: "T", Text: "for the tray only", TrayOnly: true})
	unreachable.Store(true)

	for _, want := range []string{"for the EFB app", "for the EFB app only"} {
		if b := h.Next(); b == nil || b.Text != want {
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

	h := New(&Config{Running: func() bool { return true }, Log: l})
	h.clock = func() time.Time { return now }

	h.Add(&Notice{
		Title: "T", Text: "imported", File: filepath.Join(dir, "SimBrief.flightplan"), Show: nil,
	})
	h.Add(&Notice{
		Title: tray.UpdatesTitle, Text: "Updated", Page: update.ReleasePage("v1.2.3", ""),
		Greets: true,
	})
	h.Add(&Notice{Title: "T", Text: "waits", Stale: func() bool { return false }})
	h.Add(&Notice{made: now.Add(-keptFor), Title: "T", Text: "old"})
	h.Reply(&balloon.Balloon{Title: simbriefTitle, Text: "asked"})

	h.KeepIn(dir)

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

	if h.waiting() || h.Next() != nil {
		t.Error("held after the quit")
	}

	// The next start.
	var shown, opened []string

	next := New(&Config{Running: func() bool { return false }, Log: l})
	next.clock = func() time.Time { return now.Add(time.Hour) }
	next.showFile = func(path string) error {
		shown = append(shown, path)

		return nil
	}
	next.open = func(page string) error {
		opened = append(opened, page)

		return nil
	}

	next.RestoreFrom(dir)

	if b := next.Greeting(); b == nil || b.Text != "Updated" || b.Show == nil || b.Show() != nil {
		t.Errorf("greeting %+v", b)
	}

	b := next.Next()
	if b == nil || b.Text != "imported" || b.Show == nil || b.Show() != nil ||
		next.Next() != nil || len(shown) != 1 || len(opened) != 1 ||
		!strings.Contains(out.String(), "too old to tell: old") {
		t.Errorf("restored %+v, shown %q, opened %q\n%s", b, shown, opened, out)
	}

	_, err := os.Stat(filepath.Join(dir, KeptFile))
	if !errors.Is(err, fs.ErrNotExist) {
		t.Errorf("file left: %v", err)
	}

	// Nothing to keep, or no folder: no file.
	next.Add(&Notice{Text: "x", Stale: func() bool { return false }})
	next.KeepIn(dir)
	next.Add(&Notice{Text: "y"})
	next.KeepIn("")
	next.RestoreFrom(dir)

	if next.waiting() {
		t.Error("kept without a notice to keep, or a folder")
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
	kept := `[` +
		`{"made":"` + now + `","title":"T","text":"file","file":` + strconv.Quote(file) + `},` +
		`{"made":"` + now + `","title":"T","text":"page","page":"` + page + `"},` +
		`{"made":"` + now + `","title":"T","text":"relative","file":"plan.flightplan"},` +
		`{"made":"` + now + `","title":"T","text":"share","file":"\\\\host\\share\\x"},` +
		`{"made":"` + now + `","title":"T","text":"slashes","file":"//host/share/x"},` +
		`{"made":"` + now + `","title":"T","text":"nt","file":"/??/UNC/host/share/x"},` +
		`{"made":"` + now + `","title":"T","text":"elsewhere","page":"https://example.com/"}]`

	testutil.WriteFile(t, filepath.Join(dir, KeptFile), kept)

	var shown, opened []string

	l, out := testutil.Logger()
	h := New(&Config{Running: func() bool { return false }, Log: l})
	h.showFile = func(f string) error {
		shown = append(shown, f)

		return nil
	}
	h.open = func(p string) error {
		opened = append(opened, p)

		return nil
	}
	h.RestoreFrom(dir)

	for b := h.Next(); b != nil; b = h.Next() {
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
	h := New(&Config{Running: func() bool { return true }, Log: l})

	const text = "SkyDemon routes aren't served."

	h.Add(RunWarning("", text))
	h.KeepIn(dir)

	_, err := os.Stat(filepath.Join(dir, KeptFile))
	if !errors.Is(err, fs.ErrNotExist) ||
		!strings.Contains(out.String(), "not told, as the app quits: "+text) {
		t.Errorf("kept: %v\n%s", err, out.String())
	}
}

// A notice of the title and text of one held isn't held again, e.g. one
// kept from the start before that this one made anew.
func TestNoticeHubSame(t *testing.T) {
	t.Parallel()

	const text = "Other users of this PC may change SkyDemonConnect's folder."

	dir := t.TempDir()
	h := New(&Config{Running: func() bool { return true }, Log: testutil.Log(t)})

	h.Add(Warning("", text))
	h.KeepIn(dir)

	next := New(&Config{Running: func() bool { return true }, Log: testutil.Log(t)})
	next.Add(Warning("", text))
	next.RestoreFrom(dir)
	next.Add(Warning("", text))
	next.Add(&Notice{Title: tray.UpdatesTitle, Text: text})

	if got := next.ForEFB(0); len(got) != 2 {
		t.Errorf("held %+v", got)
	}
}

// What is kept is always as much as RestoreFrom reads: the newest, the
// others logged.
func TestNoticeHubKeptBound(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()
	l, out := testutil.Logger()
	h := New(&Config{Running: func() bool { return true }, Log: l})

	for i := range maxHeld {
		h.Add(&Notice{
			Title: "T", Text: strconv.Itoa(i) + strings.Repeat("x", balloon.MaxText),
			File: `C:\` + strings.Repeat("f", 200),
		})
	}

	h.KeepIn(dir)

	info, err := os.Stat(filepath.Join(dir, KeptFile))
	if err != nil || info.Size() > userfolders.MaxAppFile ||
		!strings.Contains(out.String(), "too many to keep, not kept: 0x") {
		t.Fatalf("kept %v, %v\n%s", info, err, out)
	}

	next := New(&Config{Running: func() bool { return true }, Log: l})
	next.RestoreFrom(dir)

	got := next.ForEFB(0)
	if len(got) == 0 || !strings.HasPrefix(got[len(got)-1].Text, strconv.Itoa(maxHeld-1)) {
		t.Errorf("restored %d", len(got))
	}
}

// A kept file that can't be read, here a folder at its path, is logged
// and left for the next start; one too large, or damaged, is removed.
func TestNoticeHubKeptUnread(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()
	path := filepath.Join(dir, KeptFile)

	err := os.Mkdir(path, 0o700)
	if err != nil {
		t.Fatal(err)
	}

	l, out := testutil.Logger()
	h := New(&Config{Running: func() bool { return true }, Log: l})
	h.RestoreFrom(dir)

	info, err := os.Stat(path)
	if err != nil || !info.IsDir() || h.waiting() ||
		!strings.Contains(out.String(), "kept for the next start") {
		t.Fatalf("folder %v, %v\n%s", info, err, out)
	}

	for _, text := range []string{strings.Repeat(" ", userfolders.MaxAppFile+1), "{"} {
		dir := t.TempDir()
		testutil.WriteFile(t, filepath.Join(dir, KeptFile), text)
		h.RestoreFrom(dir)

		_, err := os.Stat(filepath.Join(dir, KeptFile))
		if !errors.Is(err, fs.ErrNotExist) {
			t.Errorf("%d bytes: left, %v", len(text), err)
		}
	}
}

// A held notice gone stale, not pruned yet, doesn't keep its successor
// of the same title and text out: e.g. the same route generated anew
// while its plan before waited.
func TestNoticeHubStaleSame(t *testing.T) {
	t.Parallel()

	var over atomic.Bool

	h := New(&Config{Running: func() bool { return true }, Log: testutil.Log(t)})
	h.Add(&Notice{Key: "k", Title: "T", Text: "waits", Stale: over.Load})
	h.Add(&Notice{Title: "T", Text: "same", Stale: over.Load})

	over.Store(true)
	h.Add(&Notice{Key: "k", Title: "T", Text: "waits"})
	h.Add(&Notice{Title: "T", Text: "same"})

	if got := texts(h.ForEFB(0), noticeText); strings.Join(got, ",") != "waits,same" {
		t.Errorf("for the EFB app: %q", got)
	}
}

// The notices are kept once: callers at the same time, as Windows ends
// the session from two threads, each return once the file is written,
// and none after writes it again, e.g. with a notice that came since.
func TestNoticeHubKeepOnce(t *testing.T) {
	t.Parallel()

	h := New(&Config{Running: func() bool { return true }, Log: testutil.Log(t)})
	h.Dir = t.TempDir()
	h.Add(&Notice{Title: "T", Text: "first"})

	var wg sync.WaitGroup

	for range 2 {
		wg.Go(func() {
			h.Keep()

			_, err := os.Stat(filepath.Join(h.Dir, KeptFile))
			if err != nil {
				t.Errorf("returned before the file was written: %v", err)
			}
		})
	}

	wg.Wait()

	h.Add(&Notice{Title: "T", Text: "later"})
	h.Keep()

	text := testutil.ReadFile(t, h.Dir, KeptFile)
	if !strings.Contains(text, `"first"`) || strings.Contains(text, "later") {
		t.Errorf("kept %s", text)
	}

	var none *Hub

	none.Keep()
}

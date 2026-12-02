package tray

import (
	"errors"
	"image"
	"os"
	"path/filepath"
	"runtime"
	"slices"
	"strconv"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/exexml"
	"github.com/saschagrunert/skydemon-connect/internal/feed"
	"github.com/saschagrunert/skydemon-connect/internal/testutil"
	"github.com/saschagrunert/skydemon-connect/internal/win"
)

// Start with MSFS ticks and unticks: each click flips the entry, which
// has -auto alone. Adding it saves this copy's options, and those of the
// entry it replaces, as settings first.
func TestToggleMSFS(t *testing.T) {
	t.Parallel()

	installs := exexml.Installs{filepath.Join(t.TempDir(), "exe.xml")}
	exe := `C:\Tools\SkyDemonConnect\SkyDemonConnect.exe`

	var (
		saved   bool
		entries [][]string
		moves   []bool
	)

	clicked := &tray{
		opts: Options{
			ExePath:      exe,
			msfs:         installs,
			OptionsSaved: func() bool { return saved },
			OptionsMoved: func(moved bool) { moves = append(moves, moved) },
			SaveOptions: func(old []string) (SavedOptions, error) {
				entries = append(entries, old)
				saved = true

				return SavedOptions{
					Saved: []string{"name=My Sim"}, Skipped: []string{"udp=192.168.1.9"},
				}, nil
			},
			Log: testutil.Log(t),
		},
		// A message box would wait for a click that never comes.
		ui: &fakeUI{onBox: func(text string, _ bool) { t.Error(text) }},
	}

	// Without the options saved, even this copy's entry is set up
	// differently: the click saves them, and keeps the entry.
	for _, want := range []exexml.State{exexml.Ours, exexml.Absent, exexml.Ours} {
		clicked.toggleMSFS()

		if got := installs.State(exe, nil); got != want {
			t.Fatalf("after a click: %v, want %v", got, want)
		}
	}

	if len(entries) != 2 || entries[0] != nil || entries[1] != nil {
		t.Errorf("options saved with the entries %q", entries)
	}

	if got := clicked.pending; got == nil ||
		got.text != addedMessage(SavedOptions{
			Saved: []string{"name=My Sim"}, Skipped: []string{"udp=192.168.1.9"},
		}) {
		t.Errorf("balloon %+v", got)
	}

	saved = false

	if clicked.startState(installs) != exexml.Other {
		t.Error("an entry of ours, the options not saved: not set up differently")
	}

	clicked.toggleMSFS()

	if !saved || len(entries) != 3 || installs.State(exe, nil) != exexml.Ours {
		t.Errorf("not saved: %v, %q", saved, entries)
	}

	// An older version's entry with options: they go to the settings, and
	// the entry has -auto alone.
	_, err := installs.Set(true, exe, []string{"-udp=127.0.0.1,192.168.1.23"})
	if err != nil {
		t.Fatal(err)
	}

	clicked.toggleMSFS()

	if want := []string{"-auto -udp=127.0.0.1,192.168.1.23"}; !slices.Equal(entries[3], want) ||
		installs.State(exe, nil) != exexml.Ours {
		t.Errorf("old entry: options %q, state %v", entries[3], installs.State(exe, nil))
	}

	// Each of the four clicks that added the entry moved the options; the
	// one that removed it took that back.
	if want := []bool{true, false, true, true, true}; !slices.Equal(moves, want) {
		t.Errorf("options moved %v, want %v", moves, want)
	}
}

// When the options can't be saved, exe.xml stays as it is, and a box
// says why.
func TestToggleMSFSNotSaved(t *testing.T) {
	t.Parallel()

	installs := exexml.Installs{filepath.Join(t.TempDir(), "exe.xml")}
	exe := `C:\Tools\SkyDemonConnect\SkyDemonConnect.exe`

	var shown []string

	clicked := &tray{
		opts: Options{
			ExePath: exe,
			msfs:    installs,
			SaveOptions: func([]string) (SavedOptions, error) {
				return SavedOptions{}, errNoBrowser
			},
			Log: testutil.Log(t),
		},
		ui: &fakeUI{onBox: func(text string, _ bool) { shown = append(shown, text) }},
	}

	clicked.toggleMSFS()

	if installs.State(exe, nil) != exexml.Absent || len(shown) != 1 ||
		!strings.Contains(shown[0], errNoBrowser.Error()) {
		t.Errorf("state %v, shown %q", installs.State(exe, nil), shown)
	}
}

// With one install's exe.xml changed and the other's not, a box says
// which install changed, whose exe.xml couldn't be, and why, and what
// became of the options: those of old entries left out or dropped only
// if the file left as it is holds none, else the log names them. The log
// names both files; no balloon says it starts with MSFS. Ticked then,
// as the menu leaves out a file it can't change, e.g. one without
// </SimBase.Document> or a read-only one, the options count as moved;
// set up differently, e.g. as a copy before the change couldn't be written,
// they don't.
func TestToggleMSFSPartly(t *testing.T) {
	t.Parallel()

	exe := `C:\Tools\SkyDemonConnect\SkyDemonConnect.exe`
	saved := SavedOptions{Saved: []string{"name=My Sim"}, Dropped: []string{"-nope"}}

	for _, tc := range []struct {
		name  string
		store func(t *testing.T, path string)
		moved bool
		tail  string
		// windows: only Windows can't replace the file so made.
		windows bool
	}{
		{
			"no document end",
			func(t *testing.T, path string) {
				t.Helper()

				err := os.WriteFile(path, []byte("<SimBase.Document>\r\n"), 0o600)
				if err != nil {
					t.Fatal(err)
				}
			},
			true, "Saved as settings: name=My Sim. " + addedDropped + "-nope.", false,
		},
		{
			"read-only, old entry",
			func(t *testing.T, path string) {
				t.Helper()

				oldEntry(t, path, exe)

				err := os.Chmod(path, 0o400)
				if err != nil {
					t.Fatal(err)
				}

				t.Cleanup(func() { _ = os.Chmod(path, 0o600) })
			},
			true, "Saved as settings: name=My Sim. " + partlyLog, true,
		},
		{
			"no copy before, old entry",
			func(t *testing.T, path string) {
				t.Helper()

				oldEntry(t, path, exe)

				// The copy before the latest change can't be written.
				prev := path + ".prev-skydemonconnect"

				err := os.Remove(prev)
				if err == nil {
					err = os.Mkdir(prev, 0o750)
				}

				if err != nil {
					t.Fatal(err)
				}
			},
			false, "Saved as settings: name=My Sim. " + partlyLog, false,
		},
	} {
		if tc.windows && runtime.GOOS != "windows" {
			continue
		}

		steam := filepath.Join(t.TempDir(), "Microsoft Flight Simulator 2024", "exe.xml")
		store := filepath.Join(t.TempDir(), "Packages", "Microsoft.Limitless_8wekyb3d8bbwe",
			"LocalCache", "exe.xml")

		for _, path := range []string{steam, store} {
			err := os.MkdirAll(filepath.Dir(path), 0o750)
			if err != nil {
				t.Fatal(err)
			}
		}

		tc.store(t, store)

		installs := exexml.Installs{store, steam}
		l, logs := testutil.Logger()

		var (
			shown []string
			moved []bool
		)

		clicked := &tray{
			opts: Options{
				ExePath: exe, msfs: installs, Log: l,
				SaveOptions:  func([]string) (SavedOptions, error) { return saved, nil },
				OptionsMoved: func(m bool) { moved = append(moved, m) },
			},
			ui: &fakeUI{onBox: func(text string, _ bool) { shown = append(shown, text) }},
		}

		clicked.toggleMSFS()

		want := "SkyDemonConnect starts with Steam's MSFS now, but the exe.xml of the " +
			"Microsoft Store's MSFS couldn't be changed:\n\n"
		if len(shown) != 1 || !strings.HasPrefix(shown[0], want) ||
			!strings.HasSuffix(shown[0], "\n\n"+tc.tail) || clicked.pending != nil {
			t.Errorf("%s: shown %q, want %q…%q; balloon %+v", tc.name, shown, want, tc.tail,
				clicked.pending)
		}

		if !slices.Equal(moved, []bool{tc.moved}) {
			t.Errorf("%s: moved %v, want %v", tc.name, moved, tc.moved)
		}

		if got := logs.String(); !strings.Contains(got, "tray: start with MSFS: true for "+
			steam+" ("+exe+" -auto); not for "+store+": ") {
			t.Errorf("%s: log %q", tc.name, got)
		}
	}
}

// oldEntry writes an older version's entry for exe, with an option, to
// the exe.xml at path.
func oldEntry(t *testing.T, path, exe string) {
	t.Helper()

	_, err := exexml.Installs{path}.Set(true, exe, []string{"-udp=192.168.1.9"})
	if err != nil {
		t.Fatal(err)
	}
}

// A setting's item asks for its text, unless cancelled, changes it, and
// tells what it did in a balloon, or why it couldn't in a box; one
// without a box changes at once.
func TestChangeSetting(t *testing.T) {
	t.Parallel()

	var (
		changed []string
		shown   []string
		answer  = "192.168.1.23"
		ok      = true
	)

	change := func(text string) (string, error) {
		changed = append(changed, text)
		if text == "wrong" {
			return "", errNoBrowser
		}

		return "changed " + text, nil
	}

	l, logs := testutil.Logger()

	clicked := &tray{
		opts: Options{Log: l},
		ui: &fakeUI{
			onBox: func(text string, _ bool) { shown = append(shown, text) },
			onInput: func(a *Ask) (string, bool, error) {
				if a.Title != "Tablet" {
					t.Errorf("asked %+v", a)
				}

				return answer, ok, nil
			},
		},
		settings: []Setting{
			{Text: "Send to a tablet…", Ask: &Ask{Title: "Tablet"}, Change: change},
			{Text: "Send traffic", Change: change},
		},
	}

	clicked.command(idSettings)

	if got := clicked.pending; got == nil || got.title != settingsTitle ||
		got.text != "changed 192.168.1.23" {
		t.Errorf("balloon %+v", got)
	}

	ok = false

	clicked.command(idSettings)

	ok, answer = true, "wrong"

	clicked.command(idSettings)
	clicked.command(idSettings + 1)
	clicked.command(idSettings + 2) // no such item

	if want := []string{"192.168.1.23", "wrong", ""}; !slices.Equal(changed, want) {
		t.Errorf("changed %q, want %q", changed, want)
	}

	if want := []string{"No browser."}; !slices.Equal(shown, want) {
		t.Errorf("shown %q, want %q", shown, want)
	}

	// What the box shows is logged too.
	if want := "tray: Send to a tablet…: no browser\n"; !strings.HasSuffix(logs.String(), want) {
		t.Errorf("log %q, want %q", logs, want)
	}
}

// Open log without a log, which the menu greys out, still only tells why.
func TestCommandOpenLogWithoutLog(t *testing.T) {
	t.Parallel()

	var shown []string

	clicked := &tray{
		opts: Options{Log: testutil.Log(t)},
		ui:   &fakeUI{onBox: func(text string, _ bool) { shown = append(shown, text) }},
	}

	clicked.command(idLog)
	clicked.command(0) // a closed menu: nothing

	if !slices.Equal(shown, []string{noLogText}) {
		t.Errorf("shown %q", shown)
	}
}

var errNoBrowser = errors.New("no browser")

// File on VATSIM, Plan in SimBrief, Import latest SimBrief plan and Save
// route for MSFS hand the click on, each its own, with the tray's report;
// without, nothing happens. A log that doesn't open is told.
func TestCommandVATSIM(t *testing.T) {
	t.Parallel()

	var (
		filed, planned  int
		imported, saved int
		shown           []string
		opened          []string
	)

	clicked := &tray{
		opts: Options{
			Log: testutil.Log(t), VATSIM: func(func(string, bool)) { filed++ },
			SimBrief: func(func(string, bool)) { planned++ }, LogPath: `C:\x.log`,
			Import: func(report func(string, bool)) {
				imported++

				report("saved", false)
			},
			MSFSPlan: func(func(string, bool)) { saved++ },
		},
		notes: make(chan note, 1),
		ui: &fakeUI{
			onBox: func(text string, _ bool) { shown = append(shown, text) },
			onOpen: func(u string) error {
				opened = append(opened, u)

				return errNoBrowser
			},
		},
	}
	clicked.window.Store(fakeHWND)

	clicked.command(idVATSIM)
	clicked.command(idSimBrief)
	clicked.command(idSimBrief)
	clicked.command(idImport)
	clicked.command(idMSFSPlan)
	clicked.command(idLog)

	clicked.opts.VATSIM, clicked.opts.SimBrief, clicked.opts.Import = nil, nil, nil
	clicked.opts.MSFSPlan = nil
	clicked.command(idVATSIM)
	clicked.command(idSimBrief)
	clicked.command(idImport)
	clicked.command(idMSFSPlan)

	if filed != 1 || planned != 2 || imported != 1 || saved != 1 ||
		!slices.Equal(opened, []string{`C:\x.log`}) ||
		!slices.Equal(shown, []string{`Could not open the log C:\x.log.`}) {
		t.Errorf("filed %d, planned %d, imported %d, saved %d, opened %q, shown %q",
			filed, planned, imported, saved, opened, shown)
	}

	// The import's report waits for the tray's thread.
	if n := <-clicked.notes; n != (note{text: "saved", isErr: false}) {
		t.Errorf("note %+v", n)
	}
}

// fakeHWND is the window of a tray without one: what is posted to it is
// recorded rather than sent.
const fakeHWND = 0x1234

// fakeIconSize is the icons' size on fakeUI's screen.
const fakeIconSize = 16

// fakeUI stands in for Windows' calls: it records what a tray shows and
// posts, and draws icons that are numbers. Each of its funcs set is
// called in place of what it would do. Without a shell, Shell_NotifyIcon
// fails, as on a PC without a desktop.
type fakeUI struct {
	errs, infos []string
	posted      []uint32
	quits       int
	menusEnded  int
	drawn       uintptr
	// during runs once, while the next box is open.
	during func()
	// postFails: posting fails.
	postFails bool
	shell     *fakeShell
	onNotify  func(operation uint32, icon *notifyIcon) bool
	onBox     func(text string, isErr bool)
	onInput   func(a *Ask) (string, bool, error)
	onTrack   func() int
	onDraw    func(img *image.NRGBA) (uintptr, error)
	onOpen    func(path string) error
}

var _ ui = (*fakeUI)(nil)

func (f *fakeUI) post(_ uintptr, message uint32) bool {
	f.posted = append(f.posted, message)

	return !f.postFails
}

func (f *fakeUI) postQuit() { f.quits++ }

func (*fakeUI) closeWindow() {}

func (f *fakeUI) notify(operation uint32, icon *notifyIcon) bool {
	switch {
	case f.onNotify != nil:
		return f.onNotify(operation, icon)
	case f.shell != nil:
		return f.shell.notify(operation, icon)
	}

	return false
}

func (*fakeUI) iconSize() int { return fakeIconSize }

func (f *fakeUI) drawIcon(img *image.NRGBA) (uintptr, error) {
	if f.onDraw != nil {
		return f.onDraw(img)
	}

	f.drawn++

	return f.drawn, nil
}

func (*fakeUI) destroyIcon(uintptr) {}

func (f *fakeUI) menu(_, _, _ []menuItem) int {
	if f.onTrack != nil {
		return f.onTrack()
	}

	return 0
}

func (f *fakeUI) endMenu() { f.menusEnded++ }

func (f *fakeUI) box(text string, isErr bool) {
	if f.onBox != nil {
		f.onBox(text, isErr)

		return
	}

	if isErr {
		f.errs = append(f.errs, text)
	} else {
		f.infos = append(f.infos, text)
	}

	if during := f.during; during != nil {
		f.during = nil
		during()
	}
}

func (f *fakeUI) input(a *Ask) (string, bool, error) {
	if f.onInput != nil {
		return f.onInput(a)
	}

	return "", false, nil
}

func (f *fakeUI) open(path string) error {
	if f.onOpen != nil {
		return f.onOpen(path)
	}

	return nil
}

// fakeOf is the fakeUI of t.
func fakeOf(t *tray) *fakeUI {
	f, _ := t.ui.(*fakeUI)

	return f
}

// fakeTray is a tray with a window that only records what is posted to
// it, and boxes that record what they show.
func fakeTray(t *testing.T) (*tray, *fakeUI, *testutil.Buffer) {
	t.Helper()

	l, logs := testutil.Logger()
	screen := &fakeUI{shell: &fakeShell{}}
	faked := newTray(&Options{Feed: feed.New(feed.Outputs{}, l), Log: l}, screen)
	faked.window.Store(fakeHWND)

	return faked, screen, logs
}

// A note goes to the tray's thread, one at a time, and shows in a box
// once none is open. (A click with no box open would open the menu, see
// TestMenuHoldsNotes.)
func TestReportNote(t *testing.T) {
	t.Parallel()

	reported, screen, out := fakeTray(t)

	// One note waits at a time; it shows as an error or as information.
	reported.report("first", true)
	reported.report("second", false)
	reported.showNote()
	reported.showNote()

	reported.report("info", false)
	reported.showNote()

	// With a box open, e.g. "being imported", a note waits for it to
	// close: boxes don't stack, and the result isn't lost. Of two, the
	// newer is shown.
	reported.modal = true
	reported.report("older", true)
	reported.showNote()
	reported.report("held", true)
	reported.showNote()

	if !slices.Equal(screen.errs, []string{"first"}) ||
		!slices.Equal(screen.infos, []string{"info"}) {
		t.Errorf("errors %q, information %q", screen.errs, screen.infos)
	}

	reported.modal = false
	reported.showHeld()
	reported.showHeld()

	if !slices.Equal(screen.errs, []string{"first", "held"}) {
		t.Errorf("after the box: errors %q", screen.errs)
	}

	// A note that comes while a box is open shows as it closes.
	screen.during = func() {
		reported.report("during", false)
		reported.showNote()
	}

	reported.report("box", true)
	reported.showNote()

	if !slices.Equal(screen.errs, []string{"first", "held", "box"}) ||
		!slices.Equal(screen.infos, []string{"info", "during"}) {
		t.Errorf("after a box: errors %q, information %q", screen.errs, screen.infos)
	}

	// Without the window a note is only logged, not queued: it neither
	// shows later nor keeps the next one out.
	reported.window.Store(0)
	reported.report("closed", true)
	reported.window.Store(fakeHWND)
	reported.showNote()
	reported.report("open again", false)
	reported.showNote()

	if !slices.Equal(screen.infos, []string{"info", "during", "open again"}) ||
		!slices.Equal(screen.errs, []string{"first", "held", "box"}) {
		t.Errorf("after the window: errors %q, information %q", screen.errs, screen.infos)
	}

	// Quitting, a note, also one held, is only logged: no box opens as
	// the app ends.
	reported.modal = true
	reported.report("held at the end", false)
	reported.showNote()

	reported.quitting = true
	reported.showHeld()
	reported.report("at the end", false)
	reported.showNote()

	if len(screen.errs) != 3 || len(screen.infos) != 3 {
		t.Errorf("quitting: errors %q, information %q", screen.errs, screen.infos)
	}

	// Each note queued is posted to the window, once.
	if want := slices.Repeat([]uint32{wmNote}, 9); !slices.Equal(screen.posted, want) {
		t.Errorf("posted %x, want %x", screen.posted, want)
	}

	// What isn't shown is logged: a note dropped, or one without the
	// window.
	for _, want := range []string{
		"tray: not shown, another note waits: second",
		"tray: not shown, the tray is closed: closed",
		"tray: not shown, a newer note came: older",
		"tray: not shown, quitting: held at the end",
		"tray: not shown, quitting: at the end",
	} {
		if !strings.Contains(out.String(), want) {
			t.Errorf("log %q, want %q", out.String(), want)
		}
	}

	if got := out.String(); strings.Contains(got, "open again") {
		t.Errorf("log %q: a note after the window came back was dropped", got)
	}
}

// While the menu is open, its loop still dispatches posted messages: a
// click on the icon opens no second menu, and a note, e.g. of an import
// finished, no box inside it. The note shows once the menu closed, after
// the box of the command picked, if any.
func TestMenuHoldsNotes(t *testing.T) {
	t.Parallel()

	menuTray, screen, _ := fakeTray(t)

	var tracked int

	for _, step := range []struct {
		cmd   int
		errs  []string
		infos []string
	}{
		{0, nil, []string{"finished 1"}},
		// Open log without a log: its box first.
		{idLog, []string{noLogText}, []string{"finished 1", "finished 2"}},
	} {
		screen.onTrack = func() int {
			tracked++
			if tracked > 2 {
				t.Fatal("a click opened the menu inside the menu")
			}

			menuTray.handle(wmTray, 0, wmLButtonUp)
			menuTray.report("finished "+strconv.Itoa(tracked), false)
			menuTray.handle(wmNote, 0, 0)

			if len(screen.infos) != tracked-1 {
				t.Errorf("a box opened inside the menu: %q", screen.infos)
			}

			return step.cmd
		}

		menuTray.handle(wmTray, 0, wmRButtonUp)

		if !slices.Equal(screen.errs, step.errs) || !slices.Equal(screen.infos, step.infos) ||
			menuTray.modal {
			t.Errorf("command %d: errors %q, information %q, modal %v",
				step.cmd, screen.errs, screen.infos, menuTray.modal)
		}
	}

	if tracked != 2 {
		t.Errorf("menu shown %d times, want 2", tracked)
	}
}

// MSFS closing, with -auto, closes Quit, and the next tick quits; so does
// WM_CLOSE. A note held for a box open then is only logged.
func TestQuit(t *testing.T) {
	t.Parallel()

	closed := make(chan struct{})
	close(closed)

	for _, tc := range []struct {
		name string
		quit func(*tray)
	}{
		{"Quit closed", func(q *tray) {
			q.opts.Quit = closed
			q.handle(wmTimer, 0, 0)
		}},
		{"WM_CLOSE", func(q *tray) { q.handle(wmClose, 0, 0) }},
	} {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()

			quitting, screen, logs := fakeTray(t)

			// A tick with Quit open only refreshes.
			quitting.opts.Quit = make(chan struct{})
			quitting.tick()

			screen.during = func() {
				quitting.report("finished", false)
				quitting.showNote()
				tc.quit(quitting)
			}

			quitting.owned("a box", true)

			if screen.quits != 1 || !quitting.quitting || len(screen.infos) != 0 {
				t.Errorf("quit %d times, quitting %v, information %q",
					screen.quits, quitting.quitting, screen.infos)
			}

			if got := logs.String(); !strings.Contains(got, "tray: not shown, quitting: finished") {
				t.Errorf("log %q", got)
			}
		})
	}
}

// Quitting while the menu is open closes it, and the command picked as it
// closed doesn't run; a click queued before the quit opens no menu.
func TestQuitWhileMenuOpen(t *testing.T) {
	t.Parallel()

	closed := make(chan struct{})
	close(closed)

	menuTray, screen, _ := fakeTray(t)
	menuTray.opts.Quit = closed

	tracked := 0
	screen.onTrack = func() int {
		tracked++

		menuTray.handle(wmTimer, 0, 0)

		return idLog // without a log: a box, were it run
	}

	menuTray.handle(wmTray, 0, wmRButtonUp)
	menuTray.handle(wmTray, 0, wmLButtonUp)

	if tracked != 1 || screen.menusEnded != 1 || screen.quits != 1 || len(screen.errs) != 0 {
		t.Errorf("menu shown %d times, ended %d, quit %d times, errors %q",
			tracked, screen.menusEnded, screen.quits, screen.errs)
	}

	if menuTray.modal || menuTray.menuOpen {
		t.Error("still modal")
	}

	// Without a menu, none is closed.
	quitting, screen, _ := fakeTray(t)
	quitting.quit()

	if screen.menusEnded != 0 {
		t.Errorf("no menu, yet %d closed", screen.menusEnded)
	}
}

// A note the window won't show is logged and taken out of the way of the
// next: one after the tray quit, one the window couldn't be told of, and
// one waiting as the window goes.
func TestNotesAtTheEnd(t *testing.T) {
	t.Parallel()

	ending, screen, logs := fakeTray(t)

	screen.postFails = true

	ending.report("not posted", true)

	screen.postFails = false

	ending.report("next", false)
	ending.showNote()

	if !slices.Equal(screen.infos, []string{"next"}) || len(screen.errs) != 0 {
		t.Errorf("errors %q, information %q", screen.errs, screen.infos)
	}

	ending.report("waiting", false)
	ending.quit()
	ending.report("after the quit", false)
	ending.destroy()

	if len(screen.infos) != 1 || len(ending.notes) != 0 {
		t.Errorf("information %q, %d notes left", screen.infos, len(ending.notes))
	}

	for _, want := range []string{
		"tray: not shown, the window wasn't told: not posted",
		"tray: not shown, the tray is closed: after the quit",
		"tray: not shown, the tray is closed: waiting",
	} {
		if !strings.Contains(logs.String(), want) {
			t.Errorf("log %q, want %q", logs.String(), want)
		}
	}
}

func TestTrayClickWhileModal(t *testing.T) {
	t.Parallel()

	clicked := &tray{opts: Options{Log: testutil.Log(t)}, ui: &fakeUI{}, modal: true}

	if r, ok := clicked.handle(wmTray, 0, wmLButtonUp); r != 0 || !ok {
		t.Errorf("handle: %d, %v", r, ok)
	}
}

// Without the icon, a balloon has nowhere to show: the latest one waits
// until the icon is added, e.g. that SimConnect.dll is missing.
func TestBalloonWithoutIcon(t *testing.T) {
	t.Parallel()

	noIcon := &tray{opts: Options{Log: testutil.Log(t)}, ui: &fakeUI{}}
	noIcon.balloon(welcomeTitle, welcomeText, niifInfo)
	noIcon.balloon(problemTitle, "SimConnect.dll not found", niifError)

	want := balloonText{title: problemTitle, text: "SimConnect.dll not found", flags: niifError}
	if noIcon.pending == nil || *noIcon.pending != want {
		t.Errorf("pending %+v, want %+v", noIcon.pending, want)
	}
}

// A queued problem balloon is dropped once the problem is over, so that
// it doesn't pop up when the icon finally shows; other balloons stay.
func TestStaleProblemBalloon(t *testing.T) {
	t.Parallel()

	stale := &tray{
		opts:  Options{Feed: feed.New(feed.Outputs{}, testutil.Log(t)), Log: testutil.Log(t)},
		ui:    &fakeUI{},
		icons: map[feed.Kind]uintptr{},
		pending: &balloonText{
			title: problemTitle,
			text:  "SimConnect.dll not found",
			flags: niifError,
		},
	}

	stale.refresh() // no desktop: the icon isn't added

	if stale.pending != nil {
		t.Errorf("a problem that is over still pending: %+v", stale.pending)
	}

	welcome := balloonText{title: welcomeTitle, text: welcomeText, flags: niifInfo}
	stale.pending = &welcome
	stale.refresh()

	if stale.pending == nil || *stale.pending != welcome {
		t.Errorf("the welcome balloon was dropped: %+v", stale.pending)
	}
}

// fakeShell stands in for Shell_NotifyIcon: it records each call, and
// fails those whose operation fail holds.
type fakeShell struct {
	fail  map[uint32]bool
	calls []string
}

func (s *fakeShell) notify(operation uint32, nid *notifyIcon) bool {
	name := map[uint32]string{nimAdd: "add", nimModify: "modify", nimDelete: "delete"}[operation]
	if nid.flags&nifInfo != 0 {
		name += " balloon"
	}

	s.calls = append(s.calls, name)

	return !s.fail[operation]
}

// take returns the calls since the last take.
func (s *fakeShell) take() string {
	calls := strings.Join(s.calls, ",")
	s.calls = nil

	return calls
}

// shellTray is a tray whose Shell_NotifyIcon is shell.
func shellTray(t *testing.T, shell *fakeShell) (*tray, *testutil.Buffer) {
	t.Helper()

	l, logs := testutil.Logger()

	return newTray(&Options{Feed: feed.New(feed.Outputs{}, l), Log: l}, &fakeUI{shell: shell}), logs
}

// showIcon adds the icon, or updates it once added; when one way fails it
// tries the other, as a call that failed may have worked. Failing both
// ways is logged once, until it works again.
func TestShowIconFallback(t *testing.T) {
	t.Parallel()

	shell := &fakeShell{}
	trayIcon, logs := shellTray(t, shell)

	for _, step := range []struct {
		fail  []uint32
		want  string
		added bool
	}{
		{nil, "add", true},
		{nil, "modify", true},
		{[]uint32{nimModify}, "modify,add", true},
		{[]uint32{nimModify, nimAdd}, "modify,add", false},
		{[]uint32{nimModify, nimAdd}, "add,modify", false},
		{[]uint32{nimAdd}, "add,modify", true},
	} {
		shell.fail = map[uint32]bool{}
		for _, op := range step.fail {
			shell.fail[op] = true
		}

		trayIcon.showIcon()

		if got := shell.take(); got != step.want || trayIcon.added != step.added {
			t.Errorf("failing %v: calls %q, added %v; want %q, %v",
				step.fail, got, trayIcon.added, step.want, step.added)
		}
	}

	if got := logs.String(); strings.Count(got, "trying again") != 1 ||
		strings.Count(got, "icon shown") != 1 {
		t.Errorf("log %q", got)
	}
}

// After Explorer restarted, the icon is added anew, drawn again; a change
// of scaling redraws it at the new size.
func TestIconRedrawn(t *testing.T) {
	t.Parallel()

	shell := &fakeShell{}
	trayIcon, _ := shellTray(t, shell)

	trayIcon.refresh()
	shell.take()

	trayIcon.refresh()

	if got := shell.take(); got != "" {
		t.Errorf("unchanged, sent again: %q", got)
	}

	trayIcon.explorerRestarted()

	if got := shell.take(); got != "add" || trayIcon.iconSize == 0 ||
		trayIcon.icons[feed.Waiting] == 0 {
		t.Errorf("after Explorer restarted: calls %q, size %d", got, trayIcon.iconSize)
	}

	trayIcon.scalingMaybeChanged()

	if got := shell.take(); got != "" {
		t.Errorf("same scaling, sent again: %q", got)
	}

	size, old := trayIcon.iconSize, trayIcon.icons[feed.Waiting]
	trayIcon.iconSize = size + 1 // as drawn before a change

	trayIcon.scalingMaybeChanged()

	if got := shell.take(); got != "modify" || trayIcon.iconSize != size ||
		trayIcon.icons[feed.Waiting] == old {
		t.Errorf("scaling changed: calls %q, size %d (want %d)", got, trayIcon.iconSize, size)
	}

	trayIcon.destroyIcons()
}

var errNoIcon = errors.New("no icon")

// Icons that can't be drawn anew after a change of scaling are logged,
// and the old ones kept, at the old size, so that the next change tries
// again; nothing is sent.
func TestIconsNotRedrawn(t *testing.T) {
	t.Parallel()

	shell := &fakeShell{}
	trayIcon, logs := shellTray(t, shell)

	trayIcon.refresh()
	shell.take()

	fakeOf(trayIcon).onDraw = func(*image.NRGBA) (uintptr, error) { return 0, errNoIcon }
	trayIcon.iconSize = -1 // as drawn before a change

	trayIcon.scalingMaybeChanged()

	if got := shell.take(); got != "" || trayIcon.iconSize != -1 {
		t.Errorf("calls %q, size %d", got, trayIcon.iconSize)
	}

	if got := logs.String(); !strings.Contains(got, "tray: icons: no icon") {
		t.Errorf("log %q", got)
	}
}

// TaskbarCreated, Explorer restarted, draws the icons anew and adds the
// icon again.
func TestTaskbarCreated(t *testing.T) {
	t.Parallel()

	shell := &fakeShell{}
	trayIcon, _ := shellTray(t, shell)

	var drawn int

	fakeOf(trayIcon).onDraw = func(*image.NRGBA) (uintptr, error) {
		drawn++

		return uintptr(drawn), nil // a handle never destroyed here
	}

	trayIcon.refresh()
	shell.take()

	const taskbarCreated = 0xC123

	trayIcon.taskbarCreated = taskbarCreated

	if r, ok := trayIcon.handle(taskbarCreated, 0, 0); r != 0 || !ok {
		t.Errorf("handle: %d, %v", r, ok)
	}

	if got := shell.take(); got != "add" || drawn != len(kinds()) {
		t.Errorf("calls %q, %d icons drawn", got, drawn)
	}
}

// A balloon that failed while the icon is there is tried again at the next
// refresh, without a change of state, up to maxBalloonRetries times, and
// then counts as gone, logged.
func TestBalloonRetried(t *testing.T) {
	t.Parallel()

	shell := &fakeShell{}
	trayIcon, logs := shellTray(t, shell)

	trayIcon.refresh()
	shell.take()

	shell.fail = map[uint32]bool{nimModify: true}

	trayIcon.balloon(welcomeTitle, welcomeText, niifInfo)

	if got := shell.take(); got != "modify balloon" || trayIcon.pending == nil {
		t.Fatalf("calls %q, pending %+v", got, trayIcon.pending)
	}

	shell.fail = nil

	trayIcon.refresh()

	if got := shell.take(); got != "modify balloon" || trayIcon.pending != nil {
		t.Errorf("not tried again: calls %q, pending %+v", got, trayIcon.pending)
	}

	trayIcon.refresh()

	if got := shell.take(); got != "" {
		t.Errorf("shown twice: %q", got)
	}

	// One that keeps failing.
	shell.fail = map[uint32]bool{nimModify: true}

	trayIcon.balloon(welcomeTitle, welcomeText, niifInfo)

	for range maxBalloonRetries + 2 {
		trayIcon.refresh()
	}

	want := strings.Repeat(",modify balloon", maxBalloonRetries+1)[1:]
	if got := shell.take(); got != want || trayIcon.pending != nil {
		t.Errorf("kept failing: calls %q, want %q, pending %+v", got, want, trayIcon.pending)
	}

	if got := logs.String(); strings.Count(got, "giving up") != 1 {
		t.Errorf("log %q", got)
	}
}

// The balloon saying to restart MSFS still shows after another one gave
// up: it waits for none to be pending, and it is said once only.
func TestRestartAfterBalloonGaveUp(t *testing.T) {
	t.Parallel()

	shell := &fakeShell{}
	trayIcon, _ := shellTray(t, shell)

	var installed atomic.Bool

	installed.Store(true)

	trayIcon.opts.PluginInstalled = func() bool { return installed.Swap(false) }

	trayIcon.refresh()
	shell.take()

	shell.fail = map[uint32]bool{nimModify: true}

	trayIcon.balloon(welcomeTitle, welcomeText, niifInfo)

	for range maxBalloonRetries + 1 {
		trayIcon.tick()
	}

	if trayIcon.pending != nil || !trayIcon.restartDue {
		t.Fatalf("pending %+v, restart due %v", trayIcon.pending, trayIcon.restartDue)
	}

	shell.fail = nil
	shell.take()

	trayIcon.shownAt = time.Now().Add(-balloonGap)
	trayIcon.tick()

	title := trayIcon.nid.infoTitle
	if got := shell.take(); got != "modify balloon" || title != restartTitle {
		t.Errorf("calls %q, balloon %q", got, title)
	}
}

// A problem's balloon is taken back once the problem is over, so that
// Windows, holding it e.g. during a full-screen game, doesn't show it
// late; once only, and not after another balloon replaced it.
func TestProblemBalloonTakenBack(t *testing.T) {
	t.Parallel()

	trayIcon, _ := shellTray(t, &fakeShell{})

	var infos []string

	fakeOf(trayIcon).onNotify = func(_ uint32, nid *notifyIcon) bool {
		if nid.flags&nifInfo != 0 {
			infos = append(infos, nid.info)
		}

		return true
	}

	trayIcon.refresh()
	trayIcon.balloon(problemTitle, "SimConnect.dll not found", niifError)
	trayIcon.refresh() // the feed waits: the problem is over
	trayIcon.refresh()

	if want := []string{"SimConnect.dll not found", ""}; !slices.Equal(infos, want) {
		t.Errorf("balloons %q, want %q", infos, want)
	}

	infos = nil

	trayIcon.balloon(problemTitle, "SimConnect.dll not found", niifError)
	trayIcon.balloon(welcomeTitle, welcomeText, niifInfo)
	trayIcon.refresh()

	if want := []string{"SimConnect.dll not found", welcomeText}; !slices.Equal(infos, want) {
		t.Errorf("replaced: balloons %q, want %q", infos, want)
	}
}

// A problem is over once the feed no longer fails with it.
func TestStale(t *testing.T) {
	t.Parallel()

	const problem = "SimConnect.dll not found"

	for _, tc := range []struct {
		st   feed.Status
		want bool
	}{
		{feed.Status{Kind: feed.Failed, Err: problem}, false},
		{feed.Status{Kind: feed.Failed, Err: "another"}, true},
		{feed.Status{Kind: feed.Waiting}, true},
	} {
		if got := stale(tc.st, problem); got != tc.want {
			t.Errorf("%+v: %v, want %v", tc.st, got, tc.want)
		}
	}
}

// A balloon still pending when Explorer restarts gets its retries anew
// once the icon is back.
func TestBalloonRetriedAfterExplorerRestart(t *testing.T) {
	t.Parallel()

	shell := &fakeShell{}
	trayIcon, _ := shellTray(t, shell)

	trayIcon.refresh()

	shell.fail = map[uint32]bool{nimModify: true}

	trayIcon.balloon(welcomeTitle, welcomeText, niifInfo)

	for range maxBalloonRetries {
		trayIcon.refresh()
	}

	if trayIcon.pending == nil || trayIcon.retried != maxBalloonRetries {
		t.Fatalf("pending %+v, retried %d", trayIcon.pending, trayIcon.retried)
	}

	shell.fail = nil
	shell.take()

	trayIcon.explorerRestarted()

	if got := shell.take(); got != "add,modify balloon" || trayIcon.pending != nil {
		t.Errorf("calls %q, pending %+v", got, trayIcon.pending)
	}
}

// The cap holds also while the tooltip changes every second, as while
// sending, which updates the icon each time.
func TestBalloonRetriedWhileSending(t *testing.T) {
	t.Parallel()

	shell := &fakeShell{}
	trayIcon, _ := shellTray(t, shell)

	trayIcon.refresh()

	shell.fail = map[uint32]bool{nimModify: true}

	trayIcon.balloon(welcomeTitle, welcomeText, niifInfo)

	for range maxBalloonRetries + 2 {
		trayIcon.shownTip = "an older status"
		trayIcon.refresh()
	}

	if got := strings.Count(shell.take(), "modify balloon"); got != maxBalloonRetries+1 {
		t.Errorf("balloon sent %d times, want %d", got, maxBalloonRetries+1)
	}
}

// A plugin installed while MSFS runs makes a tick say to restart MSFS,
// once, without taking another balloon's place: not within balloonGap of
// the last one shown, nor while one waits for the icon or there is a
// problem.
func TestPluginInstalledBalloon(t *testing.T) {
	t.Parallel()

	shell := &fakeShell{}
	trayIcon, _ := shellTray(t, shell)

	var installed atomic.Bool

	installed.Store(true)

	trayIcon.opts.PluginInstalled = func() bool { return installed.Swap(false) }

	trayIcon.refresh()
	trayIcon.balloon(welcomeTitle, welcomeText, niifInfo)
	shell.take()

	trayIcon.tick()

	// Not even asked yet, so that it is told later.
	if got := shell.take(); got != "" || !installed.Load() {
		t.Fatalf("the welcome replaced at once: calls %q", got)
	}

	waiting := balloonText{title: problemTitle, text: "SimConnect.dll not found", flags: niifError}
	trayIcon.pending, trayIcon.shownAt = &waiting, time.Now().Add(-balloonGap)
	trayIcon.sayRestart()

	if got := shell.take(); got != "" || trayIcon.pending == nil || *trayIcon.pending != waiting ||
		!trayIcon.restartDue {
		t.Fatalf("a balloon waiting replaced: calls %q, pending %+v", got, trayIcon.pending)
	}

	trayIcon.pending = nil
	trayIcon.status.last = feed.Failed
	trayIcon.sayRestart()

	if got := shell.take(); got != "" {
		t.Fatalf("said during a problem: %q", got)
	}

	trayIcon.status.last = feed.Waiting
	trayIcon.sayRestart()

	title := trayIcon.nid.infoTitle
	if got := shell.take(); got != "modify balloon" || title != restartTitle ||
		trayIcon.restartDue {
		t.Fatalf("calls %q, balloon %q", got, title)
	}

	trayIcon.shownAt = time.Now().Add(-balloonGap)
	trayIcon.tick()

	if got := shell.take(); got != "" {
		t.Errorf("said twice: %q", got)
	}
}

// Why the routes aren't served shows once, but not while a balloon waits
// for the icon.
func TestRoutesProblemBalloon(t *testing.T) {
	t.Parallel()

	shell := &fakeShell{}
	trayIcon, _ := shellTray(t, shell)

	var problem atomic.Pointer[string]

	text := "Another program uses port 49080."
	problem.Store(&text)

	trayIcon.opts.RoutesProblem = func() string {
		if p := problem.Swap(nil); p != nil {
			return *p
		}

		return ""
	}

	trayIcon.refresh()
	shell.take()

	waiting := balloonText{title: problemTitle, text: "SimConnect.dll not found", flags: niifError}
	trayIcon.pending = &waiting
	trayIcon.sayRoutesProblem()

	if got := shell.take(); got != "" || problem.Load() == nil {
		t.Fatalf("a balloon waiting replaced: calls %q", got)
	}

	trayIcon.pending = nil
	trayIcon.sayRoutesProblem()

	title := trayIcon.nid.infoTitle
	if got := shell.take(); got != "modify balloon" || title != routesProblemTitle ||
		trayIcon.nid.infoFlags != niifWarning {
		t.Fatalf("calls %q, balloon %q", got, title)
	}

	trayIcon.sayRoutesProblem()

	if got := shell.take(); got != "" {
		t.Errorf("said twice: %q", got)
	}
}

// A tick shows one balloon at most, and not within balloonGap of the
// last: a warning and the routes' problem, each told once, show one after
// the other, the second held until the first was there long enough,
// neither in the other's place.
func TestTickOneBalloon(t *testing.T) {
	t.Parallel()

	shell := &fakeShell{}
	trayIcon, _ := shellTray(t, shell)

	// once returns text the first time it is asked, "" after.
	once := func(text string) func() string {
		var told atomic.Bool

		return func() string {
			if told.Swap(true) {
				return ""
			}

			return text
		}
	}

	trayIcon.opts.Warning = once("The GTN's flight plan was made by another user.")
	trayIcon.opts.RoutesProblem = once("Another program uses port 49080.")

	trayIcon.refresh()
	shell.take()

	for _, want := range []string{warningTitle, routesProblemTitle, ""} {
		trayIcon.tick()

		got, title := shell.take(), trayIcon.nid.infoTitle

		switch {
		case want == "" && got != "":
			t.Errorf("a third balloon: %q", got)
		case want != "" && (got != "modify balloon" || title != want):
			t.Errorf("calls %q, balloon %q, want %q", got, title, want)
		}

		trayIcon.tick()

		if got := shell.take(); got != "" {
			t.Errorf("after %q, within the gap: %q", want, got)
		}

		trayIcon.shownAt = trayIcon.shownAt.Add(-balloonGap)
	}
}

// The tray greets with what the updates tell, else with the welcome;
// not when MSFS started it, nor before a problem balloon.
func TestGreet(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		name, notice, want string
		auto, failed       bool
	}{
		{"welcome", "", welcomeTitle, false, false},
		{"notice", "Updated to v1.1.0 (Releases).", updatesTitle, false, false},
		{"started by MSFS", "", "", true, false},
		{"problem", "", "", false, true},
	} {
		greeted, _ := shellTray(t, &fakeShell{})
		greeted.opts.Auto = tc.auto
		greeted.opts.Notice = func() string { return tc.notice }

		greeted.refresh()

		if tc.failed {
			greeted.status.last = feed.Failed
		}

		greeted.greet()

		if got := greeted.nid.infoTitle; got != tc.want {
			t.Errorf("%s: balloon %q, want %q", tc.name, got, tc.want)
		}
	}
}

// As Windows ends the session, the tray lets it, and once it ends calls
// SessionEnd, leaves the icon to Windows and quits; a session that goes
// on changes nothing.
func TestTraySessionEnd(t *testing.T) {
	t.Parallel()

	ending, screen, logs := fakeTray(t)

	var ended int

	ending.opts.SessionEnd = func() { ended++ }

	if r, ok := ending.handle(win.WMQueryEndSession, 0, 0); r != 1 || !ok {
		t.Errorf("WM_QUERYENDSESSION: %d, %v, want 1 (the session may end)", r, ok)
	}

	ending.handle(win.WMEndSession, 0, 0) // the session goes on

	if ended != 0 || ending.quitting || screen.quits != 0 {
		t.Errorf("a session that goes on: ended %d, quitting %v", ended, ending.quitting)
	}

	ending.handle(win.WMEndSession, 1, 0)

	if ended != 1 || !ending.ending || !ending.quitting || screen.quits != 1 {
		t.Errorf("ended %d, ending %v, quitting %v, quit %d times",
			ended, ending.ending, ending.quitting, screen.quits)
	}

	screen.shell.take()
	ending.destroy()

	if got := screen.shell.take(); got != "" {
		t.Errorf("the icon not left to Windows: %q", got)
	}

	if !strings.Contains(logs.String(), "tray: Windows is ending the session") {
		t.Errorf("log %q", logs)
	}
}

// The welcome says to restart MSFS too when the plugin was installed
// already, and only then.
func TestWelcomeWithRestart(t *testing.T) {
	t.Parallel()

	installed := true
	trayIcon := &tray{ui: &fakeUI{}, opts: Options{PluginInstalled: func() bool {
		was := installed
		installed = false

		return was
	}}}

	first := trayIcon.welcome()
	second := trayIcon.welcome()

	if first != welcomeRestartText || second != welcomeText {
		t.Errorf("welcome %q, then %q", first, second)
	}
}

// With Start with MSFS ticked, the welcome doesn't say to tick it; with
// the entry set up differently, it does.
func TestWelcomeStartsWithMSFS(t *testing.T) {
	t.Parallel()

	installs := exexml.Installs{filepath.Join(t.TempDir(), "exe.xml")}
	// Absolute here, as on Windows.
	exe := filepath.Join(t.TempDir(), "SkyDemonConnect.exe")
	saved := true
	trayIcon := &tray{ui: &fakeUI{}, opts: Options{
		ExePath: exe, msfs: installs, OptionsSaved: func() bool { return saved },
	}}

	if got := trayIcon.welcome(); got != welcomeText {
		t.Errorf("no entry: %q", got)
	}

	_, err := installs.Set(true, exe, nil)
	if err != nil {
		t.Fatal(err)
	}

	if got := trayIcon.welcome(); got != welcomeStartsText {
		t.Errorf("ticked: %q", got)
	}

	saved = false

	if got := trayIcon.welcome(); got != welcomeText {
		t.Errorf("options not saved: %q", got)
	}
}

// A box closed as the tray quits, e.g. with MSFS, changes nothing and
// tells nothing.
func TestChangeSettingQuitting(t *testing.T) {
	t.Parallel()

	var clicked *tray

	clicked = &tray{
		opts: Options{Log: testutil.Log(t)},
		ui: &fakeUI{
			onBox: func(text string, _ bool) { t.Error(text) },
			onInput: func(*Ask) (string, bool, error) {
				clicked.quitting = true

				return "", false, errNoBrowser
			},
		},
		settings: []Setting{{
			Text: "Send to a tablet…", Ask: &Ask{Title: "Tablet"},
			Change: func(string) (string, error) {
				t.Error("changed")

				return "", nil
			},
		}},
	}

	clicked.command(idSettings)

	if clicked.pending != nil {
		t.Errorf("balloon %+v", clicked.pending)
	}
}

// What the updates tell shows in a balloon of its own once none waits,
// and the Updates submenu's items change as Settings' do, telling in a
// balloon of their own.
func TestUpdatesNotice(t *testing.T) {
	t.Parallel()

	shell := &fakeShell{}
	trayIcon, _ := shellTray(t, shell)

	notices := []string{"Updated to v1.1.0 (Releases).", ""}
	trayIcon.opts.Notice = func() string {
		n := notices[0]
		notices = notices[1:]

		return n
	}

	trayIcon.refresh()
	shell.take()

	waiting := balloonText{title: problemTitle, text: "SimConnect.dll not found", flags: niifError}
	trayIcon.pending = &waiting
	trayIcon.sayNotice()

	if len(notices) != 2 || *trayIcon.pending != waiting {
		t.Fatalf("asked while a balloon waits: %q", notices)
	}

	trayIcon.pending = nil
	trayIcon.sayNotice()

	title := trayIcon.nid.infoTitle
	if got := shell.take(); got != "modify balloon" || title != updatesTitle {
		t.Errorf("calls %q, balloon %q", got, title)
	}

	trayIcon.sayNotice()

	if got := shell.take(); got != "" {
		t.Errorf("said again: %q", got)
	}

	var changed []string

	trayIcon.updates = []Setting{
		{Text: "Releases", Radio: true, Change: func(string) (string, error) {
			changed = append(changed, "releases")

			return "Updates: Releases.", nil
		}},
	}

	trayIcon.command(idUpdates)

	if got := trayIcon.pending; !slices.Equal(changed, []string{"releases"}) ||
		(got != nil && got.title != updatesTitle) {
		t.Errorf("changed %q, pending %+v", changed, got)
	}
}

// An update due quits the tray, but not while a box or the menu is open.
func TestInstallDue(t *testing.T) {
	t.Parallel()

	quitting, screen, logs := fakeTray(t)

	asked := 0
	quitting.opts.UpdateDue = func() bool {
		asked++

		return true
	}

	quitting.modal = true
	quitting.tick()

	if asked != 0 || quitting.quitting {
		t.Fatalf("asked %d times with a box open", asked)
	}

	quitting.modal = false
	quitting.tick()

	if asked != 1 || !quitting.quitting || screen.quits != 1 ||
		!strings.Contains(logs.String(), "tray: quitting to install an update") {
		t.Errorf("asked %d, quits %d, log %q", asked, screen.quits, logs)
	}

	quitting.tick()

	if asked != 1 {
		t.Errorf("asked again while quitting")
	}
}

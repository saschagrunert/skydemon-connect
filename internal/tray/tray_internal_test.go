package tray

import (
	"errors"
	"fmt"
	"image"
	"slices"
	"strconv"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/balloon"
	"github.com/saschagrunert/skydemon-connect/internal/feed"
	"github.com/saschagrunert/skydemon-connect/internal/testutil"
	"github.com/saschagrunert/skydemon-connect/internal/win"
)

// Settings… opens the settings window, made anew each time; once OK took
// it, Apply tells what it did in a balloon, or why it couldn't in a box,
// and Cancel changes nothing. A window that doesn't open is told.
func TestOpenSettings(t *testing.T) {
	t.Parallel()

	var (
		shown   []string
		made    int
		applied []string
		ok      = true
		openErr error
		told    = Told{Title: SettingsTitle, Text: "Saved: traffic off."}
	)

	l, logs := testutil.Logger()

	screen := &fakeUI{}
	clicked := &tray{
		opts: Options{Log: l, Settings: func() *SettingsWindow {
			made++

			return &SettingsWindow{
				Form: &win.Form{Title: SettingsTitle},
				Apply: func(f *win.Form) Told {
					applied = append(applied, f.Title)

					return told
				},
			}
		}},
		ui: screen,
	}
	screen.onBox = func(text string, isErr bool) {
		shown = append(shown, fmt.Sprintf("%s %v", text, isErr))
	}
	screen.onForm = func(f *win.Form) (bool, error) {
		if f.Title != SettingsTitle {
			t.Errorf("form %+v", f)
		}

		return ok, openErr
	}

	clicked.command(idSettings)

	if got := clicked.pending; got == nil || got.title != told.Title || got.text != told.Text {
		t.Errorf("balloon %+v", got)
	}

	clicked.pending, ok = nil, false

	clicked.command(idSettings)

	ok, told = true, Told{Title: "", Text: "Couldn't save the settings."}

	clicked.command(idSettings)

	told = Told{Title: "", Text: "Starts with MSFS, from Downloads.", Warns: true}

	clicked.command(idSettings)

	if got := screen.warnings; !slices.Equal(got, []string{told.Text}) {
		t.Errorf("warned %q", got)
	}

	told = Told{Title: "", Text: "Saved: many things.", Info: true}

	clicked.command(idSettings)

	told = Told{Title: SettingsTitle, Text: ""}

	clicked.command(idSettings)

	openErr = errNoBrowser

	clicked.command(idSettings)

	if made != 7 || len(applied) != 5 || clicked.pending != nil {
		t.Errorf("made %d, applied %d, balloon %+v", made, len(applied), clicked.pending)
	}

	want := []string{
		"Couldn't save the settings. true", "Saved: many things. false",
		"Couldn't open the settings: no browser true",
	}
	if !slices.Equal(shown, want) {
		t.Errorf("shown %q, want %q", shown, want)
	}

	if want := "tray: settings: no browser\n"; !strings.HasSuffix(logs.String(), want) {
		t.Errorf("log %q, want %q", logs, want)
	}

	// Without a settings window, nothing opens.
	(&tray{ui: &fakeUI{}}).command(idSettings)
}

// A change of the settings that waits for the next start asks whether to
// restart now, in the box that tells it, an error or a warning in a box before, with
// No the default; Yes has the app start again and quits the tray. Not as
// the tray quits meanwhile, and without Options.Restart it isn't asked.
func TestOpenSettingsRestart(t *testing.T) {
	t.Parallel()

	const text = "From the next start of SkyDemonConnect: SkyDemon routes on."

	balloonTold := Told{Title: SettingsTitle, Text: text, Restart: true}
	asked := text + "\n\n" + restartNowText

	for _, tc := range []struct {
		name           string
		told           Told
		yes, ends, off bool
		boxes          []string
		restarts       int
	}{
		{"yes", balloonTold, true, false, false, []string{asked}, 1},
		{"no", balloonTold, false, false, false, []string{asked}, 0},
		{
			"long",
			Told{Text: text, Info: true, Restart: true},
			true, false, false,
			[]string{asked},
			1,
		},
		{
			"with an error",
			Told{Text: "Couldn't save the key.", Restart: true},
			true, false, false,
			[]string{"error: Couldn't save the key.", restartNowText},
			1,
		},
		{
			"with a warning",
			Told{Text: "From Downloads.", Warns: true, Restart: true},
			true, false, false,
			[]string{restartNowText},
			1,
		},
		{"quits meanwhile", balloonTold, true, true, false, []string{asked}, 0},
		{"can't restart", balloonTold, true, false, true, nil, 0},
		{"live", Told{Title: SettingsTitle, Text: text}, true, false, false, nil, 0},
	} {
		asking, screen, logs := fakeTray(t)
		restarts := 0

		var boxes []string

		if !tc.off {
			asking.opts.Restart = func() {
				restarts++

				if asking.quitting {
					t.Errorf("%s: quit before the app knows to start again", tc.name)
				}
			}
		}

		asking.opts.Settings = func() *SettingsWindow {
			return &SettingsWindow{
				Form: &win.Form{}, Apply: func(*win.Form) Told { return tc.told },
			}
		}
		screen.onForm = func(*win.Form) (bool, error) { return true, nil }
		screen.onBox = func(text string, isErr bool) {
			if isErr {
				text = "error: " + text
			}

			boxes = append(boxes, text)
		}
		screen.onConfirm = func(text string) bool {
			boxes = append(boxes, text)

			if !asking.modal {
				t.Errorf("%s: a click on the icon would open the menu", tc.name)
			}

			if tc.ends {
				asking.quit()
			}

			return tc.yes
		}

		asking.command(idSettings)

		quits := restarts
		if tc.ends {
			quits = 1
		}

		if !slices.Equal(boxes, tc.boxes) || restarts != tc.restarts || screen.quits != quits ||
			screen.noFirst != min(len(tc.boxes), 1) || asking.modal ||
			(asking.pending != nil) != (tc.boxes == nil) ||
			strings.Contains(logs.String(), "tray: quitting to start again") != (restarts > 0) ||
			tc.told.Warns != slices.Equal(screen.warnings, []string{tc.told.Text}) {
			t.Errorf("%s: boxes %q, restarts %d, quits %d, balloon %+v; log:\n%s", tc.name, boxes,
				restarts, screen.quits, asking.pending, logs)
		}
	}
}

// Check for updates now runs the check and tells what it says in a
// balloon of the updates; greyed out, a click does nothing.
func TestCheckUpdates(t *testing.T) {
	t.Parallel()

	checks := 0
	clicked := &tray{
		opts: Options{Log: testutil.Log(t), Feed: feed.New(feed.Outputs{}, testutil.Log(t))},
		ui:   &fakeUI{onTrack: func() int { return idCheck }},
	}
	clicked.opts.CheckUpdates = func() Command {
		return Command{Run: func() string {
			checks++

			return "Checking now."
		}, Off: ""}
	}

	clicked.showMenu()

	if got := clicked.pending; checks != 1 || got == nil || got.title != UpdatesTitle ||
		got.text != "Checking now." {
		t.Errorf("checks %d, balloon %+v", checks, got)
	}

	clicked.pending = nil
	clicked.opts.CheckUpdates = func() Command {
		return Command{Run: func() string {
			checks++

			return ""
		}, Off: "development build"}
	}

	clicked.showMenu()

	if checks != 1 || clicked.pending != nil {
		t.Errorf("greyed out: checks %d, balloon %+v", checks, clicked.pending)
	}
}

// A route's item of File on VATSIM, Plan in SimBrief or Route for the
// avionics hands its number on, the plain items 0, for the route handed
// out; the menu asks for the routes each time it opens.
func TestCommandRoutes(t *testing.T) {
	t.Parallel()

	var (
		filed, planned []int
		asked          int
		shownMenu      []menuItem
	)

	pick := idSimBriefRoute + 2
	clicked := &tray{
		opts: Options{
			Log:  testutil.Log(t),
			Feed: feed.New(feed.Outputs{}, testutil.Log(t)),
			VATSIM: func(route int, revision string, _ func(string, bool)) {
				if (route == 0 && revision != "") || (route != 0 && revision != "save") {
					t.Errorf("route %d, revision %q", route, revision)
				}

				filed = append(filed, route)
			},
			SimBrief: func(route int, revision string, _ func(string, bool)) {
				if (route == 0 && revision != "") || (route != 0 && revision != "save") {
					t.Errorf("route %d, revision %q", route, revision)
				}

				planned = append(planned, route)
			},
			FormRoutes: func() ([]FormRoute, string) {
				asked++

				return []FormRoute{{Number: 1, Now: true}, {Number: 2}}, "save"
			},
		},
		ui: &fakeUI{onMenu: func(items []menuItem) int {
			shownMenu = items

			return pick
		}},
	}

	clicked.showMenu()

	if asked != 1 || !slices.Equal(planned, []int{2}) || len(filed) != 0 ||
		!slices.ContainsFunc(shownMenu, func(m menuItem) bool {
			return m.text == simbriefRoutesText && m.sub != nil && len(m.sub.items) == 2
		}) {
		t.Errorf("asked %d, planned %v, filed %v, menu %+v", asked, planned, filed, shownMenu)
	}

	pick = idVATSIMRoute + 1

	clicked.showMenu()
	clicked.command(idVATSIM)
	clicked.command(idSimBrief)

	if !slices.Equal(filed, []int{1, 0}) || !slices.Equal(planned, []int{2, 0}) {
		t.Errorf("filed %v, planned %v", filed, planned)
	}

	// Route for the avionics, the submenu there only where it can.
	hasUse := func() bool {
		return slices.ContainsFunc(shownMenu, func(m menuItem) bool {
			return m.text == useRoutesText && m.sub != nil
		})
	}

	var used []int

	pick = idUseRoute + 2

	clicked.showMenu()

	if hasUse() {
		t.Errorf("without it: menu %+v", shownMenu)
	}

	clicked.opts.UseRoute = func(route int, revision string, _ func(string, bool)) {
		if revision != "save" {
			t.Errorf("route %d, revision %q", route, revision)
		}

		used = append(used, route)
	}

	clicked.showMenu()

	if !hasUse() || !slices.Equal(used, []int{2}) || len(filed) != 2 || len(planned) != 2 {
		t.Errorf("used %v, filed %v, planned %v, menu %+v", used, filed, planned, shownMenu)
	}

	// Without the forms, nothing.
	clicked.opts.VATSIM, clicked.opts.SimBrief = nil, nil
	pick = idVATSIMRoute + 1

	clicked.showMenu()

	pick = idSimBriefRoute + 1

	clicked.showMenu()

	if len(filed) != 2 || len(planned) != 2 {
		t.Errorf("off: filed %v, planned %v", filed, planned)
	}
}

// Copy ICAO flight plan hands its route on as File on VATSIM does, with the
// revision the menu showed, and the tray's report; without, nothing
// happens.
func TestCommandCopyPlan(t *testing.T) {
	t.Parallel()

	var copied []string

	clicked := &tray{
		opts: Options{
			Log:  testutil.Log(t),
			Feed: feed.New(feed.Outputs{}, testutil.Log(t)),
			CopyPlan: func(route int, revision string, report func(string, bool)) {
				copied = append(copied, strconv.Itoa(route)+revision)

				report("copied", false)
			},
			FormRoutes: func() ([]FormRoute, string) {
				return []FormRoute{{Number: 1, Now: true}, {Number: 2}}, "save"
			},
		},
		notes: make(chan note, 8),
		ui:    &fakeUI{onMenu: func([]menuItem) int { return idCopyRoute + 2 }},
	}
	clicked.window.Store(fakeHWND)

	clicked.showMenu()
	clicked.command(idCopyPlan)

	clicked.opts.CopyPlan = nil

	clicked.showMenu()
	clicked.command(idCopyPlan)

	if !slices.Equal(copied, []string{"2save", "0"}) {
		t.Errorf("copied %q", copied)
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
// route for MSFS hand the click on, each its own, with the tray's report,
// whose notes wait for the tray's thread; without, nothing happens. A log
// that doesn't open is told.
func TestCommandVATSIM(t *testing.T) {
	t.Parallel()

	var (
		filed, planned  int
		imported, saved int
		helped, looked  int
		shown           []string
		opened          []string
	)

	clicked := &tray{
		opts: Options{
			Log: testutil.Log(t),
			VATSIM: func(_ int, _ string, report func(string, bool)) {
				filed++

				report("filed", true)
			},
			SimBrief: func(_ int, _ string, report func(string, bool)) {
				planned++

				report("planned", false)
			},
			LogPath: `C:\x.log`,
			Import: func(
				report func(string, bool), warn func(string), ask func(string, func(bool, bool)),
			) {
				imported++

				if ask == nil {
					t.Error("import without ask")
				}

				report("saved", false)
				warn("Check it is the plan you want")
			},
			MSFSPlan: func(_ func(string, bool), reportSaved func(string, string)) {
				saved++

				reportSaved("saved for MSFS", `C:\Plans`)
			},
			Planner: func(report func(string, bool)) { report("no route", true) },
			Report: func(_ func(string, bool), reportSaved func(string, string)) {
				reportSaved("saved the report", `C:\Reports`)
			},
			Help: func(func(string, bool)) { helped++ },
			Window: func(report func(string, bool)) {
				looked++

				report("port in use", true)
			},
		},
		notes: make(chan note, 9),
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
	clicked.command(idPlanner)
	clicked.command(idReport)
	clicked.command(idLog)
	clicked.command(idHelp)
	clicked.command(idWindow)

	clicked.opts.Help, clicked.opts.Window = nil, nil
	clicked.command(idHelp)
	clicked.command(idWindow)

	clicked.opts.VATSIM, clicked.opts.SimBrief, clicked.opts.Import = nil, nil, nil
	clicked.opts.MSFSPlan, clicked.opts.Planner, clicked.opts.Report = nil, nil, nil
	clicked.command(idVATSIM)
	clicked.command(idSimBrief)
	clicked.command(idImport)
	clicked.command(idMSFSPlan)
	clicked.command(idPlanner)
	clicked.command(idReport)

	if filed != 1 || planned != 2 || imported != 1 || saved != 1 || helped != 1 ||
		looked != 1 ||
		!slices.Equal(opened, []string{`C:\x.log`}) ||
		!slices.Equal(shown, []string{`Couldn't open the log C:\x.log.`}) {
		t.Errorf("filed %d, planned %d, imported %d, saved %d, helped %d, looked %d, "+
			"opened %q, shown %q", filed, planned, imported, saved, helped, looked, opened, shown)
	}

	for _, want := range []note{
		{text: "filed", isErr: true},
		{text: "planned"},
		{text: "planned"},
		{text: "saved"},
		{text: "Check it is the plan you want", warns: true},
		{text: "saved for MSFS", folder: `C:\Plans`},
		{text: "no route", isErr: true},
		{text: "saved the report", folder: `C:\Reports`},
		{text: "port in use", isErr: true},
	} {
		select {
		case n := <-clicked.notes:
			if n.text != want.text || n.isErr != want.isErr || n.warns != want.warns ||
				n.folder != want.folder ||
				n.answer != nil {
				t.Errorf("note %+v, want %+v", n, want)
			}
		default:
			t.Errorf("no note, want %+v", want)
		}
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
	warnings    []string
	posted      []uint32
	quits       int
	menusEnded  int
	// noFirst counts the questions asked with No the default, see
	// confirmNo.
	noFirst int
	drawn   uintptr
	// during runs once, while the next box is open.
	during func()
	// postFails: posting fails.
	postFails bool
	shell     *fakeShell
	onNotify  func(operation uint32, icon *notifyIcon) bool
	onBox     func(text string, isErr bool)
	onConfirm func(text string) bool
	onForm    func(f *win.Form) (bool, error)
	onTrack   func() int
	onDraw    func(img *image.NRGBA) (uintptr, error)
	onOpen    func(path string) error
	// onMenu, if set, is onTrack of the menu's items.
	onMenu func(items []menuItem) int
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

func (f *fakeUI) menu(items []menuItem) int {
	switch {
	case f.onMenu != nil:
		return f.onMenu(items)
	case f.onTrack != nil:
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

func (f *fakeUI) warning(text string) { f.warnings = append(f.warnings, text) }

func (f *fakeUI) confirm(text string) bool {
	if f.onConfirm != nil {
		return f.onConfirm(text)
	}

	f.infos = append(f.infos, text)

	return false
}

// confirmNo is confirm, counted in noFirst.
func (f *fakeUI) confirmNo(text string) bool {
	f.noFirst++

	return f.confirm(text)
}

func (f *fakeUI) form(form *win.Form) (bool, error) {
	if f.onForm != nil {
		return f.onForm(form)
	}

	return false, nil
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

	// One that starts with a warning in a box of its own kind; dropped,
	// it is a line of the log.
	reported.warn("check\n\nsaved")
	reported.warn("check\n\nagain")
	reported.showNote()

	if !slices.Equal(screen.warnings, []string{"check\n\nsaved"}) ||
		!strings.Contains(out.String(), "another note waits: check again\n") {
		t.Errorf("warnings %q, log %s", screen.warnings, out)
	}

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
	if want := slices.Repeat([]uint32{wmNote}, 10); !slices.Equal(screen.posted, want) {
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

// A file saved, e.g. Save route for MSFS's flight plan, is told in a box
// that offers to open its folder: Yes opens it, a folder that doesn't
// open is told, No opens nothing.
func TestReportSaved(t *testing.T) {
	t.Parallel()

	reported, screen, _ := fakeTray(t)

	var (
		asked, opened []string
		yes           = true
		openErr       error
	)

	screen.onConfirm = func(text string) bool {
		asked = append(asked, text)

		return yes
	}
	screen.onOpen = func(path string) error {
		opened = append(opened, path)

		return openErr
	}

	reported.reportSaved("Saved a.pln in C:\\Plans.", `C:\Plans`)
	reported.showNote()

	yes = false

	reported.reportSaved("Saved b.pln in C:\\Plans.", `C:\Plans`)
	reported.showNote()

	yes, openErr = true, errNoBrowser

	reported.reportSaved("Saved c.pln in D:\\Plans.", `D:\Plans`)
	reported.showNote()

	want := []string{
		"Saved a.pln in C:\\Plans.\n\n" + openFolderText,
		"Saved b.pln in C:\\Plans.\n\n" + openFolderText,
		"Saved c.pln in D:\\Plans.\n\n" + openFolderText,
	}
	if !slices.Equal(asked, want) || !slices.Equal(opened, []string{`C:\Plans`, `D:\Plans`}) ||
		!slices.Equal(screen.errs, []string{`Couldn't open the folder D:\Plans.`}) ||
		reported.modal || screen.noFirst != 0 {
		t.Errorf("asked %q, opened %q, errors %q, modal %v", asked, opened, screen.errs,
			reported.modal)
	}
}

// A question, e.g. Import latest SimBrief plan's whether to replace the
// pilot's changes, is asked in a box with Yes and No, No the default, and
// the reply goes to its answer once, on the tray's thread: No for a box
// closed, held while another is open, then asked. One never asked is
// answered no: one dropped as another waits, one replaced while held, one
// the window wasn't told of, one as the tray quits or is closed.
func TestReportAsk(t *testing.T) {
	t.Parallel()

	reported, screen, out := fakeTray(t)

	var (
		asked   []string
		answers []string
		yes     = true
	)

	screen.onConfirm = func(text string) bool {
		asked = append(asked, text)

		return yes
	}

	// Each answer as "name yes", "name no", or "name unanswered".
	answer := func(name string) func(bool, bool) {
		return func(replace, answered bool) {
			reply := "unanswered"

			switch {
			case answered && replace:
				reply = "yes"
			case answered:
				reply = "no"
			case replace:
				reply = "yes, unanswered"
			}

			answers = append(answers, name+" "+reply)
		}
	}

	reported.ask("Replace it?", answer("a"))
	reported.showNote()

	yes = false

	reported.ask("Replace it again?", answer("b"))
	reported.showNote()

	if !slices.Equal(asked, []string{"Replace it?", "Replace it again?"}) ||
		!slices.Equal(answers, []string{"a yes", "b no"}) || reported.modal ||
		len(screen.infos) != 0 || screen.noFirst != 2 {
		t.Fatalf("asked %q, answers %q, information %q", asked, answers, screen.infos)
	}

	// Held while a box is open: the newer replaces it, which is answered
	// no; then asked as the box closes.
	yes = true
	reported.modal = true
	reported.ask("older", answer("c"))
	reported.showNote()
	reported.ask("newer", answer("d"))
	reported.showNote()

	if !slices.Equal(answers, []string{"a yes", "b no", "c unanswered"}) {
		t.Errorf("held: answers %q", answers)
	}

	reported.modal = false
	reported.showHeld()

	if !slices.Equal(
		answers,
		[]string{"a yes", "b no", "c unanswered", "d yes"},
	) ||
		asked[len(asked)-1] != "newer" {
		t.Errorf("after the box: asked %q, answers %q", asked, answers)
	}

	// Dropped as another note waits, or the window is gone; quitting,
	// also held.
	answers = nil

	reported.report("waits", false)
	reported.ask("dropped", answer("e"))
	reported.showNote()

	reported.window.Store(0)
	reported.ask("closed", answer("f"))
	reported.window.Store(fakeHWND)

	screen.postFails = true

	reported.ask("not posted", answer("f2"))

	screen.postFails = false

	reported.modal = true
	reported.ask("held at the end", answer("g"))
	reported.showNote()
	reported.quitting = true
	reported.showHeld()
	reported.ask("at the end", answer("h"))
	reported.showNote()

	if !slices.Equal(
		answers,
		[]string{"e unanswered", "f unanswered", "f2 unanswered", "g unanswered", "h unanswered"},
	) ||
		slices.Contains(asked, "dropped") ||
		!strings.Contains(out.String(),
			"tray: not shown, another note waits: dropped") {
		t.Errorf("not asked: answers %q, asked %q\n%s", answers, asked, out)
	}

	// The box answered as the tray quits is no.
	answers = nil
	quitting, screen2, _ := fakeTray(t)
	screen2.onConfirm = func(string) bool {
		quitting.quitting = true

		return true
	}

	quitting.ask("Replace it?", answer("i"))
	quitting.showNote()

	if !slices.Equal(answers, []string{"i unanswered"}) {
		t.Errorf("quit while asked: answers %q", answers)
	}
}

// A file saved, e.g. by Create SkyDemon aircraft, is told in a balloon,
// once, whose click shows it, once; one that can't be shown is told in a
// box. Another balloon's click does nothing.
func TestSavedBalloon(t *testing.T) {
	t.Parallel()

	shell := &fakeShell{}
	trayIcon, _ := shellTray(t, shell)

	var (
		shown int
		saved atomic.Pointer[balloon.Balloon]
	)

	trayIcon.opts.Balloons = []func() *balloon.Balloon{
		func() *balloon.Balloon { return saved.Swap(nil) },
	}

	trayIcon.refresh()
	shell.take()

	// savedWith is the file saved, whose click calls show.
	savedWith := func(show func() error) *balloon.Balloon {
		return &balloon.Balloon{
			Title: "SkyDemon aircraft created",
			Text:  "Saved D-EXXX.aircraft.",
			Show:  show,
		}
	}

	saved.Store(savedWith(func() error {
		shown++

		return nil
	}))

	if !trayIcon.sayNext() || trayIcon.sayNext() || shell.take() != "modify balloon" ||
		trayIcon.nid.infoTitle != "SkyDemon aircraft created" {
		t.Fatalf("balloon %q", trayIcon.nid.infoTitle)
	}

	trayIcon.trayClick(ninBalloonUserClick)
	trayIcon.trayClick(ninBalloonUserClick)

	if shown != 1 {
		t.Errorf("shown %d times", shown)
	}

	// Its click fails: told in a box.
	saved.Store(savedWith(func() error { return errNoBrowser }))
	trayIcon.sayNext()

	screen := fakeOf(trayIcon)
	trayIcon.trayClick(ninBalloonUserClick)

	if !slices.Equal(screen.errs, []string{"No browser."}) {
		t.Errorf("errors %q", screen.errs)
	}

	// Another balloon takes the click's place.
	saved.Store(savedWith(func() error {
		shown++

		return nil
	}))
	trayIcon.sayNext()
	trayIcon.balloon(WarningTitle, "Something else.", niifWarning)
	trayIcon.trayClick(ninBalloonUserClick)

	if shown != 1 {
		t.Errorf("another balloon's click shown it: %d", shown)
	}

	// One that fails, e.g. while Explorer is slow, and is shown at a
	// retry, still shows the file once clicked.
	shell.fail = map[uint32]bool{nimModify: true}

	saved.Store(savedWith(func() error {
		shown++

		return nil
	}))
	trayIcon.sayNext()
	trayIcon.trayClick(ninBalloonUserClick)

	if shown != 1 {
		t.Errorf("a click before the balloon was shown: shown %d", shown)
	}

	shell.fail = nil

	trayIcon.showPending()
	trayIcon.trayClick(ninBalloonUserClick)

	if shown != 2 || trayIcon.pending != nil {
		t.Errorf("retried balloon's click: shown %d, pending %+v", shown, trayIcon.pending)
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
	noIcon.balloon(ProblemTitle, "SimConnect.dll not found", niifError)

	want := balloonText{title: ProblemTitle, text: "SimConnect.dll not found", flags: niifError}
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
			title: ProblemTitle,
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
	trayIcon.balloon(ProblemTitle, "SimConnect.dll not found", niifError)
	trayIcon.refresh() // the feed waits: the problem is over
	trayIcon.refresh()

	if want := []string{"SimConnect.dll not found", ""}; !slices.Equal(infos, want) {
		t.Errorf("balloons %q, want %q", infos, want)
	}

	infos = nil

	trayIcon.balloon(ProblemTitle, "SimConnect.dll not found", niifError)
	trayIcon.balloon(welcomeTitle, welcomeText, niifInfo)
	trayIcon.refresh()

	if want := []string{"SimConnect.dll not found", welcomeText}; !slices.Equal(infos, want) {
		t.Errorf("replaced: balloons %q, want %q", infos, want)
	}
}

// Problems of the feed, see TestQuietProblem.
var (
	errNoDLL  = errors.New("SimConnect.dll not found")
	errNoOpen = errors.New("MSFS did not answer the connection")
)

// The feed's problem that Quiet leaves out, e.g. while MSFS runs, shows
// no balloon, the icon all the same; one it doesn't, does.
func TestQuietProblem(t *testing.T) {
	t.Parallel()

	trayIcon, _ := shellTray(t, &fakeShell{})

	var (
		infos, asked []string
		quiet        = true
	)

	fakeOf(trayIcon).onNotify = func(_ uint32, nid *notifyIcon) bool {
		if nid.flags&nifInfo != 0 {
			infos = append(infos, nid.info)
		}

		return true
	}
	trayIcon.opts.Quiet = func(problem string) bool {
		asked = append(asked, problem)

		return quiet
	}

	trayIcon.refresh()
	trayIcon.opts.Feed.SetError(errNoDLL)
	trayIcon.refresh()
	trayIcon.refresh()

	if infos != nil || !slices.Equal(asked, []string{"SimConnect.dll not found"}) ||
		trayIcon.shownIcon != trayIcon.icons[feed.Failed] {
		t.Errorf("quiet: balloons %q, asked %q", infos, asked)
	}

	quiet = false

	trayIcon.opts.Feed.SetError(errNoOpen)
	trayIcon.refresh()

	if !slices.Equal(infos, []string{"MSFS did not answer the connection"}) {
		t.Errorf("not quiet: balloons %q", infos)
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

	waiting := balloonText{title: ProblemTitle, text: "SimConnect.dll not found", flags: niifError}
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

// A balloon of Balloons waits while another waits for the icon, and
// shows once, with a warning's icon and in the log when it warns.
func TestBalloonsWait(t *testing.T) {
	t.Parallel()

	shell := &fakeShell{}
	trayIcon, logs := shellTray(t, shell)

	var problem atomic.Pointer[balloon.Balloon]

	problem.Store(&balloon.Balloon{
		Title: RoutesProblemTitle, Text: "Another program uses port 49080.",
		Warning: true, Show: nil,
	})

	trayIcon.opts.Balloons = []func() *balloon.Balloon{
		func() *balloon.Balloon { return problem.Swap(nil) },
	}

	trayIcon.refresh()
	shell.take()

	waiting := balloonText{title: ProblemTitle, text: "SimConnect.dll not found", flags: niifError}
	trayIcon.pending = &waiting
	trayIcon.sayNext()

	if got := shell.take(); got != "" || problem.Load() == nil {
		t.Fatalf("a balloon waiting replaced: calls %q", got)
	}

	trayIcon.pending = nil
	trayIcon.sayNext()

	title := trayIcon.nid.infoTitle
	if got := shell.take(); got != "modify balloon" || title != RoutesProblemTitle ||
		trayIcon.nid.infoFlags != niifWarning {
		t.Fatalf("calls %q, balloon %q", got, title)
	}

	if !strings.Contains(logs.String(), "tray: warning: Another program uses port 49080.") {
		t.Errorf("warning not logged: %q", logs.String())
	}

	trayIcon.sayNext()

	if got := shell.take(); got != "" {
		t.Errorf("said twice: %q", got)
	}
}

// The answer of Check for updates now takes the place of "Checking" at the
// next tick, though a balloon is left for balloonGap else.
func TestCheckUpdatesAnswer(t *testing.T) {
	t.Parallel()

	shell := &fakeShell{}
	trayIcon, _ := shellTray(t, shell)
	trayIcon.check = Command{Run: func() string { return "Checking for updates…" }}

	const answer = "SkyDemonConnect v1.2.0 is up to date."

	trayIcon.opts.Balloons = []func() *balloon.Balloon{
		func() *balloon.Balloon { return &balloon.Balloon{Title: UpdatesTitle, Text: answer} },
	}

	trayIcon.refresh()
	trayIcon.command(idCheck)

	if got := trayIcon.nid.info; got != "Checking for updates…" {
		t.Errorf("clicked: %q", got)
	}

	trayIcon.tick()

	if got := trayIcon.nid.info; got != answer {
		t.Errorf("next tick: %q", got)
	}

	shell.take()
	trayIcon.tick()

	if got := shell.take(); got != "" {
		t.Errorf("the answer replaced at once: %q", got)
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

	// once returns a balloon of title the first time it is asked, nil
	// after.
	once := func(title string) func() *balloon.Balloon {
		var told atomic.Bool

		return func() *balloon.Balloon {
			if told.Swap(true) {
				return nil
			}

			return &balloon.Balloon{
				Title:   title,
				Text:    "Something to tell.",
				Warning: true,
				Show:    nil,
			}
		}
	}

	trayIcon.opts.Balloons = []func() *balloon.Balloon{once(WarningTitle), once(RoutesProblemTitle)}

	trayIcon.refresh()
	shell.take()

	for _, want := range []string{WarningTitle, RoutesProblemTitle, ""} {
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
		{"notice", "Updated to v1.1.0 (Releases).", UpdatesTitle, false, false},
		{"started by MSFS", "", "", true, false},
		{"problem", "", "", false, true},
	} {
		greeted, _ := shellTray(t, &fakeShell{})
		greeted.opts.Auto = tc.auto
		greeted.opts.Greeting = func() *balloon.Balloon {
			if tc.notice == "" {
				return nil
			}

			return &balloon.Balloon{Title: UpdatesTitle, Text: tc.notice, Warning: false, Show: nil}
		}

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

	first := trayIcon.welcome(false)
	second := trayIcon.welcome(false)

	if first != welcomeRestartText || second != welcomeText {
		t.Errorf("welcome %q, then %q", first, second)
	}

	installed = true

	if got := trayIcon.welcome(true); got != welcomeRestartStartsText {
		t.Errorf("with Start with MSFS ticked %q", got)
	}

	// The restart first: Windows may cut a long balloon.
	for _, text := range []string{welcomeRestartText, welcomeRestartStartsText} {
		if !strings.HasPrefix(text, "Restart MSFS once, ") || len(text) > 200 {
			t.Errorf("%d bytes: %q", len(text), text)
		}
	}
}

// The welcome says to tick Start with MSFS in the settings, which a click
// on it opens, also without the exe's path; with it ticked, it says so,
// and a click does nothing.
func TestWelcomeStartsWithMSFS(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		name   string
		starts func() bool
		text   string
		opened int
	}{
		{"unticked", func() bool { return false }, welcomeText, 1},
		{"ticked", func() bool { return true }, welcomeStartsText, 0},
		{"no path", nil, welcomeText, 1},
	} {
		greeted, _ := shellTray(t, &fakeShell{})
		greeted.opts.MSFSStarts = tc.starts
		greeted.opts.Settings = func() *SettingsWindow {
			return &SettingsWindow{Form: &win.Form{}}
		}

		opened := 0
		fakeOf(greeted).onForm = func(*win.Form) (bool, error) {
			opened++

			return false, nil
		}

		greeted.refresh()
		greeted.greet()

		if got := greeted.nid.info; got != tc.text {
			t.Errorf("%s: welcome %q, want %q", tc.name, got, tc.text)
		}

		// Clicked twice, as Windows may tell: opened once.
		greeted.trayClick(ninBalloonUserClick)
		greeted.trayClick(ninBalloonUserClick)

		if opened != tc.opened {
			t.Errorf("%s: a click opened the settings %d times, want %d", tc.name, opened,
				tc.opened)
		}
	}
}

// A window closed as the tray quits, e.g. with MSFS, changes nothing
// and tells nothing.
func TestOpenSettingsQuitting(t *testing.T) {
	t.Parallel()

	var clicked *tray

	clicked = &tray{
		opts: Options{Log: testutil.Log(t), Settings: func() *SettingsWindow {
			return &SettingsWindow{Form: &win.Form{}, Apply: func(*win.Form) Told {
				t.Error("applied")

				return Told{}
			}}
		}},
		ui: &fakeUI{
			onBox: func(text string, _ bool) { t.Error(text) },
			onForm: func(*win.Form) (bool, error) {
				clicked.quitting = true

				return false, errNoBrowser
			},
		},
	}

	clicked.command(idSettings)

	if clicked.pending != nil {
		t.Errorf("balloon %+v", clicked.pending)
	}
}

// What the updates tell shows in a balloon of its own once none waits.
func TestUpdatesNotice(t *testing.T) {
	t.Parallel()

	shell := &fakeShell{}
	trayIcon, _ := shellTray(t, shell)

	notices := []string{"Updated to v1.1.0 (Releases).", ""}
	trayIcon.opts.Balloons = []func() *balloon.Balloon{func() *balloon.Balloon {
		n := notices[0]
		notices = notices[1:]

		if n == "" {
			return nil
		}

		return &balloon.Balloon{Title: UpdatesTitle, Text: n, Warning: false, Show: nil}
	}}

	trayIcon.refresh()
	shell.take()

	waiting := balloonText{title: ProblemTitle, text: "SimConnect.dll not found", flags: niifError}
	trayIcon.pending = &waiting
	trayIcon.sayNext()

	if len(notices) != 2 || *trayIcon.pending != waiting {
		t.Fatalf("asked while a balloon waits: %q", notices)
	}

	trayIcon.pending = nil
	trayIcon.sayNext()

	title := trayIcon.nid.infoTitle
	if got := shell.take(); got != "modify balloon" || title != UpdatesTitle {
		t.Errorf("calls %q, balloon %q", got, title)
	}

	trayIcon.sayNext()

	if got := shell.take(); got != "" {
		t.Errorf("said again: %q", got)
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

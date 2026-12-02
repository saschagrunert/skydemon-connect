package tray

import (
	"image"
	"log"
	"path/filepath"
	"slices"
	"strings"
	"sync/atomic"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/exexml"
	"github.com/saschagrunert/skydemon-connect/internal/feed"
	"github.com/saschagrunert/skydemon-connect/internal/icon"
	"github.com/saschagrunert/skydemon-connect/internal/win"
)

// The tray's state machine: what it shows, when and in which order, the
// menu's commands and its quitting, behind ui, which Win32 is on Windows,
// so that it is tested on any OS.

// iconNotShownText is logged when the icon couldn't be shown.
const iconNotShownText = "Shell_NotifyIcon failed"

// The window's messages.
const (
	wmClose         = win.WMClose
	wmSettingChange = 0x001A
	wmDisplayChange = 0x007E
	wmTimer         = 0x0113
	wmDpiChanged    = 0x02E0
	wmLButtonUp     = 0x0202
	wmRButtonUp     = 0x0205
	wmApp           = 0x8000
	wmTray          = wmApp + 1
	wmNote          = wmApp + 2
	loWordMask      = 0xFFFF
)

// Shell_NotifyIcon's operations, the parts of notifyIcon that count for
// one, and a balloon's icon.
const (
	nimAdd    = 0
	nimModify = 1
	nimDelete = 2

	nifMessage = 0x01
	nifIcon    = 0x02
	nifTip     = 0x04
	nifInfo    = 0x10

	niifInfo    = 1
	niifWarning = 2
	niifError   = 3
)

// notifyIcon is what Shell_NotifyIcon is told of the icon, as
// NOTIFYICONDATAW has it: flags say which of the rest count for a call.
type notifyIcon struct {
	flags uint32
	// icon and tip are the icon and its tooltip.
	icon uintptr
	tip  string
	// infoTitle, info and infoFlags are a balloon's title, text and icon.
	infoTitle, info string
	infoFlags       uint32
}

// ui is what the tray asks of Windows, the Win32 calls of its window,
// icon, menu and boxes: winUI on Windows, the tests' own elsewhere. All
// but post are called on the tray's thread.
type ui interface {
	trayWindow
	popups
}

// trayWindow is the tray's window and its icon in the notification area.
type trayWindow interface {
	// post posts message to the window hwnd, from any goroutine, and
	// reports whether it worked.
	post(hwnd uintptr, message uint32) bool
	// postQuit ends the message loop once the window procedure returned.
	postQuit()
	// closeWindow stops the timer and destroys the window, if made.
	closeWindow()
	// notify is Shell_NotifyIcon of operation with icon, reporting
	// whether it worked.
	notify(operation uint32, icon *notifyIcon) bool
	// iconSize is the small icon size for the window's monitor scaling.
	iconSize() int
	// drawIcon makes an icon of img, which destroyIcon frees.
	drawIcon(img *image.NRGBA) (uintptr, error)
	destroyIcon(h uintptr)
}

// popups are what the tray opens over the desktop: the menu, boxes and
// other programs.
type popups interface {
	// menu shows items at the cursor, the Settings submenu with settings
	// and the Updates submenu with updates, until it closes, and returns
	// the command picked, 0 for none. endMenu closes it.
	menu(items, settings, updates []menuItem) int
	endMenu()
	// box shows text in a box the tray window owns, an error with isErr,
	// until it is closed.
	box(text string, isErr bool)
	// input asks for a text in a box the tray window owns, and returns it
	// and whether OK took it.
	input(a *Ask) (string, bool, error)
	// open opens a file in the program registered for its kind.
	open(path string) error
}

// Options configure the tray.
type Options struct {
	Feed *feed.Feed
	// Quit ends the tray when closed: with -auto when MSFS closes or the
	// process that started us exits. Nil never quits.
	Quit <-chan struct{}
	// Version is shown in the menu.
	Version string
	// LogPath is opened by "Open log".
	LogPath string
	// ExePath is written to exe.xml by "Start with MSFS".
	ExePath string
	// OptionsSaved reports whether the settings hold the options this
	// copy was started with, which Start with MSFS saves, see SaveOptions:
	// until they do, an entry of ours counts as set up differently. Nil:
	// they do.
	OptionsSaved func() bool
	// SaveOptions, called as Start with MSFS adds its entry, with -auto
	// alone, saves the options this copy was started with, and those of
	// the entries it replaces, given as their command lines, as settings,
	// so that every start uses them. It returns what it did, for the
	// balloon; on an error, exe.xml is left as it is. Nil saves none.
	SaveOptions func(entries []string) (SavedOptions, error)
	// OptionsMoved, if set, is called with true once Start with MSFS,
	// after SaveOptions, added its entry to every exe.xml the menu counts,
	// see exexml.Installs.State: the options of the entries it replaced
	// are the settings' from MSFS's next start on; with false once it
	// removed its entry from any.
	OptionsMoved func(moved bool)
	// Settings, if set, are the items of the Settings submenu, asked for
	// each time the menu opens.
	Settings func() []Setting
	// Destinations, if set, returns where positions go, one menu line
	// each, e.g. "UDP: 127.0.0.1, 192.168.1.255" (the default port left
	// out) or "NMEA: COM11 at 115200 baud".
	Destinations func() []string
	// VATSIM, called by "File on VATSIM…", opens VATSIM's flight plan form
	// filled in with the newest route in the background, and hands what to
	// tell instead to report, from any goroutine: it must not block, as the
	// route is read only then. The tray shows that in a box of its own. Nil,
	// with -no-route, greys the item out.
	VATSIM func(report func(text string, isErr bool))
	// SimBrief, called by "Plan in SimBrief…", opens SimBrief's dispatch
	// page filled in with the newest route as VATSIM opens VATSIM's form.
	// Nil, with -no-route, greys the item out.
	SimBrief func(report func(text string, isErr bool))
	// Import, called by "Import latest SimBrief plan", saves the pilot's
	// latest SimBrief plan into SkyDemon's routes in the background, and
	// hands what to tell, also on success, to report as VATSIM does. Nil
	// greys the item out.
	Import func(report func(text string, isErr bool))
	// MSFSPlan, called by "Save route for MSFS", saves the newest route as
	// a flight plan for MSFS's World Map in the background, and hands what
	// to tell, also on success, to report as VATSIM does. Nil, with
	// -no-route, greys the item out.
	MSFSPlan func(report func(text string, isErr bool))
	// SessionEnd, if set, is called when Windows ends the session (logoff,
	// shutdown): the process may be ended as soon as the tray handled
	// that, so stop the work there; Run returns too, if there is time.
	SessionEnd func()
	// Log receives what the tray does.
	Log *log.Logger
	// Auto: started by MSFS; no welcome balloon.
	Auto bool
	// PluginInstalled, if set, reports once that SkyDemonConnect's MSFS
	// plugin was installed while MSFS ran, which loads it only at its
	// next start: a balloon then says to restart MSFS. Asked once a
	// second, after the welcome.
	PluginInstalled func() bool
	// RoutesProblem, if set, is asked once a second for why the routes
	// don't reach the avionics, e.g. as another program took their port,
	// "" for nothing, which a balloon then shows, once, while none waits
	// for the icon.
	RoutesProblem func() string
	// Updates, if set, are the items of the Updates submenu, asked for
	// each time the menu opens, as Settings.
	Updates func() []Setting
	// Notice, if set, is asked once a second for what the updates tell,
	// "" for nothing, which a balloon then shows, while none waits for
	// the icon; the first, if there is one at the start, in place of the
	// welcome.
	Notice func() string
	// Warning, if set, is asked once a second for what to warn of, ""
	// for nothing, e.g. the GTN's flight plan made by another user of the
	// PC, which a warning balloon then shows, as Notice does.
	Warning func() string
	// UpdateDue, if set, is asked once a second while no box or menu is
	// open: true quits the tray, as Quit does, to install an update.
	UpdateDue func() bool
	// Started, if set, is called once the tray's window is made, before
	// the welcome: the app runs.
	Started func()
	// msfs are the exe.xml files "Start with MSFS" edits, set by tests;
	// nil finds them each time, so that an MSFS installed meanwhile is
	// seen.
	msfs exexml.Installs
}

// tray is the tray's state, kept on the tray's thread but for what report
// uses.
type tray struct {
	opts Options
	// notes are what File on VATSIM, Plan in SimBrief, Import latest
	// SimBrief plan and Save route for MSFS tell, for the tray's thread to
	// show, and held the one that came while a box was open, shown once it
	// closed.
	notes chan note
	held  heldNote
	// window is hwnd for report, from other goroutines: 0 before the
	// window is made and once the tray quits.
	window atomic.Uintptr
	// ui makes the Win32 calls.
	ui    ui
	icons map[feed.Kind]uintptr
	// taskbarCreated is the message Explorer sends once it restarted, 0
	// for none.
	taskbarCreated uintptr
	nid            notifyIcon
	status         tracker
	// iconSize is the size the icons were drawn at.
	iconSize int
	// shownIcon and shownTip are what the notification area was last
	// given, so that an unchanged state isn't sent again every second.
	shownIcon uintptr
	shownTip  string
	// added: the icon is believed to be in the notification area. A
	// failed call, e.g. at logon while Explorer is busy, may or may not
	// have changed that, so showIcon tries both ways.
	added bool
	// iconFailed: that failure was logged; logged again once it worked.
	iconFailed bool
	// pending is the latest balloon that couldn't be shown without the
	// icon, e.g. that SimConnect.dll is missing; shown once it is added.
	// It is sent again retried times so far, at most maxBalloonRetries,
	// e.g. after it failed with the icon there.
	pending *balloonText
	retried int
	// problemShown is the problem whose balloon was shown last, "" when
	// the last was another's; it is taken back once the problem is over.
	problemShown string
	// shownAt is when the last balloon was shown. restartDue: the plugin
	// was installed while MSFS ran, and the balloon saying to restart
	// MSFS waits for the others, see sayRestart.
	shownAt    time.Time
	restartDue bool
	// modal: a message box or the menu is open; tray clicks are ignored
	// and notes held until it is closed, so that the menu can't run a
	// second command meanwhile, nor a box open inside the menu's loop,
	// which still dispatches posted messages. menuOpen: it is the menu.
	modal, menuOpen bool
	// ending: Windows is ending the session; the icon is left to it,
	// since a call into Explorer, which is ending too, may stall.
	ending bool
	// quitting: the tray is ending, by Quit, MSFS closing or the session
	// ending; notes are only logged.
	quitting bool
	// settings and updates are the Settings and Updates submenus' items
	// of the menu open last.
	settings, updates []Setting
}

// newTray is the tray of opts, whose Win32 calls u makes.
func newTray(opts *Options, u ui) *tray {
	return &tray{opts: *opts, ui: u, icons: map[feed.Kind]uintptr{}, notes: make(chan note, 1)}
}

// installs returns the exe.xml files to edit.
func (t *tray) installs() exexml.Installs {
	if t.opts.msfs != nil {
		return t.opts.msfs
	}

	return exexml.Find()
}

// greet shows what the updates tell, e.g. of the update just installed,
// or else the welcome; neither when MSFS started the app, nor before a
// problem balloon.
func (t *tray) greet() {
	if t.opts.Auto || t.status.last == feed.Failed {
		return
	}

	if n := t.notice(); n != "" {
		t.balloon(updatesTitle, n, niifInfo)
	} else {
		t.balloon(welcomeTitle, t.welcome(), niifInfo)
	}
}

// makeIcons draws the icons for the current scaling, replacing old ones.
func (t *tray) makeIcons() error {
	size := t.ui.iconSize()

	for _, kind := range kinds() {
		h, err := t.ui.drawIcon(icon.Render(size, colour(kind), glyph(kind)))
		if err != nil {
			return err
		}

		if old := t.icons[kind]; old != 0 {
			t.ui.destroyIcon(old)
		}

		t.icons[kind] = h
	}

	t.iconSize = size

	return nil
}

// destroyIcons frees the icons.
func (t *tray) destroyIcons() {
	for kind, h := range t.icons {
		t.ui.destroyIcon(h)

		delete(t.icons, kind)
	}
}

// destroy undoes Run's setup: the icon, unless Windows is ending the
// session, the timer, the window and the icons. A note that came after
// the loop ended, which nobody shows, is logged once the window is gone,
// so that one posted later fails, and report logs it.
func (t *tray) destroy() {
	t.window.Store(0)

	if !t.ending {
		t.removeIcon()
	}

	t.ui.closeWindow()

	t.dropNote("the tray is closed")

	t.destroyIcons()
}

// owned shows text in a box the tray window owns, an error with isErr.
// While it is open, the window is disabled, tray clicks are ignored and
// notes held; the one held shows once it closed.
func (t *tray) owned(text string, isErr bool) {
	t.modal = true
	t.ui.box(text, isErr)
	t.modal = false
	t.showHeld()
}

// report hands a note to the tray's thread, from any goroutine, and lets
// the window show it. A note without the window, before Run made it or
// once it quits, isn't queued, so that it doesn't show up later or keep
// the next out; one while another waits is dropped, and one the window
// couldn't be told of is taken back. All are only logged.
func (t *tray) report(text string, isErr bool) {
	hwnd := t.window.Load()
	if hwnd == 0 {
		t.opts.Log.Printf("tray: not shown, the tray is closed: %s", text)

		return
	}

	select {
	case t.notes <- note{text: text, isErr: isErr}:
	default:
		t.opts.Log.Printf("tray: not shown, another note waits: %s", text)

		return
	}

	if !t.ui.post(hwnd, wmNote) {
		t.dropNote("the window wasn't told")
	}
}

// dropNote logs the note waiting, if any, as not shown, for why, and
// takes it out of the way of the next.
func (t *tray) dropNote(why string) {
	select {
	case n := <-t.notes:
		t.opts.Log.Printf("tray: not shown, %s: %s", why, n.text)
	default:
	}
}

// showNote shows the note waiting, in a box the window owns. With a box
// or the menu open already, it is held until that closed, so that boxes
// don't stack: e.g. an import's result after its "being imported".
func (t *tray) showNote() {
	select {
	case n := <-t.notes:
		switch routeNote(t.modal, t.quitting) {
		case noteShown:
			t.show(n)
		case noteHeld:
			if old := t.held.hold(n); old != nil {
				t.opts.Log.Printf("tray: not shown, a newer note came: %s", old.text)
			}
		case noteLogged:
			t.opts.Log.Printf("tray: not shown, quitting: %s", n.text)
		}
	default:
	}
}

// show shows n in a box.
func (t *tray) show(n note) { t.owned(n.text, n.isErr) }

// showHeld shows the note held while a box or the menu was open, if
// any, once none is; quitting, it only logs it.
func (t *tray) showHeld() {
	if t.modal && !t.quitting {
		return
	}

	n := t.held.take()

	switch {
	case n == nil:
	case t.quitting:
		t.opts.Log.Printf("tray: not shown, quitting: %s", n.text)
	default:
		t.show(*n)
	}
}

// shell calls Shell_NotifyIcon and reports whether it worked.
func (t *tray) shell(operation, flags uint32) bool {
	t.nid.flags = flags

	return t.ui.notify(operation, &t.nid)
}

// showIcon updates the icon, or adds it when it isn't there. Whether it is
// isn't always known: a call that timed out, e.g. with Explorer busy at
// logon, may have worked. So the other operation is tried too, an add
// when an update fails and the other way round, and either working means
// the icon is there. A failure of both is logged once, and the next
// refresh tries again: without the icon, the app couldn't be quit.
func (t *tray) showIcon() {
	const flags = nifMessage | nifIcon | nifTip

	ops := []uint32{nimModify, nimAdd}
	if !t.added {
		ops = []uint32{nimAdd, nimModify}
	}

	wasAdded := t.added
	t.added = t.shell(ops[0], flags) || t.shell(ops[1], flags)

	// Back, e.g. after Explorer restarted: a balloon pending gets its
	// retries anew, at the new icon.
	if t.added && !wasAdded {
		t.retried = 0
	}

	switch {
	case !t.added && !t.iconFailed:
		t.iconFailed = true
		t.opts.Log.Printf("tray: %s, trying again", iconNotShownText)
	case t.added && t.iconFailed:
		t.iconFailed = false
		t.opts.Log.Printf("tray: icon shown")
	}

	t.showPending()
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
		t.shown(*t.pending)

		return
	}

	t.retried++
	b := *t.pending
	t.balloon(b.title, b.text, b.flags)
}

// removeIcon takes the icon out of the notification area, also when an
// earlier failure left it unclear whether it is there.
func (t *tray) removeIcon() {
	t.shell(nimDelete, 0)
	t.added = false
}

// refresh updates icon and tooltip from the feed status. Only a change is
// sent to the notification area, or a retry while the icon isn't there:
// each call may wait on Explorer, which blocks this thread while it hangs.
func (t *tray) refresh() {
	st := t.opts.Feed.Status()
	handle, tip := t.icons[st.Kind], tooltip(st.String())

	t.dropStaleProblem(st)

	if !t.added || handle != t.shownIcon || tip != t.shownTip {
		t.nid.icon, t.nid.tip = handle, tip
		t.showIcon()

		if t.added {
			t.shownIcon, t.shownTip = handle, tip
		}
	} else {
		t.showPending()
	}

	if !t.status.update(st.Kind, st.Err) {
		return
	}

	t.opts.Log.Printf("tray: status: %s", st.String())

	if st.Kind == feed.Failed {
		t.balloon(problemTitle, st.Err, niifError)
	}
}

// dropStaleProblem forgets a queued problem balloon once st is no longer
// that problem: one that is over by the time the icon is there isn't news.
// One shown is taken back, as Windows may still hold it, e.g. during a
// full-screen game or do not disturb, and show it once over.
func (t *tray) dropStaleProblem(st feed.Status) {
	if p := t.pending; p != nil && p.flags == niifError && stale(st, p.text) {
		t.pending = nil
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
	t.nid.infoFlags, t.nid.infoTitle, t.nid.info = flags, title, text

	b := balloonText{title: title, text: text, flags: flags}

	if t.added && t.shell(nimModify, nifInfo) {
		t.shown(b)

		return
	}

	if t.pending == nil || *t.pending != b {
		t.retried = 0
	}

	t.pending = &b
}

// shown notes b as shown, or maybe shown: nothing is pending, and a
// problem's balloon is the one to take back once it is over.
func (t *tray) shown(b balloonText) {
	t.pending, t.shownAt = nil, time.Now()

	t.problemShown = ""
	if b.flags == niifError {
		t.problemShown = b.text
	}
}

// endSession stops the app as Windows ends the session; it may end the
// process once the window procedure returns. The work is stopped first,
// and the icon is left to Windows: removing it is a call into Explorer,
// which is ending too and may stall, while Windows waits for no one.
func (t *tray) endSession() {
	t.opts.Log.Printf("tray: Windows is ending the session")
	t.ending = true
	t.stopUI()

	if t.opts.SessionEnd != nil {
		t.opts.SessionEnd()
	}

	t.ui.postQuit()
}

// quit ends the message loop; Run's destroy then removes the icon. No
// more boxes are opened.
func (t *tray) quit() {
	t.stopUI()
	t.ui.postQuit()
}

// stopUI, as the tray ends, opens no more boxes: notes are only logged,
// also those that come later, which the window would no longer show, and
// a menu open closes, picking nothing, so that its loop doesn't keep the
// app.
func (t *tray) stopUI() {
	t.quitting = true
	t.window.Store(0)
	t.showHeld()

	if t.menuOpen {
		t.closeMenu()
	}
}

// closeMenu closes the menu open.
func (t *tray) closeMenu() {
	t.ui.endMenu()
}

// showMenu shows the menu, and runs the command picked.
func (t *tray) showMenu() {
	state := &menuState{
		version:  t.opts.Version,
		status:   t.opts.Feed.Status().String(),
		canStart: filepath.IsAbs(t.opts.ExePath),
		hasLog:   t.opts.LogPath != "",
	}

	if t.opts.Destinations != nil {
		state.destinations = t.opts.Destinations()
	}

	if t.opts.VATSIM == nil {
		state.noVATSIM = routesOffText
	}

	if t.opts.SimBrief == nil {
		state.noSimBrief = routesOffText
	}

	state.noImport = t.opts.Import == nil

	if t.opts.MSFSPlan == nil {
		state.noMSFSPlan = routesOffText
	}

	if state.canStart {
		installs := t.installs()
		state.msfsFound = len(installs) > 0
		state.msfs = t.startState(installs)
	}

	t.settings, t.updates = nil, nil
	if t.opts.Settings != nil {
		t.settings = t.opts.Settings()
	}

	if t.opts.Updates != nil {
		t.updates = t.opts.Updates()
	}

	state.settings, state.updates = len(t.settings) > 0, len(t.updates) > 0

	// The menu's loop dispatches posted messages: a click on the icon or
	// a note then waits, as with a box open.
	t.modal, t.menuOpen = true, true
	cmd := t.ui.menu(menu(state), settingsMenu(t.settings), updatesMenu(t.updates))
	t.modal, t.menuOpen = false, false

	// The tray may have quit meanwhile, e.g. with MSFS: a command picked
	// as the menu closed isn't run then.
	if !t.quitting {
		t.command(cmd)
	}

	// A note that came while the menu was open, unless the command
	// opened a box, which showed it as it closed.
	t.showHeld()
}

func (t *tray) command(cmd int) {
	switch cmd {
	case idMSFS:
		t.toggleMSFS()
	case idLog:
		t.openLog()
	case idVATSIM:
		t.fileOnVATSIM()
	case idSimBrief:
		t.planInSimBrief()
	case idImport:
		t.importFromSimBrief()
	case idMSFSPlan:
		t.saveForMSFS()
	case idQuit:
		t.quit()
	default:
		t.subMenuCommand(cmd)
	}
}

// subMenuCommand runs the command cmd of the Settings or Updates
// submenu, if it is one.
func (t *tray) subMenuCommand(cmd int) {
	if s := settingOf(t.settings, cmd); s != nil {
		t.changeSetting(s, settingsTitle)
	} else if s := itemOf(t.updates, cmd, idUpdates); s != nil {
		t.changeSetting(s, updatesTitle)
	}
}

// startState is what Start with MSFS shows for installs, see startState.
func (t *tray) startState(installs exexml.Installs) exexml.State {
	saved := t.opts.OptionsSaved == nil || t.opts.OptionsSaved()

	return startState(installs.State(t.opts.ExePath, nil), saved)
}

// changeSetting changes s, asking for its text first if it asks, and
// tells what it did in a balloon of title, or why it couldn't in a box.
func (t *tray) changeSetting(s *Setting, title string) {
	text := ""

	if s.Ask != nil {
		got, ok, err := t.ask(s.Ask)

		switch {
		case t.quitting:
			// The box closed as the tray quits, e.g. with MSFS: nothing
			// is changed, nor told.
			return
		case err != nil:
			t.opts.Log.Printf("tray: settings: %v", err)
			t.owned("Couldn't open the box to type in: "+err.Error(), true)

			return
		case !ok:
			return
		}

		text = got
	}

	msg, err := s.Change(text)

	switch {
	case err != nil:
		t.opts.Log.Printf("tray: %s: %v", s.Text, err)
		t.owned(win.Sentence(err), true)
	case msg != "":
		t.balloon(title, msg, niifInfo)
	}
}

// ask asks for a text in a box the tray window owns, and returns it and
// whether OK took it. While it is open, tray clicks are ignored and notes
// held, as with owned.
func (t *tray) ask(a *Ask) (string, bool, error) {
	t.modal = true

	defer func() {
		t.modal = false
		t.showHeld()
	}()

	return t.ui.input(a)
}

// openLog opens the log in the program registered for .log files.
func (t *tray) openLog() {
	if t.opts.LogPath == "" {
		t.owned(noLogText, true)

		return
	}

	err := t.ui.open(t.opts.LogPath)
	if err != nil {
		t.opts.Log.Printf("tray: open log %s: %v", t.opts.LogPath, err)
		t.owned("Could not open the log "+t.opts.LogPath+".", true)
	}
}

// fileOnVATSIM opens VATSIM's flight plan form, filled in with the newest
// route, in the default browser, in the background.
func (t *tray) fileOnVATSIM() {
	if t.opts.VATSIM != nil {
		t.opts.VATSIM(t.report)
	}
}

// planInSimBrief opens SimBrief's dispatch page, filled in with the
// newest route, in the default browser, in the background.
func (t *tray) planInSimBrief() {
	if t.opts.SimBrief != nil {
		t.opts.SimBrief(t.report)
	}
}

// importFromSimBrief saves the pilot's latest SimBrief plan into
// SkyDemon's routes, in the background.
func (t *tray) importFromSimBrief() {
	if t.opts.Import != nil {
		t.opts.Import(t.report)
	}
}

// saveForMSFS saves the newest route as a flight plan for MSFS's World
// Map, in the background.
func (t *tray) saveForMSFS() {
	if t.opts.MSFSPlan != nil {
		t.opts.MSFSPlan(t.report)
	}
}

func (t *tray) toggleMSFS() {
	// A click removes this copy's own entry, and replaces any other, e.g.
	// for a moved exe, other options or one disabled by hand, with this
	// copy's, with -auto alone: the options, this copy's and the old
	// entry's, go into the settings first.
	installs := t.installs()
	enable := t.startState(installs) != exexml.Ours

	var saved SavedOptions

	if enable && t.opts.SaveOptions != nil {
		var err error

		saved, err = t.opts.SaveOptions(installs.Options())
		if err != nil {
			t.opts.Log.Printf("tray: start with MSFS: %v", err)
			t.owned("Couldn't save the options as settings, so MSFS's list of programs "+
				"is left as it is:\n\n"+err.Error(), true)

			return
		}
	}

	done, err := installs.Set(enable, t.opts.ExePath, nil)

	switch {
	case err != nil && len(done) == 0:
		t.opts.Log.Printf("tray: exe.xml: %v", err)
		t.owned("Couldn't change the list of programs MSFS starts (its exe.xml):\n\n"+
			err.Error(), true)

		return
	case err != nil:
		t.setPartly(enable, installs, done, saved, err)

		return
	}

	t.opts.Log.Printf("tray: start with MSFS: %v (%s -auto)", enable, t.opts.ExePath)
	t.optionsMoved(enable)

	if enable {
		t.balloon(addedTitle, addedMessage(saved), niifInfo)
	} else {
		t.balloon(removedTitle, removedText, niifInfo)
	}
}

// optionsMoved tells OptionsMoved, if set, whether the entry is replaced,
// moved, or removed.
func (t *tray) optionsMoved(moved bool) {
	if t.opts.OptionsMoved != nil {
		t.opts.OptionsMoved(moved)
	}
}

// setPartly tells that Start with MSFS, with enable, changed the exe.xml
// files done of installs, but not the others, with err, in a box, and
// logs it. Some files changed, which the next menu shows: the box says
// which, and, as no balloon does, what became of the options. Added to
// all the files the menu counts, it ticks Start with MSFS, and the
// options count as moved.
func (t *tray) setPartly(
	enable bool,
	installs exexml.Installs,
	done []string,
	saved SavedOptions,
	err error,
) {
	failed := slices.DeleteFunc(slices.Clone(installs), func(p string) bool {
		return slices.Contains(done, p)
	})

	t.opts.Log.Printf("tray: start with MSFS: %v for %s (%s -auto); not for %s: %v",
		enable, strings.Join(done, ", "), t.opts.ExePath, strings.Join(failed, ", "), err)

	t.optionsMoved(enable && t.startState(installs) == exexml.Ours)

	text := partlyText(enable, done, failed) + ":\n\n" + err.Error()

	// The files left as they are still hold their old entries.
	if s := partlySaved(saved, len(failed.Options()) == 0); s != "" {
		text += "\n\n" + s
	}

	t.owned(text, true)
}

// partlyText says that Start with MSFS added, with enable, or removed its
// entry in the exe.xml files done, but couldn't change those failed:
// whether those start the app is unknown, e.g. one that never had the
// entry, or one with an older version's.
func partlyText(enable bool, done, failed []string) string {
	names := func(paths []string) string {
		out := make([]string, len(paths))
		for i, p := range paths {
			out[i] = exexml.Name(p)
		}

		return strings.Join(out, " and ")
	}

	couldnt := "the exe.xml of " + names(failed) + " couldn't be changed"

	if enable {
		return "SkyDemonConnect starts with " + names(done) + " now, but " + couldnt
	}

	return "SkyDemonConnect no longer starts with " + names(done) + ", but " + couldnt
}

// explorerRestarted adds the icon again, drawn anew: Explorer restarted,
// maybe after a scaling change.
func (t *tray) explorerRestarted() {
	err := t.makeIcons()
	if err != nil {
		t.opts.Log.Printf("tray: icons: %v", err)
	}

	t.added = false
	t.refresh()
}

// scalingMaybeChanged redraws the icons if the display's scaling changed
// their size; Explorer doesn't always restart, with TaskbarCreated, then.
func (t *tray) scalingMaybeChanged() {
	if t.ui.iconSize() == t.iconSize {
		return
	}

	err := t.makeIcons()
	if err != nil {
		t.opts.Log.Printf("tray: icons: %v", err)

		return
	}

	t.refresh()
}

// trayClick handles the icon's callback message: a click opens the menu,
// unless a box the tray owns or the menu is open, or the tray quits, e.g.
// a click queued before; that click is dropped.
func (t *tray) trayClick(lparam uintptr) {
	if t.modal || t.quitting {
		return
	}

	switch lparam & loWordMask {
	case wmLButtonUp, wmRButtonUp:
		t.showMenu()
	}
}

// tick quits once opts.Quit is closed, and refreshes otherwise. It shows
// one balloon at most, and of the ones it asks for, none within
// balloonGap of the last shown: one shown takes the place of the one
// before on screen. The others wait for a later tick: what they tell is
// asked for only as they show, so that nothing told once is lost.
func (t *tray) tick() {
	select {
	case <-t.opts.Quit:
		t.quit()
	default:
		before := t.shownAt
		t.refresh()

		if t.shownAt.Equal(before) && time.Since(t.shownAt) >= balloonGap {
			_ = t.sayRestart() || t.sayWarning() || t.sayNotice() || t.sayRoutesProblem()
		}

		t.installDue()
	}
}

// notice is what the updates tell, "" for nothing.
func (t *tray) notice() string {
	if t.opts.Notice == nil {
		return ""
	}

	return t.opts.Notice()
}

// sayNotice shows what the updates tell, if anything, in a balloon,
// while none waits for the icon; it waits meanwhile. It reports whether
// it showed one.
func (t *tray) sayNotice() bool {
	if t.pending != nil {
		return false
	}

	n := t.notice()
	if n == "" {
		return false
	}

	t.balloon(updatesTitle, n, niifInfo)

	return true
}

// sayRoutesProblem shows why the routes don't reach the avionics, if
// RoutesProblem tells, in a balloon, while none waits for the icon; it
// waits meanwhile. It reports whether it showed one.
func (t *tray) sayRoutesProblem() bool {
	if t.pending != nil || t.opts.RoutesProblem == nil {
		return false
	}

	p := t.opts.RoutesProblem()
	if p == "" {
		return false
	}

	t.balloon(routesProblemTitle, p, niifWarning)

	return true
}

// warningTitle is the title of a warning's balloon, see Options.Warning.
const warningTitle = "SkyDemonConnect warning"

// sayWarning shows what to warn of, if anything, in a warning balloon,
// while none waits for the icon; it waits meanwhile. It reports whether
// it showed one.
func (t *tray) sayWarning() bool {
	if t.pending != nil || t.opts.Warning == nil {
		return false
	}

	w := t.opts.Warning()
	if w == "" {
		return false
	}

	t.opts.Log.Printf("tray: warning: %s", w)
	t.balloon(warningTitle, w, niifWarning)

	return true
}

// installDue quits the tray to install an update, once it is due, while
// no box or menu is open: what one shows, or is typed in it, would go.
func (t *tray) installDue() {
	if t.opts.UpdateDue == nil || t.modal || t.quitting || !t.opts.UpdateDue() {
		return
	}

	t.opts.Log.Printf("tray: quitting to install an update")
	t.quit()
}

// welcome is the welcome balloon's text: without the advice to tick
// Start with MSFS while it is ticked, and with the plugin installed
// already, also that MSFS needs a restart, which a balloon of its own
// right after would replace.
func (t *tray) welcome() string {
	text := welcomeText
	if filepath.IsAbs(t.opts.ExePath) && t.startState(t.installs()) == exexml.Ours {
		text = welcomeStartsText
	}

	if t.pluginInstalled() {
		return text + " " + restartText
	}

	return text
}

// pluginInstalled reports, once, whether the plugin was installed while
// MSFS ran.
func (t *tray) pluginInstalled() bool {
	return t.opts.PluginInstalled != nil && t.opts.PluginInstalled()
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

// handle handles a message of the tray's window, as its procedure, and
// returns the procedure's result, with whether it handled it; Windows
// handles the others, and those of a change of scaling too.
func (t *tray) handle(message uint32, wparam, lparam uintptr) (uintptr, bool) {
	if r, ok := win.EndSession(message, wparam, t.endSession); ok {
		return r, true
	}

	switch {
	case message == wmTray:
		t.trayClick(lparam)
	case message == wmNote:
		t.showNote()
	case message == wmDisplayChange, message == wmSettingChange, message == wmDpiChanged:
		t.scalingMaybeChanged()

		return 0, false
	case message == wmTimer:
		t.tick()
	case message == wmClose:
		t.quit()
	case t.taskbarCreated != 0 && uintptr(message) == t.taskbarCreated:
		t.explorerRestarted()
	default:
		return 0, false
	}

	return 0, true
}

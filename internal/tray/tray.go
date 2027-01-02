package tray

import (
	"errors"
	"image"
	"log"
	"sync/atomic"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/balloon"
	"github.com/saschagrunert/skydemon-connect/internal/feed"
	"github.com/saschagrunert/skydemon-connect/internal/icon"
	"github.com/saschagrunert/skydemon-connect/internal/win"
)

// The tray's state machine: what it shows, when and in which order, the
// menu's commands and its quitting, behind ui, which Win32 is on Windows,
// so that it is tested on any OS.

// iconNotShownText is logged when the icon couldn't be shown.
const iconNotShownText = "Shell_NotifyIcon failed"

// ErrStopped is Run's error, wrapped, when the tray, shown, stopped
// working, e.g. hours later, unlike one that couldn't be shown at all.
// Short, it follows "tray: " in the log.
var ErrStopped = errors.New("stopped")

// The window's messages.
const (
	wmClose         = win.WMClose
	wmSettingChange = 0x001A
	wmDisplayChange = 0x007E
	wmTimer         = 0x0113
	wmDpiChanged    = 0x02E0
	wmLButtonUp     = 0x0202
	wmRButtonUp     = 0x0205
	// ninBalloonUserClick (NIN_BALLOONUSERCLICK) comes, as the icon's
	// callback, once a balloon was clicked.
	ninBalloonUserClick = 0x0405
	wmApp               = 0x8000
	wmTray              = wmApp + 1
	wmNote              = wmApp + 2
	loWordMask          = 0xFFFF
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
	// menu shows items at the cursor until it closes, and returns the
	// command picked, 0 for none. endMenu closes it.
	menu(items []menuItem) int
	endMenu()
	// box shows text in a box the tray window owns, an error with isErr,
	// until it is closed, and warning so one that starts with a warning;
	// confirm asks text in one, with Yes and No, and reports whether Yes
	// was clicked.
	box(text string, isErr bool)
	warning(text string)
	confirm(text string) bool
	// confirmNo is confirm with No the default button, which Enter
	// clicks.
	confirmNo(text string) bool
	// form shows f in a window the tray window owns, and reports whether
	// OK took it, which fills it in.
	form(f *win.Form) (bool, error)
	// open opens a file in the program registered for its kind.
	open(path string) error
}

// FormRoute is a route of the newest file, for the routes' submenus, see
// Options.FormRoutes: its Number in the file, from 1, its Name, e.g.
// "EDMK-EDNV", "" for none, and whether it is the route handed out now.
type FormRoute struct {
	Number int
	Name   string
	Now    bool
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
	// Help, called by "Help…", opens the docs in the browser in the
	// background, and hands what to tell, should that fail, to report as
	// VATSIM does.
	Help func(report func(text string, isErr bool))
	// Window, called by "Open the EFB page in a window", opens that in the
	// browser in the background, and hands what to tell, should that fail,
	// to report as VATSIM does.
	Window func(report func(text string, isErr bool))
	// MSFSStarts, if set, reports whether MSFS starts this copy, Start
	// with MSFS ticked, for the welcome.
	MSFSStarts func() bool
	// Settings, if set, is the settings window of Settings…, made anew
	// each time it opens.
	Settings func() *SettingsWindow
	// Restart, if set, has the app start again, as it was started, once
	// the tray quit, which it does right after: the pilot said so, asked
	// after a change of the settings that waits for the next start, see
	// Told.Restart. Nil never asks.
	Restart func()
	// Destinations, if set, returns where positions go, one menu line
	// each, e.g. "UDP: 127.0.0.1, 192.168.1.255" (the default port left
	// out).
	Destinations func() []string
	// RouteStatus, if set, returns the menu lines below Destinations of
	// the route handed out and the GTN's files, e.g. "Route: EDDP-EDAC",
	// asked each time the menu opens: each at most MaxMenuLine bytes.
	RouteStatus func() []string
	// VATSIM, called by "File on VATSIM…", opens VATSIM's flight plan form
	// filled in with the newest route in the background, and hands what to
	// tell instead to report, from any goroutine: it must not block, as the
	// route is read only then. The tray shows that in a box of its own.
	// route is the number of the route of the newest file picked in the
	// item's submenu, see FormRoutes, 0 for the route handed out. Nil,
	// with -no-route, greys the item out.
	VATSIM func(route int, revision string, report func(text string, isErr bool))
	// CopyPlan, called by "Copy ICAO flight plan", copies the ICAO flight
	// plan of the newest route to the clipboard in the background, and
	// hands what to tell to report as VATSIM does, also once copied. Nil,
	// with -no-route, greys the item out.
	CopyPlan func(route int, revision string, report func(text string, isErr bool))
	// SimBrief, called by "Plan in SimBrief…", opens SimBrief's dispatch
	// page filled in with the newest route as VATSIM opens VATSIM's form.
	// Nil, with -no-route, greys the item out.
	SimBrief func(route int, revision string, report func(text string, isErr bool))
	// Charts, called by "Open in Navigraph Charts…", opens that with the
	// newest route as VATSIM opens VATSIM's form. Nil, with -no-route,
	// greys the item out.
	Charts func(route int, revision string, report func(text string, isErr bool))
	// Planner, called by "Open in the planner…", opens the planner's page
	// with the route handed out, and the others of its trip, in the
	// background, and hands what to tell instead to report as VATSIM does.
	// Nil, with -no-route, greys the item out.
	Planner func(report func(text string, isErr bool))
	// Report, called by "Save a problem report", saves the logs, and what the
	// form for one asks of the PC, as one zip in the background, and tells of
	// it as MSFSPlan does. Nil leaves the item out.
	Report func(report func(text string, isErr bool), saved func(text, folder string))
	// FormRoutes, if set, returns the routes of the newest file VATSIM's
	// form, SimBrief's page and Navigraph Charts can be filled in with,
	// asked each time the menu opens: with two or more, File on VATSIM,
	// Copy ICAO flight plan, Plan in SimBrief and Open in Navigraph Charts
	// are submenus of them. Each item sends its Number and the revision
	// returned with the list to VATSIM, CopyPlan, SimBrief, Charts or
	// UseRoute. Now marks the route handed out.
	FormRoutes func() ([]FormRoute, string)
	// UseRoute, called by an item of "Route for the avionics", there while
	// FormRoutes has two or more, hands out that route in the background,
	// and hands what to tell instead to report as VATSIM does. Nil, with
	// -no-route, leaves the submenu out.
	UseRoute func(route int, revision string, report func(text string, isErr bool))
	// Import, called by "Import latest SimBrief plan", saves the pilot's
	// latest SimBrief plan into SkyDemon's routes in the background, and
	// hands what to tell to report as VATSIM does, or with a warning to
	// warn, whose box has the yellow icon, unless it tells it in a balloon
	// of its own; or a question to ask, in a box with Yes and No, whose
	// reply the tray hands answer, on its thread, with whether the
	// pilot gave it: not for a box never shown, e.g. as the tray quits,
	// answered from where it was dropped, so answer must not block. Nil
	// greys the item out.
	Import func(
		report func(text string, isErr bool),
		warn func(text string),
		ask func(text string, answer func(yes, answered bool)),
	)
	// MSFSPlan, called by "Save route for MSFS", saves the newest route as
	// a flight plan for MSFS's World Map in the background, and hands what
	// to tell to report as VATSIM does, or, once saved, to saved, with the
	// folder: the box then offers to open it. Nil, with -no-route, greys
	// the item out.
	MSFSPlan func(report func(text string, isErr bool), saved func(text, folder string))
	// SessionEnd, if set, is called when Windows ends the session (logoff,
	// shutdown): the process may be ended as soon as the tray handled
	// that, so stop the work there; Run returns too, if there is time.
	SessionEnd func()
	// Log receives what the tray does.
	Log *log.Logger
	// Auto: started by MSFS, or by Windows at logon; no welcome balloon.
	Auto bool
	// PluginInstalled, if set, reports once that SkyDemonConnect's MSFS
	// plugin was installed while MSFS ran, which loads it only at its
	// next start: a balloon then says to restart MSFS. Asked once a
	// second, after the welcome.
	PluginInstalled func() bool
	// CheckUpdates, if set, is Check for updates now, asked for each time
	// the menu opens.
	CheckUpdates func() Command
	// Greeting, if set, is asked once at the start for a balloon to show
	// in place of the welcome, nil for none, e.g. of the update just
	// installed.
	Greeting func() *balloon.Balloon
	// Balloons, if set, are asked once a second, after the welcome, in
	// their order, for a balloon to show, nil for none, while none waits
	// for the icon: the first that has one shows it, and the ones after
	// it aren't asked until a later tick, so that nothing told once is
	// lost. A nil one is left out. E.g. a warning, a file saved, what
	// the updates tell, or why the routes don't reach the avionics.
	Balloons []func() *balloon.Balloon
	// UpdateDue, if set, is asked once a second while no box or menu is
	// open: true quits the tray, as Quit does, to install an update.
	UpdateDue func() bool
	// Started, if set, is called once the tray's window is made, before
	// the welcome: the app runs.
	Started func()
	// Quiet, if set, is asked as the feed fails with problem whether its
	// balloon is left out, as the caller tells it elsewhere, e.g. while
	// MSFS runs: the icon and its tooltip show it all the same.
	Quiet func(problem string) bool
}

// tray is the tray's state, kept on the tray's thread but for what report
// uses.
type tray struct {
	// balloons are the balloon pending and the one shown last, see
	// balloon.go.
	balloons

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
	// check is Check for updates now of the menu open last.
	check Command
}

// newTray is the tray of opts, whose Win32 calls u makes.
func newTray(opts *Options, u ui) *tray {
	return &tray{opts: *opts, ui: u, icons: map[feed.Kind]uintptr{}, notes: make(chan note, 1)}
}

// greet shows what the updates tell, e.g. of the update just installed,
// or else the welcome; neither when MSFS started the app, nor before a
// problem balloon. A click on the welcome opens the settings, unless
// Start with MSFS, which it says to tick there, is ticked.
func (t *tray) greet() {
	if t.opts.Auto || t.status.last == feed.Failed {
		return
	}

	if t.opts.Greeting != nil {
		if b := t.opts.Greeting(); b != nil {
			t.say(b)

			return
		}
	}

	starts := t.opts.MSFSStarts != nil && t.opts.MSFSStarts()

	var click func() error
	if !starts {
		click = func() error {
			t.openSettings()

			return nil
		}
	}

	t.balloonWith(
		balloonText{title: welcomeTitle, text: t.welcome(starts), flags: niifInfo}, click)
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
	t.whileOpen(func() { t.ui.box(text, isErr) })
}

// whileOpen is owned of the box that show shows.
func (t *tray) whileOpen(show func()) {
	t.modal = true

	show()

	t.modal = false
	t.showHeld()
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

	if st.Kind == feed.Failed && (t.opts.Quiet == nil || !t.opts.Quiet(st.Err)) {
		t.balloon(ProblemTitle, st.Err, niifError)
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
	case ninBalloonUserClick:
		t.balloonClicked()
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
			_ = t.sayRestart() || t.sayNext()
		}

		t.installDue()
	}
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
// Start with MSFS while MSFS starts this copy, as starts tells, and with
// the plugin installed already, first that MSFS needs a restart.
func (t *tray) welcome(starts bool) string {
	restart := t.pluginInstalled()

	switch {
	case restart && starts:
		return welcomeRestartStartsText
	case restart:
		return welcomeRestartText
	case starts:
		return welcomeStartsText
	}

	return welcomeText
}

// pluginInstalled reports, once, whether the plugin was installed while
// MSFS ran.
func (t *tray) pluginInstalled() bool {
	return t.opts.PluginInstalled != nil && t.opts.PluginInstalled()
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

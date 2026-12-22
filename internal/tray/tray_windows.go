//go:build windows

package tray

import (
	"fmt"
	"image"
	"os"
	"runtime"

	"github.com/saschagrunert/skydemon-connect/internal/win"
)

const (
	timerID = 1
	tickMS  = 1000
	iconID  = 1
	// defaultIconSize is the small icon size at 100 % scaling, when
	// Windows doesn't tell the window's.
	defaultIconSize = 16
)

// className is the tray window's class.
const className = "SkyDemonConnectTray"

// QuitUnelevated asks the copy running, by its tray window, to quit, as
// Quit would, if it doesn't run elevated, and reports whether it asked:
// for a copy MSFS run as administrator started, which the one running
// can't reach. One elevated, or one that can't be told, e.g. without a
// tray, as with -console, is left be. A copy elevated can post to one
// that isn't, not the other way round.
func QuitUnelevated() bool {
	hwnd, pid := otherWindow()
	if hwnd == 0 {
		return false
	}

	elevated, err := win.ProcessElevated(pid)
	if err != nil || elevated {
		return false
	}

	return win.PostMessage(hwnd, wmClose)
}

// Shown reports whether another copy's tray window is there: that copy
// runs, and won't end soon, as one that quits closes its window before
// the slow part of its end.
func Shown() bool {
	hwnd, _ := otherWindow()

	return hwnd != 0
}

// otherWindow is the tray window of another copy, and its process, 0 for
// none.
func otherWindow() (uintptr, uint32) {
	hwnd := win.FindWindow(className)
	if hwnd == 0 {
		return 0, 0
	}

	pid := win.WindowProcess(hwnd)
	if pid == 0 || int(pid) == os.Getpid() {
		return 0, 0
	}

	return hwnd, pid
}

// Run shows the tray icon and runs the message loop until the user quits or
// opts.Quit is closed. It runs once per process. A loop that fails once
// the icon was shown returns ErrStopped, wrapped.
func Run(opts *Options) error {
	// The window and its message loop must stay on one OS thread.
	runtime.LockOSThread()

	defer runtime.UnlockOSThread()

	w := &winUI{}
	t := newTray(opts, w)

	// ShellExecute, for Open log, may use shell extensions that need COM
	// on this thread. The exe's manifest makes it DPI aware.
	defer win.InitShellCOM()()

	// Whichever way Run ends, nothing is left behind: no icon, and no
	// window or timer that a later message box's loop would still serve.
	defer t.destroy()

	err := w.create(t)
	if err != nil {
		return err
	}

	if opts.Started != nil {
		opts.Started()
	}

	t.greet()

	err = win.MessageLoop()
	if err != nil {
		return fmt.Errorf("%w: %w", ErrStopped, err)
	}

	return nil
}

// winUI is the tray's ui of Win32 calls, for its window hwnd.
type winUI struct {
	hwnd uintptr
	nid  win.NotifyIconData
	// timer: the refresh timer is set, to be killed.
	timer bool
	// dialogs shows the settings window, made at the first.
	dialogs *win.Dialogs
}

var _ ui = (*winUI)(nil)

// create makes the window of t, whose procedure is t's, its icons and
// the timer, and shows the icon.
func (w *winUI) create(t *tray) error {
	hwnd, err := win.HiddenWindow(className, "SkyDemonConnect", t.wndProc)
	if err != nil {
		return err
	}

	w.hwnd = hwnd
	t.window.Store(hwnd)
	t.taskbarCreated = w.allowShellMessages()

	err = t.makeIcons()
	if err != nil {
		return err
	}

	// The timer first: without it, an icon added now would stay forever.
	err = win.SetTimer(hwnd, timerID, tickMS)
	if err != nil {
		return err
	}

	w.timer = true

	w.nid.SetOwner(hwnd, iconID, wmTray)

	t.refresh()

	return nil
}

// allowShellMessages registers TaskbarCreated (Explorer restarted), which
// it returns, and lets Explorer's messages through: when the app runs
// elevated (started by an elevated MSFS), UIPI drops them, as Explorer
// runs unelevated.
func (w *winUI) allowShellMessages() uintptr {
	taskbarCreated := win.RegisterWindowMessage("TaskbarCreated")

	for _, m := range []uintptr{taskbarCreated, wmTray} {
		if m != 0 {
			win.AllowMessage(w.hwnd, m)
		}
	}

	return taskbarCreated
}

// wndProc is the window procedure. Run creates the window once per
// process, so the callback, of which Windows allows a limited number, is
// made once too.
func (t *tray) wndProc(hwnd uintptr, message uint32, wparam, lparam uintptr) uintptr {
	if r, ok := t.handle(message, wparam, lparam); ok {
		return r
	}

	return win.DefWindowProc(hwnd, message, wparam, lparam)
}

func (*winUI) post(hwnd uintptr, message uint32) bool { return win.PostMessage(hwnd, message) }

func (*winUI) postQuit() { win.PostQuit() }

func (w *winUI) closeWindow() {
	if w.timer {
		win.KillTimer(w.hwnd, timerID)
		w.timer = false
	}

	if w.hwnd != 0 {
		win.DestroyWindow(w.hwnd)
		w.hwnd = 0
	}
}

func (w *winUI) notify(operation uint32, icon *notifyIcon) bool {
	w.nid.Flags = icon.flags
	w.nid.Icon = icon.icon
	win.CopyUTF16(w.nid.Tip[:], icon.tip)
	w.nid.InfoFlags = icon.infoFlags
	win.CopyUTF16(w.nid.InfoTitle[:], icon.infoTitle)
	win.CopyUTF16(w.nid.Info[:], icon.info)

	return win.ShellNotifyIcon(operation, &w.nid)
}

// iconSize is the small icon's size at the scaling of the hidden window's
// monitor, which Windows puts on the primary one: so it assumes the
// notification area is there too. On a taskbar on another monitor of
// another scaling, Windows scales the icon to fit.
func (w *winUI) iconSize() int {
	size := win.SmallIconSize(w.hwnd)
	if size == 0 {
		return defaultIconSize
	}

	return size
}

func (*winUI) drawIcon(img *image.NRGBA) (uintptr, error) { return win.MakeIcon(img) }

func (*winUI) destroyIcon(h uintptr) { win.DestroyIcon(h) }

func (w *winUI) menu(items []menuItem) int {
	handle := win.NewMenu()
	defer handle.Destroy()

	for _, item := range items {
		appendMenu(handle, item)
	}

	return handle.Track(w.hwnd)
}

func (*winUI) endMenu() { win.EndMenu() }

func (w *winUI) box(text string, isErr bool) {
	if isErr {
		win.ShowErrorFor(w.hwnd, text)
	} else {
		win.ShowInfoFor(w.hwnd, text)
	}
}

func (w *winUI) warning(text string) { win.ShowWarningFor(w.hwnd, text) }

func (w *winUI) confirm(text string) bool { return win.AskFor(w.hwnd, text) }

func (w *winUI) confirmNo(text string) bool { return win.AskNoFirst(w.hwnd, text) }

func (w *winUI) form(f *win.Form) (bool, error) {
	if w.dialogs == nil {
		w.dialogs = win.NewDialogs()
	}

	ok, err := w.dialogs.Form(w.hwnd, f)
	if err != nil {
		return false, fmt.Errorf("settings window: %w", err)
	}

	return ok, nil
}

func (*winUI) open(path string) error { return win.Open(path) }

// appendMenu appends item to the menu handle, greyed out without its
// command.
func appendMenu(handle win.Menu, item menuItem) {
	if item.separator {
		handle.AppendSeparator()

		return
	}

	if item.sub != nil {
		appendSubmenu(handle, item)

		return
	}

	handle.Append(menuText(item.text), item.id, item.id == 0)
}

// appendSubmenu appends item, of a submenu, to the menu handle: the
// submenu is the menu's from then on, which destroys it with itself. One
// that can't be made is greyed out.
func appendSubmenu(handle win.Menu, item menuItem) {
	text := menuText(item.text)

	sub := win.NewMenu()
	if sub == 0 {
		handle.Append(text, 0, true)

		return
	}

	for _, child := range item.sub.items {
		appendMenu(sub, child)
	}

	if !handle.AppendSubmenu(text, sub) {
		sub.Destroy()
	}
}

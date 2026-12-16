//go:build windows

package tray

import (
	"fmt"
	"image"
	"os"
	"runtime"
	"unsafe"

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
	hwnd, _, _ := procFindWindowW.Call(uintptr(unsafe.Pointer(win.UTF16Ptr(className))), 0)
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
	nid  notifyIconData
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
	if r, _, err := procSetTimer.Call(hwnd, timerID, tickMS, 0); r == 0 {
		return fmt.Errorf("SetTimer: %w", err)
	}

	w.timer = true

	w.nid.Size = uint32(unsafe.Sizeof(w.nid))
	w.nid.Wnd = hwnd
	w.nid.ID = iconID
	w.nid.CallbackMessage = wmTray

	t.refresh()

	return nil
}

// allowShellMessages registers TaskbarCreated (Explorer restarted), which
// it returns, and lets Explorer's messages through: when the app runs
// elevated (started by an elevated MSFS), UIPI drops them, as Explorer
// runs unelevated.
func (w *winUI) allowShellMessages() uintptr {
	name := win.UTF16Ptr("TaskbarCreated")
	taskbarCreated, _, _ := procRegisterWindowMessageW.Call(uintptr(unsafe.Pointer(name)))

	for _, m := range []uintptr{taskbarCreated, wmTray} {
		if m != 0 {
			_, _, _ = procChangeWindowMsgFilter.Call(w.hwnd, m, msgfltAllow, 0)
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

func (*winUI) postQuit() { _, _, _ = procPostQuitMessage.Call(0) }

func (w *winUI) closeWindow() {
	if w.timer {
		_, _, _ = procKillTimer.Call(w.hwnd, timerID)
		w.timer = false
	}

	if w.hwnd != 0 {
		_, _, _ = procDestroyWindow.Call(w.hwnd)
		w.hwnd = 0
	}
}

func (w *winUI) notify(operation uint32, icon *notifyIcon) bool {
	w.nid.Flags = icon.flags
	w.nid.Icon = icon.icon
	copyUTF16(w.nid.Tip[:], icon.tip)
	w.nid.InfoFlags = icon.infoFlags
	copyUTF16(w.nid.InfoTitle[:], icon.infoTitle)
	copyUTF16(w.nid.Info[:], icon.info)

	r, _, _ := procShellNotifyIconW.Call(uintptr(operation), uintptr(unsafe.Pointer(&w.nid)))

	return r != 0
}

// iconSize is the small icon's size at the scaling of the hidden window's
// monitor, which Windows puts on the primary one: so it assumes the
// notification area is there too. On a taskbar on another monitor of
// another scaling, Windows scales the icon to fit.
func (w *winUI) iconSize() int {
	if procGetDpiForWindow.Find() == nil && procGetSystemMetricsForDpi.Find() == nil {
		dpi, _, _ := procGetDpiForWindow.Call(w.hwnd)
		if dpi != 0 {
			size, _, _ := procGetSystemMetricsForDpi.Call(smCxSmIcon, dpi)
			if size != 0 {
				return int(size)
			}
		}
	}

	size, _, _ := procGetSystemMetrics.Call(smCxSmIcon)
	if size == 0 {
		return defaultIconSize
	}

	return int(size)
}

func (*winUI) drawIcon(img *image.NRGBA) (uintptr, error) { return makeIcon(img) }

func (*winUI) destroyIcon(h uintptr) { _, _, _ = procDestroyIcon.Call(h) }

func (w *winUI) menu(items []menuItem) int {
	handle, _, _ := procCreatePopupMenu.Call()
	defer func() { _, _, _ = procDestroyMenu.Call(handle) }()

	for _, item := range items {
		appendMenu(handle, item)
	}

	cmd := w.trackMenu(handle)

	_ = win.PostMessage(w.hwnd, wmNull)

	return cmd
}

// trackMenu shows the menu handle at the cursor until it closes, and
// returns the command picked, 0 for none.
func (w *winUI) trackMenu(handle uintptr) int {
	var pt point

	_, _, _ = procGetCursorPos.Call(uintptr(unsafe.Pointer(&pt)))
	// Without this the menu doesn't close when clicking elsewhere.
	win.SetForeground(w.hwnd)

	x, y := uintptr(pt.X), uintptr(pt.Y) //nolint:gosec // screen coordinates, an int in C

	cmd, _, _ := procTrackPopupMenu.Call(
		handle,
		tpmReturnCmd|tpmNoNotify|tpmRightButton,
		x,
		y,
		0,
		w.hwnd,
		0,
	)

	return int(cmd)
}

func (*winUI) endMenu() { _, _, _ = procEndMenu.Call() }

func (w *winUI) box(text string, isErr bool) {
	if isErr {
		win.ShowErrorFor(w.hwnd, text)
	} else {
		win.ShowInfoFor(w.hwnd, text)
	}
}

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
func appendMenu(handle uintptr, item menuItem) {
	if item.separator {
		_, _, _ = procAppendMenuW.Call(handle, mfSeparator, 0, 0)

		return
	}

	if item.sub != nil {
		appendSubmenu(handle, item)

		return
	}

	flags := uintptr(mfString)
	if item.id == 0 {
		flags |= mfGrayed
	}

	p := win.UTF16Ptr(menuText(item.text))
	_, _, _ = procAppendMenuW.Call(handle, flags, uintptr(item.id), uintptr(unsafe.Pointer(p)))
}

// appendSubmenu appends item, of a submenu, to the menu handle: the
// submenu is the menu's from then on, which destroys it with itself. One
// that can't be made is greyed out.
func appendSubmenu(handle uintptr, item menuItem) {
	p := win.UTF16Ptr(menuText(item.text))

	sub, _, _ := procCreatePopupMenu.Call()
	if sub == 0 {
		_, _, _ = procAppendMenuW.Call(handle, mfString|mfGrayed, 0, uintptr(unsafe.Pointer(p)))

		return
	}

	for _, child := range item.sub.items {
		appendMenu(sub, child)
	}

	r, _, _ := procAppendMenuW.Call(handle, mfString|mfPopup, sub, uintptr(unsafe.Pointer(p)))
	if r == 0 {
		_, _, _ = procDestroyMenu.Call(sub)
	}
}

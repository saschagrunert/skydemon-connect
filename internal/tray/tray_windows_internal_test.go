//go:build windows

package tray

import (
	"errors"
	"image"
	"log"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync/atomic"
	"syscall"
	"testing"
	"time"
	"unicode/utf16"
	"unsafe"

	"github.com/saschagrunert/skydemon-connect/internal/exexml"
	"github.com/saschagrunert/skydemon-connect/internal/feed"
	"github.com/saschagrunert/skydemon-connect/internal/icon"
	"github.com/saschagrunert/skydemon-connect/internal/testutil"
	"github.com/saschagrunert/skydemon-connect/internal/win"
)

func TestCopyUTF16(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		name string
		in   string
		size int
		want []uint16
	}{
		{"fits", "ab", 4, []uint16{'a', 'b', 0, 0}},
		{"exact", "abc", 4, []uint16{'a', 'b', 'c', 0}},
		{"truncated", "abcdef", 4, []uint16{'a', 'b', 'c', 0}},
		{"empty", "", 2, []uint16{0, 0}},
		{"NUL inside", "a\x00b", 3, []uint16{0, 0, 0}},
		// U+1F6E9 (small airplane) is the pair D83D DEE9.
		{"pair fits", "a\U0001F6E9", 4, []uint16{'a', 0xD83D, 0xDEE9, 0}},
		{"pair cut", "ab\U0001F6E9", 4, []uint16{'a', 'b', 0, 0}},
		{"pair before cut", "a\U0001F6E9b", 4, []uint16{'a', 0xD83D, 0xDEE9, 0}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()

			dst := make([]uint16, tc.size)
			for i := range dst {
				dst[i] = 'x' // stale content must be cleared
			}

			copyUTF16(dst, tc.in)

			if !slices.Equal(dst, tc.want) {
				t.Errorf("got %x, want %x (%q)", dst, tc.want, string(utf16.Decode(dst)))
			}
		})
	}
}

// Every Win32 procedure exists: NewProc only looks a name up on the first
// call, which a typo would turn into a panic on a user's PC.
func TestProcsExist(t *testing.T) {
	t.Parallel()

	for _, p := range []*syscall.LazyProc{
		procRegisterClassExW, procCreateWindowExW, procDefWindowProcW, procGetMessageW,
		procTranslateMessage, procDispatchMessageW, procPostQuitMessage, procPostMessageW,
		procCreatePopupMenu, procAppendMenuW, procTrackPopupMenu, procDestroyMenu,
		procSetForegroundWindow, procGetCursorPos, procSetTimer, procKillTimer,
		procDestroyWindow, procCreateIconIndirect, procGetSystemMetrics,
		procRegisterWindowMessageW, procGetDpiForWindow, procGetSystemMetricsForDpi,
		procDestroyIcon, procShellNotifyIconW, procCreateDIBSection,
		procCreateBitmap, procDeleteObject, procChangeWindowMsgFilter, procGetModuleHandleW,
		procCoInitializeEx, procCoUninitialize,
	} {
		err := p.Find()
		if err != nil {
			t.Error(err)
		}
	}
}

func TestMakeIcon(t *testing.T) {
	t.Parallel()

	h, err := makeIcon(icon.Render(16, icon.Green, icon.Arrow))
	if err != nil || h == 0 {
		t.Fatalf("icon %x: %v", h, err)
	}

	_, err = makeIcon(image.NewNRGBA(image.Rect(0, 0, 16, 8)))
	if err == nil {
		t.Error("a non-square image was accepted")
	}
}

// The tooltip's room is NOTIFYICONDATAW's Tip, less its NUL.
func TestTooltipRoom(t *testing.T) {
	t.Parallel()

	if room := len(notifyIconData{}.Tip) - 1; room != tooltipRoom {
		t.Errorf("Tip holds %d characters, tooltipRoom is %d", room, tooltipRoom)
	}
}

// Start with MSFS ticks and unticks: each click flips the entry.
func TestToggleMSFS(t *testing.T) {
	t.Parallel()

	installs := exexml.Installs{filepath.Join(t.TempDir(), "exe.xml")}
	clicked := &tray{
		opts: Options{
			ExePath:  `C:\Tools\SkyDemonConnect\SkyDemonConnect.exe`,
			msfs:     installs,
			AutoArgs: []string{"-udp=auto,192.168.1.23:49002", "-name=My Sim"},
			Log:      testutil.Log(t),
		},
		// A message box would wait for a click that never comes.
		showError: func(text string) { t.Error(text) },
	}

	for _, want := range []exexml.State{exexml.Ours, exexml.Absent, exexml.Ours} {
		clicked.toggleMSFS()

		if got := installs.State(clicked.opts.ExePath, clicked.opts.AutoArgs); got != want {
			t.Fatalf("after a click: %v, want %v", got, want)
		}
	}

	// Another copy's entry: a click replaces it with this copy's.
	moved := &tray{opts: clicked.opts, showError: clicked.showError}
	moved.opts.ExePath = `C:\Moved\SkyDemonConnect.exe`

	if got := installs.State(moved.opts.ExePath, moved.opts.AutoArgs); got != exexml.Other {
		t.Fatalf("another copy's entry: %v", got)
	}

	moved.toggleMSFS()

	if got := installs.State(moved.opts.ExePath, moved.opts.AutoArgs); got != exexml.Ours {
		t.Errorf("after replacing: %v", got)
	}

	// The balloon after each click that replaces the entry, without the
	// icon there: it says options are gone only when the entry had some.
	// Each is a tray of its own, never a copy of one.
	plain := &tray{opts: moved.opts, showError: moved.showError}
	plain.opts.AutoArgs = nil

	again := &tray{opts: plain.opts, showError: plain.showError}
	again.opts.ExePath = `C:\Again\SkyDemonConnect.exe`

	withOpts := &tray{opts: moved.opts, showError: moved.showError}

	for _, step := range []struct {
		name    string
		clicked *tray
		want    string
	}{
		{"without options, replacing some", plain, addedMessage(nil, true)},
		{"moved, none before", again, addedMessage(nil, false)},
		{"with options, none before", withOpts, addedMessage(withOpts.opts.AutoArgs, false)},
	} {
		step.clicked.toggleMSFS()

		got := step.clicked.pending
		if got == nil || got.title != addedTitle || got.text != step.want {
			t.Errorf("%s: balloon %+v, want %q", step.name, got, step.want)
		}

		opts := step.clicked.opts
		if state := installs.State(opts.ExePath, opts.AutoArgs); state != exexml.Ours {
			t.Errorf("%s: %v after the click", step.name, state)
		}
	}
}

// Open log without a log, which the menu greys out, still only tells why.
func TestCommandOpenLogWithoutLog(t *testing.T) {
	t.Parallel()

	var shown []string

	clicked := &tray{
		opts:      Options{Log: testutil.Log(t)},
		showError: func(text string) { shown = append(shown, text) },
	}

	clicked.command(idLog)
	clicked.command(0) // a closed menu: nothing

	if !slices.Equal(shown, []string{noLogText}) {
		t.Errorf("shown %q", shown)
	}
}

var errNoBrowser = errors.New("no browser")

// File on VATSIM hands the click on; without, with -no-route, nothing
// happens. A log that doesn't open is told.
func TestCommandVATSIM(t *testing.T) {
	t.Parallel()

	var (
		filed  int
		shown  []string
		opened []string
	)

	clicked := &tray{
		opts: Options{
			Log: testutil.Log(t), VATSIM: func(func(string, bool)) { filed++ }, LogPath: `C:\x.log`,
		},
		showError: func(text string) { shown = append(shown, text) },
		open: func(u string) error {
			opened = append(opened, u)

			return errNoBrowser
		},
	}

	clicked.command(idVATSIM)
	clicked.command(idLog)

	clicked.opts.VATSIM = nil
	clicked.command(idVATSIM)

	if filed != 1 || !slices.Equal(opened, []string{`C:\x.log`}) ||
		!slices.Equal(shown, []string{`Could not open the log C:\x.log.`}) {
		t.Errorf("filed %d, opened %q, shown %q", filed, opened, shown)
	}
}

// While a box the tray owns is open, tray clicks are ignored: the menu
// can't run a second command meanwhile. (Without the box, a click would
// open the menu, which needs a desktop.)
func TestReportNote(t *testing.T) {
	t.Parallel()

	var errs, infos []string

	l, out := testutil.Logger()
	reported := &tray{
		opts:      Options{Log: l},
		showError: func(text string) { errs = append(errs, text) },
		showInfo:  func(text string) { infos = append(infos, text) },
		notes:     make(chan note, 1),
	}

	// One note waits at a time; it shows as an error or as information.
	reported.report("first", true)
	reported.report("second", false)
	reported.showNote()
	reported.showNote()

	reported.report("info", false)
	reported.showNote()

	// With a box open, a note isn't shown: boxes don't stack.
	reported.modal = true
	reported.report("hidden", true)
	reported.showNote()

	if !slices.Equal(errs, []string{"first"}) || !slices.Equal(infos, []string{"info"}) {
		t.Errorf("errors %q, information %q", errs, infos)
	}

	// What isn't shown is logged: a note dropped, or one without the
	// window, as here.
	for _, want := range []string{
		"tray: not shown, another note waits: second",
		"tray: not shown, the tray is closed: first",
	} {
		if !strings.Contains(out.String(), want) {
			t.Errorf("log %q, want %q", out.String(), want)
		}
	}
}

func TestTrayClickWhileModal(t *testing.T) {
	t.Parallel()

	clicked := &tray{opts: Options{Log: testutil.Log(t)}, modal: true}

	if r := clicked.wndProc(0, wmTray, 0, wmLButtonUp); r != 0 {
		t.Errorf("wndProc: %d", r)
	}
}

// Run creates the window and icons and shows the icon (on a runner without
// a desktop, Shell_NotifyIcon fails silently). When Windows ends the
// session, the tray lets it, calls SessionEnd once and returns. Run can
// only run once per process, so this is the one test of it.
func TestRun(t *testing.T) {
	t.Parallel()

	findWindow, sendMessage := user32.NewProc("FindWindowW"), user32.NewProc("SendMessageW")
	class := win.UTF16Ptr(className)
	threadProcessID := user32.NewProc("GetWindowThreadProcessId")
	ours := func(hwnd uintptr) bool {
		var pid uint32

		_, _, _ = threadProcessID.Call(hwnd, uintptr(unsafe.Pointer(&pid)))

		return int(pid) == os.Getpid()
	}

	// A running copy of the app mustn't get the messages; checked before
	// Run, so that no Run goroutine outlives the skipped test.
	if hwnd, _, _ := findWindow.Call(uintptr(unsafe.Pointer(class)), 0); hwnd != 0 {
		t.Skip("SkyDemonConnect is running on this PC")
	}

	// Run may still log after a failed test ended, where t.Output can't
	// be written to: the log goes to a buffer, shown at the end.
	var logs testutil.Buffer

	t.Cleanup(func() { t.Log(logs.String()) })

	l := log.New(&logs, "", 0)

	var ended atomic.Int32

	done := make(chan error, 1)

	go func() {
		done <- Run(&Options{
			Feed:       feed.New(feed.Outputs{}, l),
			Quit:       make(chan struct{}), // never closed
			Version:    "test",
			ExePath:    `C:\x.exe`,
			SessionEnd: func() { ended.Add(1) },
			Log:        l,
			Auto:       true,
		})
	}()

	var hwnd uintptr

	for deadline := time.Now().Add(10 * time.Second); hwnd == 0; {
		select {
		case err := <-done:
			t.Fatalf("Run returned early: %v", err)
		default:
		}

		if time.Now().After(deadline) {
			t.Fatal("no tray window")
		}

		time.Sleep(10 * time.Millisecond)

		hwnd, _, _ = findWindow.Call(uintptr(unsafe.Pointer(class)), 0)
		if hwnd != 0 && !ours(hwnd) {
			t.Fatal("another tray window appeared")
		}
	}

	send := func(message, wparam uintptr) uintptr {
		r, _, _ := sendMessage.Call(hwnd, message, wparam, 0)

		return r
	}

	if r := send(wmQueryEndSession, 0); r != 1 {
		t.Errorf("WM_QUERYENDSESSION: %d, want 1 (the session may end)", r)
	}

	send(wmEndSession, 0) // the session goes on after all

	if n := ended.Load(); n != 0 {
		t.Errorf("SessionEnd called %d times for a session that goes on", n)
	}

	send(wmEndSession, 1)

	if n := ended.Load(); n != 1 {
		t.Errorf("SessionEnd called %d times, want once", n)
	}

	select {
	case err := <-done:
		if err != nil {
			t.Fatal(err)
		}
	case <-time.After(10 * time.Second):
		t.Fatal("Run did not return after the session ended")
	}
}

// Without the icon, a balloon has nowhere to show: the latest one waits
// until the icon is added, e.g. that SimConnect.dll is missing.
func TestBalloonWithoutIcon(t *testing.T) {
	t.Parallel()

	noIcon := &tray{opts: Options{Log: testutil.Log(t)}}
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

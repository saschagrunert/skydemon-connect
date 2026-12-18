//go:build windows

package tray

import (
	"log"
	"os"
	"sync"
	"sync/atomic"
	"syscall"
	"testing"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/balloon"
	"github.com/saschagrunert/skydemon-connect/internal/feed"
	"github.com/saschagrunert/skydemon-connect/internal/testutil"
	"github.com/saschagrunert/skydemon-connect/internal/win"
)

// The tooltip's room is NOTIFYICONDATAW's Tip, less its NUL, and a
// balloon's text's its Info, with it.
func TestTooltipRoom(t *testing.T) {
	t.Parallel()

	if room := len(win.NotifyIconData{}.Tip) - 1; room != feed.TooltipRoom {
		t.Errorf("Tip holds %d characters, feed.TooltipRoom is %d", room, feed.TooltipRoom)
	}

	if size := len(win.NotifyIconData{}.Info); size != balloon.MaxText {
		t.Errorf("Info holds %d units, balloon.MaxText is %d", size, balloon.MaxText)
	}
}

// What the tray tells of the icon goes into NOTIFYICONDATAW as it is,
// also when Shell_NotifyIcon fails, as without a window.
func TestWinUINotify(t *testing.T) {
	t.Parallel()

	w := &winUI{}
	w.notify(nimModify, &notifyIcon{
		flags: nifInfo, icon: 7, tip: "tip", infoTitle: "title", info: "text", infoFlags: niifError,
	})

	if w.nid.Flags != nifInfo || w.nid.Icon != 7 || w.nid.InfoFlags != niifError ||
		syscall.UTF16ToString(w.nid.Tip[:]) != "tip" ||
		syscall.UTF16ToString(w.nid.InfoTitle[:]) != "title" ||
		syscall.UTF16ToString(w.nid.Info[:]) != "text" {
		t.Errorf("%+v", w.nid)
	}
}

// runOnce lets TestRun run Run once per process, which is all Run can:
// with -count=2, the second run is skipped.
//
//nolint:gochecknoglobals // once per process, as Run
var runOnce sync.Once

// Run creates the window and icons and shows the icon (on a runner without
// a desktop, Shell_NotifyIcon fails silently). When Windows ends the
// session, the tray lets it, calls SessionEnd once and returns. Run can
// only run once per process, so this is the one test of it.
func TestRun(t *testing.T) {
	t.Parallel()

	first := false

	runOnce.Do(func() { first = true })

	if !first {
		t.Skip("Run runs once per process, and ran in this one")
	}

	sendMessage := win.SystemDLL("user32.dll").NewProc("SendMessageW")
	ours := func(hwnd uintptr) bool { return int(win.WindowProcess(hwnd)) == os.Getpid() }

	// A running copy of the app mustn't get the messages; checked before
	// Run, so that no Run goroutine outlives the skipped test.
	if win.FindWindow(className) != 0 {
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
			SessionEnd: func() { ended.Add(1) },
			Log:        l,
			Auto:       true,
		})
	}()

	var hwnd uintptr

	if !testutil.WaitFor(10*time.Second, func() bool {
		select {
		case err := <-done:
			t.Fatalf("Run returned early: %v", err)
		default:
		}

		hwnd = win.FindWindow(className)
		if hwnd != 0 && !ours(hwnd) {
			t.Fatal("another tray window appeared")
		}

		return hwnd != 0
	}) {
		t.Fatal("no tray window")
	}

	send := func(message, wparam uintptr) uintptr {
		r, _, _ := sendMessage.Call(hwnd, message, wparam, 0)

		return r
	}

	if r := send(win.WMQueryEndSession, 0); r != 1 {
		t.Errorf("WM_QUERYENDSESSION: %d, want 1 (the session may end)", r)
	}

	send(win.WMEndSession, 0) // the session goes on after all

	if n := ended.Load(); n != 0 {
		t.Errorf("SessionEnd called %d times for a session that goes on", n)
	}

	send(win.WMEndSession, 1)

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

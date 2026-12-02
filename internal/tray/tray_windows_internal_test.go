//go:build windows

package tray

import (
	"image"
	"log"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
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
		procPostQuitMessage, procCreatePopupMenu, procAppendMenuW, procTrackPopupMenu,
		procDestroyMenu, procEndMenu, procGetCursorPos, procSetTimer, procKillTimer,
		procDestroyWindow, procCreateIconIndirect, procGetSystemMetrics,
		procRegisterWindowMessageW, procGetDpiForWindow, procGetSystemMetricsForDpi,
		procDestroyIcon, procShellNotifyIconW, procCreateDIBSection,
		procCreateBitmap, procDeleteObject, procChangeWindowMsgFilter, procFindWindowW,
		procCheckMenuRadioItem,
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

	if room := len(notifyIconData{}.Tip) - 1; room != feed.TooltipRoom {
		t.Errorf("Tip holds %d characters, feed.TooltipRoom is %d", room, feed.TooltipRoom)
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

// Removing the entry from one install's exe.xml but not the other's, a
// read-only one, says the other couldn't be changed, not that the app
// still starts with that MSFS, which can't be told.
func TestToggleMSFSPartlyRemoved(t *testing.T) {
	t.Parallel()

	steam := filepath.Join(t.TempDir(), "Microsoft Flight Simulator 2024", "exe.xml")
	store := filepath.Join(t.TempDir(), "Packages", "Microsoft.Limitless_8wekyb3d8bbwe",
		"LocalCache", "exe.xml")

	for _, path := range []string{steam, store} {
		err := os.MkdirAll(filepath.Dir(path), 0o750)
		if err != nil {
			t.Fatal(err)
		}
	}

	installs := exexml.Installs{store, steam}
	exe := `C:\Tools\SkyDemonConnect\SkyDemonConnect.exe`

	_, err := installs.Set(true, exe, nil)
	if err != nil {
		t.Fatal(err)
	}

	err = os.Chmod(store, 0o400)
	if err != nil {
		t.Fatal(err)
	}

	t.Cleanup(func() { _ = os.Chmod(store, 0o600) })

	var shown []string

	clicked := &tray{
		opts: Options{ExePath: exe, msfs: installs, Log: testutil.Log(t)},
		ui:   &fakeUI{onBox: func(text string, _ bool) { shown = append(shown, text) }},
	}

	clicked.toggleMSFS()

	want := "SkyDemonConnect no longer starts with Steam's MSFS, but the exe.xml of the " +
		"Microsoft Store's MSFS couldn't be changed:\n\n"
	if len(shown) != 1 || !strings.HasPrefix(shown[0], want) || clicked.pending != nil {
		t.Errorf("shown %q, want %q…; balloon %+v", shown, want, clicked.pending)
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

	findWindow, sendMessage := user32.NewProc("FindWindowW"), user32.NewProc("SendMessageW")
	class := win.UTF16Ptr(className)
	ours := func(hwnd uintptr) bool { return int(win.WindowProcess(hwnd)) == os.Getpid() }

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

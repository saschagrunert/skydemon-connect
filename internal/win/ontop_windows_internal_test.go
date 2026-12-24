//go:build windows

package win

import (
	"os"
	"path/filepath"
	"runtime"
	"slices"
	"strconv"
	"testing"
)

// A window is found by its class once it is shown, with its title and its
// process's executable, and is kept on top, or no longer, as it is told,
// hidden too.
func TestOnTop(t *testing.T) {
	t.Parallel()

	// The window belongs to this thread, which SetWindowPos then asks
	// directly.
	runtime.LockOSThread()

	defer runtime.UnlockOSThread()

	class := "SkyDemonConnectOnTopTest" + strconv.Itoa(os.Getpid())

	const title = "\u202aSkyDemonConnect\u202c"

	hwnd, err := HiddenWindow(class, title, DefWindowProc)
	if err != nil {
		t.Fatal(err)
	}

	defer DestroyWindow(hwnd)

	if got := VisibleWindows(class); got != nil {
		t.Errorf("hidden: found %v", got)
	}

	for _, on := range []bool{true, true, false} {
		err = SetOnTop(hwnd, on)
		if err != nil || OnTop(hwnd) != on {
			t.Errorf("on top %v, want %v: %v", OnTop(hwnd), on, err)
		}
	}

	const show = 0x40 // SWP_SHOWWINDOW

	_, _, _ = procSetWindowPos.Call(hwnd, 0, 0, 0, 0, 0, onlyOrder|show)

	if got := VisibleWindows(class); !slices.Equal(got, []uintptr{hwnd}) {
		t.Errorf("shown: found %v, want %v", got, hwnd)
	}

	if got := VisibleWindows(class + "1"); got != nil {
		t.Errorf("of another class: found %v", got)
	}

	if got := WindowText(hwnd); got != title {
		t.Errorf("title %q, want %q", got, title)
	}

	// Its folder may have a short name.
	exe, err := os.Executable()
	if got := WindowExe(hwnd); err != nil || filepath.Base(got) != filepath.Base(exe) {
		t.Errorf("exe %q, want %q, %v", got, exe, err)
	}
}

// A window that is gone has no title or executable, and can't be kept on
// top.
func TestOnTopGone(t *testing.T) {
	t.Parallel()

	if title, exe := WindowText(0), WindowExe(0); title != "" || exe != "" {
		t.Errorf("title %q, exe %q", title, exe)
	}

	if OnTop(0) || SetOnTop(0, true) == nil {
		t.Error("no window is on top")
	}
}

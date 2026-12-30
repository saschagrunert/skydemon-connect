//go:build windows

package win

import (
	"os"
	"runtime"
	"syscall"
	"testing"
	"unsafe"
)

// clipboardText is the text on the clipboard, "" for none.
func clipboardText(t *testing.T) string {
	t.Helper()

	runtime.LockOSThread()

	defer runtime.UnlockOSThread()

	if !openClipboard(0) {
		t.Fatal(errClipboardBusy)
	}

	defer func() { _, _, _ = procCloseClipboard.Call() }()

	mem, _, _ := user32.NewProc("GetClipboardData").Call(cfUnicodeText)
	if mem == 0 {
		return ""
	}

	size, _, _ := kernel32.NewProc("GlobalSize").Call(mem)

	p, _, err := procGlobalLock.Call(mem)
	if p == 0 || size < 2 {
		t.Fatalf("GlobalLock of %d bytes: %v", size, err)
	}

	defer func() { _, _, _ = procGlobalUnlock.Call(mem) }()

	text := make([]uint16, size/2)
	_, _, _ = procRtlMoveMemory.Call(uintptr(unsafe.Pointer(&text[0])), p,
		uintptr(len(text))*unsafe.Sizeof(text[0]))

	return syscall.UTF16ToString(text)
}

// A text copied is on the clipboard once the window that copied it is gone,
// in place of the one before; one with a NUL leaves that. In CI only: it
// replaces what the PC's clipboard holds.
func TestCopyText(t *testing.T) { //nolint:paralleltest // the one clipboard
	if os.Getenv("CI") == "" {
		t.Skip("replaces the clipboard's text: in CI only")
	}

	for _, text := range []string{"before", "(FPL-DEXXX-VG\r\n-DA40/L-S/S)", "Grüße ✈"} {
		err := CopyText(text)
		if err != nil {
			t.Fatal(err)
		}

		if got := clipboardText(t); got != text {
			t.Errorf("clipboard %q, want %q", got, text)
		}
	}

	err := CopyText("a\x00b")
	if err == nil || clipboardText(t) != "Grüße ✈" {
		t.Errorf("with a NUL: %v", err)
	}
}

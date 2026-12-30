//go:build windows

package win

import (
	"errors"
	"fmt"
	"runtime"
	"syscall"
	"time"
	"unsafe"
)

var (
	procOpenClipboard    = user32.NewProc("OpenClipboard")
	procCloseClipboard   = user32.NewProc("CloseClipboard")
	procEmptyClipboard   = user32.NewProc("EmptyClipboard")
	procSetClipboardData = user32.NewProc("SetClipboardData")
	procGlobalAlloc      = kernel32.NewProc("GlobalAlloc")
	procGlobalFree       = kernel32.NewProc("GlobalFree")
	procGlobalLock       = kernel32.NewProc("GlobalLock")
	procGlobalUnlock     = kernel32.NewProc("GlobalUnlock")
	procRtlMoveMemory    = kernel32.NewProc("RtlMoveMemory")
)

const (
	cfUnicodeText = 13     // CF_UNICODETEXT
	gmemMoveable  = 0x0002 // GMEM_MOVEABLE, which the clipboard needs
	// hwndMessage is HWND_MESSAGE, -3, the parent of a window that only
	// takes messages.
	hwndMessage = ^uintptr(2)
	// clipboardTries is how often the clipboard is tried, clipboardWait
	// apart: another program may have it open for a moment.
	clipboardTries = 20
	clipboardWait  = 25 * time.Millisecond
)

var errClipboardBusy = errors.New("another program is using the clipboard")

// CopyText puts text on the clipboard in place of what it holds, which
// stays as it is where that fails before.
func CopyText(text string) error {
	utf16, err := syscall.UTF16FromString(text)
	if err != nil {
		return fmt.Errorf("clipboard: %w", err)
	}

	// The clipboard and the window that opens it belong to a thread.
	runtime.LockOSThread()

	defer runtime.UnlockOSThread()

	// Opened without a window, the emptied clipboard has no owner, and
	// Windows may refuse the text.
	hwnd, _, err := procCreateWindowExW.Call(0, uintptr(unsafe.Pointer(UTF16Ptr("STATIC"))),
		0, 0, 0, 0, 0, 0, hwndMessage, 0, 0, 0)
	if hwnd == 0 {
		return fmt.Errorf("CreateWindowEx: %w", err)
	}
	defer DestroyWindow(hwnd)

	mem, err := globalText(utf16)
	if err != nil {
		return err
	}

	err = setClipboard(hwnd, mem)
	if err != nil {
		// Still ours: the clipboard owns only what it took.
		_, _, _ = procGlobalFree.Call(mem)
	}

	return err
}

// globalText is a copy of text, with its NUL, in memory the clipboard
// takes.
func globalText(text []uint16) (uintptr, error) {
	size := uintptr(len(text)) * unsafe.Sizeof(text[0])

	mem, _, err := procGlobalAlloc.Call(gmemMoveable, size)
	if mem == 0 {
		return 0, fmt.Errorf("GlobalAlloc: %w", err)
	}

	p, _, err := procGlobalLock.Call(mem)
	if p == 0 {
		_, _, _ = procGlobalFree.Call(mem)

		return 0, fmt.Errorf("GlobalLock: %w", err)
	}

	_, _, _ = procRtlMoveMemory.Call(p, uintptr(unsafe.Pointer(&text[0])), size)
	_, _, _ = procGlobalUnlock.Call(mem)

	return mem, nil
}

// setClipboard replaces what the clipboard holds with the text in mem,
// which it owns from then on, for the window hwnd of this thread.
func setClipboard(hwnd, mem uintptr) error {
	if !openClipboard(hwnd) {
		return errClipboardBusy
	}

	defer func() { _, _, _ = procCloseClipboard.Call() }()

	r, _, err := procEmptyClipboard.Call()
	if r == 0 {
		return fmt.Errorf("EmptyClipboard: %w", err)
	}

	r, _, err = procSetClipboardData.Call(cfUnicodeText, mem)
	if r == 0 {
		return fmt.Errorf("SetClipboardData: %w", err)
	}

	return nil
}

// openClipboard opens the clipboard for the window hwnd, and reports
// whether it could, see clipboardTries.
func openClipboard(hwnd uintptr) bool {
	for i := range clipboardTries {
		if i > 0 {
			time.Sleep(clipboardWait)
		}

		if r, _, _ := procOpenClipboard.Call(hwnd); r != 0 {
			return true
		}
	}

	return false
}

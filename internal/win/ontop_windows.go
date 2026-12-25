//go:build windows

package win

import (
	"fmt"
	"slices"
	"syscall"
	"unsafe"
)

var (
	procFindWindowExW   = user32.NewProc("FindWindowExW")
	procIsWindowVisible = user32.NewProc("IsWindowVisible")
	procGetWindowLongW  = user32.NewProc("GetWindowLongW")
	procSetWindowPos    = user32.NewProc("SetWindowPos")
)

const (
	// gwlExStyle is GWL_EXSTYLE, -20, a window's extended styles, and
	// wsExTopmost WS_EX_TOPMOST, that of one kept on top of the others.
	gwlExStyle  = ^uintptr(19)
	wsExTopmost = 0x8
	// hwndTopmost and hwndNoTopmost are HWND_TOPMOST, -1, and
	// HWND_NOTOPMOST, -2, which have SetWindowPos keep a window there or
	// not.
	hwndTopmost   = ^uintptr(0)
	hwndNoTopmost = ^uintptr(1)
	// onlyOrder is SWP_NOSIZE, SWP_NOMOVE and SWP_NOACTIVATE: the window
	// keeps its place and size, and the keyboard stays where it is, e.g.
	// with the sim.
	onlyOrder = 0x1 | 0x2 | 0x10
)

// VisibleWindows are the top-level windows of a class that are shown, also
// minimized, of any process, from front to back.
func VisibleWindows(class string) []uintptr {
	var asked, visible []uintptr

	of := UTF16Ptr(class)

	for after := uintptr(0); ; {
		hwnd, _, _ := procFindWindowExW.Call(0, after, uintptr(unsafe.Pointer(of)), 0)

		// Told again, as their order changed meanwhile.
		if hwnd == 0 || slices.Contains(asked, hwnd) {
			return visible
		}

		if r, _, _ := procIsWindowVisible.Call(hwnd); r != 0 {
			visible = append(visible, hwnd)
		}

		asked, after = append(asked, hwnd), hwnd
	}
}

// WindowExe is the path of the executable of the window hwnd's process, ""
// if unknown.
func WindowExe(hwnd uintptr) string {
	h, err := syscall.OpenProcess(queryLimited, false, WindowProcess(hwnd))
	if err != nil {
		return ""
	}

	defer func() { _ = syscall.CloseHandle(h) }()

	return processName(h)
}

// OnTop reports whether the window hwnd is kept on top of the others.
func OnTop(hwnd uintptr) bool {
	style, _, _ := procGetWindowLongW.Call(hwnd, gwlExStyle)

	return style&wsExTopmost != 0
}

// SetOnTop keeps the window hwnd on top of the others, or no longer, see
// keepOnTop, or returns why it isn't so. It waits for the window's process to
// take that.
func SetOnTop(hwnd uintptr, on bool) error {
	return keepOnTop(on, func(on bool) error {
		where := hwndNoTopmost
		if on {
			where = hwndTopmost
		}

		r, _, err := procSetWindowPos.Call(hwnd, where, 0, 0, 0, 0, onlyOrder)
		if r == 0 {
			return fmt.Errorf("SetWindowPos: %w", err)
		}

		return nil
	}, func() bool { return OnTop(hwnd) })
}

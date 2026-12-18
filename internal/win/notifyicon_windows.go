//go:build windows

package win

import (
	"syscall"
	"unsafe"
)

var procShellNotifyIconW = shell32.NewProc("Shell_NotifyIconW")

const (
	highSurrogateMin = 0xD800
	lowSurrogateMin  = 0xDC00
)

// NotifyIconData is NOTIFYICONDATAW in its Vista+ layout, a notification
// area icon for ShellNotifyIcon.
type NotifyIconData struct {
	Size            uint32
	Wnd             uintptr
	ID              uint32
	Flags           uint32
	CallbackMessage uint32
	Icon            uintptr
	Tip             [128]uint16
	State           uint32
	StateMask       uint32
	Info            [256]uint16
	TimeoutVersion  uint32
	InfoTitle       [64]uint16
	InfoFlags       uint32
	GUIDItem        [16]byte
	BalloonIcon     uintptr
}

// The size of the 64-bit SDK: a layout that differs fails the build.
var _ [976]byte = [unsafe.Sizeof(NotifyIconData{})]byte{}

// SetOwner makes d the icon id of the window hwnd, which gets its
// messages as callback, of its size, as ShellNotifyIcon needs.
func (d *NotifyIconData) SetOwner(hwnd uintptr, id, callback uint32) {
	d.Size = uint32(unsafe.Sizeof(*d))
	d.Wnd = hwnd
	d.ID = id
	d.CallbackMessage = callback
}

// ShellNotifyIcon adds, changes or removes, by operation, a NIM_ value,
// the notification area icon d, and reports whether it worked.
func ShellNotifyIcon(operation uint32, d *NotifyIconData) bool {
	r, _, _ := procShellNotifyIconW.Call(uintptr(operation), uintptr(unsafe.Pointer(d)))

	return r != 0
}

// CopyUTF16 copies s into a fixed buffer, truncating and NUL-terminating.
// A truncation never leaves half a surrogate pair behind.
func CopyUTF16(dst []uint16, s string) {
	u, err := syscall.UTF16FromString(s)
	if err != nil {
		u = []uint16{0}
	}

	if len(u) > len(dst) {
		u = u[:len(dst)]
		u[len(u)-1] = 0

		// A high surrogate whose low half was cut off.
		if n := len(u); n >= 2 && u[n-2] >= highSurrogateMin && u[n-2] < lowSurrogateMin {
			u[n-2] = 0
		}
	}

	copy(dst, u)
	clear(dst[len(u):])
}

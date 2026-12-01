//go:build windows

package win

import "unsafe"

// Window messages that both of the app's windows handle.
const (
	WMClose           = 0x0010
	WMQueryEndSession = 0x0011
	WMEndSession      = 0x0016
)

// WndClassEx is WNDCLASSEXW.
type WndClassEx struct {
	Size       uint32
	Style      uint32
	WndProc    uintptr
	ClsExtra   int32
	WndExtra   int32
	Instance   uintptr
	Icon       uintptr
	Cursor     uintptr
	Background uintptr
	MenuName   *uint16
	ClassName  *uint16
	IconSm     uintptr
}

// Msg is MSG.
type Msg struct {
	Hwnd    uintptr
	Message uint32
	WParam  uintptr
	LParam  uintptr
	Time    uint32
	Pt      struct{ X, Y int32 }
	Private uint32
}

// The sizes of the 64-bit SDK: a layout that differs fails the build.
var (
	_ [80]byte = [unsafe.Sizeof(WndClassEx{})]byte{}
	_ [48]byte = [unsafe.Sizeof(Msg{})]byte{}
)

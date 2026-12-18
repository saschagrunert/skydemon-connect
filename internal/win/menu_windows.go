//go:build windows

package win

import "unsafe"

var (
	procCreatePopupMenu = user32.NewProc("CreatePopupMenu")
	procAppendMenuW     = user32.NewProc("AppendMenuW")
	procTrackPopupMenu  = user32.NewProc("TrackPopupMenu")
	procEndMenu         = user32.NewProc("EndMenu")
	procDestroyMenu     = user32.NewProc("DestroyMenu")
	procGetCursorPos    = user32.NewProc("GetCursorPos")
)

const (
	wmNull = 0x0000

	mfString    = 0x000
	mfGrayed    = 0x001
	mfPopup     = 0x010
	mfSeparator = 0x800

	tpmRightButton = 0x0002
	tpmNoNotify    = 0x0080
	tpmReturnCmd   = 0x0100
)

// Menu is a popup menu, an HMENU, 0 for none.
type Menu uintptr

// NewMenu makes an empty popup menu, 0 if it can't: Destroy frees it,
// unless it became another's submenu, see AppendSubmenu.
func NewMenu() Menu {
	handle, _, _ := procCreatePopupMenu.Call()

	return Menu(handle)
}

// Destroy frees the menu m, and its submenus.
func (m Menu) Destroy() { _, _, _ = procDestroyMenu.Call(uintptr(m)) }

// AppendSeparator appends a separator to the menu m.
func (m Menu) AppendSeparator() { _, _, _ = procAppendMenuW.Call(uintptr(m), mfSeparator, 0, 0) }

// Append appends the item text of the command id to the menu m, greyed
// out if grayed.
func (m Menu) Append(text string, id int, grayed bool) {
	flags := uintptr(mfString)
	if grayed {
		flags |= mfGrayed
	}

	p := UTF16Ptr(text)
	_, _, _ = procAppendMenuW.Call(uintptr(m), flags, uintptr(id), uintptr(unsafe.Pointer(p)))
}

// AppendSubmenu appends the item text of the submenu sub to the menu m,
// and reports whether it did: sub is m's from then on, which destroys it
// with itself.
func (m Menu) AppendSubmenu(text string, sub Menu) bool {
	p := UTF16Ptr(text)
	r, _, _ := procAppendMenuW.Call(
		uintptr(m),
		mfString|mfPopup,
		uintptr(sub),
		uintptr(unsafe.Pointer(p)),
	)

	return r != 0
}

// Track shows the menu m at the cursor, for the window hwnd, until it
// closes, and returns the command picked, 0 for none. It then posts
// WM_NULL to hwnd, as Microsoft documents for a notification icon's
// menu, which otherwise may not show again.
func (m Menu) Track(hwnd uintptr) int {
	var pt struct{ X, Y int32 }

	_, _, _ = procGetCursorPos.Call(uintptr(unsafe.Pointer(&pt)))
	// Without this the menu doesn't close when clicking elsewhere.
	SetForeground(hwnd)

	x, y := uintptr(pt.X), uintptr(pt.Y) //nolint:gosec // screen coordinates, an int in C

	cmd, _, _ := procTrackPopupMenu.Call(
		uintptr(m),
		tpmReturnCmd|tpmNoNotify|tpmRightButton,
		x,
		y,
		0,
		hwnd,
		0,
	)

	// The menu of a notification icon may not show again without it.
	_ = PostMessage(hwnd, wmNull)

	return int(cmd)
}

// EndMenu closes the menu the calling thread shows, see Track.
func EndMenu() { _, _, _ = procEndMenu.Call() }

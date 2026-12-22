//go:build windows

package win

import (
	"unsafe"
)

const (
	mbYesNo         = 0x4
	mbDefButton2    = 0x100
	mbIconError     = 0x10
	mbIconQuestion  = 0x20
	mbIconWarning   = 0x30
	mbIconInfo      = 0x40
	idYes           = 6
	mbSetForeground = 0x10000
	mbTopmost       = 0x40000
)

// messageBox shows a modal message box owned by owner, or by nobody for 0.
// It comes to the front and stays on top: started by MSFS, the app has no
// window of its own, and a box behind a fullscreen MSFS would go unseen and
// keep the process waiting. It returns the button clicked, as MessageBoxW
// does.
func messageBox(owner uintptr, text string, flags uintptr) uintptr {
	t, c := UTF16Ptr(text), UTF16Ptr("SkyDemonConnect")
	clicked, _, _ := procMessageBoxW.Call(owner, uintptr(unsafe.Pointer(t)),
		uintptr(unsafe.Pointer(c)), flags|mbSetForeground|mbTopmost)

	return clicked
}

// ShowError shows a modal error dialog.
func ShowError(text string) { _ = messageBox(0, text, mbIconError) }

// ShowErrorFor shows a modal error dialog owned by the window owner, which
// it disables while it is open.
func ShowErrorFor(owner uintptr, text string) { _ = messageBox(owner, text, mbIconError) }

// ShowWarningFor shows a modal warning dialog owned by the window owner,
// which it disables while it is open.
func ShowWarningFor(owner uintptr, text string) { _ = messageBox(owner, text, mbIconWarning) }

// ShowInfo shows a modal information dialog.
func ShowInfo(text string) { _ = messageBox(0, text, mbIconInfo) }

// ShowInfoFor shows a modal information dialog owned by the window owner,
// which it disables while it is open.
func ShowInfoFor(owner uintptr, text string) { _ = messageBox(owner, text, mbIconInfo) }

// AskFor asks text in a modal dialog with Yes and No, owned by the window
// owner, which it disables while it is open, and reports whether Yes was
// clicked.
func AskFor(owner uintptr, text string) bool {
	return messageBox(owner, text, mbYesNo|mbIconQuestion) == idYes
}

// AskNoFirst is AskFor with No the default button, which Enter clicks:
// for a question whose Yes undoes something.
func AskNoFirst(owner uintptr, text string) bool {
	return messageBox(owner, text, mbYesNo|mbIconQuestion|mbDefButton2) == idYes
}

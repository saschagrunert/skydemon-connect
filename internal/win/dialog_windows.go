//go:build windows

package win

import (
	"errors"
	"fmt"
	"strings"
	"syscall"
	"unsafe"
)

var (
	procDialogBoxIndirectParamW = user32.NewProc("DialogBoxIndirectParamW")
	procEndDialog               = user32.NewProc("EndDialog")
	procGetDlgItem              = user32.NewProc("GetDlgItem")
	procSetDlgItemTextW         = user32.NewProc("SetDlgItemTextW")
	procGetWindowTextLengthW    = user32.NewProc("GetWindowTextLengthW")
	procGetWindowTextW          = user32.NewProc("GetWindowTextW")
	procSendMessageW            = user32.NewProc("SendMessageW")
	procSetFocus                = user32.NewProc("SetFocus")
)

const (
	wmInitDialog = 0x0110
	wmCommand    = 0x0111
	emLimitText  = 0x00C5
	// maxInput is far longer than a key, a host name or a folder.
	maxInput = 1024
	// dialogFailed is DialogBoxIndirectParam's -1.
	dialogFailed = ^uintptr(0)
	loWord       = 0xFFFF
)

var errDialog = errors.New("DialogBoxIndirectParam failed")

// Dialogs shows the settings window, see Form, one at a time, on the
// thread that calls Form, whose messages the window's own loop serves
// meanwhile. Make one per process and keep it: Windows allows a limited
// number of callbacks.
type Dialogs struct {
	// form is the settings window open, nil without.
	form *formBox
	proc uintptr
}

// NewDialogs makes the Dialogs of the process.
func NewDialogs() *Dialogs {
	d := &Dialogs{}
	d.proc = syscall.NewCallback(d.dialogProc)

	return d
}

// run shows the dialog of template, owned by owner, until it ends, and
// returns the button that ended it: 0, as Cancel, for an owner gone,
// e.g. the tray's window as the app quits.
func (d *Dialogs) run(owner uintptr, template []byte) (uintptr, error) {
	// The template must be 32-bit aligned: copied into uint32s.
	const size = int(unsafe.Sizeof(uint32(0)))

	words := make([]uint32, (len(template)+size-1)/size)
	copy(unsafe.Slice((*byte)(unsafe.Pointer(&words[0])), len(words)*size), template)

	inst, _, _ := procGetModuleHandleW.Call(0)

	r, _, err := procDialogBoxIndirectParamW.Call(inst, uintptr(unsafe.Pointer(&words[0])),
		owner, d.proc, 0)
	if r == dialogFailed {
		return 0, fmt.Errorf("%w: %w", errDialog, err)
	}

	return r, nil
}

// dialogProc is the dialog procedure of the settings window open, see
// formProc.
//
// message is a UINT: as a uint32, the undefined upper half of its 64-bit
// register is ignored, as in internal/tray.
func (d *Dialogs) dialogProc(hwnd uintptr, message uint32, wparam, _ uintptr) uintptr {
	if d.form == nil {
		return 0
	}

	return d.formProc(hwnd, message, wparam)
}

// itemText is the text of the box hwnd's control id, trimmed of spaces.
func itemText(hwnd, id uintptr) string {
	item, _, _ := procGetDlgItem.Call(hwnd, id)

	return strings.TrimSpace(WindowText(item))
}

// WindowText is the title of the window hwnd, "" for none, or the text of a
// control of this process. Another process's window isn't asked, so that one
// that hangs holds nothing up.
func WindowText(hwnd uintptr) string {
	n, _, _ := procGetWindowTextLengthW.Call(hwnd)
	if n == 0 {
		return ""
	}

	buf := make([]uint16, n+1)
	got, _, _ := procGetWindowTextW.Call(hwnd, uintptr(unsafe.Pointer(&buf[0])), n+1)

	return syscall.UTF16ToString(buf[:got])
}

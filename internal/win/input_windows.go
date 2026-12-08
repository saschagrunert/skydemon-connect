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
	emSetSel     = 0x00B1
	emLimitText  = 0x00C5
	// maxInput is far longer than a key, a host name or a folder.
	maxInput = 1024
	// dialogFailed is DialogBoxIndirectParam's -1.
	dialogFailed = ^uintptr(0)
	loWord       = 0xFFFF
)

var errDialog = errors.New("DialogBoxIndirectParam failed")

// Input is what an input box asks for.
type Input struct {
	// Title is the box's title, Prompt the text above the field, which
	// starts with Text, selected.
	Title, Prompt, Text string
	// Check, if set, says what is wrong with a text before OK takes it:
	// the box tells, and stays open.
	Check func(text string) error
	// Secret hides what is typed, e.g. a key.
	Secret bool
}

// Dialogs shows input boxes, one at a time, on the thread that calls
// Input, whose messages the box's own loop serves meanwhile. Make one per
// process and keep it: Windows allows a limited number of callbacks.
type Dialogs struct {
	// open is the input box open, form the settings window, nil without.
	open *inputBox
	form *formBox
	proc uintptr
}

// inputBox is the state of a box open.
type inputBox struct {
	in   *Input
	text string
	// shown, if set, is called with the box once it is made, for tests.
	shown func(hwnd uintptr)
}

// NewDialogs makes the Dialogs of the process.
func NewDialogs() *Dialogs {
	d := &Dialogs{}
	d.proc = syscall.NewCallback(d.dialogProc)

	return d
}

// Input asks for a line of text in a modal box owned by the window owner,
// which it disables while open, and returns it, trimmed of spaces, and
// whether OK took it; Cancel, Esc or closing the box don't.
func (d *Dialogs) Input(owner uintptr, in *Input) (string, bool, error) {
	return d.input(owner, &inputBox{in: in, text: "", shown: nil})
}

func (d *Dialogs) input(owner uintptr, box *inputBox) (string, bool, error) {
	if d.open != nil || d.form != nil {
		return "", false, fmt.Errorf("%w: another box is open", errDialog)
	}

	d.open = box
	defer func() { d.open = nil }()

	r, err := d.run(owner, inputTemplate(box.in.Title, box.in.Prompt, box.in.Secret))
	if err != nil {
		return "", false, err
	}

	if r == idOK {
		return box.text, true, nil
	}

	return "", false, nil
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

// dialogProc is the box's dialog procedure: it fills in the text, and on
// OK checks it and keeps it.
//
// message is a UINT: as a uint32, the undefined upper half of its 64-bit
// register is ignored, as in internal/tray.
func (d *Dialogs) dialogProc(hwnd uintptr, message uint32, wparam, _ uintptr) uintptr {
	if d.form != nil {
		return d.formProc(hwnd, message, wparam)
	}

	box := d.open
	if box == nil {
		return 0
	}

	switch message {
	case wmInitDialog:
		d.initBox(hwnd, box)

		// The focus is set: the text's, by initBox.
		return 0
	case wmCommand:
		switch wparam & loWord {
		case idOK:
			d.ok(hwnd, box)

			return 1
		case idCancel:
			_, _, _ = procEndDialog.Call(hwnd, idCancel)

			return 1
		}
	}

	return 0
}

// initBox fills in the text, selected, with the focus on it, and brings
// the box to the front: the tray's window is never shown.
func (*Dialogs) initBox(hwnd uintptr, box *inputBox) {
	text, _, _ := procGetDlgItem.Call(hwnd, idText)
	_, _, _ = procSendMessageW.Call(text, emLimitText, maxInput, 0)
	_, _, _ = procSetDlgItemTextW.Call(hwnd, idText,
		uintptr(unsafe.Pointer(UTF16Ptr(box.in.Text))))
	_, _, _ = procSendMessageW.Call(text, emSetSel, 0, dialogFailed)
	_, _, _ = procSetFocus.Call(text)

	SetForeground(hwnd)

	if box.shown != nil {
		box.shown(hwnd)
	}
}

// ok takes the text, unless Check finds it wrong: a box owned by this one
// then says why, and the text keeps the focus.
func (*Dialogs) ok(hwnd uintptr, box *inputBox) {
	text := itemText(hwnd, idText)

	if box.in.Check != nil {
		err := box.in.Check(text)
		if err != nil {
			messageBox(hwnd, Sentence(err), mbIconError)

			item, _, _ := procGetDlgItem.Call(hwnd, idText)
			_, _, _ = procSetFocus.Call(item)

			return
		}
	}

	box.text = text
	_, _, _ = procEndDialog.Call(hwnd, idOK)
}

// itemText is the text of the box hwnd's control id, trimmed of spaces.
func itemText(hwnd, id uintptr) string {
	item, _, _ := procGetDlgItem.Call(hwnd, id)

	n, _, _ := procGetWindowTextLengthW.Call(item)
	if n == 0 {
		return ""
	}

	buf := make([]uint16, n+1)
	got, _, _ := procGetWindowTextW.Call(item, uintptr(unsafe.Pointer(&buf[0])), n+1)

	return strings.TrimSpace(syscall.UTF16ToString(buf[:got]))
}

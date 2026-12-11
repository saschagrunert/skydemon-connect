//go:build windows

package win

import (
	"errors"
	"fmt"
	"slices"
	"unsafe"

	"github.com/saschagrunert/skydemon-connect/internal/prose"
)

var (
	procEnableWindow = user32.NewProc("EnableWindow")
	procGetFocus     = user32.NewProc("GetFocus")
)

// Messages of the form's controls.
const (
	bmGetCheck     = 0x00F0
	bmSetCheck     = 0x00F1
	bstChecked     = 1
	emSetCueBanner = 0x1501
)

// formBox is the state of a settings window open.
type formBox struct {
	f   *Form
	ctl []fieldControl
	// tell says what is wrong in a box owned by the window hwnd,
	// messageBox's but for tests.
	tell func(hwnd uintptr, text string)
	// shown, if set, is called with the window once it is made, for
	// tests.
	shown func(hwnd uintptr)
}

// Form shows f in a modal window owned by the window owner, which it
// disables while open, and fills in its fields as OK takes them, which
// it reports; Cancel, Esc or closing the window change nothing.
func (d *Dialogs) Form(owner uintptr, f *Form) (bool, error) {
	return d.showForm(owner, &formBox{f: f, ctl: nil, tell: nil, shown: nil})
}

func (d *Dialogs) showForm(owner uintptr, box *formBox) (bool, error) {
	if d.form != nil {
		return false, fmt.Errorf("%w: another window is open", errDialog)
	}

	if box.tell == nil {
		box.tell = func(hwnd uintptr, text string) { messageBox(hwnd, text, mbIconError) }
	}

	template, ctl := formTemplate(box.f)
	box.ctl = ctl

	d.form = box
	defer func() { d.form = nil }()

	r, err := d.run(owner, template)

	return r == idOK, err
}

// formProc is the settings window's dialog procedure: it fills in the
// fields, takes them on OK once they check out, and runs Click.
func (d *Dialogs) formProc(hwnd uintptr, message uint32, wparam uintptr) uintptr {
	box := d.form

	switch message {
	case wmInitDialog:
		box.init(hwnd)

		// The dialog manager focuses the first field.
		return 1
	case wmCommand:
		switch wparam & loWord {
		case idOK:
			box.ok(hwnd)

			return 1
		case idCancel:
			_, _, _ = procEndDialog.Call(hwnd, idCancel)

			return 1
		case idClick:
			box.click(hwnd)

			return 1
		}
	}

	return 0
}

// field is the field of c.
func (box *formBox) field(c fieldControl) *FormField {
	return &box.f.Groups[c.group].Fields[c.field]
}

// init fills in the fields, and brings the window to the front: the
// tray's window is never shown.
func (box *formBox) init(hwnd uintptr) {
	for _, c := range box.ctl {
		field := box.field(c)

		switch field.Kind {
		case FieldCheck:
			setCheck(hwnd, c.id, field.Checked)
		case FieldChoice:
			setCheck(hwnd, c.id, c.choice == field.Chosen)
		case FieldText:
			item, _, _ := procGetDlgItem.Call(hwnd, uintptr(c.id))
			_, _, _ = procSendMessageW.Call(item, emLimitText, maxInput, 0)

			text := field.Text
			if field.Secret && field.Off != "" {
				text = ""
			}

			_, _, _ = procSetDlgItemTextW.Call(hwnd, uintptr(c.id),
				uintptr(unsafe.Pointer(UTF16Ptr(text))))

			if field.Cue != "" {
				_, _, _ = procSendMessageW.Call(item, emSetCueBanner, 0,
					uintptr(unsafe.Pointer(UTF16Ptr(field.Cue))))
			}
		}
	}

	SetForeground(hwnd)

	if box.shown != nil {
		box.shown(hwnd)
	}
}

// ok takes the fields, unless a field's Check, of a text changed, or the
// form's finds something wrong: the window then says why, the fields stay
// as they were, and the field wrong gets the focus.
func (box *formBox) ok(hwnd uintptr) {
	before := make([][]FormField, len(box.f.Groups))
	for g := range box.f.Groups {
		before[g] = slices.Clone(box.f.Groups[g].Fields)
	}

	box.read(hwnd)

	err := box.check(before)
	if err != nil {
		for g := range box.f.Groups {
			copy(box.f.Groups[g].Fields, before[g])
		}

		box.tell(hwnd, prose.Sentence(err))

		if wrong, ok := errors.AsType[*FieldError](err); ok {
			if id, found := box.idOf(wrong.Field); found {
				item, _, _ := procGetDlgItem.Call(hwnd, uintptr(id))
				_, _, _ = procSetFocus.Call(item)
			}
		}

		return
	}

	_, _, _ = procEndDialog.Call(hwnd, idOK)
}

// read fills in the fields not greyed out as the window hwnd has them.
func (box *formBox) read(hwnd uintptr) {
	for _, c := range box.ctl {
		field := box.field(c)
		if field.Off != "" {
			continue
		}

		switch field.Kind {
		case FieldCheck:
			field.Checked = checked(hwnd, c.id)
		case FieldChoice:
			if checked(hwnd, c.id) {
				field.Chosen = c.choice
			}
		case FieldText:
			field.Text = itemText(hwnd, uintptr(c.id))
		}
	}
}

// check runs the Check of each text field changed from before, then the
// form's, and returns what is wrong, a *FieldError for a field.
func (box *formBox) check(before [][]FormField) error {
	for _, c := range box.ctl {
		field := box.field(c)
		if field.Kind != FieldText || field.Check == nil || field.Off != "" ||
			field.Text == before[c.group][c.field].Text {
			continue
		}

		err := field.Check(field.Text)
		if err != nil {
			return &FieldError{Err: err, Field: field}
		}
	}

	if box.f.Check == nil {
		return nil
	}

	return box.f.Check(box.f)
}

// idOf is the ID of field's first control, ok false for none.
func (box *formBox) idOf(field *FormField) (uint16, bool) {
	for _, c := range box.ctl {
		if box.field(c) == field {
			return c.id, true
		}
	}

	return 0, false
}

// click runs Click, while the window, disabled meanwhile, stays open, and
// tells its error. The control that had the focus gets it back: disabling
// the window takes it away, and enabling it again doesn't give it back,
// which would leave the keyboard without one.
func (box *formBox) click(hwnd uintptr) {
	if box.f.Click == nil {
		return
	}

	focus, _, _ := procGetFocus.Call()

	_, _, _ = procEnableWindow.Call(hwnd, 0)
	err := box.f.Click()
	_, _, _ = procEnableWindow.Call(hwnd, 1)

	if focus != 0 {
		_, _, _ = procSetFocus.Call(focus)
	}

	if err != nil {
		box.tell(hwnd, prose.Sentence(err))
	}
}

// setCheck ticks the checkbox or radio button id of the window hwnd, or
// clears it.
func setCheck(hwnd uintptr, id uint16, on bool) {
	state := uintptr(0)
	if on {
		state = bstChecked
	}

	item, _, _ := procGetDlgItem.Call(hwnd, uintptr(id))
	_, _, _ = procSendMessageW.Call(item, bmSetCheck, state, 0)
}

// checked reports whether the checkbox or radio button id of the window
// hwnd is ticked.
func checked(hwnd uintptr, id uint16) bool {
	item, _, _ := procGetDlgItem.Call(hwnd, uintptr(id))
	r, _, _ := procSendMessageW.Call(item, bmGetCheck, 0, 0)

	return r == bstChecked
}

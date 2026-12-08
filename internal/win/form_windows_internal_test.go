//go:build windows

package win

import (
	"errors"
	"runtime"
	"testing"
	"unsafe"
)

// Every procedure of the settings window exists, as the input box's.
func TestFormProcsExist(t *testing.T) {
	t.Parallel()

	err := procEnableWindow.Find()
	if err != nil {
		t.Error(err)
	}
}

// idFor is the ID of the control of the field labelled label, its
// choice-th for a choice, of box.
func idFor(t *testing.T, box *formBox, label string, choice int) uintptr {
	t.Helper()

	for _, c := range box.ctl {
		if box.field(c).Label == label && c.choice == choice {
			return uintptr(c.id)
		}
	}

	t.Fatalf("no control of %q", label)

	return 0
}

// The window opens with the fields' values, and OK takes them as changed,
// trimmed, but not those greyed out; Cancel takes nothing. Clicks are
// posted as the window opens: nobody is there to click.
func TestForm(t *testing.T) {
	t.Parallel()

	// One window at a time, on this thread.
	runtime.LockOSThread()

	defer runtime.UnlockOSThread()

	post := user32.NewProc("PostMessageW")
	d := NewDialogs()

	setText := func(hwnd, id uintptr, text string) {
		_, _, _ = procSetDlgItemTextW.Call(hwnd, id, uintptr(unsafe.Pointer(UTF16Ptr(text))))
	}

	for _, click := range []uintptr{idOK, idCancel} {
		f := testForm()
		f.Field("Tablet").Text = "tablet.local"
		f.Field("COM port").Text = "COM11"

		var started string

		box := &formBox{f: f, ctl: nil, tell: nil, shown: func(hwnd uintptr) {
			open := d.form
			started = itemText(hwnd, idFor(t, open, "Tablet", 0))

			setText(hwnd, idFor(t, open, "Tablet", 0), " 192.168.1.9 ")
			setText(hwnd, idFor(t, open, "COM port", 0), "COM3")
			setCheck(hwnd, uint16(idFor(t, open, "Start with MSFS", 0)), false)
			setCheck(hwnd, uint16(idFor(t, open, "Updates", 1)), false)
			setCheck(hwnd, uint16(idFor(t, open, "Updates", 2)), true)
			_, _, _ = post.Call(hwnd, wmCommand, click, 0)
		}}

		ok, err := d.showForm(0, box)
		if err != nil {
			t.Fatal(err)
		}

		if started != "tablet.local" || ok != (click == idOK) {
			t.Errorf("click %d: started with %q, ok %v", click, started, ok)
		}

		want := struct {
			tablet  string
			msfs    bool
			updates int
		}{"tablet.local", true, 1}
		if click == idOK {
			want.tablet, want.msfs, want.updates = "192.168.1.9", false, 2
		}

		if got := f.Field("Tablet").Text; got != want.tablet ||
			f.Field("Start with MSFS").Checked != want.msfs ||
			f.Field("Updates").Chosen != want.updates || f.Field("COM port").Text != "COM11" {
			t.Errorf("click %d: tablet %q, MSFS %v, updates %d, COM %q", click, got,
				f.Field("Start with MSFS").Checked, f.Field("Updates").Chosen,
				f.Field("COM port").Text)
		}
	}
}

// A field's Check, of a text changed, and the form's Check keep the
// window open, telling why, with the fields as before OK; Click runs while
// it stays open.
func TestFormChecks(t *testing.T) {
	t.Parallel()

	runtime.LockOSThread()

	defer runtime.UnlockOSThread()

	post := user32.NewProc("PostMessageW")
	d := NewDialogs()
	errWrong := textError("not an address")

	for _, tc := range []struct {
		name  string
		setup func(f *Form)
		want  string
	}{
		{"field", func(f *Form) {
			f.Field("Tablet").Check = func(string) error { return errWrong }
		}, "Not an address."},
		{"form", func(f *Form) {
			f.Check = func(f *Form) error {
				return &FieldError{Err: textError("baud needs a COM port"), Field: f.Field("Baud")}
			}
		}, "Baud needs a COM port."},
		{"click", func(f *Form) {
			f.Click = func() error { return textError("couldn't open it") }
		}, "Couldn't open it."},
	} {
		f := testForm()
		tc.setup(f)

		var told string

		box := &formBox{f: f, ctl: nil, tell: func(hwnd uintptr, text string) {
			told = text
			_, _, _ = post.Call(hwnd, wmCommand, idCancel, 0)
		}, shown: func(hwnd uintptr) {
			_, _, _ = procSetDlgItemTextW.Call(hwnd, idFor(t, d.form, "Tablet", 0),
				uintptr(unsafe.Pointer(UTF16Ptr("changed"))))

			button := uintptr(idOK)
			if tc.name == "click" {
				button = idClick
			}

			_, _, _ = post.Call(hwnd, wmCommand, button, 0)
		}}

		ok, err := d.showForm(0, box)
		if err != nil {
			t.Fatal(err)
		}

		if ok || told != tc.want || f.Field("Tablet").Text != "" {
			t.Errorf("%s: ok %v, told %q, tablet %q", tc.name, ok, told, f.Field("Tablet").Text)
		}
	}
}

// One window at a time: a second while one is open fails.
func TestFormOneAtATime(t *testing.T) {
	t.Parallel()

	d := NewDialogs()
	d.form = &formBox{f: testForm(), ctl: nil, tell: nil, shown: nil}

	_, err := d.Form(0, testForm())
	if !errors.Is(err, errDialog) {
		t.Errorf("err %v", err)
	}

	_, _, err = d.Input(0, &Input{Title: "T", Prompt: "P", Text: "", Check: nil, Secret: false})
	if !errors.Is(err, errDialog) {
		t.Errorf("input: err %v", err)
	}
}

//go:build windows

package win

import (
	"runtime"
	"syscall"
	"testing"
	"unsafe"
)

// Every procedure of the input box exists: NewProc only looks a name up
// on the first call, which a typo would turn into a panic on a user's PC.
func TestInputProcsExist(t *testing.T) {
	t.Parallel()

	for _, p := range []*syscall.LazyProc{
		procDialogBoxIndirectParamW, procEndDialog, procGetDlgItem, procSetDlgItemTextW,
		procGetWindowTextLengthW, procGetWindowTextW, procSendMessageW, procSetFocus,
		procSetForegroundWindow,
	} {
		err := p.Find()
		if err != nil {
			t.Error(err)
		}
	}
}

// The box opens with its text, and OK takes what is typed, trimmed, once
// Check finds nothing wrong; Cancel takes nothing. A click is posted as
// the box opens: nobody is there to click.
func TestInput(t *testing.T) {
	t.Parallel()

	// One box at a time, on this thread.
	runtime.LockOSThread()

	defer runtime.UnlockOSThread()

	post := user32.NewProc("PostMessageW")
	d := NewDialogs()

	for _, tc := range []struct {
		click   uintptr
		typed   string
		want    string
		wantOK  bool
		checked bool
	}{
		{idOK, " 192.168.1.23 ", "192.168.1.23", true, true},
		{idOK, "", "", true, true},
		{idCancel, "typed", "", false, false},
	} {
		var (
			started string
			checked bool
		)

		box := &inputBox{
			in: &Input{
				Title: "Test", Prompt: "Type:", Text: "start",
				Check: func(string) error {
					checked = true

					return nil
				},
				Secret: false,
			},
			text: "",
			shown: func(hwnd uintptr) {
				started = itemText(hwnd, idText)

				_, _, _ = procSetDlgItemTextW.Call(hwnd, idText,
					uintptr(unsafe.Pointer(UTF16Ptr(tc.typed))))
				_, _, _ = post.Call(hwnd, wmCommand, tc.click, 0)
			},
		}

		got, ok, err := d.input(0, box)
		if err != nil {
			t.Fatal(err)
		}

		if got != tc.want || ok != tc.wantOK || checked != tc.checked || started != "start" {
			t.Errorf("%q: %q, %v, checked %v, started with %q", tc.typed, got, ok, checked, started)
		}
	}
}

//go:build windows

package win

import (
	"syscall"
	"testing"
)

// Every procedure of the dialogs exists: NewProc only looks a name up on
// the first call, which a typo would turn into a panic on a user's PC.
func TestDialogProcsExist(t *testing.T) {
	t.Parallel()

	for _, p := range []*syscall.LazyProc{
		procDialogBoxIndirectParamW, procEndDialog, procGetDlgItem, procSetDlgItemTextW,
		procGetWindowTextLengthW, procGetWindowTextW, procSendMessageW, procSetFocus,
	} {
		err := p.Find()
		if err != nil {
			t.Error(err)
		}
	}
}

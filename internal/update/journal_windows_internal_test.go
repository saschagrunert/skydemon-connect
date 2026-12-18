//go:build windows

package update

import (
	"path/filepath"
	"testing"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/testutil"
)

// A journal another program has open for a moment as -finish-update
// starts, e.g. a virus scanner checking the new files, is read all the
// same: the update is confirmed for now, not undone.
func TestConfirmFinishWhileInUse(t *testing.T) {
	t.Parallel()

	dir := swapped(t)

	letGo := testutil.Hold(t, filepath.Join(dir, JournalName))
	timer := time.AfterFunc(200*time.Millisecond, letGo)

	defer timer.Stop()

	j, err := ConfirmFinish(dir, "v1.1.0")
	if err != nil || j.State != Provisional {
		t.Errorf("%+v %v", j, err)
	}
}

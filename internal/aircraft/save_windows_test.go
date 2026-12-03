//go:build windows

package aircraft_test

import (
	"errors"
	"os"
	"os/exec"
	"path/filepath"
	"testing"

	"github.com/saschagrunert/skydemon-connect/internal/aircraft"
	"github.com/saschagrunert/skydemon-connect/internal/fileio"
)

// A folder below the root that is a junction, which needs no rights to
// make, unlike a symbolic link, isn't saved into either.
func TestSaveNotIntoJunction(t *testing.T) {
	t.Parallel()

	for _, linked := range []string{"SkyDemonConnect", rel} {
		root := t.TempDir()
		target := filepath.Join(t.TempDir(), "elsewhere")

		err := os.MkdirAll(filepath.Dir(filepath.Join(root, linked)), 0o700)
		if err == nil {
			err = os.Mkdir(target, 0o700)
		}

		if err != nil {
			t.Fatal(err)
		}

		//nolint:gosec // the test's own folders
		out, err := exec.CommandContext(t.Context(), "cmd", "/c", "mklink", "/J",
			filepath.Join(root, linked), target).CombinedOutput()
		if err != nil {
			t.Skipf("junctions can't be made: %v: %s", err, out)
		}

		_, err = aircraft.Save(root, rel, "Plane (D-EXXX)", []byte("x"))
		if !errors.Is(err, fileio.ErrNotDir) {
			t.Errorf("%s a junction: %v", linked, err)
		}

		entries, _ := os.ReadDir(target)
		if len(entries) != 0 {
			t.Errorf("%s a junction: made through it: %v", linked, entries)
		}
	}
}

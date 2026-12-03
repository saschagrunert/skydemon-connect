package fileio

import (
	"errors"
	"io/fs"
	"os"
	"path/filepath"
	"testing"
)

// A folder is held; a file, a link to a folder, and what isn't there
// aren't.
func TestHoldDir(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()
	folder := filepath.Join(dir, "folder")
	file := filepath.Join(dir, "file")
	link := filepath.Join(dir, "link")

	err := os.Mkdir(folder, DirMode)
	if err == nil {
		err = os.WriteFile(file, []byte("x"), Mode)
	}

	if err != nil {
		t.Fatal(err)
	}

	release, err := HoldDir(folder)
	if err != nil {
		t.Fatalf("folder: %v", err)
	}

	release()

	for name, want := range map[string]error{file: ErrNotDir, filepath.Join(dir, "gone"): fs.ErrNotExist} {
		_, err := HoldDir(name)
		if !errors.Is(err, want) {
			t.Errorf("%s: %v, want %v", name, err, want)
		}
	}

	// Windows makes symbolic links only for an administrator, or in
	// developer mode; junctions are tested in holddir_windows.
	if os.Symlink(folder, link) != nil {
		return
	}

	_, err = HoldDir(link)
	if !errors.Is(err, ErrNotDir) {
		t.Errorf("link: %v", err)
	}
}

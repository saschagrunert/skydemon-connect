package fileio

import (
	"errors"
	"io/fs"
	"os"
	"path/filepath"
	"testing"
)

// A folder is renamed with what it holds; one not there fails at once.
func TestRename(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()
	src, dst := filepath.Join(dir, "new"), filepath.Join(dir, "package")

	err := os.Mkdir(src, 0o700)
	if err != nil {
		t.Fatal(err)
	}

	err = os.WriteFile(filepath.Join(src, "manifest.json"), []byte("{}"), 0o600)
	if err != nil {
		t.Fatal(err)
	}

	err = Rename(src, dst)
	if err != nil {
		t.Fatal(err)
	}

	b, err := os.ReadFile(filepath.Join(dst, "manifest.json"))
	if err != nil || string(b) != "{}" {
		t.Errorf("renamed folder holds %q, %v", b, err)
	}

	err = Rename(src, dst)
	if !errors.Is(err, fs.ErrNotExist) {
		t.Errorf("renaming a folder no longer there: %v", err)
	}
}

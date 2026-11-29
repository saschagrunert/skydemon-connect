//go:build windows

package fileio

import (
	"errors"
	"io/fs"
	"os"
	"path/filepath"
	"testing"
)

// A file moved to a path that holds one fails as there, and leaves both
// as they were; to a free path it is moved.
func TestMoveNew(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()
	src, dst := filepath.Join(dir, "new.tmp"), filepath.Join(dir, "route.flightplan")

	for p, text := range map[string]string{src: "new", dst: "old"} {
		err := os.WriteFile(p, []byte(text), 0o600)
		if err != nil {
			t.Fatal(err)
		}
	}

	err := moveNew(src, dst)
	if !errors.Is(err, fs.ErrExist) {
		t.Errorf("onto a file: %v", err)
	}

	b, err := os.ReadFile(dst)
	if err != nil || string(b) != "old" {
		t.Errorf("file %q, %v", b, err)
	}

	free := filepath.Join(dir, "free.flightplan")

	err = moveNew(src, free)
	if err != nil {
		t.Fatal(err)
	}

	b, err = os.ReadFile(free)
	if err != nil || string(b) != "new" {
		t.Errorf("moved %q, %v", b, err)
	}

	_, err = os.Stat(src)
	if !errors.Is(err, fs.ErrNotExist) {
		t.Errorf("left %s: %v", src, err)
	}
}

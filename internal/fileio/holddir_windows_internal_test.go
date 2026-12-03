//go:build windows

package fileio

import (
	"errors"
	"os"
	"os/exec"
	"path/filepath"
	"testing"
)

// A folder held can't be renamed, nor deleted, but files in it can be
// made, moved and deleted; once let go, it can be renamed. A junction
// isn't held.
func TestHoldDirWindows(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()
	folder := filepath.Join(dir, "folder")

	err := os.Mkdir(folder, DirMode)
	if err != nil {
		t.Fatal(err)
	}

	release, err := HoldDir(folder)
	if err != nil {
		t.Fatal(err)
	}

	file := filepath.Join(folder, "file")

	err = os.WriteFile(file, []byte("x"), Mode)
	if err == nil {
		err = os.Rename(file, file+".new")
	}

	if err == nil {
		err = os.Remove(file + ".new")
	}

	if err != nil {
		t.Errorf("files in the folder held: %v", err)
	}

	moved := filepath.Join(dir, "moved")

	if os.Rename(folder, moved) == nil || os.Remove(folder) == nil {
		t.Error("the folder held was moved or deleted")
	}

	release()

	err = os.Rename(folder, moved)
	if err != nil {
		t.Errorf("let go: %v", err)
	}

	junction := filepath.Join(dir, "junction")

	//nolint:gosec // the test's own folders
	out, err := exec.CommandContext(t.Context(), "cmd", "/c", "mklink", "/J", junction, moved).
		CombinedOutput()
	if err != nil {
		t.Skipf("mklink: %v: %s", err, out)
	}

	_, err = HoldDir(junction)
	if !errors.Is(err, ErrNotDir) {
		t.Errorf("junction: %v", err)
	}
}

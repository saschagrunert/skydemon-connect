//go:build windows

package fileio

import (
	"os"
	"path/filepath"
	"syscall"
	"testing"
	"time"
)

// A folder with a file another program holds open, as a virus scanner may
// a folder just made, is renamed once it lets go, as Rename does: the
// other program lets go during the first wait, as in
// TestReplaceWaitsForBusyFile.
func TestRenameWaitsForBusyFolder(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()
	src, dst := filepath.Join(dir, "new"), filepath.Join(dir, "package")
	file := filepath.Join(src, "manifest.json")

	err := os.Mkdir(src, 0o700)
	if err != nil {
		t.Fatal(err)
	}

	err = os.WriteFile(file, []byte("{}"), 0o600)
	if err != nil {
		t.Fatal(err)
	}

	name, err := syscall.UTF16PtrFromString(file)
	if err != nil {
		t.Fatal(err)
	}

	h, err := syscall.CreateFile(name, syscall.GENERIC_READ, 0, nil, syscall.OPEN_EXISTING, 0, 0)
	if err != nil {
		t.Fatal(err)
	}

	waits := 0
	letGo := func(time.Duration) {
		if waits == 0 {
			_ = syscall.CloseHandle(h)
		}

		waits++
	}

	// Let go also where the rename never waited, for TempDir's removal.
	t.Cleanup(func() {
		if waits == 0 {
			_ = syscall.CloseHandle(h)
		}
	})

	err = replace(src, dst, replaceTries, os.Rename, busy, letGo)
	if err != nil || waits == 0 {
		t.Fatalf("rename once the folder is free: %v after %d waits", err, waits)
	}

	_, err = os.Stat(filepath.Join(dst, "manifest.json"))
	if err != nil {
		t.Error(err)
	}
}

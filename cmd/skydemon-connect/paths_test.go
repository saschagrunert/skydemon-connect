package main

import (
	"os"
	"runtime"
	"testing"
)

// readOnly makes dir one this process can't write to, until the test
// ends; it skips where a mode can't do that: on Windows, whose folders
// it doesn't keep from writes, and as root, who writes anyway.
func readOnly(t *testing.T, dir string) {
	t.Helper()

	if runtime.GOOS == "windows" || os.Geteuid() == 0 {
		t.Skip("a folder's mode doesn't deny writes here")
	}

	err := os.Chmod(dir, 0o500) //nolint:gosec // a folder: read and list only
	if err != nil {
		t.Fatal(err)
	}

	t.Cleanup(func() { _ = os.Chmod(dir, 0o700) }) //nolint:gosec // a folder, as made
}

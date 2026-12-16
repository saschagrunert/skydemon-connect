//go:build !windows

package testutil

import (
	"os"
	"testing"
)

// Hold keeps the file at path from being read until the function
// returned is called, as another program that has it open does on
// Windows: here by its mode, which keeps no one out as root, where the
// test is skipped.
func Hold(tb testing.TB, path string) func() {
	tb.Helper()

	if os.Geteuid() == 0 {
		tb.Skip("root reads any file")
	}

	chmod := func(mode os.FileMode) {
		err := os.Chmod(path, mode)
		if err != nil {
			tb.Error(err)
		}
	}

	chmod(0)

	return func() { chmod(fileMode) }
}

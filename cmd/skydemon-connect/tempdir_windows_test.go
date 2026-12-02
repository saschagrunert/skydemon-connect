//go:build windows

package main

import (
	"os"
	"path/filepath"
	"testing"
)

// The temporary folder counts by the name %TEMP% gives it, and by its
// long name.
func TestTempDirs(t *testing.T) {
	t.Parallel()

	temps := tempDirs()
	if len(temps) == 0 || temps[0] != os.TempDir() {
		t.Fatalf("%q", temps)
	}

	for _, temp := range temps {
		if !insideArchive(filepath.Join(temp, "7zO4C1B2A3D"), temps) {
			t.Errorf("%s: not inside an archive", temp)
		}
	}
}

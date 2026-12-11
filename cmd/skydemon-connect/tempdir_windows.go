//go:build windows

package main

import (
	"os"

	"github.com/saschagrunert/skydemon-connect/internal/win"
)

// tempDirs is the temporary folder, as %TEMP% names it, often with short
// names, e.g. C:\Users\ADMINI~1\..., and its long name, see insideArchive.
func tempDirs() []string {
	temp := os.TempDir()

	long, ok := longName(temp)
	if !ok {
		return []string{temp}
	}

	return []string{temp, long}
}

// longName is path with long names, see win.LongPath, and whether Windows
// told it: path itself if it didn't.
func longName(path string) (string, bool) {
	long, err := win.LongPath(path)
	if err != nil {
		return path, false
	}

	return long, true
}

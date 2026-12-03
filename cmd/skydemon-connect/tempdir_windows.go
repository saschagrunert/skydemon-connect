//go:build windows

package main

import (
	"os"
	"syscall"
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

// longName is path with long names, e.g. C:\Users\Administrator\... of
// C:\Users\ADMINI~1\..., and whether Windows told it: path must be there.
func longName(path string) (string, bool) {
	p, err := syscall.UTF16PtrFromString(path)
	if err != nil {
		return path, false
	}

	const size = syscall.MAX_PATH

	buf := make([]uint16, size)

	n, err := syscall.GetLongPathName(p, &buf[0], size)
	if err != nil || n == 0 || n >= size {
		return path, false
	}

	return syscall.UTF16ToString(buf[:n]), true
}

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

	p, err := syscall.UTF16PtrFromString(temp)
	if err != nil {
		return []string{temp}
	}

	const size = syscall.MAX_PATH

	buf := make([]uint16, size)

	n, err := syscall.GetLongPathName(p, &buf[0], size)
	if err != nil || n == 0 || n >= size {
		return []string{temp}
	}

	return []string{temp, syscall.UTF16ToString(buf[:n])}
}

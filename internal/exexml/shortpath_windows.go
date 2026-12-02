//go:build windows

package exexml

import (
	"fmt"
	"syscall"
)

// shortPath is Windows' short name of path, e.g. C:\Users\UKASZ~1, by
// GetShortPathNameW: path itself, in part or all, where its volume makes
// none, e.g. one with short names turned off.
func shortPath(path string) (string, error) {
	p, err := syscall.UTF16PtrFromString(path)
	if err != nil {
		return "", fmt.Errorf("short name of %s: %w", path, err)
	}

	size := uint32(syscall.MAX_PATH)

	for {
		buf := make([]uint16, size)

		n, err := syscall.GetShortPathName(p, &buf[0], size)
		if err != nil {
			return "", fmt.Errorf("short name of %s: %w", path, err)
		}

		// Too small, n is the size needed, with the NUL.
		if n < size {
			return syscall.UTF16ToString(buf[:n]), nil
		}

		size = n
	}
}

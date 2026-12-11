//go:build windows

package win

import (
	"errors"
	"fmt"
	"syscall"
	"unsafe"
)

var procGetFinalPathNameByHandleW = kernel32.NewProc("GetFinalPathNameByHandleW")

// maxPathTries is how often utf16Call asks again in a buffer of the size
// the call said it needs: a path may grow meanwhile, e.g. renamed.
const maxPathTries = 4

var errPathKeepsGrowing = errors.New("the path keeps growing")

// utf16Call is the text that fill, a Win32 call that writes a NUL-ended
// UTF-16 string into buf, gives: fill returns its length without the NUL,
// or, buf too short, the size it needs with it, which it is asked again
// with; or its error. MAX_PATH is the first buffer's size.
func utf16Call(fill func(buf []uint16) (uint32, error)) (string, error) {
	buf := make([]uint16, syscall.MAX_PATH)

	for range maxPathTries {
		n, err := fill(buf)
		if err != nil {
			return "", err
		}

		if int(n) < len(buf) {
			return syscall.UTF16ToString(buf[:n]), nil
		}

		buf = make([]uint16, n)
	}

	return "", errPathKeepsGrowing
}

// ShortPath is Windows' short name of path, e.g. C:\Users\UKASZ~1, by
// GetShortPathNameW: path itself, in part or all, where its volume makes
// none, e.g. one with short names turned off. path must be there.
func ShortPath(path string) (string, error) {
	return pathCall(path, syscall.GetShortPathName, "short")
}

// LongPath is path with long names, e.g. C:\Users\Administrator\... of
// C:\Users\ADMINI~1\..., by GetLongPathNameW. path must be there.
func LongPath(path string) (string, error) {
	return pathCall(path, syscall.GetLongPathName, "long")
}

// pathCall is the name call, GetShortPathName or GetLongPathName, gives
// of path, the kind of name it is.
func pathCall(
	path string, call func(*uint16, *uint16, uint32) (uint32, error), kind string,
) (string, error) {
	p, err := syscall.UTF16PtrFromString(path)
	if err != nil {
		return "", fmt.Errorf("%s name of %s: %w", kind, path, err)
	}

	name, err := utf16Call(func(buf []uint16) (uint32, error) {
		return call(p, &buf[0], uint32(len(buf))) //nolint:gosec // a buffer's length
	})
	if err != nil {
		return "", fmt.Errorf("%s name of %s: %w", kind, path, err)
	}

	return name, nil
}

// FinalPath is the path of the file or folder open as h, as Windows tells
// it now, e.g. \\?\C:\Tools\SimConnect.dll.
func FinalPath(h syscall.Handle) (string, error) {
	path, err := utf16Call(func(buf []uint16) (uint32, error) {
		n, _, err := procGetFinalPathNameByHandleW.Call(uintptr(h),
			uintptr(unsafe.Pointer(&buf[0])), uintptr(len(buf)), 0)
		if n == 0 {
			return 0, err //nolint:wrapcheck // wrapped below
		}

		return uint32(n), nil //nolint:gosec // a path's length
	})
	if err != nil {
		return "", fmt.Errorf("GetFinalPathNameByHandle: %w", err)
	}

	return path, nil
}

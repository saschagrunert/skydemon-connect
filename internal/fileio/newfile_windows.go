//go:build windows

package fileio

import (
	"errors"
	"fmt"
	"io/fs"
	"path/filepath"
	"strings"
	"syscall"
	"time"
)

// Windows errors for a file that is there.
const (
	errFileExists    = syscall.Errno(80)
	errAlreadyExists = syscall.Errno(183)
)

// placeNew puts the new file tmp at path, unless there is a file: moved
// there without replacing, which Windows refuses at once if path exists,
// on any file system, so that no fallback for one without links is
// needed. A file another program has open for a moment is tried again,
// as Write does.
func placeNew(tmp, path string) error {
	return replace(tmp, path, replaceTries, moveNew, busy, time.Sleep)
}

// moveNew moves the file at src to dst, which must not be there:
// MoveFileW, without MOVEFILE_REPLACE_EXISTING. That it is there is
// fs.ErrExist. Long paths are passed as os passes them, see longPath.
func moveNew(src, dst string) error {
	from, err := syscall.UTF16PtrFromString(longPath(src))
	if err != nil {
		return fmt.Errorf("move %s: %w", src, err)
	}

	to, err := syscall.UTF16PtrFromString(longPath(dst))
	if err != nil {
		return fmt.Errorf("move %s: %w", dst, err)
	}

	err = syscall.MoveFile(from, to)
	if errors.Is(err, errFileExists) || errors.Is(err, errAlreadyExists) {
		return fmt.Errorf("move to %s: %w", dst, fs.ErrExist)
	}

	if err != nil {
		return fmt.Errorf("move to %s: %w", dst, err)
	}

	return nil
}

const (
	// maxShortPath is the length from which os passes a path in the \\?\
	// form: MAX_PATH, less room for an 8.3 name.
	maxShortPath = 248
	// maxLongPath is the most UTF-16 characters a path has in that form,
	// with its NUL.
	maxLongPath = 32768
)

// longPath is path in the \\?\ form, which Win32 calls take beyond
// MAX_PATH, as os's own calls get it (fixLongPath): for an absolute path
// of maxShortPath bytes or more, made full first, as the form turns off
// Windows' cleaning, e.g. of "/" and "..". A UNC path becomes
// \\?\UNC\server\share\.... A path in that form already, a device's, or
// one Windows can't make full is left as it is, so is a relative one,
// which moveNew isn't given.
func longPath(path string) string {
	if len(path) < maxShortPath || !filepath.IsAbs(path) || prefixed(path) {
		return path
	}

	p, err := syscall.UTF16FromString(path)
	if err != nil {
		return path
	}

	// The length without its NUL, or, when buf is too small, the size
	// needed, which no path has.
	buf := make([]uint16, maxLongPath)

	n, err := syscall.GetFullPathName(&p[0], maxLongPath, &buf[0], nil)
	if err != nil || n == 0 || n >= maxLongPath {
		return path
	}

	full := syscall.UTF16ToString(buf[:n])
	if share, ok := strings.CutPrefix(full, `\\`); ok {
		return `\\?\UNC\` + share
	}

	return `\\?\` + full
}

// prefixed reports whether path starts as \\?\, \??\ or \\.\, with
// either separator: in the long form already, or a device's.
func prefixed(path string) bool {
	if len(path) < 4 || !isSep(path[3]) {
		return false
	}

	switch {
	case path[:3] == `\??`:
		return true
	case isSep(path[0]) && isSep(path[1]):
		return path[2] == '?' || path[2] == '.'
	}

	return false
}

// isSep reports whether c separates a path's parts on Windows.
func isSep(c byte) bool { return c == '\\' || c == '/' }

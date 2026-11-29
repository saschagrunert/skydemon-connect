//go:build windows

package fileio

import (
	"errors"
	"fmt"
	"io/fs"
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
// fs.ErrExist.
func moveNew(src, dst string) error {
	from, err := syscall.UTF16PtrFromString(src)
	if err != nil {
		return fmt.Errorf("move %s: %w", src, err)
	}

	to, err := syscall.UTF16PtrFromString(dst)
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

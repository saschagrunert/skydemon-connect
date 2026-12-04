//go:build windows

package fileio

import (
	"errors"
	"syscall"
)

// Windows errors for a file another program has open.
const (
	errAccessDenied     = syscall.Errno(5)
	errSharingViolation = syscall.Errno(32)
	errLockViolation    = syscall.Errno(33)
)

// busy reports whether err is a file another program has open for a
// moment, e.g. a virus scanner, so that trying again is worth it. Access
// denied is among them, as Windows reports it for a file being replaced;
// a real permission problem then shows after the retries, about 1 s later.
func busy(err error) bool {
	return errors.Is(err, errSharingViolation) || errors.Is(err, errLockViolation) ||
		errors.Is(err, errAccessDenied)
}

// InUse reports whether err is a file or folder another program has open
// in a way that keeps it from being opened now, which passes, unlike a
// refused access.
func InUse(err error) bool {
	return errors.Is(err, errSharingViolation) || errors.Is(err, errLockViolation)
}

//go:build windows

package win

import (
	"errors"
	"syscall"
	"unsafe"
)

const (
	// mutexName is the single-instance mutex, per Windows session.
	mutexName = `Local\SkyDemonConnect`

	errAccessDenied  = 5
	errAlreadyExists = 183
)

// AlreadyRunning creates the single-instance mutex and reports whether
// another instance holds it. The mutex lives as long as the process; one
// another instance holds isn't kept open, so that it goes with that
// instance, and AlreadyRunning can be asked again until it did.
func AlreadyRunning() bool { return alreadyRunning(mutexName) }

func alreadyRunning(mutex string) bool {
	name := UTF16Ptr(mutex)
	h, _, err := procCreateMutexW.Call(0, 0, uintptr(unsafe.Pointer(name)))

	// Access is denied when an instance with a higher integrity level, e.g.
	// one MSFS started as administrator, holds the mutex; there is no
	// handle then.
	switch {
	case errors.Is(err, syscall.Errno(errAlreadyExists)):
		if h != 0 {
			_ = syscall.CloseHandle(syscall.Handle(h))
		}

		return true
	case errors.Is(err, syscall.Errno(errAccessDenied)):
		return true
	}

	return false
}

//go:build windows

package win

import (
	"errors"
	"sync/atomic"
	"syscall"
	"unsafe"
)

const (
	// mutexName is the single-instance mutex, per Windows session.
	mutexName = `Local\SkyDemonConnect`

	errAccessDenied  = 5
	errAlreadyExists = 183
)

// instance is the handle of the single-instance mutex this process
// holds, 0 for none.
//
//nolint:gochecknoglobals // the process's one mutex
var instance atomic.Uintptr

// AlreadyRunning creates the single-instance mutex and reports whether
// another instance holds it. The mutex lives as long as the process, or
// until ReleaseInstance; one another instance holds isn't kept open, so
// that it goes with that instance, and AlreadyRunning can be asked again
// until it did.
func AlreadyRunning() bool {
	h, running := createInstance(mutexName)
	if !running {
		if old := instance.Swap(h); old != 0 {
			_ = syscall.CloseHandle(syscall.Handle(old))
		}
	}

	return running
}

// ReleaseInstance closes the single-instance mutex this process holds, if
// any, for the copy an update starts, while this one still waits for it.
func ReleaseInstance() {
	if h := instance.Swap(0); h != 0 {
		_ = syscall.CloseHandle(syscall.Handle(h))
	}
}

// alreadyRunning is AlreadyRunning of the mutex named mutex, which it
// keeps open, if it made it, until the process ends.
func alreadyRunning(mutex string) bool {
	_, running := createInstance(mutex)

	return running
}

// createInstance creates the mutex named mutex and returns its handle and
// whether another instance holds it, which leaves no handle.
func createInstance(mutex string) (uintptr, bool) {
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

		return 0, true
	case errors.Is(err, syscall.Errno(errAccessDenied)):
		return 0, true
	}

	return h, false
}

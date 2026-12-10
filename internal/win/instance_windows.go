//go:build windows

package win

import (
	"errors"
	"fmt"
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

// ErrNoInstance is a single-instance mutex that can't be created, e.g.
// as an object of another kind, an event, has its name: whether another
// instance runs can't be told, and this process holds no mutex.
var ErrNoInstance = errors.New("can't take the single-instance mutex")

// instance is the handle of the single-instance mutex this process
// holds, 0 for none.
//
//nolint:gochecknoglobals // the process's one mutex
var instance atomic.Uintptr

// held is whether this process held the single-instance mutex at any
// time, see HeldInstance.
//
//nolint:gochecknoglobals // the process's one mutex
var held atomic.Bool

// AlreadyRunning creates the single-instance mutex and reports whether
// another instance holds it; ErrNoInstance if it can't tell. The mutex
// lives as long as the process, or until ReleaseInstance; one another
// instance holds isn't kept open, so that it goes with that instance,
// and AlreadyRunning can be asked again until it did. Asked while this
// process holds the mutex, it reports false: CreateMutexW would find the
// process's own mutex there, as if another instance's.
func AlreadyRunning() (bool, error) {
	if instance.Load() != 0 {
		return false, nil
	}

	h, running, err := createInstance(mutexName)
	if err != nil || running {
		return running, err
	}

	if old := instance.Swap(h); old != 0 {
		_ = syscall.CloseHandle(syscall.Handle(old))
	}

	held.Store(true)

	return false, nil
}

// HeldInstance reports whether this process held the single-instance
// mutex at any time; not, e.g., if it ran without from its start, as
// AlreadyRunning said ErrNoInstance.
func HeldInstance() bool { return held.Load() }

// ReleaseInstance closes the single-instance mutex this process holds, if
// any, for the copy an update starts, while this one still waits for it.
func ReleaseInstance() {
	if h := instance.Swap(0); h != 0 {
		_ = syscall.CloseHandle(syscall.Handle(h))
	}
}

// createInstance creates the mutex named mutex and returns its handle and
// whether another instance holds it, which leaves no handle; or
// ErrNoInstance, without a handle either.
func createInstance(mutex string) (uintptr, bool, error) {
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

		return 0, true, nil
	case errors.Is(err, syscall.Errno(errAccessDenied)):
		return 0, true, nil
	case h == 0:
		// Not "none running": a second copy would run beside this one.
		return 0, false, fmt.Errorf("%w %s: %w", ErrNoInstance, mutex, err)
	}

	return h, false, nil
}

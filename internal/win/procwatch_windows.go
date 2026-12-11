//go:build windows

package win

import (
	"context"
	"errors"
	"fmt"
	"log"
	"os"
	"path/filepath"
	"sync/atomic"
	"syscall"
	"time"
	"unsafe"
)

var (
	errNotWatched = errors.New("not the process to watch")
	errWatched    = errors.New("watched already")
)

// Process is a process opened to be watched, see OpenMSFS.
type Process struct {
	h    syscall.Handle
	name string
	// err is why it isn't watched, nil when it is.
	err error
	// gaveUp is set once the watch gave up, see GaveUp.
	gaveUp atomic.Bool
}

// OpenMSFS opens the parent process, MSFS with -auto, at once: the app
// may wait for another copy to end first, and MSFS closing meanwhile
// then still ends it, as the handle tells, while the PID may be another
// process's by then. A parent that isn't MSFS, e.g. a launcher that
// exits right away, is not watched.
func OpenMSFS() *Process {
	accept := func(h syscall.Handle, path string) bool {
		return isMSFS(path) && startedBeforeUs(h)
	}

	return openProcess(os.Getppid(), accept)
}

// UntilExits returns a context that is done when p exits, which ends the
// app also when MSFS closes before SimConnect ever answered, and whether
// p is watched; l tells why not. The handle goes to the watch, which
// closes it as p exits: a second call watches nothing, and Exited
// reports false from then on, as the context tells.
func (p *Process) UntilExits(ctx context.Context, l *log.Logger) (context.Context, bool) {
	if p.err != nil {
		l.Printf("auto: not watching the process that started us: %v", p.err)

		return ctx, false
	}

	h := p.h
	p.h, p.err = 0, errWatched

	return watchHandle(ctx, h, p.name, l, func() { p.gaveUp.Store(true) }), true
}

// GaveUp reports whether the watch UntilExits started gave up, as p could
// be checked no more: p's exit then doesn't end its context, and the app
// should end with the SimConnect session instead.
func (p *Process) GaveUp() bool { return p.gaveUp.Load() }

// Exited reports whether p exited already, before UntilExits watches it;
// false for one not to be watched.
func (p *Process) Exited() bool {
	if p.err != nil {
		return false
	}

	ev, _ := syscall.WaitForSingleObject(p.h, 0)

	return ev == syscall.WAIT_OBJECT_0
}

// openProcess opens process pid to be watched, if accept accepts it and
// its executable's path.
func openProcess(pid int, accept func(h syscall.Handle, path string) bool) *Process {
	const access = synchronize | queryLimited

	h, err := syscall.OpenProcess(access, false, uint32(pid)) //nolint:gosec // a PID
	if err != nil {
		return &Process{h: 0, name: "", err: fmt.Errorf("open process %d: %w", pid, err)}
	}

	name := processName(h)
	if !accept(h, name) {
		_ = syscall.CloseHandle(h)

		return &Process{h: 0, name: name, err: fmt.Errorf("%w: %q", errNotWatched, name)}
	}

	return &Process{h: h, name: name, err: nil}
}

// watchHandle returns a context that is done when process h, of the
// executable name, exits, and closes h then. The watching goroutine lives
// as long as that process, which with -auto is as long as the app, or
// until it can check h no more, which it tells gaveUp, or ctx is done,
// which ends it without a word.
func watchHandle(
	ctx context.Context,
	h syscall.Handle,
	name string,
	l *log.Logger,
	gaveUp func(),
) context.Context {
	ctx, cancel := context.WithCancel(ctx)

	go func() {
		defer func() { _ = syscall.CloseHandle(h) }()

		result, err := waitOrDone(ctx, h)

		switch {
		case result == waitDone:
			// The app stops: what MSFS does now isn't its to log.
			return
		case result != syscall.WAIT_OBJECT_0:
			// Not an exit. Without it, nothing would end the app with
			// MSFS: poll the exit code instead.
			l.Printf("auto: waiting for %s failed (%v), polling it", filepath.Base(name), err)

			if !pollExit(ctx, h) {
				if ctx.Err() == nil {
					l.Printf("auto: can't check %s any more; the end of its SimConnect "+
						"session ends the app instead", filepath.Base(name))
					gaveUp()
				}

				return
			}
		}

		l.Printf("auto: %s exited; exiting", filepath.Base(name))
		cancel()
	}()

	return ctx
}

var (
	procCreateEventW           = kernel32.NewProc("CreateEventW")
	procSetEvent               = kernel32.NewProc("SetEvent")
	procWaitForMultipleObjects = kernel32.NewProc("WaitForMultipleObjects")
)

// waitDone is what waitOrDone returns for ctx done: WAIT_OBJECT_0 of its
// second handle, the event ctx sets.
const waitDone = syscall.WAIT_OBJECT_0 + 1

// waitOrDone waits until process h exits, WAIT_OBJECT_0, or ctx is done,
// waitDone, whichever is first, or fails, WAIT_FAILED with the error: so
// that the watch ends with the app, rather than outlive it, e.g. while an
// update's new version starts, and tell of MSFS's exit in its log. Should
// no event for ctx be made, it waits for h alone.
func waitOrDone(ctx context.Context, h syscall.Handle) (uint32, error) {
	event, _, _ := procCreateEventW.Call(0, 1, 0, 0) // manual reset, not set
	if event == 0 {
		// The caller logs its error.
		return syscall.WaitForSingleObject(h, syscall.INFINITE) //nolint:wrapcheck // logged
	}

	defer func() { _ = syscall.CloseHandle(syscall.Handle(event)) }()

	set := make(chan struct{})
	stop := context.AfterFunc(ctx, func() {
		defer close(set)

		_, _, _ = procSetEvent.Call(event)
	})

	// The event is closed only once nothing sets it any more.
	defer func() {
		if !stop() {
			<-set
		}
	}()

	handles := [2]syscall.Handle{h, syscall.Handle(event)}

	r, _, err := procWaitForMultipleObjects.Call(uintptr(len(handles)),
		uintptr(unsafe.Pointer(&handles[0])), 0, syscall.INFINITE)

	return uint32(r), err //nolint:gosec // a wait's result
}

// pollExit returns once process h exited, true, or ctx is done or the
// exit code can't be read, false.
func pollExit(ctx context.Context, h syscall.Handle) bool {
	const every = 5 * time.Second

	tick := time.NewTicker(every)
	defer tick.Stop()

	for {
		var code uint32

		err := syscall.GetExitCodeProcess(h, &code)
		if err != nil {
			return false
		}

		if code != stillActive {
			return true
		}

		select {
		case <-ctx.Done():
			return false
		case <-tick.C:
		}
	}
}

var procQueryFullProcessImageNameW = kernel32.NewProc("QueryFullProcessImageNameW")

// startedBeforeUs reports whether process h started before this one, as
// the parent that started us did. A parent PID can be reused by an
// unrelated process once the parent exited; that one started later.
func startedBeforeUs(h syscall.Handle) bool {
	var theirs, ours, unused syscall.Filetime

	self, err := syscall.GetCurrentProcess()
	if err != nil {
		return false
	}

	if syscall.GetProcessTimes(h, &theirs, &unused, &unused, &unused) != nil ||
		syscall.GetProcessTimes(self, &ours, &unused, &unused, &unused) != nil {
		return false
	}

	return theirs.Nanoseconds() <= ours.Nanoseconds()
}

// processName returns the path of a process's executable, or "".
func processName(h syscall.Handle) string {
	const size = syscall.MAX_LONG_PATH

	buf := make([]uint16, size)
	n := uint32(size)

	r, _, _ := procQueryFullProcessImageNameW.Call(
		uintptr(h), 0, uintptr(unsafe.Pointer(&buf[0])), uintptr(unsafe.Pointer(&n)))
	if r == 0 {
		return ""
	}

	return syscall.UTF16ToString(buf[:n])
}

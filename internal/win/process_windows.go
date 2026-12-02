//go:build windows

package win

import (
	"errors"
	"fmt"
	"syscall"
)

// errEnded is a process that ended, but whose handle is still open.
var errEnded = errors.New("ended")

// ProcessStarted is when process pid started, in nanoseconds since 1970,
// as GetProcessTimes tells, which tells it from a later one of the same
// PID; an error once it ended, or if it can't be opened.
func ProcessStarted(pid int) (int64, error) {
	const access = 0x1000 // PROCESS_QUERY_LIMITED_INFORMATION

	h, err := syscall.OpenProcess(access, false, uint32(pid)) //nolint:gosec // a PID
	if err != nil {
		return 0, fmt.Errorf("open process %d: %w", pid, err)
	}

	defer func() { _ = syscall.CloseHandle(h) }()

	return handleStarted(h, pid)
}

// SelfStarted is when this process started, as ProcessStarted tells.
func SelfStarted() (int64, error) {
	self, err := syscall.GetCurrentProcess()
	if err != nil {
		return 0, fmt.Errorf("current process: %w", err)
	}

	return handleStarted(self, syscall.Getpid())
}

// handleStarted is when the process of h, pid, started, while it runs.
func handleStarted(h syscall.Handle, pid int) (int64, error) {
	const stillActive = 259 // STILL_ACTIVE

	var code uint32

	err := syscall.GetExitCodeProcess(h, &code)
	if err != nil {
		return 0, fmt.Errorf("exit code of process %d: %w", pid, err)
	}

	if code != stillActive {
		return 0, fmt.Errorf("process %d: %w", pid, errEnded)
	}

	var created, unused syscall.Filetime

	err = syscall.GetProcessTimes(h, &created, &unused, &unused, &unused)
	if err != nil {
		return 0, fmt.Errorf("times of process %d: %w", pid, err)
	}

	return created.Nanoseconds(), nil
}

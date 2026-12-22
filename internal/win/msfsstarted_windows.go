//go:build windows

package win

import (
	"errors"
	"fmt"
	"syscall"
)

// MSFSStarted is when the MSFS 2024 that runs on this PC, see isMSFS2024,
// started, as ProcessStarted tells, which tells one run of it from the
// next; 0 without one, and an error where that can't be told.
func MSFSStarted() (int64, error) {
	var (
		started int64
		failed  error
	)

	_, err := anyProcess(func(pid uint32, name string) bool {
		if !isMSFS(name) {
			return false
		}

		at, err := msfs2024Started(pid, name)
		if err != nil {
			failed = err
		}

		started = at

		return started != 0
	})

	switch {
	case started != 0:
		return started, nil
	case failed != nil:
		return 0, failed
	}

	return 0, err
}

// msfs2024Started is when process pid, an MSFS of the executable name,
// started, 0 for one that isn't MSFS 2024, by its path, or ended.
func msfs2024Started(pid uint32, name string) (int64, error) {
	h, err := syscall.OpenProcess(queryLimited, false, pid)
	if err != nil {
		return 0, fmt.Errorf("open process %d: %w", pid, err)
	}

	defer func() { _ = syscall.CloseHandle(h) }()

	if !isMSFS2024(processName(h)) && !isMSFS2024(name) {
		return 0, nil
	}

	started, err := handleStarted(h, int(pid))
	if errors.Is(err, errEnded) {
		return 0, nil
	}

	return started, err
}

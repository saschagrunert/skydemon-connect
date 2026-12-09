//go:build windows

package win

import (
	"fmt"
	"syscall"
	"unsafe"
)

// tokenElevation is TOKEN_INFORMATION_CLASS's TokenElevation.
const tokenElevation = 20

// Elevated reports whether this process runs elevated, as administrator,
// e.g. started by an MSFS run so; false where that can't be told, for
// what such a copy only may do. A check that guards one run so takes
// ElevatedOrUnknown instead.
func Elevated() bool {
	elevated, err := SelfElevated()

	return err == nil && elevated
}

// ElevatedOrUnknown reports whether this process runs elevated, or that
// can't be told: for a check that guards a copy run as administrator, so
// that not knowing doesn't skip it.
func ElevatedOrUnknown() bool { return elevatedOrUnknown(SelfElevated()) }

// elevatedOrUnknown is SelfElevated's answer as ElevatedOrUnknown takes
// it.
func elevatedOrUnknown(elevated bool, err error) bool { return elevated || err != nil }

// SelfElevated reports whether this process runs elevated, or why that
// can't be told.
func SelfElevated() (bool, error) {
	self, err := syscall.GetCurrentProcess()
	if err != nil {
		return false, fmt.Errorf("current process: %w", err)
	}

	return handleElevated(self)
}

// ProcessElevated reports whether process pid runs elevated.
func ProcessElevated(pid uint32) (bool, error) {
	h, err := syscall.OpenProcess(queryLimited, false, pid)
	if err != nil {
		return false, fmt.Errorf("open process %d: %w", pid, err)
	}

	defer func() { _ = syscall.CloseHandle(h) }()

	return handleElevated(h)
}

// handleElevated reports whether the process of h runs elevated, by its
// token.
func handleElevated(h syscall.Handle) (bool, error) {
	var token syscall.Token

	err := syscall.OpenProcessToken(h, syscall.TOKEN_QUERY, &token)
	if err != nil {
		return false, fmt.Errorf("open process token: %w", err)
	}

	defer func() { _ = token.Close() }()

	var elevation, n uint32

	err = syscall.GetTokenInformation(token, tokenElevation,
		(*byte)(unsafe.Pointer(&elevation)), uint32(unsafe.Sizeof(elevation)), &n)
	if err != nil {
		return false, fmt.Errorf("token elevation: %w", err)
	}

	return elevation != 0, nil
}

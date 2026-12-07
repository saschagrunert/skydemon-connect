//go:build windows

package win

import "syscall"

// Minimal Win32 bindings for the helpers.

var (
	user32   = syscall.NewLazyDLL("user32.dll")
	kernel32 = syscall.NewLazyDLL("kernel32.dll")

	procMessageBoxW  = user32.NewProc("MessageBoxW")
	procCreateMutexW = kernel32.NewProc("CreateMutexW")
	procAllocConsole = kernel32.NewProc("AllocConsole")
)

const (
	// queryLimited is PROCESS_QUERY_LIMITED_INFORMATION, the access to a
	// process that reads its times, exit code, path and token, and
	// synchronize SYNCHRONIZE, the one that waits for it to end.
	queryLimited = 0x1000
	synchronize  = 0x00100000
	// stillActive is STILL_ACTIVE, the exit code of a process that runs.
	stillActive = 259
)

// UTF16Ptr converts s for a Win32 call. Our strings never contain NUL;
// if one did, the call gets an empty string.
func UTF16Ptr(s string) *uint16 {
	p, err := syscall.UTF16PtrFromString(s)
	if err != nil {
		return &[]uint16{0}[0]
	}

	return p
}

//go:build windows

package win

import (
	"strings"
	"syscall"
)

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

// UTF16Ptr converts s for a Win32 call. s is cut at its first NUL, which
// ours never have, as a C caller would read it, rather than made "",
// which for a registry value would name the default value. A call that
// must not get less than s, e.g. ShellExecuteEx's file, converts with
// syscall.UTF16PtrFromString, which fails instead.
func UTF16Ptr(s string) *uint16 {
	if i := strings.IndexByte(s, 0); i >= 0 {
		s = s[:i]
	}

	p, _ := syscall.UTF16PtrFromString(s) // no NUL left, so no error

	return p
}

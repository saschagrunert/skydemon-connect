//go:build windows

package win

import (
	"fmt"
	"syscall"
	"unsafe"
)

var (
	procSetDefaultDllDirectories = kernel32.NewProc("SetDefaultDllDirectories")
	procGetSystemDirectoryW      = kernel32.NewProc("GetSystemDirectoryW")
)

// RestrictDLLSearch makes a DLL loaded by name, e.g. by a shell extension
// or later by SimConnect.dll, come from System32 only: not from the
// working directory (MSFS's, with -auto), PATH, or the exe's folder, which
// may be a Downloads folder full of other files. SimConnect.dll itself is
// loaded by its full path with flags of its own, which this doesn't
// change. Call it first thing, before anything shows a window. It returns
// why it failed, which leaves Windows' default search.
func RestrictDLLSearch() error {
	const searchSystem32 = 0x00000800 // LOAD_LIBRARY_SEARCH_SYSTEM32

	r, _, err := procSetDefaultDllDirectories.Call(searchSystem32)
	if r == 0 {
		return fmt.Errorf("SetDefaultDllDirectories: %w", err)
	}

	return nil
}

// SystemDLL is the system DLL name, e.g. user32.dll, loaded lazily by its
// full path in System32: syscall loads only those of its own list from
// System32 whatever the search, e.g. kernel32.dll and shell32.dll, and any
// other by name, which comes from System32 only after RestrictDLLSearch,
// or as a KnownDLL. One whose folder can't be told is loaded by name.
func SystemDLL(name string) *syscall.LazyDLL {
	dir, err := systemDir()
	if err != nil {
		return syscall.NewLazyDLL(name)
	}

	return syscall.NewLazyDLL(dir + `\` + name)
}

// Kernel32 is kernel32.dll, for the packages that call it, e.g. a serial
// port's, rather than each declaring it again. syscall loads it from
// System32.
func Kernel32() *syscall.LazyDLL { return kernel32 }

// systemDir is the System32 folder, by GetSystemDirectoryW.
func systemDir() (string, error) {
	return folderCall(procGetSystemDirectoryW, "GetSystemDirectory")
}

// folderCall is the folder proc, a call such as GetSystemDirectoryW,
// fills in a buffer it is given with its length, of name in its error.
func folderCall(proc *syscall.LazyProc, name string) (string, error) {
	dir, err := utf16Call(func(buf []uint16) (uint32, error) {
		n, _, err := proc.Call(uintptr(unsafe.Pointer(&buf[0])), uintptr(len(buf)))
		if n == 0 {
			return 0, err //nolint:wrapcheck // wrapped below
		}

		return uint32(n), nil //nolint:gosec // a path's length
	})
	if err != nil {
		return "", fmt.Errorf("%s: %w", name, err)
	}

	return dir, nil
}

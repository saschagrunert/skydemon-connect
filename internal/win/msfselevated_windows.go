//go:build windows

package win

import (
	"errors"
	"syscall"
	"unsafe"
)

// MSFSElevated reports whether an MSFS 2024 process, see isMSFS2024, runs
// elevated, as administrator: Start with MSFS sets up MSFS 2024 only. A
// process whose token can't be opened for its elevation counts as
// elevated: from a process that isn't, that fails with
// ERROR_ACCESS_DENIED for one that is. An MSFS of another user, which
// can't be opened at all, counts too, by its name alone: this process
// can't reach it either. False where the process list can't be read.
func MSFSElevated() bool {
	snap, err := syscall.CreateToolhelp32Snapshot(syscall.TH32CS_SNAPPROCESS, 0)
	if err != nil {
		return false
	}

	defer func() { _ = syscall.CloseHandle(snap) }()

	var entry syscall.ProcessEntry32

	entry.Size = uint32(unsafe.Sizeof(entry))

	for err = syscall.Process32First(snap, &entry); err == nil; err = syscall.Process32Next(snap, &entry) {
		name := syscall.UTF16ToString(entry.ExeFile[:])
		if isMSFS(name) && msfs2024Elevated(entry.ProcessID, name) {
			return true
		}
	}

	return false
}

// msfs2024Elevated reports whether process pid, an MSFS of the
// executable name, is MSFS 2024, by its path, and runs elevated, see
// MSFSElevated.
func msfs2024Elevated(pid uint32, name string) bool {
	const access = 0x1000 // PROCESS_QUERY_LIMITED_INFORMATION

	h, err := syscall.OpenProcess(access, false, pid)
	if err != nil {
		return errors.Is(err, syscall.ERROR_ACCESS_DENIED) && isMSFS2024(name)
	}

	defer func() { _ = syscall.CloseHandle(h) }()

	if path := processName(h); !isMSFS2024(path) && !isMSFS2024(name) {
		return false
	}

	return elevatedOrDenied(handleElevated(h))
}

// elevatedOrDenied is ProcessElevated's answer as MSFSElevated takes it:
// elevated, or access denied, which tells the same from a process that
// isn't. Another error, e.g. a process that ended meanwhile, is not.
func elevatedOrDenied(elevated bool, err error) bool {
	return elevated || errors.Is(err, syscall.ERROR_ACCESS_DENIED)
}

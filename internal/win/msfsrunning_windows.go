//go:build windows

package win

import (
	"errors"
	"syscall"
	"unsafe"
)

// MSFSRunning reports whether MSFS runs on this PC, by any user. MSFS 2020
// counts too: by the executable's name alone, it can't be told from MSFS
// 2024's Microsoft Store build. It also returns true if the process list
// can't be read in full, so that the plugin in MSFS's Community folder
// isn't updated while MSFS might be running.
func MSFSRunning() bool {
	snap, err := syscall.CreateToolhelp32Snapshot(syscall.TH32CS_SNAPPROCESS, 0)
	if err != nil {
		return true
	}

	defer func() { _ = syscall.CloseHandle(snap) }()

	var entry syscall.ProcessEntry32

	entry.Size = uint32(unsafe.Sizeof(entry))

	for err = syscall.Process32First(snap, &entry); err == nil; err = syscall.Process32Next(snap, &entry) {
		if isMSFS(syscall.UTF16ToString(entry.ExeFile[:])) {
			return true
		}
	}

	return !errors.Is(err, syscall.ERROR_NO_MORE_FILES)
}

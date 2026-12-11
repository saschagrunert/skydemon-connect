package win

import (
	"encoding/binary"
	"errors"
)

// Offsets in an entry of the list NtQuerySystemInformation gives of
// SystemProcessInformation, a SYSTEM_PROCESS_INFORMATION of 64-bit
// Windows, as winternl.h lays it out: NextEntryOffset, a ULONG, at 0;
// after NumberOfThreads, 48 bytes of counters and times, ImageName, a
// UNICODE_STRING of 16 bytes, and BasePriority, padded to 8, the
// UniqueProcessId, a HANDLE, at 0x50; then InheritedFromUniqueProcessId,
// a HANDLE, and HandleCount, a ULONG, before the SessionId, a ULONG, at
// 0x64. ConnSession reads it on 64-bit Windows only: on 32-bit, of
// other offsets, it tells no session, so that the connection is served.
const (
	procNextAt    = 0x00
	procPIDAt     = 0x50
	procSessionAt = 0x64
	procMinLen    = procSessionAt + dwordLen
)

// ErrNoProcess is why ConnSession has no session of a connection's
// process: the process list doesn't hold it, e.g. as it ended, its socket
// handed on to another.
var ErrNoProcess = errors.New("no such process")

// errProcList is a process list cut short.
var errProcList = errors.New("process list cut short")

// listSession is the session of the process pid in list, the entries of
// SystemProcessInformation, see procNextAt, each at NextEntryOffset bytes
// after the one before, the last with 0; ErrNoProcess without one of pid.
func listSession(list []byte, pid uint32) (uint32, error) {
	for offset := 0; ; {
		if len(list)-offset < procMinLen {
			return 0, errProcList
		}

		entry := list[offset:]
		if binary.LittleEndian.Uint64(entry[procPIDAt:]) == uint64(pid) {
			return binary.LittleEndian.Uint32(entry[procSessionAt:]), nil
		}

		next := binary.LittleEndian.Uint32(entry[procNextAt:])
		if next == 0 {
			return 0, ErrNoProcess
		}

		// Always on: next is above 0, so the loop ends.
		offset += int(next)
	}
}

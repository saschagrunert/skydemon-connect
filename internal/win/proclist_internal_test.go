package win

import (
	"encoding/binary"
	"errors"
	"slices"
	"testing"
)

// processEntry is an entry of SystemProcessInformation of 64-bit Windows,
// of size bytes, for the process pid in session, followed by next bytes on
// to the next entry, 0 for the last.
func processEntry(size int, next, pid, session uint32) []byte {
	b := make([]byte, size)
	binary.LittleEndian.PutUint32(b[procNextAt:], next)
	binary.LittleEndian.PutUint32(b[4:], 3) // NumberOfThreads, not read
	binary.LittleEndian.PutUint64(b[procPIDAt:], uint64(pid))
	binary.LittleEndian.PutUint64(b[procPIDAt+8:], 4)   // InheritedFromUniqueProcessId
	binary.LittleEndian.PutUint32(b[procPIDAt+16:], 99) // HandleCount
	binary.LittleEndian.PutUint32(b[procSessionAt:], session)

	return b
}

// The session of a process is found in the list, whatever the entries'
// sizes, which their threads make; one not there is ErrNoProcess, and a
// list cut short an error, never a read beyond it.
func TestListSession(t *testing.T) {
	t.Parallel()

	const idle, first, second = 0x100, 0x140, 0x200

	// The idle process, of PID 0, first, as Windows lists it.
	list := slices.Concat(
		processEntry(idle, idle, 0, 0),
		processEntry(first, first, 4, 0),
		processEntry(second, 0, 7012, 2),
	)

	for _, tc := range []struct {
		pid, session uint32
		want         error
	}{
		{0, 0, nil},
		{4, 0, nil},
		{7012, 2, nil},
		{7013, 0, ErrNoProcess},
	} {
		session, err := listSession(list, tc.pid)
		if !errors.Is(err, tc.want) || err == nil && session != tc.session {
			t.Errorf("process %d: session %d, %v; want %d, %v", tc.pid, session, err, tc.session,
				tc.want)
		}
	}

	for _, cut := range [][]byte{
		nil,
		list[:procMinLen-1],
		list[:idle+procMinLen-1],
		// An offset beyond the list.
		processEntry(procMinLen, 1<<20, 1, 1),
	} {
		_, err := listSession(cut, 7012)
		if !errors.Is(err, errProcList) {
			t.Errorf("%d bytes: %v", len(cut), err)
		}
	}
}

//go:build windows

package win

import (
	"errors"
	"fmt"
	"net/netip"
	"syscall"
	"unsafe"
)

var (
	iphlpapi                 = syscall.NewLazyDLL("iphlpapi.dll")
	procGetExtendedTCPTable  = iphlpapi.NewProc("GetExtendedTcpTable")
	procProcessIDToSessionID = kernel32.NewProc("ProcessIdToSessionId")

	ntdll                        = syscall.NewLazyDLL("ntdll.dll")
	procNtQuerySystemInformation = ntdll.NewProc("NtQuerySystemInformation")
)

const (
	// systemProcessInformation is SYSTEM_INFORMATION_CLASS's
	// SystemProcessInformation: the processes, each with its session.
	systemProcessInformation = 5
	// statusInfoLengthMismatch is STATUS_INFO_LENGTH_MISMATCH: the
	// buffer is too short.
	statusInfoLengthMismatch = 0xC0000004
	// initialProcList is the first buffer's size, of a few hundred
	// processes, listSlack what is added to the size the list said it
	// takes, and maxListTries how often it is asked.
	initialProcList = 512 << 10
	listSlack       = 64 << 10
	maxListTries    = 4
	// wordLen is the size of the buffer's words, of the entries'
	// alignment.
	wordLen = 8
)

var (
	errListKeepsGrowing = errors.New("process list keeps growing")
	errListFailed       = errors.New("process list failed")
	errNot64Bit         = errors.New("process list read on 64-bit Windows only")
)

const (
	// tcpTableOwnerPIDConnections is TCP_TABLE_OWNER_PID_CONNECTIONS:
	// the connections, each with its process.
	tcpTableOwnerPIDConnections = 4
	// errInsufficientBuffer is ERROR_INSUFFICIENT_BUFFER.
	errInsufficientBuffer = syscall.Errno(122)
	// maxTableTries is how often the table is asked for in a buffer of
	// the size it last took: connections may be opened meanwhile.
	maxTableTries = 4
	// tableRows is how many rows the first buffer holds.
	tableRows = 16
)

var (
	errNoSession         = errors.New("no session")
	errTableKeepsGrowing = errors.New("TCP table keeps growing")
)

// ConnSession is the process at the other end of the TCP connection from
// local, this end's address, to remote, on this PC, the one whose
// connection goes from remote to local, and its Windows session, as the
// list of processes tells it, which any user may read of every process,
// also other users': the process isn't opened, which this one may not do
// of theirs. The error is ErrNoConnection if there is none, e.g. as it
// was closed since, or the table's lookup's, with no process; or, with
// the process, ErrNoProcess, e.g. as it ended, its socket handed on to
// another, or the list's.
func ConnSession(local, remote netip.AddrPort) (uint32, uint32, error) {
	local = netip.AddrPortFrom(local.Addr().Unmap(), local.Port())
	remote = netip.AddrPortFrom(remote.Addr().Unmap(), remote.Port())
	isV6 := remote.Addr().Is6()

	family := uintptr(syscall.AF_INET)
	if isV6 {
		family = syscall.AF_INET6
	}

	table, err := tcpTable(family)
	if err != nil {
		return 0, 0, err
	}

	pid, err := tablePID(table, isV6, remote, local)
	if err != nil {
		return 0, 0, err
	}

	// The list's layout, see procPIDAt, is 64-bit Windows'.
	if unsafe.Sizeof(uintptr(0)) != wordLen {
		return pid, 0, errNot64Bit
	}

	list, err := processList()
	if err != nil {
		return pid, 0, err
	}

	session, err := listSession(list, pid)

	return pid, session, err
}

// processList is NtQuerySystemInformation's list of the processes,
// SystemProcessInformation, see listSession: asked again in a buffer of
// the size it said it takes, with room for processes started meanwhile.
func processList() ([]byte, error) {
	size := uint32(initialProcList)

	for range maxListTries {
		// Of uint64s, for the entries' alignment.
		buf := make([]uint64, (size+wordLen-1)/wordLen)
		b := unsafe.Slice((*byte)(unsafe.Pointer(&buf[0])), len(buf)*wordLen)

		var need uint32

		r, _, _ := procNtQuerySystemInformation.Call(systemProcessInformation,
			uintptr(unsafe.Pointer(&buf[0])), uintptr(len(b)), uintptr(unsafe.Pointer(&need)))

		// An NTSTATUS, of 32 bits.
		switch status := uint32(r); status { //nolint:gosec // G115: see above
		case 0:
			return b[:min(int(need), len(b))], nil
		case statusInfoLengthMismatch:
			size = max(need, size) + listSlack
		default:
			return nil, fmt.Errorf("%w: NTSTATUS %#x", errListFailed, status)
		}
	}

	return nil, errListKeepsGrowing
}

// ProcessIDSession is the Windows session the process pid runs in, as
// ProcessIdToSessionId tells it; an error for one this process may not
// ask, e.g. of another user.
func ProcessIDSession(pid uint32) (uint32, error) {
	var session uint32

	r, _, err := procProcessIDToSessionID.Call(uintptr(pid), uintptr(unsafe.Pointer(&session)))
	if r == 0 {
		if errors.Is(err, syscall.Errno(0)) {
			err = errNoSession
		}

		return 0, fmt.Errorf("session of process %d: %w", pid, err)
	}

	return session, nil
}

// tcpTable is GetExtendedTcpTable's table of the connections of the address
// family and their processes.
func tcpTable(family uintptr) ([]byte, error) {
	size := uint32(tcpCountLen + tableRows*tcp6RowLen)

	for range maxTableTries {
		buf := make([]byte, size)

		r, _, _ := procGetExtendedTCPTable.Call(uintptr(unsafe.Pointer(&buf[0])),
			uintptr(unsafe.Pointer(&size)), 0, family, tcpTableOwnerPIDConnections, 0)

		errno := syscall.Errno(r)
		if errno == 0 {
			return buf, nil
		}

		// Else size is what it takes now.
		if errno != errInsufficientBuffer {
			return nil, fmt.Errorf("TCP table: %w", errno)
		}
	}

	return nil, errTableKeepsGrowing
}

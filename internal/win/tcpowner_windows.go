//go:build windows

package win

import (
	"errors"
	"fmt"
	"net/netip"
	"sync"
	"syscall"
	"time"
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
	// listFresh is how long a process list is used again, see
	// procLists: connections that come together, e.g. the plugins',
	// share one.
	listFresh = 250 * time.Millisecond
)

var (
	errListKeepsGrowing = errors.New("process list keeps growing")
	errListFailed       = errors.New("process list failed")
)

const (
	// tcpTableOwnerPIDConnections is TCP_TABLE_OWNER_PID_CONNECTIONS:
	// the connections, each with its process.
	tcpTableOwnerPIDConnections = 4
	// errInsufficientBuffer is ERROR_INSUFFICIENT_BUFFER.
	errInsufficientBuffer = syscall.Errno(122)
	// maxTableTries is how often the table is asked for in a buffer of
	// the size it last took, and tableSlack rows more: connections may be
	// opened meanwhile.
	maxTableTries = 4
	tableSlack    = 16
	// tableRows is how many rows the first buffer holds.
	tableRows = 16
)

var (
	errNoSession         = errors.New("no session")
	errTableKeepsGrowing = errors.New("table keeps growing")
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

	table, err := ownerTable(procGetExtendedTCPTable, family,
		tcpTableOwnerPIDConnections, tcp6RowLen)
	if err != nil {
		return 0, 0, err
	}

	pid, err := tablePID(table, isV6, remote, local)
	if err != nil {
		return 0, 0, err
	}

	session, err := procLists.session(pid)

	return pid, session, err
}

// procList is the list of the processes, see processList, kept for
// listFresh and asked anew in the same buffer, as each connection asks
// for it, see ConnSession: one of a process not in it, e.g. one started
// since, asks anew at once.
type procList struct {
	mu   sync.Mutex
	buf  []uint64
	list []byte
	at   time.Time
}

// procLists is the process list ConnSession reads.
var procLists procList

// session is the session of the process pid, see listSession, by the
// list kept, or one asked anew.
func (p *procList) session(pid uint32) (uint32, error) {
	p.mu.Lock()
	defer p.mu.Unlock()

	stale := p.list == nil || time.Since(p.at) >= listFresh
	if !stale {
		session, err := listSession(p.list, pid)
		if !errors.Is(err, ErrNoProcess) {
			return session, err
		}
	}

	err := p.refresh()
	if err != nil {
		return 0, err
	}

	return listSession(p.list, pid)
}

// refresh asks for the list anew, see processList, in the buffer kept,
// which it keeps as processList grew it.
func (p *procList) refresh() error {
	buf, list, err := processList(p.buf)

	// Grown also for a list that failed, e.g. that kept growing.
	p.buf = buf
	if err != nil {
		p.list = nil

		return err
	}

	p.list, p.at = list, time.Now()

	return nil
}

// processList is NtQuerySystemInformation's list of the processes,
// SystemProcessInformation, see listSession, in buf where it fits, else
// in a new buffer, which it returns: asked again in a buffer of the size
// it said it takes, with room for processes started meanwhile.
func processList(buf []uint64) ([]uint64, []byte, error) {
	size := uint32(max(initialProcList, len(buf)*wordLen)) //nolint:gosec // a buffer's size

	for range maxListTries {
		// Of uint64s, for the entries' alignment.
		if words := int((size + wordLen - 1) / wordLen); len(buf) < words {
			buf = make([]uint64, words)
		}

		b := unsafe.Slice((*byte)(unsafe.Pointer(&buf[0])), len(buf)*wordLen)

		var need uint32

		r, _, _ := procNtQuerySystemInformation.Call(systemProcessInformation,
			uintptr(unsafe.Pointer(&buf[0])), uintptr(len(b)), uintptr(unsafe.Pointer(&need)))

		// An NTSTATUS, of 32 bits.
		switch status := uint32(r); status { //nolint:gosec // G115: see above
		case 0:
			return buf, b[:min(int(need), len(b))], nil
		case statusInfoLengthMismatch:
			size = max(need, size) + listSlack
		default:
			return buf, nil, fmt.Errorf("%w: NTSTATUS %#x", errListFailed, status)
		}
	}

	return buf, nil, errListKeepsGrowing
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

// ownerTable is the table that proc, GetExtendedTcpTable or its twin of
// UDP, gives of the address family and their processes, of class, with
// room at first for a few rows of rowLen, the longer of its two families'.
func ownerTable(proc *syscall.LazyProc, family, class uintptr, rowLen uint32) ([]byte, error) {
	size := tcpCountLen + tableRows*rowLen

	for range maxTableTries {
		buf := make([]byte, size)

		r, _, _ := proc.Call(uintptr(unsafe.Pointer(&buf[0])),
			uintptr(unsafe.Pointer(&size)), 0, family, class, 0)

		errno := syscall.Errno(r)
		if errno == 0 {
			return buf, nil
		}

		// Else size is what it takes now, and a few rows more for those
		// opened before the next try, e.g. on a busy PC.
		if errno != errInsufficientBuffer {
			return nil, fmt.Errorf("%s: %w", proc.Name, errno)
		}

		size += tableSlack * rowLen
	}

	return nil, fmt.Errorf("%s: %w", proc.Name, errTableKeepsGrowing)
}

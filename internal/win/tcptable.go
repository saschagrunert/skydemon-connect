package win

import (
	"encoding/binary"
	"errors"
	"net/netip"
)

// Sizes of the tables GetExtendedTcpTable gives of the connections and
// their processes, TCP_TABLE_OWNER_PID_CONNECTIONS: a count, then rows of
// MIB_TCPROW_OWNER_PID, of IPv4, or MIB_TCP6ROW_OWNER_PID, of IPv6.
const (
	tcpCountLen  = 4
	tcp4RowLen   = 24
	tcp6RowLen   = 56
	ipv6Len      = 16
	dwordLen     = 4
	tcp6LocalAt  = 0
	tcp6LPortAt  = ipv6Len + dwordLen
	tcp6RemoteAt = tcp6LPortAt + dwordLen
	tcp6RPortAt  = tcp6RemoteAt + ipv6Len + dwordLen
	tcp6PIDAt    = tcp6RPortAt + 2*dwordLen
	// A row of IPv4 starts with its dwState.
	tcp4LocalAt  = dwordLen
	tcp4LPortAt  = tcp4LocalAt + dwordLen
	tcp4RemoteAt = tcp4LPortAt + dwordLen
	tcp4RPortAt  = tcp4RemoteAt + dwordLen
	tcp4PIDAt    = tcp4RPortAt + dwordLen
)

// ErrNoConnection is why ConnSession finds no process: the table has no
// connection of those endpoints, e.g. one closed since.
var ErrNoConnection = errors.New("no such connection")

// errTable is a table cut short.
var errTable = errors.New("TCP table cut short")

// tablePID is the process of the connection from local to remote in
// table, a TCP_TABLE_OWNER_PID_CONNECTIONS table of IPv4, or of IPv6 with
// isV6, as GetExtendedTcpTable gives it.
func tablePID(table []byte, isV6 bool, local, remote netip.AddrPort) (uint32, error) {
	if len(table) < tcpCountLen {
		return 0, errTable
	}

	read, rowLen := row4, tcp4RowLen
	if isV6 {
		read, rowLen = row6, tcp6RowLen
	}

	n := int(binary.LittleEndian.Uint32(table))
	if n > (len(table)-tcpCountLen)/rowLen {
		return 0, errTable
	}

	for i := range n {
		from, to, pid := read(table[tcpCountLen+i*rowLen:][:rowLen])
		if from == local && to == remote {
			return pid, nil
		}
	}

	return 0, ErrNoConnection
}

// row4 is a MIB_TCPROW_OWNER_PID's endpoints and process.
func row4(row []byte) (netip.AddrPort, netip.AddrPort, uint32) {
	local := netip.AddrFrom4([4]byte(row[tcp4LocalAt:]))
	remote := netip.AddrFrom4([4]byte(row[tcp4RemoteAt:]))

	return netip.AddrPortFrom(local, port(row[tcp4LPortAt:])),
		netip.AddrPortFrom(remote, port(row[tcp4RPortAt:])),
		binary.LittleEndian.Uint32(row[tcp4PIDAt:])
}

// row6 is a MIB_TCP6ROW_OWNER_PID's endpoints and process.
func row6(row []byte) (netip.AddrPort, netip.AddrPort, uint32) {
	local := netip.AddrFrom16([ipv6Len]byte(row[tcp6LocalAt:]))
	remote := netip.AddrFrom16([ipv6Len]byte(row[tcp6RemoteAt:]))

	return netip.AddrPortFrom(local, port(row[tcp6LPortAt:])),
		netip.AddrPortFrom(remote, port(row[tcp6RPortAt:])),
		binary.LittleEndian.Uint32(row[tcp6PIDAt:])
}

// port is a table's port: a DWORD whose first two bytes are the port in
// network order.
func port(b []byte) uint16 { return binary.BigEndian.Uint16(b) }

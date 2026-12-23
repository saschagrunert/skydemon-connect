package win

import "encoding/binary"

// Sizes of the tables GetExtendedUdpTable gives of the UDP ports open and
// their processes, UDP_TABLE_OWNER_PID: a count, then rows of
// MIB_UDPROW_OWNER_PID, of IPv4, or MIB_UDP6ROW_OWNER_PID, of IPv6: an
// address, IPv6's with its scope, the port and the process.
const (
	udp4AddrLen = dwordLen
	udp6AddrLen = ipv6Len + dwordLen
	udp6RowLen  = udp6AddrLen + dwordLen + dwordLen
)

// UDPProcess is a process running, by its executable's name, with the UDP
// ports it has open.
type UDPProcess struct {
	Name  string
	Ports []uint16
}

// addUDPPorts adds to ports, by their processes, those of table, a
// UDP_TABLE_OWNER_PID table, whose rows start with an address of addrLen.
func addUDPPorts(ports map[uint32][]uint16, table []byte, addrLen int) error {
	if len(table) < tcpCountLen {
		return errTable
	}

	n, rows := int(binary.LittleEndian.Uint32(table)), table[tcpCountLen:]

	rowLen := addrLen + dwordLen + dwordLen
	if n > len(rows)/rowLen {
		return errTable
	}

	for i := range n {
		row := rows[i*rowLen:]
		pid := binary.LittleEndian.Uint32(row[addrLen+dwordLen:])
		ports[pid] = append(ports[pid], port(row[addrLen:]))
	}

	return nil
}

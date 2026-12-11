package win

import (
	"encoding/binary"
	"errors"
	"net/netip"
	"testing"
)

// tcp4Row is a row of an IPv4 table, of the connection from l to r of
// the process pid.
func tcp4Row(l, r netip.AddrPort, pid uint32) []byte {
	row := make([]byte, tcp4RowLen)
	binary.LittleEndian.PutUint32(row, 5) // MIB_TCP_STATE_ESTAB
	copy(row[tcp4LocalAt:], l.Addr().AsSlice())
	binary.BigEndian.PutUint16(row[tcp4LPortAt:], l.Port())
	copy(row[tcp4RemoteAt:], r.Addr().AsSlice())
	binary.BigEndian.PutUint16(row[tcp4RPortAt:], r.Port())
	binary.LittleEndian.PutUint32(row[tcp4PIDAt:], pid)

	return row
}

// tcp6Row is tcp4Row of IPv6.
func tcp6Row(l, r netip.AddrPort, pid uint32) []byte {
	row := make([]byte, tcp6RowLen)
	copy(row[tcp6LocalAt:], l.Addr().AsSlice())
	binary.BigEndian.PutUint16(row[tcp6LPortAt:], l.Port())
	copy(row[tcp6RemoteAt:], r.Addr().AsSlice())
	binary.BigEndian.PutUint16(row[tcp6RPortAt:], r.Port())
	binary.LittleEndian.PutUint32(row[tcp6PIDAt:], pid)

	return row
}

// table is a table of rows.
func table(rows ...[]byte) []byte {
	b := binary.LittleEndian.AppendUint32(nil, uint32(len(rows)))
	for _, r := range rows {
		b = append(b, r...)
	}

	return b
}

// The process of a connection is found by both its ends, also of IPv6;
// one not there, or a table cut short, is an error.
func TestTablePID(t *testing.T) {
	t.Parallel()

	server := netip.MustParseAddrPort("127.0.0.1:49080")
	client := netip.MustParseAddrPort("127.0.0.1:50123")
	other := netip.MustParseAddrPort("127.0.0.1:50124")

	table4 := table(
		tcp4Row(server, client, 10),
		tcp4Row(client, server, 20),
		tcp4Row(other, server, 30),
	)

	pid, err := tablePID(table4, false, client, server)
	if err != nil || pid != 20 {
		t.Errorf("IPv4: %d, %v", pid, err)
	}

	_, err = tablePID(table4, false, netip.MustParseAddrPort("127.0.0.1:1"), server)
	if !errors.Is(err, ErrNoConnection) {
		t.Errorf("none: %v", err)
	}

	server6 := netip.MustParseAddrPort("[::1]:49080")
	client6 := netip.MustParseAddrPort("[::1]:50123")

	pid, err = tablePID(table(tcp6Row(client6, server6, 40)), true, client6, server6)
	if err != nil || pid != 40 {
		t.Errorf("IPv6: %d, %v", pid, err)
	}

	for _, cut := range [][]byte{nil, table4[:3], table4[:len(table4)-1]} {
		_, err = tablePID(cut, false, client, server)
		if !errors.Is(err, errTable) {
			t.Errorf("cut to %d bytes: %v", len(cut), err)
		}
	}
}

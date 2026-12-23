package win

import (
	"encoding/binary"
	"errors"
	"reflect"
	"testing"
)

// udpRow is a row of a table of UDP ports whose addresses take addrLen.
func udpRow(addrLen int, port uint16, pid uint32) []byte {
	row := binary.BigEndian.AppendUint16(make([]byte, addrLen), port)

	return binary.LittleEndian.AppendUint32(append(row, 0, 0), pid)
}

// The ports of both tables are found by their process; a table cut short
// is an error.
func TestAddUDPPorts(t *testing.T) {
	t.Parallel()

	ports := map[uint32][]uint16{}
	table4 := table(udpRow(udp4AddrLen, 49002, 10), udpRow(udp4AddrLen, 5353, 20))

	err := errors.Join(addUDPPorts(ports, table4, udp4AddrLen),
		addUDPPorts(ports, table(udpRow(udp6AddrLen, 4000, 10)), udp6AddrLen))
	if want := map[uint32][]uint16{10: {49002, 4000}, 20: {5353}}; err != nil ||
		!reflect.DeepEqual(ports, want) {
		t.Errorf("ports %v, %v, want %v", ports, err, want)
	}

	for _, cut := range [][]byte{nil, table4[:3], table4[:len(table4)-1]} {
		err = addUDPPorts(ports, cut, udp4AddrLen)
		if !errors.Is(err, errTable) {
			t.Errorf("cut to %d bytes: %v", len(cut), err)
		}
	}
}

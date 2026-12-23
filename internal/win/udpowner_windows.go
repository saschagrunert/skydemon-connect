//go:build windows

package win

import "syscall"

// procGetExtendedUDPTable is GetExtendedTcpTable's twin of UDP.
var procGetExtendedUDPTable = iphlpapi.NewProc("GetExtendedUdpTable")

// udpTableOwnerPID is UDP_TABLE_OWNER_PID: the UDP ports open, each with
// its process.
const udpTableOwnerPID = 1

// UDPProcesses are the processes running, of any user, each with the UDP
// ports it has open, of IPv4 and IPv6.
func UDPProcesses() ([]UDPProcess, error) {
	ports := map[uint32][]uint16{}

	for _, ip := range []struct {
		family  uintptr
		addrLen int
	}{{syscall.AF_INET, udp4AddrLen}, {syscall.AF_INET6, udp6AddrLen}} {
		table, err := ownerTable(procGetExtendedUDPTable, ip.family, udpTableOwnerPID, udp6RowLen)
		if err == nil {
			err = addUDPPorts(ports, table, ip.addrLen)
		}

		if err != nil {
			return nil, err
		}
	}

	var out []UDPProcess

	_, err := anyProcess(func(pid uint32, name string) bool {
		out = append(out, UDPProcess{Name: name, Ports: ports[pid]})

		return false
	})

	return out, err
}

//go:build windows

package win

import (
	"net"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
)

// A port this process has open, of IPv4 and of IPv6, is told of it, by its
// executable's name.
func TestUDPProcesses(t *testing.T) {
	t.Parallel()

	for _, ip := range []net.IP{net.IPv4(127, 0, 0, 1), net.IPv6loopback} {
		conn, err := net.ListenUDP("udp", &net.UDPAddr{IP: ip})
		if err != nil {
			t.Logf("%v: %v", ip, err) // e.g. a PC without IPv6

			continue
		}

		port := conn.LocalAddr().(*net.UDPAddr).AddrPort().Port() //nolint:forcetypeassert // UDP

		found, err := UDPProcesses()
		_ = conn.Close()

		if err != nil || !slices.ContainsFunc(found, func(p UDPProcess) bool {
			return strings.EqualFold(p.Name, filepath.Base(os.Args[0])) &&
				slices.Contains(p.Ports, port)
		}) {
			t.Errorf("%v: port %d not found of %s, %v", ip, port, os.Args[0], err)
		}
	}
}

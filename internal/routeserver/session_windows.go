//go:build windows

package routeserver

import (
	"log"
	"net"
	"os"

	"github.com/saschagrunert/skydemon-connect/internal/win"
)

// OwnSession is listener refusing the connections of processes of other
// Windows sessions than this process's, see sessionListener; listener as
// it is should this process's session be unknown, which is logged. Each
// line it logs starts with prefix, e.g. "route: ".
func OwnSession(listener net.Listener, l *log.Logger, prefix string) net.Listener {
	own, err := win.ProcessIDSession(uint32(os.Getpid())) //nolint:gosec // a process ID
	if err != nil {
		l.Printf(prefix+"any Windows session served: %v", err)

		return listener
	}

	return newSessionListener(listener, own, win.ConnSession, l, prefix)
}

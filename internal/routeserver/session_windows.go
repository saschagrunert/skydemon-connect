//go:build windows

package routeserver

import (
	"log"
	"net"
	"os"
	"sync"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/win"
)

// ownSession is listener refusing the connections of processes of other
// Windows sessions than this process's, see sessionListener; listener as
// it is should this process's session be unknown, which is logged.
func ownSession(listener net.Listener, l *log.Logger) net.Listener {
	own, err := win.ProcessIDSession(uint32(os.Getpid())) //nolint:gosec // a process ID
	if err != nil {
		l.Printf("route: any Windows session served: %v", err)

		return listener
	}

	return &sessionListener{
		Listener: listener, own: own, session: win.ConnSession, log: l, now: nil,
		mu: sync.Mutex{}, windowAt: time.Time{}, logged: 0, refused: 0, unknown: 0,
	}
}

//go:build !windows

package routeserver

import (
	"log"
	"net"
)

// ownSession is listener: elsewhere than on Windows, which tells the
// session of a connection's process, there is none to check.
func ownSession(listener net.Listener, _ *log.Logger) net.Listener { return listener }

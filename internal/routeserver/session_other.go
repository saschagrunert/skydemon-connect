//go:build !windows

package routeserver

import (
	"log"
	"net"
)

// OwnSession is listener: elsewhere than on Windows, which tells the
// session of a connection's process, there is none to check.
func OwnSession(listener net.Listener, _ *log.Logger, _ string) net.Listener { return listener }

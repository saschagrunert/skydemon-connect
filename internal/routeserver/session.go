package routeserver

import (
	"errors"
	"log"
	"net"
	"net/netip"
	"sync"
)

// maxLoggedProcesses bounds the processes sessionListener logs, each
// once: refused, or served with its session not known.
const maxLoggedProcesses = 16

// errOtherSession is why a connection is refused: its process runs in
// another Windows session, e.g. another user's, switched to or over
// Remote Desktop.
var errOtherSession = errors.New("of another Windows session")

// idlePID and systemPID are the PIDs of Windows' idle and System
// processes, in session 0, which a connection may name, e.g. as its
// process ended: its session is taken as not known, see errSystemPID.
const (
	idlePID   = 0
	systemPID = 4
)

// errSystemPID is why a connection of idlePID or systemPID is served.
var errSystemPID = errors.New("of Windows itself, not of a program")

// sessionListener is a listener that refuses the connections whose
// process runs in another session than own, as session tells it of a
// connection from local to remote, with the process: so that another
// user of the PC can't ask the route, make aircraft files, import plans
// or open forms in this one's. One whose session can't be told, e.g. as
// its process ended, its socket handed on, is served, logged once a
// process: refused, the routes could fail for a launch Windows tells
// oddly.
type sessionListener struct {
	net.Listener

	own     uint32
	session func(local, remote netip.AddrPort) (uint32, uint32, error)
	log     *log.Logger

	mu     sync.Mutex
	logged map[uint32]bool
}

// Accept is the next connection not refused, see sessionListener; the
// refused ones are closed.
func (l *sessionListener) Accept() (net.Conn, error) {
	for {
		c, err := l.Listener.Accept()
		if err != nil {
			return nil, err
		}

		pid, err := l.check(c)
		if err == nil {
			return c, nil
		}

		l.logOncef(pid, "route: refused a connection from %v, of process %d: %v",
			c.RemoteAddr(), pid, err)

		_ = c.Close()
	}
}

// check returns why c is refused, with its process: errOtherSession for
// one of another session, nil for one of this session, or whose session
// can't be told.
func (l *sessionListener) check(c net.Conn) (uint32, error) {
	local, okLocal := c.LocalAddr().(*net.TCPAddr)
	remote, okRemote := c.RemoteAddr().(*net.TCPAddr)

	if !okLocal || !okRemote {
		return 0, nil
	}

	pid, session, err := l.session(local.AddrPort(), remote.AddrPort())
	if err == nil && (pid == idlePID || pid == systemPID) {
		err = errSystemPID
	}

	switch {
	case err != nil:
		l.logOncef(pid, "route: served a connection from %v, of process %d, its session "+
			"not known: %v", c.RemoteAddr(), pid, err)

		return pid, nil
	case session != l.own:
		return pid, errOtherSession
	}

	return pid, nil
}

// logOncef logs, once for the process pid, 0 for none known, and for
// maxLoggedProcesses at most.
func (l *sessionListener) logOncef(pid uint32, format string, args ...any) {
	l.mu.Lock()
	defer l.mu.Unlock()

	if l.logged[pid] || len(l.logged) >= maxLoggedProcesses {
		return
	}

	if l.logged == nil {
		l.logged = map[uint32]bool{}
	}

	l.logged[pid] = true
	l.log.Printf(format, args...)
}

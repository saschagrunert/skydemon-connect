package routeserver

import (
	"errors"
	"fmt"
	"log"
	"net"
	"net/netip"
	"sync"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/win"
)

// The session check's log: at most maxSessionLogs lines a sessionLogEvery,
// the rest counted, and told in one line, see sessionListener.logf.
const (
	maxSessionLogs  = 8
	sessionLogEvery = time.Minute
)

// errOtherSession is why a connection is refused: its process runs in
// another Windows session, e.g. another user's, switched to or over
// Remote Desktop.
var errOtherSession = errors.New("of another Windows session")

// errGone is why a connection is refused whose process can't be told:
// the connection is gone, or the process it names, e.g. as it ended
// right after it asked, its socket handed on to another: such a
// connection can't be tied to a session, which another user could
// arrange to get past the check.
var errGone = errors.New("its process gone")

// idlePID and systemPID are the PIDs of Windows' idle and System
// processes, in session 0, which a connection may name, e.g. as its
// process ended: refused as errGone.
const (
	idlePID   = 0
	systemPID = 4
)

// errRefused is what a refused connection reads, see sessionConn.
var errRefused = errors.New("connection refused")

// sessionListener is a listener whose connections are checked, see
// sessionConn: refused, closed, are those whose process runs in another
// session than own, as session tells it of a connection from local to
// remote, with the process, so that another user of the PC can't ask the
// route, make aircraft files, import plans or open forms in this one's,
// and those whose process can't be told, as the connection or the
// process is gone, see errGone. Served are those of own, and those whose
// session can't be told as Windows' lookups failed: refused, the routes
// could fail for a Windows that tells them oddly. Each but those of own,
// which aren't logged, is logged, at most maxSessionLogs lines a
// sessionLogEvery, the rest counted.
type sessionListener struct {
	net.Listener

	own     uint32
	session func(local, remote netip.AddrPort) (uint32, uint32, error)
	log     *log.Logger
	// prefix starts each line logged, e.g. "route: ", see OwnSession.
	prefix string
	// now is the time, nil for time.Now.
	now func() time.Time

	mu       sync.Mutex
	windowAt time.Time
	logged   int
	refused  int
	unknown  int
}

// newSessionListener is listener, checked, for a process of session own,
// see sessionListener and OwnSession.
func newSessionListener(
	listener net.Listener,
	own uint32,
	session func(local, remote netip.AddrPort) (uint32, uint32, error),
	l *log.Logger,
	prefix string,
) *sessionListener {
	return &sessionListener{
		Listener: listener, own: own, session: session, log: l, prefix: prefix, now: nil,
		mu: sync.Mutex{}, windowAt: time.Time{}, logged: 0, refused: 0, unknown: 0,
	}
}

// Accept is the next connection, checked as it is first read or written,
// see sessionConn: on its own goroutine, not this one, which accepts
// the next meanwhile.
func (l *sessionListener) Accept() (net.Conn, error) {
	c, err := l.Listener.Accept()
	if err != nil {
		return nil, err
	}

	return &sessionConn{Conn: c, l: l, once: sync.Once{}, err: nil}, nil
}

// Close closes the listener, telling what wasn't logged one by one.
func (l *sessionListener) Close() error {
	l.mu.Lock()
	l.summaryLocked()
	l.mu.Unlock()

	return l.Listener.Close()
}

// sessionConn is a connection of sessionListener, checked once, as it is
// first read or written: one refused is closed, and reads and writes
// errRefused.
type sessionConn struct {
	net.Conn

	l    *sessionListener
	once sync.Once
	err  error
}

// Read reads, once the connection is checked.
func (c *sessionConn) Read(b []byte) (int, error) {
	err := c.admit()
	if err != nil {
		return 0, err
	}

	return c.Conn.Read(b)
}

// Write writes, once the connection is checked.
func (c *sessionConn) Write(b []byte) (int, error) {
	err := c.admit()
	if err != nil {
		return 0, err
	}

	return c.Conn.Write(b)
}

// closeWriter is a connection whose writing side shuts on its own, as a
// *net.TCPConn's does.
type closeWriter interface{ CloseWrite() error }

// CloseWrite shuts the connection's writing side where it can, as
// http.Server asks of one before closing it, so that the client reads
// the whole answer; nil for one that can't.
func (c *sessionConn) CloseWrite() error {
	w, ok := c.Conn.(closeWriter)
	if !ok {
		return nil
	}

	return w.CloseWrite()
}

// admit checks the connection, once, and closes it if refused.
func (c *sessionConn) admit() error {
	c.once.Do(func() {
		pid, err := c.l.check(c.Conn)
		if err == nil {
			return
		}

		c.l.logf(true, "refused a connection from %v, of process %d: %v",
			c.RemoteAddr(), pid, err)

		_ = c.Close()
		c.err = fmt.Errorf("%w: %w", errRefused, err)
	})

	return c.err
}

// check returns why c is refused, with its process: errOtherSession for
// one of another session, errGone for one whose connection or process is
// gone; nil for one of this session, or whose session can't be told as
// Windows' lookups failed, which is logged.
func (l *sessionListener) check(c net.Conn) (uint32, error) {
	local, okLocal := c.LocalAddr().(*net.TCPAddr)
	remote, okRemote := c.RemoteAddr().(*net.TCPAddr)

	if !okLocal || !okRemote {
		return 0, nil
	}

	pid, session, err := l.session(local.AddrPort(), remote.AddrPort())

	switch {
	case errors.Is(err, win.ErrNoConnection) || errors.Is(err, win.ErrNoProcess):
		return pid, fmt.Errorf("%w: %w", errGone, err)
	case err != nil:
		l.logf(false, "served a connection from %v, of process %d, its session not known: %v",
			c.RemoteAddr(), pid, err)

		return pid, nil
	case pid == idlePID || pid == systemPID:
		return pid, fmt.Errorf("%w: of Windows itself, not of a program", errGone)
	case session != l.own:
		return pid, errOtherSession
	}

	return pid, nil
}

// logf logs format, of a connection refused or else served, at most
// maxSessionLogs lines a sessionLogEvery: those beyond are counted, and
// told in one line, as the next is logged after, or the listener closes.
func (l *sessionListener) logf(refused bool, format string, args ...any) {
	l.mu.Lock()
	defer l.mu.Unlock()

	now := time.Now
	if l.now != nil {
		now = l.now
	}

	if at := now(); at.Sub(l.windowAt) >= sessionLogEvery {
		l.summaryLocked()
		l.windowAt, l.logged = at, 0
	}

	if l.logged < maxSessionLogs {
		l.logged++
		l.log.Printf(l.prefix+format, args...)

		return
	}

	if refused {
		l.refused++
	} else {
		l.unknown++
	}
}

// summaryLocked tells the connections not logged one by one, see logf.
func (l *sessionListener) summaryLocked() {
	if l.refused == 0 && l.unknown == 0 {
		return
	}

	l.log.Printf(l.prefix+"%d more connections refused, and %d more served with "+
		"their session not known, not logged one by one", l.refused, l.unknown)

	l.refused, l.unknown = 0, 0
}

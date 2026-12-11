package routeserver

import (
	"errors"
	"fmt"
	"io"
	"net"
	"net/netip"
	"strings"
	"testing"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/testutil"
	"github.com/saschagrunert/skydemon-connect/internal/win"
)

// sessionWait bounds the waits of the session tests: a check that is
// wrong fails, rather than hangs.
const sessionWait = 5 * time.Second

var errNoTable = errors.New("no table")

// A connection whose process runs in another session, or whose
// connection or process is gone, also Windows' own, is refused, closed;
// one of this session, or whose session Windows' lookups can't tell, is
// served. Each but this session's is logged. The check runs as the
// connection is first read, not as it is accepted.
func TestSessionListener(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		name     string
		pid      uint32
		session  uint32
		err      error
		accepted bool
		logged   string
	}{
		{"own", 7, 1, nil, true, ""},
		{"other", 7, 2, nil, false, "of process 7: of another Windows session"},
		{"not listed", 7, 0, win.ErrNoProcess, false, "of process 7: its process gone: " +
			win.ErrNoProcess.Error()},
		{"no connection", 0, 0, win.ErrNoConnection, false, "of process 0: its process gone: " +
			win.ErrNoConnection.Error()},
		{"not known", 0, 0, errNoTable, true, "of process 0, its session not known: " +
			errNoTable.Error()},
		// Windows' own, in session 0 as a service's: gone too.
		{"idle", 0, 0, nil, false, "of process 0: its process gone: of Windows itself"},
		{"System", 4, 0, nil, false, "of process 4: its process gone: of Windows itself"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()

			inner, err := (&net.ListenConfig{}).Listen(t.Context(), "tcp", "127.0.0.1:0")
			if err != nil {
				t.Fatal(err)
			}

			l, out := testutil.Logger()
			listener := &sessionListener{
				Listener: inner, own: 1, log: l,
				session: func(local, remote netip.AddrPort) (uint32, uint32, error) {
					if local.Port() != netip.MustParseAddrPort(inner.Addr().String()).Port() ||
						remote.Port() == 0 {
						t.Errorf("endpoints %v, %v", local, remote)
					}

					return tc.pid, tc.session, tc.err
				},
			}

			defer func() { _ = listener.Close() }()

			go echoOne(listener)

			// Twice, logged each time.
			for range 2 {
				if got := answered(t, inner.Addr().String()); got != tc.accepted {
					t.Errorf("answered %v, want %v", got, tc.accepted)
				}
			}

			if got := out.String(); strings.Count(got, "route: ") != 2*min(len(tc.logged), 1) ||
				!strings.Contains(got, tc.logged) {
				t.Errorf("log %q, want %q twice", got, tc.logged)
			}
		})
	}
}

// echoOne answers each connection of l with one byte, once it read one:
// a refused one reads an error, and answers nothing.
func echoOne(l net.Listener) {
	for {
		c, err := l.Accept()
		if err != nil {
			return
		}

		go func() {
			defer func() { _ = c.Close() }()

			_ = c.SetDeadline(time.Now().Add(sessionWait))

			b := make([]byte, 1)

			_, err := c.Read(b)
			if err == nil {
				_, _ = c.Write(b)
			}
		}()
	}
}

// answered reports whether a connection to addr is answered, see echoOne,
// rather than closed.
func answered(t *testing.T, addr string) bool {
	t.Helper()

	c, err := (&net.Dialer{Timeout: sessionWait}).DialContext(t.Context(), "tcp", addr)
	if err != nil {
		t.Fatal(err)
	}

	defer func() { _ = c.Close() }()

	_ = c.SetDeadline(time.Now().Add(sessionWait))

	_, err = c.Write([]byte{1})
	if err != nil {
		return false
	}

	_, err = c.Read(make([]byte, 1))

	var timeout net.Error
	if errors.As(err, &timeout) && timeout.Timeout() {
		t.Error("neither answered nor closed")
	}

	return err == nil
}

// The check runs as a connection is read, not as it is accepted: while
// one's check waits, the next is accepted.
func TestSessionCheckOffAccept(t *testing.T) {
	t.Parallel()

	inner, err := (&net.ListenConfig{}).Listen(t.Context(), "tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}

	release := make(chan struct{})
	checking := make(chan struct{}, 2)

	l, _ := testutil.Logger()
	listener := &sessionListener{
		Listener: inner, own: 1, log: l,
		session: func(netip.AddrPort, netip.AddrPort) (uint32, uint32, error) {
			checking <- struct{}{}

			<-release

			return 7, 1, nil
		},
	}

	defer func() { _ = listener.Close() }()

	accepted := make(chan net.Conn, 2)

	go func() {
		for {
			c, err := listener.Accept()
			if err != nil {
				return
			}

			accepted <- c
		}
	}()

	dial := func() net.Conn {
		c, err := (&net.Dialer{Timeout: sessionWait}).DialContext(t.Context(), "tcp",
			inner.Addr().String())
		if err != nil {
			t.Fatal(err)
		}

		return c
	}

	first := dial()
	defer func() { _ = first.Close() }()

	_, _ = first.Write([]byte{1})

	var server net.Conn

	select {
	case server = <-accepted:
	case <-time.After(sessionWait):
		t.Fatal("first not accepted")
	}

	defer func() { _ = server.Close() }()

	read := make(chan error, 1)

	go func() {
		_, err := server.Read(make([]byte, 1))
		read <- err
	}()

	<-checking

	second := dial()
	defer func() { _ = second.Close() }()

	select {
	case c := <-accepted:
		_ = c.Close()
	case <-time.After(sessionWait):
		t.Error("second not accepted while the first is checked")
	}

	close(release)

	err = <-read
	if err != nil {
		t.Errorf("first, once checked: %v", err)
	}
}

// A refused connection reads and writes errRefused, also as it is first
// written, and the check runs once.
func TestSessionConnRefused(t *testing.T) {
	t.Parallel()

	server, client := net.Pipe()

	defer func() { _ = client.Close() }()

	checks := 0
	l, _ := testutil.Logger()
	listener := &sessionListener{log: l, own: 1}
	listener.session = func(netip.AddrPort, netip.AddrPort) (uint32, uint32, error) {
		checks++

		return 7, 2, nil
	}

	// A pipe's addresses aren't TCP's: checked as such by a TCP one.
	c := &sessionConn{Conn: tcpAddrs{server}, l: listener}

	_, err := c.Write([]byte{1})
	if !errors.Is(err, errRefused) || !errors.Is(err, errOtherSession) {
		t.Errorf("write: %v", err)
	}

	_, err = c.Read(make([]byte, 1))
	if !errors.Is(err, errRefused) {
		t.Errorf("read: %v", err)
	}

	if checks != 1 {
		t.Errorf("checked %d times", checks)
	}
}

// A connection's writing side shuts on its own, as of the TCP connection
// it is: the client reads its end, while it can still write.
func TestSessionConnCloseWrite(t *testing.T) {
	t.Parallel()

	inner, err := (&net.ListenConfig{}).Listen(t.Context(), "tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}

	l, _ := testutil.Logger()
	listener := &sessionListener{
		Listener: inner, own: 1, log: l,
		session: func(netip.AddrPort, netip.AddrPort) (uint32, uint32, error) { return 7, 1, nil },
	}

	defer func() { _ = listener.Close() }()

	accepted := make(chan net.Conn, 1)

	go func() {
		c, err := listener.Accept()
		if err == nil {
			accepted <- c
		}
	}()

	client, err := (&net.Dialer{Timeout: sessionWait}).DialContext(t.Context(), "tcp",
		inner.Addr().String())
	if err != nil {
		t.Fatal(err)
	}

	defer func() { _ = client.Close() }()

	_ = client.SetDeadline(time.Now().Add(sessionWait))

	var server net.Conn

	select {
	case server = <-accepted:
	case <-time.After(sessionWait):
		t.Fatal("not accepted")
	}

	defer func() { _ = server.Close() }()

	w, ok := server.(closeWriter)
	if !ok {
		t.Fatal("no CloseWrite")
	}

	err = w.CloseWrite()
	if err != nil {
		t.Fatal(err)
	}

	_, err = client.Read(make([]byte, 1))
	if !errors.Is(err, io.EOF) {
		t.Errorf("read after CloseWrite: %v", err)
	}

	_, err = client.Write([]byte{1})
	if err != nil {
		t.Errorf("write after CloseWrite: %v", err)
	}

	// One that can't shuts nothing.
	pipe, other := net.Pipe()

	defer func() { _, _ = pipe.Close(), other.Close() }()

	err = (&sessionConn{Conn: pipe, l: listener}).CloseWrite()
	if err != nil {
		t.Errorf("a pipe: %v", err)
	}
}

// tcpAddrs is a connection with TCP addresses.
type tcpAddrs struct{ net.Conn }

func (tcpAddrs) LocalAddr() net.Addr {
	return net.TCPAddrFromAddrPort(netip.MustParseAddrPort("127.0.0.1:49080"))
}

func (tcpAddrs) RemoteAddr() net.Addr {
	return net.TCPAddrFromAddrPort(netip.MustParseAddrPort("127.0.0.1:50000"))
}

// The log has at most maxSessionLogs lines a sessionLogEvery; the rest
// are counted, and told in one line, as the next is logged after it, or
// the listener closes.
func TestSessionLogsBounded(t *testing.T) {
	t.Parallel()

	inner, err := (&net.ListenConfig{}).Listen(t.Context(), "tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}

	clock := time.Date(2026, 12, 11, 8, 0, 0, 0, time.UTC)
	l, out := testutil.Logger()
	listener := &sessionListener{Listener: inner, log: l, now: func() time.Time { return clock }}

	for i := range 2 * maxSessionLogs {
		listener.logf(i%2 == 0, "%d", i)
	}

	if got := strings.Count(out.String(), "route: "); got != maxSessionLogs {
		t.Errorf("%d logged, want %d", got, maxSessionLogs)
	}

	clock = clock.Add(sessionLogEvery)

	listener.logf(true, "next")

	summary := fmt.Sprintf("%d more connections refused, and %d more served",
		maxSessionLogs/2, maxSessionLogs/2)
	if got := out.String(); !strings.Contains(got, summary) ||
		!strings.HasSuffix(got, "route: next\n") {
		t.Errorf("after a while: %q", got)
	}

	for range maxSessionLogs {
		listener.logf(false, "again")
	}

	_ = listener.Close()

	if got := out.String(); !strings.Contains(
		got,
		"0 more connections refused, and 1 more served",
	) {
		t.Errorf("as it closes: %q", got)
	}
}

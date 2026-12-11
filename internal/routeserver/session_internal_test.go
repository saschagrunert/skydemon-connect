package routeserver

import (
	"errors"
	"net"
	"net/netip"
	"strings"
	"testing"

	"github.com/saschagrunert/skydemon-connect/internal/testutil"
)

var (
	errNotListed = errors.New("no such process")
	errNoTable   = errors.New("no table")
)

// Only a connection whose process runs in another session is refused,
// closed: one whose session can't be told, also as its process isn't
// listed, is served. Each is logged once for its process.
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
		{"not listed", 7, 0, errNotListed, true, "of process 7, its session not known: " +
			errNotListed.Error()},
		{"not known", 0, 0, errNoTable, true, "of process 0, its session not known: " +
			errNoTable.Error()},
		// Windows' own, in session 0 as a service's: not known either.
		{"idle", 0, 0, nil, true, "of process 0, its session not known: " + errSystemPID.Error()},
		{"System", 4, 0, nil, true, "of process 4, its session not known: " + errSystemPID.Error()},
	} {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()

			inner, err := (&net.ListenConfig{}).Listen(t.Context(), "tcp", "127.0.0.1:0")
			if err != nil {
				t.Fatal(err)
			}

			defer func() { _ = inner.Close() }()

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

			accepted := make(chan net.Conn, 1)

			go func() {
				for {
					c, err := listener.Accept()
					if err != nil {
						return
					}

					accepted <- c
				}
			}()

			// Twice, logged once.
			for range 2 {
				connect(t, inner.Addr().String(), accepted, tc.accepted)
			}

			if got := out.String(); strings.Count(got, "route: ") != min(len(tc.logged), 1) ||
				!strings.Contains(got, tc.logged) {
				t.Errorf("log %q, want %q once", got, tc.logged)
			}
		})
	}
}

// connect connects to addr, and checks that the connection is accepted,
// or closed, with accept.
func connect(t *testing.T, addr string, accepted <-chan net.Conn, accept bool) {
	t.Helper()

	c, err := (&net.Dialer{}).DialContext(t.Context(), "tcp", addr)
	if err != nil {
		t.Fatal(err)
	}

	defer func() { _ = c.Close() }()

	if accept {
		_ = (<-accepted).Close()

		return
	}

	// Closed: the read ends.
	_, err = c.Read(make([]byte, 1))
	if err == nil {
		t.Error("not closed")
	}
}

// The processes logged are bounded.
func TestSessionLogsBounded(t *testing.T) {
	t.Parallel()

	l, out := testutil.Logger()
	listener := &sessionListener{log: l}

	for pid := range uint32(2 * maxLoggedProcesses) {
		listener.logOncef(pid, "route: %d", pid)
	}

	if got := strings.Count(out.String(), "route: "); got != maxLoggedProcesses {
		t.Errorf("%d logged, want %d", got, maxLoggedProcesses)
	}
}

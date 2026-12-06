package routeserver

import (
	"testing"

	"github.com/saschagrunert/skydemon-connect/internal/testutil"
)

// net/http's own errors, e.g. a handler's panic, go to the server's log,
// after "route: ".
func TestErrorLog(t *testing.T) {
	t.Parallel()

	l, out := testutil.Logger()
	s := New(&Config{Dir: t.TempDir(), Log: l})

	srv := s.httpServer()
	if srv.ErrorLog == nil || srv.Handler != s {
		t.Fatalf("server %+v", srv)
	}

	srv.ErrorLog.Printf("http: panic serving %s: %s", "127.0.0.1:1234", "boom")

	if want := "route: http: panic serving 127.0.0.1:1234: boom\n"; out.String() != want {
		t.Errorf("logged %q, want %q", out, want)
	}
}

// Before the first look ended, there is no route as it hasn't.
func TestNoRouteYet(t *testing.T) {
	t.Parallel()

	l, _ := testutil.Logger()

	s := New(&Config{Dir: t.TempDir(), Log: l})
	if got := s.noRouteYet(); got != "the first look at SkyDemon's routes hasn't ended yet" {
		t.Errorf("before: %q", got)
	}

	s.look()

	if got := s.noRouteYet(); got != "none saved yet" {
		t.Errorf("after: %q", got)
	}
}

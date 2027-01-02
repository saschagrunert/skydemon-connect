package routeserver

import (
	"fmt"
	"net"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"testing/synctest"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/testutil"
)

// net/http's own errors, e.g. a handler's panic, go to the server's log,
// after "route: ".
func TestErrorLog(t *testing.T) {
	t.Parallel()

	l, out := testutil.Logger()
	s := New(&Config{Dir: t.TempDir(), Log: l})

	srv := s.httpServer()
	if srv.ErrorLog == nil || srv.Handler != s || srv.MaxHeaderBytes != maxHeaderBytes ||
		srv.ReadHeaderTimeout != readHeaderTimeout || srv.IdleTimeout != idleTimeout {
		t.Fatalf("server %+v", srv)
	}

	srv.ErrorLog.Printf("http: panic serving %s: %s", "127.0.0.1:1234", "boom")

	if want := "route: http: panic serving 127.0.0.1:1234: boom\n"; out.String() != want {
		t.Errorf("logged %q, want %q", out, want)
	}
}

// The plugins' largest request for the route fits maxHeaderBytes: the
// route plugin's, each of its texts of the most bytes taken, all of characters
// percent-encoded, with headers of a few KB besides, gets its answer, not
// net/http's 431.
func TestLargestRequestFits(t *testing.T) {
	t.Parallel()

	s := New(&Config{Dir: t.TempDir(), Log: testutil.Log(t)})
	srv := s.httpServer()

	listener, err := new(net.ListenConfig).Listen(t.Context(), "tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}

	go func() { _ = srv.Serve(listener) }()

	t.Cleanup(func() { _ = srv.Close() })

	// Of three bytes in UTF-8, percent-encoded to nine.
	text := func(bytes int) string { return url.QueryEscape(strings.Repeat("€", bytes/3)) }
	path := "/route?" + PluginParam + "=" + strings.Repeat("0", 64) +
		"&" + PlanParam + "=" + text(MaxPlan) +
		"&" + ProceduresParam + "=" + text(MaxProcedures) +
		"&" + SetupDoneParam + "=" + text(MaxSetupDone) +
		"&" + SetupStateParam + "=" + text(MaxSetupDone) +
		"&" + FailedParam + "=" + strings.Repeat("0", 64) +
		"&" + FailedWhyParam + "=" + text(maxFailedWhy) +
		"&" + RouteTextParam + "=" + text(MaxRouteText) +
		"&" + BugSetParam + "=" + text(MaxBugSet) +
		"&" + FreqsParam + "=" + text(MaxFreqs) +
		"&" + NotesParam + "=" + text(MaxNotes) +
		"&" + LegParam + "=" + text(MaxLeg) +
		"&" + GPSPrevParam + "=" + text(MaxGPSIdent) +
		"&" + GPSNextParam + "=" + text(MaxGPSIdent) +
		"&" + FlightParam + "=1&" + SeenParam + "=1&" + NonceParam + "=" + strings.Repeat("0", 32)

	req, err := http.NewRequestWithContext(t.Context(), http.MethodGet,
		"http://"+listener.Addr().String()+path, http.NoBody)
	if err != nil {
		t.Fatal(err)
	}

	req.Header.Set("Origin", "coui://html_ui")
	req.Header.Set("X-Headers", strings.Repeat("x", 4<<10))

	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}

	_ = resp.Body.Close()

	if resp.StatusCode == http.StatusRequestHeaderFieldsTooLarge {
		t.Errorf("a request of %d bytes refused: %s", len(path), resp.Status)
	}
}

// Before the first look ended, there is no route as it hasn't.
func TestNoRouteYet(t *testing.T) {
	t.Parallel()

	l, _ := testutil.Logger()

	s := New(&Config{Dir: t.TempDir(), Log: l})
	if got := s.noRouteYet(); got != "SkyDemon's routes are still being read" {
		t.Errorf("before: %q", got)
	}

	s.look()

	if got := s.noRouteYet(); got != "none saved yet" {
		t.Errorf("after: %q", got)
	}
}

// A load retried that fails, with none failed before, as a look between
// may leave it, is logged, as a load that fails anew.
func TestLoadFailsAfterNone(t *testing.T) {
	t.Parallel()

	l, out := testutil.Logger()
	s := New(&Config{Dir: t.TempDir(), Log: l})

	s.mu.Lock()
	s.loadLocked(file{path: filepath.Join("routes", "r.flightplan")}, false,
		&readRoutes{err: errTooBig})
	s.mu.Unlock()

	if want := "route: r.flightplan: " + errTooBig.Error(); !strings.Contains(out.String(), want) {
		t.Errorf("log:\n%s", out.String())
	}
}

// Serve, also one whose listener fails, returns once the look running
// ended, at most shutdownFor after it stopped serving.
func TestServeWaitsLooks(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		name string
		look time.Duration
		want time.Duration
	}{
		{"ends", time.Second, time.Second},
		{"hangs", time.Hour, shutdownFor},
	} {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()

			synctest.Test(t, func(t *testing.T) {
				lc := net.ListenConfig{}

				l, err := lc.Listen(t.Context(), "tcp", "127.0.0.1:0")
				if err != nil {
					t.Skipf("no listener in the bubble: %v", err)
				}

				_ = l.Close()

				s := New(&Config{Dir: t.TempDir(), Log: testutil.Log(t)})
				running := make(chan struct{})
				s.looks.running = running
				look := time.AfterFunc(tc.look, func() { close(running) })

				start := time.Now()

				err = s.Serve(t.Context(), l)
				if err == nil {
					t.Error("no error")
				}

				if waited := time.Since(start); waited != tc.want {
					t.Errorf("returned after %v, want %v", waited, tc.want)
				}

				look.Stop()
			})
		})
	}
}

// Serve, as it stops, waits for the look running until it ended, but for
// one that hangs, no longer than it is told.
func TestWaitLooks(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		s := New(&Config{Dir: t.TempDir(), Log: testutil.Log(t)})

		// None running: at once.
		start := time.Now()

		s.waitLooks(time.Hour)

		running := make(chan struct{})
		s.looks.running = running

		time.AfterFunc(time.Second, func() { close(running) })
		s.waitLooks(time.Hour)

		if waited := time.Since(start); waited != time.Second {
			t.Errorf("waited %v for a look of a second", waited)
		}

		// Hangs: given up after wait.
		s.looks.running = make(chan struct{})
		start = time.Now()

		s.waitLooks(time.Minute)

		if waited := time.Since(start); waited != time.Minute {
			t.Errorf("waited %v for a look that hangs", waited)
		}
	})
}

// SECURITY.md tells of the plugins' texts that go to the EFB app, but for
// those of a set-up and of the route, which it describes.
func TestTextsInSecurity(t *testing.T) {
	t.Parallel()

	b, err := os.ReadFile("../../SECURITY.md")
	if err != nil {
		t.Fatal(err)
	}

	text := string(b)
	_, passed, _ := strings.Cut(strings.ReplaceAll(text, "\n", " "), "The first two, ")
	passed, _, _ = strings.Cut(passed, " also go to the EFB app")

	for name, size := range map[string]string{
		PlanParam:       fmt.Sprintf("%d KiB", MaxPlan>>10),
		ProceduresParam: fmt.Sprintf("%d bytes", MaxProcedures),
		BugSetParam:     fmt.Sprintf("%d bytes", MaxBugSet),
	} {
		_, row, _ := strings.Cut(text, "\n| `"+name+"`: ")
		row, _, _ = strings.Cut(row, "\n")

		if !strings.Contains(row, "| "+size+" ") || !strings.Contains(passed, "`"+name+"`") {
			t.Errorf("%s of %s: %q, those passed on: %s", name, size, row, passed)
		}
	}
}

// SECURITY.md tells of each POST what it does, and which of them have a body.
func TestPostsInSecurity(t *testing.T) {
	t.Parallel()

	b, err := os.ReadFile("../../SECURITY.md")
	if err != nil {
		t.Fatal(err)
	}

	text := string(b)
	_, bodies, _ := strings.Cut(strings.ReplaceAll(text, "\n", " "), "A body, which only ")
	bodies, _, _ = strings.Cut(bodies, " have,")

	for _, path := range []string{
		VATSIMPath, SimBriefPath, ChartsPath, AircraftPath, MeasuredPath, DistancesPath,
		ImportPath, AnswerPath, OpenPath, SetupPath, PickPath, AskPluginPath, WeatherPath, WindowPath,
	} {
		_, row, found := strings.Cut(text, "\n| `"+path+"` ")
		row, _, _ = strings.Cut(row, "\n")
		has := postsBody(
			httptest.NewRequestWithContext(t.Context(), http.MethodPost, path, http.NoBody),
		)

		if !found || strings.Contains(row, "| a body: ") != has ||
			strings.Contains(bodies, "`"+path+"`") != has {
			t.Errorf("%s, with a body %t: %q, those with one: %s", path, has, row, bodies)
		}
	}
}

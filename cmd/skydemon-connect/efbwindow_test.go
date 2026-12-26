package main

import (
	"context"
	"errors"
	"net"
	"slices"
	"strings"
	"sync/atomic"
	"testing"
	"testing/synctest"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/efbwindow"
	"github.com/saschagrunert/skydemon-connect/internal/testutil"
)

// A known browser shows the page in a window of its own, Chromium's with a
// profile of its own; an unknown one, or one without a folder for that,
// gets it as any link.
func TestBrowserArgs(t *testing.T) {
	t.Parallel()

	const (
		page    = "http://localhost:49081/?with=msfs"
		profile = `C:\Users\Tom Smith\AppData\Local\SkyDemonConnect\EFB window`
	)

	chromium := []string{
		"--app=" + page, "--user-data-dir=" + profile, "--no-first-run",
		"--no-default-browser-check", "--disable-component-update",
		"--disable-background-networking", "--disable-sync", "--disable-extensions",
	}

	for _, tc := range []struct {
		exe, profile string
		want         []string
	}{
		{`C:\Program Files\Google\Chrome\Application\chrome.exe`, profile, chromium},
		{`C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe`, profile, chromium},
		{`C:\Brave\BRAVE.EXE`, profile, chromium},
		{`C:\Vivaldi\vivaldi.exe`, profile, chromium},
		{`C:\Opera\opera.exe`, profile, chromium},
		{`C:\chrome.exe`, "", nil},
		{
			`C:\Program Files\Mozilla Firefox\firefox.exe`, profile,
			[]string{"-new-window", efbwindow.URL},
		},
		{`C:\chrome.exe\other.exe`, profile, nil},
		{"", profile, nil},
	} {
		if got := browserArgs(tc.exe, page, tc.profile); !slices.Equal(got, tc.want) {
			t.Errorf("%s: %q, want %q", tc.exe, got, tc.want)
		}
	}
}

// The window says what the pilot has to do where the EFB app can't hand its
// page over: restart MSFS, or look in the tray menu, by the problems that
// last; with the routes off, as the menu lists none then, only to restart
// MSFS, or of an EFB app of another version. One that doesn't keep the EFB app away is none.
func TestWindowObstacle(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		name string
		set  []routeProblem
		mute bool
		want efbwindow.Obstacle
	}{
		{"none", nil, false, efbwindow.None},
		{"restart", []routeProblem{problemRestart}, false, efbwindow.Restart},
		{"token", []routeProblem{problemToken}, false, efbwindow.Restart},
		{"both", []routeProblem{problemPort, problemRestart}, false, efbwindow.Restart},
		{"no MSFS", []routeProblem{problemNoMSFS}, false, efbwindow.SeeTray},
		{"port", []routeProblem{problemPort}, false, efbwindow.SeeTray},
		{"refused", []routeProblem{problemRefused, problemForeign}, false, efbwindow.None},
		{"off", []routeProblem{problemPort}, true, efbwindow.RoutesOff},
		{"off, token", []routeProblem{problemToken}, true, efbwindow.RoutesOff},
		{"off, restart", []routeProblem{problemRestart}, true, efbwindow.Restart},
	} {
		problems := new(routeProblems)
		if tc.mute {
			problems.mute()
		}

		for _, p := range tc.set {
			problems.set(p)
		}

		if got := problems.obstacle(); got != tc.want {
			t.Errorf("%s: %v, want %v", tc.name, got, tc.want)
		}
	}

	if got := (*routeProblems)(nil).obstacle(); got != efbwindow.None {
		t.Errorf("no problems: %v", got)
	}

	// Told from the first ask on, and no longer once MSFS restarted.
	problems := new(routeProblems)
	problems.set(problemRestart)

	p := newPageWindow(testutil.Log(t), problems)
	told := func() string {
		return askedState(t.Context(), p, efbwindow.URL).Get("Skydemonconnect-News")
	}

	if got := told(); got != "restart" {
		t.Errorf("before MSFS restarted: %q", got)
	}

	problems.restarted()

	if got := told(); got != "waiting" {
		t.Errorf("MSFS restarted: %q", got)
	}
}

// reported waits for what p's open reports, "" for nothing in a second.
func reported(p *pageWindow) string {
	texts := make(chan string, 1)

	p.open(func(text string, _ bool) { texts <- text })

	select {
	case text := <-texts:
		return text
	case <-time.After(time.Second):
		return ""
	}
}

// testPageWindow is the app's window, its addresses failing as listen
// says, by their number, and with inUse while it still listens there
// itself, as the system's do; its browser counts how often it opened.
func testPageWindow(
	t *testing.T,
	opened *atomic.Int32,
	inUse error,
	listen func(i int) error,
) *pageWindow {
	t.Helper()

	var last [2]idleListener

	p := newPageWindow(testutil.Log(t), nil)
	p.browser = func(page string) error {
		if page != efbwindow.URL {
			t.Errorf("opens %s", page)
		}

		opened.Add(1)

		return nil
	}
	p.listen = func(_ context.Context, addr string) (net.Listener, error) {
		i := slices.Index(efbwindow.Addrs(), addr)
		if i < 0 {
			t.Errorf("listens on %s", addr)
		}

		err := listen(i)
		if err != nil {
			return nil, err
		}

		if last[i].open() {
			return nil, inUse
		}

		last[i] = idleListener{closed: make(chan struct{})}

		return last[i], nil
	}

	return p
}

// idleListener is a listener nobody connects to.
type idleListener struct{ closed chan struct{} }

func (l idleListener) Accept() (net.Conn, error) {
	<-l.closed

	return nil, net.ErrClosed
}

func (l idleListener) Close() error {
	close(l.closed)

	return nil
}

func (idleListener) Addr() net.Addr { return new(net.TCPAddr) }

// open reports whether l listens: made, and not closed.
func (l idleListener) open() bool {
	if l.closed == nil {
		return false
	}

	select {
	case <-l.closed:
		return false
	default:
		return true
	}
}

var errNoIPv6 = errors.New("no such address")

// A port in use on either address is told once the window is to open,
// which never opens what the other program serves there; it is taken once
// free, the other address let go of meanwhile. A PC without IPv6 is served
// on 127.0.0.1 alone.
func TestPageWindowPort(t *testing.T) {
	t.Parallel()

	inUse := addrInUseErr(t)

	for _, tc := range []struct {
		name string
		errs [2]error
		want string
	}{
		{"free", [2]error{}, ""},
		{"in use", [2]error{inUse, nil}, windowPortText},
		{"in use on IPv6", [2]error{nil, inUse}, windowPortText},
		{"no IPv6", [2]error{nil, errNoIPv6}, ""},
		{"can't listen", [2]error{errNoIPv6, nil}, windowFailedText},
	} {
		synctest.Test(t, func(t *testing.T) {
			var (
				opened atomic.Int32
				free   atomic.Bool
			)

			p := testPageWindow(t, &opened, inUse, func(i int) error {
				if free.Load() {
					return nil
				}

				return tc.errs[i]
			})

			if got := reported(p); got != windowNotYetText {
				t.Errorf("%s: before it is served %q", tc.name, got)
			}

			ctx, cancel := context.WithCancel(t.Context())

			served := make(chan struct{})
			go func() {
				defer close(served)

				p.serve(ctx)
			}()

			synctest.Wait()

			if got := reported(p); got != tc.want || (opened.Load() == 1) != (tc.want == "") {
				t.Errorf("%s: %q, opened %d times", tc.name, got, opened.Load())
			}

			// The port is free again.
			free.Store(true)
			time.Sleep(time.Minute)
			synctest.Wait()

			opened.Store(0)

			if got := reported(p); got != "" || opened.Load() != 1 {
				t.Errorf("%s: free again: %q, opened %d times", tc.name, got, opened.Load())
			}

			cancel()
			<-served
		})
	}
}

// A page that fails to be served again after it was served a while is
// logged anew, also for the same reason, and waits as little as at first
// before it is tried again; that it is served again is logged once it was
// for a while, not each time a try that fails at once begins.
func TestPageWindowFailsAgainLater(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		l, out := testutil.Logger()
		p := newPageWindow(l, nil)

		var times []time.Duration

		start := time.Now()
		p.listen = func(_ context.Context, addr string) (net.Listener, error) {
			closed := make(chan struct{})
			if addr != efbwindow.Addrs()[0] {
				return &fakeListener{closed: closed}, nil
			}

			times = append(times, time.Since(start))

			switch len(times) {
			case 1, 2:
				return &failingListener{fakeListener{closed: closed}}, nil
			case 3, 4:
				return &failingAfter{fakeListener{closed: closed}, 2 * servedWhile}, nil
			}

			return &fakeListener{closed: closed}, nil
		}

		ctx, cancel := context.WithTimeout(t.Context(), time.Hour)
		defer cancel()

		p.serve(ctx)

		// Failed at 0 and 1 s, served from 3 s for two minutes, and again a
		// second after that.
		want := []time.Duration{
			0, time.Second, 3 * time.Second,
			4*time.Second + 2*servedWhile, 5*time.Second + 4*servedWhile,
		}
		if !slices.Equal(times, want) {
			t.Errorf("listened at %v, want %v", times, want)
		}

		failed := "window: the EFB app's page isn't served, tried again until it is: " +
			"serve the page: " + errListen.Error() + "\n"
		again := "window: the EFB app's page is served again\n"

		if got := out.String(); got != strings.Repeat(failed+again, 3) {
			t.Errorf("log:\n%s", got)
		}
	})
}

// A browser that doesn't open is told with the page's address, and a
// window that can't be made as failed.
func TestPageWindowNoBrowser(t *testing.T) {
	t.Parallel()

	p := newPageWindow(testutil.Log(t), nil)
	p.problem = ""
	p.browser = func(string) error { return errNoBrowserTest }

	if got := reported(p); got != windowNoBrowser || !strings.Contains(got, efbwindow.URL) {
		t.Errorf("told %q", got)
	}

	if got := reported(nil); got != windowFailedText {
		t.Errorf("without a window: %q", got)
	}
}

// The route server gets the window with the routes on and off, and none
// without one.
func TestPageWindowServed(t *testing.T) {
	t.Parallel()

	l := testutil.Log(t)

	links := testLinks(t, nil)
	if cfg := offConfig(links, "", "", l); cfg.Window != nil {
		t.Error("off: a window without one")
	}

	links.server.window = newPageWindow(l, nil)

	on := commonConfig(links, l)
	if off := offConfig(links, "", "", l); on.Window == nil || off.Window == nil {
		t.Errorf("windows %v, %v", on.Window, off.Window)
	}
}

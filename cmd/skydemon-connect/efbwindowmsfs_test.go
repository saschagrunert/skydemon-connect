package main

import (
	"context"
	"net/http"
	"net/http/httptest"
	"slices"
	"strings"
	"sync"
	"testing"
	"testing/synctest"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/efbwindow"
	"github.com/saschagrunert/skydemon-connect/internal/testutil"
)

// msfsRun is an MSFS that starts, connects and closes, and the pages its
// window opened.
type msfsRun struct {
	mu sync.Mutex
	// started is when it did, 0 while it doesn't run, err why that can't
	// be told, up whether SkyDemonConnect is connected, and closed whether
	// it quits with MSFS.
	started    int64
	err        error
	up, closed bool
	opened     []string
	warned     []string
	// asks is the page that asks twice a second, "" for none.
	asks string
}

// set changes m.
func (m *msfsRun) set(change func()) {
	m.mu.Lock()
	defer m.mu.Unlock()

	change()
}

// start has it start now, and connect.
func (m *msfsRun) start() {
	m.set(func() { m.started, m.up = time.Now().UnixNano(), true })
}

// close has it close: the session ends seconds before the process does.
func (m *msfsRun) close() {
	m.set(func() { m.up = false })
	time.Sleep(4 * time.Second)
	m.set(func() { m.started = 0 })
}

// opens is what opened so far.
func (m *msfsRun) opens() []string {
	m.mu.Lock()
	defer m.mu.Unlock()

	return slices.Clone(m.opened)
}

// asked is what p answers the page at page as it asks: whether its window
// is to close.
func asked(ctx context.Context, p *pageWindow, page string) bool {
	return askedState(ctx, p, page).Get("Skydemonconnect-Close") != ""
}

// askedState is the header of what p answers the page at page as it asks.
func askedState(ctx context.Context, p *pageWindow, page string) http.Header {
	_, with, _ := strings.Cut(page, "?")
	r := httptest.NewRequestWithContext(ctx, http.MethodGet,
		efbwindow.URL+"state?after=&"+with, nil)
	r.Header.Set("Skydemonconnect-Window", "1")

	rec := httptest.NewRecorder()
	p.ServeHTTP(rec, r)

	return rec.Header()
}

// runMSFSWindow runs a SkyDemonConnect with the setting on, whose folder is
// dir, with m, until the function it returns, which waits for its end.
func runMSFSWindow(t *testing.T, sim *msfsRun, dir string) (*pageWindow, func()) {
	t.Helper()

	p := newPageWindow(testutil.Log(t), nil)
	p.withMSFS.Store(true)

	p.listen = testPageWindow(t, nil, nil, func(int) error { return nil }).listen
	p.dir = dir
	p.browser = func(page string) error {
		sim.set(func() { sim.opened, sim.asks = append(sim.opened, page), page })

		return nil
	}
	p.warn = func(text string) { sim.set(func() { sim.warned = append(sim.warned, text) }) }
	p.msfs = func() (int64, error) {
		sim.mu.Lock()
		defer sim.mu.Unlock()

		return sim.started, sim.err
	}

	ctx, cancel := context.WithCancel(t.Context())

	var wg sync.WaitGroup

	wg.Go(func() {
		p.run(ctx, func() bool {
			sim.mu.Lock()
			defer sim.mu.Unlock()

			return sim.up
		}, func() bool {
			sim.mu.Lock()
			defer sim.mu.Unlock()

			return sim.closed
		})
	})

	ended := make(chan struct{})

	// The browser's: its page asks until its window closes.
	go func() {
		for {
			sim.mu.Lock()
			page := sim.asks
			sim.mu.Unlock()

			if page != "" && asked(context.WithoutCancel(ctx), p, page) {
				sim.set(func() { sim.asks = "" })
			}

			select {
			case <-ended:
				return
			case <-time.After(500 * time.Millisecond):
			}
		}
	}()

	return p, func() {
		cancel()
		wg.Wait()
		close(ended)
		synctest.Wait()
	}
}

// The window opens by itself once as MSFS starts, not again after the pilot
// closed it, the connection broke or SkyDemonConnect started again, and
// closes with MSFS; the next start opens it again.
func TestWindowOpensWithMSFS(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		sim, dir := new(msfsRun), t.TempDir()
		want := func(when string, opened int, open bool) {
			t.Helper()
			synctest.Wait()

			got := sim.opens()
			pilots := func(page string) bool { return page != efbwindow.MSFSURL }

			if len(got) != opened || (sim.asks != "") != open || slices.ContainsFunc(got, pilots) {
				t.Errorf("%s: opened %q, open %q; want %d times, open %v",
					when, got, sim.asks, opened, open)
			}
		}

		_, stop := runMSFSWindow(t, sim, dir)

		time.Sleep(time.Hour)
		want("no MSFS", 0, false)

		sim.start()
		time.Sleep(4 * time.Second)
		want("started", 1, true)

		// Closed by the pilot, then the connection breaks for a while.
		sim.set(func() { sim.asks, sim.up = "", false })
		time.Sleep(90 * time.Second)
		sim.set(func() { sim.up = true })
		time.Sleep(10 * time.Second)
		want("connected again", 1, false)

		// Another SkyDemonConnect, that MSFS still running.
		stop()

		_, stop = runMSFSWindow(t, sim, dir)

		time.Sleep(10 * time.Second)
		want("restarted", 1, false)

		// MSFS closes, and starts again.
		sim.close()
		time.Sleep(time.Minute)
		sim.start()
		time.Sleep(4 * time.Second)
		want("started again", 2, true)

		// A connection lost, and MSFS running on, closes nothing.
		sim.set(func() { sim.up = false })
		time.Sleep(time.Minute)
		want("connection lost", 2, true)

		sim.close()
		time.Sleep(2 * time.Second)
		want("closed", 2, false)

		stop()
	})
}

// It doesn't open with the setting off, into a flight that may be on, as
// MSFS started a while ago, where a window is open already, nor where
// MSFS's start can't be told.
func TestWindowStaysClosed(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		name   string
		before func(sim *msfsRun, p *pageWindow)
		want   int
	}{
		{"started", func(*msfsRun, *pageWindow) {}, 1},
		{"off", func(_ *msfsRun, p *pageWindow) { p.withMSFS.Store(false) }, 0},
		{"a while ago", func(sim *msfsRun, _ *pageWindow) {
			sim.set(func() { sim.started = time.Now().Add(-msfsStarts).UnixNano() })
		}, 0},
		{"open", func(sim *msfsRun, _ *pageWindow) {
			sim.set(func() { sim.asks = efbwindow.URL })
		}, 0},
		{"closed just before", func(sim *msfsRun, _ *pageWindow) {
			sim.set(func() { sim.asks = efbwindow.URL })
			time.Sleep(time.Minute)
			sim.set(func() { sim.asks = "" })
			time.Sleep(10 * time.Second)
		}, 1},
		{"closed long ago", func(_ *msfsRun, p *pageWindow) {
			asked(context.Background(), p, efbwindow.URL)
			time.Sleep(2 * time.Minute)
		}, 1},
		{"can't tell", func(sim *msfsRun, _ *pageWindow) {
			sim.set(func() { sim.err = errSim })
		}, 0},
	} {
		synctest.Test(t, func(t *testing.T) {
			sim := new(msfsRun)
			p, stop := runMSFSWindow(t, sim, t.TempDir())

			sim.set(func() { sim.started = time.Now().Add(-time.Minute).UnixNano() })
			tc.before(sim, p)
			sim.set(func() { sim.up = true })
			time.Sleep(10 * time.Second)
			synctest.Wait()

			if got := sim.opens(); len(got) != tc.want {
				t.Errorf("%s: opened %q, want %d", tc.name, got, tc.want)
			}

			stop()
		})
	}
}

// As SkyDemonConnect quits with MSFS, it serves the page until its window
// learned that it is to close, for a moment at most; the pilot's own window,
// and one while MSFS runs on, stay.
func TestWindowClosesAsItQuits(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		name string
		quit func(sim *msfsRun)
		// open is whether the window is open after, and atMost how long
		// quitting takes.
		open   bool
		atMost time.Duration
	}{
		{"with MSFS", func(sim *msfsRun) { sim.up, sim.closed = false, true }, false, time.Second},
		{"MSFS gone", func(sim *msfsRun) { sim.up, sim.started = false, 0 }, false, time.Second},
		{"by the pilot", func(*msfsRun) {}, true, 0},
		{"the pilot's window", func(sim *msfsRun) {
			sim.closed, sim.asks = true, efbwindow.URL
		}, true, closeWait},
		{"closed before", func(sim *msfsRun) { sim.closed, sim.asks = true, "" }, false, closeWait},
	} {
		synctest.Test(t, func(t *testing.T) {
			sim := new(msfsRun)
			_, stop := runMSFSWindow(t, sim, t.TempDir())

			sim.start()
			time.Sleep(10*time.Second + 100*time.Millisecond)
			synctest.Wait()
			sim.set(func() { tc.quit(sim) })

			from := time.Now()

			stop()

			if took := time.Since(from); took > tc.atMost {
				t.Errorf("%s: took %v", tc.name, took)
			}

			if (sim.asks != "") != tc.open || len(sim.opened) != 1 {
				t.Errorf("%s: open %q, opened %q", tc.name, sim.asks, sim.opened)
			}
		})
	}
}

// Without a start of MSFS, the log says why no window opens: none was told,
// e.g. of MSFS 2020, or it couldn't be; with the setting off, nothing.
func TestWindowNoStartLogged(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		name string
		on   bool
		err  error
		want string
	}{
		{"none", true, nil, "window: not opened by itself, as no MSFS 2024 runs on this PC\n"},
		{
			"can't tell", true, errSim,
			"window: not opened, as it can't be told when MSFS started: " + errSim.Error() + "\n",
		},
		{"off", false, nil, ""},
	} {
		logger, out := testutil.Logger()
		p := newPageWindow(logger, nil)
		p.withMSFS.Store(tc.on)

		p.msfs = func() (int64, error) { return 0, tc.err }

		if got := p.starts(t.Context()); got != startUnknown || out.String() != tc.want {
			t.Errorf("%s: %d, logged %q, want %q", tc.name, got, out, tc.want)
		}
	}
}

// A window that can't open by itself is told as a warning, and no folder
// for the note leaves it to open.
func TestWindowWithMSFSWarns(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		sim := new(msfsRun)
		p, stop := runMSFSWindow(t, sim, "")
		p.browser = func(string) error { return errNoBrowserTest }

		sim.start()
		time.Sleep(5 * time.Second)
		synctest.Wait()

		if !slices.Equal(sim.warned, []string{windowNoBrowser}) {
			t.Errorf("warned %q", sim.warned)
		}

		stop()
	})
}

// The setting is the window's from the start and as it changes, and a
// window that doesn't open a warning; without a window there is neither.
func TestWindowConfigure(t *testing.T) {
	t.Parallel()

	for _, args := range [][]string{nil, {"-efb-window"}} {
		c := flags(t, args...)
		p := newPageWindow(testutil.Log(t), nil)
		settings := newLiveSettings(c, "", testutil.Log(t))
		notices := newNoticeHub(notRunning, testutil.Log(t))

		p.configure(c, settings, notices)

		if got := p.withMSFS.Load(); got != (args != nil) {
			t.Errorf("%q: opens with MSFS %v", args, got)
		}

		settings.useWindow(args == nil)

		if got := p.withMSFS.Load(); got != (args == nil) {
			t.Errorf("%q: changed, opens with MSFS %v", args, got)
		}

		p.warn(windowPortText)

		if b := notices.Next(); b == nil || !strings.Contains(b.Text, windowPortText) {
			t.Errorf("warning: %+v", b)
		}
	}

	settings := newLiveSettings(flags(t), "", testutil.Log(t))
	(*pageWindow)(nil).configure(flags(t), settings, nil)

	if settings.useWindow != nil {
		t.Error("a setting without a window")
	}
}

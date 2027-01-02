package main

import (
	"context"
	"log"
	"net"
	"path/filepath"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/efbwindow"
	"github.com/saschagrunert/skydemon-connect/internal/plugin"
	"github.com/saschagrunert/skydemon-connect/internal/routeserver"
	"github.com/saschagrunert/skydemon-connect/internal/throttle"
)

// What Open the EFB page in a window tells where it doesn't open.
const (
	windowPortText = "Another program uses the port of the EFB page's window, " + efbwindow.Host +
		", so it can't open. Quit that program, wait half a minute and try again."
	windowFailedText = "The EFB page's window can't open. See Open log in the tray menu."
	windowNoBrowser  = "Couldn't open the browser. The EFB page is at " + efbwindow.URL
	windowNotYetText = "The EFB page's window isn't ready yet; try again in a moment."
)

// windowProfile is the folder in appDir of the browser's own profile for
// the window of the EFB app's page, see browserArgs.
const windowProfile = "EFB window"

// pageWindow is the window of the EFB app's page in the PC's browser, its
// page served from the app's start on, see serve, and opened from the
// tray, see open, or as MSFS starts, see follow.
type pageWindow struct {
	*efbwindow.Window

	log *log.Logger
	// listen listens on an address, and browser opens the page: the
	// system's, or a test's.
	listen  func(ctx context.Context, addr string) (net.Listener, error)
	browser func(page string) error
	// withMSFS is the setting to open it as MSFS starts, msfs tells when
	// that did, see msfsStarted, or a test's, and warn why it doesn't
	// open then. dir holds openedFile, "" for none.
	withMSFS atomic.Bool
	msfs     func() (int64, error)
	warn     func(text string)
	dir      string
	// pin keeps the window on top.
	pin *windowPin

	mu sync.Mutex
	// problem is why the page isn't served, "" while it is.
	problem string
}

// newPageWindow is the window of the EFB app's page, which logs to l and
// says which of problems, nil for none, keeps the page away; nil where the
// page's files can't be read, which are built in: a bug, logged.
func newPageWindow(l *log.Logger, problems *routeProblems) *pageWindow {
	app, err := plugin.EFBApp()
	if err != nil {
		l.Printf("window: %v", err)

		return nil
	}

	files, err := efbwindow.NewFiles(app)
	if err != nil {
		l.Printf("window: %v", err)

		return nil
	}

	pin := &windowPin{log: l, windowCalls: systemWindows(), dir: appDir()}

	return &pageWindow{
		Window: efbwindow.New(efbwindow.Config{
			Log: l, Plugin: plugin.ID(), Files: files, Obstacle: problems.obstacle,
			Pinned: pin.pinned, Pin: pin.pin,
		}),
		log: l, listen: routeserver.Listen, problem: windowNotYetText,
		browser: func(page string) error { return openWindow(page, windowProfileDir()) },
		msfs:    msfsStarted, warn: func(string) {}, dir: appDir(), pin: pin,
	}
}

// windowProfileDir is the folder of the browser's profile for the window,
// "" for none.
func windowProfileDir() string {
	dir := appDir()
	if dir == "" {
		return ""
	}

	return filepath.Join(dir, windowProfile)
}

// serve serves the page until ctx is done. A port in use, or a server that
// failed, is logged once and tried again: the rest of the app goes on, and
// the tray tells of it once the window is to open. It is over, logged too,
// once the page was served for servedWhile: a failure then is a new one.
func (p *pageWindow) serve(ctx context.Context) {
	waits := throttle.Backoff{Min: listenRetry, Max: listenSlowWait}
	logged := ""

	for {
		start := time.Now()
		over := servedFor(logged != "", func() {
			p.log.Print("window: the EFB app's page is served again")
		})

		err := p.serveOnce(ctx)

		over()

		if ctx.Err() != nil {
			return
		}

		if time.Since(start) >= servedWhile {
			waits.Reset()

			logged = ""
		}

		p.setProblem(windowFailedText)

		if addrInUse(err) {
			p.setProblem(windowPortText)
		}

		if err != nil && err.Error() != logged {
			logged = err.Error()
			p.log.Printf("window: the EFB app's page isn't served, "+
				"tried again until it is: %v", err)
		}

		select {
		case <-ctx.Done():
			return
		case <-time.After(waits.Next()):
		}
	}
}

// serveOnce listens on both of efbwindow.Addrs, as a browser may ask
// either, and serves the page there, until ctx is done or it fails. With
// one of them another program's, that would answer the browser: neither is
// served then. A PC without IPv6 has the first only.
func (p *pageWindow) serveOnce(ctx context.Context) error {
	var listeners []net.Listener

	for i, addr := range efbwindow.Addrs() {
		listener, err := p.listen(ctx, addr)

		switch {
		case err == nil:
			listeners = append(listeners, routeserver.OwnSession(listener, p.log, "window: "))
		case i > 0 && !addrInUse(err):
			p.log.Printf("window: %v; served on %s alone", err, efbwindow.Addrs()[0])
		default:
			for _, l := range listeners {
				_ = l.Close()
			}

			return err
		}
	}

	p.setProblem("")

	return p.Serve(ctx, listeners...)
}

// setProblem notes why the page isn't served, "" for it is.
func (p *pageWindow) setProblem(text string) {
	p.mu.Lock()
	defer p.mu.Unlock()

	p.problem = text
}

// open opens the window in the background, for the tray's Open the EFB
// page in a window, and reports why it didn't: never what another program
// serves there. A nil one, see newPageWindow, opens nothing.
func (p *pageWindow) open(report func(text string, isErr bool)) {
	if p == nil {
		report(windowFailedText, true)

		return
	}

	p.openAt(efbwindow.URL, report)
}

// unserved is why the page isn't served, "" while it is, see problem.
func (p *pageWindow) unserved() string {
	p.mu.Lock()
	defer p.mu.Unlock()

	return p.problem
}

// openAt is open of the page at that address.
func (p *pageWindow) openAt(page string, report func(text string, isErr bool)) {
	problem := p.unserved()

	if problem != "" {
		report(problem, problem != windowNotYetText)

		return
	}

	go func() {
		err := p.browser(page)
		if err != nil {
			p.log.Printf("window: open the EFB app's page: %v", err)
			report(windowNoBrowser, true)
		}
	}()
}

// browserArgs are the arguments that have the browser exe show page in a
// window of its own, nil for one it isn't known of, which gets
// efbwindow.URL as any link, as Firefox, the pilot's own, does: only a
// window alone may close itself, see efbwindow.MSFSURL. Chromium's take
// one without tabs and address bar, with a profile in the folder profile,
// so that it is no window of the pilot's own browser, whose extensions and
// place it would take; none without the folder. The page is
// SkyDemonConnect's own, on this PC: that profile needs none of the
// browser's components, downloaded anew for each profile, nor its sync or
// extensions.
func browserArgs(exe, page, profile string) []string {
	switch {
	case showsAlone(exe) && profile != "":
		return []string{
			"--app=" + page, "--user-data-dir=" + profile, "--no-first-run",
			"--no-default-browser-check", "--disable-component-update",
			"--disable-background-networking", "--disable-sync", "--disable-extensions",
		}
	case exeName(exe) == "firefox":
		return []string{"-new-window", efbwindow.URL}
	}

	return nil
}

// showsAlone reports whether the browser exe is one of Chromium's, which
// show a page in a window without tabs.
func showsAlone(exe string) bool {
	switch exeName(exe) {
	case "chrome", "msedge", "brave", "vivaldi", "opera":
		return true
	}

	return false
}

// exeName is the name of the program exe, a path, in lower case and without
// ".exe".
func exeName(exe string) string {
	return strings.TrimSuffix(strings.ToLower(exe[strings.LastIndexAny(exe, `\/`)+1:]), ".exe")
}

package main

import (
	"context"
	"fmt"
	"io"
	"log"
	"os"
	"os/signal"
	"strings"
	"sync"
	"syscall"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/feed"
	"github.com/saschagrunert/skydemon-connect/internal/notice"
	"github.com/saschagrunert/skydemon-connect/internal/prose"
	"github.com/saschagrunert/skydemon-connect/internal/simconnect"
	"github.com/saschagrunert/skydemon-connect/internal/update"
)

const (
	statusWidth = 70
	// statusEvery is how often the console status line is redrawn.
	statusEvery = time.Second
)

// statusLine shares one terminal between a status line, rewritten in
// place, and log lines, which clear it first so that they don't run on
// from it.
type statusLine struct {
	out   io.Writer
	mu    sync.Mutex
	shown bool
}

// Write writes a log line.
func (s *statusLine) Write(p []byte) (int, error) {
	s.mu.Lock()
	defer s.mu.Unlock()

	if s.shown {
		_, _ = io.WriteString(s.out, clearLine())
		s.shown = false
	}

	return s.out.Write(p)
}

// clearLine blanks the status line and returns to its start.
func clearLine() string { return "\r" + strings.Repeat(" ", statusWidth) + "\r" }

func (s *statusLine) show(text string) {
	s.mu.Lock()
	defer s.mu.Unlock()

	// Cut to the cleared width, so that a long status, e.g. an error,
	// leaves nothing behind when a shorter one replaces it.
	if r := []rune(text); len(r) > statusWidth {
		text = string(r[:statusWidth-1]) + prose.Ellipsis
	}

	_, _ = fmt.Fprintf(s.out, "\r%-*s", statusWidth, text)
	s.shown = true
}

func (s *statusLine) end() {
	s.mu.Lock()
	defer s.mu.Unlock()

	if s.shown {
		_, _ = fmt.Fprintln(s.out)
		s.shown = false
	}
}

// consoleGaveWay is why the console's copy of exe ends at once, "" if it
// doesn't: for an update's installer that runs right now, as gives tells,
// see givesWay, as the tray's does, see trayEnv.gaveWay, which replaces
// the files it would load. Not where others may change the exe's folder,
// as exposed tells, see trayEnv.exposed. Unlike the tray's, it doesn't
// recover an update cut short, see recoverAtStart: that counts the starts
// of the new version, which only its tray confirms, so that console
// starts would put the old one back.
func consoleGaveWay(
	exe string,
	gives func(exe string) (*update.Journal, bool),
	exposed func(exe string) string,
) string {
	j, ok := gives(exe)
	if !ok || exposed(exe) != "" {
		return ""
	}

	return fmt.Sprintf("SkyDemonConnect %s didn't start: process %d installs %s right now. "+
		"Start it again once that is done.", version, j.Installer.PID, j.To)
}

// runConsoleUntilInterrupt runs the console mode on out until Ctrl+C, or,
// so that the SimConnect session and the COM port are closed properly,
// until the console window is closed, the app is asked to close or the
// session ends. On Windows Go turns closing the console into SIGTERM;
// logoff and shutdown come from onSessionEnd, which waits until the app
// shut down, and so does a close, e.g. by taskkill without /F, which
// stops it as Ctrl+C does.
func runConsoleUntilInterrupt(c *config, out io.Writer) error {
	status := &statusLine{out: out}

	return untilInterrupt(status, onSessionEnd, func(ctx context.Context) error {
		return runConsole(ctx, c, status, simconnect.Run, runRoutes, appDir())
	})
}

// untilInterrupt runs console until Ctrl+C, SIGTERM, a close or the
// session's end, as sessionEnd tells the last two: onSessionEnd, or a
// test's. sessionEnd's call of the end returns once console did, which
// the ending of console's context, closed then, keeps short, also after a
// Ctrl+C; its call of the close stops console as Ctrl+C does. Why
// sessionEnd can't tell, and that a second Ctrl+C quits at once, is
// logged to out, the console's statusLine.
func untilInterrupt(
	out io.Writer,
	sessionEnd func(end, closed func()) error,
	console func(context.Context) error,
) error {
	l := log.New(out, "", log.Ltime)

	ctx, ending := withEnding(context.Background())

	ctx, cancel := context.WithCancelCause(ctx)
	defer cancel(nil)

	signals := make(chan os.Signal, 1)
	signal.Notify(signals, os.Interrupt, syscall.SIGTERM)

	// Once the first is caught, the signals are no longer: a second
	// Ctrl+C ends the process at once, e.g. a shutdown stuck in a driver.
	go func() {
		defer signal.Stop(signals)

		select {
		case <-signals:
			signal.Stop(signals)
			l.Printf("console: stopping; press Ctrl+C again to quit at once")
			cancel(nil)
		case <-ctx.Done():
		}
	}()

	done := make(chan struct{})

	err := sessionEnd(func() {
		ending.signal()
		cancel(errSessionEnd)
		<-done
	}, func() {
		if ctx.Err() == nil {
			l.Printf("console: asked to close, stopping")
		}

		cancel(nil)
	})
	if err != nil {
		l.Printf("console: logoff and shutdown end it at once: %v", err)
	}

	err = console(ctx)

	close(done)

	return err
}

// runConsole runs the feed from sim and routes with status, redrawn every
// statusEvery, instead of the tray, until ctx is done or the feed asks to
// quit. It returns why it could not start. The notices, see notice.Hub,
// which the tray would show as balloons, are logged, those kept in
// noticesDir, unless "", from a start before among them, and those not
// told as it ends kept there again, as the tray does.
func runConsole(
	ctx context.Context,
	c *config,
	status *statusLine,
	sim simFunc,
	routes routesFunc,
	noticesDir string,
) error {
	l := log.New(status, "", log.Ltime)

	l.Printf("SkyDemonConnect %s, %d Hz, %s", version, feed.RateHz, optionsText(c))

	// With -auto, as with the tray, MSFS's exit ends the app.
	r, err := startWatched(ctx, c, sim, routes, l)
	if err != nil {
		return err
	}

	r.notices.Dir = noticesDir
	r.notices.RestoreFrom(noticesDir)

	// Once the route server stopped: the EFB app tells nothing more.
	defer func() {
		r.stop()
		r.notices.Keep()
	}()

	tick := time.NewTicker(statusEvery)
	defer tick.Stop()

	for {
		select {
		case <-r.quit:
			status.end()

			return nil
		case <-tick.C:
			logNotices(r.notices, l)

			if !c.quiet {
				status.show(r.feed.Status().String())
			}
		}
	}
}

// logNotices logs the balloons notices has for the tray now, see
// notice.Hub.Next.
func logNotices(notices *notice.Hub, l *log.Logger) {
	for b := notices.Next(); b != nil; b = notices.Next() {
		l.Printf("%s: %s", b.Title, b.Text)
	}
}

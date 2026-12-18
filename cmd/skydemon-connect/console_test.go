package main

import (
	"bytes"
	"context"
	"errors"
	"log"
	"strings"
	"testing"
	"testing/synctest"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/notice"
	"github.com/saschagrunert/skydemon-connect/internal/simconnect"
	"github.com/saschagrunert/skydemon-connect/internal/testutil"
	"github.com/saschagrunert/skydemon-connect/internal/update"
)

func TestStatusLine(t *testing.T) {
	t.Parallel()

	var out bytes.Buffer

	s := &statusLine{out: &out}
	s.show("status")

	_, err := s.Write([]byte("log\n"))
	if err != nil {
		t.Fatal(err)
	}

	s.end() // nothing shown: no extra newline

	if got := out.String(); !strings.HasSuffix(got, clearLine()+"log\n") ||
		!strings.HasPrefix(got, "\rstatus") {
		t.Errorf("output %q", got)
	}
}

// A status longer than the line is cut to it, so that a shorter one
// written over it leaves nothing behind.
func TestStatusLineCuts(t *testing.T) {
	t.Parallel()

	var out bytes.Buffer

	s := &statusLine{out: &out}
	s.show("Error: " + strings.Repeat("é", 2*statusWidth))

	want := "\rError: " + strings.Repeat("é", statusWidth-len("Error: ")-1) + "…"
	if got := out.String(); got != want {
		t.Errorf("output %q, want %q", got, want)
	}
}

func TestRunConsole(t *testing.T) {
	t.Parallel()

	conn := testutil.ListenUDP(t)

	synctest.Test(t, func(t *testing.T) {
		var out testutil.Buffer

		ctx, cancel := context.WithCancel(t.Context())
		done := make(chan error)
		c := flags(t, "-udp", conn.LocalAddr().String(), "-demo", "-demo-lat", "51",
			"-demo-lon", "12")

		go func() {
			done <- runConsole(ctx, c, &statusLine{out: &out}, simconnect.Run, nil,
				"")
		}()

		time.Sleep(2 * statusEvery)
		synctest.Wait()
		cancel()

		err := <-done
		if err != nil {
			t.Errorf("runConsole: %v", err)
		}

		if got := out.String(); !strings.Contains(got, "demo: circling") ||
			!strings.Contains(got, " kt · trk ") {
			t.Errorf("output %q", got)
		}
	})
}

// The console logs the notices the tray would show, those kept from a
// start before too, and keeps those not told as it ends for the next.
func TestRunConsoleNotices(t *testing.T) {
	t.Parallel()

	conn := testutil.ListenUDP(t)
	dir := t.TempDir()

	synctest.Test(t, func(t *testing.T) {
		// Kept in the bubble, whose clock is the one runConsole reads.
		before := newNoticeHub(func() bool { return false }, testutil.Log(t))
		before.Add(&notice.Notice{Title: "Before", Text: "kept from before"})
		before.KeepIn(dir)

		var out testutil.Buffer

		ctx, cancel := context.WithCancel(t.Context())
		done := make(chan error)
		// Without -quiet, which needs -console on Windows.
		c := flags(t, "-no-simbrief-auto", "-udp", conn.LocalAddr().String(), "-demo")

		routes := func(ctx context.Context, _ *config, links routeLinks, _ *log.Logger) {
			links.notices.Add(&notice.Notice{Title: "Now", Text: "told now"})
			<-ctx.Done()
			links.notices.Add(&notice.Notice{Title: "Later", Text: "told later"})
		}

		go func() {
			done <- runConsole(ctx, c, &statusLine{out: &out}, simconnect.Run, routes,
				dir)
		}()

		time.Sleep(2 * statusEvery)
		synctest.Wait()
		cancel()

		err := <-done
		if err != nil {
			t.Errorf("runConsole: %v", err)
		}

		if got := out.String(); !strings.Contains(got, "Before: kept from before") ||
			!strings.Contains(got, "Now: told now") || strings.Contains(got, "Later: told later") {
			t.Errorf("output %q", got)
		}

		after := newNoticeHub(func() bool { return false }, testutil.Log(t))
		after.RestoreFrom(dir)

		if b := after.Next(); b == nil || b.Text != "told later" || after.Next() != nil {
			t.Errorf("kept %+v", b)
		}
	})
}

// The console's copy ends at once for an update's installer that runs
// right now, as the tray's does, and says why; not where others may
// change the exe's folder.
func TestConsoleGaveWay(t *testing.T) {
	t.Parallel()

	installs := func(string) (*update.Journal, bool) {
		return &update.Journal{To: "v1.1.0", Installer: update.Owner{PID: 42, Started: 1}}, true
	}
	none := func(string) (*update.Journal, bool) { return nil, false }
	nobody := func(string) string { return "" }

	if why := consoleGaveWay(`C:\x\SkyDemonConnect.exe`, installs, nobody); !strings.Contains(
		why, "process 42 installs v1.1.0 right now") {
		t.Errorf("installing: %q", why)
	}

	if consoleGaveWay(`C:\x\SkyDemonConnect.exe`, none, nobody) != "" ||
		consoleGaveWay(`C:\x\SkyDemonConnect.exe`, installs,
			func(string) string { return `BUILTIN\Users` }) != "" {
		t.Error("gave way without an installer, or with others who may change the folder")
	}
}

// sessionEndOf is a sessionEnd that hands its end to ends and its close
// to closes, each if given, and returns err.
func sessionEndOf(ends, closes chan<- func(), err error) func(end, closed func()) error {
	return func(end, closed func()) error {
		if ends != nil {
			ends <- end
		}

		if closes != nil {
			closes <- closed
		}

		return err
	}
}

// A close, e.g. by taskkill without /F, stops the console as Ctrl+C does,
// not as the session's end, and says so once.
func TestUntilInterruptClose(t *testing.T) {
	t.Parallel()

	var out testutil.Buffer

	closes := make(chan func(), 1)
	sessionEnd := sessionEndOf(nil, closes, nil)

	console := func(ctx context.Context) error {
		<-ctx.Done()

		if sessionEnding(ctx) || !errors.Is(context.Cause(ctx), context.Canceled) {
			t.Errorf("stopped by %v", context.Cause(ctx))
		}

		return ctx.Err()
	}

	result := make(chan error, 1)

	go func() { result <- untilInterrupt(&out, sessionEnd, console) }()

	closed := <-closes
	closed()
	closed()

	err := <-result
	if !errors.Is(err, context.Canceled) ||
		strings.Count(out.String(), "console: asked to close, stopping") != 1 {
		t.Errorf("err %v, output %q", err, out.String())
	}
}

// The session's end stops the console, with errSessionEnd as the cause,
// and its call returns only once the console did: Windows may end the
// process as soon as it returns.
func TestUntilInterruptSessionEnd(t *testing.T) {
	t.Parallel()

	var out testutil.Buffer

	ends := make(chan func(), 1)
	stopped := make(chan struct{})
	console := func(ctx context.Context) error {
		<-ctx.Done()

		if !sessionEnding(ctx) {
			t.Errorf("stopped by %v", context.Cause(ctx))
		}

		close(stopped)

		return ctx.Err()
	}

	result := make(chan error, 1)

	go func() { result <- untilInterrupt(&out, sessionEndOf(ends, nil, nil), console) }()

	(<-ends)()

	select {
	case <-stopped:
	default:
		t.Error("the session end returned before the console stopped")
	}

	err := <-result
	if !errors.Is(err, context.Canceled) || out.String() != "" {
		t.Errorf("err %v, output %q", err, out.String())
	}
}

// Without a notice of the session's end, the console runs all the same,
// and says so.
func TestUntilInterruptNoSessionEnd(t *testing.T) {
	t.Parallel()

	var out testutil.Buffer

	err := untilInterrupt(
		&out,
		sessionEndOf(nil, nil, errSim),
		func(context.Context) error { return nil },
	)
	if err != nil ||
		!strings.Contains(out.String(), "console: logoff and shutdown end it at once: no sim\n") {
		t.Errorf("err %v, output %q", err, out.String())
	}
}

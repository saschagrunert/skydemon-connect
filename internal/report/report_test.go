package report_test

import (
	"errors"
	"log"
	"strings"
	"sync"
	"testing"
	"testing/synctest"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/report"
	"github.com/saschagrunert/skydemon-connect/internal/testutil"
)

var errA, errB = errors.New("a"), errors.New("b")

func TestReport(t *testing.T) {
	t.Parallel()

	l, out := testutil.Logger()
	r := report.New(l)

	for _, err := range []error{
		nil,
		errA,
		errA, // the same error: not logged again
		errB,
		nil,
		nil, // still working: not logged again
	} {
		r.Report("udp", err)
	}

	if got, want := out.String(), "udp: a\nudp: b\nudp: working again\n"; got != want {
		t.Errorf("log %q, want %q", got, want)
	}

	r.Report("serial", errA)

	if !strings.HasSuffix(out.String(), "serial: a\n") {
		t.Errorf("keys are separate: %q", out.String())
	}

	r.Forget("serial")
	r.Report("serial", errA)

	if strings.Count(out.String(), "serial: a\n") != 2 {
		t.Errorf("a forgotten error is new again: %q", out.String())
	}
}

// A settled Reporter neither logs nor fails on an activity that flaps
// faster than the settle time, but does on one that keeps failing, and
// recovers only once it kept working.
func TestSettled(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		const settle = 2 * time.Second

		l, out := testutil.Logger()
		r := report.NewSettled(l, settle)
		step := func(err error) {
			r.Report("udp", err)
			time.Sleep(settle / 4)
		}

		for range 20 { // flapping
			step(errA)
			step(nil)
		}

		if out.String() != "" || r.Failing("udp") {
			t.Fatalf("flapping: failing %v, log %q", r.Failing("udp"), out.String())
		}

		for range 5 { // failing for longer than settle
			step(errA)
		}

		if !r.Failing("udp") || out.String() != "udp: a\n" {
			t.Fatalf("failing: %v, log %q", r.Failing("udp"), out.String())
		}

		step(nil) // one success doesn't end it
		step(errA)

		if !r.Failing("udp") {
			t.Fatal("a single success ended the failure")
		}

		for range 5 {
			step(nil)
		}

		if r.Failing("udp") || out.String() != "udp: a\nudp: working again\n" {
			t.Errorf("recovered: failing %v, log %q", r.Failing("udp"), out.String())
		}
	})
}

// stallingWriter is a log output whose writes, once stalled, signal
// stalled and wait until resume is closed, as a console blocked by a
// selection would.
type stallingWriter struct {
	stalled, resume chan struct{}
	out             testutil.Buffer
	mu              sync.Mutex
	stalling        bool
}

func (w *stallingWriter) Write(p []byte) (int, error) {
	w.mu.Lock()
	stalling := w.stalling
	w.stalling = false
	w.mu.Unlock()

	if stalling {
		close(w.stalled)
		<-w.resume
	}

	return w.out.Write(p)
}

// A slow write of one activity's line holds up neither an outcome of
// another with nothing to log nor one with a line, which is written in
// its order once the slow write is done.
func TestReportNotHeldUpByLog(t *testing.T) {
	t.Parallel()

	w := &stallingWriter{stalled: make(chan struct{}), resume: make(chan struct{})}
	r := report.New(log.New(w, "", 0))
	r.Report("serial", errA)

	w.mu.Lock()
	w.stalling = true
	w.mu.Unlock()

	forgot := make(chan struct{})

	go func() {
		r.Forget("serial") // logs "serial: reset", which stalls
		close(forgot)
	}()

	<-w.stalled

	done := make(chan struct{})

	go func() {
		r.Report("udp", nil)
		r.Report("udp", errB)
		close(done)
	}()

	select {
	case <-done:
	case <-time.After(5 * time.Second):
		t.Error("held up by another activity's log line")
	}

	close(w.resume)
	<-forgot
	<-done

	if got, want := w.out.String(), "serial: a\nserial: reset\nudp: b\n"; got != want {
		t.Errorf("log %q, want %q", got, want)
	}
}

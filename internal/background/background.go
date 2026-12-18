// Package background runs the app's work in the background, which the
// app waits for as it stops, and waits for work, or for a process, to
// end, for so long at most.
package background

import (
	"log"
	"sync"
	"time"
)

// Work runs the tray's work in the background, e.g. reading the
// route and starting the browser or writing a file, which may take a
// while, until closed as the app stops.
type Work struct {
	mu     sync.Mutex
	work   sync.WaitGroup
	closed bool
}

// Run runs work in the background: what it returns to tell, if anything,
// goes to report, with whether it is an error. Once closed, it does
// nothing. It reports whether work runs.
func (b *Work) Run(work func() (string, bool), report func(text string, isErr bool)) bool {
	b.mu.Lock()
	defer b.mu.Unlock()

	if b.closed {
		return false
	}

	b.work.Go(func() {
		if text, isErr := work(); text != "" {
			report(text, isErr)
		}
	})

	return true
}

// Close runs no more work, and returns once the work running is done.
func (b *Work) Close() {
	b.mu.Lock()
	b.closed = true
	b.mu.Unlock()

	b.work.Wait()
}

// RunNow runs work now, in the caller's goroutine, as work running that
// Close waits for, and reports whether it ran: once closed, it doesn't.
func (b *Work) RunNow(work func()) bool {
	b.mu.Lock()

	if b.closed {
		b.mu.Unlock()

		return false
	}

	b.work.Add(1)
	b.mu.Unlock()

	defer b.work.Done()

	work()

	return true
}

// Wait returns once the work running is done, without closing, e.g. for
// a test.
func (b *Work) Wait() { b.work.Wait() }

// WaitFor waits until work is done, at most for wait, or endWait once
// ending is closed, as Windows ends the session, whichever ends first,
// and reports whether work is done.
func WaitFor(
	work *sync.WaitGroup,
	wait, endWait time.Duration,
	ending <-chan struct{},
	what string,
	l *log.Logger,
) bool {
	done := make(chan struct{})

	go func() {
		work.Wait()
		close(done)
	}()

	deadline := time.Now().Add(wait)

	timer := time.NewTimer(wait)
	defer timer.Stop()

	for {
		select {
		case <-done:
			return true
		case <-ending:
			ending = nil

			if time.Now().Add(endWait).Before(deadline) {
				timer.Reset(endWait)
			}
		case <-timer.C:
			l.Printf("shutdown: gave up waiting for the %s", what)

			return false
		}
	}
}

// Gone reports whether running, asked every so often, turned false,
// waiting at most wait for it, and not once stop is closed: MSFS to
// close, or, at a start by MSFS, another copy to end, as
// win.AlreadyRunning tells. A wait of 0 asks once.
func Gone(running func() bool, wait, every time.Duration, stop <-chan struct{}) bool {
	deadline := time.Now().Add(wait)

	for running() {
		if !time.Now().Before(deadline) {
			return false
		}

		select {
		case <-stop:
			return false
		case <-time.After(every):
		}
	}

	return true
}

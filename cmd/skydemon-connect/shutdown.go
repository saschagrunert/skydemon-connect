package main

import (
	"context"
	"errors"
	"io"
	"log"
	"sync"
	"sync/atomic"
	"time"
)

// errSessionEnd is the cause of an end as Windows ends the session
// (logoff, shutdown), for the log; the session's end itself is told by
// ending, as it may come after another end started.
var errSessionEnd = errors.New("logoff or shutdown")

// ending is closed as Windows ends the session (logoff, shutdown), also
// after the app started to stop for another reason, e.g. MSFS closing as
// the session ends: the end then waits sessionEndWait at most, and leaves
// a plugin update to the next start.
type ending struct {
	once sync.Once
	done chan struct{}
}

type endingKey struct{}

// withEnding returns ctx with the ending its work is told of, the one
// ctx already has if any.
func withEnding(ctx context.Context) (context.Context, *ending) {
	if e, ok := ctx.Value(endingKey{}).(*ending); ok {
		return ctx, e
	}

	e := &ending{done: make(chan struct{})}

	return context.WithValue(ctx, endingKey{}, e), e
}

// signal tells that Windows ends the session; later calls do nothing.
func (e *ending) signal() { e.once.Do(func() { close(e.done) }) }

// endingOf is closed as Windows ends the session ctx's work runs in: never
// without withEnding.
func endingOf(ctx context.Context) <-chan struct{} {
	e, ok := ctx.Value(endingKey{}).(*ending)
	if !ok {
		return nil
	}

	return e.done
}

// sessionEnding reports whether Windows ends the session ctx's work runs
// in.
func sessionEnding(ctx context.Context) bool {
	select {
	case <-endingOf(ctx):
		return true
	default:
		return false
	}
}

// shutdown closes the outputs once the background work, already
// told to stop, ended or shutdownWait passed.
func (o *outputs) shutdown(work *sync.WaitGroup, ending <-chan struct{}, l *log.Logger) {
	// Closing the COM port first ends a write blocked in the driver,
	// which the wait below would otherwise sit out. An open that blocks
	// in the driver, e.g. of a Bluetooth port whose device is off, is
	// still waited out.
	closeQuietly(o.Serial)
	waitFor(work, shutdownWait, ending, "background work", l)
	closeQuietly(o.UDP)
}

// waitFor waits until work is done, at most for wait, or sessionEndWait
// once ending is closed, whichever ends first, and reports whether work
// is done.
func waitFor(
	work *sync.WaitGroup,
	wait time.Duration,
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

			if time.Now().Add(sessionEndWait).Before(deadline) {
				timer.Reset(sessionEndWait)
			}
		case <-timer.C:
			l.Printf("shutdown: gave up waiting for the %s", what)

			return false
		}
	}
}

// closeQuietly closes w if it is open; at shutdown there is nobody to tell
// about an error.
func closeQuietly(w any) {
	if c, ok := w.(io.Closer); ok {
		_ = c.Close()
	}
}

// endOf returns how startFeed's work ends: stop, and endSession as
// Windows ends the session. The end may come twice: deferred, and at
// logoff from the tray. The routes, and closes, e.g. a form being opened
// or a plan being saved from the tray, or an import from SimBrief, are
// waited for alongside the rest, so that the end takes routesWait at
// most, not shutdownWait more, or sessionEndWait once Windows ends the
// session, also when that comes as an end for another reason already
// waits, which a second call then waits for.
func endOf(
	cancel context.CancelCauseFunc,
	requestQuit func(),
	ending *ending,
	routes, work *sync.WaitGroup,
	outs *outputs,
	l *log.Logger,
	closes ...func(),
) (func(), func()) {
	var started atomic.Bool

	ended := make(chan struct{})

	end := func(cause error) {
		if !started.CompareAndSwap(false, true) {
			<-ended

			return
		}

		defer close(ended)

		cancel(cause)
		requestQuit()

		for _, c := range closes {
			routes.Go(c)
		}

		var waits sync.WaitGroup

		waits.Go(func() { waitFor(routes, routesWait, ending.done, "routes", l) })
		outs.shutdown(work, ending.done, l)
		waits.Wait()
	}

	return func() { end(nil) }, func() {
		ending.signal()
		end(errSessionEnd)
	}
}

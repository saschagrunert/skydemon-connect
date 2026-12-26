package main

import (
	"context"
	"log"
	"net"
	"sync"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/routeserver"
	"github.com/saschagrunert/skydemon-connect/internal/throttle"
)

// listening is how the route server listens, see serveRoutes: with
// listen, routeserver.Listen for nil, again after retry, telling the port
// as taken after giveUp.
type listening struct {
	listen        func(ctx context.Context, addr string) (net.Listener, error)
	retry, giveUp time.Duration
}

const (
	// listenRetry is how long after the routes' port was found in use it
	// is listened on again, twice as long each time, up to listenMaxWait,
	// until listenGiveUp, then every listenSlowWait.
	listenRetry    = time.Second
	listenMaxWait  = 10 * time.Second
	listenGiveUp   = 45 * time.Second
	listenSlowWait = 30 * time.Second
)

// serveRoutes serves srv on env.addr until ctx is done, listening as
// listenFor does; a server that stops before, e.g. as Windows ran out
// of socket buffers, is logged, noted as a problem, see problemServe,
// and listened on again, after env.listening's retry, then twice as long
// each time, up to listenSlowWait, also where a listen, the first too,
// fails for another reason than the port in use. The problem ends once
// it served for servedWhile again, so that a listener failing at once
// each time isn't told anew each time.
func serveRoutes(
	ctx context.Context,
	srv *routeserver.Server,
	env *routeEnv,
	problems *routeProblems,
	l *log.Logger,
) {
	waits := throttle.Backoff{Min: env.listening.retry, Max: listenSlowWait}
	failed := false

	for {
		listener := env.listening.listenFor(ctx, env.addr, problems, l)

		switch {
		case listener == nil && ctx.Err() != nil:
			return
		case listener == nil:
			// Failed for another reason than the port in use, also at
			// first: tried again as after the server stopped.
			failed = true
		default:
			start := time.Now()

			if !serveFor(ctx, srv, listener, failed, problems, l) {
				return
			}

			// Served a while: a failure now is a new one.
			if time.Since(start) >= servedWhile {
				waits.Reset()
			}

			failed = true
		}

		select {
		case <-ctx.Done():
			return
		case <-time.After(waits.Next()):
		}

		l.Printf("route: listening on %s again", env.addr)
	}
}

// servedWhile is how long the route server, or that of the EFB page's
// window, serves again, after it stopped before the app quit, until that
// problem is over, see serveRoutes and pageWindow.serve.
const servedWhile = time.Minute

// serveFor serves srv on listener, see serveRoutes, ending problemServe,
// after a failure before, once it served for servedWhile, and reports
// whether it stopped before ctx was done, which it notes as that problem.
func serveFor(
	ctx context.Context,
	srv *routeserver.Server,
	listener net.Listener,
	failed bool,
	problems *routeProblems,
	l *log.Logger,
) bool {
	over := servedFor(failed, func() { problems.end(problemServe) })

	err := srv.Serve(ctx, listener)

	// Before the failure is noted: one right at servedWhile isn't ended.
	over()
	logServed(err, l)

	if err == nil || ctx.Err() != nil {
		return false
	}

	problems.set(problemServe)

	return true
}

// servedFor calls ended, after a failure before, once the server served
// for servedWhile, and returns what to call as it stopped serving, after
// which it no longer does.
func servedFor(failed bool, ended func()) func() {
	if !failed {
		return func() {}
	}

	var (
		stopMu  sync.Mutex
		stopped bool
	)

	timer := time.AfterFunc(servedWhile, func() {
		stopMu.Lock()
		defer stopMu.Unlock()

		if !stopped {
			ended()
		}
	})

	return func() {
		timer.Stop()

		stopMu.Lock()
		stopped = true
		stopMu.Unlock()
	}
}

// listenFor listens on addr until it can, or ctx is done: nil then,
// unlogged, or for another error than the port in use, which it logs and
// notes as a problem for the tray, see problemServe. A port in use is
// listened on again, after lg.retry, then twice as long each time, up to
// listenMaxWait: Windows may keep it for a while after the copy before
// quit, while the connections it accepted close, and another program may
// let go of it later. Only after lg.giveUp of that is it told as taken,
// and listened on every listenSlowWait from then on.
func (lg *listening) listenFor(
	ctx context.Context,
	addr string,
	problems *routeProblems,
	l *log.Logger,
) net.Listener {
	listen := lg.listen
	if listen == nil {
		listen = routeserver.Listen
	}

	var inUse portInUse

	waits := throttle.Backoff{Min: lg.retry, Max: listenMaxWait}

	for wait := waits.Next(); ; wait = nextWait(&waits, inUse.told) {
		listener, err := listen(ctx, addr)

		switch {
		case err == nil:
			if !inUse.since.IsZero() {
				l.Printf("route: listening on %s now", addr)
				problems.portFree()
			}

			return listener
		case ctx.Err() != nil:
			// Quitting, which the error, e.g. the port in use, isn't of
			// interest to.
			return nil
		case !addrInUse(err):
			// Not tried again: a port told as taken before is no
			// longer what keeps the routes from being served.
			logServed(err, l)
			problems.portFree()
			problems.set(problemServe)

			return nil
		}

		inUse.failed(err, lg.giveUp, problems, l)

		select {
		case <-ctx.Done():
			return nil
		case <-time.After(wait):
		}
	}
}

// portInUse is since when the routes' port was found in use, and whether
// that was told as taken.
type portInUse struct {
	since time.Time
	told  bool
}

// failed notes a listen that found the port in use, as err says: the
// first is logged, and after giveUp it is told as taken, once.
func (p *portInUse) failed(
	err error,
	giveUp time.Duration,
	problems *routeProblems,
	l *log.Logger,
) {
	if p.since.IsZero() {
		p.since = time.Now()

		l.Printf("route: %v; trying again, as the copy before may still hold it "+
			"for a moment", err)
	}

	if !p.told && time.Since(p.since) >= giveUp {
		p.told = true

		portTaken(err, problems, l)
	}
}

// nextWait is the next wait for the port, of waits, once told as taken
// or not.
func nextWait(waits *throttle.Backoff, told bool) time.Duration {
	if told {
		return listenSlowWait
	}

	return waits.Next()
}

// portTakenText is what the tray tells once another program listens on
// the routes' port.
const portTakenText = "Another program uses the routes' port, " + routeserver.Addr +
	", e.g. another copy of SkyDemonConnect of another Windows user, or Windows keeps it: " +
	"the avionics and the EFB app get no routes from this copy. SkyDemonConnect takes " +
	"the port once it is free."

// portTaken logs that another program listens on the routes' port, as
// err says, and notes it as a problem for the tray.
func portTaken(err error, problems *routeProblems, l *log.Logger) {
	// One copy runs per Windows session: another copy is another user's,
	// if it is one.
	l.Printf("route: %v; another program listens there, e.g. another copy of "+
		"SkyDemonConnect of another Windows user, or Windows keeps the port, e.g. "+
		"for Hyper-V: the avionics get no routes from this copy, only that "+
		"program's, if any; listening again every %v", err, listenSlowWait)
	problems.set(problemPort)
}

// serveFailedText is what the tray tells once the route server couldn't
// listen on the routes' port for another reason than another program
// using it, or stopped serving there.
const serveFailedText = "SkyDemon routes aren't served: SkyDemonConnect couldn't serve on " +
	routeserver.Addr + ", so the avionics and the EFB app get nothing from it. See Open log " +
	"in the tray menu."

// logServed logs why the route server couldn't serve, if it couldn't.
func logServed(err error, l *log.Logger) {
	if err != nil {
		l.Printf("route: %v", err)
	}
}

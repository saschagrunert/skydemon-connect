package main

import (
	"context"
	"log"
	"net/netip"
	"sync"

	"github.com/saschagrunert/skydemon-connect/internal/feed"
	"github.com/saschagrunert/skydemon-connect/internal/targets"
)

// udpTargets are the feed's UDP destinations, which the settings may
// change while it runs: each change replaces the one before, and its
// refresh of "auto" and host names.
type udpTargets struct {
	// set hands the feed its destinations, those of them named, and the
	// host names not found, see targets.Resolver.Named and Missing.
	set func(t, named []netip.AddrPort, missing ...string)
	// refresh runs fn in the background until the feed stops, or the
	// cancel it returns is called.
	refresh func(fn func(ctx context.Context)) context.CancelFunc
	l       *log.Logger

	mu sync.Mutex
	// gen counts the uses: a refresh of an earlier one sets nothing.
	gen  uint64
	stop context.CancelFunc
	// closed is set as the app stops, see close.
	closed bool
	// resolver is the one in use, whose addresses the next change
	// carries over, see targets.Resolver.Carry.
	resolver *targets.Resolver
}

// newUDPTargets are the destinations of f, refreshed in the background,
// on work, until ctx is done.
func newUDPTargets(
	ctx context.Context,
	work *sync.WaitGroup,
	f *feed.Feed,
	l *log.Logger,
) *udpTargets {
	return &udpTargets{
		set: f.SetTargets,
		refresh: func(fn func(context.Context)) context.CancelFunc {
			refreshing, cancel := context.WithCancel(ctx)

			work.Go(func() { fn(refreshing) })

			return cancel
		},
		l: l,
	}
}

// close has no later use start a refresh: the app calls it before it waits
// for the refreshes to end. The settings may still change then, as Windows
// ends the session on a thread of its own, and a refresh that starts on a
// WaitGroup just waited for would panic.
func (u *udpTargets) close() {
	u.mu.Lock()
	defer u.mu.Unlock()

	u.closed = true
}

// use sends to known, spec's destinations that need no lookup, from now
// on, and refreshes them by r if spec changes with the network. Once closed,
// it does nothing.
func (u *udpTargets) use(spec *targets.Spec, r *targets.Resolver, known targets.List) {
	u.mu.Lock()
	defer u.mu.Unlock()

	if u.closed {
		return
	}

	if u.stop != nil {
		u.stop()
		u.stop = nil
	}

	u.gen++
	gen := u.gen

	u.resolver = r
	u.set(known, r.Named(known), r.Missing()...)

	if !spec.Dynamic() {
		return
	}

	set := func(t []netip.AddrPort) {
		u.mu.Lock()
		defer u.mu.Unlock()

		if u.gen == gen {
			u.set(t, r.Named(t), r.Missing()...)
		}
	}

	u.stop = u.refresh(func(ctx context.Context) {
		r.Refresh(ctx, targetRefresh, known, set)
	})
}

// change sends to spec from now on, as the settings changed it. The host
// names it keeps go on to the addresses they had, until they are looked
// up anew.
func (u *udpTargets) change(spec *targets.Spec) {
	r := spec.Resolver(u.l)

	u.mu.Lock()
	r.Carry(u.resolver)
	u.mu.Unlock()

	known := r.Known()

	to := "sending to " + known.String()
	if len(known) == 0 {
		to = "no target yet"
	}

	u.l.Printf("udp: %s, %s", spec.Describe(), to)
	u.use(spec, r, known)
}

package main

import (
	"context"
	"net/netip"
	"slices"
	"sync"
	"testing"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/feed"
	"github.com/saschagrunert/skydemon-connect/internal/foreflight"
	"github.com/saschagrunert/skydemon-connect/internal/targets"
	"github.com/saschagrunert/skydemon-connect/internal/testutil"
)

// A change sends to the new destinations at once, refreshes them only
// where they change with the network, and ends the refresh before it,
// whose results then count no more.
func TestUDPTargetsChange(t *testing.T) {
	t.Parallel()

	var (
		sets      [][]netip.AddrPort
		refreshes []func(context.Context)
		cancelled int
	)

	u := &udpTargets{
		set: func(a, _ []netip.AddrPort, _ ...string) { sets = append(sets, a) },
		refresh: func(fn func(context.Context)) context.CancelFunc {
			refreshes = append(refreshes, fn)

			return func() { cancelled++ }
		},
		l: testutil.Log(t),
	}

	parse := func(list string) *targets.Spec {
		t.Helper()

		spec, err := targets.Parse(list, foreflight.Port)
		if err != nil {
			t.Fatal(err)
		}

		return spec
	}

	u.change(parse("127.0.0.1,192.168.1.23"))

	if len(sets) != 1 || len(sets[0]) != 2 || len(refreshes) != 0 {
		t.Fatalf("fixed: sets %v, refreshes %d", sets, len(refreshes))
	}

	u.change(parse("tablet.invalid"))

	if len(sets) != 2 || len(sets[1]) != 0 || len(refreshes) != 1 || cancelled != 0 {
		t.Fatalf("host name: sets %v, refreshes %d, cancelled %d", sets, len(refreshes), cancelled)
	}

	u.change(parse("127.0.0.1"))

	if len(sets) != 3 || cancelled != 1 {
		t.Fatalf("fixed again: sets %v, cancelled %d", sets, cancelled)
	}

	// The host name's refresh, run late, sets nothing: it is over.
	ctx, cancel := context.WithCancel(t.Context())
	cancel()
	refreshes[0](ctx)

	if len(sets) != 3 {
		t.Errorf("a refresh over set %v", sets)
	}
}

// The feed is told which destinations the user named: a tablet, not
// auto's.
func TestUDPTargetsNamed(t *testing.T) {
	t.Parallel()

	var named [][]netip.AddrPort

	u := &udpTargets{
		set: func(_, n []netip.AddrPort, _ ...string) { named = append(named, n) },
		refresh: func(func(context.Context)) context.CancelFunc {
			return func() {}
		},
		l: testutil.Log(t),
	}

	tablet := netip.MustParseAddrPort("192.168.1.23:49002")

	for _, list := range []string{"auto,192.168.1.23", "auto"} {
		spec, err := targets.Parse(list, foreflight.Port)
		if err != nil {
			t.Fatal(err)
		}

		u.change(spec)
	}

	if len(named) != 2 || !slices.Equal(named[0], []netip.AddrPort{tablet}) || len(named[1]) != 0 {
		t.Errorf("named %v, want %v, then none", named, tablet)
	}
}

// A host name's address, which only the refresh finds, counts as named.
func TestUDPTargetsNamedByRefresh(t *testing.T) {
	t.Parallel()

	var (
		sets, named [][]netip.AddrPort
		refreshes   []func(context.Context)
	)

	// Another port than auto's, so that the lookup adds a target.
	spec, err := targets.Parse("auto,localhost:4000", foreflight.Port)
	if err != nil {
		t.Fatal(err)
	}

	host := netip.MustParseAddrPort("127.0.0.1:4000")
	if !slices.Contains(testutil.Resolved(t, spec.Resolver(testutil.Log(t)).Refresh), host) {
		t.Skip("localhost doesn't resolve to 127.0.0.1 on this system")
	}

	ctx, cancel := context.WithCancel(t.Context())
	defer cancel()

	u := &udpTargets{
		set: func(a, n []netip.AddrPort, _ ...string) {
			sets, named = append(sets, a), append(named, n)

			// The refresh's first set is all it takes.
			if len(sets) == 2 {
				cancel()
			}
		},
		refresh: func(fn func(context.Context)) context.CancelFunc {
			refreshes = append(refreshes, fn)

			return func() {}
		},
		l: testutil.Log(t),
	}

	u.change(spec)

	if len(refreshes) != 1 || len(sets) != 1 || slices.Contains(sets[0], host) ||
		len(named[0]) != 0 {
		t.Fatalf("before the lookup: sets %v, named %v, %d refreshes", sets, named, len(refreshes))
	}

	refreshes[0](ctx)

	// auto's, 127.0.0.1:49002 and the broadcasts, aren't named.
	if len(sets) != 2 || !slices.Contains(sets[1], host) || len(sets[1]) < 2 ||
		!slices.Equal(named[1], []netip.AddrPort{host}) {
		t.Errorf("after the lookup: sets %v, named %v", sets, named)
	}
}

// A host name that is missing only by a lookup of the refresh, as one is
// about half a minute after the start, reaches the feed by it.
func TestUDPTargetsMissingLater(t *testing.T) {
	t.Parallel()

	spec, err := targets.Parse("127.0.0.1,tablet.invalid", foreflight.Port)
	if err != nil {
		t.Fatal(err)
	}

	// The last lookup before it is missing.
	r := spec.Resolver(testutil.Log(t))
	for range 3 {
		testutil.Resolved(t, r.Refresh)
	}

	f := feed.New(feed.Outputs{}, testutil.Log(t))
	refreshing, cancel := context.WithTimeout(t.Context(), 5*time.Second)

	defer cancel()

	var refresh func(context.Context)

	u := &udpTargets{
		set: func(all, named []netip.AddrPort, missing ...string) {
			f.SetTargets(all, named, missing...)

			if len(missing) > 0 {
				cancel()
			}
		},
		refresh: func(fn func(context.Context)) context.CancelFunc {
			refresh = fn

			return cancel
		},
		l: testutil.Log(t),
	}

	u.use(spec, r, r.Known())

	if got := f.MissingTargets(); len(got) != 0 {
		t.Fatalf("before the refresh: missing %v", got)
	}

	refresh(refreshing)

	if got := f.MissingTargets(); !slices.Equal(got, []string{"tablet.invalid"}) {
		t.Errorf("by the refresh: missing %v", got)
	}
}

// The feed is told the host names not found, by the refresh, and at once
// where a setting is applied again.
func TestUDPTargetsMissing(t *testing.T) {
	t.Parallel()

	spec, err := targets.Parse("127.0.0.1,tablet.invalid", foreflight.Port)
	if err != nil {
		t.Fatal(err)
	}

	r := spec.Resolver(testutil.Log(t))
	refreshed, cancel := context.WithCancel(t.Context())

	r.Refresh(refreshed, time.Millisecond, r.Known(), func([]netip.AddrPort) { cancel() })

	f := feed.New(feed.Outputs{}, testutil.Log(t))
	u := &udpTargets{
		set: f.SetTargets,
		refresh: func(func(context.Context)) context.CancelFunc {
			return func() {}
		},
		l: testutil.Log(t),
	}

	u.use(spec, r, r.Known())

	for _, when := range []string{"used", "applied again"} {
		if got := f.MissingTargets(); !slices.Equal(got, []string{"tablet.invalid"}) {
			t.Errorf("%s: missing %v", when, got)
		}

		if got := destinationsOf(f)(); got[0] != "UDP: 127.0.0.1, tablet.invalid (not found)" {
			t.Errorf("%s: the menu says %q", when, got)
		}

		u.change(spec)
	}
}

// A setting applied again keeps sending to the host names' addresses
// looked up before, rather than drop them until the next lookup.
func TestUDPTargetsChangeKeepsHostNames(t *testing.T) {
	t.Parallel()

	spec, err := targets.Parse("localhost", foreflight.Port)
	if err != nil {
		t.Fatal(err)
	}

	r := spec.Resolver(testutil.Log(t))

	looked := testutil.Resolved(t, r.Refresh)
	if len(looked) == 0 {
		t.Skip("localhost doesn't resolve on this system")
	}

	var sets [][]netip.AddrPort

	u := &udpTargets{
		set: func(a, _ []netip.AddrPort, _ ...string) { sets = append(sets, a) },
		refresh: func(func(context.Context)) context.CancelFunc {
			return func() {}
		},
		l: testutil.Log(t),
	}

	u.use(spec, r, looked)

	again, err := targets.Parse("localhost", foreflight.Port)
	if err != nil {
		t.Fatal(err)
	}

	u.change(again)

	if len(sets) != 2 || !slices.Equal(sets[1], looked) {
		t.Errorf("applied again: sets %v, want %v kept", sets, looked)
	}
}

// Once closed, a change starts no refresh, so that the app's work can be
// waited for meanwhile: Windows ends the session on another thread than the
// settings'. Without it, this panics now and then, and is a data race.
func TestUDPTargetsClosed(t *testing.T) {
	t.Parallel()

	spec, err := targets.Parse("tablet.invalid", foreflight.Port)
	if err != nil {
		t.Fatal(err)
	}

	for range 50 {
		var work sync.WaitGroup

		ctx, cancel := context.WithCancel(t.Context())
		u := newUDPTargets(ctx, &work, feed.New(feed.Outputs{}, testutil.Log(t)), testutil.Log(t))
		changed := make(chan struct{})

		go func() {
			defer close(changed)

			u.change(spec)
		}()

		u.close()
		cancel()
		work.Wait()
		<-changed

		gen := u.gen
		u.change(spec)

		if u.gen != gen {
			t.Fatal("targets used after the end")
		}
	}
}

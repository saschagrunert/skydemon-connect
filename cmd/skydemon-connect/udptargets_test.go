package main

import (
	"context"
	"net/netip"
	"testing"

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
		set: func(a []netip.AddrPort) { sets = append(sets, a) },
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

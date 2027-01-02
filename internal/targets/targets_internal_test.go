package targets

import (
	"context"
	"errors"
	"fmt"
	"net"
	"net/netip"
	"slices"
	"strings"
	"testing"
	"testing/synctest"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/testutil"
)

func ipNet(t *testing.T, cidr string) *net.IPNet {
	t.Helper()

	ip, n, err := net.ParseCIDR(cidr)
	if err != nil {
		t.Fatal(err)
	}

	n.IP = ip

	return n
}

func TestBroadcasts(t *testing.T) {
	t.Parallel()

	sixteen := ipNet(t, "192.168.7.7/24")
	sixteen.IP = sixteen.IP.To16()
	sixteen.Mask = net.CIDRMask(96+24, 128) // IPv4 with a 16-byte mask

	addrs := []net.Addr{
		ipNet(t, "192.168.1.23/24"),
		ipNet(t, "10.10.5.7/16"),
		ipNet(t, "172.20.3.4/20"),
		ipNet(t, "192.168.5.1/30"),
		sixteen,
		ipNet(t, "169.254.7.7/16"),            // link-local: skipped
		ipNet(t, "127.0.0.1/8"),               // loopback: skipped
		ipNet(t, "192.168.9.9/32"),            // no broadcast: skipped
		ipNet(t, "192.168.9.8/31"),            // point-to-point: skipped
		ipNet(t, "fe80::1/64"),                // IPv6: skipped
		&net.IPAddr{IP: net.IPv4(1, 2, 3, 4)}, // not a network: skipped
	}

	got := make([]string, 0, len(addrs))
	for _, p := range subnets(addrs) {
		got = append(got, broadcast(p).String())
	}

	want := "192.168.1.255 10.10.255.255 172.20.15.255 192.168.5.3 192.168.7.255"
	if strings.Join(got, " ") != want {
		t.Errorf("got %v, want %v", got, want)
	}
}

var errNoSuchHost = errors.New("no such host")

// A target in one of auto's networks, on its port, is logged once, as it
// gets every position twice.
func TestWarnInsideAuto(t *testing.T) {
	t.Parallel()

	spec, err := Parse(
		"auto,192.168.1.23,192.168.1.24:4000,10.0.0.5,192.168.1.255,tablet.local", 49002)
	if err != nil {
		t.Fatal(err)
	}

	l, logs := testutil.Logger()
	r := spec.Resolver(l)
	r.networks = func() ([]netip.Prefix, error, error) {
		return []netip.Prefix{netip.MustParsePrefix("192.168.1.0/24")}, nil, nil
	}
	r.lookup = func(context.Context, string) ([]netip.Addr, error) {
		return []netip.Addr{netip.MustParseAddr("192.168.1.9")}, nil
	}

	r.Known()
	r.resolveAll(t.Context(), true)
	r.resolveAll(t.Context(), true)

	got := logs.String()
	for _, want := range []string{"192.168.1.23:49002 also", "192.168.1.9:49002 also"} {
		if strings.Count(got, want) != 1 {
			t.Errorf("%q not logged once: %q", want, got)
		}
	}

	if n := strings.Count(got, "\n"); n != 2 {
		t.Errorf("%d lines, want 2: %q", n, got)
	}

	if !strings.Contains(got, "auto's broadcasts to 192.168.1.0/24") {
		t.Errorf("network not named: %q", got)
	}
}

// Without the networks, auto still sends to this PC, and the log says
// why once.
func TestAutoNetworksFail(t *testing.T) {
	t.Parallel()

	spec, err := Parse("auto", 49002)
	if err != nil {
		t.Fatal(err)
	}

	l, logs := testutil.Logger()
	r := spec.Resolver(l)
	r.networks = func() ([]netip.Prefix, error, error) { return nil, nil, errNoInterfaces }

	for range 2 {
		if got := r.Known(); len(got) != 1 || got[0] != netip.MustParseAddrPort("127.0.0.1:49002") {
			t.Errorf("targets %v", got)
		}
	}

	if strings.Count(logs.String(), "udp: network interfaces: no interfaces") != 1 {
		t.Errorf("log %q", logs.String())
	}
}

var errNoInterfaces = errors.New("no interfaces")

func TestParseErrors(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		target string
		want   error
	}{
		{"not an address", errBadHost},
		{"1.2.3.4:5:6", errSyntax},
		{"[1.2.3.4:5", errSyntax},
		{"127.0.0.1:0", errNoPort},
		{"127.0.0.1:65536", errNoPort},
		{"[::1]:49002", errNotIPv4},
		{":49002", errNoHost},
		{"tablet:http", errNoPort},          // port by name
		{"192.168.1.300:49002", errBadHost}, // a mistyped IP, not a host name
		{"192.168.1:49002", errBadHost},
		{"ipad .local:49002", errBadHost},
		{"-ipad.local:49002", errBadHost},
		{"0.0.0.0", errNobodys},
		{"[::ffff:0.0.0.0]:49002", errNobodys},
		{"auto:4000", errAutoPort},
		{"AUTO:4000", errAutoPort},
	} {
		_, err := Parse(tc.target, 49002)
		if !errors.Is(err, tc.want) {
			t.Errorf("%q: %v, want %v", tc.target, err, tc.want)
		}
	}
}

func TestHostNameFollowed(t *testing.T) {
	t.Parallel()

	spec, err := Parse("tablet.local:5000,192.0.2.1:6000", 49002)
	if err != nil {
		t.Fatal(err)
	}

	var answer []netip.Addr

	l, logs := testutil.Logger()
	s := spec.Resolver(l)
	s.lookup = func(_ context.Context, host string) ([]netip.Addr, error) {
		if host != "tablet.local" {
			t.Errorf("lookup of %q", host)
		}

		if answer == nil {
			return nil, errNoSuchHost
		}

		return answer, nil
	}

	for _, step := range []struct {
		answer []netip.Addr
		want   string
		logged int
	}{
		{nil, "192.0.2.1:6000", 1},
		{nil, "192.0.2.1:6000", 1}, // the same error: not logged again
		{[]netip.Addr{netip.MustParseAddr("::1")}, "192.0.2.1:6000", 2},
		{
			[]netip.Addr{netip.MustParseAddr("fe80::1"), netip.MustParseAddr("192.168.1.9")},
			"192.0.2.1:6000, 192.168.1.9:5000",
			3,
		},
		{[]netip.Addr{netip.MustParseAddr("192.168.1.9")}, "192.0.2.1:6000, 192.168.1.9:5000", 3},
		// Failed lookups keep the last address keepFailed times, then
		// drop it.
		{nil, "192.0.2.1:6000, 192.168.1.9:5000", 4},
		{nil, "192.0.2.1:6000, 192.168.1.9:5000", 4},
		{nil, "192.0.2.1:6000, 192.168.1.9:5000", 4},
		{nil, "192.0.2.1:6000", 4},
		{nil, "192.0.2.1:6000", 4},
		// A success starts the count over.
		{[]netip.Addr{netip.MustParseAddr("192.168.1.10")}, "192.0.2.1:6000, 192.168.1.10:5000", 5},
		{nil, "192.0.2.1:6000, 192.168.1.10:5000", 6},
	} {
		answer = step.answer

		if got := s.resolveAll(t.Context(), true).String(); got != step.want {
			t.Errorf("answer %v: resolve %s, want %s", step.answer, got, step.want)
		}

		if n := strings.Count(logs.String(), "\n"); n != step.logged {
			t.Errorf(
				"answer %v: %d log lines, want %d:\n%s",
				step.answer,
				n,
				step.logged,
				logs.String(),
			)
		}
	}

	if !strings.Contains(logs.String(), "udp: lookup of tablet.local:5000: working again") {
		t.Errorf("log %q", logs.String())
	}
}

// A name with several addresses, which may come in another order each
// time, keeps the one it had while the lookup still gives it.
func TestResolveKeepsAddress(t *testing.T) {
	t.Parallel()

	spec, err := Parse("tablet.local:5000", 49002)
	if err != nil {
		t.Fatal(err)
	}

	var answer []string

	r := spec.Resolver(testutil.Log(t))
	r.lookup = func(context.Context, string) ([]netip.Addr, error) {
		addrs := make([]netip.Addr, 0, len(answer))
		for _, a := range answer {
			addrs = append(addrs, netip.MustParseAddr(a))
		}

		return addrs, nil
	}

	for _, step := range []struct {
		answer []string
		want   string
	}{
		{[]string{"192.168.1.9", "192.168.1.10"}, "192.168.1.9:5000"},
		{[]string{"192.168.1.10", "192.168.1.9"}, "192.168.1.9:5000"},
		{[]string{"::1", "192.168.1.11", "192.168.1.10"}, "192.168.1.11:5000"},
		{[]string{"192.168.1.10", "::ffff:192.168.1.11"}, "192.168.1.11:5000"},
	} {
		answer = step.answer

		if got := r.resolveAll(t.Context(), true).String(); got != step.want {
			t.Errorf("answer %v: %s, want %s", step.answer, got, step.want)
		}
	}
}

// A Resolver that carries the addresses of the one before knows them for
// the host names both have, in resolveAll's order, until its own lookup.
func TestCarry(t *testing.T) {
	t.Parallel()

	parse := func(list string) *Resolver {
		t.Helper()

		spec, err := Parse(list, 49002)
		if err != nil {
			t.Fatal(err)
		}

		r := spec.Resolver(testutil.Log(t))
		r.lookup = func(_ context.Context, name string) ([]netip.Addr, error) {
			return []netip.Addr{netip.MustParseAddr(map[string]string{
				"tablet.local": "192.168.1.9", "phone.local": "192.168.1.10",
			}[name])}, nil
		}

		return r
	}

	old := parse("tablet.local,phone.local")
	if got := old.Known().String(); got != "" {
		t.Errorf("before a lookup: %s", got)
	}

	want := old.resolveAll(t.Context(), true).String()

	again := parse("tablet.local,phone.local")
	again.Carry(old)

	if got := again.Known().String(); got != want {
		t.Errorf("applied again: %s, want %s", got, want)
	}

	other := parse("10.0.0.1,phone.local,laptop.local")
	other.Carry(old)

	if got, want := other.Known().String(), "10.0.0.1:49002, 192.168.1.10:49002"; got != want {
		t.Errorf("changed: %s, want %s", got, want)
	}

	other.Carry(nil)
	other.Carry(other)
}

// Named tells the destinations the spec names, by address or host name,
// from those auto adds.
func TestNamed(t *testing.T) {
	t.Parallel()

	spec, err := Parse("auto,127.0.0.1,192.168.1.9,tablet.local,phone.local", 49002)
	if err != nil {
		t.Fatal(err)
	}

	r := spec.Resolver(testutil.Log(t))
	r.networks = func() ([]netip.Prefix, error, error) {
		return []netip.Prefix{netip.MustParsePrefix("192.168.1.0/24")}, nil, nil
	}
	tabletDown := false
	r.lookup = func(_ context.Context, name string) ([]netip.Addr, error) {
		if name == "phone.local" || tabletDown {
			return nil, errNoSuchHost
		}

		return []netip.Addr{netip.MustParseAddr("192.168.1.23")}, nil
	}

	all := r.resolveAll(t.Context(), true)
	if want := "127.0.0.1:49002, 192.168.1.9:49002, 192.168.1.23:49002, " +
		"192.168.1.255:49002"; all.String() != want {
		t.Fatalf("resolved %s, want %s", all, want)
	}

	want := "127.0.0.1:49002, 192.168.1.9:49002, 192.168.1.23:49002"
	if got := r.Named(all).String(); got != want {
		t.Errorf("named %s, want %s", got, want)
	}

	// A host name whose lookups fail keeps its address for keepFailed
	// lookups, and so counts as named.
	tabletDown = true

	for range keepFailed {
		if got := r.Named(r.resolveAll(t.Context(), true)).String(); got != want {
			t.Errorf("lookup failed: named %s, want %s", got, want)
		}
	}

	// Without the names, only auto's.
	auto, err := Parse("auto", 49002)
	if err != nil {
		t.Fatal(err)
	}

	if got := auto.Resolver(testutil.Log(t)).Named(all); len(got) != 0 {
		t.Errorf("auto alone named %s", got)
	}
}

// A host name without an address after keepFailed lookups is missing, from
// the next on, until it is found, as one dropped then is: Refresh sets the
// targets anew as that changes, also as they stay the same, and a
// Resolver that carries on knows it at once. A name given twice is told
// once, with its port unless auto's.
func TestMissing(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) { testMissing(t) })
}

func testMissing(t *testing.T) {
	t.Helper()

	spec, err := Parse("127.0.0.1,ipad.local,ipad.local,phone.local:4000", 49002)
	if err != nil {
		t.Fatal(err)
	}

	var sets []string

	start := time.Now()
	r := spec.Resolver(testutil.Log(t))
	r.lookup = func(_ context.Context, name string) ([]netip.Addr, error) {
		at := time.Since(start)

		switch {
		case name == "phone.local" && (at == 0 || at >= time.Minute):
			return []netip.Addr{netip.MustParseAddr("192.168.1.10")}, nil
		case name == "ipad.local" && at >= 70*time.Second:
			return []netip.Addr{netip.MustParseAddr("192.168.1.9")}, nil
		}

		return nil, errNoSuchHost
	}

	ctx, cancel := context.WithCancel(t.Context())
	done := make(chan struct{})

	go func() {
		defer close(done)

		r.Refresh(ctx, 10*time.Second, r.Known(), func(l []netip.AddrPort) {
			sets = append(sets, fmt.Sprintf("%v: %s; missing %s", time.Since(start),
				List(l).Format(49002), strings.Join(r.Missing(), ", ")))
		})
	}()

	time.Sleep(55 * time.Second)
	synctest.Wait()

	again := spec.Resolver(testutil.Log(t))
	again.Carry(r)

	if got := strings.Join(again.Missing(), ", "); got != "ipad.local, phone.local:4000" {
		t.Errorf("carried on: missing %s", got)
	}

	time.Sleep(30 * time.Second)
	synctest.Wait()
	cancel()
	<-done

	want := []string{
		"0s: 127.0.0.1, 192.168.1.10:4000; missing ",
		"30s: 127.0.0.1, 192.168.1.10:4000; missing ipad.local",
		"40s: 127.0.0.1; missing ipad.local, phone.local:4000",
		"1m0s: 127.0.0.1, 192.168.1.10:4000; missing ipad.local",
		"1m10s: 127.0.0.1, 192.168.1.9, 192.168.1.10:4000; missing ",
	}
	if !slices.Equal(sets, want) {
		t.Errorf("set\n%s\nwant\n%s", strings.Join(sets, "\n"), strings.Join(want, "\n"))
	}
}

// TestResolveCancelled checks that a lookup cut short by shutdown is not
// logged as a failure.
func TestResolveCancelled(t *testing.T) {
	t.Parallel()

	spec, err := Parse("tablet.local:5000", 49002)
	if err != nil {
		t.Fatal(err)
	}

	l, logs := testutil.Logger()
	s := spec.Resolver(l)
	s.lookup = func(ctx context.Context, _ string) ([]netip.Addr, error) { return nil, ctx.Err() }

	ctx, cancel := context.WithCancel(t.Context())
	cancel()

	if got := s.resolveAll(ctx, true); len(got) != 0 || logs.String() != "" {
		t.Errorf("resolve %v, log %q", got, logs.String())
	}
}

// Host names are looked up in parallel: two that take the whole timeout
// together take it once.
func TestResolveParallel(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		spec, err := Parse("a.local:1,b.local:2,192.0.2.1:3", 49002)
		if err != nil {
			t.Fatal(err)
		}

		r := spec.Resolver(testutil.Log(t))
		r.lookup = func(context.Context, string) ([]netip.Addr, error) {
			time.Sleep(lookupTimeout)

			return []netip.Addr{netip.MustParseAddr("192.0.2.9")}, nil
		}

		if got := r.Known().String(); got != "192.0.2.1:3" {
			t.Errorf("known before any lookup: %s", got)
		}

		start := time.Now()
		got := r.resolveAll(t.Context(), true)

		if d := time.Since(start); d != lookupTimeout {
			t.Errorf("two lookups took %v, want %v", d, lookupTimeout)
		}

		if got.String() != "192.0.2.1:3, 192.0.2.9:1, 192.0.2.9:2" {
			t.Errorf("resolve: %s", got)
		}
	})
}

// The real lookup, with a name every system resolves.
func TestLookupIPv4(t *testing.T) {
	t.Parallel()

	addrs, err := lookupIPv4(t.Context(), "localhost")
	if err != nil {
		t.Skipf("no localhost on this system: %v", err)
	}

	if !slices.ContainsFunc(addrs, func(a netip.Addr) bool { return a.Unmap().IsLoopback() }) {
		t.Errorf("localhost: %v", addrs)
	}
}

// auto broadcasts on Wi-Fi and Ethernet, not on loopback or tunnels.
func TestBroadcastAdapter(t *testing.T) {
	t.Parallel()

	const running = net.FlagUp | net.FlagRunning

	for _, tc := range []struct {
		flags net.Flags
		want  bool
	}{
		{running | net.FlagBroadcast, true},
		{running | net.FlagBroadcast | net.FlagMulticast, true},
		{net.FlagUp | net.FlagBroadcast, false}, // not running
		{running, false},                        // no broadcast
		{running | net.FlagBroadcast | net.FlagLoopback, false},
		{running | net.FlagBroadcast | net.FlagPointToPoint, false}, // a VPN
	} {
		if got := broadcastAdapter(tc.flags); got != tc.want {
			t.Errorf("broadcastAdapter(%v) = %v", tc.flags, got)
		}
	}
}

// A host name with only IPv6 addresses says so, not "not an IPv4 address",
// which is about literal addresses.
func TestResolveNoIPv4(t *testing.T) {
	t.Parallel()

	spec, err := Parse("tablet.local:5000", 49002)
	if err != nil {
		t.Fatal(err)
	}

	r := spec.Resolver(testutil.Log(t))
	r.lookup = func(context.Context, string) ([]netip.Addr, error) {
		return []netip.Addr{netip.MustParseAddr("fe80::1")}, nil
	}

	_, err = r.resolve(t.Context(), spec.hosts[0])
	if !errors.Is(err, errNoIPv4) {
		t.Errorf("resolve: %v", err)
	}
}

// Refresh sets the targets at once, for the host names Known leaves out,
// and then each time they change, checking every interval.
func TestRefresh(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		spec, err := Parse("127.0.0.1:1,tablet.local:2", 49002)
		if err != nil {
			t.Fatal(err)
		}

		calls := 0
		r := spec.Resolver(testutil.Log(t))
		r.lookup = func(context.Context, string) ([]netip.Addr, error) {
			calls++
			if calls < 3 {
				return nil, errNoSuchHost
			}

			return []netip.Addr{netip.MustParseAddr("127.0.0.2")}, nil
		}

		var sets []string

		ctx, cancel := context.WithCancel(t.Context())
		done := make(chan struct{})

		go func() {
			defer close(done)

			r.Refresh(ctx, time.Second, r.Known(), func(l []netip.AddrPort) {
				sets = append(sets, List(l).String())
			})
		}()

		time.Sleep(5*time.Second + time.Second/2)
		synctest.Wait()
		cancel()
		<-done

		// Once at the start, then every interval; one change.
		if calls != 6 || !slices.Equal(sets, []string{"127.0.0.1:1, 127.0.0.2:2"}) {
			t.Errorf("%d lookups, sets %q", calls, sets)
		}
	})
}

// A name alone that doesn't resolve leaves no target, as the log says.
func TestRefreshNoTarget(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		spec, err := Parse("tablet.local", 49002)
		if err != nil {
			t.Fatal(err)
		}

		l, logs := testutil.Logger()
		r := spec.Resolver(l)
		r.lookup = func(context.Context, string) ([]netip.Addr, error) { return nil, errNoSuchHost }

		ctx, cancel := context.WithCancel(t.Context())
		done := make(chan struct{})

		go func() {
			defer close(done)

			current := List{netip.MustParseAddrPort("192.0.2.1:49002")}
			r.Refresh(ctx, time.Second, current, func([]netip.AddrPort) {})
		}()

		synctest.Wait()
		cancel()
		<-done

		if !strings.Contains(logs.String(), "udp: no target resolves\n") {
			t.Errorf("log %q", logs.String())
		}
	})
}

// One failure to list the network adapters keeps auto's last networks: a
// second in a row drops them, until a list works again.
func TestAutoNetworksKept(t *testing.T) {
	t.Parallel()

	spec, err := Parse("auto", 49002)
	if err != nil {
		t.Fatal(err)
	}

	wifi := []netip.Prefix{netip.MustParsePrefix("192.168.1.0/24")}
	results := []error{nil, errNoInterfaces, nil, errNoInterfaces, errNoInterfaces, nil}

	l, logs := testutil.Logger()
	r := spec.Resolver(l)
	r.networks = func() ([]netip.Prefix, error, error) {
		err := results[0]
		results = results[1:]

		if err != nil {
			return nil, nil, err
		}

		return wifi, nil, nil
	}

	const both, local = "127.0.0.1:49002, 192.168.1.255:49002", "127.0.0.1:49002"

	for i, want := range []string{both, both, both, both, local, both} {
		if got := r.resolveAll(t.Context(), true).String(); got != want {
			t.Errorf("resolve %d: %s, want %s", i, got, want)
		}
	}

	if n := strings.Count(logs.String(), "udp: network interfaces: no interfaces"); n != 2 {
		t.Errorf("failure logged %d times, want 2: %q", n, logs)
	}
}

var errAccess = errors.New("access denied")

// An adapter whose addresses can't be read is left out, the others not,
// and the log says which, once while it stays so.
func TestNetworksSkipAdapter(t *testing.T) {
	t.Parallel()

	const running = net.FlagUp | net.FlagRunning | net.FlagBroadcast

	list := func() ([]net.Interface, error) {
		return []net.Interface{
			{Name: "Wi-Fi", Flags: running},
			{Name: "Ethernet", Flags: running},
			{Name: "Ethernet 2", Flags: running},
		}, nil
	}
	addrsOf := func(i *net.Interface) ([]net.Addr, error) {
		if i.Name == "Wi-Fi" {
			return []net.Addr{ipNet(t, "192.168.1.23/24")}, nil
		}

		return nil, errAccess
	}

	nets, skipped, err := networksOf(list, addrsOf)
	if err != nil || len(nets) != 1 || nets[0] != netip.MustParsePrefix("192.168.1.0/24") {
		t.Errorf("networks %v, %v", nets, err)
	}

	if skipped == nil || skipped.Error() != "Ethernet, Ethernet 2: access denied" ||
		!errors.Is(skipped, errAccess) {
		t.Errorf("skipped: %v", skipped)
	}

	spec, err := Parse("auto", 49002)
	if err != nil {
		t.Fatal(err)
	}

	l, logs := testutil.Logger()
	r := spec.Resolver(l)
	r.networks = func() ([]netip.Prefix, error, error) { return networksOf(list, addrsOf) }

	for range 3 {
		if got, want := r.Known().String(), "127.0.0.1:49002, 192.168.1.255:49002"; got != want {
			t.Errorf("targets %s, want %s", got, want)
		}
	}

	want := "udp: network adapters left out: Ethernet, Ethernet 2: access denied\n"
	if got := logs.String(); strings.Count(got, "\n") != 1 || !strings.HasSuffix(got, want) {
		t.Errorf("log %q, want one line %q", got, want)
	}
}

// After a refresh dropped a target, e.g. the broadcast of a Wi-Fi down
// for a moment, Refresh checks every fastRefresh, so that it is back
// within one, and every interval again after fastFor.
func TestRefreshFastAfterDrop(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		spec, err := Parse("auto", 49002)
		if err != nil {
			t.Fatal(err)
		}

		start := time.Now()
		calls := 0
		r := spec.Resolver(testutil.Log(t))
		r.networks = func() ([]netip.Prefix, error, error) {
			calls++

			// The Wi-Fi is down from 9 s to 13.5 s.
			if d := time.Since(start); d >= 9*time.Second && d < 13*time.Second+time.Second/2 {
				return nil, nil, nil
			}

			return []netip.Prefix{netip.MustParsePrefix("192.168.1.0/24")}, nil, nil
		}

		type set struct {
			to string
			at time.Duration
		}

		var sets []set

		ctx, cancel := context.WithCancel(t.Context())
		done := make(chan struct{})

		go func() {
			defer close(done)

			r.Refresh(ctx, 10*time.Second, r.Known(), func(l []netip.AddrPort) {
				sets = append(sets, set{at: time.Since(start), to: List(l).String()})
			})
		}()

		time.Sleep(time.Minute + time.Second/2)
		synctest.Wait()
		cancel()
		<-done

		want := []set{
			{at: 10 * time.Second, to: "127.0.0.1:49002"},
			{at: 14 * time.Second, to: "127.0.0.1:49002, 192.168.1.255:49002"},
		}
		if !slices.Equal(sets, want) {
			t.Errorf("sets %v, want %v", sets, want)
		}

		// Known's check, then every 10 s to 10 s, every second to 30 s
		// and every 10 s again to 60 s.
		if want := 1 + 2 + 20 + 3; calls != want {
			t.Errorf("%d checks, want %d", calls, want)
		}
	})
}

// The fast checks after a network went down for a moment look at auto's
// networks only: a host name whose lookups fail meanwhile keeps its
// address for keepFailed checks of the interval, not of seconds.
func TestRefreshFastKeepsHost(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		spec, err := Parse("auto,tablet.local:2", 49002)
		if err != nil {
			t.Fatal(err)
		}

		r := spec.Resolver(testutil.Log(t))
		start := time.Now()
		// The Wi-Fi gone for 2 s, mDNS slow for 20 s.
		within := func(from, to time.Duration) bool {
			return time.Since(start) >= from && time.Since(start) < to
		}
		r.networks = func() ([]netip.Prefix, error, error) {
			if within(10*time.Second, 12*time.Second) {
				return nil, nil, nil
			}

			return []netip.Prefix{netip.MustParsePrefix("192.168.1.0/24")}, nil, nil
		}
		r.lookup = func(context.Context, string) ([]netip.Addr, error) {
			if within(10*time.Second, 30*time.Second) {
				return nil, errNoSuchHost
			}

			return []netip.Addr{netip.MustParseAddr("192.168.1.7")}, nil
		}

		tablet := netip.MustParseAddrPort("192.168.1.7:2")
		ctx, cancel := context.WithCancel(t.Context())
		done := make(chan struct{})

		go func() {
			defer close(done)

			r.Refresh(ctx, 10*time.Second, r.Known(), func(l []netip.AddrPort) {
				if !slices.Contains(l, tablet) {
					t.Errorf("after %s: the tablet dropped: %s", time.Since(start), List(l))
				}
			})
		}()

		time.Sleep(60 * time.Second)
		synctest.Wait()
		cancel()
		<-done
	})
}

// A host name given twice, in any case, is looked up once: each failed
// lookup would count twice otherwise, and drop it early.
func TestParseDuplicateHosts(t *testing.T) {
	t.Parallel()

	spec, err := Parse("ipad.local,IPad.Local,ipad.local:4000,ipad.local", 49002)
	if err != nil {
		t.Fatal(err)
	}

	want := []hostPort{{name: "ipad.local", port: 49002}, {name: "ipad.local", port: 4000}}
	if !slices.Equal(spec.hosts, want) {
		t.Errorf("hosts %v, want %v", spec.hosts, want)
	}
}

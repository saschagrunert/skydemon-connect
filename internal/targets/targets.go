// Package targets turns the -udp option into UDP destinations. The keyword
// "auto" stands for this PC plus the broadcast address of every local
// network, so that tablets on the same Wi-Fi receive the feed too.
package targets

import (
	"cmp"
	"context"
	"encoding/binary"
	"errors"
	"fmt"
	"log"
	"maps"
	"net"
	"net/netip"
	"slices"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/report"
)

// Auto is the keyword for this PC plus every local network.
const Auto = "auto"

var (
	errSyntax   = errors.New("not host or host:port, e.g. 192.168.1.23:49002")
	errAutoPort = errors.New(`"auto" takes no port`)
	errNoHost   = errors.New("missing host")
	errBadHost  = errors.New("not an IPv4 address or a host name")
	errNoPort   = errors.New("port must be 1-65535")
	errNotIPv4  = errors.New("not an IPv4 address")
	errNoIPv4   = errors.New("has no IPv4 address")
	errNobodys  = errors.New(`no device's address: for this PC and its networks, give "auto"`)
)

// lookupTimeout bounds one host name lookup, so that a slow DNS server
// doesn't hold up the next network check.
const lookupTimeout = 2 * time.Second

// keepFailed is how many lookups of a host name in a row may fail before
// its last address is dropped: one slow answer, e.g. of mDNS for
// ipad.local, doesn't cut the tablet off until the next refresh.
const keepFailed = 3

// keepNetworksFailed is how many times in a row listing the network
// adapters may fail before auto's last networks are dropped: one failure,
// e.g. as an adapter comes or goes, doesn't stop the broadcasts.
const keepNetworksFailed = 1

// After a refresh that dropped a target, e.g. the broadcast of a Wi-Fi
// that went down for a moment, Refresh checks every fastRefresh for
// fastFor, so that it is back as soon as the network is.
const (
	fastRefresh = time.Second
	fastFor     = 20 * time.Second
)

// List is a list of UDP destinations.
type List []netip.AddrPort

// String lists the destinations for the log, e.g. "127.0.0.1:49002,
// 192.168.1.255:49002".
func (l List) String() string { return l.Format(0) }

// Format lists the destinations, leaving out the port where it is
// omitPort, e.g. "127.0.0.1, 192.168.1.23:4000" for the menu. With
// omitPort 0 every port is shown. An empty list is "".
func (l List) Format(omitPort uint16) string {
	s := make([]string, len(l))
	for i, a := range l {
		s[i] = a.String()
		if omitPort != 0 && a.Port() == omitPort {
			s[i] = a.Addr().String()
		}
	}

	return strings.Join(s, ", ")
}

// lookupFunc returns the addresses of a host name.
type lookupFunc func(ctx context.Context, host string) ([]netip.Addr, error)

// hostPort is a host name target.
type hostPort struct {
	name string
	port uint16
}

func (h hostPort) String() string {
	return net.JoinHostPort(h.name, strconv.Itoa(int(h.port)))
}

// Spec is a parsed -udp option. It doesn't change after Parse.
type Spec struct {
	// fixed are literal addresses. hosts are names, looked up on each
	// refresh, see Resolver.Refresh, so that a tablet that is off at
	// startup, or whose DHCP address changes, is followed.
	fixed List
	hosts []hostPort
	port  uint16
	auto  bool
}

// Parse parses a comma-separated list of host:port targets and the Auto
// keyword. Auto targets, and targets given without a port, use port. Host
// names are only checked for syntax here; a Resolver looks them up.
func Parse(list string, port uint16) (*Spec, error) {
	spec := &Spec{port: port}

	for t := range strings.SplitSeq(list, ",") {
		t = strings.TrimSpace(t)

		switch {
		case t == "":
		case strings.EqualFold(t, Auto):
			spec.auto = true
		case strings.HasPrefix(strings.ToLower(t), Auto+":"):
			return nil, fmt.Errorf("bad target %q: %w; it always uses %d", t, errAutoPort, port)
		default:
			err := spec.add(t)
			if err != nil {
				return nil, fmt.Errorf("bad target %q: %w", t, err)
			}
		}
	}

	return spec, nil
}

func lookupIPv4(ctx context.Context, host string) ([]netip.Addr, error) {
	ctx, cancel := context.WithTimeout(ctx, lookupTimeout)
	defer cancel()

	return net.DefaultResolver.LookupNetIP(ctx, "ip4", host)
}

// Empty reports whether the spec sends nowhere.
func (s *Spec) Empty() bool { return !s.auto && len(s.fixed) == 0 && len(s.hosts) == 0 }

// Dynamic reports whether the destinations depend on the network
// configuration or on name resolution.
func (s *Spec) Dynamic() bool { return s.auto || len(s.hosts) > 0 }

// Resolver turns a Spec into destinations, again and again as the network
// changes. It may be used concurrently.
type Resolver struct {
	spec   *Spec
	lookup lookupFunc
	log    *log.Logger
	// errs logs each host name's lookup failures once per change.
	errs *report.Reporter
	// last holds each host name's last address, for keepFailed failed
	// lookups, and how many failed, see Missing.
	last map[hostPort]lastGood
	// networks returns the local networks auto broadcasts to, see
	// localNetworks.
	networks func() (nets []netip.Prefix, skipped, err error)
	// warned holds the targets logged as inside one of them, so that each
	// is logged once.
	warned map[netip.AddrPort]bool
	// lastNets are the networks it returned last, for
	// keepNetworksFailed failures, counted in netsFailed.
	lastNets   []netip.Prefix
	netsFailed int
	mu         sync.Mutex
}

// lastGood is a host name's last address, the zero one for none, and how
// many lookups failed since, or since the first.
type lastGood struct {
	addr   netip.AddrPort
	failed int
}

// Resolver returns a Resolver for s that logs to l.
func (s *Spec) Resolver(l *log.Logger) *Resolver {
	return &Resolver{
		spec:     s,
		lookup:   lookupIPv4,
		log:      l,
		errs:     report.New(l),
		last:     map[hostPort]lastGood{},
		networks: localNetworks,
		warned:   map[netip.AddrPort]bool{},
	}
}

// Known returns the destinations that need no name lookup: the literal
// addresses, the host names' addresses already looked up, see Carry, and
// auto's. With them the feed starts at once; Refresh adds the other host
// names later.
func (r *Resolver) Known() List {
	out := slices.Clone(r.spec.fixed)

	r.mu.Lock()
	for _, h := range r.spec.hosts {
		if a := r.last[h].addr; a.IsValid() {
			out = append(out, a)
		}
	}
	r.mu.Unlock()

	auto, nets := r.auto()
	r.warnInside(out, nets)

	return dedupe(append(out, auto...))
}

// Named returns the destinations in l that the spec names, by address or
// by a host name whose address it last looked up: not those only auto
// adds, 127.0.0.1 and the local networks' broadcasts.
func (r *Resolver) Named(l List) List {
	r.mu.Lock()
	defer r.mu.Unlock()

	return slices.DeleteFunc(slices.Clone(l), func(a netip.AddrPort) bool {
		return !slices.Contains(r.spec.fixed, a) && !slices.ContainsFunc(r.spec.hosts,
			func(h hostPort) bool {
				last, ok := r.last[h]

				return ok && last.addr == a
			})
	})
}

// Missing returns the host names without an address after more than
// keepFailed lookups in a row, one more than drops an address: so a slow
// first lookup, or a network still starting, isn't told. Each is without
// the port where that is auto's.
func (r *Resolver) Missing() []string {
	r.mu.Lock()
	defer r.mu.Unlock()

	var out []string

	for _, h := range r.spec.hosts {
		if r.last[h].failed <= keepFailed {
			continue
		}

		name := h.String()
		if h.port == r.spec.port {
			name = h.name
		}

		if !slices.Contains(out, name) {
			out = append(out, name)
		}
	}

	return out
}

// Carry takes the addresses that from, the Resolver used before, looked
// up for the host names r has too, or that it found none, see Missing, as
// if r had: a setting applied again, or changed in another target, keeps
// sending to them until r's first lookup, rather than drop them until
// then.
func (r *Resolver) Carry(from *Resolver) {
	if from == nil || from == r {
		return
	}

	from.mu.Lock()
	last := maps.Clone(from.last)
	from.mu.Unlock()

	r.mu.Lock()
	defer r.mu.Unlock()

	for _, h := range r.spec.hosts {
		if l, ok := last[h]; ok {
			r.last[h] = l
		}
	}
}

// Refresh calls set with the destinations for the current network
// configuration at once, see resolveAll, for the host names
// that Known leaves out, and then each time it changes from current, or
// Missing does, checking every interval, until ctx is done. After a change
// that dropped a target it checks every fastRefresh for fastFor, see
// there.
func (r *Resolver) Refresh(
	ctx context.Context,
	every time.Duration,
	current List,
	set func([]netip.AddrPort),
) {
	period, fast := every, min(every, fastRefresh)
	tick := time.NewTicker(period)

	defer tick.Stop()

	// The host names are looked up every interval, also while the fast
	// checks look at auto's networks every fastRefresh; half of that is
	// slack, as a tick comes a little less than an interval after the
	// lookup before.
	var fastUntil, lookedUp time.Time

	missing := r.Missing()

	for {
		lookup := time.Since(lookedUp) >= every-fastRefresh/2
		if lookup {
			lookedUp = time.Now()
		}

		next := r.resolveAll(ctx, lookup)
		if ctx.Err() != nil {
			return // shutting down: lookups were cut short
		}

		if r.changed(current, next) {
			fastUntil = time.Now().Add(fastFor)
		}

		now := r.Missing()
		if !slices.Equal(next, current) || !slices.Equal(now, missing) {
			set(next)

			current, missing = next, now
		}

		if want := periodAt(time.Now(), fastUntil, fast, every); want != period {
			period = want
			tick.Reset(period)
		}

		select {
		case <-ctx.Done():
			return
		case <-tick.C:
		}
	}
}

// periodAt is how often Refresh checks at now: fast until fastUntil, else
// every.
func periodAt(now, fastUntil time.Time, fast, every time.Duration) time.Duration {
	if now.Before(fastUntil) {
		return fast
	}

	return every
}

// resolveAll returns the destinations for the current network
// configuration, with the host names looked up in parallel, each within
// lookupTimeout; one that doesn't resolve keeps its last address for
// keepFailed lookups, and is then left out until it resolves again. A
// lookup cut short by ctx is not logged: that is a shutdown, not a
// failure. Without lookup, the host names are at the addresses they had
// last, which a failed lookup doesn't
// count against: see Refresh's fast checks, which are for auto's
// networks, and would otherwise use up keepFailed in seconds.
func (r *Resolver) resolveAll(ctx context.Context, lookup bool) List {
	s := r.spec
	// An invalid (zero) address stands for a name that didn't resolve.
	found := make([]netip.AddrPort, len(s.hosts))

	var wg sync.WaitGroup

	for i, h := range s.hosts {
		if !lookup {
			found[i] = r.lastOf(h)

			continue
		}

		wg.Go(func() {
			a, err := r.resolve(ctx, h)
			if ctx.Err() == nil {
				r.errs.Report("udp: lookup of "+h.String(), err)
				found[i] = r.remember(h, a, err)
			}
		})
	}

	wg.Wait()

	out := slices.Clone(s.fixed)

	for _, a := range found {
		if a.IsValid() {
			out = append(out, a)
		}
	}

	auto, nets := r.auto()
	r.warnInside(out, nets)

	return dedupe(append(out, auto...))
}

// changed logs the targets next, where current changes to them, and
// reports whether one of current was dropped.
func (r *Resolver) changed(current, next List) bool {
	switch {
	case slices.Equal(next, current):
		return false
	case len(next) == 0:
		r.log.Printf("udp: no target resolves")
	default:
		r.log.Printf("udp: sending to %s", next)
	}

	return slices.ContainsFunc(current, func(a netip.AddrPort) bool {
		return !slices.Contains(next, a)
	})
}

// warnInside logs, once each, the targets on auto's port in one of nets,
// auto's networks: the device there gets every position twice, also as a
// broadcast, which may come late, so that the aircraft jumps back.
func (r *Resolver) warnInside(targets List, nets []netip.Prefix) {
	r.mu.Lock()
	defer r.mu.Unlock()

	for _, t := range targets {
		i := slices.IndexFunc(nets, func(p netip.Prefix) bool {
			return p.Contains(t.Addr()) && t.Addr() != broadcast(p)
		})
		if i < 0 || t.Port() != r.spec.port || r.warned[t] {
			continue
		}

		r.warned[t] = true
		r.log.Printf("udp: warning: %s also gets auto's broadcasts to %s, so every position "+
			"twice; leave it out, or auto, see docs\\reference.md (section Sending to a tablet)",
			t, nets[i])
	}
}

// lastOf is h's last address while it is kept, else the zero one.
func (r *Resolver) lastOf(h hostPort) netip.AddrPort {
	r.mu.Lock()
	defer r.mu.Unlock()

	return r.last[h].addr
}

// remember returns the address to use for h after a lookup that gave a,
// or err: a, or after a failure the last address while it is kept.
func (r *Resolver) remember(h hostPort, a netip.AddrPort, err error) netip.AddrPort {
	r.mu.Lock()
	defer r.mu.Unlock()

	if err == nil {
		r.last[h] = lastGood{addr: a, failed: 0}

		return a
	}

	prev := r.last[h]
	if prev.failed >= keepFailed {
		prev.addr = netip.AddrPort{}
	}

	prev.failed = min(prev.failed, keepFailed) + 1
	r.last[h] = prev

	return prev.addr
}

// auto returns this PC and the local networks' broadcast addresses, and
// the networks, if the spec has auto.
func (r *Resolver) auto() (List, []netip.Prefix) {
	s := r.spec
	if !s.auto {
		return nil, nil
	}

	out := List{netip.AddrPortFrom(netip.AddrFrom4([4]byte{127, 0, 0, 1}), s.port)}

	nets, skipped, err := r.networks()
	r.errs.Report("udp: network interfaces", err)
	r.errs.Report("udp: network adapters left out", skipped)

	nets = r.keepNetworks(nets, err)

	for _, p := range nets {
		out = append(out, netip.AddrPortFrom(broadcast(p), s.port))
	}

	return out, nets
}

// keepNetworks returns the networks to use after listing them gave nets,
// or err: nets, or after a failure the last ones, while they are kept, see
// keepNetworksFailed.
func (r *Resolver) keepNetworks(nets []netip.Prefix, err error) []netip.Prefix {
	r.mu.Lock()
	defer r.mu.Unlock()

	if err == nil {
		r.lastNets, r.netsFailed = nets, 0

		return nets
	}

	r.netsFailed++
	if r.netsFailed > keepNetworksFailed {
		r.lastNets = nil
	}

	return r.lastNets
}

func dedupe(l List) List {
	seen := map[netip.AddrPort]bool{}

	return slices.DeleteFunc(l, func(a netip.AddrPort) bool {
		if seen[a] {
			return true
		}

		seen[a] = true

		return false
	})
}

// localNetworks returns every active IPv4 network on a broadcast adapter,
// see broadcastAdapter, that has a broadcast address, see subnets. Their
// subnet broadcasts are used instead of 255.255.255.255, which Windows
// sends out of one adapter only: with VPN or Hyper-V adapters, often not
// the Wi-Fi. skipped says which adapters were left out as their addresses
// couldn't be read, err why none could be listed.
func localNetworks() ([]netip.Prefix, error, error) {
	return networksOf(net.Interfaces, (*net.Interface).Addrs)
}

// networksOf is localNetworks with the adapters from list, and their
// addresses from addrsOf.
func networksOf(
	list func() ([]net.Interface, error),
	addrsOf func(*net.Interface) ([]net.Addr, error),
) ([]netip.Prefix, error, error) {
	ifaces, err := list()
	if err != nil {
		return nil, nil, err
	}

	var (
		addrs   []net.Addr
		names   []string
		first   error
		skipped error
	)

	for i := range ifaces {
		if !broadcastAdapter(ifaces[i].Flags) {
			continue
		}

		a, err := addrsOf(&ifaces[i])
		if err != nil {
			names = append(names, ifaces[i].Name)
			first = cmp.Or(first, err)

			continue
		}

		addrs = append(addrs, a...)
	}

	if first != nil {
		skipped = fmt.Errorf("%s: %w", strings.Join(names, ", "), first)
	}

	return subnets(addrs), skipped, nil
}

// broadcastAdapter reports whether an adapter's networks get auto's
// broadcasts: one that is up, running and can broadcast, and not loopback
// or a point-to-point link, as VPN and other tunnels are, which would send
// the position into a company or provider network.
func broadcastAdapter(flags net.Flags) bool {
	const want = net.FlagUp | net.FlagRunning | net.FlagBroadcast

	return flags&want == want && flags&(net.FlagLoopback|net.FlagPointToPoint) == 0
}

// subnets returns the IPv4 networks in addrs, masked, skipping link-local
// networks and those too small to have a broadcast address (/31 and /32).
func subnets(addrs []net.Addr) []netip.Prefix {
	const maxBits = 30

	var out []netip.Prefix

	for _, a := range addrs {
		p, ok := ipv4Prefix(a)
		if !ok || p.Bits() > maxBits || p.Addr().IsLinkLocalUnicast() || p.Addr().IsLoopback() {
			continue
		}

		out = append(out, p.Masked())
	}

	return out
}

// broadcast returns the directed broadcast address of the IPv4 network p.
func broadcast(p netip.Prefix) netip.Addr {
	b := p.Addr().As4()
	binary.BigEndian.PutUint32(b[:], binary.BigEndian.Uint32(b[:])|^uint32(0)>>p.Bits())

	return netip.AddrFrom4(b)
}

// ipv4Prefix returns the IPv4 network of an interface address. Windows
// reports IPv4 networks with a 4-byte mask, other systems may use 16
// bytes, whose size then counts the 96 leading IPv6 bits too.
func ipv4Prefix(a net.Addr) (netip.Prefix, bool) {
	const ipv4Bits, ipv6Bits = 32, 128

	n, ok := a.(*net.IPNet)
	if !ok {
		return netip.Prefix{}, false
	}

	ip, ok := netip.AddrFromSlice(n.IP)
	if !ok {
		return netip.Prefix{}, false
	}

	ones, bits := n.Mask.Size()
	if bits == ipv6Bits {
		ones, bits = ones-(ipv6Bits-ipv4Bits), ipv4Bits
	}

	ip = ip.Unmap()
	if !ip.Is4() || bits != ipv4Bits || ones < 0 {
		return netip.Prefix{}, false
	}

	return netip.PrefixFrom(ip, ones), true
}

// Describe explains a spec for the log, e.g. "auto (this PC + local
// networks, port 49002)".
func (s *Spec) Describe() string {
	parts := make([]string, 0, len(s.fixed)+len(s.hosts)+1)
	if s.auto {
		parts = append(parts, "auto (this PC + local networks, port "+
			strconv.Itoa(int(s.port))+")")
	}

	for _, a := range s.fixed {
		parts = append(parts, a.String())
	}

	for _, h := range s.hosts {
		parts = append(parts, h.String())
	}

	return strings.Join(parts, ", ")
}

// add adds one host:port target, or a host without a port, which gets
// the spec's.
func (s *Spec) add(target string) error {
	host, port, err := s.split(target)
	if err != nil {
		return err
	}

	if host == "" {
		return errNoHost
	}

	ip, isIP := parseIP(host)
	if !isIP && !isHostName(host) {
		return errBadHost
	}

	if !isIP {
		s.addHost(hostPort{name: host, port: port})

		return nil
	}

	switch ip = ip.Unmap(); {
	case !ip.Is4():
		return errNotIPv4
	case ip.IsUnspecified():
		return errNobodys
	}

	s.fixed = append(s.fixed, netip.AddrPortFrom(ip, port))

	return nil
}

// split is target's host and port, the spec's for one without.
func (s *Spec) split(target string) (string, uint16, error) {
	if !strings.Contains(target, ":") {
		return target, s.port, nil
	}

	host, portText, err := net.SplitHostPort(target)
	if err != nil {
		return "", 0, errSyntax
	}

	port, err := strconv.ParseUint(portText, 10, 16)
	if err != nil || port == 0 {
		return "", 0, errNoPort
	}

	return host, uint16(port), nil
}

// addHost adds hp to the names to look up, unless it is there already, in
// any case: a name given twice would count each failed lookup twice, see
// Resolver.Refresh, and be dropped early.
func (s *Spec) addHost(hp hostPort) {
	if !slices.ContainsFunc(s.hosts, func(h hostPort) bool {
		return h.port == hp.port && strings.EqualFold(h.name, hp.name)
	}) {
		s.hosts = append(s.hosts, hp)
	}
}

// isHostName reports whether host is a syntactically valid DNS name that
// can't be taken for a mistyped IPv4 address, such as 192.168.1.300: its
// labels are letters, digits, underscores, as Windows takes in a PC's name,
// and inner hyphens, and the last one is not all digits.
func isHostName(host string) bool {
	const maxLen = 253

	labels := strings.Split(strings.TrimSuffix(host, "."), ".")
	if len(host) > maxLen || allDigits(labels[len(labels)-1]) {
		return false
	}

	return !slices.ContainsFunc(labels, func(l string) bool { return !isLabel(l) })
}

// isLabel reports whether l is a valid DNS label.
func isLabel(l string) bool {
	const maxLabel = 63

	if l == "" || len(l) > maxLabel || l[0] == '-' || l[len(l)-1] == '-' {
		return false
	}

	return !strings.ContainsFunc(l, func(r rune) bool { return !isLabelRune(r) })
}

func isLabelRune(r rune) bool {
	return r == '-' || r == '_' || '0' <= r && r <= '9' ||
		'a' <= r && r <= 'z' || 'A' <= r && r <= 'Z'
}

func allDigits(s string) bool {
	return !strings.ContainsFunc(s, func(r rune) bool { return r < '0' || r > '9' })
}

// parseIP parses an IP address literal. Anything else is a host name, not
// an error, which is why this reports a bool.
func parseIP(host string) (netip.Addr, bool) {
	ip, err := netip.ParseAddr(host)

	return ip, err == nil
}

// resolve returns an IPv4 address of a host name target: the last one
// while the lookup still gives it, as a name with several may give them
// in another order each time, else the first.
func (r *Resolver) resolve(ctx context.Context, h hostPort) (netip.AddrPort, error) {
	addrs, err := r.lookup(ctx, h.name)
	if err != nil {
		return netip.AddrPort{}, err
	}

	r.mu.Lock()
	prev := r.last[h].addr
	r.mu.Unlock()

	first := netip.AddrPort{}

	for _, a := range addrs {
		a = a.Unmap()
		if !a.Is4() {
			continue
		}

		addr := netip.AddrPortFrom(a, h.port)
		if addr == prev {
			return addr, nil
		}

		if !first.IsValid() {
			first = addr
		}
	}

	if !first.IsValid() {
		return netip.AddrPort{}, errNoIPv4
	}

	return first, nil
}

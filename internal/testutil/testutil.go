// Package testutil holds helpers shared by the tests of several packages.
package testutil

import (
	"bytes"
	"context"
	"log"
	"net"
	"net/netip"
	"sync"
	"testing"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/position"
)

// Buffer is a bytes.Buffer that is safe for concurrent use, e.g. as the log
// output while background goroutines log.
type Buffer struct {
	b  bytes.Buffer
	mu sync.Mutex
}

// Write appends p.
func (b *Buffer) Write(p []byte) (int, error) {
	b.mu.Lock()
	defer b.mu.Unlock()

	return b.b.Write(p)
}

// String returns what was written so far.
func (b *Buffer) String() string {
	b.mu.Lock()
	defer b.mu.Unlock()

	return b.b.String()
}

// Logger returns a logger without prefix or flags and the Buffer it writes
// to, for tests that check what was logged.
func Logger() (*log.Logger, *Buffer) {
	var out Buffer

	return log.New(&out, "", 0), &out
}

// Log returns a logger that writes to the test's output, shown when the
// test fails or with -v. A write once the test ended panics: the test waits
// for each goroutine that logs to it.
func Log(tb testing.TB) *log.Logger {
	tb.Helper()

	return log.New(tb.Output(), "", 0)
}

// ListenUDP listens on a free loopback UDP port until the test ends.
func ListenUDP(tb testing.TB) *net.UDPConn {
	tb.Helper()

	loopback := net.UDPAddrFromAddrPort(netip.MustParseAddrPort("127.0.0.1:0"))

	conn, err := net.ListenUDP("udp4", loopback)
	if err != nil {
		tb.Fatal(err)
	}

	tb.Cleanup(func() { _ = conn.Close() })

	return conn
}

// waitEvery is how often WaitFor asks, waitMost for how long: a busy Windows
// runner once took over 5 seconds to install the plugin.
const (
	waitEvery = 5 * time.Millisecond
	waitMost  = 30 * time.Second
)

// WaitFor reports whether cond, which is to hold sooner or later, does within
// waitMost, asking it every waitEvery.
func WaitFor(cond func() bool) bool {
	for deadline := time.Now().Add(waitMost); !cond(); {
		if time.Now().After(deadline) {
			return false
		}

		time.Sleep(waitEvery)
	}

	return true
}

// MetresNorth is m metres along a meridian, in degrees of latitude, on
// position's earth.
func MetresNorth(m float64) float64 { return m / position.DistanceM(0, 0, 1, 0) }

// Resolved is the destinations refresh, a targets.Resolver's Refresh,
// sets first, with the host names looked up, as the list type it takes:
// targets imports testutil in its own tests, so testutil can't import it.
//
//nolint:ireturn // L is the caller's list type, targets.List.
func Resolved[L ~[]netip.AddrPort](
	tb testing.TB,
	refresh func(ctx context.Context, every time.Duration, current L, set func([]netip.AddrPort)),
) L {
	tb.Helper()

	ctx, cancel := context.WithCancel(tb.Context())
	defer cancel()

	var got L

	// An invalid address, which no destination is, so that the first
	// result differs and is set.
	refresh(ctx, time.Hour, L{{}}, func(l []netip.AddrPort) {
		got = l

		cancel()
	})

	return got
}

// maxReasonLine is how many characters one line of the MFD shows.
const maxReasonLine = 75

// ReasonLine is the length of the line the route plugins show of reason,
// why there is no route, after "SkyDemonConnect: ", and whether it fits
// one line of the MFD.
func ReasonLine(reason string) (int, bool) {
	n := len("SkyDemonConnect: " + reason)

	return n, n <= maxReasonLine
}

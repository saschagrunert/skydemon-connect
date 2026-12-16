package feed

import (
	"context"
	"errors"
	"fmt"
	"io"
	"log"
	"math"
	"net/netip"
	"slices"
	"strconv"
	"strings"
	"sync"
	"testing"
	"testing/synctest"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/gdl90"
	"github.com/saschagrunert/skydemon-connect/internal/position"
	"github.com/saschagrunert/skydemon-connect/internal/report"
	"github.com/saschagrunert/skydemon-connect/internal/serial"
	"github.com/saschagrunert/skydemon-connect/internal/testutil"
)

var errBoom = errors.New("boom")

// target returns the test destination 192.0.2.n:49002.
func target(n byte) netip.AddrPort {
	return netip.AddrPortFrom(netip.AddrFrom4([4]byte{192, 0, 2, n}), 49002)
}

// moved returns s a little further north.
func moved(s position.Sample) position.Sample {
	s.Lat += 0.0001

	return s
}

// flying returns a position in flight.
func flying() position.Sample {
	return position.Sample{Lat: 51, Lon: 12, GSKnots: 100, VSFpm: 500}
}

type packet struct {
	msg string
	to  netip.AddrPort
}

// fakeUDP records datagrams and fails those to the addresses in fail.
type fakeUDP struct {
	fail map[netip.AddrPort]bool
	got  []packet
	mu   sync.Mutex
}

func (u *fakeUDP) WriteToUDPAddrPort(b []byte, a netip.AddrPort) (int, error) {
	u.mu.Lock()
	defer u.mu.Unlock()

	if u.fail[a] {
		return 0, errBoom
	}

	u.got = append(u.got, packet{to: a, msg: string(b)})

	return len(b), nil
}

func (u *fakeUDP) setFail(fail ...netip.AddrPort) {
	u.mu.Lock()
	defer u.mu.Unlock()

	u.fail = map[netip.AddrPort]bool{}
	for _, a := range fail {
		u.fail[a] = true
	}
}

// kinds returns the message types sent to dest, in order.
func (u *fakeUDP) kinds(dest netip.AddrPort) []string {
	u.mu.Lock()
	defer u.mu.Unlock()

	var kinds []string

	for _, p := range u.got {
		if p.to == dest {
			kinds = append(kinds, p.msg[:4])
		}
	}

	return kinds
}

// serialWriter records the NMEA written to it and fails while err is set.
// With block set, each write waits until release is closed.
type serialWriter struct {
	err     error
	release chan struct{}
	writes  []string
	mu      sync.Mutex
	block   bool
}

func (w *serialWriter) Write(p []byte) (int, error) {
	if w.block {
		<-w.release
	}

	w.mu.Lock()
	defer w.mu.Unlock()

	if w.err != nil {
		return 0, w.err
	}

	w.writes = append(w.writes, string(p))

	return len(p), nil
}

func (w *serialWriter) setErr(err error) {
	w.mu.Lock()
	w.err = err
	w.mu.Unlock()
}

func (w *serialWriter) written() []string {
	w.mu.Lock()
	defer w.mu.Unlock()

	return slices.Clone(w.writes)
}

func newFeed(out Outputs) (*Feed, *testutil.Buffer) {
	l, logs := testutil.Logger()

	return New(out, l), logs
}

// failureLogs is what logs holds but the lines on where GDL90 goes, see
// tellGDL90Locked.
func failureLogs(logs *testutil.Buffer) string {
	var b strings.Builder

	for line := range strings.Lines(logs.String()) {
		if !strings.HasPrefix(line, "gdl90: ") {
			b.WriteString(line)
		}
	}

	return b.String()
}

// sendNow sends a fix of the current generation, as Run does.
func sendNow(f *Feed, s position.Sample) {
	f.mu.Lock()
	gen := f.gen
	f.mu.Unlock()

	f.send(fix{sample: s, at: time.Now(), gen: gen})
}

// sendSettled sends s, and again once outputSettle has passed, so that a
// failure or a recovery counts. It runs in a synctest bubble.
func sendSettled(f *Feed, s position.Sample) {
	sendNow(f, s)
	time.Sleep(outputSettle)
	sendNow(f, s)
}

func TestSendUDP(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		u := &fakeUDP{}
		u.setFail(target(2))

		f, logs := newFeed(Outputs{UDP: u, Name: "T"})
		f.SetTargets([]netip.AddrPort{target(1), target(2), target(3)}, nil)
		sendSettled(f, flying())
		sendNow(f, flying())

		want := []string{"XGPS", "XATT", "XGPS", "XATT", "XGPS", "XATT"}
		for _, to := range []netip.AddrPort{target(1), target(3)} {
			if got := u.kinds(to); !slices.Equal(got, want) {
				t.Errorf("to %v: got %v, want %v", to, got, want)
			}
		}

		if got := u.kinds(target(2)); len(got) != 0 {
			t.Errorf("failing target: %v", got)
		}

		if n := strings.Count(logs.String(), "feed: udp 192.0.2.2:49002: boom"); n != 1 {
			t.Errorf("failure logged %d times, want 1: %q", n, logs)
		}
	})

	u := &fakeUDP{}
	f, _ := newFeed(Outputs{UDP: u, Name: "T", NoAttitude: true})
	f.SetTargets([]netip.AddrPort{target(1)}, nil)
	sendNow(f, flying())

	if got := u.kinds(target(1)); !slices.Equal(got, []string{"XGPS"}) {
		t.Errorf("NoAttitude: got %v", got)
	}
}

// discardUDP takes every datagram, keeping none.
type discardUDP struct{}

func (discardUDP) WriteToUDPAddrPort(b []byte, _ netip.AddrPort) (int, error) { return len(b), nil }

// Sending a position, 30 times a second, allocates nothing once the
// buffer has grown, however many targets.
//
//nolint:paralleltest // AllocsPerRun panics in a parallel test
func TestSendUDPAllocatesNothing(t *testing.T) {
	f, _ := newFeed(Outputs{UDP: discardUDP{}, Name: "MSFS"})
	f.SetTargets([]netip.AddrPort{target(1), target(2), target(3)}, nil)
	f.sendUDP(flying())

	if n := testing.AllocsPerRun(100, func() { f.sendUDP(flying()) }); n != 0 {
		t.Errorf("%v allocations a send, want 0", n)
	}
}

// Deciding what to send, 30 times a second, allocates nothing, also while
// an output fails: only Status asks whether one does.
//
//nolint:paralleltest // AllocsPerRun panics in a parallel test
func TestToSendAllocatesNothing(t *testing.T) {
	u := &fakeUDP{}
	u.setFail(target(1), target(2))

	f, _ := newFeed(Outputs{UDP: u, Name: "T"})
	f.errs = report.New(testutil.Log(t))
	f.SetTargets([]netip.AddrPort{local(), target(1), target(2)}, []netip.AddrPort{target(1)})
	f.SetLive(true)
	f.Update(flying())
	f.sendUDP(flying())

	if st := f.Status(); st.Kind != Failed {
		t.Fatalf("status %+v, want Failed", st)
	}

	n := testing.AllocsPerRun(100, func() {
		f.mu.Lock()
		f.toSendLocked(time.Now())
		f.mu.Unlock()
	})
	if n != 0 {
		t.Errorf("%v allocations a send, want 0", n)
	}
}

// local returns this PC, which auto and Send to a tablet send to.
func local() netip.AddrPort { return netip.MustParseAddrPort("127.0.0.1:49002") }

// TestUDPFailures checks when failing UDP sends make the feed Failed: when
// no target gets the position, or no target the user named but loopback,
// which takes a send always. auto's targets, those not named, don't count
// alone, nor are they named in the error, which stays the same while they
// fail or work again.
func TestUDPFailures(t *testing.T) {
	t.Parallel()

	l := func(a ...netip.AddrPort) []netip.AddrPort { return a }
	tablet := l(local(), target(1))

	for _, tc := range []struct {
		name                 string
		targets, named, fail []netip.AddrPort
		serial               bool
		want                 Kind
		err                  string
	}{
		{"all work", l(target(1), target(2)), nil, nil, false, Sending, ""},
		{"one of two fails", l(target(1), target(2)), nil, l(target(2)), false, Sending, ""},
		{"all fail", l(target(1), target(2)), nil, l(target(1), target(2)), false, Failed, udpFailsText},
		{
			"named fail, and an auto broadcast",
			l(local(), target(1), target(2), target(3)), l(local(), target(1), target(2)),
			l(target(1), target(2), target(3)),
			false,
			Failed, "UDP: sending to 192.0.2.1, 192.0.2.2 fails, see the log",
		},
		{
			"named fail, and this PC",
			tablet, tablet, tablet,
			false,
			Failed, "UDP: sending to 192.0.2.1 fails, see the log",
		},
		{"auto: this PC works, its network fails", tablet, nil, l(target(1)), false, Sending, ""},
		{
			"this PC works, the tablet fails",
			tablet, tablet, l(target(1)),
			false,
			Failed, "UDP: sending to 192.0.2.1 fails, see the log",
		},
		{"this PC fails, the tablet works", tablet, tablet, l(local()), false, Sending, ""},
		{"one of two named fails", l(target(1), target(2)), l(target(1), target(2)), l(target(2)), false, Sending, ""},
		{
			"the tablet fails, auto's network works",
			l(local(), target(1), target(2)), l(target(1)), l(target(1)),
			false,
			Failed, "UDP: sending to 192.0.2.1 fails, see the log",
		},
		{"only this PC", l(local()), l(local()), nil, false, Sending, ""},
		{"only this PC, failing", l(local()), l(local()), l(local()), false, Failed, udpFailsText},
		{"no target", nil, nil, nil, false, Failed, noTargetsText},
		{"no target, but serial", nil, nil, nil, true, Sending, ""},
	} {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()

			u := &fakeUDP{}
			u.setFail(tc.fail...)

			out := Outputs{UDP: u, Name: "T"}
			if tc.serial {
				out.Serial = &serialWriter{}
			}

			synctest.Test(t, func(t *testing.T) {
				f, _ := newFeed(out)
				f.SetTargets(tc.targets, tc.named)
				f.SetLive(true)
				f.Update(flying())
				sendSettled(f, flying())

				if st := f.Status(); st.Kind != tc.want || st.Err != tc.err {
					t.Errorf("status %v %q, want %v %q", st.Kind, st.Err, tc.want, tc.err)
				}

				if got := f.FailingTargets(); !slices.Equal(got, tc.fail) {
					t.Errorf("failing %v, want %v", got, tc.fail)
				}
			})
		})
	}
}

// Each outage is logged: one with no target left, and one of a target that
// was replaced and came back.
func TestUDPOutagesLoggedEachTime(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) { testUDPOutagesLoggedEachTime(t) })
}

func testUDPOutagesLoggedEachTime(t *testing.T) {
	t.Helper()

	u := &fakeUDP{}
	f, logs := newFeed(Outputs{UDP: u, Name: "T"})
	f.SetLive(true)
	f.Update(flying())

	for _, step := range []struct {
		targets []netip.AddrPort
		fail    bool
	}{
		{nil, false},                         // the tablet is gone
		{[]netip.AddrPort{target(1)}, false}, // back
		{nil, false},                         // gone again
		{[]netip.AddrPort{target(1)}, true},  // back, but failing
		{[]netip.AddrPort{target(2)}, false}, // replaced
		{[]netip.AddrPort{target(1)}, true},  // back, failing the same way
	} {
		if step.fail {
			u.setFail(step.targets...)
		}

		f.SetTargets(step.targets, nil)
		sendSettled(f, flying())
	}

	out := logs.String()
	if n := strings.Count(out, "feed: udp: no target resolves"); n != 2 {
		t.Errorf("%d no-target messages, want 2:\n%s", n, out)
	}

	if n := strings.Count(out, "feed: udp "+target(1).String()+": boom"); n != 2 {
		t.Errorf("%d failures of the returning target, want 2:\n%s", n, out)
	}
}

func TestUDPRecovers(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		u := &fakeUDP{}
		u.setFail(target(1))

		f, logs := newFeed(Outputs{UDP: u, Name: "T"})
		f.SetTargets([]netip.AddrPort{target(1)}, nil)
		f.SetLive(true)
		f.Update(flying())
		sendSettled(f, flying())

		if f.Status().Kind != Failed {
			t.Fatal("the only target fails: not Failed")
		}

		u.setFail()
		sendSettled(f, flying())

		if st := f.Status(); st.Kind != Sending {
			t.Errorf("after recovering: %+v", st)
		}

		if !strings.Contains(logs.String(), "feed: udp 192.0.2.1:49002: working again") {
			t.Errorf("log %q", logs)
		}
	})
}

// A target that fails every other send, faster than outputSettle, neither
// logs on every flip nor makes the feed Failed.
func TestUDPFlappingSettles(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		u := &fakeUDP{}
		f, logs := newFeed(Outputs{UDP: u, Name: "T"})
		f.SetTargets([]netip.AddrPort{target(1)}, nil)
		f.SetLive(true)
		f.Update(flying())

		for i := range 3 * RateHz {
			if i%2 == 0 {
				u.setFail(target(1))
			} else {
				u.setFail()
			}

			sendNow(f, flying())

			if f.Status().Kind == Failed {
				t.Fatal("a flapping target made the feed Failed")
			}

			time.Sleep(time.Second / RateHz)
		}

		if got := failureLogs(logs); got != "" {
			t.Errorf("log %q", got)
		}
	})
}

func TestSerialFailure(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		w := &serialWriter{err: errBoom}
		f, logs := newFeed(Outputs{Serial: w})
		f.SetLive(true)
		f.Update(flying())

		ctx, cancel := context.WithCancel(t.Context())
		defer cancel()

		go f.runSerial(ctx)

		sendNow(f, flying())
		synctest.Wait()
		time.Sleep(outputSettle)
		sendNow(f, flying())
		synctest.Wait()

		if st := f.Status(); st.Kind != Failed || st.Err != serialFails("") {
			t.Errorf("failing serial: %+v", st)
		}

		w.setErr(nil)
		sendNow(f, flying())
		synctest.Wait()
		time.Sleep(outputSettle)
		sendNow(f, flying())
		synctest.Wait()

		if st := f.Status(); st.Kind != Sending {
			t.Errorf("after recovering: %+v", st)
		}

		if got, want := logs.String(), "feed: serial: boom\nfeed: serial: working again\n"; got != want {
			t.Errorf("log %q, want %q", got, want)
		}
	})
}

// partialWriter writes half of each burst and times out, as a slow port or
// one nobody reads does from serial.Open.
type partialWriter struct{}

func (partialWriter) Write(p []byte) (int, error) {
	return len(p) / 2, fmt.Errorf("%w: %w", serial.ErrSlow, io.ErrShortWrite)
}

// A partial write is a slow port, not a lost one: it doesn't fail.
func TestSerialPartialWriteWorks(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		f, logs := newFeed(Outputs{Serial: partialWriter{}})
		f.SetLive(true)
		f.Update(flying())

		ctx, cancel := context.WithCancel(t.Context())
		defer cancel()

		go f.runSerial(ctx)

		for range 3 {
			sendNow(f, flying())
			synctest.Wait()
			time.Sleep(outputSettle)
		}

		if st := f.Status(); st.Kind != Sending || logs.String() != "" {
			t.Errorf("status %+v, log %q", st, logs)
		}
	})
}

// A fix queued while the port is busy must not outlive its flight.
func TestSerialDropsQueuedFix(t *testing.T) {
	t.Parallel()

	for _, end := range []func(*Feed){
		func(f *Feed) { f.SetLive(false) },
		func(f *Feed) { f.SetLive(false); f.SetLive(true) },
		func(f *Feed) { f.Update(position.Sample{}) },
	} {
		synctest.Test(t, func(t *testing.T) {
			w := &serialWriter{block: true, release: make(chan struct{})}
			f, _ := newFeed(Outputs{Serial: w})
			f.SetLive(true)
			f.Update(flying())
			runFeed(t, f)
			time.Sleep(time.Second)
			synctest.Wait()
			end(f)
			time.Sleep(time.Minute)
			close(w.release)
			synctest.Wait()

			if n := len(w.written()); n != 1 {
				t.Errorf("%d writes despite stopping, want only the one in progress", n)
			}
		})
	}
}

func TestNMEAQueueKeepsNewest(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		w := &serialWriter{block: true, release: make(chan struct{})}
		f, _ := newFeed(Outputs{Serial: w})

		ctx, cancel := context.WithCancel(t.Context())
		defer cancel()

		go f.runSerial(ctx)

		// The first fix is being written, and the write hangs; the
		// four queued after it replace each other.
		for lat := range 5 {
			sendNow(f, position.Sample{Lat: float64(50 + lat), Lon: 12})
			synctest.Wait()
		}

		close(w.release)
		synctest.Wait()

		got := w.written()
		if len(got) != 2 || !strings.Contains(got[0], "5000.00000,N") ||
			!strings.Contains(got[1], "5400.00000,N") {
			t.Errorf("written %q, want the first fix, then the newest", got)
		}
	})
}

func TestRunWithStuckSerial(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		u := &fakeUDP{}
		w := &serialWriter{block: true, release: make(chan struct{})}
		f, _ := newFeed(Outputs{UDP: u, Name: "T", NoAttitude: true, Serial: w})
		f.SetTargets([]netip.AddrPort{target(1)}, nil)
		f.SetLive(true)
		f.Update(flying())

		ctx, cancel := context.WithCancel(t.Context())
		done := make(chan struct{})

		go func() {
			defer close(done)

			f.Run(ctx)
		}()

		// The serial write hangs from the first fix on, which must not
		// slow UDP down: a second brings a second's worth of packets.
		time.Sleep(time.Second)
		synctest.Wait()

		if n := len(u.kinds(target(1))); n != RateHz {
			t.Errorf("with a stuck serial port: %d XGPS in a second, want %d", n, RateHz)
		}

		cancel()
		close(w.release)
		<-done
	})
}

func TestStaleStandsStill(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		f, _ := newFeed(Outputs{})
		f.SetLive(true)
		f.Update(flying())

		// What is sent, also as GDL90's ownship report, as Status tells.
		sent := func() (position.Sample, gdl90.Report) {
			f.mu.Lock()
			s, _ := f.toSendLocked(time.Now())
			f.mu.Unlock()

			return s, ownReport(s, "T")
		}

		time.Sleep(staleAfter / 2)

		if st := f.Status(); st.Kind != Sending || st.Sample.GSKnots != 100 {
			t.Errorf("fresh: %+v", st)
		}

		// Frames at the same position: a paused sim. After staleFrames
		// of them the position is still sent, standing still.
		for range staleFrames - 1 {
			time.Sleep(time.Second / RateHz)
			f.Update(flying())
		}

		if st := f.Status(); st.Sample.GSKnots != 100 {
			t.Errorf("after %d identical frames: %+v", staleFrames-1, st)
		}

		time.Sleep(time.Second / RateHz)
		f.Update(flying())

		if st := f.Status(); st.Kind != Sending || st.Sample.GSKnots != 0 ||
			st.Sample.VSFpm != 0 || st.Sample.Lat != 51 {
			t.Errorf("stale: %+v", st)
		}

		if s, own := sent(); s.GSKnots != 0 || s.VSFpm != 0 || own.GSKnots != 0 || own.VSFpm != 0 {
			t.Errorf("stale, sent: %+v, %+v", s, own)
		}

		// No frames at all, as from a hung sim: the same.
		f.Update(moved(flying()))
		time.Sleep(2 * staleAfter)

		if st := f.Status(); st.Kind != Sending || st.Sample.GSKnots != 0 || st.Sample.VSFpm != 0 {
			t.Errorf("no frames: %+v", st)
		}

		if s, own := sent(); s.VSFpm != 0 || own.VSFpm != 0 {
			t.Errorf("no frames, sent: %+v, %+v", s, own)
		}

		f.Update(moved(moved(flying())))

		if st := f.Status(); st.Sample.GSKnots != 100 || st.Sample.VSFpm != 500 {
			t.Errorf("a frame that moved: %+v", st)
		}

		if s, own := sent(); s.VSFpm != 500 || own.VSFpm != 500 {
			t.Errorf("a frame that moved, sent: %+v, %+v", s, own)
		}
	})
}

// Samples that aren't numbers, or are off the globe, are dropped: neither
// sent nor taken for the flight.
func TestDropsInvalid(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		f, _ := newFeed(Outputs{})
		f.SetLive(true)
		f.Update(flying())

		for _, s := range []position.Sample{
			{Lat: math.NaN(), Lon: 12},
			{Lat: 51, Lon: 12, AltM: math.Inf(1)},
			{Lat: 90.5, Lon: 12, GSKnots: 100},
			{Lat: 51, Lon: -180.5, GSKnots: 100},
			{Lat: 1e300, Lon: 1e300, OnGround: true},
		} {
			f.Update(s)

			if st := f.Status(); st.Kind != Sending || st.Sample != flying() {
				t.Errorf("after %+v: %+v", s, st)
			}

			if got, _ := f.Flight(); got.Sample != flying() {
				t.Errorf("after %+v, the flight's position %+v", s, got.Sample)
			}
		}
	})
}

func TestSerialFailsNamesPort(t *testing.T) {
	t.Parallel()

	if got := serialFails("COM11"); !strings.HasPrefix(got, "COM11: ") {
		t.Errorf("serial failure %q names no port", got)
	}
}

// The failures the tray shows fit its tooltip: failing targets are named
// while they fit.
func TestFailuresFitTheTooltip(t *testing.T) {
	t.Parallel()

	many := make([]netip.AddrPort, 10)
	for i := range many {
		many[i] = netip.MustParseAddrPort(fmt.Sprintf("[2001:db8::%d]:4000", i))
	}

	if got := namedFail(many); got != namedFailsText {
		t.Errorf("%d targets: %q, want %q", len(many), got, namedFailsText)
	}

	for _, msg := range []string{
		udpFailsText, namedFailsText, noTargetsText, serialFails(""), serialFails(`\\.\COM255`),
		namedFail([]netip.AddrPort{target(1)}), namedFail(many),
	} {
		if len(msg) > MaxErrLen {
			t.Errorf("%q: %d characters, room for %d", msg, len(msg), MaxErrLen)
		}
	}
}

// A new session judges the outputs afresh: a COM port that failed before
// doesn't show as failing until its next writes settle.
func TestSetLiveForgetsOutputErrors(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		w := &serialWriter{err: errBoom}
		f, _ := newFeed(Outputs{Serial: w})
		f.SetLive(true)
		f.Update(flying())

		ctx, cancel := context.WithCancel(t.Context())
		defer cancel()

		go f.runSerial(ctx)

		sendNow(f, flying())
		synctest.Wait()
		time.Sleep(outputSettle)
		sendNow(f, flying())
		synctest.Wait()

		if st := f.Status(); st.Kind != Failed {
			t.Fatalf("failing serial: %+v", st)
		}

		f.SetLive(false)
		f.SetLive(true)
		f.Update(flying())

		if st := f.Status(); st.Kind != Sending {
			t.Errorf("new session: %+v", st)
		}
	})
}

// blockingUDP fails every send, each once release is closed.
type blockingUDP struct {
	release chan struct{}
}

func (u blockingUDP) WriteToUDPAddrPort([]byte, netip.AddrPort) (int, error) {
	<-u.release

	return 0, errBoom
}

// An outcome of a send that comes after its target was dropped, or the
// session changed, doesn't bring the target's error back as it was: the
// target counts as failing only once it failed for outputSettle anew.
func TestLateReportForgotten(t *testing.T) {
	t.Parallel()

	for name, change := range map[string]func(*Feed){
		"targets": func(f *Feed) { f.SetTargets(nil, nil) },
		"live": func(f *Feed) {
			f.SetLive(false)
			f.SetLive(true)
		},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			synctest.Test(t, func(t *testing.T) {
				udp := blockingUDP{release: make(chan struct{})}
				f, logs := newFeed(Outputs{UDP: udp, Name: "T"})
				f.SetTargets([]netip.AddrPort{target(1)}, nil)

				sent := make(chan struct{})

				go func() {
					f.sendUDP(flying())
					close(sent)
				}()

				synctest.Wait()
				change(f)
				close(udp.release)
				<-sent
				time.Sleep(outputSettle)

				f.SetTargets([]netip.AddrPort{target(1)}, nil)
				f.sendUDP(flying())

				if f.errs.Failing(udpKey(target(1))) || failureLogs(logs) != "" {
					t.Errorf("failing %v, log %q", f.errs.Failing(udpKey(target(1))),
						failureLogs(logs))
				}
			})
		})
	}
}

// What is kept of the targets no longer sent to goes at the next send,
// not before: over a long session of changing networks, it doesn't pile
// up.
func TestForgottenPruned(t *testing.T) {
	t.Parallel()

	f, _ := newFeed(Outputs{UDP: discardUDP{}, Name: "T"})

	for i := range 100 {
		f.SetTargets([]netip.AddrPort{target(byte(i % 50))}, nil)
	}

	f.mu.Lock()
	before := len(f.forgotten)
	f.mu.Unlock()

	f.sendUDP(flying())

	f.mu.Lock()
	defer f.mu.Unlock()

	if before < 49 || len(f.forgotten) > len(f.keys)+2 {
		t.Errorf("%d kept before the send, %d after, of %d targets", before, len(f.forgotten),
			len(f.keys))
	}
}

// stallingLog is a log whose writes, once stalled, signal stalled and
// wait until resume is closed, as a log on a stalled disk would.
type stallingLog struct {
	stalled, resume chan struct{}
	mu              sync.Mutex
	stalling        bool
}

func (w *stallingLog) Write(p []byte) (int, error) {
	w.mu.Lock()
	stalling := w.stalling
	w.stalling = false
	w.mu.Unlock()

	if stalling {
		close(w.stalled)
		<-w.resume
	}

	return len(p), nil
}

func (w *stallingLog) stall() {
	w.mu.Lock()
	w.stalling = true
	w.mu.Unlock()
}

// Forgetting the outputs' errors, which logs, doesn't hold up the feed
// behind a slow log.
func TestForgetOutsideLock(t *testing.T) {
	t.Parallel()

	for name, change := range map[string]func(*Feed){
		"targets": func(f *Feed) { f.SetTargets(nil, nil) },
		"live":    func(f *Feed) { f.SetLive(false) },
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			w := &stallingLog{stalled: make(chan struct{}), resume: make(chan struct{})}
			l := log.New(w, "", 0)
			f := New(Outputs{UDP: &fakeUDP{}, Name: "T"}, l)
			f.errs = report.New(l)
			f.SetTargets([]netip.AddrPort{target(1)}, nil)
			f.SetLive(true)
			f.errs.Report(udpKey(target(1)), errBoom)

			w.stall()

			go change(f)

			<-w.stalled

			status := make(chan Status, 1)
			go func() { status <- f.Status() }()

			select {
			case <-status:
			case <-time.After(5 * time.Second):
				t.Error("held up by the log")
			}

			close(w.resume)
		})
	}
}

// sentLats returns the latitudes of the XGPS messages sent to dest.
func (u *fakeUDP) sentLats(t *testing.T, dest netip.AddrPort) []float64 {
	t.Helper()

	u.mu.Lock()
	defer u.mu.Unlock()

	var lats []float64

	for _, p := range u.got {
		fields := strings.Split(p.msg, ",")
		if p.to != dest || !strings.HasPrefix(p.msg, "XGPS") || len(fields) < 3 {
			continue
		}

		lat, err := strconv.ParseFloat(fields[2], 64)
		if err != nil {
			t.Fatal(err)
		}

		lats = append(lats, lat)
	}

	return lats
}

// Positions go out at RateHz whatever the sim's frame rate, moved on to
// the time they are sent: the aircraft moves the same distance between
// any two packets. Without that, at 45 fps the steps alternate between one
// frame's distance and two, at 25 fps every sixth packet repeats one. A
// sim running faster or slower moves it as far as it runs.
func TestSendMovesPositionOn(t *testing.T) {
	t.Parallel()

	const (
		knots   = 100
		degrees = 111195.0 // metres a degree north
	)

	for _, tc := range []struct {
		fps  int
		rate float64
	}{{25, 1}, {45, 1}, {60, 0}, {30, 4}, {30, 0.25}} {
		fps, rate := tc.fps, tc.rate
		if rate == 0 {
			rate = 1 // not told: real time
		}

		metres := rate * knots * position.KnotsToMetersPerSecond / RateHz // per packet

		synctest.Test(t, func(t *testing.T) {
			u := &fakeUDP{}
			f, _ := newFeed(Outputs{UDP: u, Name: "T", NoAttitude: true})
			f.SetTargets([]netip.AddrPort{target(1)}, nil)
			f.SetLive(true)

			ctx, cancel := context.WithCancel(t.Context())
			done := make(chan struct{})

			go func() {
				defer close(done)

				f.Run(ctx)
			}()

			// Due north at a steady speed: the latitude is the time since
			// start.
			start := time.Now()
			perSecond := rate * knots * position.KnotsToMetersPerSecond / degrees

			for range 2 * fps {
				lat := 51 + time.Since(start).Seconds()*perSecond
				f.Update(position.Sample{Lat: lat, Lon: 12, GSKnots: knots, SimRate: tc.rate})
				time.Sleep(time.Second / time.Duration(fps))
			}

			// The sim hangs: the position is moved on by maxAhead at most,
			// and stays there once it counts as standing still, without
			// stepping back.
			last := f.Status().Sample.Lat

			time.Sleep(staleAfter + time.Second)
			synctest.Wait()
			cancel()
			<-done

			lats := u.sentLats(t, target(1))
			moving := lats[2 : 2*RateHz-2]

			for i := 1; i < len(moving); i++ {
				// 6 decimals are 0.11 m, which each end may be off by half.
				if step := (moving[i] - moving[i-1]) * degrees; math.Abs(step-metres) > 0.25 {
					t.Errorf("%d fps at %vx, packet %d: moved %.2f m, want %.2f",
						fps, rate, i, step, metres)
				}
			}

			ahead := (lats[len(lats)-1] - last) * degrees

			want := rate * maxAhead.Seconds() * knots * position.KnotsToMetersPerSecond
			if math.Abs(ahead-want) > 0.25 {
				t.Errorf("%d fps at %vx, hung sim: moved on %.2f m, want %.2f",
					fps, rate, ahead, want)
			}
		})
	}
}

// Traffic goes to every UDP target once a second, only while positions
// are sent.
func TestRunSendsTraffic(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		u := &fakeUDP{}
		f, _ := newFeed(Outputs{UDP: u, Name: "T", NoAttitude: true})
		f.SetTargets([]netip.AddrPort{target(1), target(2)}, nil)
		f.SetTraffic([]position.Traffic{{Callsign: "A", ICAO: 1}, {Callsign: "B", ICAO: 2}})
		f.Update(flying())

		ctx, cancel := context.WithCancel(t.Context())
		done := make(chan struct{})

		go func() {
			defer close(done)

			f.Run(ctx)
		}()

		traffic := func(dest netip.AddrPort) int {
			return strings.Count(strings.Join(u.kinds(dest), ","), "XTRA")
		}

		// A position, but not live: nothing is sent.
		time.Sleep(time.Second + time.Millisecond)
		synctest.Wait()

		if n := traffic(target(1)); n != 0 {
			t.Errorf("not live: %d XTRAFFIC", n)
		}

		// SetLive drops the position from before.
		f.SetLive(true)
		f.Update(flying())
		time.Sleep(2 * time.Second)
		synctest.Wait()

		for _, to := range []netip.AddrPort{target(1), target(2)} {
			if n := traffic(to); n != 4 {
				t.Errorf("to %v: %d XTRAFFIC in two seconds, want 4", to, n)
			}
		}

		cancel()
		<-done
	})
}

// The sim's traffic is sent where it is by then: moved on along its
// track by the time since the sim told, as fast as the sim runs, 2 s at
// most.
func TestRunMovesTrafficOn(t *testing.T) {
	t.Parallel()

	const degrees = 111195.0 // metres a degree north

	for _, tc := range []struct {
		name string
		age  time.Duration
		rate float64
		want float64 // metres north
	}{
		{"fresh", time.Millisecond, 1, 0.05},
		{"half a second", 500 * time.Millisecond, 1, 25.72},
		{"at 4x", 500 * time.Millisecond, 4, 102.89},
		{"late", 10 * time.Second, 1, 102.89},
	} {
		synctest.Test(t, func(t *testing.T) {
			u := &fakeUDP{}
			f, _ := newFeed(Outputs{UDP: u, Name: "T", NoAttitude: true})
			f.SetTargets([]netip.AddrPort{target(1)}, nil)
			f.SetLive(true)
			f.Update(position.Sample{Lat: 50, Lon: 12, GSKnots: 100, SimRate: tc.rate})

			// The answer comes age before the first send, a second after
			// Run starts.
			traffic := []position.Traffic{{Callsign: "A", Lat: 51, Lon: 12, GSKnots: 100, ICAO: 1}}
			before := max(tc.age-time.Second, 0)

			f.SetTraffic(traffic)
			time.Sleep(before)

			ctx, cancel := context.WithCancel(t.Context())
			done := make(chan struct{})

			go func() {
				defer close(done)

				f.Run(ctx)
			}()

			if tc.age < time.Second {
				time.Sleep(time.Second - tc.age)
				f.SetTraffic(traffic)
			}

			time.Sleep(tc.age - before + time.Millisecond)
			synctest.Wait()
			cancel()
			<-done

			var lat float64

			for _, p := range u.got {
				if strings.HasPrefix(p.msg, "XTRAFFIC") {
					lat, _ = strconv.ParseFloat(strings.Split(p.msg, ",")[2], 64)

					break
				}
			}

			if got := (lat - 51) * degrees; math.Abs(got-tc.want) > 1 {
				t.Errorf("%s: moved on %.2f m, want %.2f", tc.name, got, tc.want)
			}
		})
	}
}

// A target is sent as GDL90 extrapolated only where the sim told it
// longer ago than trafficFresh: not an answer a little over a second old.
func TestRunTrafficExtrapolated(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		age  time.Duration
		want bool
	}{
		{500 * time.Millisecond, false},
		{1200 * time.Millisecond, false},
		{1800 * time.Millisecond, true},
	} {
		synctest.Test(t, func(t *testing.T) {
			u := &fakeUDP{}
			f, _ := newFeed(Outputs{UDP: u, Name: "T", NoAttitude: true})
			f.SetTargets([]netip.AddrPort{target(1)}, nil)
			f.SetLive(true)
			f.Update(position.Sample{Lat: 50, Lon: 12, GSKnots: 100, SimRate: 1})

			// The answer comes age before the first send, a second after
			// Run starts.
			traffic := []position.Traffic{
				{Callsign: "A", Lat: 51, Lon: 12, GSKnots: 100, ICAO: 1, Airborne: true},
			}
			before := max(tc.age-time.Second, 0)

			f.SetTraffic(traffic)
			time.Sleep(before)
			runFeed(t, f)

			if tc.age < time.Second {
				time.Sleep(time.Second - tc.age)
				f.SetTraffic(traffic)
			}

			time.Sleep(tc.age - before + time.Millisecond)
			synctest.Wait()

			var reports [][]byte

			for _, m := range u.gdlMessages(gdlTarget(1)) {
				if m[0] == idTraffic {
					reports = append(reports, m)
				}
			}

			const miscAt, extrapolated = 12, 0x4
			if len(reports) != 1 || (reports[0][miscAt]&extrapolated != 0) != tc.want {
				t.Errorf("%v old: reports % X, want extrapolated %v", tc.age, reports, tc.want)
			}
		})
	}
}

// A target whose position the sim kept for stillAfter isn't moved on,
// one that moves is; while the sim is paused, none is.
func TestRunTrafficStill(t *testing.T) {
	t.Parallel()

	const degrees = 111195.0 // metres a degree north

	for _, paused := range []bool{false, true} {
		synctest.Test(t, func(t *testing.T) {
			u := &fakeUDP{}
			f, _ := newFeed(Outputs{UDP: u, Name: "T", NoAttitude: true})
			f.SetTargets([]netip.AddrPort{target(1)}, nil)
			f.SetLive(true)
			f.Update(position.Sample{Lat: 50, Lon: 12, GSKnots: 100, SimRate: 1})
			f.SetPaused(paused)

			moving := position.Traffic{Callsign: "A", Lat: 51, Lon: 12, GSKnots: 100, ICAO: 1}
			still := position.Traffic{Callsign: "B", Lat: 52, Lon: 12, GSKnots: 100, ICAO: 2}

			climbing := position.Traffic{Callsign: "C", Lat: 53, Lon: 12, VSFpm: 600, ICAO: 3}

			f.SetTraffic([]position.Traffic{moving, still, climbing})
			time.Sleep(stillAfter + time.Second/2)

			moving.Lat = 51.01
			climbing.AltM += 10
			f.SetTraffic([]position.Traffic{moving, still, climbing})

			// The first send, a second after the answer.
			ctx, cancel := context.WithCancel(t.Context())
			done := make(chan struct{})

			go func() {
				defer close(done)

				f.Run(ctx)
			}()

			time.Sleep(time.Second + time.Millisecond)
			synctest.Wait()
			cancel()
			<-done

			lats := map[string]float64{}

			var climb string

			for _, p := range u.got {
				fields := strings.Split(p.msg, ",")
				if strings.HasPrefix(p.msg, "XTRAFFIC") {
					lats[fields[1]], _ = strconv.ParseFloat(fields[2], 64)
					if fields[1] == "3" {
						climb = fields[5]
					}
				}
			}

			if paused && climb != "0.0" || !paused && climb != "600.0" {
				t.Errorf("paused %v: climbing at %s fpm", paused, climb)
			}

			wantA := 51.44 // a second at 100 kt
			if paused {
				wantA = 0
			}

			if got := (lats["1"] - 51.01) * degrees; math.Abs(got-wantA) > 1 {
				t.Errorf("paused %v: the moving one moved on %.2f m, want %.2f", paused, got, wantA)
			}

			if got := (lats["2"] - 52) * degrees; math.Abs(got) > 1 {
				t.Errorf("paused %v: the still one moved on %.2f m", paused, got)
			}
		})
	}
}

// A reply to the helicopter request doesn't make the last aircraft
// reply fresh. Only the older target's report is extrapolated.
func TestTrafficAgeByTarget(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		u := &fakeUDP{}
		f, _ := newFeed(Outputs{UDP: u, Name: "T", NoAttitude: true})
		f.SetTargets([]netip.AddrPort{target(1)}, nil)
		f.SetLive(true)
		f.Update(flying())

		a := position.Traffic{
			Callsign: "A",
			Lat:      51,
			Lon:      12,
			GSKnots:  100,
			ICAO:     1,
			Airborne: true,
			Received: time.Now(),
		}
		h := position.Traffic{
			Callsign: "H",
			Lat:      50,
			Lon:      12,
			GSKnots:  50,
			ICAO:     2,
			Category: position.CategoryRotorcraft,
			Airborne: true,
			VSFpm:    600,
		}

		f.SetTraffic([]position.Traffic{a})
		time.Sleep(800 * time.Millisecond)
		runFeed(t, f)
		time.Sleep(400 * time.Millisecond)
		// A helicopter reply re-emits the earlier aircraft batch unchanged.
		f.SetTraffic([]position.Traffic{a, h})
		time.Sleep(601 * time.Millisecond)
		synctest.Wait()

		var reports int

		for _, m := range u.gdlMessages(gdlTarget(1)) {
			if m[0] == idTraffic {
				reports++

				if (m[12]&4 != 0) != (m[4] == 1) {
					t.Errorf("wrong extrapolation flag in % X", m)
				}
			}
		}

		if reports != 2 {
			t.Errorf("got %d reports, want 2", reports)
		}

		// At 100 kt the aircraft has moved 92.6 m in 1.8 s, not
		// 30.9 m in the 0.6 s since the helicopter reply.
		if !slices.ContainsFunc(u.got, func(p packet) bool {
			return strings.HasPrefix(p.msg, "XTRAFFICT,1,51.000833,")
		}) {
			t.Error("aircraft wasn't moved on for 1.8 seconds")
		}
	})
}

// A helicopter can climb without moving across the ground.
func TestVerticalMovement(t *testing.T) {
	t.Parallel()

	f, _ := newFeed(Outputs{})
	f.SetLive(true)

	for i := range staleFrames + 1 {
		f.Update(position.Sample{Lat: 51, Lon: 12, AltM: 100 + float64(i)/10, VSFpm: 600})
	}

	if s := f.Status().Sample; s.VSFpm != 600 {
		t.Errorf("ascending helicopter at %.1fm, VS=%.0f", s.AltM, s.VSFpm)
	}
}

// Targets are moved on, extrapolated only from an answer older than one
// and a half sends, trafficFresh; held ones, and all while paused, stay where they are at a ground
// and vertical speed of 0, the held ones extrapolated unless parked; the
// targets passed stay as they are.
func TestMovedOn(t *testing.T) {
	t.Parallel()

	target := position.Traffic{Lat: 51, Lon: 12, GSKnots: 100, VSFpm: 500, ICAO: 1}
	still := position.Traffic{Lat: 52, Lon: 12, GSKnots: 100, VSFpm: 500, ICAO: 2}
	parked := position.Traffic{Lat: 53, Lon: 12, ICAO: 3}
	received := time.Now()
	told := map[uint32]toldAt{
		target.ICAO: {first: received, last: received},
		still.ICAO:  {first: received.Add(-stillAfter), last: received},
		parked.ICAO: {first: received.Add(-stillAfter), last: received},
	}

	for _, tc := range []struct {
		name                       string
		age                        time.Duration
		paused, moved, extrapolate bool
	}{
		{"fresh", time.Second / 2, false, true, false},
		{"old", 2 * time.Second, false, true, true},
		{"none since", 0, false, false, false},
		{"paused", 2 * time.Second, true, false, false},
	} {
		traffic := []position.Traffic{target, still, parked}
		own := flying()
		got := movedOn(traffic, trafficMove{
			now: received.Add(tc.age), simDuration: own.SimDuration, paused: tc.paused, told: told,
		})

		if traffic[0] != target || traffic[1] != still || traffic[2] != parked {
			t.Errorf("%s: changed what it was passed: %+v", tc.name, traffic)
		}

		if moved := got[0].Lat != target.Lat; moved != tc.moved ||
			got[0].Extrapolated != tc.extrapolate {
			t.Errorf("%s: %+v", tc.name, got[0])
		}

		if (got[0].GSKnots == 0) != tc.paused || (got[0].VSFpm == 0) != tc.paused {
			t.Errorf("%s: speeds %+v", tc.name, got[0])
		}

		if got[1].Lat != still.Lat || got[1].GSKnots != 0 || got[1].VSFpm != 0 ||
			got[1].Extrapolated == tc.paused {
			t.Errorf("%s: held %+v", tc.name, got[1])
		}

		if got[2] != parked {
			t.Errorf("%s: parked %+v", tc.name, got[2])
		}
	}
}

// A TrafficFunc gets the position being sent, and is only called while
// positions are.
func TestRunTrafficFunc(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		u := &fakeUDP{}
		f, _ := newFeed(Outputs{UDP: u, Name: "T", NoAttitude: true})
		f.SetTargets([]netip.AddrPort{target(1)}, nil)

		var (
			lock sync.Mutex
			owns []position.Sample
		)

		f.SetTrafficFunc(func(own position.Sample, _ time.Time) []position.Traffic {
			lock.Lock()
			defer lock.Unlock()

			owns = append(owns, own)

			return []position.Traffic{{Callsign: "X", Lat: own.Lat, Lon: own.Lon}}
		})
		f.SetTraffic([]position.Traffic{{Callsign: "IGNORED"}})

		ctx, cancel := context.WithCancel(t.Context())
		done := make(chan struct{})

		go func() {
			defer close(done)

			f.Run(ctx)
		}()

		time.Sleep(time.Second + time.Millisecond)
		synctest.Wait()

		f.SetLive(true)
		f.Update(flying())
		time.Sleep(time.Second)
		synctest.Wait()

		cancel()
		<-done

		lock.Lock()
		defer lock.Unlock()

		// Moved on by up to maxAhead, as positions are sent.
		if len(owns) != 1 || math.Abs(owns[0].Lat-flying().Lat) > 0.001 {
			t.Errorf("called with %+v, want once with the position sent", owns)
		}

		for _, p := range u.got {
			if strings.HasPrefix(p.msg, "XTRAFFIC") && !strings.HasSuffix(p.msg, ",X") {
				t.Errorf("sent %q", p.msg)
			}
		}
	})
}

// Of more than maxTraffic targets, the nearest are sent, also across the
// antimeridian.
func TestNearest(t *testing.T) {
	t.Parallel()

	own := position.Sample{Lat: 0.5, Lon: 179.99}

	traffic := make([]position.Traffic, 0, maxTraffic+10)
	for i := range maxTraffic + 10 {
		// Further east each, across 180°.
		lon := own.Lon + float64(i+1)*0.001
		if lon > 180 {
			lon -= 360
		}

		traffic = append(traffic, position.Traffic{
			ICAO: uint32(i), Lat: own.Lat, Lon: lon, Airborne: true,
		})
	}

	slices.Reverse(traffic)

	got := nearest(own, traffic)
	if len(got) != maxTraffic {
		t.Fatalf("%d targets, want %d", len(got), maxTraffic)
	}

	for i, x := range got {
		if x.ICAO != uint32(i) {
			t.Fatalf("target %d: ICAO %d, want the nearest first", i, x.ICAO)
		}
	}

	if few := traffic[:3]; len(nearest(own, few)) != 3 {
		t.Error("fewer than maxTraffic not all sent")
	}
}

// At a busy airport, the aircraft on final 3 NM out comes before the ones
// parked next to the own, and one taxiing before those parked.
func TestNearestAirborneFirst(t *testing.T) {
	t.Parallel()

	own := position.Sample{Lat: 51.4, Lon: 12.2}

	traffic := make([]position.Traffic, 0, maxTraffic+12)
	for i := range maxTraffic + 10 {
		traffic = append(traffic, position.Traffic{
			Callsign: "PARKED", ICAO: uint32(i), Lat: own.Lat + float64(i)*1e-5, Lon: own.Lon,
		})
	}

	taxi := position.Traffic{Callsign: "TAXI", Lat: own.Lat + 0.01, Lon: own.Lon, GSKnots: 15}
	final := position.Traffic{
		Callsign: "FINAL", Lat: own.Lat + 0.05, Lon: own.Lon, GSKnots: 140, Airborne: true,
	}
	traffic = append(traffic, taxi, final)

	got := nearest(own, traffic)
	if len(got) != maxTraffic || got[0].Callsign != "FINAL" || got[1].Callsign != "TAXI" {
		t.Fatalf("first %+v, %+v", got[0], got[1])
	}

	// The parked ones fill the rest, nearest first.
	if got[2].ICAO != 0 || got[maxTraffic-1].ICAO != maxTraffic-3 {
		t.Errorf("parked from %d to %d", got[2].ICAO, got[maxTraffic-1].ICAO)
	}
}

// Flight tells when the aircraft last flew in the flight the sim runs:
// off the ground at position.TaxiKnots or more, not a blip of it set down
// as the flight starts. The main menu, loading or a session's end start
// another flight, a pause doesn't: it holds its last position.
func TestFlight(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		f := New(Outputs{}, testutil.Log(t))
		ground := position.Sample{Lat: 51, Lon: 12, OnGround: true}
		set := position.Sample{Lat: 51, Lon: 12, GSKnots: 0}

		if _, ok := f.Flight(); ok {
			t.Error("a flight before any")
		}

		f.SetLive(true)
		f.Update(set)
		f.Update(ground)

		got, ok := f.Flight()
		if !ok || !got.Live || got.Sample != ground || !got.AirborneAt.IsZero() {
			t.Errorf("on the ground: %+v, %v", got, ok)
		}

		// Off the ground at 30 kt flies, below doesn't, nor does a run on
		// the ground, e.g. a takeoff given up.
		time.Sleep(time.Second)
		f.Update(position.Sample{Lat: 51, Lon: 12, GSKnots: 29.99})
		f.Update(position.Sample{Lat: 51, Lon: 12, GSKnots: 60, OnGround: true})

		if got, _ := f.Flight(); !got.AirborneAt.IsZero() {
			t.Errorf("flew slowly or on the ground at %v", got.AirborneAt)
		}

		f.Update(position.Sample{Lat: 51, Lon: 12, GSKnots: position.TaxiKnots})

		if got, _ := f.Flight(); !got.AirborneAt.Equal(time.Now()) {
			t.Errorf("at 30 kt, flew at %v", got.AirborneAt)
		}

		time.Sleep(time.Second)
		f.Update(flying())

		flew := time.Now()
		if got, _ := f.Flight(); !got.AirborneAt.Equal(flew) {
			t.Errorf("flew at %v, want %v", got.AirborneAt, flew)
		}

		// A pause holds the flight. A restart ends it even without
		// the main menu's 0°/0° position.
		f.Update(ground)
		f.SetPaused(true)
		f.SetPaused(false)
		f.Update(ground)

		if got, ok := f.Flight(); !ok || !got.Live || !got.AirborneAt.Equal(flew) {
			t.Errorf("after pausing: %+v, %v", got, ok)
		}

		for name, end := range map[string]func(){
			"restart":     func() { f.SetLive(false); f.SetLive(true) },
			"main menu":   func() { f.Update(position.Sample{}) },
			"session end": func() { f.SetConnected(true); f.SetConnected(false) },
		} {
			f.Update(flying())
			end()
			f.Update(ground)

			if got, _ := f.Flight(); !got.AirborneAt.IsZero() {
				t.Errorf("%s: flew at %v in the next flight", name, got.AirborneAt)
			}

			// None till its first position.
			end()

			if _, ok := f.Flight(); ok {
				t.Errorf("%s: a flight before its first position", name)
			}
		}
	})
}

// The aircraft counts as placed once it stood on the ground or flew,
// moving at 30 kt or more off the ground: not while MSFS loads the
// flight, as it reports a position in the air that stands still, also
// with a speed. A pause keeps it placed, another flight doesn't.
func TestFlightPlaced(t *testing.T) {
	t.Parallel()

	f := New(Outputs{}, testutil.Log(t))
	loading := position.Sample{Lat: 47.26, Lon: 11.34, AltM: 67}
	placed := func(want bool, why string) {
		t.Helper()

		if got, _ := f.Flight(); got.Placed != want {
			t.Errorf("%s: placed %v, want %v", why, got.Placed, want)
		}
	}

	f.SetLive(true)
	f.Update(loading)
	f.Update(loading)
	placed(false, "loading")

	still := loading
	still.GSKnots = 120
	f.Update(still)
	placed(false, "loading, with a speed")

	f.Update(position.Sample{Lat: 47.26, Lon: 11.35, OnGround: true})
	placed(true, "on the ground")

	f.SetPaused(true)
	f.SetPaused(false)
	placed(true, "after a pause")

	f.SetLive(false)
	f.SetLive(true)
	f.Update(still)
	placed(false, "loading after restart")

	f.Update(position.Sample{})
	f.Update(flying())
	placed(false, "another flight, its first position")

	next := flying()
	next.Lat += 0.001
	f.Update(next)
	placed(true, "flying")
}

// stayFor sends s to f every 100 ms for d, as the sim does each frame.
func stayFor(f *Feed, s position.Sample, d time.Duration) {
	for end := time.Now().Add(d); time.Now().Before(end); {
		time.Sleep(100 * time.Millisecond)
		f.Update(s)
	}
}

// wantStopped checks f's Flight's Stopped, why saying when.
func wantStopped(t *testing.T, f *Feed, want time.Duration, why string) {
	t.Helper()

	if got, _ := f.Flight(); got.Stopped != want {
		t.Errorf("%s: stopped for %v, want %v", why, got.Stopped, want)
	}
}

// A pause the sim doesn't say ended holds the time stopped 10 minutes at
// most, and only while the aircraft doesn't move; the sim going live or
// not, or another flight, ends it.
func TestFlightPausedStuck(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		f := New(Outputs{}, testutil.Log(t))
		slow := position.Sample{Lat: 51, Lon: 12, GSKnots: 5, OnGround: true}

		f.SetLive(true)
		f.Update(slow)
		f.SetPaused(true)
		stayFor(f, slow, maxPause/2)
		// Told again: still the same pause.
		f.SetPaused(true)
		stayFor(f, slow, maxPause/2-time.Second)
		wantStopped(t, f, 0, "paused")
		stayFor(f, slow, 2*time.Second)
		wantStopped(t, f, 1100*time.Millisecond, "paused for longer than 10 minutes")

		// Moving, it isn't paused.
		f.SetPaused(false)
		f.SetPaused(true)
		stayFor(f, slow, time.Second)
		wantStopped(t, f, 1100*time.Millisecond, "paused anew")

		moving := slow
		moving.Lat += 1e-5
		f.Update(moving)
		stayFor(f, moving, time.Second)
		wantStopped(t, f, 2100*time.Millisecond, "moving while paused")

		// A position from before the pause, come late, doesn't end it.
		f.SetPaused(false)
		f.SetPaused(true)

		late := moving
		late.Lat += 1e-5
		f.Update(late)
		stayFor(f, late, time.Minute)
		wantStopped(t, f, 2100*time.Millisecond, "a late position, paused")

		// Going live or not, or another flight, ends it.
		for name, end := range map[string]func(){
			"a restart":      func() { f.SetLive(false); f.SetLive(true) },
			"another flight": func() { f.Update(position.Sample{}) },
		} {
			f.SetPaused(true)
			end()
			f.Update(slow)
			stayFor(f, slow, time.Second)
			wantStopped(t, f, time.Second, "paused, then "+name)
		}
	})
}

// Flight tells how long the aircraft has stopped, on the ground below
// position.TaxiKnots without a break, in the sim's time: a landing run or
// a touch and go at 30 kt or more, or off the ground, is no stop, and the
// count starts anew after it, as it does after a restart or in
// another flight. A pause, also the active one, and a gap
// without positions don't count, a sim running at half the speed counts
// half.
func TestFlightStopped(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		f := New(Outputs{}, testutil.Log(t))
		slow := position.Sample{Lat: 51, Lon: 12, GSKnots: 29.99, OnGround: true}
		still := position.Sample{Lat: 51, Lon: 12, OnGround: true, SimRate: 1}
		stay := func(s position.Sample, d time.Duration) { stayFor(f, s, d) }
		stopped := func(want time.Duration, why string) {
			t.Helper()
			wantStopped(t, f, want, why)
		}

		f.SetLive(true)
		f.Update(flying())
		stopped(0, "flying")

		// Touched down at 30 kt: not yet.
		landing := position.Sample{Lat: 51, Lon: 12, GSKnots: position.TaxiKnots, OnGround: true}
		f.Update(landing)
		stay(landing, time.Second)
		stopped(0, "landing run")

		f.Update(slow)
		stay(slow, 5*time.Second)
		stay(still, 5*time.Second)
		stopped(10*time.Second, "slowed down and stopped")

		// Going again, 30 kt on the ground or off it, starts over.
		for name, going := range map[string]position.Sample{
			"30 kt on the ground": {Lat: 51, Lon: 12, GSKnots: position.TaxiKnots, OnGround: true},
			"off the ground":      {Lat: 51, Lon: 12, GSKnots: 5},
		} {
			f.Update(going)
			stopped(0, name)
			f.Update(slow)
			stay(slow, 2*time.Second)
			stopped(2*time.Second, name+", stopped again")
		}

		// Paused, also actively, positions coming on: no time passes.
		f.SetPaused(true)
		stay(slow, time.Minute)
		stopped(2*time.Second, "paused")
		f.SetPaused(false)
		stay(slow, time.Second)
		stopped(3*time.Second, "paused and on again")

		// At half the speed, half the time; a gap counts a second at most.
		stay(position.Sample{Lat: 51, Lon: 12, OnGround: true, SimRate: 0.5}, 4*time.Second)
		stopped(5*time.Second, "at half the speed")
		time.Sleep(time.Minute)
		f.Update(slow)
		stopped(6*time.Second, "after a gap")

		// Between flights: none, and anew after it, also with positions
		// meanwhile.
		f.SetLive(false)
		stopped(0, "between flights")
		f.Update(slow)
		stay(slow, time.Minute)
		stopped(0, "between flights, positions coming")
		f.SetLive(true)
		stopped(0, "resumed, before a position")
		f.Update(slow)
		stay(slow, 3*time.Second)
		stopped(3*time.Second, "resumed")

		// Another flight.
		f.Update(position.Sample{})
		f.Update(slow)
		stopped(0, "another flight")

		// A session paused as it ended: the next isn't.
		f.SetPaused(true)
		f.SetConnected(true)
		f.SetConnected(false)
		f.Update(slow)
		stay(slow, time.Second)
		stopped(time.Second, "the next session")

		// Nor does the next session go on with the time stopped in the
		// one before, even should the sim not go from live first.
		f.SetConnected(true)
		time.Sleep(time.Second / 2)
		f.SetConnected(false)
		f.Update(slow)
		stopped(0, "a session after one stopped")
	})
}

// A pause ends only with a position that moved from one of the same run,
// not from one before the sim went live or not: the flight tracker
// compares only those.
func TestFlightPauseMovedSameRun(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		tracker := new(flightTracker)
		before := position.Sample{Lat: 51, Lon: 12, OnGround: true}
		after := position.Sample{Lat: 51.001, Lon: 12, OnGround: true}

		tracker.setLive(true)
		tracker.update(before, time.Now())
		tracker.setLive(false)
		tracker.setLive(true)
		tracker.setPaused(true)
		time.Sleep(2 * pauseSettle)

		// The first position of the run, then one where it was.
		tracker.update(after, time.Now())
		time.Sleep(time.Second)
		tracker.update(after, time.Now())

		if !tracker.isPaused() {
			t.Error("a position unlike the one before a restart ended the pause")
		}

		if got, _ := tracker.flight(); got.Stopped != 0 {
			t.Errorf("stopped for %v while paused", got.Stopped)
		}

		moved := after
		moved.Lat += 1e-5

		time.Sleep(time.Second)
		tracker.update(moved, time.Now())

		if tracker.isPaused() {
			t.Error("moving in the run didn't end the pause")
		}
	})
}

// A pause ends as the aircraft moves in the air too, not only on the
// ground, and counts no more after maxPause: traffic is moved on again.
func TestFlightPauseEndsAirborne(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		tracker := new(flightTracker)
		flying := position.Sample{Lat: 51, Lon: 12, GSKnots: 100}

		tracker.setLive(true)
		tracker.update(flying, time.Now())
		tracker.setPaused(true)
		time.Sleep(2 * pauseSettle)

		moved := flying
		moved.Lat += 1e-3
		tracker.update(moved, time.Now())

		if tracker.isPaused() {
			t.Error("moving in the air didn't end the pause")
		}

		tracker.setPaused(true)

		if !tracker.isPaused() {
			t.Fatal("not paused right after the pause began")
		}

		time.Sleep(maxPause)

		if tracker.isPaused() {
			t.Error("still paused after maxPause")
		}
	})
}

// SimFlight counts the times the sim went live in a session, as its Sim
// event tells: the first flight, and each after a stop, also one MSFS
// restarted without a menu; not a repeated start, a pause or a position.
// A new session counts from 1 again. 0 while none runs.
func TestFlightSimFlight(t *testing.T) {
	t.Parallel()

	f := New(Outputs{}, testutil.Log(t))

	steps := []struct {
		name string
		do   func()
		want int
	}{
		{"before any", func() {}, 0},
		{"connected", func() { f.SetConnected(true) }, 0},
		{"first flight", func() { f.SetLive(true) }, 1},
		{"started again", func() { f.SetLive(true) }, 1},
		{"paused", func() { f.SetPaused(true) }, 1},
		{"pause over", func() { f.SetPaused(false) }, 1},
		{"a position", func() { f.Update(position.Sample{Lat: 51, Lon: 12, OnGround: true}) }, 1},
		{"stopped, as by a restart", func() { f.SetLive(false) }, 0},
		{"stopped again", func() { f.SetLive(false) }, 0},
		{"running again", func() { f.SetLive(true) }, 2},
		{"session ended", func() { f.SetLive(false); f.SetConnected(false) }, 0},
		{"new session", func() { f.SetConnected(true); f.SetLive(true) }, 1},
		{"restarted in it", func() { f.SetLive(false); f.SetLive(true) }, 2},
		{"connection lost in flight", func() { f.SetLive(false); f.SetConnected(false) }, 0},
		{"connected again in flight", func() { f.SetConnected(true); f.SetLive(true) }, 1},
	}

	for _, s := range steps {
		s.do()

		if got := f.SimFlight(); got != s.want {
			t.Errorf("%s: SimFlight %d, want %d", s.name, got, s.want)
		}
	}
}

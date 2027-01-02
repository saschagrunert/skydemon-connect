package main

import (
	"context"
	"errors"
	"fmt"
	"log"
	"net"
	"net/netip"
	"os"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"testing/synctest"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/appupdate"
	"github.com/saschagrunert/skydemon-connect/internal/background"
	"github.com/saschagrunert/skydemon-connect/internal/balloon"
	"github.com/saschagrunert/skydemon-connect/internal/feed"
	"github.com/saschagrunert/skydemon-connect/internal/forms"
	"github.com/saschagrunert/skydemon-connect/internal/gtn"
	"github.com/saschagrunert/skydemon-connect/internal/logfile"
	"github.com/saschagrunert/skydemon-connect/internal/notice"
	"github.com/saschagrunert/skydemon-connect/internal/position"
	"github.com/saschagrunert/skydemon-connect/internal/route"
	"github.com/saschagrunert/skydemon-connect/internal/routeserver"
	"github.com/saschagrunert/skydemon-connect/internal/simbrief"
	"github.com/saschagrunert/skydemon-connect/internal/simbriefimport"
	"github.com/saschagrunert/skydemon-connect/internal/simconnect"
	"github.com/saschagrunert/skydemon-connect/internal/simfixes"
	"github.com/saschagrunert/skydemon-connect/internal/testutil"
	"github.com/saschagrunert/skydemon-connect/internal/tray"
)

func TestOpenOutputs(t *testing.T) {
	t.Parallel()

	outs, err := openOutputs(flags(t, "-udp", "auto"), testutil.Log(t))
	if err != nil {
		t.Fatal(err)
	}
	defer outs.shutdown(&sync.WaitGroup{}, nil, testutil.Log(t))

	if len(outs.targets) == 0 || outs.UDP == nil {
		t.Errorf("targets %v, udp %v", outs.targets, outs.UDP)
	}
}

// With host names only, nothing is known to send to before they are
// looked up, as the log says.
func TestOpenOutputsNamesOnly(t *testing.T) {
	t.Parallel()

	l, out := testutil.Logger()

	outs, err := openOutputs(flags(t, "-udp", "tablet.invalid"), l)
	if err != nil {
		t.Fatal(err)
	}
	defer outs.shutdown(&sync.WaitGroup{}, nil, l)

	if want := "udp: tablet.invalid:49002, no target yet (resolving names)\n"; !strings.HasSuffix(
		out.String(), want) {
		t.Errorf("log %q, want %q", out.String(), want)
	}
}

// GDL90 is on unless -no-gdl90; the feed logs which, see
// TestLiveOutputsGDL90.
func TestOpenOutputsGDL90(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		args []string
		off  bool
	}{
		{[]string{"-udp", "127.0.0.1", "-no-gdl90=false"}, false},
		{[]string{"-udp", "127.0.0.1", "-no-gdl90"}, true},
	} {
		l := testutil.Log(t)

		outs, err := openOutputs(flags(t, tc.args...), l)
		if err != nil {
			t.Fatal(err)
		}

		if outs.NoGDL90 != tc.off {
			t.Errorf("%q: NoGDL90 %v, want %v", tc.args, outs.NoGDL90, tc.off)
		}

		outs.shutdown(&sync.WaitGroup{}, nil, l)
	}
}

// The settings turn GDL90 off and on at once, as the feed's log tells, as
// it tells where GDL90 goes once the targets are set, also at the start.
func TestLiveOutputsGDL90(t *testing.T) {
	t.Parallel()

	l, out := testutil.Logger()
	f := feed.New(feed.Outputs{UDP: discardUDP{}}, l)
	f.SetTargets([]netip.AddrPort{netip.MustParseAddrPort("192.0.2.7:49002")}, nil)

	if want := "gdl90: GDL90 on port 4000 to 192.0.2.7\n"; out.String() != want {
		t.Errorf("start: log %q, want %q", out.String(), want)
	}

	s := newLiveSettings(flags(t), t.TempDir(), l)
	liveOutputs(s, nil, nil, f)

	if s.useGDL90 == nil || s.useUDP == nil {
		t.Fatalf("useGDL90 set %v, useUDP set %v", s.useGDL90 != nil, s.useUDP != nil)
	}

	s.useGDL90(false)

	if !strings.HasSuffix(out.String(), "gdl90: GDL90 off\n") {
		t.Errorf("off: log %q", out.String())
	}

	s.useGDL90(true)

	if !strings.HasSuffix(out.String(), "gdl90: GDL90 on port 4000 to 192.0.2.7\n") {
		t.Errorf("on: log %q", out.String())
	}
}

// discardUDP takes every datagram, sending nothing.
type discardUDP struct{}

func (discardUDP) WriteToUDPAddrPort(b []byte, _ netip.AddrPort) (int, error) {
	return len(b), nil
}

// What prepare couldn't do is logged as the feed starts, how long the
// start waited for another copy, that it asked that one to quit, and why
// it runs without the single-instance mutex.
func TestStartWatchedLogsPrepared(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		l, out := testutil.Logger()
		c := flags(t, "-udp", "127.0.0.1")
		c.prepared = errSim
		c.waited = 3250 * time.Millisecond
		c.askedOther = true
		c.noMutex = errSim

		r, err := startWatched(t.Context(), c, idleSim, nil, l)
		if err != nil {
			t.Fatal(err)
		}

		r.stop()

		if !strings.Contains(out.String(), "startup: no sim\n") ||
			!strings.Contains(out.String(), "startup: waited 3.25s for another copy to end\n") ||
			!strings.Contains(out.String(), "startup: asked the copy running to quit: ") ||
			!strings.Contains(out.String(), "startup: running without the single-instance "+
				"mutex, so another copy may run too: no sim\n") {
			t.Errorf("log %q", out.String())
		}
	})
}

// An -auto start watches MSFS as opened before its wait for another copy:
// MSFS gone meanwhile ends the app at once.
func TestStartWatchedOpenedMSFS(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		c := flags(t, "-udp", "127.0.0.1", "-auto")
		c.msfs = fakeMSFS{exited: true}

		r, err := startWatched(t.Context(), c, idleSim, nil, testutil.Log(t))
		if err != nil {
			t.Fatal(err)
		}
		defer r.stop()

		select {
		case <-r.quit:
		case <-time.After(time.Minute):
			t.Error("MSFS gone, yet no quit")
		}
	})
}

// fakeMSFS is an MSFS opened to be watched, exited or not, whose watch
// gave up or not.
type fakeMSFS struct{ exited, gaveUp bool }

func (m fakeMSFS) UntilExits(ctx context.Context, _ *log.Logger) (context.Context, bool) {
	if !m.exited {
		return ctx, true
	}

	exited, exit := context.WithCancel(ctx)
	exit()

	return exited, true
}

func (m fakeMSFS) Exited() bool { return m.exited }

func (m fakeMSFS) GaveUp() bool { return m.gaveUp }

// An -auto start whose watch of MSFS gave up quits as the SimConnect
// session ends: else the copy MSFS started would outlive it.
func TestStartWatchedGaveUp(t *testing.T) {
	t.Parallel()

	ended := func(ctx context.Context, _ *log.Logger, h simconnect.Handlers) {
		h.Ended()
		<-ctx.Done()
	}

	for _, gaveUp := range []bool{false, true} {
		synctest.Test(t, func(t *testing.T) {
			c := flags(t, "-udp", "127.0.0.1", "-auto")
			c.msfs = fakeMSFS{exited: false, gaveUp: gaveUp}

			r, err := startWatched(t.Context(), c, ended, nil, testutil.Log(t))
			if err != nil {
				t.Fatal(err)
			}
			defer r.stop()

			synctest.Wait()

			select {
			case <-r.quit:
				if !gaveUp {
					t.Error("quit as the session ended, while MSFS is watched")
				}
			default:
				if gaveUp {
					t.Error("no quit as the session ended, with the watch given up")
				}
			}
		})
	}
}

// An -auto start whose MSFS closed, while it waited for another copy or
// before, doesn't start, and says so in logfile.Other; one whose MSFS
// runs, or one MSFS didn't start, starts.
func TestClosedMeanwhile(t *testing.T) {
	t.Parallel()

	const (
		whileWaiting = "MSFS closed while waiting 4s for another copy; exiting"
		before       = "MSFS closed before the start; exiting"
	)

	for _, tc := range []struct {
		name   string
		auto   bool
		msfs   msfsProcess
		waited time.Duration
		want   string
	}{
		{"closed while waiting", true, fakeMSFS{exited: true}, 4 * time.Second, whileWaiting},
		{"closed before", true, fakeMSFS{exited: true}, 0, before},
		{"running", true, fakeMSFS{exited: false}, time.Second, ""},
		{"not opened", true, nil, time.Second, ""},
		{"not -auto", false, fakeMSFS{exited: true}, time.Second, ""},
	} {
		dir := t.TempDir()
		c := &config{auto: tc.auto, msfs: tc.msfs, waited: tc.waited}

		if got := closedMeanwhile(c, dir); got != (tc.want != "") {
			t.Errorf("%s: %v", tc.name, got)
		}

		b, err := os.ReadFile(filepath.Join(dir, logfile.Other))
		if tc.want != "" && (err != nil || !strings.Contains(string(b), tc.want)) {
			t.Errorf("%s: log %q, %v", tc.name, b, err)
		}

		if tc.want == "" && err == nil {
			t.Errorf("%s: logged %q", tc.name, b)
		}
	}
}

// A start that gives up on another copy says so in logfile.Other, asked
// to quit or not, and leaves the log, that copy's, alone.
func TestLogAlreadyRunning(t *testing.T) {
	t.Parallel()

	for _, asked := range []bool{false, true} {
		dir := t.TempDir()
		testutil.WriteFiles(t, dir, map[string]string{logfile.Name: "the copy running\n"})

		logAlreadyRunning(23*time.Second+400*time.Millisecond, asked, dir)

		got := testutil.ReadFile(t, dir, logfile.Other)
		if !strings.Contains(got, ": another copy") ||
			!strings.HasSuffix(got, " is running after waiting 23s; exiting\n") ||
			strings.Contains(got, ", asked to quit as MSFS runs as administrator,") != asked {
			t.Errorf("asked %v: log %q", asked, got)
		}

		if got := testutil.ReadFile(t, dir, logfile.Name); got != "the copy running\n" {
			t.Errorf("asked %v: the log %q", asked, got)
		}
	}
}

// othersGone waits for another copy, and tells how long: not at all when
// none runs. Given quit, it asks one running to quit first, and none that
// doesn't run, and waits takeOverWait for one it asked.
func TestOthersGone(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		calls := 0
		ending := func() bool {
			calls++

			return calls < 3
		}

		ok, waited, asked := othersGone(ending, nil, time.Minute)
		if !ok || waited != instancePoll || asked {
			t.Errorf("ending: %v after %v, asked %v", ok, waited, asked)
		}

		quits := 0
		quit := func() bool {
			quits++

			return true
		}

		ok, waited, asked = othersGone(func() bool { return false }, quit, time.Minute)
		if !ok || waited != 0 || asked || quits != 0 {
			t.Errorf("none: %v after %v, asked %v, %d times", ok, waited, asked, quits)
		}

		calls = 0

		ok, waited, asked = othersGone(ending, quit, time.Minute)
		if !ok || waited != instancePoll || !asked || quits != 1 {
			t.Errorf("asked: %v after %v, asked %v, %d times", ok, waited, asked, quits)
		}

		ok, waited, asked = othersGone(func() bool { return true }, nil, instanceWait)
		if ok || waited < instanceWait || asked {
			t.Errorf("running: %v after %v, asked %v", ok, waited, asked)
		}

		// Asked to quit, it gets longer; without a tray to ask, as with
		// -console, it doesn't.
		ok, waited, asked = othersGone(func() bool { return true }, quit, instanceWait)
		if ok || waited < takeOverWait || !asked {
			t.Errorf("asked, running: %v after %v, asked %v", ok, waited, asked)
		}

		ok, waited, asked = othersGone(func() bool { return true }, func() bool { return false },
			instanceWait)
		if ok || waited < instanceWait || waited >= takeOverWait || asked {
			t.Errorf("no tray: %v after %v, asked %v", ok, waited, asked)
		}

		// A copy just started has no tray window yet: it is asked again
		// at each look until it has, and then gets takeOverWait.
		quits = 0
		late := func() bool {
			quits++

			return quits == 3
		}

		ok, waited, asked = othersGone(func() bool { return true }, late, instanceWait)
		if ok || waited < 2*instancePoll+takeOverWait || !asked || quits != 3 {
			t.Errorf("tray late: %v after %v, asked %v, %d times", ok, waited, asked, quits)
		}
	})
}

// Only a start by MSFS that runs elevated asks another copy to quit: one
// unelevated, or not by MSFS, waits only.
func TestTakeOver(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		auto, elevated, want bool
	}{
		{auto: true, elevated: true, want: true},
		{auto: true, elevated: false, want: false},
		{auto: false, elevated: true, want: false},
		{auto: false, elevated: false, want: false},
	} {
		elevated := func() bool { return tc.elevated }
		quit := func() bool { return true }

		if got := takeOver(tc.auto, elevated, quit) != nil; got != tc.want {
			t.Errorf("auto %v, elevated %v: asks %v", tc.auto, tc.elevated, got)
		}
	}
}

// udpReadWait is how long a test waits for a packet sent in real time:
// long, for a busy CI runner, as one that comes returns at once.
const udpReadWait = 30 * time.Second

func TestStartDemoEndToEnd(t *testing.T) {
	t.Parallel()

	conn := testutil.ListenUDP(t)
	c := flags(t, "-udp", conn.LocalAddr().String(), "-name", "T", "-demo",
		"-demo-lat", "51", "-demo-lon", "12")

	r, err := startFeed(t.Context(), c, input{sim: simconnect.Run},
		testutil.Log(t))
	if err != nil {
		t.Fatal(err)
	}

	err = conn.SetReadDeadline(time.Now().Add(udpReadWait))
	if err != nil {
		t.Fatal(err)
	}

	buf := make([]byte, 512)

	n, _, err := conn.ReadFrom(buf)
	if err != nil || !strings.HasPrefix(string(buf[:n]), "XGPST,12.") {
		t.Errorf("first packet %q, %v", buf[:n], err)
	}

	if got := destinationsOf(r.feed)(); len(got) != 1 ||
		got[0] != "UDP: "+conn.LocalAddr().String() {
		t.Errorf("destinations %q", got)
	}

	start := time.Now()

	r.stop()

	if d := time.Since(start); d >= shutdownWait {
		t.Errorf("stop took %v", d)
	}
}

// A host name, of which nothing is known at the start, is looked up in
// the background, and the positions go to it once it resolved, with
// -test-traffic's aircraft around them.
func TestStartFeedResolvesAndTestTraffic(t *testing.T) {
	t.Parallel()

	// The targets are IPv4 only: skipped as targets' own test of the
	// lookup is, without localhost's IPv4 address.
	addrs, err := net.DefaultResolver.LookupNetIP(t.Context(), "ip4", "localhost")
	if err != nil || !slices.Contains(addrs, netip.MustParseAddr("127.0.0.1")) {
		t.Skipf("no localhost at 127.0.0.1 on this system: %v, %v", addrs, err)
	}

	conn := testutil.ListenUDP(t)
	port := strconv.Itoa(int(netip.MustParseAddrPort(conn.LocalAddr().String()).Port()))
	l, out := testutil.Logger()
	c := flags(t, "-udp", "localhost:"+port, "-demo", "-test-traffic")

	r, err := startFeed(t.Context(), c, input{sim: simconnect.Run}, l)
	if err != nil {
		t.Fatal(err)
	}

	err = conn.SetReadDeadline(time.Now().Add(udpReadWait))
	if err != nil {
		t.Fatal(err)
	}

	var gps, traffic bool

	buf := make([]byte, 512)

	for !gps || !traffic {
		n, _, err := conn.ReadFrom(buf)
		if err != nil {
			t.Fatalf("position %v, traffic %v: %v", gps, traffic, err)
		}

		msg := string(buf[:n])
		gps = gps || strings.HasPrefix(msg, "XGPS")
		traffic = traffic || strings.HasPrefix(msg, "XTRAFFIC") && strings.Contains(msg, "TEST1")
	}

	r.stop()

	for _, want := range []string{
		"test traffic: TEST1 to TEST3 around the own aircraft",
		"udp: localhost:" + port + ", no target yet (resolving names)",
		"udp: sending to 127.0.0.1:" + port,
	} {
		if !strings.Contains(out.String(), want) {
			t.Errorf("log without %q:\n%s", want, out.String())
		}
	}
}

var errSim = errors.New("no sim")

func failingSim(_ context.Context, _ *log.Logger, h simconnect.Handlers) { h.Failed(errSim) }

func TestRunInputSimError(t *testing.T) {
	t.Parallel()

	f := feed.New(feed.Outputs{}, testutil.Log(t))
	runInput(t.Context(), f, flags(t), input{sim: failingSim}, simSinks{},
		func() { t.Error("quit") }, testutil.Log(t))

	if st := f.Status(); st.Kind != feed.Failed || st.Err != errSim.Error() {
		t.Errorf("status %+v", st)
	}
}

// The sim's traffic is asked for unless -no-traffic or -test-traffic, which
// replaces it.
func TestRunInputTraffic(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		args []string
		want bool
	}{
		{nil, true},
		{[]string{"-no-traffic"}, false},
		{[]string{"-test-traffic"}, false},
	} {
		var got bool

		sim := func(_ context.Context, _ *log.Logger, h simconnect.Handlers) {
			got = h.Traffic != nil
		}

		f := feed.New(feed.Outputs{}, testutil.Log(t))
		runInput(t.Context(), f, flags(t, tc.args...), input{sim: sim}, simSinks{}, func() {},
			testutil.Log(t))

		if got != tc.want {
			t.Errorf("%q: traffic %v, want %v", tc.args, got, tc.want)
		}
	}
}

// The sim's fixes go to the routes, and a session's end tells them that
// those were its fixes, after the feed was told.
func TestRunInputFixes(t *testing.T) {
	t.Parallel()

	var (
		got   []simfixes.Fix
		ended bool
	)

	f := feed.New(feed.Outputs{}, testutil.Log(t))
	sim := func(_ context.Context, _ *log.Logger, h simconnect.Handlers) {
		h.Connected(true)
		h.Fixes(simfixes.VOR, make([]simfixes.Fix, 2))
		h.Connected(false)
	}
	sinks := simSinks{
		fixes:      func(_ simfixes.Kind, fixes []simfixes.Fix) { got = fixes },
		fixesEnded: func() { ended = !f.Status().Connected },
	}

	runInput(t.Context(), f, flags(t), input{sim: sim}, sinks, func() {}, testutil.Log(t))

	if len(got) != 2 || !ended {
		t.Errorf("%d fixes, ended %v", len(got), ended)
	}
}

// The menu marks the targets that sending to fails, and tells the host
// names not found.
func TestUDPText(t *testing.T) {
	t.Parallel()

	local := netip.MustParseAddrPort("127.0.0.1:49002")
	tablet := netip.MustParseAddrPort("192.168.1.23:4000")

	// The broadcasts of many networks, as auto's on a PC with WSL, Docker
	// and VirtualBox.
	many := []netip.AddrPort{
		local,
		netip.MustParseAddrPort("192.168.178.255:49002"),
		netip.MustParseAddrPort("172.17.255.255:49002"),
		netip.MustParseAddrPort("172.28.175.255:49002"),
		netip.MustParseAddrPort("192.168.56.255:49002"),
	}

	for _, tc := range []struct {
		to, failing []netip.AddrPort
		missing     []string
		want        string
	}{
		{nil, nil, nil, ""},
		{many, nil, nil, "127.0.0.1, 192.168.178.255, 172.17.255.255 and 2 more"},
		{many, many[4:], nil, "192.168.56.255 (failing), 127.0.0.1 and 3 more"},
		{many, many[2:], nil, "172.17.255.255 (failing) and 4 more, 2 failing"},
		{[]netip.AddrPort{local, tablet}, nil, nil, "127.0.0.1, 192.168.1.23:4000"},
		{
			[]netip.AddrPort{local, tablet},
			[]netip.AddrPort{tablet},
			nil,
			"127.0.0.1, 192.168.1.23:4000 (failing)",
		},
		{[]netip.AddrPort{local}, nil, []string{"ipad.local"}, "127.0.0.1, ipad.local (not found)"},
		{nil, nil, []string{"ipad.local:4000"}, "ipad.local:4000 (not found)"},
		{many, nil, []string{"ipad.local"}, "ipad.local (not found), 127.0.0.1 and 4 more"},
	} {
		// As long as the menu's line has room for after "UDP: ".
		if got := udpText(tc.to, tc.failing, tc.missing, 59); got != tc.want {
			t.Errorf("%v, failing %v: %q, want %q", tc.to, tc.failing, got, tc.want)
		}
	}
}

// The settings' switch decides whether the sim is asked for its traffic,
// as it is turned; without the switch, it always is.
func TestRunInputTrafficWanted(t *testing.T) {
	t.Parallel()

	var h simconnect.Handlers

	sim := func(_ context.Context, _ *log.Logger, got simconnect.Handlers) { h = got }
	f := feed.New(feed.Outputs{}, testutil.Log(t))

	runInput(t.Context(), f, flags(t), input{sim: sim}, simSinks{}, func() {}, testutil.Log(t))

	if h.TrafficWanted != nil {
		t.Error("without a switch: TrafficWanted set")
	}

	var sending atomic.Bool

	runInput(t.Context(), f, flags(t), input{sim: sim}, simSinks{trafficOn: &sending}, func() {},
		testutil.Log(t))

	for _, want := range []bool{false, true, false} {
		sending.Store(want)

		if h.TrafficWanted == nil || h.TrafficWanted() != want {
			t.Errorf("switch %v: not told", want)
		}
	}
}

func TestSessionEndQuits(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct{ auto, watched, gaveUp, want bool }{
		{false, false, false, false},
		{false, true, true, false},
		{true, false, false, true},
		{true, true, false, false}, // MSFS's own exit ends the app
		{true, true, true, true},   // but no longer
	} {
		gaveUp := func() bool { return tc.gaveUp }
		if got := sessionEndQuits(tc.auto, tc.watched, gaveUp)(); got != tc.want {
			t.Errorf("sessionEndQuits(auto %v, watched %v, gave up %v) = %v",
				tc.auto, tc.watched, tc.gaveUp, got)
		}
	}
}

// The sim's pause reaches the feed: the aircraft's time stopped doesn't
// count meanwhile.
func TestStartFeedPaused(t *testing.T) {
	t.Parallel()

	conn := testutil.ListenUDP(t)

	synctest.Test(t, func(t *testing.T) {
		done := make(chan struct{})
		sim := func(ctx context.Context, _ *log.Logger, h simconnect.Handlers) {
			stopped := position.Sample{Lat: 51, Lon: 12, OnGround: true}

			h.Connected(true)
			h.Live(true)
			h.Update(stopped)
			h.Paused(true)

			for range 10 {
				time.Sleep(time.Second)
				h.Update(stopped)
			}

			close(done)
			<-ctx.Done()
		}

		r, err := startFeed(
			t.Context(),
			flags(t, "-udp", conn.LocalAddr().String()),
			input{sim: sim},
			testutil.Log(t),
		)
		if err != nil {
			t.Fatal(err)
		}
		defer r.stop()

		<-done

		if got, _ := r.feed.Flight(); got.Stopped != 0 {
			t.Errorf("paused, stopped for %v", got.Stopped)
		}
	})
}

func TestStartFeedQuit(t *testing.T) {
	t.Parallel()

	sim := func(ctx context.Context, _ *log.Logger, h simconnect.Handlers) {
		h.Ended()
		<-ctx.Done()
	}

	conn := testutil.ListenUDP(t)

	for _, quits := range []bool{false, true} {
		synctest.Test(t, func(t *testing.T) {
			c := flags(t, "-udp", conn.LocalAddr().String())

			r, err := startFeed(
				t.Context(),
				c,
				input{sim: sim, quitOnSessionEnd: func() bool { return quits }},
				testutil.Log(t),
			)
			if err != nil {
				t.Fatal(err)
			}
			defer r.stop()

			synctest.Wait()

			select {
			case <-r.quit:
				if !quits {
					t.Error("quit when the session ended, without quitOnSessionEnd")
				}
			default:
				if quits {
					t.Error("no quit when the session ended, with quitOnSessionEnd")
				}
			}
		})
	}
}

// SkyDemon's routes go to the G1000 unless -no-route, which the plugin is
// told of then, and to the GTN when it is installed below programData.
func TestStartFeedRoutes(t *testing.T) {
	t.Parallel()

	conn := testutil.ListenUDP(t)
	programData := t.TempDir()

	err := os.MkdirAll(filepath.Join(programData, "TDS", "GTNXi", "FPL"), 0o700)
	if err != nil {
		t.Fatal(err)
	}

	for _, noRoute := range []bool{false, true} {
		synctest.Test(t, func(t *testing.T) {
			args := []string{
				"-udp", conn.LocalAddr().String(), "-routes", t.TempDir(),
			}
			if noRoute {
				args = []string{"-udp", conn.LocalAddr().String(), "-no-route"}
			}

			c := flags(t, args...)
			called := make(chan routeLinks, 1)

			routes := func(ctx context.Context, _ *config, links routeLinks, _ *log.Logger) {
				called <- links

				<-ctx.Done()
			}

			var checks atomic.Int32

			src := input{
				sim: idleSim, routes: routes, programData: programData,
				gtnCheck: &folderCheck{
					told: "for links before each write",
					safe: func(string) error {
						checks.Add(1)

						return nil
					},
				},
			}

			r, err := startFeed(t.Context(), c, src, testutil.Log(t))
			if err != nil {
				t.Fatal(err)
			}
			defer r.stop()

			synctest.Wait()

			// The tray's File on VATSIM, Copy ICAO flight plan, Plan in
			// SimBrief, Route for the avionics and Save route for MSFS, off with -no-route.
			updates := appupdate.New(updateConfig(c, "", r.settings, notRunning, testutil.Log(t)))

			opts := trayOptions(c, r, updates, "", "", testutil.Log(t))
			if (opts.VATSIM == nil) != noRoute || (opts.SimBrief == nil) != noRoute ||
				(opts.UseRoute == nil) != noRoute || (opts.MSFSPlan == nil) != noRoute ||
				(opts.CopyPlan == nil) != noRoute || (opts.Charts == nil) != noRoute ||
				(opts.Planner == nil) != noRoute {
				t.Errorf("-no-route %v: VATSIM %v, SimBrief %v, avionics %v, MSFS %v, "+
					"copy %v, Charts %v, planner %v", noRoute,
					opts.VATSIM != nil, opts.SimBrief != nil, opts.UseRoute != nil,
					opts.MSFSPlan != nil, opts.CopyPlan != nil, opts.Charts != nil,
					opts.Planner != nil)
			}

			// Save a problem report, also with that.
			if opts.Report == nil {
				t.Error("no problem report")
			}

			select {
			case links := <-called:
				// With -no-route, only to tell the plugin that they are
				// off: without the GTN.
				if noRoute != (links.gtn == nil) {
					t.Fatalf("-no-route %v: GTN %v", noRoute, links.gtn)
				}

				if noRoute {
					break
				}

				// The GTN's writer asks the input's check before writing,
				// the plan and the user waypoints each.
				links.gtn.SetFileRoute(&route.Route{
					Name:   "Test",
					Points: []route.Point{{Lat: 51, Lon: 12}, {Lat: 52, Lon: 13}},
				}, true, nil)

				if n := checks.Load(); n != 2 {
					t.Errorf("GTN folder checked %d times, want twice", n)
				}
			default:
				t.Error("routes not handed over")
			}
		})
	}
}

// The sim's airports reach the GTN, whose plan of a route gets their
// codes.
func TestStartFeedRoutesGTN(t *testing.T) {
	t.Parallel()

	conn := testutil.ListenUDP(t)
	programData := t.TempDir()
	fpl := filepath.Join(programData, "TDS", "GTNXi", "FPL")

	err := os.MkdirAll(fpl, 0o700)
	if err != nil {
		t.Fatal(err)
	}

	synctest.Test(t, func(t *testing.T) {
		c := flags(
			t,
			"-udp",
			conn.LocalAddr().String(),
			"-routes",
			t.TempDir(),
		)
		sim := func(ctx context.Context, _ *log.Logger, h simconnect.Handlers) {
			h.Airports([]position.Airport{{Ident: "LIPH", Lat: 45.6484, Lon: 12.1944}})
			<-ctx.Done()
		}
		routes := func(ctx context.Context, _ *config, links routeLinks, _ *log.Logger) {
			links.gtn.SetFileRoute(&route.Route{
				ID: "1", Name: "Treviso", LevelFt: 0, VFR: true,
				Points: []route.Point{
					{Lat: 45.6484, Lon: 12.1944, Aerodrome: true},
					{Lat: 45.4, Lon: 11.85, Aerodrome: false},
				},
			}, true, nil)
			<-ctx.Done()
			links.gtn.Close()
		}

		src := input{sim: sim, routes: routes, programData: programData}

		r, err := startFeed(t.Context(), c, src, testutil.Log(t))
		if err != nil {
			t.Fatal(err)
		}
		defer r.stop()

		synctest.Wait()

		b, err := os.ReadFile(filepath.Join(fpl, gtn.Name+".gfp"))
		if err != nil || !strings.HasPrefix(string(b), "FPN/RI:F:LIPH,") {
			t.Errorf("plan %q, %v", b, err)
		}
	})
}

// The end waits for the routes alongside the rest: routesWait at most,
// not shutdownWait more.
func TestStopWaitsOnce(t *testing.T) {
	t.Parallel()

	conn := testutil.ListenUDP(t)

	synctest.Test(t, func(t *testing.T) {
		stuck := make(chan struct{})
		defer close(stuck)

		sim := func(context.Context, *log.Logger, simconnect.Handlers) { <-stuck }
		routes := func(context.Context, *config, routeLinks, *log.Logger) { <-stuck }

		c := flags(
			t,
			"-udp",
			conn.LocalAddr().String(),
			"-routes",
			t.TempDir(),
		)
		l, out := testutil.Logger()

		r, err := startFeed(t.Context(), c, input{sim: sim, routes: routes}, l)
		if err != nil {
			t.Fatal(err)
		}

		start := time.Now()

		r.stop()

		if took := time.Since(start); took != routesWait {
			t.Errorf("stop took %v, want %v", took, routesWait)
		}

		for _, want := range []string{"the background work", "the routes"} {
			if !strings.Contains(out.String(), "shutdown: gave up waiting for "+want) {
				t.Errorf("log %q, want %q", out.String(), want)
			}
		}
	})
}

// The plugin's update as MSFS closed gets pluginInstallWait of the end's
// wait for itself, also once MSFS took nearly msfsExitWait to be gone: it
// isn't cut off halfway, which would leave MSFS without the plugin.
func TestStopLeavesInstallTime(t *testing.T) {
	t.Parallel()

	conn := testutil.ListenUDP(t)

	synctest.Test(t, func(t *testing.T) {
		var installed atomic.Bool

		routes := func(ctx context.Context, _ *config, _ routeLinks, _ *log.Logger) {
			<-ctx.Done()

			closing := time.Now().Add(msfsExitWait - msfsExitPoll)
			running := func() bool { return time.Now().Before(closing) }

			if background.Gone(running, msfsExitWait, msfsExitPoll, endingOf(ctx)) {
				// A slow install, e.g. retrying while a virus scanner holds
				// a file.
				time.Sleep(pluginInstallWait - time.Second)
				installed.Store(true)
			}
		}

		c := flags(t, "-udp", conn.LocalAddr().String(), "-routes",
			t.TempDir())

		r, err := startFeed(t.Context(), c, input{sim: idleSim, routes: routes},
			testutil.Log(t))
		if err != nil {
			t.Fatal(err)
		}

		r.stop()

		if !installed.Load() {
			t.Error("the install was cut off")
		}
	})
}

// As Windows ends the session, from the tray or the console, the end
// waits sessionEndWait at most, which the routes are told, also when it
// comes as an end for another reason already waits, e.g. MSFS closing as
// the session ends; a stop after it waits no more.
func TestEndSessionWaitsLess(t *testing.T) {
	t.Parallel()

	conn := testutil.ListenUDP(t)

	for _, from := range []string{"tray", "console", "tray after a stop", "console after a stop"} {
		synctest.Test(t, func(t *testing.T) {
			stuck := make(chan struct{})
			defer close(stuck)

			var told atomic.Bool

			routes := func(ctx context.Context, _ *config, _ routeLinks, _ *log.Logger) {
				<-ctx.Done()
				<-endingOf(ctx)
				told.Store(sessionEnding(ctx))
				<-stuck
			}

			c := flags(
				t,
				"-udp",
				conn.LocalAddr().String(),
				"-routes",
				t.TempDir(),
			)

			parent, ending := withEnding(t.Context())

			parent, cancel := context.WithCancelCause(parent)
			defer cancel(nil)

			r, err := startFeed(parent, c, input{sim: idleSim, routes: routes},
				testutil.Log(t))
			if err != nil {
				t.Fatal(err)
			}

			stopped := make(chan struct{})

			if strings.HasSuffix(from, "after a stop") {
				go func() {
					r.stop()
					close(stopped)
				}()

				time.Sleep(time.Second)
			} else {
				close(stopped)
			}

			start := time.Now()

			if strings.HasPrefix(from, "tray") {
				r.endSession()
			} else {
				ending.signal()
				cancel(errSessionEnd)
				r.stop()
			}

			r.stop()
			<-stopped

			if took := time.Since(start); took != sessionEndWait || !told.Load() {
				t.Errorf("%s: the end took %v, want %v; routes told %v",
					from, took, sessionEndWait, told.Load())
			}
		})
	}
}

// fakeOutput is a UDP output that records being closed.
type fakeOutput struct{ closed atomic.Bool }

func (*fakeOutput) WriteToUDPAddrPort(b []byte, _ netip.AddrPort) (int, error) {
	return len(b), nil
}

func (o *fakeOutput) Close() error {
	if o.closed.Swap(true) {
		return os.ErrClosed
	}

	return nil
}

// The shutdown gives up on background work that doesn't end, after
// shutdownWait, and closes the socket anyway.
func TestShutdownGivesUp(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		var udp fakeOutput

		outs := &outputs{UDP: &udp}

		var work sync.WaitGroup

		stuck := make(chan struct{})
		defer close(stuck)

		work.Go(func() {
			<-stuck
		})

		l, out := testutil.Logger()
		start := time.Now()

		go func() {
			synctest.Wait()

			if udp.closed.Load() {
				t.Error("UDP closed while waiting")
			}
		}()

		outs.shutdown(&work, nil, l)

		if took := time.Since(start); took != shutdownWait {
			t.Errorf("shutdown took %v, want %v", took, shutdownWait)
		}

		if want := "shutdown: gave up waiting for the background work"; !strings.Contains(
			out.String(),
			want,
		) {
			t.Errorf("log %q, want %q", out.String(), want)
		}

		if !udp.closed.Load() {
			t.Error("UDP not closed")
		}
	})
}

// msfsClosed tells that the app stops because MSFS closed: once the
// session ended with MSFS, or once the MSFS process watched exited.
func TestLinksOfMSFSClosed(t *testing.T) {
	t.Parallel()

	f := feed.New(feed.Outputs{}, testutil.Log(t))
	c := flags(t)
	quits := 0

	links, quit := linksOf(f, c, input{}, func() { quits++ }, testutil.Log(t))
	if links.msfsClosed() {
		t.Error("closed at the start")
	}

	quit()

	if !links.msfsClosed() || quits != 1 {
		t.Errorf("after quit: closed %v, %d quits", links.msfsClosed(), quits)
	}

	var exited atomic.Bool

	links, _ = linksOf(
		f,
		c,
		input{msfsExited: exited.Load},
		func() { t.Error("quit") },
		testutil.Log(t),
	)
	if links.msfsClosed() {
		t.Error("closed while MSFS runs")
	}

	exited.Store(true)

	if !links.msfsClosed() {
		t.Error("MSFS's exit not seen")
	}
}

// The route server learns the aircraft's flight from the feed, to tell
// which route of a file of several is flown.
func TestLinksOfFlight(t *testing.T) {
	t.Parallel()

	f := feed.New(feed.Outputs{}, testutil.Log(t))
	links, _ := linksOf(f, flags(t), input{}, func() {}, testutil.Log(t))

	if _, ok := links.flight(); ok {
		t.Error("a flight before the sim's")
	}

	f.SetLive(true)
	f.Update(position.Sample{Lat: 51, Lon: 12, OnGround: true})

	if got, ok := links.flight(); !ok || got.Sample.Lat != 51 || !got.Sample.OnGround {
		t.Errorf("flight %+v, %v", got, ok)
	}
}

// The route server learns the sim's flight from the feed, by the server
// link, for the plugins to tell a flight MSFS restarted.
func TestLinksOfSimFlight(t *testing.T) {
	t.Parallel()

	f := feed.New(feed.Outputs{}, testutil.Log(t))
	links, _ := linksOf(f, flags(t), input{}, func() {}, testutil.Log(t))

	if links.server.simFlight == nil || links.server.simFlight() != 0 {
		t.Fatal("a sim's flight before the sim's")
	}

	f.SetLive(true)

	if got := links.server.simFlight(); got != 1 {
		t.Errorf("sim's flight %d, want 1", got)
	}
}

// The EFB app is told of a SkyDemon that isn't connected by the server
// link, and of none before one runs.
func TestLinksOfNotConnected(t *testing.T) {
	t.Parallel()

	l := testutil.Log(t)
	links, _ := linksOf(feed.New(feed.Outputs{}, l), flags(t), input{}, func() {}, l)

	if got := commonConfig(links, l).NotConnected; got == nil || got() != "" {
		t.Error("not linked, or told without a target")
	}
}

// The route server hands the feed the sim's METARs, by the server link,
// which it wants while GDL90 goes over UDP, to a target, in a flight.
func TestLinksOfWeather(t *testing.T) {
	t.Parallel()

	f := feed.New(feed.Outputs{UDP: discardUDP{}, Name: "T"}, testutil.Log(t))
	f.SetTargets([]netip.AddrPort{netip.MustParseAddrPort("127.0.0.1:49002")}, nil)
	links, _ := linksOf(f, flags(t), input{}, func() {}, testutil.Log(t))

	if links.server.weather == nil || links.server.weather.WeatherSet() != 0 {
		t.Fatal("the feed's weather not linked, or wanted without a flight")
	}

	f.SetLive(true)

	if links.server.weather.WeatherSet() == 0 {
		t.Fatal("the feed's weather not linked")
	}

	f.SetGDL90(false)

	if links.server.weather.WeatherSet() != 0 {
		t.Error("weather wanted with GDL90 off")
	}
}

// The sim's fixes wait for MSFS while a session with MSFS itself is up,
// not the demo's, which counts as connected for the GTN.
func TestLinksOfMSFS(t *testing.T) {
	t.Parallel()

	f := feed.New(feed.Outputs{}, testutil.Log(t))
	c := flags(t)

	links, _ := linksOf(f, c, input{}, func() {}, testutil.Log(t))
	if links.fixes == nil || links.msfs() {
		t.Fatalf("store %v, MSFS before it connected", links.fixes)
	}

	f.SetConnected(true)

	if !links.msfs() || !links.connected() {
		t.Error("MSFS connected not seen")
	}

	c.demo = true

	if links.msfs() || !links.connected() {
		t.Errorf("demo: MSFS %v, connected %v", links.msfs(), links.connected())
	}
}

func idleSim(ctx context.Context, _ *log.Logger, _ simconnect.Handlers) { <-ctx.Done() }

// MSFS exited when the watched context is done, but not when its parent
// is, e.g. by Ctrl+C in the console.
func TestMSFSExited(t *testing.T) {
	t.Parallel()

	if msfsExited(t.Context(), t.Context(), false) != nil {
		t.Error("not watched, yet a check")
	}

	parent, stop := context.WithCancel(t.Context())
	watched, exit := context.WithCancel(parent)

	exited := msfsExited(parent, watched, true)
	if exited() {
		t.Error("exited while running")
	}

	exit()

	if !exited() {
		t.Error("exit not seen")
	}

	stop()

	if exited() {
		t.Error("the console's end taken for MSFS's")
	}
}

// newest never blocks, and hands on the last value sent.
func TestNewest(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		ctx, cancel := context.WithCancel(t.Context())

		var (
			work sync.WaitGroup
			got  []int
		)

		block := make(chan struct{})
		send := newest(ctx, &work, func(v int) {
			<-block

			got = append(got, v)
		})

		send(1) // being handed on, blocked
		synctest.Wait()

		for v := 2; v <= 5; v++ {
			send(v) // each replacing the one before
		}

		close(block)
		synctest.Wait()
		cancel()
		work.Wait()

		if len(got) != 2 || got[0] != 1 || got[1] != 5 {
			t.Errorf("handed on %v", got)
		}
	})
}

// A value sent just before ctx is done is still handed on, whichever of
// the two the goroutine sees first.
func TestNewestAtEnd(t *testing.T) {
	t.Parallel()

	for range 50 {
		synctest.Test(t, func(t *testing.T) {
			ctx, cancel := context.WithCancel(t.Context())

			var (
				work sync.WaitGroup
				got  []int
			)

			block := make(chan struct{})
			send := newest(ctx, &work, func(v int) {
				<-block

				got = append(got, v)
			})

			send(1)
			synctest.Wait()
			send(2) // waits while 1 is handed on
			cancel()
			close(block)
			work.Wait()

			if len(got) != 2 || got[1] != 2 {
				t.Errorf("handed on %v", got)
			}
		})
	}
}

// errTray is a failure to show the tray icon.
var errTray = errors.New("Shell_NotifyIcon failed")

// A tray that can't be shown, or stopped working later, leads with what
// to do, then the Windows error.
func TestTrayFailedText(t *testing.T) {
	t.Parallel()

	err := errTray

	if got, want := trayFailedText(err, `C:\x\SkyDemonConnect.log`),
		"Couldn't show the tray icon; see the log, C:\\x\\SkyDemonConnect.log.\n\n"+
			"Shell_NotifyIcon failed"; got != want {
		t.Errorf("%q, want %q", got, want)
	}

	if got := trayFailedText(err, ""); !strings.HasPrefix(got, "Couldn't show the tray icon.\n\n") {
		t.Errorf("without a log: %q", got)
	}

	// It says it stopped once.
	stopped := fmt.Errorf("%w: GetMessage: %w", tray.ErrStopped, errTray)
	if got, want := trayFailedText(stopped, `C:\x\SkyDemonConnect.log`),
		"The tray icon stopped working, so SkyDemonConnect quit; see the log, "+
			"C:\\x\\SkyDemonConnect.log.\n\nGetMessage: Shell_NotifyIcon failed"; got != want {
		t.Errorf("stopped: %q, want %q", got, want)
	}
}

// The routes get the app's SimBrief import for the EFB app, the tray's,
// and what answers its questions.
func TestStartFeedImportsForEFB(t *testing.T) {
	t.Parallel()

	conn := testutil.ListenUDP(t)
	got := make(chan bool, 1)

	routes := func(_ context.Context, _ *config, links routeLinks, _ *log.Logger) {
		got <- links.server.importer != nil && links.server.answer != nil &&
			links.server.window != nil && links.server.window.withMSFS.Load()
	}

	r, err := startFeed(
		t.Context(),
		flags(t, "-udp", conn.LocalAddr().String(), "-routes",
			t.TempDir(), "-efb-window"),
		input{sim: idleSim, routes: routes},
		testutil.Log(t),
	)
	if err != nil {
		t.Fatal(err)
	}

	defer r.stop()

	if !<-got || r.settings.useWindow == nil || r.settings.useNewPlans == nil {
		t.Error("no import or window for the EFB app")
	}
}

// The openAIP key changed counts for the routes, and applies at once
// only while the route server runs, whose namer reads it: not once one
// that tells only why runs in its place, e.g. without a Documents
// folder. Without routes nothing is told.
func TestKeyChangedOf(t *testing.T) {
	t.Parallel()

	var changes atomic.Uint64

	link := testLink(testutil.Log(t))

	if keyChangedOf(&changes, link, false) != nil {
		t.Error("told without routes")
	}

	changed := keyChangedOf(&changes, link, true)
	if !changed() || changes.Load() != 1 {
		t.Errorf("served: %d changes", changes.Load())
	}

	link.servesOff()

	if changed() || changes.Load() != 2 {
		t.Errorf("no namer: %d changes", changes.Load())
	}
}

// errNotFetched is a plan's fetch that never happens.
var errNotFetched = errors.New("not fetched")

// The airframes noted while their file couldn't be read are written as
// the imports close, see closeImports.
func TestCloseImportsFlushesAirframes(t *testing.T) {
	t.Parallel()

	dir, l := t.TempDir(), testutil.Log(t)
	path := filepath.Join(dir, simbriefimport.AirframesFile)

	// A link to itself, which can't be read.
	err := os.Symlink(path, path)
	if err != nil {
		t.Skip("links can't be made:", err)
	}

	u, err := simbrief.ParseUser("pilot")
	if err != nil {
		t.Fatal(err)
	}

	link := newServerLink(nil, dir, l)
	link.fetched(&simbrief.Plan{
		Registration: "DEXXX", AircraftType: "C182",
		AirframeID: "123456_1582090020", AirframeType: "C182",
	}, u)

	imports, err := simbriefimport.New(simbriefimport.Config{
		Log: l, AppDir: dir, Routes: func() (string, error) { return t.TempDir(), nil },
		Latest: func(context.Context, simbrief.User) (*simbrief.Plan, error) {
			return nil, errNotFetched
		},
		Docs: func() (string, error) { return t.TempDir(), nil },
		Home: func() (string, error) { return t.TempDir(), nil },
		MSFS: notRunning,
		Tell: func(*balloon.Balloon, func() bool) {},
	})
	if err == nil {
		err = os.Remove(path)
	}

	if err != nil {
		t.Fatal(err)
	}

	closeImports(imports, link)()

	if got := simbriefimport.NewAirframes(dir, l).Of("D-EXXX", u); len(got) != 1 {
		t.Errorf("airframes kept %+v", got)
	}
}

// Plan in SimBrief's units are those of the plan simbriefOf's import
// fetched last: kg before one, pounds once an import of the tray's fetched
// one in pounds; its airframe is the one of that plan's registration,
// kept in the app's folder, of the SimBrief user set up. Not parallel:
// the app's folder is the test's, with its SimBrief user, and the routes
// go into one of the test's. The user's profile is left alone, and the
// tray's import, unlike the EFB app's, doesn't look for the Documents
// folder: on Windows, it would fail with another profile, and Windows
// would keep that failure for the other tests.
func TestSimBriefUnitsWired(t *testing.T) {
	cache := t.TempDir()
	t.Setenv("LOCALAPPDATA", cache)

	// os.UserCacheDir's elsewhere: XDG_CACHE_HOME, or HOME/Library/Caches.
	for _, env := range []string{"XDG_CACHE_HOME", "HOME"} {
		t.Setenv(env, cache)
	}

	dir := appDir()
	if !strings.HasPrefix(dir, cache) {
		t.Fatalf("the app's folder %s isn't the test's", dir)
	}

	err := os.MkdirAll(dir, 0o700)
	if err == nil {
		err = os.WriteFile(filepath.Join(dir, simbriefimport.UserFile), []byte("pilot\n"), 0o600)
	}

	if err != nil {
		t.Fatal(err)
	}

	l, out := testutil.Logger()
	links := testLinks(t, nil)
	// The app's folder, as the app has it.
	links.server = newServerLink(links.server.airports, dir, l)
	links.server.setup, links.server.setupLoads = offSetup{}, offSetup{}
	links.server.setupNext, links.server.setupBug = offSetup{}, offSetup{}
	links.server.setupRefuel = offSetup{}
	// No Documents folder for the notices either.
	links.notices = notice.New(&notice.Config{Running: notRunning, Log: l})
	c := &config{routes: t.TempDir()}

	var fetches atomic.Int32

	imports := simbriefOf(c, &links,
		func(context.Context, simbrief.User) (*simbrief.Plan, error) {
			fetches.Add(1)

			return &simbrief.Plan{
				Pounds: true, Registration: "DEXXX", AircraftType: "C182",
				AirframeID: "123456_1582090020", AirframeType: "C182",
			}, nil
		}, l)
	defer imports.Close()

	var cfg routeserver.Config

	links.server.configure(&cfg)

	// Nothing to open yet.
	done, err := cfg.OpenPlan(t.Context())
	if err == nil {
		t.Errorf("opened %+v", done)
	}

	if got := pounds(&cfg); got != "not known" {
		t.Fatalf("before a plan: %s", got)
	}

	imports.ForTray(func(string, bool) {}, func(string) {}, func(string, func(bool, bool)) {})

	if !testutil.WaitFor(func() bool { return pounds(&cfg) == "lb" }) ||
		fetches.Load() != 1 {
		t.Errorf("%d fetches, %s", fetches.Load(), pounds(&cfg))
	}

	// The tray's import replies in a balloon, through the notices.
	var b *balloon.Balloon

	if !testutil.WaitFor(func() bool {
		b = links.notices.Next()

		return b != nil
	}) || !strings.HasPrefix(b.Text, "Saved SimBrief's plan ") {
		t.Errorf("reply %+v", b)
	}

	// It asked Windows which program opens SkyDemon's routes.
	if !strings.Contains(out.String(), "simbrief: Open in SkyDemon is") ||
		strings.Contains(out.String(), "no program to open it") {
		t.Errorf("no program:\n%s", out)
	}

	// Noted before the units, so by now.
	want := []forms.SimBriefAirframe{{ID: "123456_1582090020", Type: "C182", ICAO: "C182"}}
	if got := cfg.SimBriefAirframes("D-EXXX"); !slices.Equal(got, want) {
		t.Errorf("airframes %+v", got)
	}

	// Kept for the next start, but not for another SimBrief user: written
	// once noted, which the units, kept there too, may tell first.
	if !testutil.WaitFor(func() bool {
		_, err := os.Stat(filepath.Join(dir, simbriefimport.AirframesFile))

		return err == nil
	}) {
		t.Error("airframes not kept")
	}

	err = os.WriteFile(filepath.Join(dir, simbriefimport.UserFile), []byte("other\n"), 0o600)
	if err != nil {
		t.Fatal(err)
	}

	if got := cfg.SimBriefAirframes("D-EXXX"); got != nil {
		t.Errorf("another user's airframes %+v", got)
	}
}

// The app looks for new SimBrief plans by itself, unless its settings say
// not to, while MSFS runs, knows the routes sent to SimBrief, and tells
// through the notices, none kept for the next start.
//
//nolint:paralleltest // the app's folder is the test's, by t.Setenv
func TestSimBriefNewPlansWired(t *testing.T) {
	cache := t.TempDir()
	for _, env := range []string{"LOCALAPPDATA", "XDG_CACHE_HOME", "HOME"} {
		t.Setenv(env, cache)
	}

	err := os.MkdirAll(appDir(), 0o700)
	if err != nil {
		t.Fatal(err)
	}

	testutil.WriteFile(t, filepath.Join(appDir(), simbriefimport.UserFile), "pilot")

	routes := t.TempDir()

	for _, off := range []bool{true, false} {
		synctest.Test(t, func(t *testing.T) {
			l := testutil.Log(t)
			links := testLinks(t, nil)
			links.connected = func() bool { return true }
			links.notices = notice.New(&notice.Config{Running: notRunning, Log: l})
			looks := 0

			imports := simbriefOf(&config{routes: routes, noSimBriefAuto: off}, &links,
				func(context.Context, simbrief.User) (*simbrief.Plan, error) {
					looks++

					return &simbrief.Plan{
						Origin: "EDDK", Destination: "EDLN", Generated: time.Now(),
					}, nil
				}, l)

			var cfg routeserver.Config

			links.server.configure(&cfg)
			cfg.SimBriefOpened("EDDK", "EDLN")

			ctx, cancel := context.WithCancel(t.Context())
			ended := make(chan struct{})

			go func() {
				imports.Run(ctx)
				close(ended)
			}()

			time.Sleep(165 * time.Second)
			cancel()
			<-ended

			n := links.notices.Take()
			if off && (looks != 0 || n != nil) || !off && (looks != 3 || n == nil ||
				n.Title != "SimBrief plan left in SimBrief" || n.Key != simbriefNotice ||
				n.Stale == nil) {
				t.Errorf("off %v: asked %d times, told %+v", off, looks, n)
			}
		})
	}
}

// The SimBrief import's Config is whole, see newSimBriefImport, and the
// route server's has all of it, see simbriefOf.
func TestSimBriefImportWired(t *testing.T) {
	t.Parallel()

	l, links := testutil.Log(t), testLinks(t, nil)
	if newSimBriefImport(&config{}, &links, simbrief.New("test", "test").Latest, l) == nil {
		t.Fatal("no import")
	}

	_ = simbriefOf(&config{}, &links, simbrief.New("test", "test").Latest, l)

	var cfg routeserver.Config

	links.server.configure(&cfg)

	if cfg.Importer == nil || cfg.Answer == nil || cfg.OpenPlan == nil ||
		cfg.SimBriefOpened == nil || cfg.SimBriefOver == nil || cfg.SimBriefPlanned == nil {
		t.Errorf("the route server without the import's: %+v", &cfg)
	}
}

// The EFB app can't get the notices while no route server runs, or one
// that can't prove its answers: the routes' port taken, the token
// unread.
func TestNoticesUnreachable(t *testing.T) {
	t.Parallel()

	links := testLinks(t, nil)
	links.saved = new(savedFile)
	h := noticesOf(&links)

	if h.Unreachable() {
		t.Error("unreachable at first")
	}

	links.problems.set(problemRefused)

	if h.Unreachable() {
		t.Error("unreachable with the plugin's update refused")
	}

	links.problems.set(problemPort)

	if !h.Unreachable() {
		t.Error("reachable with the port taken")
	}

	links.problems.portFree()
	links.problems.set(problemToken)

	if !h.Unreachable() {
		t.Error("reachable with the token unread")
	}

	// The plugin installed anew with the new token, see newUpkeep.
	links.problems.end(problemToken)

	if h.Unreachable() {
		t.Error("unreachable once the plugin has the token")
	}

	links.problems.set(problemServe)

	if !h.Unreachable() {
		t.Error("reachable with the port not listened on")
	}

	links.problems = new(routeProblems)
	links.server.servesOff()

	if h.Unreachable() {
		t.Error("unreachable with a server that tells why in the route server's place")
	}
}

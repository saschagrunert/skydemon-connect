package main

import (
	"context"
	"errors"
	"fmt"
	"io"
	"log"
	"net"
	"net/netip"
	"os"
	"slices"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/demo"
	"github.com/saschagrunert/skydemon-connect/internal/feed"
	"github.com/saschagrunert/skydemon-connect/internal/foreflight"
	"github.com/saschagrunert/skydemon-connect/internal/gtn"
	"github.com/saschagrunert/skydemon-connect/internal/logfile"
	"github.com/saschagrunert/skydemon-connect/internal/position"
	"github.com/saschagrunert/skydemon-connect/internal/serial"
	"github.com/saschagrunert/skydemon-connect/internal/simconnect"
	"github.com/saschagrunert/skydemon-connect/internal/simfixes"
	"github.com/saschagrunert/skydemon-connect/internal/targets"
	"github.com/saschagrunert/skydemon-connect/internal/tray"
)

const (
	shutdownWait = 2 * time.Second
	// How long the end waits for the routes, whose plugin may be
	// updated once MSFS is gone: longer than the rest, as a package cut
	// off halfway is missing at MSFS's next start.
	routesWait = 10 * time.Second
	// sessionEndWait is how long the end waits for the routes as Windows
	// ends the session: well below the 5 s after which Windows ends the
	// process, which is why no plugin update is started then.
	sessionEndWait = 3 * time.Second
	// instanceWait is how long a start by MSFS waits for another copy to
	// end, as one does for up to routesWait after MSFS closed, while it
	// updates the plugin: MSFS started again meanwhile would otherwise
	// find it still running and start none. startWait is how long any
	// other start waits, e.g. right after Quit, for a copy that, usually,
	// neither updates the plugin nor waits for a form or an import: its
	// shutdown, and a moment to close and log. instancePoll is how often
	// it is asked.
	instanceWait = routesWait + 5*time.Second
	startWait    = shutdownWait + time.Second
	instancePoll = 250 * time.Millisecond
	// takeOverWait is how long a start that asked another copy to quit,
	// see takeOver, waits for it: longer than instanceWait, as that copy
	// may update the plugin as it ends, and MSFS would else be left with
	// none.
	takeOverWait = 30 * time.Second
	// How often "auto" UDP targets and host names follow network changes
	// (Wi-Fi reconnects, a laptop changing networks, a tablet's new
	// address).
	targetRefresh = 10 * time.Second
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

// outputs are the opened destinations.
type outputs struct {
	// Outputs is what the feed sends to. UDP and Serial are set only when
	// open, and are closed by shutdown.
	feed.Outputs

	resolver *targets.Resolver
	// targets are the UDP destinations at the start: the ones that need no
	// name lookup, so that nothing waits for a tablet that is off.
	targets targets.List
}

// nmeaText describes the NMEA output, e.g. "COM11 at 115200 baud".
func nmeaText(c *config) string { return fmt.Sprintf("%s at %d baud", c.com, c.baud) }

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
// once ending is closed, whichever ends first.
func waitFor(
	work *sync.WaitGroup,
	wait time.Duration,
	ending <-chan struct{},
	what string,
	l *log.Logger,
) {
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
			return
		case <-ending:
			ending = nil

			if time.Now().Add(sessionEndWait).Before(deadline) {
				timer.Reset(sessionEndWait)
			}
		case <-timer.C:
			l.Printf("shutdown: gave up waiting for the %s", what)

			return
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

// openOutputs opens what c, as validated by parseFlags, sends to.
func openOutputs(c *config, l *log.Logger) (*outputs, error) {
	spec := c.spec
	outs := &outputs{
		UDP:        nil,
		Name:       c.name,
		NoAttitude: c.noAttitude,
		NoGDL90:    c.noGDL90,
		Serial:     nil,
		SerialName: c.com,
		resolver:   spec.Resolver(l),
		targets:    nil,
	}

	if !spec.Empty() {
		// Go enables SO_BROADCAST on IPv4 UDP sockets.
		conn, err := net.ListenUDP("udp4", nil)
		if err != nil {
			return nil, fmt.Errorf("udp: %w", err)
		}

		outs.UDP, outs.targets = conn, outs.resolver.Known()

		// Only host names: none is known before they are looked up.
		to := "sending to " + outs.targets.String()
		if len(outs.targets) == 0 {
			to = "no target yet (resolving names)"
		}

		l.Printf("udp: %s, %s", spec.Describe(), to)
	}

	if c.com != "" {
		// A missing port is opened once it is there.
		outs.Serial = serial.Open(c.com, c.baud)

		l.Printf("nmea: RMC/GGA/GSA to %s", nmeaText(c))
	}

	return outs, nil
}

// running is a started feed.
type running struct {
	feed *feed.Feed
	// quit is closed when the app should exit: once parent is done, or
	// once a SimConnect session ended, with quitOnSessionEnd.
	quit <-chan struct{}
	// stop ends the background work and closes the outputs: the COM port
	// at once, the UDP socket once the work ended, so that the SimConnect
	// session closes cleanly, or after shutdownWait. endSession does so
	// as Windows ends the session, see ending, also cutting short a stop
	// already waiting.
	stop, endSession func()
	// destinations lists where positions go, for the tray's menu.
	destinations func() []string
	// vatsim opens VATSIM's flight plan form for the newest route, for the
	// tray, which gets what to tell instead, and simbrief SimBrief's
	// dispatch page; nil with -no-route.
	vatsim, simbrief func(report func(text string, isErr bool))
	// msfsPlan saves the newest route as a flight plan for MSFS's World
	// Map, for the tray, which gets what to tell, and the folder once
	// saved; nil with -no-route.
	msfsPlan func(report func(text string, isErr bool), saved func(text, folder string))
	// routeStatus lists the route handed out, the GTN's files and why the
	// routes don't reach the avionics, for the tray's menu, and saved
	// tells once of the aircraft profile the EFB app had made, nil for
	// none, for the tray's balloon.
	routeStatus func() []string
	saved       func() *tray.Balloon
	// importSimBrief imports the pilot's latest SimBrief plan into
	// SkyDemon's routes, for the tray, also with -no-route: it only needs
	// the routes folder.
	importSimBrief func(report func(text string, isErr bool))
	// pluginInstalled reports once that the plugin was installed while
	// MSFS ran, for the tray to say to restart MSFS.
	pluginInstalled func() bool
	// routesProblem tells, one by one, why the routes don't reach the
	// avionics, nil for nothing, for the tray.
	routesProblem func() *tray.Balloon
	// warning is, once, what the tray is to warn of, nil for nothing: a
	// GTN flight plan another user of the PC made; notices are the other
	// balloons, one by one, e.g. that openAIP refused the key.
	warning, notices func() *tray.Balloon
	// settings are the settings while the feed runs, for the tray.
	settings *liveSettings
	// msfsClosed reports whether the app stops because MSFS closed.
	msfsClosed func() bool
}

// simFunc runs the simulator connection: simconnect.Run, or a fake in
// tests.
type simFunc func(ctx context.Context, l *log.Logger, h simconnect.Handlers)

// input is where positions come from.
type input struct {
	sim simFunc
	// routes hands SkyDemon's routes to the avionics until its context is
	// done, or, with -no-route, tells the plugin that they are off; nil
	// leaves them alone.
	routes routesFunc
	// airports, set by startRoutes, receives the sim's airports, and
	// fixes its waypoints, VORs and NDBs, which fixesEnded tells that
	// their session ended; nil with -no-route.
	airports   func([]position.Airport)
	fixes      func(simfixes.Kind, []simfixes.Fix)
	fixesEnded func()
	// msfsExited reports whether the MSFS process that started the app
	// exited; nil when it isn't watched.
	msfsExited func() bool
	// programData is where %PROGRAMDATA% points, below which the TDS
	// GTNXi is looked for; "" looks for none.
	programData string
	// gtnCheck, asked before each write, returns why the GTNXi's folder,
	// its argument, isn't safe to write to; nil writes without asking,
	// see gtnCheckOf.
	gtnCheck func(dir string) error
	// gtnOwner, unless nil, tells whether a GTN flight plan that can't be
	// replaced is the user's, see gtn.Writer.SetOwnerCheck.
	gtnOwner func(path string) (bool, error)
	// quitOnSessionEnd reports whether the app exits when a SimConnect
	// session ends, i.e. MSFS closed; see sessionEndQuits. nil never does.
	quitOnSessionEnd func() bool
	// settingsDir holds the settings file, which the tray's Settings
	// change while the feed runs; "" for none.
	settingsDir string
	// trafficOn, if set, turns the sim's traffic on and off while the
	// feed runs, as the settings change; nil leaves it as -no-traffic
	// says.
	trafficOn *atomic.Bool
	// unreachable reports whether MSFS runs where this copy can't reach
	// it, see simconnect.Handlers.Unreachable; nil never.
	unreachable func() bool
}

// msfsExited reports, if watched, whether MSFS exited: ctx, UntilExits' of
// parent, is done, but not parent, e.g. by Ctrl+C in the console; else
// nil.
func msfsExited(parent, ctx context.Context, watched bool) func() bool {
	if !watched {
		return nil
	}

	return func() bool { return ctx.Err() != nil && parent.Err() == nil }
}

// linksOf are the routes' links to feed f and its input, and the quit
// that the input calls as the session ends with MSFS, which quits the app.
// The demo counts as connected, so that the GTN can be tried without MSFS.
// Their forms are never nil.
func linksOf(
	f *feed.Feed,
	c *config,
	src input,
	requestQuit func(),
	l *log.Logger,
) (routeLinks, func()) {
	var ended atomic.Bool

	links := routeLinks{
		server: newServerLink(newAirportStore(airportsFile(), l), l),
		msfsClosed: func() bool {
			return ended.Load() || (src.msfsExited != nil && src.msfsExited())
		},
		connected:  func() bool { return c.demo || f.Status().Connected },
		flight:     f.Flight,
		installed:  new(atomic.Bool),
		problems:   new(routeProblems),
		notices:    new(balloonQueue),
		saved:      new(savedFile),
		keyChanges: new(atomic.Uint64),
		aheadFile:  aheadFile(appDir()),
		fixes:      simfixes.NewStore(fixesFolder(), l),
		msfs:       func() bool { return !c.demo && f.Status().Connected },
		owners:     pluginOwners(),
	}

	return links, func() {
		ended.Store(true)
		requestQuit()
	}
}

// sessionEndQuits reports whether the app exits when a SimConnect session
// ends: with -auto, unless the MSFS process itself is watched, which also
// covers MSFS closing before a session started, and doesn't end the app
// when only the connection drops. A watch that gave up, as gaveUp tells
// when the session ends, counts as none: MSFS's exit ends the app no more.
func sessionEndQuits(auto, msfsWatched bool, gaveUp func() bool) func() bool {
	return func() bool { return auto && (!msfsWatched || gaveUp()) }
}

// msfsProcess is MSFS, which started this copy with -auto, opened to be
// watched.
type msfsProcess interface {
	// UntilExits returns a context that is done when MSFS exits, and
	// whether MSFS is watched; l tells why not.
	UntilExits(ctx context.Context, l *log.Logger) (context.Context, bool)
	// Exited reports whether MSFS exited already.
	Exited() bool
	// GaveUp reports whether watching MSFS gave up, e.g. as its exit code
	// can't be read: its exit then ends the app no more.
	GaveUp() bool
}

// closedMeanwhile reports whether MSFS, which started this copy with
// -auto, closed already, e.g. while the start waited for another copy,
// and logs that to a log of the copy's own in the first of dirs it can:
// starting would replace the log, update the plugin and show the icon,
// only to quit.
func closedMeanwhile(c *config, dirs ...string) bool {
	if !c.auto || c.msfs == nil || !c.msfs.Exited() {
		return false
	}

	if c.waited == 0 {
		logfile.Ownf(dirs, "SkyDemonConnect %s: MSFS closed before the start; exiting", version)
	} else {
		logfile.Ownf(dirs, "SkyDemonConnect %s: MSFS closed while waiting %v for another "+
			"copy; exiting", version, c.waited.Round(time.Second))
	}

	return true
}

// othersGone reports whether no other copy runs, as running tells,
// waiting up to wait for one to end, how long it waited, 0 when none
// ran, and whether it asked that one to quit: quit, unless nil, asks it,
// see takeOver, and the wait then lasts takeOverWait at least from then.
// Until it could ask, it asks again at each look: a copy just started
// may not have its tray window yet.
func othersGone(running, quit func() bool, wait time.Duration) (bool, time.Duration, bool) {
	if !running() {
		return true, 0, false
	}

	start := time.Now()
	asked := false

	for running() {
		if quit != nil && !asked && quit() {
			asked = true
			wait = max(wait, time.Since(start)+takeOverWait)
		}

		if time.Since(start) >= wait {
			return false, time.Since(start), asked
		}

		time.Sleep(instancePoll)
	}

	return true, time.Since(start), asked
}

// takeOver is othersGone's quit: quit for a start by MSFS (auto) that
// runs elevated, as MSFS runs as administrator then, which a copy running
// unelevated, e.g. one started by hand, can't reach; nil, to wait only,
// for any other start.
func takeOver(auto bool, elevated, quit func() bool) func() bool {
	if auto && elevated() {
		return quit
	}

	return nil
}

// startWatched starts the feed from sim and routes, as startFeed; with
// -auto, MSFS's exit ends it, as c.msfs, or else openMSFS, tells.
func startWatched(
	parent context.Context,
	c *config,
	sim simFunc,
	routes routesFunc,
	l *log.Logger,
) (*running, error) {
	if c.prepared != nil {
		l.Printf("startup: %v", c.prepared)
	}

	if c.askedOther {
		l.Printf("startup: asked the copy running to quit: MSFS runs as administrator, " +
			"and that copy doesn't, so it can't reach MSFS")
	}

	if c.waited > 0 {
		l.Printf("startup: waited %v for another copy to end", c.waited.Round(time.Millisecond))
	}

	if c.noMutex != nil {
		l.Printf("startup: running without the single-instance mutex, so another copy may run "+
			"too: %v", c.noMutex)
	}

	for _, n := range c.notes {
		l.Printf("settings: %s", n)
	}

	ctx, watched, gaveUp := parent, false, func() bool { return false }

	if c.auto {
		msfs := c.msfs
		if msfs == nil {
			msfs = openMSFS()
		}

		ctx, watched = msfs.UntilExits(parent, l)
		gaveUp = msfs.GaveUp
	}

	programData := os.Getenv("PROGRAMDATA")

	return startFeed(ctx, c, input{
		sim:              sim,
		routes:           routes,
		airports:         nil,
		msfsExited:       msfsExited(parent, ctx, watched),
		programData:      programData,
		gtnCheck:         gtnCheck(programData),
		gtnOwner:         gtnOwnerCheck(),
		quitOnSessionEnd: sessionEndQuits(c.auto, watched, gaveUp),
		settingsDir:      c.settingsDir,
		trafficOn:        nil,
		unreachable:      msfsUnreachable,
	}, l)
}

// startFeed opens the outputs and runs the feed, its input (sim, or the
// demo with -demo) and the target refresh in the background, logging to l.
func startFeed(parent context.Context, c *config, src input, l *log.Logger) (*running, error) {
	outs, err := openOutputs(c, l)
	if err != nil {
		return nil, err
	}

	f := feed.New(outs.Outputs, l)

	if c.testTraffic {
		l.Printf("test traffic: TEST1 to TEST3 around the own aircraft")
		f.SetTrafficFunc(demo.NewTestTraffic(time.Now()).At)
	}

	parent, ending := withEnding(parent)
	ctx, cancel := context.WithCancelCause(parent)
	// quit is done when parent is, or when the feed asks to quit.
	quit, requestQuit := context.WithCancel(parent)

	var wg, routes sync.WaitGroup

	settings := newLiveSettings(c, src.settingsDir, l)
	src.trafficOn = trafficSwitch(c, src.settingsDir)

	links, quitWithMSFS := linksOf(f, c, src, requestQuit, l)
	settings.keyChanged = keyChangedOf(links.keyChanges, src.routes != nil && !c.noRoute)

	imports, watch := simbriefOf(c, &links, settings, l)

	startRoutes(ctx, &routes, c, &src, &links, l)

	wg.Go(func() { f.Run(ctx) })
	wg.Go(func() { runInput(ctx, f, c, src, quitWithMSFS, l) })
	wg.Go(func() { watch.run(ctx) })

	udp := newUDPTargets(ctx, &wg, f, l)
	udp.use(c.spec, outs.resolver, outs.targets)
	liveOutputs(settings, outs, udp, src.trafficOn, f)

	stop, endSession := endOf(cancel, requestQuit, ending, &routes, &wg, outs, l,
		links.server.close, imports.close)

	return &running{
		feed:         f,
		quit:         quit.Done(),
		stop:         stop,
		endSession:   endSession,
		destinations: destinationsOf(outs, f, c),
		vatsim:       links.server.forTray(vatsimTray(), c.noRoute),
		simbrief:     links.server.forTray(simbriefTray(), c.noRoute),
		msfsPlan:     links.server.planForTray(msfsPlansDir, c.noRoute),
		routeStatus:  routeStatus(links.server, links.gtn, links.problems),
		saved:        links.saved.take,

		importSimBrief:  imports.start,
		pluginInstalled: func() bool { return links.installed.Swap(false) },
		routesProblem:   links.problems.take,
		warning:         gtnWarning(links.gtn),
		notices:         links.notices.take,
		settings:        settings,
		msfsClosed:      links.msfsClosed,
	}, nil
}

// simbriefOf is the import of SimBrief plans, for the tray and, through
// links' route server, the EFB app, and its watch of new plans, which
// settings turn on and off.
func simbriefOf(
	c *config,
	links *routeLinks,
	settings *liveSettings,
	l *log.Logger,
) (*simbriefImport, *simbriefWatch) {
	imports := newSimBriefImport(c, links.flight, links.notices, l)
	watch := newSimBriefWatch(imports, !c.noSimBriefAuto, links.msfs, l)
	links.server.importer, links.server.simbrief = imports.forEFB, watch
	settings.useAutoImport, settings.simbriefChanged = watch.setOn, watch.userChanged

	return imports, watch
}

// keyChangedOf is what tells the routes, served as served says, that the
// Settings changed the openAIP key, counting changes: nil while they
// aren't served.
func keyChangedOf(changes *atomic.Uint64, served bool) func() {
	if !served {
		return nil
	}

	return func() { changes.Add(1) }
}

// trafficSwitch is the switch of the sim's traffic that the settings in
// dir turn on and off while the app runs, nil without settings or with
// -no-traffic given. With the switch, the traffic is set up in each
// session also while it is off in the settings, but only asked for while
// on, see trafficWanted: so it can be turned on without a restart.
func trafficSwitch(c *config, dir string) *atomic.Bool {
	if dir == "" || c.given["no-traffic"] {
		return nil
	}

	var sending atomic.Bool

	sending.Store(!c.noTraffic)

	return &sending
}

// trafficSink gets the sim's traffic, see feed.Feed.SetTraffic: the
// feed, or a test's.
type trafficSink interface {
	SetTraffic(t []position.Traffic)
}

// outputSwitches are what the settings switch of the feed, see
// liveOutputs: the feed, or a test's.
type outputSwitches interface {
	trafficSink
	SetGDL90(on bool)
}

// liveOutputs lets settings change where positions go and GDL90 of f,
// while UDP is on, and the traffic, with trafficOn, and open their file.
func liveOutputs(
	settings *liveSettings,
	outs *outputs,
	udp *udpTargets,
	trafficOn *atomic.Bool,
	f outputSwitches,
) {
	settings.open = openFile

	if outs.UDP != nil {
		settings.useUDP = udp.change
		// The feed logs where GDL90 goes, as it does when the targets
		// change.
		settings.useGDL90 = f.SetGDL90
	}

	if trafficOn != nil {
		settings.useTraffic = func(on bool) {
			trafficOn.Store(on)

			if !on {
				f.SetTraffic(nil)
			}
		}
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

// destinationsOf lists where the feed's positions go, for the tray's menu.
func destinationsOf(outs *outputs, f *feed.Feed, c *config) func() []string {
	return func() []string {
		var lines []string

		if outs.UDP != nil {
			t := udpText(f.Targets(), f.FailingTargets())
			if t == "" {
				t = "no target yet"
			}

			lines = append(lines, "UDP: "+t)
		}

		if c.com != "" {
			lines = append(lines, "NMEA: "+nmeaText(c))
		}

		return lines
	}
}

// udpText is the menu's list of the UDP targets to, without the default
// port, with "(failing)" after each that is in failing. Which failures
// also turn the icon red, feed.Feed decides, see its udpFailureLocked.
func udpText(to, failing []netip.AddrPort) string {
	s := make([]string, len(to))
	for i, a := range to {
		s[i] = targets.List{a}.Format(foreflight.Port)
		if slices.Contains(failing, a) {
			s[i] += " (failing)"
		}
	}

	return strings.Join(s, ", ")
}

// gtnWarning is what the tray is to warn of the GTN's writer w, once,
// see gtn.Writer.Warning; nil for nothing, also without w.
func gtnWarning(w *gtn.Writer) func() *tray.Balloon {
	return func() *tray.Balloon {
		if w == nil {
			return nil
		}

		return warningBalloon(w.Warning())
	}
}

// warningBalloon is the balloon that warns of text, nil for "".
func warningBalloon(text string) *tray.Balloon {
	if text == "" {
		return nil
	}

	return &tray.Balloon{Title: tray.WarningTitle, Text: text, Warning: true, Show: nil}
}

// startRoutes hands SkyDemon's routes to the avionics, unless -no-route,
// which it tells the plugin of instead, and the sim's airports, which the
// GTN and the forms need, to the GTN's writer, which it sets in links,
// and the forms.
func startRoutes(
	ctx context.Context,
	work *sync.WaitGroup,
	c *config,
	src *input,
	links *routeLinks,
	l *log.Logger,
) {
	if src.routes == nil {
		return
	}

	// Without the GTN, the airports and the fixes: routes tells the
	// plugin that they are off.
	if c.noRoute {
		work.Go(func() { src.routes(ctx, c, *links, l) })

		return
	}

	links.gtn = newGTN(src.programData, src.gtnCheck, l)
	w := links.gtn

	if w != nil && src.gtnOwner != nil {
		w.SetOwnerCheck(src.gtnOwner)
	}

	// SimConnect's handlers must not block, and a short list of airports
	// must not land after a whole one. The forms need them also without
	// the GTN, and keep them for the desk.
	src.airports = newest(ctx, work, func(a []position.Airport) {
		if w != nil {
			w.SetAirports(a)
		}

		links.server.airports.set(a)
	})
	src.fixes, src.fixesEnded = sendFixes(ctx, work, links.fixes)

	work.Go(func() { src.routes(ctx, c, *links, l) })
}

// newest returns a send that hands values to fn in order, on a goroutine
// of work's, until ctx is done. It never blocks: a newer value replaces one
// not handed on yet. One goroutine sends.
func newest[T any](ctx context.Context, work *sync.WaitGroup, fn func(T)) func(T) {
	pending := make(chan T, 1)

	work.Go(func() {
		for {
			select {
			case v := <-pending:
				fn(v)
			case <-ctx.Done():
				return
			}
		}
	})

	return func(v T) {
		for {
			select {
			case pending <- v:
				return
			default:
				// Full: the older value goes, unless just received.
				select {
				case <-pending:
				default:
				}
			}
		}
	}
}

func runInput(
	ctx context.Context,
	f *feed.Feed,
	c *config,
	src input,
	quit func(),
	l *log.Logger,
) {
	if c.demo {
		l.Printf("demo: circling %.4f, %.4f", c.demoLat, c.demoLon)
		f.SetLive(true)
		demo.Run(ctx, c.demoLat, c.demoLon, f.Update)

		return
	}

	h := simconnect.Handlers{
		Update:    f.Update,
		Live:      f.SetLive,
		Paused:    f.SetPaused,
		Connected: connectedTo(f.SetConnected, src.fixesEnded),
		Ended: func() {
			if src.quitOnSessionEnd != nil && src.quitOnSessionEnd() {
				l.Printf("auto: MSFS closed, exiting")
				quit()
			}
		},
		Failed:        f.SetError,
		Traffic:       nil,
		TrafficWanted: trafficWanted(src.trafficOn),
		Airports:      src.airports,
		Fixes:         src.fixes,
		Unreachable:   src.unreachable,
	}

	h.Traffic = trafficOf(c, src.trafficOn, f)

	src.sim(ctx, l, h)
}

// trafficOf is what gets the sim's traffic, nil for nothing, so that it
// isn't asked for: -test-traffic replaces it, which only goes over UDP,
// and -no-traffic turns it off. With sending, the settings turn it on and
// off while it runs: it is set up then, asked for only while on, see
// trafficWanted, and an answer that comes after it was turned off is
// dropped. It goes to f, the feed.
func trafficOf(c *config, sending *atomic.Bool, f trafficSink) func([]position.Traffic) {
	switch {
	case c.testTraffic || c.spec.Empty():
		return nil
	case sending != nil:
		return func(t []position.Traffic) {
			if !sending.Load() {
				t = nil
			}

			f.SetTraffic(t)
		}
	case c.noTraffic:
		return nil
	}

	return f.SetTraffic
}

// trafficWanted is whether to ask the sim for its traffic, with sending,
// the settings' switch: nil, always, without one.
func trafficWanted(sending *atomic.Bool) func() bool {
	if sending == nil {
		return nil
	}

	return sending.Load
}

// trayFailedText is what the box says when the tray icon can't be shown:
// what to do first, then the Windows error, which tells a pilot little.
func trayFailedText(err error, logPath string) string {
	if logPath == "" {
		return "Couldn't show the tray icon.\n\n" + err.Error()
	}

	return "Couldn't show the tray icon; see the log, " + logPath + ".\n\n" + err.Error()
}

// insideArchive reports whether dir is where an archiver runs an exe opened
// from inside an archive, in a folder of its own directly in one of temps,
// the temporary folder as Windows names it, long or short: Explorer's
// Temp1_SkyDemonConnect.zip, 7-Zip's 7zO and hex digits, e.g.
// 7zO4C1B2A3D, or WinRAR's Rar$EX..., or a folder below it. A folder
// named so elsewhere, e.g. a zip's own folder in Downloads, is none.
func insideArchive(dir string, temps []string) bool {
	parts := pathParts(dir)

	return slices.ContainsFunc(temps, func(temp string) bool {
		t := pathParts(temp)

		return len(t) > 0 && len(parts) > len(t) && slices.Equal(parts[:len(t)], t) &&
			archiveFolder(parts[len(t)])
	})
}

// pathParts are the folders of path, in lower case, as Windows compares
// them.
func pathParts(path string) []string {
	return strings.FieldsFunc(strings.ToLower(path), func(r rune) bool {
		return r == '\\' || r == '/'
	})
}

// archiveFolder reports whether name, in lower case, is a folder an
// archiver extracts an archive's exe to, see insideArchive.
func archiveFolder(name string) bool {
	const (
		digits = "0123456789"
		hex    = digits + "abcdef"
	)

	if rest, ok := strings.CutPrefix(name, "7zo"); ok {
		return rest != "" && strings.Trim(rest, hex) == ""
	}

	if rest, ok := strings.CutPrefix(name, "temp"); ok && strings.HasSuffix(rest, ".zip") {
		n, _, found := strings.Cut(rest, "_")

		return found && n != "" && strings.Trim(n, digits) == ""
	}

	return strings.HasPrefix(name, "rar$ex")
}

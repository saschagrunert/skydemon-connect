package main

import (
	"context"
	"errors"
	"fmt"
	"log"
	"net"
	"net/netip"
	"os"
	"slices"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/balloon"
	"github.com/saschagrunert/skydemon-connect/internal/demo"
	"github.com/saschagrunert/skydemon-connect/internal/feed"
	"github.com/saschagrunert/skydemon-connect/internal/foreflight"
	"github.com/saschagrunert/skydemon-connect/internal/gtn"
	"github.com/saschagrunert/skydemon-connect/internal/notice"
	"github.com/saschagrunert/skydemon-connect/internal/position"
	"github.com/saschagrunert/skydemon-connect/internal/prose"
	"github.com/saschagrunert/skydemon-connect/internal/serial"
	"github.com/saschagrunert/skydemon-connect/internal/simbrief"
	"github.com/saschagrunert/skydemon-connect/internal/simbriefimport"
	"github.com/saschagrunert/skydemon-connect/internal/simconnect"
	"github.com/saschagrunert/skydemon-connect/internal/simfixes"
	"github.com/saschagrunert/skydemon-connect/internal/targets"
	"github.com/saschagrunert/skydemon-connect/internal/tray"
	"github.com/saschagrunert/skydemon-connect/internal/userfolders"
)

const (
	shutdownWait = 2 * time.Second
	// How long the end waits for the routes, whose plugin may be
	// updated once MSFS is gone: longer than the rest, as a package cut
	// off halfway is missing at MSFS's next start. The update waits up
	// to msfsExitWait for MSFS to be gone, then gets pluginInstallWait
	// for itself.
	routesWait        = msfsExitWait + pluginInstallWait
	pluginInstallWait = 10 * time.Second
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
	// quit is closed when the app should exit: once parent is done, or,
	// with quitOnSessionEnd, once a SimConnect session ended.
	quit <-chan struct{}
	// stop ends the background work and closes the outputs. The COM port
	// closes at once. The UDP socket closes once the work ended, or after
	// shutdownWait, so that the SimConnect session closes cleanly.
	// endSession does the same as Windows ends the session, see ending,
	// and also cuts short a stop already waiting.
	stop, endSession func()
	// status is what the tray's menu lists, forms the routes' forms the
	// tray opens, and simbriefImport its SimBrief import.
	status         runningStatus
	forms          runningForms
	simbriefImport runningSimBrief
	// notices are what the app tells unprompted, see notice.Hub: in the
	// tray's balloons or by the EFB app. They also carry the replies to
	// the tray's clicks. E.g. the GTN's warnings, why the routes don't
	// reach the avionics, the aircraft profile the EFB app had made, or
	// that openAIP refused the key.
	notices *notice.Hub
	// settings are the settings while the feed runs, for the tray.
	settings *liveSettings
	// msfsEnd tells how MSFS ended, for the updates.
	msfsEnd msfsEnd
}

// runningStatus is what the tray's menu lists of a running feed.
type runningStatus struct {
	// destinations lists where positions go.
	destinations func() []string
	// routeStatus lists the route handed out, the GTN's files and why the
	// routes don't reach the avionics.
	routeStatus func() []string
	// pluginInstalled reports once that the plugin was installed while
	// MSFS ran, for the tray to say to restart MSFS.
	pluginInstalled func() bool
}

// runningForms are the forms the tray fills in with the newest route.
type runningForms struct {
	// vatsim opens VATSIM's flight plan form for the newest route, for the
	// tray, which gets what to tell instead. simbrief opens SimBrief's
	// dispatch page of the route of the newest file the tray names, 0 for
	// the route handed out. Both are nil with -no-route. formRoutes are
	// the routes the tray names, see serverLink.formRoutes.
	vatsim, simbrief func(route int, revision string, report func(text string, isErr bool))
	formRoutes       func() ([]tray.FormRoute, string)
	// msfsPlan saves the newest route as a flight plan for MSFS's World
	// Map, for the tray. The tray gets what to tell, and the folder once
	// saved. nil with -no-route.
	msfsPlan func(report func(text string, isErr bool), saved func(text, folder string))
}

// runningSimBrief is the tray's SimBrief import.
type runningSimBrief struct {
	// importPlan imports the pilot's latest SimBrief plan into SkyDemon's
	// routes. It works with -no-route too, as it only needs the routes
	// folder. It asks the tray's ask before it replaces the pilot's
	// changes, see simbriefimport.Import.ForTray.
	importPlan func(
		report func(text string, isErr bool),
		ask func(text string, answer func(replace, answered bool)),
	)
	// check is Check SimBrief now, see simbriefimport.Watch.CheckNow.
	check func(report func(text string, isErr bool))
}

// msfsEnd tells how MSFS ended: closed reports whether the app stops
// because MSFS closed, and gone whether the routes' end saw MSFS gone.
type msfsEnd struct {
	closed, gone func() bool
}

// simFunc runs the simulator connection: simconnect.Run, or a fake in
// tests.
type simFunc func(ctx context.Context, l *log.Logger, h simconnect.Handlers)

// input is where positions come from, and how the feed runs with them:
// the caller's configuration, which startFeed only reads.
type input struct {
	sim simFunc
	// routes hands SkyDemon's routes to the avionics until its context is
	// done, or, with -no-route, tells the plugin that they are off; nil
	// leaves them alone.
	routes routesFunc
	// msfsExited reports whether the MSFS process that started the app
	// exited; nil when it isn't watched.
	msfsExited func() bool
	// programData is where %PROGRAMDATA% points, below which the TDS
	// GTNXi is looked for; "" looks for none.
	programData string
	// gtnCheck, asked before each write, tells whether the GTNXi's folder
	// is safe to write to; nil writes without asking, see gtnCheckOf.
	gtnCheck *folderCheck
	// gtnOwner, unless nil, tells whether a GTN flight plan that can't be
	// replaced is the user's, see gtn.Writer.SetOwnerCheck.
	gtnOwner func(path string) (bool, error)
	// quitOnSessionEnd reports whether the app exits when a SimConnect
	// session ends, i.e. MSFS closed; see sessionEndQuits. nil never does.
	quitOnSessionEnd func() bool
	// settingsDir holds the settings file, which the tray's Settings
	// change while the feed runs; "" for none.
	settingsDir string
	// unreachable reports whether MSFS runs where this copy can't reach
	// it, see simconnect.Handlers.Unreachable; nil never.
	unreachable func() bool
}

// simSinks are where runInput hands what the sim sends besides the
// aircraft. startFeed makes them, with startRoutes; each is nil for
// none.
type simSinks struct {
	// airports gets the sim's airports, and fixes its waypoints, VORs and
	// NDBs. fixesEnded tells that their session ended. All are nil with
	// -no-route.
	airports   func([]position.Airport)
	fixes      func(simfixes.Kind, []simfixes.Fix)
	fixesEnded func()
	// trafficOn turns the sim's traffic on and off as the settings
	// change, see trafficSwitch; nil leaves it as -no-traffic says.
	trafficOn *atomic.Bool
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
		server: newServerLink(newAirportStore(airportsFile(), l), appDir(), l),
		msfsClosed: func() bool {
			return ended.Load() || (src.msfsExited != nil && src.msfsExited())
		},
		connected:  func() bool { return c.demo || f.Status().Connected },
		flight:     f.Flight,
		installed:  new(atomic.Bool),
		msfsGone:   new(atomic.Bool),
		problems:   new(routeProblems),
		notices:    newNoticeHub(msfsRunning, l),
		saved:      new(savedFile),
		keyChanges: new(atomic.Uint64),
		aheadFile:  aheadFile(appDir()),
		fixes:      simfixes.NewStore(fixesFolder(), l),
		msfs:       func() bool { return !c.demo && f.Status().Connected },
		owners:     pluginOwners(),
	}
	links.server.simFlight = f.SimFlight
	links.server.weather = f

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
		msfsExited:       msfsExited(parent, ctx, watched),
		programData:      programData,
		gtnCheck:         gtnCheck(programData),
		gtnOwner:         gtnOwnerCheck(),
		quitOnSessionEnd: sessionEndQuits(c.auto, watched, gaveUp),
		settingsDir:      c.settingsDir,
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

	links, quitWithMSFS := linksOf(f, c, src, requestQuit, l)
	settings.keyChanged = keyChangedOf(links.keyChanges, links.server,
		src.routes != nil && !c.noRoute)

	imports, watch := simbriefOf(c, &links, settings, simbrief.New(userAgent()).Latest, l)

	sinks := startRoutes(ctx, &routes, c, src, &links, l)
	sinks.trafficOn = trafficSwitch(c, src.settingsDir)

	wg.Go(func() { f.Run(ctx) })
	wg.Go(func() { runInput(ctx, f, c, src, sinks, quitWithMSFS, l) })
	wg.Go(func() { watch.Run(ctx) })

	udp := newUDPTargets(ctx, &wg, f, l)
	udp.use(c.spec, outs.resolver, outs.targets)
	liveOutputs(settings, outs, udp, sinks.trafficOn, f)

	stop, endSession := endOf(cancel, requestQuit, ending, &routes, &wg, outs, l,
		links.server.close, closeImports(imports, links.server))

	return &running{
		feed: f, quit: quit.Done(), stop: stop, endSession: endSession,
		status: runningStatus{
			destinations:    destinationsOf(outs, f, c),
			routeStatus:     routeStatus(links.server, links.gtn, links.problems),
			pluginInstalled: func() bool { return links.installed.Swap(false) },
		},
		forms: runningForms{
			vatsim:     links.server.forTray(vatsimTray(), c.noRoute),
			simbrief:   links.server.forTray(simbriefTray(), c.noRoute),
			formRoutes: links.server.formRoutes,
			msfsPlan:   links.server.planForTray(msfsPlansDir, c.noRoute),
		},
		simbriefImport: runningSimBrief{importPlan: imports.ForTray, check: watch.CheckNow},
		notices:        noticesOf(&links),
		settings:       settings,
		msfsEnd:        msfsEnd{closed: links.msfsClosed, gone: links.msfsGone.Load},
	}, nil
}

// simbriefOf is the import of SimBrief plans, for the tray and, through
// links' route server, the EFB app, which fetches the plans with latest,
// handing each to the server link for Plan in SimBrief's units and
// airframe, see serverLink.fetched, and its watch of new plans, which
// settings turn on and off.
func simbriefOf(
	c *config,
	links *routeLinks,
	settings *liveSettings,
	latest func(context.Context, simbrief.User) (*simbrief.Plan, error),
	l *log.Logger,
) (*simbriefimport.Import, *simbriefimport.Watch) {
	imports := newSimBriefImport(c, links.flight, links.notices,
		latestHandedTo(latest, links.server.fetched), l)
	watch := simbriefimport.NewWatch(imports, !c.noSimBriefAuto, links.msfs, l)
	links.server.importer, links.server.answer = imports.ForEFB, imports.AnswerEFB
	links.server.simbrief = watch
	settings.useAutoImport, settings.simbriefChanged = watch.SetOn, watch.UserChanged

	return imports, watch
}

// closeImports is what ends imports, then writes the airframes they
// noted, see simbriefimport.Airframes.Flush: endOf runs its closes at
// once, not one after the other.
func closeImports(imports *simbriefimport.Import, link *serverLink) func() {
	return func() {
		imports.Close()
		link.airframes.Flush()
	}
}

// newSimBriefImport imports into c's routes folder, with the user's file
// in appDir, the sim's aircraft where flight, nil for none, says, tells
// notices, nil for none, of a plan imported by itself, and fetches the
// plans with latest. Its Config is whole, as TestSimBriefImportWired
// checks: an error is a bug, which panics at the start rather than
// failing once used.
func newSimBriefImport(
	c *config,
	flight func() (position.Flight, bool),
	notices *notice.Hub,
	latest func(context.Context, simbrief.User) (*simbrief.Plan, error),
	l *log.Logger,
) *simbriefimport.Import {
	var told simbriefimport.Notices
	if notices != nil {
		told = simbriefNotices{notices}
	}

	imports, err := simbriefimport.New(simbriefimport.Config{
		Log:     l,
		AppDir:  appDir(),
		Routes:  func() (string, error) { return routesFolder(c, nil) },
		Latest:  latest,
		Docs:    documentsDir,
		Home:    os.UserHomeDir,
		Served:  !c.noRoute,
		Flight:  flight,
		Notices: told,
	})
	if err != nil {
		panic(err)
	}

	return imports
}

// latestHandedTo is latest, which hands fetched each plan it fetches,
// with the user it is of.
func latestHandedTo(
	latest func(context.Context, simbrief.User) (*simbrief.Plan, error),
	fetched func(*simbrief.Plan, simbrief.User),
) func(context.Context, simbrief.User) (*simbrief.Plan, error) {
	return func(ctx context.Context, u simbrief.User) (*simbrief.Plan, error) {
		plan, err := latest(ctx, u)
		if err == nil && plan != nil {
			fetched(plan, u)
		}

		return plan, err
	}
}

// simbriefNotices tells the hub what the SimBrief import tells.
type simbriefNotices struct{ hub *notice.Hub }

// Add is simbriefimport.Notices.Add.
func (n simbriefNotices) Add(s *simbriefimport.Notice) {
	n.hub.Add(&notice.Notice{
		Key: s.Key, Title: s.Title, Text: s.Text, Warning: s.Warning, Stale: s.Stale,
		Reply: s.Reply,
	})
}

// Reply is simbriefimport.Notices.Reply.
func (n simbriefNotices) Reply(b *balloon.Balloon) { n.hub.Reply(b) }

// keyChangedOf is what tells the routes, served as served says, that the
// Settings changed the openAIP key, counting changes, and reports whether
// it applies at once: not once link's route server won't run, e.g.
// without a Documents folder, as then no namer reads it. nil while the
// routes aren't served.
func keyChangedOf(changes *atomic.Uint64, link *serverLink, served bool) func() bool {
	if !served {
		return nil
	}

	return func() bool {
		changes.Add(1)

		return !link.wontRun()
	}
}

// trafficSwitch is the switch of the sim's traffic that the settings in
// dir turn on and off while the app runs, nil without settings or with
// -no-traffic given. With the switch, the traffic is set up in each
// session also while it is off in the settings, but only asked for while
// on, see trafficWanted: so it can be turned on without a restart.
func trafficSwitch(c *config, dir string) *atomic.Bool {
	if dir == "" || c.given[optNoTraffic] {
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

// destinationsOf lists where the feed's positions go, for the tray's menu.
func destinationsOf(outs *outputs, f *feed.Feed, c *config) func() []string {
	return func() []string {
		var lines []string

		if outs.UDP != nil {
			const udp = "UDP: "

			t := udpText(f.Targets(), f.FailingTargets(), tray.MaxMenuLine-len(udp))
			if t == "" {
				t = "no target yet"
			}

			lines = append(lines, udp+t)
		}

		if c.com != "" {
			lines = append(lines, "NMEA: "+nmeaText(c))
		}

		return lines
	}
}

// udpText is the menu's list of the UDP targets given, without the default
// port, with "(failing)" after each that is in failing. Which failures
// also turn the icon red, feed.Feed decides, see its udpFailureLocked. Of
// more than size bytes, e.g. of "auto" on a PC with many networks, those
// failing go first, and those that don't fit are counted: "and 4 more",
// or "and 4 more, 2 failing".
func udpText(targeted, failing []netip.AddrPort, size int) string {
	text := func(of []netip.AddrPort) string {
		s := make([]string, len(of))
		for i, a := range of {
			s[i] = targets.List{a}.Format(foreflight.Port)
			if slices.Contains(failing, a) {
				s[i] += " (failing)"
			}
		}

		return strings.Join(s, ", ")
	}

	all := text(targeted)
	if len(all) <= size {
		return all
	}

	fails := func(a netip.AddrPort) bool { return slices.Contains(failing, a) }
	works := func(a netip.AddrPort) bool { return !fails(a) }
	first := slices.DeleteFunc(slices.Clone(targeted), works)
	sorted := slices.Concat(first, slices.DeleteFunc(slices.Clone(targeted), fails))

	for n := len(sorted) - 1; n > 0; n-- {
		more := fmt.Sprintf(" and %d more", len(sorted)-n)
		if left := len(first) - n; left > 0 {
			more += fmt.Sprintf(", %d failing", left)
		}

		if line := text(sorted[:n]) + more; len(line) <= size {
			return line
		}
	}

	return prose.CutEllipsis(all, size)
}

// newNoticeHub is the hub of the notices of an app started now, of MSFS
// running as running tells, logging to l: for the EFB app without the
// user's folders, and a notice kept from a start before shown in
// Explorer or the browser.
func newNoticeHub(running func() bool, l *log.Logger) *notice.Hub {
	return notice.New(&notice.Config{
		Running: running, Log: l, Private: hideUserFolders, ShowFile: showFile, Open: openBrowser,
	})
}

// hideUserFolders is text without the user's folders, see
// userfolders.Hide, for the EFB app: any MSFS package may ask as it
// does, and read the answer.
func hideUserFolders(text string) string {
	docs, _ := documentsDir()
	home, _ := os.UserHomeDir()

	return userfolders.Hide(text, docs, appDir(), home)
}

// noticesOf is links' notices, which are asked, in this order, for the
// GTN's warnings, the aircraft profile the EFB app had made, and why
// the routes don't reach the avionics, which tells, as no server answers
// the EFB app, see serverLink.unanswered, whether it can't get them.
func noticesOf(links *routeLinks) *notice.Hub {
	h := links.notices
	h.Unreachable = func() bool { return links.server.unanswered() || links.problems.blocking() }
	h.AddSource(gtnWarning(links.gtn))
	h.AddSource(links.saved.notice)
	h.AddSource(links.problems.notice)

	return h
}

// gtnWarning is what the GTN's writer w warns of, once, see
// gtn.Writer.Warning; nil for nothing, also without w. Each is of this
// run only, see notice.ThisRun: the next start's writes find out anew.
// That a write keeps failing goes stale once a write works.
func gtnWarning(w *gtn.Writer) func() *notice.Notice {
	return func() *notice.Notice {
		if w == nil {
			return nil
		}

		text, failing := w.NextWarning()

		n := notice.RunWarning("", text)
		if n != nil && failing {
			n.Stale = func() bool { return !w.Failing() }
		}

		return n
	}
}

// startRoutes runs src.routes, which hand SkyDemon's routes to the
// avionics, or tell the plugin that they are off with -no-route. It sets
// the GTN's writer in links. It returns where the sim's airports and
// fixes go: the airports to the GTN's writer and the forms, which need
// them, the fixes to links' store. Without routes, or with -no-route,
// they go nowhere.
func startRoutes(
	ctx context.Context,
	work *sync.WaitGroup,
	c *config,
	src input,
	links *routeLinks,
	l *log.Logger,
) simSinks {
	var sinks simSinks

	if src.routes == nil {
		return sinks
	}

	// Without the GTN, the airports and the fixes: routes tells the
	// plugin that they are off.
	if c.noRoute {
		work.Go(func() { src.routes(ctx, c, *links, l) })

		return sinks
	}

	links.gtn = newGTN(src.programData, src.gtnCheck, l)
	w := links.gtn

	if w != nil && src.gtnOwner != nil {
		w.SetOwnerCheck(src.gtnOwner)
	}

	// SimConnect's handlers must not block, and a short list of airports
	// must not land after a whole one. The forms need them also without
	// the GTN, and keep them for the desk.
	sinks.airports = newest(ctx, work, func(a []position.Airport) {
		if w != nil {
			w.SetAirports(a)
		}

		links.server.airports.set(a)
	})
	sinks.fixes, sinks.fixesEnded = sendFixes(ctx, work, links.fixes)

	work.Go(func() { src.routes(ctx, c, *links, l) })

	return sinks
}

// newest returns a send that hands values to fn in order, on a goroutine
// of work's, until ctx is done; a value sent before still is handed on
// then, e.g. the airports MSFS sent just before the app stops, which are
// kept for the next start. It never blocks: a newer value replaces one
// not handed on yet. One goroutine sends.
func newest[T any](ctx context.Context, work *sync.WaitGroup, fn func(T)) func(T) {
	pending := make(chan T, 1)

	work.Go(func() {
		for {
			select {
			case v := <-pending:
				fn(v)
			case <-ctx.Done():
				// Both may be ready at once, which select picks at random.
				handPending(pending, fn)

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

// handPending hands the value in pending to fn, if one waits there.
func handPending[T any](pending <-chan T, fn func(T)) {
	select {
	case v := <-pending:
		fn(v)
	default:
	}
}

// runInput runs the feed's input until ctx is done: the demo with
// -demo, else src's sim, whose airports, fixes and traffic go to sinks.
// quit is called as the sim's session ends, if src says to quit then.
func runInput(
	ctx context.Context,
	f *feed.Feed,
	c *config,
	src input,
	sinks simSinks,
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
		Connected: connectedTo(f.SetConnected, sinks.fixesEnded),
		Ended: func() {
			if src.quitOnSessionEnd != nil && src.quitOnSessionEnd() {
				l.Printf("auto: MSFS closed, exiting")
				quit()
			}
		},
		Failed:        f.SetError,
		Traffic:       nil,
		TrafficWanted: trafficWanted(sinks.trafficOn),
		Airports:      sinks.airports,
		Fixes:         sinks.fixes,
		Unreachable:   src.unreachable,
	}

	h.Traffic = trafficOf(c, sinks.trafficOn, f)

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

// trayFailedText is what the box says when the tray icon can't be shown,
// or stopped working later, see tray.ErrStopped: what to do first, then
// the Windows error, which tells a pilot little, without ErrStopped's
// text, which the first says already.
func trayFailedText(err error, logPath string) string {
	text, why := "Couldn't show the tray icon", err.Error()
	if errors.Is(err, tray.ErrStopped) {
		text = "The tray icon stopped working, so SkyDemonConnect quit"
		why = strings.TrimPrefix(why, tray.ErrStopped.Error()+": ")
	}

	if logPath == "" {
		return text + ".\n\n" + why
	}

	return text + "; see the log, " + logPath + ".\n\n" + why
}

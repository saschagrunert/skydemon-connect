package main

import (
	"context"
	"errors"
	"log"
	"math"
	"os"
	"path/filepath"
	"sync"
	"sync/atomic"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/background"
	"github.com/saschagrunert/skydemon-connect/internal/exexml"
	"github.com/saschagrunert/skydemon-connect/internal/flightplan"
	"github.com/saschagrunert/skydemon-connect/internal/geonames"
	"github.com/saschagrunert/skydemon-connect/internal/gtn"
	"github.com/saschagrunert/skydemon-connect/internal/notice"
	"github.com/saschagrunert/skydemon-connect/internal/openaip"
	"github.com/saschagrunert/skydemon-connect/internal/plugin"
	"github.com/saschagrunert/skydemon-connect/internal/position"
	"github.com/saschagrunert/skydemon-connect/internal/route"
	"github.com/saschagrunert/skydemon-connect/internal/routeserver"
	"github.com/saschagrunert/skydemon-connect/internal/simbriefimport"
	"github.com/saschagrunert/skydemon-connect/internal/simfixes"
	"github.com/saschagrunert/skydemon-connect/internal/userwaypoints"
)

// routesFunc hands SkyDemon's routes to the avionics until ctx is done,
// or, with -no-route, tells the plugin that they are off.
type routesFunc func(ctx context.Context, c *config, links routeLinks, l *log.Logger)

// routeLinks are what the routes need of the rest of the app.
type routeLinks struct {
	// gtn writes the route for the TDS GTNXi, nil without one.
	gtn *gtn.Writer
	// server is the link to the route server, for the forms that fill in
	// VATSIM's flight plan form and SimBrief's dispatch page with the
	// route, and its airports, never nil.
	server *serverLink
	// msfsClosed reports whether the app stops because MSFS closed, and
	// connected whether a session with MSFS is up.
	msfsClosed, connected func() bool
	// flight is the sim's aircraft in its flight, by which the route
	// server tells which route of a file of several is flown; nil for
	// none, which serves the first.
	flight func() (position.Flight, bool)
	// msfsGone is set once the routes' end saw MSFS gone, see
	// updateAtEnd, nil for none to tell, for the update not to wait for
	// it again.
	msfsGone *atomic.Bool
	// installed is set once the plugin was installed while MSFS ran,
	// which loads it only at its next start, for the tray to say so; nil
	// for none to tell.
	installed *atomic.Bool
	// problems are why the routes don't reach the avionics, for the tray
	// to tell, and notices what else is told, see notice.Hub, e.g. that
	// openAIP refused the key; nil for none to tell. The route server
	// hands the notices to the EFB app.
	problems *routeProblems
	notices  *notice.Hub
	// fixes holds the sim's waypoints, VORs and NDBs, which name the
	// routes' points, nil for none; msfs reports whether a session with
	// MSFS itself is up, not the demo's, nil for never.
	fixes *simfixes.Store
	msfs  func() bool
	// owners are pluginOwners, of a copy run as administrator, nil for
	// another, see plugin.Owners, or a test's.
	owners *plugin.Owners
	// saved is the aircraft profile the EFB app had made last, for the
	// tray to tell; nil for none to tell.
	saved *savedFile
	// aheadFile keeps the routes dated ahead of the PC's clock, see
	// routeserver.Config.AheadFile, "" for none: aheadFile's, in the
	// user's folder, never a test's.
	aheadFile string
	// keyChanges counts the changes to the openAIP key in the Settings,
	// which the routes' namer then reads anew, see liveOpenAIP; nil for
	// none.
	keyChanges *atomic.Uint64
}

// routeCheck is how often a newly saved route is looked for, for the GTN.
const routeCheck = 2 * time.Second

// airfieldCheck is how often a newly saved route is looked for, also without
// MSFS, to tell where it has no airfield, see routeserver.WatchAirfields,
// and of one saved over a SimBrief plan, see routeserver.WatchSavedOver.
const airfieldCheck = 10 * time.Second

// folderCheck is asked before each write whether a folder is safe to
// write to, see gtn.NewChecked.
type folderCheck struct {
	// safe returns why dir, its argument, isn't safe to write to.
	safe func(dir string) error
	// told is how the log tells it, after "its folder checked", e.g.
	// "for links before each write".
	told string
}

// newGTN is the writer of flight plans for the TDS GTNXi installed below
// programData, nil without one. check, unless nil, is asked before each
// write whether the folder is safe to write to.
func newGTN(programData string, check *folderCheck, l *log.Logger) *gtn.Writer {
	dir := gtn.Folder(programData)
	if dir == "" {
		return nil
	}

	var (
		checked string
		safe    func(dir string) error
	)

	if check != nil {
		checked, safe = ", its folder checked "+check.told, check.safe
	}

	l.Printf("route: routes go to the TDS GTNXi too, as %s in %s, their points' names as %s "+
		"in %s%s", gtn.Name, dir, gtn.WaypointsName, filepath.Dir(dir), checked)

	return gtn.NewChecked(dir, safe, l)
}

const (
	// msfsExitWait is how long the end, as MSFS closed, waits for MSFS to
	// be gone, to update the plugin: an app not watching MSFS quits with
	// the session, while MSFS is still closing. routesWait leaves
	// pluginInstallWait after it for the update itself.
	msfsExitWait = 8 * time.Second
	msfsExitPoll = 250 * time.Millisecond
)

// msfsEnv is the MSFS runRoutes works with: its installations, and
// whether it runs.
type msfsEnv struct {
	installs exexml.Installs
	running  func() bool
	// find looks for the installs again, see installLate, nil for never.
	find func() exexml.Installs
	// started is msfsStarted, nil for not known, see loadsLater.
	started func() (int64, error)
}

// routeEnv is what runRoutes works with, other than in tests.
type routeEnv struct {
	*msfsEnv

	// addr is where the route server listens.
	addr string
	// pace paces the plugin's update left for later, plugin.DefaultPace;
	// exitWait is msfsExitWait.
	pace     plugin.Pace
	exitWait time.Duration
	// namer names the routes' points, nil for none: liveOpenAIP's.
	namer func(*log.Logger) route.Namer
	// towns names the routes' towns, nil for none: townNamer's.
	towns func(*log.Logger) *townNames
	// listening is how the route server listens on addr.
	listening *listening
	// tokenRead is how the plugin's token is read, nil for at once and
	// without a copy.
	tokenRead *tokenRead
	// documents is where the Documents folder is, nil for documentsDir,
	// see routesFolder.
	documents func() (string, error)
}

// tokenRead is how the plugin's token is read, see plugin.Token: wait is
// how long apart it is read again, should it fail, plugin.TokenWait, and
// copied the file that keeps a copy of it, pluginTokenCopy, "" for none.
type tokenRead struct {
	wait   time.Duration
	copied string
}

// systemRouteEnv is what runRoutes and runRoutesOff share of the system:
// MSFS's installations, whether it runs, and where and how the route
// server listens and the plugin's token is read.
func systemRouteEnv() routeEnv {
	return routeEnv{
		msfsEnv: &msfsEnv{
			installs: exexml.Find(), running: msfsRunning, find: exexml.Find, started: msfsStarted,
		},
		addr:      routeserver.Addr,
		pace:      plugin.DefaultPace(),
		listening: &listening{listen: routeserver.Listen, retry: listenRetry, giveUp: listenGiveUp},
		tokenRead: &tokenRead{wait: plugin.TokenWait, copied: pluginTokenCopy()},
	}
}

// read is how env reads the plugin's token, see tokenRead. Without
// env.tokenRead, it is read at once and without a copy.
func (env *routeEnv) read() tokenRead {
	if env.tokenRead == nil {
		return tokenRead{wait: 0, copied: ""}
	}

	return *env.tokenRead
}

// runRoutes brings the plugin up to date in each MSFS 2024 installation,
// serves the route last saved in SkyDemon to it and writes it for the GTN;
// with -no-route, it tells the plugin that they are off, see
// runRoutesOff. Either way it serves the EFB app's page to its window,
// which it opens as MSFS starts, see pageWindow.follow.
func runRoutes(ctx context.Context, c *config, links routeLinks, l *log.Logger) {
	if window := links.server.window; window != nil {
		var wg sync.WaitGroup

		wg.Go(func() { window.run(ctx, links.msfs, links.msfsClosed) })

		defer wg.Wait()
	}

	if c.noRoute {
		runRoutesOff(ctx, c, links, l)

		return
	}

	env := systemRouteEnv()
	env.exitWait = msfsExitWait
	env.namer = func(l *log.Logger) route.Namer {
		return newLiveOpenAIP(func() (*openaip.Namer, bool) {
			return openAIPNamer(appDir(), os.Getenv, airportsOf(links.server.airports),
				links.notices, sameKey(links.keyChanges), l)
		}, links.keyChanges)
	}
	env.towns = func(l *log.Logger) *townNames {
		return townNamer(placesPath(), appDir(), geonames.BaseURL, l)
	}

	runRoutesWith(ctx, c, links, l, env)
}

// runRoutesOff tells the plugin, while SkyDemon routes are off, that they
// are, until ctx is done, and the EFB app links' notices, see
// runRoutesOffWith: with -no-route given on the command line, that it
// was started so, as the Settings can't turn them on then.
func runRoutesOff(ctx context.Context, c *config, links routeLinks, l *log.Logger) {
	runRoutesOffWith(ctx, l, systemRouteEnv(), links, offReason(c))
}

// offReason is why the plugins get no route with the routes off in c:
// noRouteGivenReason with -no-route given on the command line, which the
// Settings can't turn on, else routeserver.RoutesOffReason, for "".
func offReason(c *config) string {
	if c.given[optNoRoute] {
		return noRouteGivenReason
	}

	return ""
}

// cockpitSetupOf is setup, the cockpit set-up's switch a test gives,
// else the one in appDir, see cockpitSetup.
func cockpitSetupOf(setup routeserver.Setup, l *log.Logger) routeserver.Setup {
	if setup != nil {
		return setup
	}

	return newCockpitSetup(appDir(), l)
}

// cockpitLoadsOf is loads, the switch of the fuel and payload in the
// cockpit set-up a test gives, else the one in appDir, see
// newCockpitLoads.
func cockpitLoadsOf(loads routeserver.Setup, l *log.Logger) routeserver.Setup {
	if loads != nil {
		return loads
	}

	return newCockpitLoads(appDir(), l)
}

// cockpitNextOf is next, the switch of the next frequency on standby a
// test gives, else the one in appDir, see newCockpitNext.
func cockpitNextOf(next routeserver.Setup, l *log.Logger) routeserver.Setup {
	if next != nil {
		return next
	}

	return newCockpitNext(appDir(), l)
}

// cockpitBugOf is bug, the switch of the heading bug and course a test gives,
// else the one in appDir, see newCockpitBug.
func cockpitBugOf(bug routeserver.Setup, l *log.Logger) routeserver.Setup {
	if bug != nil {
		return bug
	}

	return newCockpitBug(appDir(), l)
}

// cockpitRefuelOf is refuel, the switch of the fuel at a stop a test gives,
// else the one in appDir, see newCockpitRefuel.
func cockpitRefuelOf(refuel routeserver.Setup, l *log.Logger) routeserver.Setup {
	if refuel != nil {
		return refuel
	}

	return newCockpitRefuel(appDir(), l)
}

// runRoutesOffWith serves, on env.addr until ctx is done, why the route
// plugin and the EFB app get no routes, reason, see offConfig: they would
// say else that SkyDemonConnect doesn't run. The answers are proven with
// the plugin's token, read as links' owners say, see plugin.ReadToken.
// The plugin is left as it is.
//
// A port another program uses, or that can't be served on, and a token
// that can't be read, or of a Community folder behind a link, are noted
// in links' problems, nil for none. They are muted, see
// routeProblems.mute: only logged. The EFB app can't get the notices
// then, so the tray tells them, see notice.Hub.Next.
func runRoutesOffWith(
	ctx context.Context,
	l *log.Logger,
	env routeEnv,
	links routeLinks,
	reason string,
) {
	problems := links.problems
	read := env.read()

	problems.mute()

	var wg sync.WaitGroup

	if env.loadsLater(links.owners) {
		problems.set(problemRestart)
	}

	wg.Go(func() { untilRestart(ctx, env, problems) })

	defer wg.Wait()

	// The plugin isn't updated with the routes off: one whose token
	// can't be read, or isn't looked at behind a link, keeps the one it
	// has, which the answers can't prove.
	token, err := plugin.ReadToken(userDirs(env.installs), read.copied, read.wait,
		links.owners, l)

	switch {
	case errors.Is(err, plugin.ErrExposedLink):
		problems.set(problemBehindLink)
	case err != nil:
		problems.set(problemToken)
	}

	l.Printf("route: SkyDemon routes off; the route plugin and the EFB app are told so")
	serveOff(ctx, l, &env, offConfig(links, token, reason, l), problems)
}

// serveOff serves cfg, with Off set, see routeserver.Config.Off, on
// env.addr until ctx is done: the cockpit set-up's switch, which the EFB
// app shows, the notices and the sim's flight are told all the same.
func serveOff(
	ctx context.Context,
	l *log.Logger,
	env *routeEnv,
	cfg *routeserver.Config,
	problems *routeProblems,
) {
	cfg.Off = true

	serveRoutes(ctx, routeserver.New(cfg), env, problems, l)
}

// serveNoFolder is runRoutesWith without SkyDemon's Routes folder: the
// forms have no server, the tray warns and its menu says so, and the
// route plugin and the EFB app are told why, with token, not that
// SkyDemonConnect doesn't run, the EFB app also the notices.
func serveNoFolder(
	ctx context.Context,
	l *log.Logger,
	env *routeEnv,
	links routeLinks,
	token string,
) {
	links.server.servesOff()
	links.notices.Add(notice.RunWarning("", noRoutesFolderText))

	serveOff(ctx, l, env, offConfig(links, token, noDocumentsReason, l), links.problems)
}

// commonConfig is what the route server gets of links with the routes on
// or off alike, as the route plugin and the EFB app are told it with each
// answer, see route.Told: the cockpit set-up's switches of links' server
// link, see cockpitSetupOf, the EFB app links' notices, the sim's flight,
// see routeserver.Config.SimFlight, and its takeoff, its METARs, see
// routeserver.Config.Weather, the window of the EFB app's page,
// SkyDemonConnect's version, and that SkyDemon isn't connected, see
// routeserver.Config.NotConnected.
func commonConfig(links routeLinks, l *log.Logger) routeserver.Config {
	return routeserver.Config{
		Log:         l,
		Setup:       cockpitSetupOf(links.server.setup, l),
		SetupLoads:  cockpitLoadsOf(links.server.setupLoads, l),
		SetupNext:   cockpitNextOf(links.server.setupNext, l),
		SetupBug:    cockpitBugOf(links.server.setupBug, l),
		SetupRefuel: cockpitRefuelOf(links.server.setupRefuel, l),
		FirstAsked:  links.problems.restarted,
		Notices:     efbNotices(links.notices),
		SimFlight:   links.server.simFlight,
		Takeoff:     links.server.takeoff,
		Weather:     links.server.weather,
		Window:      links.server.pageWindow(),
		Version:     version,

		NotConnected: links.server.notConnected,
	}
}

// offConfig is the route server's that tells the route plugin and the EFB
// app only why they get no routes, see routeserver.Config.Off: reason,
// routeserver.RoutesOffReason for "", proven with token.
func offConfig(links routeLinks, token, reason string, l *log.Logger) *routeserver.Config {
	cfg := commonConfig(links, l)
	cfg.Token, cfg.OffReason = token, reason

	return &cfg
}

func runRoutesWith(
	ctx context.Context,
	c *config,
	links routeLinks,
	l *log.Logger,
	env routeEnv,
) {
	var wg sync.WaitGroup

	w := links.gtn
	if w != nil {
		defer w.Close() // after wg.Wait, deferred below: Watch writes no more
	}

	upkeep := newUpkeep(env, links, c.failedUpdate, l)

	st, whileRunning := upkeep.Start()
	if whileRunning || env.loadsLater(links.owners) {
		links.needRestart()
	}

	wg.Go(func() { untilRestart(ctx, env, links.problems) })

	wg.Go(func() {
		updateLater(ctx, l, env, links, upkeep, st)
		installLate(ctx, l, env, links, upkeep)
	})

	defer wg.Wait()

	dir, err := routesFolder(c, env.documents)
	if err != nil {
		l.Printf("route: %v; set -routes to SkyDemon's Routes folder", err)
		serveNoFolder(ctx, l, &env, links, upkeep.Token)

		return
	}

	l.Printf("route: %s", routesText(dir, pluginOf(len(env.installs) > 0, st), w != nil))

	srv := newRouteServer(dir, c, links, env, st, upkeep, l)

	// No form opens once the app stops, also from the tray, without the
	// server serving, e.g. after it couldn't listen.
	_ = context.AfterFunc(ctx, srv.Stop)

	wg.Go(func() { srv.NameRoutes(ctx) })
	wg.Go(func() { srv.WatchAirfields(ctx, airfieldCheck, links.warnNoAirfield) })
	wg.Go(func() { srv.WatchSavedOver(ctx, airfieldCheck, links.warnSavedOver) })

	links.server.setServer(srv)

	if w != nil {
		wg.Go(func() { srv.Watch(ctx, routeCheck, links.connected, w.SetFileRoute) })
	}

	serveRoutes(ctx, srv, &env, links.problems, l)

	// Done by the end, which AfterFunc's call may not be yet.
	if ctx.Err() != nil {
		srv.Stop()
	}
}

// warnNoAirfield is the tell of routeserver.Server.WatchAirfields.
func (links *routeLinks) warnNoAirfield(text string, stale func() bool) {
	n := notice.Warning("airfield", text)
	n.Stale = stale
	links.notices.Add(n)
}

// warnSavedOver is the tell of routeserver.Server.WatchSavedOver.
func (links *routeLinks) warnSavedOver(text string, stale func() bool) {
	n := notice.Warning(simbriefNotice, text)
	n.Title, n.Stale = "SimBrief plan saved over", stale
	links.notices.Add(n)
}

// needRestart has the tray say that MSFS must restart for the plugin: in
// the menu, see problemRestart, then in the welcome or a balloon, see
// tray.Options.PluginInstalled.
func (links *routeLinks) needRestart() {
	links.problems.set(problemRestart)

	if links.installed != nil {
		links.installed.Store(true)
	}
}

// loadsLater reports whether the plugin was installed after the MSFS that
// runs started, also by a SkyDemonConnect before this one: MSFS loads it
// only at its next start.
func (env *routeEnv) loadsLater(owners *plugin.Owners) bool {
	if env.started == nil || !env.running() {
		return false
	}

	started, err := env.started()

	return err == nil && started != 0 &&
		plugin.InstalledSince(userDirs(env.installs), owners, time.Unix(0, started))
}

// updateLater updates the plugin once MSFS closed, or as the app stops, if
// st, of upkeep's Start, left it for later.
func updateLater(
	ctx context.Context,
	l *log.Logger,
	env routeEnv,
	links routeLinks,
	upkeep *plugin.Upkeep,
	st plugin.Summary,
) {
	if st.Later {
		upkeep.Later(ctx, func() { updateAtEnd(ctx, l, env, links, upkeep) })
	}
}

// installLate installs the plugin where the start found no MSFS 2024, or
// none that ever ran, and so without a Community folder: MSFS makes its
// folders as it runs, so it looks for them again each time MSFS ran and
// closed, until the plugin is in one, or ctx is done: also then, once, where
// that is as MSFS closed, which a copy MSFS started ends with.
func installLate(
	ctx context.Context,
	l *log.Logger,
	env routeEnv,
	links routeLinks,
	upkeep *plugin.Upkeep,
) {
	const always = time.Duration(math.MaxInt64)

	if env.find == nil {
		return
	}

	closed := func() bool { return !env.running() }

	for links.problems.lasts(problemNoMSFS) || links.problems.lasts(problemNotInstalled) {
		if !background.Gone(closed, always, env.pace.Check, ctx.Done()) ||
			!background.Gone(env.running, always, env.pace.Check, ctx.Done()) {
			if links.msfsClosed() {
				upkeep.Dirs = userDirs(env.find())
				updateAtEnd(ctx, l, env, links, upkeep)
			}

			return
		}

		l.Printf("route: MSFS ran and closed; looking for it again, to install its plugin")

		upkeep.Dirs = userDirs(env.find())

		// MSFS may run again already.
		st, whileRunning := upkeep.Start()
		if whileRunning {
			links.needRestart()
			untilRestart(ctx, env, links.problems)
		}

		updateLater(ctx, l, env, links, upkeep, st)
	}
}

// untilRestart ends problemRestart, of problems, once MSFS closed: its
// next start loads the plugin. It returns then, once the problem is over
// already, as the plugin asked, see routeserver.Config.FirstAsked, or
// once ctx is done.
func untilRestart(ctx context.Context, env routeEnv, problems *routeProblems) {
	const always = time.Duration(math.MaxInt64)

	waiting := func() bool { return problems.lasts(problemRestart) && env.running() }
	if background.Gone(waiting, always, env.pace.Check, ctx.Done()) {
		problems.restarted()
	}
}

// noRoutesFolderText is what the tray tells once SkyDemon's Routes folder
// can't be found, as Windows doesn't say where the Documents folder is,
// which holds it, so that no route is served; noDocumentsLine is the
// tray menu's line of it, and noDocumentsReason what the route plugin
// and the EFB app say of it, after "SkyDemonConnect: ", in one line of
// the MFD as routeserver's reasons.
const (
	noDocumentsLine = "SkyDemon routes aren't served: no Documents folder"

	noRoutesFolderText = "SkyDemon routes aren't served: Windows doesn't tell " +
		"SkyDemonConnect where your Documents folder is, which holds SkyDemon's Routes " +
		"folder. Set the Routes folder in Settings… in the tray menu, then restart " +
		"SkyDemonConnect."
	noDocumentsReason = "no Documents folder: set the Routes folder, then restart"
	// noRouteGivenReason is why the plugins get no route with -no-route
	// on the command line, which the Settings can't turn on.
	noRouteGivenReason = routeserver.RoutesOffHead + ": it was started with -no-route"
)

// tokenFailedText is what the tray tells once the plugin's token couldn't
// be read.
const tokenFailedText = "Couldn't read the key of SkyDemonConnect's MSFS plugin: the " +
	"avionics and the EFB app may refuse its routes until MSFS restarts. See Open " +
	"log in the tray menu."

// newRouteServer is the route server of the routes in dir, for the plugin
// installed as st says, kept up as upkeep says, see routeserver.Config.Token,
// Updating and Refused, with links' server link.
func newRouteServer(
	dir string,
	c *config,
	links routeLinks,
	env routeEnv,
	st plugin.Summary,
	upkeep *plugin.Upkeep,
	l *log.Logger,
) *routeserver.Server {
	// The ID tells the plugin MSFS runs to ask for a restart: not when
	// MSFS may run another package of that name, e.g. a linked one.
	id := plugin.ID()
	if st.Foreign {
		id = ""
	}

	measured := &measuredCruise{log: l, dir: appDir()}

	cfg := commonConfig(links, l)
	cfg.Dir, cfg.AheadFile = dir, links.aheadFile
	// A folder given with -routes that is missing is a mistake to tell.
	cfg.DefaultFolder = c.routes == ""
	cfg.Plugin, cfg.Token = id, upkeep.Token
	cfg.Updating, cfg.Refused = upkeep.Updating, upkeep.Refused
	cfg.Aircraft = newAircraftMaker(dir, measured.levels, links.saved, l).make
	cfg.Measured, cfg.MeasuredBefore = measured.keep, measured.tell
	cfg.Flight = links.flight
	cfg.Distances = &ownDistances{log: l, dir: appDir()}
	cfg.SimBriefRecord = simbriefimport.RecordFile(appDir())

	// A nil pointer would be a namer that isn't nil.
	var fixes route.Namer
	if n := fixesNamer(links.fixes, links.msfs, l); n != nil {
		fixes = n
	}

	links.server.configure(&cfg)
	setNamers(&cfg, env, fixes, l)

	return routeserver.New(&cfg)
}

// aheadRoutesFile, in appDir, keeps the routes dated ahead of the PC's
// clock, see routeserver.Config.AheadFile.
const aheadRoutesFile = "routes-dated-ahead.json"

// aheadFile is aheadRoutesFile in dir, "" without dir.
func aheadFile(dir string) string {
	if dir == "" {
		return ""
	}

	return filepath.Join(dir, aheadRoutesFile)
}

// pluginRefusedText is what the tray tells once a copy run as
// administrator doesn't install or update the plugin, see
// plugin.Result.Refused.
const pluginRefusedText = "Run as administrator, SkyDemonConnect doesn't install or " +
	"update its MSFS plugin: others may replace the Community folder. Close MSFS and " +
	"start SkyDemonConnect once yourself, or remove other users' Modify and Full control " +
	"there (Properties → Security)."

// pluginBehindLinkText is what the tray tells once a copy run as
// administrator doesn't even look in the Community folder, see
// plugin.ErrExposedLink: starting a copy without administrator rights
// doesn't change that, but what the log names does.
const pluginBehindLinkText = "Run as administrator, SkyDemonConnect doesn't look in the " +
	"Community folder: others may move a folder above it, past a link. Remove other " +
	"users' Modify and Full control on the folder the log names (Properties → Security)."

// pluginNotUpdatedText is what the tray tells once the update of the
// plugin left for MSFS to close failed after its tries, see
// plugin.Upkeep.OnGaveUp.
const pluginNotUpdatedText = "SkyDemonConnect's MSFS plugin couldn't be updated after MSFS " +
	"closed: it is updated the next time SkyDemonConnect starts and MSFS is closed. See " +
	"Open log in the tray menu."

// pluginNotInstalledText is what the tray tells as MSFS 2024 was found, but
// the plugin couldn't be installed, see plugin.Summary.Missing.
const pluginNotInstalledText = "SkyDemonConnect couldn't install its MSFS plugin: the " +
	"avionics and the EFB app get no routes. MSFS's Community folder wasn't found or can't " +
	"be written to: see Open log in the tray menu, and start SkyDemonConnect again after."

// efbNotices is the route server's Config.Notices of notices, nil for
// none.
func efbNotices(notices *notice.Hub) func(seen int64) []route.Notice {
	if notices == nil {
		return nil
	}

	return notices.ForEFB
}

// newUpkeep keeps the plugin current in env's installations, as a copy
// run as links' owners, with the token installed already, read as env
// says, see plugin.ReadToken, telling links' problems that it couldn't
// be read, or once a copy run as administrator refuses the plugin, see
// pluginRefusedText; failed is plugin.Upkeep.Failed.
func newUpkeep(env routeEnv, links routeLinks, failed string, l *log.Logger) *plugin.Upkeep {
	read := env.read()
	dirs := userDirs(env.installs)

	// A Community folder behind a link is told by the install's refusal,
	// see refusalOf.
	token, err := plugin.ReadToken(dirs, read.copied, read.wait, links.owners, l)
	if err != nil && !errors.Is(err, plugin.ErrExposedLink) {
		links.problems.set(problemToken)
	}

	upkeep := &plugin.Upkeep{
		Dirs:      dirs,
		Version:   version,
		Token:     token,
		Failed:    failed,
		Copied:    read.copied,
		Owners:    links.owners,
		Running:   env.running,
		OnRefused: func(why error) { links.problems.set(refusalOf(why)) },
		// Without any plugin, the problem told already says what to do.
		OnGaveUp: func() {
			if !links.problems.lasts(problemNotInstalled) {
				links.notices.Add(notice.RunWarning("", pluginNotUpdatedText))
			}
		},
		// The plugin with the new token, as MSFS loads it at its next
		// start, proves the answers again.
		OnInstalled: func() { links.problems.end(problemToken) },
		Pace:        env.pace,
		Log:         l,
	}
	// Of its Dirs as they are then, see installLate.
	upkeep.OnInstall = func(st plugin.Summary) {
		links.problems.installed(len(upkeep.Dirs) > 0, st)
	}

	return upkeep
}

// routesFolder is the folder SkyDemon saves its routes to: -routes, else
// SkyDemon's own "SkyDemon\Routes" in Documents, which documents tells,
// documentsDir for nil.
func routesFolder(c *config, documents func() (string, error)) (string, error) {
	if c.routes != "" {
		return c.routes, nil
	}

	if documents == nil {
		documents = documentsDir
	}

	docs, err := documents()
	if err != nil {
		return "", err
	}

	return filepath.Join(docs, "SkyDemon", "Routes"), nil
}

// setNamers sets the namers of the points of the routes cfg serves, in
// its Dir. The names of the pilot's user waypoints in SkyDemon go with a
// route at once, read again as they change, as do the towns' names of
// the places bundled; those of the towns' countries' places come later,
// apart from openAIP's, which go first, and the sim's waypoints', VORs'
// and NDBs', which go next, by fixes, nil for none. The names kept go
// with a route's first answer, the others come later, if at all: the
// routes go out without them meanwhile. openAIP's namer tells the FIS of
// an airport and of an aircraft in flight too, see fisFinder.
func setNamers(cfg *routeserver.Config, env routeEnv, fixes route.Namer, l *log.Logger) {
	cfg.Locals = []routeserver.LocalNamer{
		userwaypoints.NewNamer(flightplan.WaypointsFolder(cfg.Dir), l),
	}

	openAIP := namerOf(env, l)
	cfg.Namers = []route.Namer{openAIP, fixes}

	if f, ok := openAIP.(fisFinder); ok {
		cfg.FIS, cfg.FISAloft = f.FIS, f.FISAloft
	}

	if env.towns != nil {
		if towns := env.towns(l); towns != nil {
			cfg.Locals = append(cfg.Locals, towns.local)
			cfg.Namers = append(cfg.Namers, towns.namer)
		}
	}
}

// fisFinder is a namer that tells the FIS of an airport and of an
// aircraft in flight too, see routeserver.Config.FIS: liveOpenAIP.
type fisFinder interface {
	FIS(app, ctx context.Context, lat, lon float64, icao string) (routeserver.FISAnswer, error)
	FISAloft(app, ctx context.Context, lat, lon, altFt float64) (routeserver.FISAnswer, error)
}

// namerOf is env's namer of the routes' points, nil for none.
func namerOf(env routeEnv, l *log.Logger) route.Namer {
	if env.namer == nil {
		return nil
	}

	return env.namer(l)
}

// pluginState is how far the plugin's package reaches the route plugin
// and the EFB, for routesText.
type pluginState int

const (
	// pluginNoMSFS: no MSFS 2024 installation was found.
	pluginNoMSFS pluginState = iota
	// pluginOurs: SkyDemonConnect's package is in an installation.
	pluginOurs
	// pluginUnsure: only a failed update or install, other packages of
	// the name, e.g. a link, or packages that couldn't be looked at were
	// found: an older package may still be there, or the one MSFS runs
	// may be SkyDemonConnect's.
	pluginUnsure
	// pluginMissing: nothing was found in a Community folder, e.g.
	// without one.
	pluginMissing
)

// pluginOf is the plugin's state as installPlugin found it, st, with MSFS
// 2024 found or not.
func pluginOf(msfs bool, st plugin.Summary) pluginState {
	switch {
	case !msfs:
		return pluginNoMSFS
	case st.Ours:
		return pluginOurs
	case st.Unsure:
		return pluginUnsure
	}

	return pluginMissing
}

// routesText says where the routes saved in dir go: the route plugin of the
// G1000, the G3000 and the G3X Touch and the EFB through the plugin's
// package, as p tells, and the GTN.
func routesText(dir string, p pluginState, toGTN bool) string {
	const (
		missing = "not to the route plugin and the EFB: SkyDemonConnect's MSFS plugin isn't " +
			"installed, see above"
		unsure = "may not reach the route plugin and the EFB: see above"
	)

	saved := "routes saved in " + dir

	switch p {
	case pluginOurs:
		if toGTN {
			return saved + " go to the route plugin (G1000, G3000, G3X Touch), the EFB and the GTN"
		}

		return saved + " go to the route plugin (G1000, G3000, G3X Touch) and the EFB"
	case pluginUnsure:
		if toGTN {
			return saved + " go to the GTN, and " + unsure
		}

		return saved + " " + unsure
	case pluginMissing:
		if toGTN {
			return saved + " go to the GTN, " + missing
		}

		return saved + " go nowhere yet, " + missing
	case pluginNoMSFS:
	}

	if toGTN {
		return saved + " go to the GTN"
	}

	return saved + "; no avionics found (neither MSFS 2024 nor the TDS GTNXi)"
}

// updateAtEnd updates the plugin as the app stops, as ctx, done, tells, if
// MSFS is closed, waiting for it only when the app stops because MSFS
// closed: a Quit isn't kept waiting. As Windows ends the session it
// doesn't update at all: Windows may end the process halfway, which
// would leave MSFS without the plugin.
func updateAtEnd(
	ctx context.Context,
	l *log.Logger,
	env routeEnv,
	links routeLinks,
	upkeep *plugin.Upkeep,
) {
	const later = "MSFS plugin is updated the next time SkyDemonConnect runs and MSFS is " +
		"closed or closes"

	wait := time.Duration(0)
	if links.msfsClosed() {
		wait = env.exitWait
	}

	// Windows may end the session while MSFS is waited for.
	msfsGone := background.Gone(env.running, wait, msfsExitPoll, endingOf(ctx))
	if msfsGone && links.msfsGone != nil {
		links.msfsGone.Store(true)
	}

	if msfsGone && !sessionEnding(ctx) {
		upkeep.Install(true)

		return
	}

	if sessionEnding(ctx) {
		l.Printf("route: %v; %s", errSessionEnd, later)

		return
	}

	l.Printf("route: %s", later)
}

// userDirs are the folders of installs' exe.xml files, MSFS's user
// folders.
func userDirs(installs exexml.Installs) []string {
	dirs := make([]string, 0, len(installs))
	for _, exeXML := range installs {
		dirs = append(dirs, filepath.Dir(exeXML))
	}

	return dirs
}

// installPlugin installs or, with update, updates the plugin in installs,
// with the token installed already, else a new one, see plugin.Token, e.g.
// for -finish-update, copied to the file tokenCopy, see pluginTokenCopy.
func installPlugin(
	installs exexml.Installs,
	tokenCopy string,
	l *log.Logger,
	update bool,
) {
	dirs := userDirs(installs)
	owners := pluginOwners()
	token, _ := plugin.ReadToken(dirs, tokenCopy, plugin.TokenWait, owners, l) // logged
	upkeep := plugin.Upkeep{
		Dirs: dirs, Version: version, Token: token, Copied: tokenCopy, Owners: owners, Log: l,
	}

	upkeep.Install(update)
}

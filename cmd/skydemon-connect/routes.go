package main

import (
	"context"
	"log"
	"net"
	"os"
	"path/filepath"
	"slices"
	"sync"
	"sync/atomic"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/exexml"
	"github.com/saschagrunert/skydemon-connect/internal/flightplan"
	"github.com/saschagrunert/skydemon-connect/internal/geonames"
	"github.com/saschagrunert/skydemon-connect/internal/gtn"
	"github.com/saschagrunert/skydemon-connect/internal/openaip"
	"github.com/saschagrunert/skydemon-connect/internal/plugin"
	"github.com/saschagrunert/skydemon-connect/internal/position"
	"github.com/saschagrunert/skydemon-connect/internal/route"
	"github.com/saschagrunert/skydemon-connect/internal/routeserver"
	"github.com/saschagrunert/skydemon-connect/internal/simfixes"
	"github.com/saschagrunert/skydemon-connect/internal/throttle"
	"github.com/saschagrunert/skydemon-connect/internal/tray"
	"github.com/saschagrunert/skydemon-connect/internal/userwaypoints"
)

// routesFunc hands SkyDemon's routes to the avionics until ctx is done,
// or, with -no-route, tells the plugin that they are off.
type routesFunc func(ctx context.Context, c *config, links routeLinks, l *log.Logger)

// routeLinks are what the routes need of the rest of the app.
type routeLinks struct {
	// gtn writes the route for the TDS GTNXi, nil without one.
	gtn *gtn.Writer
	// forms fill in VATSIM's flight plan form and SimBrief's dispatch page
	// with the route, never nil.
	forms *forms
	// msfsClosed reports whether the app stops because MSFS closed, and
	// connected whether a session with MSFS is up.
	msfsClosed, connected func() bool
	// flight is the sim's aircraft in its flight, by which the route
	// server tells which route of a file of several is flown; nil for
	// none, which serves the first.
	flight func() (position.Flight, bool)
	// installed is set once the plugin was installed while MSFS ran,
	// which loads it only at its next start, for the tray to say so; nil
	// for none to tell.
	installed *atomic.Bool
	// problems are why the routes don't reach the avionics, for the tray
	// to tell, and notices other balloons for it, e.g. that openAIP
	// refused the key; nil for none to tell.
	problems *routeProblems
	notices  *balloonSlot
	// fixes holds the sim's waypoints, VORs and NDBs, which name the
	// routes' points, nil for none; msfs reports whether a session with
	// MSFS itself is up, not the demo's, nil for never.
	fixes *simfixes.Store
	msfs  func() bool
	// owners are pluginOwners, of a copy run as administrator, nil for
	// another, see plugin.Install, or a test's.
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

// routeProblem is a reason the routes don't reach the avionics, see
// routeProblems.
type routeProblem int

const (
	// problemToken: the plugin's token couldn't be read, see
	// tokenFailedText.
	problemToken routeProblem = iota
	// problemRefused: a copy run as administrator doesn't install or
	// update the plugin, see pluginRefusedText.
	problemRefused
	// problemPort: another program listens on the routes' port, see
	// portTakenText.
	problemPort
)

// text is what a balloon tells of p as it starts.
func (p routeProblem) text() string {
	switch p {
	case problemToken:
		return tokenFailedText
	case problemRefused:
		return pluginRefusedText
	case problemPort:
		return portTakenText
	}

	return ""
}

// line is the tray menu's line of p while it lasts, "" for none: the
// token's lasts until MSFS restarts, which this copy doesn't follow, so
// only its balloon tells it. Each is at most tray.MaxMenuLine long.
func (p routeProblem) line() string {
	switch p {
	case problemToken:
		return ""
	case problemRefused:
		return "MSFS plugin not updated: others may change Community"
	case problemPort:
		return "Routes not served: " + routeserver.Addr + " in use"
	}

	return ""
}

// routeProblems are why the routes don't reach the avionics, for the
// tray: each is told in a balloon as it starts, one after the other in
// the order they came, and listed in the menu while it lasts: the MFD and
// the EFB app point to the refused plugin's line.
type routeProblems struct {
	mu sync.Mutex
	// now are the problems that last, and untold those of them whose
	// balloon wasn't shown yet, the oldest first.
	now, untold []routeProblem
}

// set notes that p started, unless it lasts already.
func (r *routeProblems) set(p routeProblem) {
	if r == nil {
		return
	}

	r.mu.Lock()
	defer r.mu.Unlock()

	if !slices.Contains(r.now, p) {
		r.now = append(r.now, p)
		r.untold = append(r.untold, p)
	}
}

// portFree notes that the routes' port is free again, so that its
// problem, the only one that ends while the app runs, is neither listed
// nor told, if it wasn't yet.
func (r *routeProblems) portFree() {
	if r == nil {
		return
	}

	r.mu.Lock()
	defer r.mu.Unlock()

	is := func(p routeProblem) bool { return p == problemPort }
	r.now = slices.DeleteFunc(r.now, is)
	r.untold = slices.DeleteFunc(r.untold, is)
}

// take is the balloon of the oldest problem not told yet, nil for none,
// once.
func (r *routeProblems) take() *tray.Balloon {
	if r == nil {
		return nil
	}

	r.mu.Lock()
	defer r.mu.Unlock()

	if len(r.untold) == 0 {
		return nil
	}

	p := r.untold[0]
	r.untold = r.untold[1:]

	return &tray.Balloon{Title: tray.RoutesProblemTitle, Text: p.text(), Warning: true, Show: nil}
}

// lines are the menu's lines of the problems that last, see line.
func (r *routeProblems) lines() []string {
	if r == nil {
		return nil
	}

	r.mu.Lock()
	defer r.mu.Unlock()

	var lines []string

	for _, p := range r.now {
		if line := p.line(); line != "" {
			lines = append(lines, line)
		}
	}

	return lines
}

// balloonSlot holds a balloon for the tray to show, the latest given, see
// tray.Options.Balloons: one is enough for its one producer, the openAIP
// namer, which tells once.
type balloonSlot struct {
	b atomic.Pointer[tray.Balloon]
}

// add holds b, unless nil, in place of one not shown yet.
func (q *balloonSlot) add(b *tray.Balloon) {
	if q != nil && b != nil {
		q.b.Store(b)
	}
}

// take is the balloon held, nil for none, once.
func (q *balloonSlot) take() *tray.Balloon {
	if q == nil {
		return nil
	}

	return q.b.Swap(nil)
}

// routeStatus is the tray's lines of the route handed out and of the
// GTN's files, see routeserver.Server.Status and gtn.Writer.Ready, with
// forms' route server, none before it runs, and w, nil for no GTN, then
// those of the problems that last; each cut to tray.MaxMenuLine.
func routeStatus(forms *forms, w *gtn.Writer, problems *routeProblems) func() []string {
	return func() []string {
		var lines []string

		if srv := forms.current(); srv != nil {
			lines = append(lines, srv.Status())
		}

		if w != nil {
			lines = append(lines, w.Ready())
		}

		lines = append(lines, problems.lines()...)

		out := lines[:0]

		for _, line := range lines {
			if line != "" {
				out = append(out, balloonCut(line, tray.MaxMenuLine))
			}
		}

		return out
	}
}

// routeCheck is how often a newly saved route is looked for, for the GTN.
const routeCheck = 2 * time.Second

// newGTN is the writer of flight plans for the TDS GTNXi installed below
// programData, nil without one. check, unless nil, is asked before each
// write whether the folder is safe to write to, see gtn.NewChecked.
func newGTN(programData string, check func(dir string) error, l *log.Logger) *gtn.Writer {
	dir := gtn.Folder(programData)
	if dir == "" {
		return nil
	}

	checked := ""
	if check != nil {
		checked = ", its folder checked before each write as this copy runs as administrator"
	}

	l.Printf("route: routes go to the TDS GTNXi too, as %s in %s, their points' names as %s "+
		"in %s%s", gtn.Name, dir, gtn.WaypointsName, filepath.Dir(dir), checked)

	return gtn.NewChecked(dir, check, l)
}

const (
	// pluginCheck is how often an update of the plugin that waits for MSFS
	// to close looks whether it has: often, so that it lands while MSFS
	// restarts, which may take a few seconds only; a look at the processes
	// is cheap. Just after MSFS closed it may still hold files: a failed
	// update is then tried again pluginQuick times at pluginCheck, which
	// don't count as tries. After that, pluginRetry is how long after a
	// failed update it is tried again, or as soon as MSFS closes again, at
	// most pluginTries times once MSFS is closed.
	pluginCheck = time.Second
	pluginQuick = 4
	pluginRetry = 30 * time.Second
	pluginTries = 10
	// msfsExitWait is how long the end, as MSFS closed, waits for MSFS to
	// be gone, to update the plugin: an app not watching MSFS quits with
	// the session, while MSFS is still closing. Less than routesWait.
	msfsExitWait = 8 * time.Second
	msfsExitPoll = 250 * time.Millisecond
)

// routeEnv is what runRoutes works with, other than in tests.
type routeEnv struct {
	installs exexml.Installs
	running  func() bool
	// addr is where the route server listens.
	addr string
	// check is pluginCheck, retry pluginRetry, exitWait msfsExitWait.
	check, retry, exitWait time.Duration
	// namer names the routes' points, nil for none: liveOpenAIP's.
	namer func(*log.Logger) route.Namer
	// towns names the routes' towns, nil for none: townNamer's.
	towns func(*log.Logger) *townNames
	// token is the one installed with the plugin, see plugin.Token, the
	// same for every install of a run: runRoutesWith sets it.
	token string
	// listening is how the route server listens on addr.
	listening *listening
	// tokenRead is how the plugin's token is read, nil for at once and
	// without a copy.
	tokenRead *tokenRead
}

// tokenRead is how the plugin's token is read, see plugin.Token: wait is
// how long apart it is read again, should it fail, plugin.TokenWait, and
// copied the file that keeps a copy of it, pluginTokenCopy, "" for none.
type tokenRead struct {
	wait   time.Duration
	copied string
}

// listening is how the route server listens, see serveRoutes: with
// listen, routeserver.Listen for nil, again after retry, telling the port
// as taken after giveUp.
type listening struct {
	listen        func(ctx context.Context, addr string) (net.Listener, error)
	retry, giveUp time.Duration
}

const (
	// listenRetry is how long after the routes' port was found in use it
	// is listened on again, twice as long each time, up to listenMaxWait,
	// until listenGiveUp, then every listenSlowWait.
	listenRetry    = time.Second
	listenMaxWait  = 10 * time.Second
	listenGiveUp   = 45 * time.Second
	listenSlowWait = 30 * time.Second
)

// runRoutes brings the plugin up to date in each MSFS 2024 installation,
// serves the route last saved in SkyDemon to it and writes it for the GTN;
// with -no-route, it tells the plugin that they are off, see
// runRoutesOff.
func runRoutes(ctx context.Context, c *config, links routeLinks, l *log.Logger) {
	if c.noRoute {
		runRoutesOff(ctx, l)

		return
	}

	runRoutesWith(ctx, c, links, l, routeEnv{
		installs: exexml.Find(),
		running:  msfsRunning,
		addr:     routeserver.Addr,
		check:    pluginCheck,
		retry:    pluginRetry,
		exitWait: msfsExitWait,

		listening: &listening{listen: routeserver.Listen, retry: listenRetry, giveUp: listenGiveUp},
		tokenRead: &tokenRead{wait: plugin.TokenWait, copied: pluginTokenCopy()},
		namer: func(l *log.Logger) route.Namer {
			return newLiveOpenAIP(func() *openaip.Namer {
				return openAIPNamer(appDir(), os.Getenv, airportsOf(links.forms), links.notices, l)
			}, links.keyChanges)
		},
		towns: func(l *log.Logger) *townNames {
			return townNamer(placesPath(), appDir(), geonames.BaseURL, l)
		},
	})
}

// runRoutesOff tells the plugin, while SkyDemon routes are off, that they
// are, until ctx is done, see runRoutesOffWith.
func runRoutesOff(ctx context.Context, l *log.Logger) {
	runRoutesOffWith(ctx, l, routeEnv{
		installs: exexml.Find(),
		addr:     routeserver.Addr,

		listening: &listening{listen: routeserver.Listen, retry: listenRetry, giveUp: listenGiveUp},
		tokenRead: &tokenRead{wait: plugin.TokenWait, copied: pluginTokenCopy()},
	})
}

// runRoutesOffWith serves, on env.addr, why the route plugin and the EFB
// app get no routes, see routeserver.Config.Off, proven with the plugin's
// token, until ctx is done: they would say else that SkyDemonConnect
// doesn't run. The plugin is left as it is, and a port another program
// uses is only logged.
func runRoutesOffWith(ctx context.Context, l *log.Logger, env routeEnv) {
	read := env.tokenRead
	if read == nil {
		read = &tokenRead{wait: 0, copied: ""}
	}

	token := pluginToken(env.installs, read.copied, read.wait, nil, l)

	srv := routeserver.New(&routeserver.Config{Log: l, Token: token, Off: true})

	l.Printf("route: SkyDemon routes off; the route plugin and the EFB app are told so")
	serveRoutes(ctx, srv, &env, nil, l)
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

	var plug pluginUpdate

	read := env.tokenRead
	if read == nil {
		read = &tokenRead{wait: 0, copied: ""}
	}

	env.token = pluginToken(env.installs, read.copied, read.wait, links.problems, l)

	st := installAtStart(env, links, l)
	plug.start(st)

	if st.Later {
		wg.Go(func() {
			updatePluginLater(ctx, l, env, links, plug.settle)
		})
	}

	defer wg.Wait()

	dir, err := routesFolder(c)
	if err != nil {
		l.Printf("route: %v; set -routes to SkyDemon's Routes folder", err)
		links.forms.noServer()

		return
	}

	l.Printf("route: %s", routesText(dir, pluginOf(len(env.installs) > 0, st), w != nil))

	srv := newRouteServer(dir, c, links, env, st, plug.updating.Load, plug.refused.Load, l)

	// No form opens once the app stops, also from the tray, without the
	// server serving, e.g. after it couldn't listen.
	_ = context.AfterFunc(ctx, srv.Stop)

	wg.Go(func() { srv.NameRoutes(ctx) })

	links.forms.setServer(srv)

	if w != nil {
		wg.Go(func() { srv.Watch(ctx, routeCheck, links.connected, w.SetNamedRoute) })
	}

	serveRoutes(ctx, srv, &env, links.problems, l)

	// Done by the end, which AfterFunc's call may not be yet.
	if ctx.Err() != nil {
		srv.Stop()
	}
}

// tokenFailedText is what the tray tells once the plugin's token couldn't
// be read.
const tokenFailedText = "Couldn't read the key of SkyDemonConnect's MSFS plugin: the " +
	"avionics and the EFB app may refuse its routes until MSFS restarts. See Open " +
	"log in the tray menu."

// pluginToken is the token to install the plugin with in installs, see
// plugin.Token, read again wait apart, else taken from, and copied to,
// the file tokenCopy, and logs whether it was kept. One that could be
// neither read nor taken from the copy is told as a problem: the plugin
// MSFS runs now may refuse the new one.
func pluginToken(
	installs exexml.Installs,
	tokenCopy string,
	wait time.Duration,
	problems *routeProblems,
	l *log.Logger,
) string {
	token, from, err := plugin.Token(userDirs(installs), tokenCopy, wait)

	switch {
	case err != nil && from != "":
		l.Printf("route: %v; the token kept in %s is used", err, from)
	case err != nil:
		l.Printf("route: %v; a new token is used, which the plugin MSFS runs now, if any, "+
			"refuses until MSFS restarts with the plugin updated", err)
		problems.set(problemToken)
	case from != "":
		l.Printf("route: MSFS plugin's token kept from %s", from)
	case len(installs) > 0:
		l.Printf("route: MSFS plugin gets a new token")
	}

	return token
}

// serveRoutes serves srv on env.addr until ctx is done, listening as
// listenFor does.
func serveRoutes(
	ctx context.Context,
	srv *routeserver.Server,
	env *routeEnv,
	problems *routeProblems,
	l *log.Logger,
) {
	listener := env.listening.listenFor(ctx, env.addr, problems, l)
	if listener != nil {
		logServed(srv.Serve(ctx, listener), l)
	}
}

// listenFor listens on addr until it can, or ctx is done: nil then, or for
// another error than the port in use, which it logs. A port in use is
// listened on again, after lg.retry, then twice as long each time, up to
// listenMaxWait: Windows may keep it for a while after the copy before
// quit, while the connections it accepted close, and another program may
// let go of it later. Only after lg.giveUp of that is it told as taken,
// and listened on every listenSlowWait from then on.
func (lg *listening) listenFor(
	ctx context.Context,
	addr string,
	problems *routeProblems,
	l *log.Logger,
) net.Listener {
	listen := lg.listen
	if listen == nil {
		listen = routeserver.Listen
	}

	var inUse portInUse

	waits := throttle.Backoff{Min: lg.retry, Max: listenMaxWait}

	for wait := waits.Next(); ; wait = nextWait(&waits, inUse.told) {
		listener, err := listen(ctx, addr)

		switch {
		case err == nil:
			if !inUse.since.IsZero() {
				l.Printf("route: listening on %s now", addr)
				problems.portFree()
			}

			return listener
		case !addrInUse(err) || ctx.Err() != nil:
			logServed(err, l)

			return nil
		}

		inUse.failed(err, lg.giveUp, problems, l)

		select {
		case <-ctx.Done():
			return nil
		case <-time.After(wait):
		}
	}
}

// portInUse is since when the routes' port was found in use, and whether
// that was told as taken.
type portInUse struct {
	since time.Time
	told  bool
}

// failed notes a listen that found the port in use, as err says: the
// first is logged, and after giveUp it is told as taken, once.
func (p *portInUse) failed(
	err error,
	giveUp time.Duration,
	problems *routeProblems,
	l *log.Logger,
) {
	if p.since.IsZero() {
		p.since = time.Now()

		l.Printf("route: %v; trying again, as the copy before may still hold it "+
			"for a moment", err)
	}

	if !p.told && time.Since(p.since) >= giveUp {
		p.told = true

		portTaken(err, problems, l)
	}
}

// nextWait is the next wait for the port, of waits, once told as taken
// or not.
func nextWait(waits *throttle.Backoff, told bool) time.Duration {
	if told {
		return listenSlowWait
	}

	return waits.Next()
}

// newRouteServer is the route server of the routes in dir, for the plugin
// installed as st says, updating and refused as they say, see
// routeserver.Config.Updating and Refused, with links' forms.
func newRouteServer(
	dir string,
	c *config,
	links routeLinks,
	env routeEnv,
	st plugin.Summary,
	updating, refused func() bool,
	l *log.Logger,
) *routeserver.Server {
	// The ID tells the plugin MSFS runs to ask for a restart: not when
	// MSFS may run another package of that name, e.g. a linked one.
	id := plugin.ID()
	if st.Foreign {
		id = ""
	}

	cfg := routeserver.Config{
		Dir:      dir,
		Plugin:   id,
		Log:      l,
		Updating: updating,
		Refused:  refused,
		Token:    env.token,
		Aircraft: newAircraftMaker(dir, links.saved, l).make,
		Flight:   links.flight,
		// A folder given with -routes that is missing is a mistake to
		// tell.
		DefaultFolder: c.routes == "",
		AheadFile:     links.aheadFile,
	}

	// A nil pointer would be a namer that isn't nil.
	var fixes route.Namer
	if n := fixesNamer(links.fixes, links.msfs, l); n != nil {
		fixes = n
	}

	links.forms.configure(&cfg)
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

// pluginUpdate is what an older plugin MSFS runs is told of the update of
// its package, see routeserver.Config.Updating and Refused. updating is
// whether an update waits, e.g. for MSFS to close, until it is done: the
// plugin is then told to quit MSFS, not to restart it, as its package is
// still the older one. Given up, it stays so: the update is left to
// SkyDemonConnect's next start, which a restart of MSFS alone doesn't
// bring either. refused is whether a copy run as administrator refuses
// it, at the start or later, which quitting MSFS doesn't change: the
// plugin is told to see the tray, which tells how to get it, see
// pluginRefusedText.
type pluginUpdate struct {
	updating, refused atomic.Bool
}

// start notes the plugin's state after the install at the start, st.
func (p *pluginUpdate) start(st plugin.Summary) {
	p.updating.Store(st.Later)
	p.refused.Store(st.Refused != nil)
}

// settle notes that the update that waited is done, or, refused, that a
// copy run as administrator refused it: see updatePluginLater.
func (p *pluginUpdate) settle(refused bool) {
	p.refused.Store(refused)
	p.updating.Store(false)
}

// pluginRefusedText is what the tray tells once a copy run as
// administrator doesn't install or update the plugin, see
// plugin.Result.Refused.
const pluginRefusedText = "Run as administrator, SkyDemonConnect doesn't install or " +
	"update its MSFS plugin: others may replace the Community folder. Close MSFS and " +
	"start SkyDemonConnect once yourself, or remove other users' Modify and Full control " +
	"there (Properties → Security)."

// installAtStart installs or updates the plugin, an update only while
// MSFS is closed, and tells links of a plugin installed while MSFS runs,
// which MSFS loads only at its next start, and of one a copy run as
// administrator doesn't install or update, see pluginRefusedText.
func installAtStart(env routeEnv, links routeLinks, l *log.Logger) plugin.Summary {
	running := env.running()

	st := installPluginWith(env.installs, env.token, links.owners, l, !running)
	if running && st.Installed && links.installed != nil {
		links.installed.Store(true)
	}

	if st.Refused != nil {
		links.problems.set(problemRefused)
	}

	return st
}

// routesFolder is the folder SkyDemon saves its routes to: -routes, else
// SkyDemon's own "SkyDemon\Routes" in Documents.
func routesFolder(c *config) (string, error) {
	if c.routes != "" {
		return c.routes, nil
	}

	docs, err := documentsDir()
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
// routes go out without them meanwhile.
func setNamers(cfg *routeserver.Config, env routeEnv, fixes route.Namer, l *log.Logger) {
	cfg.Locals = []routeserver.LocalNamer{
		userwaypoints.NewNamer(flightplan.WaypointsFolder(cfg.Dir), l),
	}
	cfg.Namers = []route.Namer{namerOf(env, l), fixes}

	if env.towns != nil {
		if towns := env.towns(l); towns != nil {
			cfg.Locals = append(cfg.Locals, towns.local)
			cfg.Namers = append(cfg.Namers, towns.namer)
		}
	}
}

// namerOf is env's namer of the routes' points, nil for none.
func namerOf(env routeEnv, l *log.Logger) route.Namer {
	if env.namer == nil {
		return nil
	}

	return env.namer(l)
}

// portTakenText is what the tray tells once another program listens on
// the routes' port.
const portTakenText = "Another program uses the routes' port, " + routeserver.Addr +
	", e.g. another copy of SkyDemonConnect of another Windows user, or Windows keeps it: " +
	"the avionics and the EFB app get no routes from this copy. SkyDemonConnect takes " +
	"the port once it is free."

// portTaken logs that another program listens on the routes' port, as
// err says, and notes it as a problem for the tray.
func portTaken(err error, problems *routeProblems, l *log.Logger) {
	// One copy runs per Windows session: another copy is another user's,
	// if it is one.
	l.Printf("route: %v; another program listens there, e.g. another copy of "+
		"SkyDemonConnect of another Windows user, or Windows keeps the port, e.g. "+
		"for Hyper-V: the avionics get no routes from this copy, only that "+
		"program's, if any; listening again every %v", err, listenSlowWait)
	problems.set(problemPort)
}

// logServed logs why the route server couldn't serve, if it couldn't.
func logServed(err error, l *log.Logger) {
	if err != nil {
		l.Printf("route: %v", err)
	}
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

// updatePluginLater updates the plugin once MSFS is closed, and tries
// again when that fails, e.g. with files MSFS held just after it closed,
// calling done once it is up to date, or with true once a copy run as
// administrator refuses it, which links' problems tell. When ctx is done
// it updates as updateAtEnd does.
func updatePluginLater(
	ctx context.Context,
	l *log.Logger,
	env routeEnv,
	links routeLinks,
	done func(refused bool),
) {
	tick := time.NewTicker(env.check)
	defer tick.Stop()

	// next is when a failed update is tried again, unless MSFS ran in
	// between: zero for at once. quick are the quick retries left since
	// MSFS closed.
	var next time.Time

	quick := pluginQuick

	for tries := 0; tries < pluginTries; {
		select {
		case <-ctx.Done():
			updateAtEnd(ctx, l, env, links)

			return
		case now := <-tick.C:
			// A tick that comes with the end goes to it.
			if ctx.Err() != nil {
				continue
			}

			if env.running() {
				next, quick = time.Time{}, pluginQuick

				continue
			}

			if now.Before(next) {
				continue
			}

			st := installPluginWith(env.installs, env.token, links.owners, l, true)

			switch {
			case st.Refused != nil: // not tried again
				links.problems.set(problemRefused)
				done(true)

				return
			case !st.Later:
				done(false)

				return
			}

			// At the next tick.
			if quick > 0 {
				quick--

				continue
			}

			tries++
			next = now.Add(env.retry)
		}
	}

	l.Printf("route: MSFS plugin not updated after %d tries; it is updated the next time "+
		"SkyDemonConnect starts and MSFS is closed or closes", pluginTries)
}

// updateAtEnd updates the plugin as the app stops, as ctx, done, tells, if
// MSFS is closed, waiting for it only when the app stops because MSFS
// closed: a Quit isn't kept waiting. As Windows ends the session it
// doesn't update at all: Windows may end the process halfway, which
// would leave MSFS without the plugin.
func updateAtEnd(ctx context.Context, l *log.Logger, env routeEnv, links routeLinks) {
	const later = "MSFS plugin is updated the next time SkyDemonConnect runs and MSFS is " +
		"closed or closes"

	wait := time.Duration(0)
	if links.msfsClosed() {
		wait = env.exitWait
	}

	// Windows may end the session while MSFS is waited for.
	if gone(env.running, wait, msfsExitPoll, endingOf(ctx)) && !sessionEnding(ctx) {
		installPluginWith(env.installs, env.token, links.owners, l, true)

		return
	}

	if sessionEnding(ctx) {
		l.Printf("route: %v; %s", errSessionEnd, later)

		return
	}

	l.Printf("route: %s", later)
}

// gone reports whether running, asked every so often, turned false,
// waiting at most wait for it, and not once stop is closed: MSFS to
// close, or, at a start by MSFS, another copy to end, as
// win.AlreadyRunning tells. A wait of 0 asks once.
func gone(running func() bool, wait, every time.Duration, stop <-chan struct{}) bool {
	deadline := time.Now().Add(wait)

	for running() {
		if !time.Now().Before(deadline) {
			return false
		}

		select {
		case <-stop:
			return false
		case <-time.After(every):
		}
	}

	return true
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

// installPlugin is installPluginWith the token installed already, else a
// new one, see plugin.Token, e.g. for -finish-update, copied to the file
// tokenCopy, see pluginTokenCopy.
func installPlugin(
	installs exexml.Installs,
	tokenCopy string,
	l *log.Logger,
	update bool,
) plugin.Summary {
	return installPluginWith(installs, pluginToken(installs, tokenCopy, plugin.TokenWait, nil, l),
		pluginOwners(), l, update)
}

// installPluginWith installs or, with update, updates the plugin, with
// token, next to each of the exe.xml files, i.e. for each MSFS 2024
// installation.
func installPluginWith(
	installs exexml.Installs,
	token string,
	owners *plugin.Owners,
	l *log.Logger,
	update bool,
) plugin.Summary {
	results := plugin.Install(userDirs(installs), version, token, update, owners)
	for _, r := range results {
		logInstall(r, l)
	}

	return plugin.Summarize(results)
}

// logInstall logs what Install did in one installation.
func logInstall(r plugin.Result, l *log.Logger) {
	switch {
	case r.Refused != nil:
		l.Printf("route: MSFS plugin in %s not installed or updated by this copy, run as "+
			"administrator: %v; start SkyDemonConnect once yourself, not as administrator, "+
			"while MSFS is closed, or take other users' delete and full-control rights on "+
			"that folder", r.Community, r.Refused)
	case r.Err != nil:
		l.Printf("route: MSFS plugin: %v", r.Err)
	case r.Outdated:
		l.Printf("route: MSFS plugin in %s is updated once MSFS is closed; "+
			"MSFS loads the new one at its next start", r.Community)
	case r.Changed:
		l.Printf("route: MSFS plugin installed in %s; MSFS loads it at its next start",
			r.Community)
	default:
		l.Printf("route: MSFS plugin up to date in %s", r.Community)
	}
}

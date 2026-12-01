package main

import (
	"context"
	"errors"
	"io/fs"
	"log"
	"os"
	"path/filepath"
	"slices"
	"sync"
	"sync/atomic"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/exexml"
	"github.com/saschagrunert/skydemon-connect/internal/geonames"
	"github.com/saschagrunert/skydemon-connect/internal/gtn"
	"github.com/saschagrunert/skydemon-connect/internal/plugin"
	"github.com/saschagrunert/skydemon-connect/internal/position"
	"github.com/saschagrunert/skydemon-connect/internal/route"
	"github.com/saschagrunert/skydemon-connect/internal/routeserver"
	"github.com/saschagrunert/skydemon-connect/internal/userwaypoints"
)

// routesFunc hands SkyDemon's routes to the avionics until ctx is done.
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

	l.Printf("route: routes go to the TDS GTNXi too, as %s in %s%s", gtn.Name, dir, checked)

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
	// namer names the routes' points, nil for none: openAIPNamer's.
	namer func(*log.Logger) *route.Namer
	// towns names the routes' towns, nil for none: townNamer's.
	towns func(*log.Logger) *townNames
}

// runRoutes brings the plugin up to date in each MSFS 2024 installation,
// serves the route last saved in SkyDemon to it and writes it for the GTN.
func runRoutes(ctx context.Context, c *config, links routeLinks, l *log.Logger) {
	runRoutesWith(ctx, c, links, l, routeEnv{
		installs: exexml.Find(),
		running:  msfsRunning,
		addr:     routeserver.Addr,
		check:    pluginCheck,
		retry:    pluginRetry,
		exitWait: msfsExitWait,
		namer: func(l *log.Logger) *route.Namer {
			return openAIPNamer(appDir(), os.Getenv, airportsOf(links.forms), l)
		},
		towns: func(l *log.Logger) *townNames {
			return townNamer(placesPath(), appDir(), geonames.BaseURL, l)
		},
	})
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

	// updating is whether an update of the plugin waits, e.g. for MSFS to
	// close, until it is done: an older plugin MSFS runs is then told to
	// quit MSFS, not to restart it, as its package is still the older one.
	// Given up, it stays so: the update is left to SkyDemonConnect's next
	// start, which a restart of MSFS alone doesn't bring either.
	var updating atomic.Bool

	st := installAtStart(env, links, l)
	if st.later {
		updating.Store(true)
		wg.Go(func() {
			updatePluginLater(ctx, l, env, links.msfsClosed, func() { updating.Store(false) })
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

	// The ID tells the plugin MSFS runs to ask for a restart: not when
	// MSFS may run another package of that name, e.g. a linked one.
	id := plugin.ID()
	if st.foreign {
		id = ""
	}

	srv := routeserver.New(dir, id, l)
	srv.SetUpdating(updating.Load)

	if links.flight != nil {
		srv.SetFlight(links.flight)
	}

	// A folder given with -routes that is missing is a mistake to tell.
	if c.routes == "" {
		srv.SetDefaultFolder()
	}

	setNamers(srv, dir, env, l)
	wg.Go(func() { srv.NameRoutes(ctx) })

	links.forms.setServer(srv)

	if w != nil {
		wg.Go(func() { srv.Watch(ctx, routeCheck, links.connected, w.SetRoute) })
	}

	logServed(srv.RunOn(ctx, env.addr), l)
}

// installAtStart installs or updates the plugin, an update only while
// MSFS is closed, and tells links of a plugin installed while MSFS runs,
// which MSFS loads only at its next start.
func installAtStart(env routeEnv, links routeLinks, l *log.Logger) installState {
	running := env.running()

	st := installPlugin(env.installs, l, !running)
	if running && st.installed && links.installed != nil {
		links.installed.Store(true)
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

// setNamers sets the namers of the points of srv's routes, in dir. The
// names of the pilot's user waypoints in SkyDemon go with a route at
// once, read again as they change, as do the towns' names of the places
// bundled; those of the towns' countries' places come later, apart from
// openAIP's, which go first. The names kept go with a route's first
// answer, the others come later, if at all: the routes go out without
// them meanwhile.
func setNamers(srv *routeserver.Server, dir string, env routeEnv, l *log.Logger) {
	waypoints := userwaypoints.NewNamer(routeserver.WaypointsFolder(dir), l)
	locals := []routeserver.LocalNamer{{Names: waypoints.Names, State: waypoints.State}}
	namers := []*route.Namer{namerOf(env, l)}

	if env.towns != nil {
		if towns := env.towns(l); towns != nil {
			locals = append(locals, routeserver.LocalNamer{Names: towns.local, State: nil})
			namers = append(namers, towns.namer)
		}
	}

	srv.SetLocalNamer(locals...)
	srv.SetNamer(namers...)
}

// namerOf is env's namer of the routes' points, nil for none.
func namerOf(env routeEnv, l *log.Logger) *route.Namer {
	if env.namer == nil {
		return nil
	}

	return env.namer(l)
}

// logServed logs why the route server couldn't serve, if it couldn't.
func logServed(err error, l *log.Logger) {
	switch {
	case addrInUse(err):
		// Another copy, which serves them already: one copy runs per
		// Windows session, so most likely another user's.
		l.Printf("route: %v; another copy of SkyDemonConnect is probably running, "+
			"e.g. of another Windows user, and serves the routes", err)
	case err != nil:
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
func pluginOf(msfs bool, st installState) pluginState {
	switch {
	case !msfs:
		return pluginNoMSFS
	case st.ours:
		return pluginOurs
	case st.unsure:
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
// calling updated once it is up to date. When ctx is done it updates as
// updateAtEnd does.
func updatePluginLater(
	ctx context.Context,
	l *log.Logger,
	env routeEnv,
	msfsClosed func() bool,
	updated func(),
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
			updateAtEnd(ctx, l, env, msfsClosed)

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

			if !installPlugin(env.installs, l, true).later {
				updated()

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
func updateAtEnd(ctx context.Context, l *log.Logger, env routeEnv, msfsClosed func() bool) {
	const later = "MSFS plugin is updated the next time SkyDemonConnect runs and MSFS is " +
		"closed or closes"

	wait := time.Duration(0)
	if msfsClosed() {
		wait = env.exitWait
	}

	// Windows may end the session while MSFS is waited for.
	if gone(env.running, wait, msfsExitPoll, endingOf(ctx)) && !sessionEnding(ctx) {
		installPlugin(env.installs, l, true)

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

// installState is what installPlugin found.
type installState struct {
	// later: an update was left for later, or failed. foreign: in each
	// installation found another package of the name, or a link, was left
	// alone, so that whatever MSFS runs isn't SkyDemonConnect's own.
	// ours: SkyDemonConnect's package is in at least one installation,
	// installed, up to date or to be updated. unsure: a Community folder
	// was looked into, e.g. one an update failed in, which may have left
	// the older package, or one that holds another package of the name,
	// or its package couldn't be looked at. installed: a package was
	// installed or replaced, in at least one installation.
	later, foreign, ours, unsure, installed bool
}

// installPlugin installs or, with update, updates the plugin next to
// each of the exe.xml files, i.e. for each MSFS 2024 installation.
func installPlugin(installs exexml.Installs, l *log.Logger, update bool) installState {
	dirs := make([]string, 0, len(installs))
	for _, exeXML := range installs {
		dirs = append(dirs, filepath.Dir(exeXML))
	}

	var (
		st             installState
		found, foreign int
	)

	results := plugin.Install(dirs, version, update)

	for _, r := range results {
		if foundIn(r) {
			found++
		}

		if r.Foreign {
			foreign++
		}

		st.later = logInstall(r, l) || st.later
		st.installed = st.installed || (r.Changed && r.Err == nil)
	}

	st.foreign = found > 0 && foreign == found
	st.ours = slices.ContainsFunc(results, func(r plugin.Result) bool {
		return r.Err == nil && !r.Foreign
	})
	st.unsure = found > 0

	return st
}

// foundIn reports whether r tells what its Community folder holds, or
// that it may hold the plugin.
func foundIn(r plugin.Result) bool {
	return r.Err == nil || r.Changed || r.Foreign || unknownPackage(r)
}

// unknownPackage reports whether r is of a Community folder that may hold
// the plugin, whose package couldn't be looked at, e.g. as access was
// denied, as its error's path tells. A Community folder that can't be
// read, isn't there or isn't a folder holds none; a package refused is
// known.
func unknownPackage(r plugin.Result) bool {
	pathErr, ok := errors.AsType[*fs.PathError](r.Err)
	if !ok || r.Community == "" || r.Changed || r.Foreign {
		return false
	}

	pkg := filepath.Join(r.Community, plugin.Name)
	rel, err := filepath.Rel(pkg, pathErr.Path)

	return err == nil && filepath.IsLocal(rel)
}

// logInstall logs what Install did in one installation, and reports
// whether there is more to do: an update left for later, a write that
// failed, or a package that couldn't be looked at, not a package refused.
func logInstall(r plugin.Result, l *log.Logger) bool {
	switch {
	case r.Err != nil:
		l.Printf("route: MSFS plugin: %v", r.Err)

		return r.Changed || unknownPackage(r)
	case r.Outdated:
		l.Printf("route: MSFS plugin in %s is updated once MSFS is closed; "+
			"MSFS loads the new one at its next start", r.Community)

		return true
	case r.Changed:
		l.Printf("route: MSFS plugin installed in %s; MSFS loads it at its next start",
			r.Community)
	default:
		l.Printf("route: MSFS plugin up to date in %s", r.Community)
	}

	return false
}

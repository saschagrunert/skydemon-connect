package main

import (
	"context"
	"log"
	"os"
	"path/filepath"
	"sync"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/exexml"
	"github.com/saschagrunert/skydemon-connect/internal/geonames"
	"github.com/saschagrunert/skydemon-connect/internal/gtn"
	"github.com/saschagrunert/skydemon-connect/internal/plugin"
	"github.com/saschagrunert/skydemon-connect/internal/routeserver"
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
}

// routeCheck is how often a newly saved route is looked for, for the GTN.
const routeCheck = 2 * time.Second

// newGTN is the writer of flight plans for the TDS GTNXi installed below
// programData, nil without one.
func newGTN(programData string, l *log.Logger) *gtn.Writer {
	dir := gtn.Folder(programData)
	if dir == "" {
		return nil
	}

	l.Printf("route: routes go to the TDS GTNXi too, as %s in %s", gtn.Name, dir)

	return gtn.New(dir, l)
}

const (
	// pluginRetry is how often an update of the plugin that waits for MSFS
	// to close, or that failed, is tried again, at most pluginTries times
	// once MSFS is closed.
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
	// retry is pluginRetry, exitWait msfsExitWait.
	retry, exitWait time.Duration
	// namer names the routes' points, nil for none: openAIPNamer's.
	namer func(*log.Logger) *routeserver.Namer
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
		retry:    pluginRetry,
		exitWait: msfsExitWait,
		namer: func(l *log.Logger) *routeserver.Namer {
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

	st := installPlugin(env.installs, l, !env.running())
	if st.later {
		wg.Go(func() { updatePluginLater(ctx, l, env, links.msfsClosed) })
	}

	defer wg.Wait()

	dir, err := routesFolder(c)
	if err != nil {
		l.Printf("route: %v; set -routes to SkyDemon's Routes folder", err)
		links.forms.noServer()

		return
	}

	l.Printf("route: %s", routesText(dir, len(env.installs) > 0, w != nil))

	// The ID tells the plugin MSFS runs to ask for a restart: not when
	// MSFS may run another package of that name, e.g. a linked one.
	id := plugin.ID()
	if st.foreign {
		id = ""
	}

	srv := routeserver.New(dir, id, l)

	// The towns' names of the places bundled go with a route at once,
	// those of their countries' places later, apart from openAIP's, which
	// go first.
	namers := []*routeserver.Namer{namerOf(env, l)}
	if env.towns != nil {
		if towns := env.towns(l); towns != nil {
			srv.SetLocalNamer(towns.local)
			namers = append(namers, towns.namer)
		}
	}

	// The names kept go with a route's first answer, the others come
	// later, if at all: the routes go out without them meanwhile.
	srv.SetNamer(namers...)
	wg.Go(func() { srv.NameRoutes(ctx) })

	links.forms.setServer(srv)

	if w != nil {
		wg.Go(func() { srv.Watch(ctx, routeCheck, links.connected, w.SetRoute) })
	}

	logServed(srv.RunOn(ctx, env.addr), l)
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

// namerOf is env's namer of the routes' points, nil for none.
func namerOf(env routeEnv, l *log.Logger) *routeserver.Namer {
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

// routesText says where the routes saved in dir go: the G1000 and the EFB
// through the plugin's package, the GTN.
func routesText(dir string, toPlugin, toGTN bool) string {
	saved := "routes saved in " + dir

	switch {
	case toPlugin && toGTN:
		return saved + " go to the G1000, the EFB and the GTN"
	case toGTN:
		return saved + " go to the GTN"
	case toPlugin:
		return saved + " go to the G1000 and the EFB"
	default:
		return saved + "; no avionics found (neither MSFS 2024 nor the TDS GTNXi)"
	}
}

// updatePluginLater updates the plugin once MSFS is closed, and tries
// again when that fails, e.g. with files MSFS held just after it closed.
// When ctx is done it updates if MSFS is closed, waiting for it only when
// the app stops because MSFS closed: a Quit, or Windows ending the
// session, isn't kept waiting.
func updatePluginLater(ctx context.Context, l *log.Logger, env routeEnv, msfsClosed func() bool) {
	tick := time.NewTicker(env.retry)
	defer tick.Stop()

	for tries := 0; tries < pluginTries; {
		select {
		case <-ctx.Done():
			wait := time.Duration(0)
			if msfsClosed() {
				wait = env.exitWait
			}

			if gone(env.running, wait, msfsExitPoll) {
				installPlugin(env.installs, l, true)
			} else {
				l.Printf("route: MSFS plugin is updated the next time SkyDemonConnect " +
					"runs and MSFS is closed or closes")
			}

			return
		case <-tick.C:
			if env.running() {
				continue
			}

			tries++

			if !installPlugin(env.installs, l, true).later {
				return
			}
		}
	}

	l.Printf("route: MSFS plugin not updated after %d tries; trying at the next start",
		pluginTries)
}

// gone reports whether MSFS isn't running, waiting at most wait for it to
// close.
func gone(running func() bool, wait, every time.Duration) bool {
	deadline := time.Now().Add(wait)

	for running() {
		if !time.Now().Before(deadline) {
			return false
		}

		time.Sleep(every)
	}

	return true
}

// installState is what installPlugin found.
type installState struct {
	// later: an update was left for later, or failed. foreign: in each
	// installation found another package of the name, or a link, was left
	// alone, so that whatever MSFS runs isn't SkyDemonConnect's own.
	later, foreign bool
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

	for _, r := range plugin.Install(dirs, version, update) {
		// Found: what its Community folder holds is known.
		if r.Err == nil || r.Changed || r.Foreign {
			found++
		}

		if r.Foreign {
			foreign++
		}

		st.later = logInstall(r, l) || st.later
	}

	st.foreign = found > 0 && foreign == found

	return st
}

// logInstall logs what Install did in one installation, and reports
// whether there is more to do: an update left for later, or a write that
// failed, not a package refused.
func logInstall(r plugin.Result, l *log.Logger) bool {
	switch {
	case r.Err != nil:
		l.Printf("route: MSFS plugin: %v", r.Err)

		return r.Changed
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

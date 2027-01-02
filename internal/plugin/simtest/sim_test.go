package simtest_test

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"log"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"runtime"
	"slices"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"testing/synctest"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/aircraft"
	"github.com/saschagrunert/skydemon-connect/internal/efbwindow"
	"github.com/saschagrunert/skydemon-connect/internal/feed"
	"github.com/saschagrunert/skydemon-connect/internal/fileio"
	"github.com/saschagrunert/skydemon-connect/internal/flightplan"
	"github.com/saschagrunert/skydemon-connect/internal/plugin"
	"github.com/saschagrunert/skydemon-connect/internal/position"
	"github.com/saschagrunert/skydemon-connect/internal/route"
	"github.com/saschagrunert/skydemon-connect/internal/routeserver"
	"github.com/saschagrunert/skydemon-connect/internal/simbrief"
)

// TestMain runs the tests without syncing the files they write, see
// fileio.SkipSyncs.
func TestMain(m *testing.M) {
	fileio.SkipSyncs()
	os.Exit(m.Run())
}

// runner is the script that flies a scenario in node, see runner.js.
const runner = "runner.js"

// scenarioLimit is how long a scenario may take of real time, and the
// list of them: each flies in a second or two, so one still flying then
// hangs. Its node is ended, which fails it, rather than leave it to the
// tests' timeout.
const scenarioLimit = 2 * time.Minute

// pluginID is the plugin's ID, which the scripts ask with: the
// placeholder SkyDemonConnect replaces as it installs them, as the
// scripts of the package are run as generated.
const pluginID = "@SKYDEMON_CONNECT_PLUGIN_ID@"

// packageEnv names another package folder whose scripts the scenarios
// run, a relative one from root, see world.js.
const packageEnv = "SIMTEST_PACKAGE"

// requiredEnv, if set, has the test fail where it is skipped else, see
// nodePath.
const requiredEnv = "SIMTEST_REQUIRED"

// root is the repository's root, from this folder, which the test runs in.
const root = "../../.."

// The oldest Node.js that flies the scenarios, its major and minor
// version: runner.js and what it loads name node's own modules with
// "node:", and use Object.hasOwn, which 16.9 has first. Tried with
// 16.8.0, which fails, and 16.9.0.
const (
	nodeMajor = 16
	nodeMinor = 9
)

// simEnv is how the simulation's files name the environment variables
// they read, e.g. packageEnv.
var simEnv = regexp.MustCompile(`\bSIMTEST_[A-Z0-9_]+\b`)

// request is what the simulation asks of SkyDemonConnect, see remote.js:
// At is its time, in milliseconds since 1970, and Op what to do, with
// the fields of that.
type request struct {
	At int64  `json:"at"`
	Op string `json:"op"`
	// Token, of start, is the one the scripts were installed with.
	Token string `json:"token"`
	// File, Ago and Routes are save's: the file's name without its
	// extension, how long ago it was saved, in seconds, and its routes;
	// Routes also import's, SimBrief's plan alone, and plan's, SimBrief's
	// latest, which the EFB app has it import.
	File   string    `json:"file"`
	Ago    float64   `json:"ago"`
	Routes []planned `json:"routes"`
	// Number, of pick, is the route's in the newest file.
	Number int `json:"number"`
	// Lat, Lon, AltFt, Knots, Track and OnGround are aircraft's.
	Lat      float64 `json:"lat"`
	Lon      float64 `json:"lon"`
	AltFt    float64 `json:"altFt"`
	Knots    float64 `json:"knots"`
	Track    float64 `json:"track"`
	OnGround bool    `json:"onGround"`
	// Method, Target, Origin, Headers and Body are http's: a request's,
	// the target its path and query, the origin that of the page whose
	// script asks, the headers the script's own and, before a POST, the
	// browser engine's.
	Method  string            `json:"method"`
	Target  string            `json:"target"`
	Origin  string            `json:"origin"`
	Headers map[string]string `json:"headers"`
	Body    string            `json:"body"`
	// ID, of tap and tapped, names a tap on the page's window, whose
	// Body and Headers the first sends.
	ID string `json:"id"`
	// Failure, of done, is why the scenario failed, "" if it passed.
	Failure string `json:"failure"`
}

// planned is a route as planned in SkyDemon, see places.js. Its Name
// isn't saved: SkyDemonConnect names a route by its file.
type planned struct {
	Name   string `json:"name"`
	Points []struct {
		Lat  float64 `json:"lat"`
		Lon  float64 `json:"lon"`
		Type string  `json:"type"`
	} `json:"points"`
	// Alternate is the aerodrome of its alternate, nil for none.
	Alternate *struct {
		Lat float64 `json:"lat"`
		Lon float64 `json:"lon"`
	} `json:"alternate"`
	LevelFt int          `json:"levelFt"`
	VFR     bool         `json:"vfr"`
	Loads   []route.Load `json:"loads"`
	// Selected is whether it is the one selected in SkyDemon, see
	// flightplan.Route.
	Selected bool `json:"selected"`
	// Registration is that of its aircraft, which its file refers to, ""
	// for none.
	Registration string `json:"registration"`
}

// reply answers a request: Error, why it couldn't be done; for http,
// Refused while SkyDemonConnect doesn't run, else the answer's Status,
// Headers and Body; for start, PluginFreshMs, routeserver.G1000Fresh in
// milliseconds, which the scripted stand-in's copy of it is compared
// with, see remote.js; and Log, the lines SkyDemonConnect logged since
// the reply before.
type reply struct {
	Error         string            `json:"error,omitempty"`
	Refused       bool              `json:"refused,omitempty"`
	Status        int               `json:"status,omitempty"`
	Headers       map[string]string `json:"headers,omitempty"`
	Body          string            `json:"body,omitempty"`
	PluginFreshMs int64             `json:"pluginFreshMs,omitempty"`
	Log           []string          `json:"log,omitempty"`
}

// lines is a log's output, kept a line each until taken.
type lines struct {
	mu   sync.Mutex
	kept []string
}

// Write keeps p, what one call of a log.Logger writes, as its lines.
func (l *lines) Write(p []byte) (int, error) {
	l.mu.Lock()
	defer l.mu.Unlock()

	l.kept = append(l.kept, strings.Split(strings.TrimRight(string(p), "\n"), "\n")...)

	return len(p), nil
}

// take returns the lines kept, and keeps none of them.
func (l *lines) take() []string {
	l.mu.Lock()
	defer l.mu.Unlock()

	kept := l.kept
	l.kept = nil

	return kept
}

// connect is the SkyDemonConnect a scenario asks: the real route server
// and the real flight tracker of a feed, on the time of the test's
// bubble, serving the Routes folder dir.
type connect struct {
	dir string
	// record is its record of the plans imported, see
	// routeserver.Config.SimBriefRecord.
	record string
	token  string
	out    *lines
	log    *log.Logger
	// feed and server are nil while SkyDemonConnect doesn't run.
	feed   *feed.Feed
	server *routeserver.Server
	// window is the window of the EFB app's page in the PC's browser.
	window *efbwindow.Window
	// tapped are the statuses the window's page is answered for its taps,
	// by their IDs, once it is.
	tapMu  sync.Mutex
	tapped map[string]int
	// setup, loads, next, bug and refuel are the cockpit switches, plan is
	// SimBrief's latest plan, and asked numbers the questions of its
	// imports: across its restarts.
	setup, loads, next, bug, refuel toggle
	plan                            []planned
	asked                           int
	// world is whether its airports are a list of the whole world's, which
	// takes longer to look through.
	world bool
	// done is whether the scenario ended, and failure why it failed.
	done    bool
	failure string
}

// The errors of a request that can't be done.
var (
	errTimeBack   = errors.New("the simulation's time is behind SkyDemonConnect's")
	errUnknownOp  = errors.New("unknown request")
	errRunning    = errors.New("SkyDemonConnect runs already")
	errNotRunning = errors.New("SkyDemonConnect doesn't run")
)

// do does what r asks, once the bubble's time is r's, and returns the
// answer: what failed is its Error.
func (c *connect) do(ctx context.Context, r *request) reply {
	wait := time.Until(time.UnixMilli(r.At))
	if wait < 0 {
		return reply{Error: fmt.Sprintf("%v: by %v", errTimeBack, -wait)}
	}

	// Every timer due until then fires, in its order, and what it starts
	// ends, before anything is done at the new time.
	time.Sleep(wait)
	synctest.Wait()

	out, err := c.answer(ctx, r)
	if err != nil {
		out = reply{Error: err.Error()}
	}

	synctest.Wait()

	out.Log = c.out.take()

	return out
}

// answer does what r asks, see request.
func (c *connect) answer(ctx context.Context, r *request) (reply, error) {
	switch r.Op {
	case "start":
		return reply{PluginFreshMs: routeserver.G1000Fresh.Milliseconds()}, c.start(r.Token)
	case "stop":
		return reply{}, c.stop()
	case "save":
		return reply{}, c.save(r)
	case "import":
		return reply{}, c.importPlan(r.Routes)
	case "pick":
		return reply{}, c.pick(r.Number)
	case "aircraft":
		c.aircraft(r)

		return reply{}, nil
	case "flight":
		return reply{}, c.restartFlight()
	case "http":
		return c.serve(ctx, r), nil
	case "look":
		return c.look(ctx), nil
	case "tap":
		return reply{}, c.tap(ctx, r)
	case "tapped":
		c.tapMu.Lock()
		defer c.tapMu.Unlock()

		return reply{Status: c.tapped[r.ID]}, nil
	case "plan":
		c.plan = r.Routes

		return reply{}, nil
	case "world":
		c.world = true

		return reply{}, nil
	case "done":
		c.done, c.failure = true, r.Failure

		return reply{}, nil
	}

	return reply{}, fmt.Errorf("%w: %q", errUnknownOp, r.Op)
}

// start starts SkyDemonConnect, as its exe starts: a new route server,
// and a new feed, whose sim is connected and in a flight. What an
// earlier one knew is gone, but for the routes saved.
func (c *connect) start(token string) error {
	if c.server != nil {
		return errRunning
	}

	app, err := plugin.EFBApp()
	if err != nil {
		return err
	}

	files, err := efbwindow.NewFiles(app)
	if err != nil {
		return err
	}

	c.window = efbwindow.New(efbwindow.Config{
		Log: c.log, Plugin: pluginID, Files: files, Pinned: func() bool { return false },
	})
	c.token = token
	c.feed = feed.New(feed.Outputs{}, c.log)
	c.feed.SetConnected(true)
	c.feed.SetLive(true)
	c.server = routeserver.New(&routeserver.Config{
		Dir:           c.dir,
		Plugin:        pluginID,
		Log:           c.log,
		DefaultFolder: true,
		Token:         c.token,
		Flight:        c.feed.Flight,
		SimFlight:     c.feed.SimFlight,
		Takeoff:       c.feed.Takeoff,
		Version:       "v0.0.0-sim",
		Window:        c.window,
		Setup:         &c.setup,
		SetupLoads:    &c.loads,
		SetupNext:     &c.next,
		SetupBug:      &c.bug,
		SetupRefuel:   &c.refuel,
		Importer:      c.importLatest,
		Answer:        c.answerPlan,
		OpenPlan: func(context.Context) (routeserver.Imported, error) {
			c.log.Print("opened in SkyDemon")

			return routeserver.Imported{Text: "Handed to SkyDemon"}, nil
		},
		Aircraft: func(_ context.Context, s *aircraft.Sim) (*aircraft.Result, error) {
			return &aircraft.Result{File: s.ATCID + ".aircraft", Folder: "Aircraft"}, nil
		},
		// Those of places.js, by which the forms name a route's ends.
		Airports: func() []position.Airport {
			airports := []position.Airport{
				{Ident: "EDAA", Lat: 50, Lon: 7},
				{Ident: "EDBB", Lat: 50, Lon: 7.35},
				{Ident: "EDCC", Lat: 50.2, Lon: 7},
			}
			if c.world {
				airports = slices.Repeat(airports, position.WholeWorld)
			}

			return airports
		},
		Open: func(url string) error {
			page, _, _ := strings.Cut(url, "?")
			c.log.Print("opened in the browser: ", page)

			return nil
		},

		SimBriefRecord: c.record,
	})

	return nil
}

// stop ends SkyDemonConnect, as its exe quits.
func (c *connect) stop() error {
	if c.server == nil {
		return errNotRunning
	}

	c.server.Stop()
	c.feed, c.server, c.window = nil, nil, nil

	return nil
}

// save writes r's routes as its file in the Routes folder, as SkyDemon
// saves a plan, modified r.Ago seconds before now.
func (c *connect) save(r *request) error {
	routes := make([]*flightplan.Route, 0, len(r.Routes))

	for _, p := range r.Routes {
		planned := &flightplan.Route{
			Selected: p.Selected, LevelFt: p.LevelFt, VFR: p.VFR, Loads: p.Loads,
			Aircraft:         route.Aircraft{Name: "Trainer", Registration: p.Registration},
			AircraftReferred: p.Registration != "",
		}
		for _, pt := range p.Points {
			planned.Points = append(planned.Points, route.Point{
				Lat: pt.Lat, Lon: pt.Lon, Type: pt.Type, LevelFt: p.LevelFt,
			})
		}

		if alt := p.Alternate; alt != nil {
			planned.Alternates = []route.Point{
				{Lat: alt.Lat, Lon: alt.Lon, Type: route.TypeAerodrome},
			}
		}

		routes = append(routes, planned)
	}

	path := filepath.Join(c.dir, r.File+".flightplan")

	err := os.WriteFile(path, flightplan.FormatRoutes(routes...), 0o600)
	if err != nil {
		return err
	}

	return dated(path, r.Ago)
}

// dated dates the file at path, saved ago seconds ago by the bubble's
// time.
func dated(path string, ago float64) error {
	saved := time.Now().Add(-time.Duration(ago * float64(time.Second)))

	return os.Chtimes(path, saved, saved)
}

// simBriefPlan is SimBrief's plan of routes, a single one.
func simBriefPlan(routes []planned) (*simbrief.Plan, error) {
	if len(routes) != 1 {
		return nil, fmt.Errorf("%w: %d routes to import, not 1", errUnknownOp, len(routes))
	}

	plan := routes[0]
	origin, destination, _ := strings.Cut(plan.Name, " - ")

	points := make([]simbrief.Point, 0, len(plan.Points))
	for _, pt := range plan.Points {
		points = append(points, simbrief.Point{Lat: pt.Lat, Lon: pt.Lon, Type: pt.Type})
	}

	var alternate *simbrief.Alternate
	if alt := plan.Alternate; alt != nil {
		alternate = &simbrief.Alternate{
			Lat: alt.Lat, Lon: alt.Lon, Type: route.TypeAerodrome,
		}
	}

	return &simbrief.Plan{
		ID: plan.Name, Generated: time.Unix(1, 0),
		Origin: origin, Destination: destination,
		LevelFt: plan.LevelFt, VFR: plan.VFR, Points: points, Alternate: alternate,
	}, nil
}

// importPlan imports SimBrief's plan of routes, as Import latest SimBrief
// plan writes and records it, a file there that the pilot changed kept
// first.
func (c *connect) importPlan(routes []planned) error {
	plan, err := simBriefPlan(routes)
	if err != nil {
		return err
	}

	var writer simbrief.Writer

	_, err = writer.KeepChanges(c.dir, c.record)
	if err != nil {
		return err
	}

	err = writer.Save(c.dir, plan, nil, c.record, c.log)
	if err != nil {
		return err
	}

	return dated(filepath.Join(c.dir, simbrief.FileName), 0)
}

// importLatest imports SimBrief's latest plan for the EFB app, and asks
// where the pilot changed the same one imported before, as
// routeserver.Importer.
func (c *connect) importLatest(context.Context) (routeserver.Imported, error) {
	plan, err := simBriefPlan(c.plan)
	if err != nil {
		return routeserver.Imported{}, err
	}

	if simbrief.Edited(c.dir, c.record, plan) {
		c.asked++

		return routeserver.Imported{
			Text: "You changed the plan imported before", Ask: strconv.Itoa(c.asked),
		}, nil
	}

	err = c.importPlan(c.plan)

	return routeserver.Imported{Text: "Saved " + simbrief.FileName, Opens: true}, err
}

// answerPlan answers the last question of importLatest, as
// routeserver.Answerer.
func (c *connect) answerPlan(
	_ context.Context,
	ask string,
	replace bool,
) (routeserver.Imported, error) {
	switch {
	case ask != strconv.Itoa(c.asked):
		return routeserver.Imported{}, routeserver.ErrNoQuestion
	case !replace:
		return routeserver.Imported{Text: "Kept yours"}, nil
	}

	return routeserver.Imported{Text: "Replaced it", Opens: true}, c.importPlan(c.plan)
}

// toggle is a switch of the cockpit set-up, on at first, see
// routeserver.Setup.
type toggle struct{ off atomic.Bool }

func (t *toggle) On() bool { return !t.off.Load() }

func (t *toggle) SetOn(on bool) (bool, error) {
	t.off.Store(!on)

	return on, nil
}

// pick hands out route number of the newest file, as a click in the
// tray's Route for the avionics does.
func (c *connect) pick(number int) error {
	if c.server == nil {
		return errNotRunning
	}

	_, _, revision := c.server.FormRoutes()

	return c.server.PickRoute("the tray", number, revision)
}

// aircraft tells the feed where the aircraft is, as the sim does, while
// SkyDemonConnect runs.
func (c *connect) aircraft(r *request) {
	if c.feed == nil {
		return
	}

	c.feed.Update(position.Sample{
		Lat: r.Lat, Lon: r.Lon, AltM: r.AltFt * position.FeetToMeters, GSKnots: r.Knots,
		TrackTrue: r.Track, HeadingTrue: r.Track,
		OnGround: r.OnGround, SimRate: 1,
	})
}

// restartFlight tells the feed that the sim restarted its flight, as
// SimConnect's Sim event does: it stops, and starts the next.
func (c *connect) restartFlight() error {
	if c.feed == nil {
		return errNotRunning
	}

	c.feed.SetLive(false)
	c.feed.SetLive(true)

	return nil
}

// serve answers r, a request of a script's from a page of its origin, by
// the route server, as its listener would hand it one: Refused while
// SkyDemonConnect doesn't run. The answer goes back with all its
// headers: what of them the script may read is the browser engine's to
// say, see world.js.
func (c *connect) serve(ctx context.Context, r *request) reply {
	if c.server == nil {
		return reply{Refused: true}
	}

	var body io.Reader
	if r.Body != "" {
		body = strings.NewReader(r.Body)
	}

	req := httptest.NewRequestWithContext(ctx, r.Method, "http://"+routeserver.Addr+r.Target, body)
	req.Host = routeserver.Addr

	if r.Origin != "" {
		req.Header.Set("Origin", r.Origin)
	}

	for name, value := range r.Headers {
		req.Header.Set(name, value)
	}

	return answered(c.server, req)
}

// look asks for the EFB app's page as its window in the PC's browser does:
// Refused while SkyDemonConnect doesn't run.
func (c *connect) look(ctx context.Context) reply {
	if c.window == nil {
		return reply{Refused: true}
	}

	req := httptest.NewRequestWithContext(ctx, http.MethodGet, efbwindow.URL+"state?after=", nil)
	req.Header.Set("Skydemonconnect-Window", "1")

	return answered(c.window, req)
}

// tap sends a tap on the EFB app's page in its window, as the window's page
// does, whose answer comes later, see efbwindow's tapPath: "tapped" tells
// it then.
func (c *connect) tap(ctx context.Context, r *request) error {
	if c.window == nil {
		return errNotRunning
	}

	req := httptest.NewRequestWithContext(ctx, http.MethodPost, efbwindow.URL+"tap",
		strings.NewReader(r.Body))
	for name, value := range r.Headers {
		req.Header.Set(name, value)
	}

	window := c.window

	go func() {
		status := answered(window, req).Status

		c.tapMu.Lock()
		defer c.tapMu.Unlock()

		if c.tapped == nil {
			c.tapped = make(map[string]int)
		}

		c.tapped[r.ID] = status
	}()

	return nil
}

// answered is h's answer to req.
func answered(h http.Handler, req *http.Request) reply {
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)

	headers := make(map[string]string, len(rec.Header()))
	for name := range rec.Header() {
		headers[name] = rec.Header().Get(name)
	}

	return reply{Status: rec.Code, Headers: headers, Body: rec.Body.String()}
}

// nodePath is the node that flies the scenarios. Without one on the
// PATH the test is skipped, and with one older than the scenarios need,
// see nodeMajor, e.g. a distribution's: the Go tests pass without node.
// On Windows it is skipped too: whether node there waits for each answer
// on its standard input wasn't tried yet. With requiredEnv, which make
// test-sim sets, and CI on Linux, it fails instead.
func nodePath(t *testing.T) string {
	t.Helper()

	skipf := t.Skipf
	if os.Getenv(requiredEnv) != "" {
		skipf = t.Fatalf
	}

	if runtime.GOOS == "windows" {
		skipf("the simulated flights' Go test isn't run on Windows yet: " +
			"make test-js flies their first tier there")
	}

	path, err := exec.LookPath("node")
	if err != nil {
		skipf("node not found, which flies the scenarios: install Node.js %d.%d or newer (%v)",
			nodeMajor, nodeMinor, err)
	}

	ctx, cancel := context.WithTimeout(t.Context(), scenarioLimit)
	defer cancel()

	//nolint:gosec // the PATH's node
	out, err := exec.CommandContext(ctx, path, "-p", "process.versions.node").Output()
	if err != nil {
		t.Fatalf("%s didn't tell its version: %v", path, err)
	}

	version := strings.TrimSpace(string(out))

	var major, minor int

	_, err = fmt.Sscanf(version, "%d.%d", &major, &minor)
	if err != nil {
		t.Fatalf("%s tells its version as %q: %v", path, version, err)
	}

	if major < nodeMajor || major == nodeMajor && minor < nodeMinor {
		skipf("%s is Node.js %s, too old to fly the scenarios: they need %d.%d or newer",
			path, version, nodeMajor, nodeMinor)
	}

	return path
}

// scenarios are the names of the scenarios to fly, see served.js.
func scenarios(t *testing.T, node string) []string {
	t.Helper()

	ctx, cancel := context.WithTimeout(t.Context(), scenarioLimit)
	defer cancel()

	out, err := exec.CommandContext(ctx, node, runner, "list").Output()
	if err != nil {
		// What node said of it, e.g. where a scenario's file doesn't parse.
		var said []byte
		if exit, ok := errors.AsType[*exec.ExitError](err); ok {
			said = exit.Stderr
		}

		if ctx.Err() != nil {
			t.Fatalf("node %s list still ran after %v: it was ended\n%s",
				runner, scenarioLimit, said)
		}

		t.Fatalf("node %s list: %v\n%s", runner, err, said)
	}

	var names []string

	err = json.Unmarshal(out, &names)
	if err != nil || len(names) == 0 {
		t.Fatalf("node %s list: no scenarios in %q: %v", runner, out, err)
	}

	return names
}

// nodeInputs opens what the scenarios' node reads besides, so that go
// test takes it for the test's input too. Its cache keeps a pass until
// the test's binary changes, or a file the test itself opened in this
// module, or an environment variable it asked for: it knows nothing of
// what a child process reads. Without this, a scenario or a script
// changed would still pass, as cached, without flying.
//
// So this asks for each environment variable the simulation's files
// name, see simEnv, and opens the files node loads: the simulation's and
// the unit tests' helpers, the package's scripts, and those of another
// package folder if packageEnv names one, a relative one from root, as
// world.js takes it. A folder outside this module stays unknown to the
// cache all the same, e.g. another checkout's package: -count=1 flies
// whatever changed there, as the Makefile's targets do.
func nodeInputs(t *testing.T) {
	t.Helper()

	// What can't be read here is node's to tell, as it fails.
	own, _ := filepath.Glob("*.js")
	for _, name := range own {
		text, _ := os.ReadFile(name)
		for _, variable := range simEnv.FindAllString(string(text), -1) {
			_ = os.Getenv(variable)
		}
	}

	dirs := []string{".", filepath.Join("..", "jstest"), filepath.Join("..", "package")}

	if other := os.Getenv(packageEnv); other != "" {
		if !filepath.IsAbs(other) {
			other = filepath.Join(root, other)
		}

		dirs = append(dirs, other)
	}

	for _, dir := range dirs {
		files := os.DirFS(dir)

		_ = fs.WalkDir(files, ".", func(name string, d fs.DirEntry, err error) error {
			if err != nil || d.IsDir() || filepath.Ext(name) != ".js" {
				return nil //nolint:nilerr // see above
			}

			f, err := files.Open(name)
			if err == nil {
				_ = f.Close()
			}

			return nil
		})
	}
}

// The flights of served.js, each against the real route server and the
// real flight tracker, on the virtual time of a bubble: a flight of
// half an hour takes about a second.
func TestFlights(t *testing.T) {
	t.Parallel()

	node := nodePath(t)

	nodeInputs(t)

	for _, name := range scenarios(t, node) {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			fly(t, node, name)
		})
	}
}

// fly flies the scenario of name in node, which asks SkyDemonConnect
// over its standard output and input, a line of JSON each way, strictly
// in turn: see remote.js.
//
// The pipes are the child's own files, so that no goroutine copies them,
// and only the bubble's own goroutine reads one: a goroutine waiting for
// the child isn't durably blocked, and the bubble's time stands still
// meanwhile. So the bubble's time moves only while do sleeps until a
// request's time, and each request is answered at its time.
func fly(t *testing.T, node, name string) {
	t.Helper()

	asks, asksEnd, err := os.Pipe()
	if err != nil {
		t.Fatal(err)
	}

	answers, answersEnd, err := os.Pipe()
	if err != nil {
		t.Fatal(err)
	}

	said := filepath.Join(t.TempDir(), "stderr")

	stderr, err := os.Create(said)
	if err != nil {
		t.Fatal(err)
	}

	ctx, cancel := context.WithTimeout(t.Context(), scenarioLimit)
	defer cancel()

	cmd := exec.CommandContext(ctx, node, runner, "fly", name) //nolint:gosec // the PATH's node
	cmd.Stdin, cmd.Stdout, cmd.Stderr = answers, asksEnd, stderr

	err = cmd.Start()
	if err != nil {
		t.Fatal(err)
	}

	// The child's ends are its own now.
	for _, f := range []*os.File{answers, asksEnd, stderr} {
		_ = f.Close()
	}

	var c *connect

	synctest.Test(t, func(t *testing.T) {
		out := &lines{}
		c = &connect{
			dir: t.TempDir(), record: filepath.Join(t.TempDir(), "simbrief-written.json"),
			out: out, log: log.New(out, "", 0),
		}

		err = converse(t.Context(), c, asks, answersEnd)
	})

	_ = answersEnd.Close()
	_ = asks.Close()

	waitErr := cmd.Wait()
	told, _ := os.ReadFile(said)

	// What the node said besides, e.g. the timeline SIMTEST_TIMELINE asks
	// for, or why it failed.
	if len(told) > 0 {
		t.Logf("the scenario's node said:\n%s", told)
	}

	switch {
	case ctx.Err() != nil:
		t.Fatalf("the scenario still flew after %v: its node was ended", scenarioLimit)
	case err != nil:
		t.Fatalf("the scenario's node: %v", err)
	case waitErr != nil:
		t.Fatalf("the scenario's node: %v", waitErr)
	case !c.done:
		t.Fatal("the scenario's node ended before the scenario did")
	case c.failure != "":
		t.Fatal(c.failure)
	}
}

// converse answers what the scenario's node asks on asks, a line each,
// on answers, until it tells that the scenario ended or closes its end.
func converse(ctx context.Context, c *connect, asks io.Reader, answers io.Writer) error {
	in := bufio.NewReader(asks)

	for !c.done {
		line, err := in.ReadBytes('\n')
		if errors.Is(err, io.EOF) {
			return nil
		}

		if err != nil {
			return fmt.Errorf("read a request: %w", err)
		}

		var r request

		dec := json.NewDecoder(bytes.NewReader(line))
		dec.DisallowUnknownFields()

		err = dec.Decode(&r)
		if err != nil {
			return fmt.Errorf("request %q: %w", line, err)
		}

		out, err := json.Marshal(c.do(ctx, &r))
		if err != nil {
			return fmt.Errorf("answer %q: %w", line, err)
		}

		_, err = answers.Write(append(out, '\n'))
		if err != nil {
			return fmt.Errorf("answer %q: %w", line, err)
		}
	}

	return nil
}

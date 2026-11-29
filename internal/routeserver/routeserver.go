// Package routeserver hands the route last saved in SkyDemon to the G1000
// plugin and the EFB app: it serves the newest .flightplan of SkyDemon's
// Routes folder as JSON, on this PC only.
package routeserver

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"hash/fnv"
	"io/fs"
	"log"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/fileio"
	"github.com/saschagrunert/skydemon-connect/internal/flightplan"
	"github.com/saschagrunert/skydemon-connect/internal/position"
)

// Addr is where the plugin asks: the loopback only, never the network.
const Addr = "127.0.0.1:49080"

const (
	// maxFile is far more than any route: SkyDemon's are a few KiB.
	maxFile           = 1 << 20
	ext               = ".flightplan"
	readHeaderTimeout = 5 * time.Second
	// idleTimeout closes a kept-alive connection the plugins left: they
	// ask every few seconds, and the sim's browser engine keeps few.
	idleTimeout = 60 * time.Second
	// writeTimeout bounds a whole answer to /route. One to /vatsim has
	// none: it waits while the browser starts, which Windows may hold up
	// with its choice of an app for as long as the pilot takes.
	writeTimeout = 30 * time.Second
	// cacheFor is how long an answer to a request that isn't the
	// plugin's, e.g. a web page's image, is the route looked up last:
	// such requests can't make SkyDemonConnect walk the folder and read
	// routes, holding up the G1000's.
	cacheFor = 5 * time.Second
	// retryLoad is when a route that couldn't be loaded is read again,
	// although its file's size and time didn't change: it may have been
	// read while SkyDemon was still writing it, and already had them.
	// Each read that fails again doubles it, up to maxRetryLoad, until the
	// file changes: one that stays broken isn't read every few seconds.
	retryLoad      = 3 * time.Second
	retryLoadGrows = 2
	maxRetryLoad   = time.Minute
)

var errTooBig = errors.New("larger than 1 MiB, not a SkyDemon route")

// Point is a point of a route as the plugin takes it.
type Point struct {
	Lat float64 `json:"lat"`
	Lon float64 `json:"lon"`
	// LevelFt is the altitude of the leg to the point, 0 for the start.
	LevelFt int `json:"levelFt"`
	// FlightLevel is whether LevelFt is a flight level, e.g. FL55 as
	// 5500: the avionics take it as one, not as an altitude on QNH.
	FlightLevel bool `json:"flightLevel"`
	// LevelAtEnd is whether the leg reaches it only by its end, not by
	// its start.
	LevelAtEnd bool `json:"levelAtEnd"`
	Aerodrome  bool `json:"aerodrome"`
	// Type is what SkyDemon has the point as, e.g. Aerodrome, RadioAid,
	// ReportingPoint or Unknown: the avionics look for a navaid or a
	// waypoint at it.
	Type string `json:"type"`
}

// Aircraft is the aircraft a route is planned for, as named in SkyDemon.
type Aircraft struct {
	Name         string `json:"name"`
	Registration string `json:"registration"`
	Type         string `json:"type"`
}

// Load is what a loading point of the weight and balance holds: fuel in
// Route.FuelUnit, anything else in kg.
type Load struct {
	Name   string  `json:"name"`
	Fuel   bool    `json:"fuel"`
	Amount float64 `json:"amount"`
}

// CruiseEntry is the airspeed and the fuel burn per hour at one level of
// a cruise profile.
type CruiseEntry struct {
	LevelFt int     `json:"levelFt"`
	Kt      float64 `json:"kt"`
	Burn    float64 `json:"burn"`
}

// Performance is the aircraft's as planned in SkyDemon: see
// flightplan.Performance. Fuel burns are per hour, in Route.FuelUnit.
type Performance struct {
	Cruise           string        `json:"cruise"`
	TrueAirspeed     bool          `json:"trueAirspeed"`
	Entries          []CruiseEntry `json:"entries"`
	ClimbFpm         float64       `json:"climbFpm"`
	ClimbFpmCeiling  float64       `json:"climbFpmCeiling"`
	ClimbKIAS        float64       `json:"climbKias"`
	ClimbBurn        float64       `json:"climbBurn"`
	ClimbBurnCeiling float64       `json:"climbBurnCeiling"`
	DescentFpm       float64       `json:"descentFpm"`
	DescentKIAS      float64       `json:"descentKias"`
	DescentBurn      float64       `json:"descentBurn"`
	CeilingFt        int           `json:"ceilingFt"`
	TaxiFuel         float64       `json:"taxiFuel"`
}

// Fuel units of Route.FuelUnit.
const (
	fuelLitres = "L"
	fuelKg     = "kg"
)

// Route is a route as the plugin takes it.
type Route struct {
	// ID changes with what the avionics get, the points, their levels and
	// types and the rules: the plugin loads a route once, also when only
	// its weight and balance changed.
	ID string `json:"id"`
	// Name is the file's name without .flightplan, as SkyDemon names
	// routes, e.g. "Padova - TrevisoS.Angelo".
	Name   string  `json:"name"`
	Points []Point `json:"points"`
	// SavedAt is when the route was saved, as its file's modification
	// time, in milliseconds since 1970: the plugins tell by it a route
	// saved before the flight from one saved during it.
	SavedAt int64 `json:"savedAt"`
	LevelFt int   `json:"levelFt"`
	// FlightLevel is whether LevelFt is a flight level.
	FlightLevel   bool     `json:"flightLevel"`
	VFR           bool     `json:"vfr"`
	Aircraft      Aircraft `json:"aircraft"`
	CruiseProfile string   `json:"cruiseProfile"`
	Loads         []Load   `json:"loads"`
	// FuelUnit is "L" or "kg".
	FuelUnit string `json:"fuelUnit"`
	// FuelUnitAssumed is whether FuelUnit is "L" only for want of the
	// aircraft, which the route only refers to, and which isn't in
	// SkyDemon's Aircraft folder either.
	FuelUnitAssumed bool `json:"fuelUnitAssumed"`
	// Performance is null without the route's aircraft, in it or in its
	// own file.
	Performance *Performance `json:"performance"`

	// plan is the route as read, for VATSIM's form.
	plan flightplan.Route
}

// file is what the newest route was read from, to read it only once.
type file struct {
	mod  time.Time
	path string
	size int64
}

func (f file) same(o file) bool {
	return f.path == o.path && f.size == o.size && f.mod.Equal(o.mod)
}

// PluginHeader carries the ID of the plugin SkyDemonConnect installs: the
// plugin, which sends its own as the query parameter plugin, tells by it
// that MSFS still runs an older one.
const PluginHeader = "Skydemonconnect-Plugin"

// G1000Header is "1" in answers to the EFB app while the G1000 plugin asks
// for routes: in the aircraft flown, as only one sim runs, whose G1000
// then loads them, and the EFB app sends none.
const G1000Header = "Skydemonconnect-G1000"

// The clients asking, by the query parameter client: the G1000 plugin
// sends none.
const (
	clientG1000 = "the G1000"
	clientEFB   = "the EFB"
)

// g1000Fresh is how long after its last request the G1000 plugin counts as
// asking: it asks every 3 s.
const g1000Fresh = 15 * time.Second

// maxRefused is how many refused origins are logged.
const maxRefused = 5

// Server serves the newest route of a folder.
type Server struct {
	log *log.Logger
	dir string
	// aircraftDir is SkyDemon's folder of aircraft, see aircraftFolder,
	// for a route that only refers to its aircraft.
	aircraftDir string
	// host is the address requests must name: Addr, or where RunOn
	// listens. Set before serving, read only after.
	host string
	// plugin is the ID of the plugin installed.
	plugin string
	// writeTimeout is RunOn's, see the constant; shorter in tests.
	writeTimeout time.Duration
	// airports and open are SetVATSIM's, nil without.
	airports func() []position.Airport
	open     func(string) error

	mu sync.Mutex
	// read is the file route, or err, is from, and aircraft the state
	// of its aircraft's file then. lookedAt is when the folder was last
	// looked at for it, loadedAt when read was, and retryIn when read is
	// read again after an error.
	read     file
	aircraft aircraftState
	route    *Route
	err      error
	lookedAt time.Time
	loadedAt time.Time
	retryIn  time.Duration
	// reason is why there is no route, for the plugins, "" with one or
	// none saved yet: see reasonFor.
	reason string
	// served is the ID last served to each client, logged once.
	served map[string]string
	// refused are the origins logged as refused.
	refused map[string]bool
	// otherPlugin is whether another plugin was logged.
	otherPlugin bool
	// asked are the clients that asked, logged once.
	asked map[string]bool
	// g1000At is when the G1000 plugin asked last.
	g1000At time.Time
	// openedAt is when OpenVATSIM, for the EFB or the tray, last opened
	// VATSIM's form, openedForm which one, see formKey, and opening
	// whether it is opening one now.
	openedAt   time.Time
	openedForm string
	opening    bool
}

// New returns a Server for the routes in dir, for the plugin of the given
// ID.
func New(dir, plugin string, l *log.Logger) *Server {
	return &Server{
		log:         l,
		dir:         dir,
		aircraftDir: aircraftFolder(dir),
		host:        Addr,
		plugin:      plugin,
		mu:          sync.Mutex{},
		read:        file{mod: time.Time{}, path: "", size: 0},
		aircraft:    aircraftState{folder: time.Time{}, file: time.Time{}, size: 0},
		route:       nil,
		err:         nil,
		lookedAt:    time.Time{},
		reason:      "",
		served:      map[string]string{},
		refused:     map[string]bool{},

		otherPlugin: false,
		asked:       map[string]bool{},
		g1000At:     time.Time{},
		airports:    nil,
		open:        nil,
		openedAt:    time.Time{},
		openedForm:  "",
		opening:     false,

		writeTimeout: writeTimeout,
	}
}

// RunOn serves on addr until ctx is done, e.g. on 127.0.0.1:0 in tests.
func (s *Server) RunOn(ctx context.Context, addr string) error {
	lc := net.ListenConfig{}

	listener, err := lc.Listen(ctx, "tcp", addr)
	if err != nil {
		return fmt.Errorf("listen on %s: %w", addr, err)
	}

	s.host = listener.Addr().String()

	srv := &http.Server{
		Handler:           s,
		ReadHeaderTimeout: readHeaderTimeout,
		WriteTimeout:      s.writeTimeout,
		IdleTimeout:       idleTimeout,
	}

	go func() {
		<-ctx.Done()

		_ = srv.Close()
	}()

	err = srv.Serve(listener)
	if err != nil && !errors.Is(err, http.ErrServerClosed) {
		return fmt.Errorf("serve: %w", err)
	}

	return nil
}

// ServeHTTP answers GET /route with the newest route, 404 without one,
// see notFound, and POST /vatsim, see FileHeader; 403 to a web page: see
// accept. A request with a body, which neither has, gets 400.
func (s *Server) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	// The server has no read timeout, which would cut /vatsim's answer
	// short: a body declared but never sent would hold the connection
	// until shutdown, as the server reads what is left of a body after the
	// answer. The read deadline passed ends that read at once, and the
	// connection is closed. A ResponseRecorder has no deadline to set.
	if r.ContentLength != 0 {
		_ = http.NewResponseController(w).SetReadDeadline(time.Now())

		w.Header().Set("Connection", "close")
		http.Error(w, "no body expected", http.StatusBadRequest)

		return
	}

	if !s.accept(w, r) {
		return
	}

	w.Header().Set("Cache-Control", "no-store")

	if s.plugin != "" {
		w.Header().Set(PluginHeader, s.plugin)
	}

	// Only the plugin sends its ID, from the sim's origin: a browser or
	// curl isn't the G1000. A web page's request without an origin, as an
	// image's, would pass for it otherwise; the plugin's carries one, as
	// it reads the answer.
	var (
		route  *Route
		reason string
	)

	query := r.URL.Query()
	if query.Has("plugin") && strings.HasPrefix(r.Header.Get("Origin"), "coui://") {
		client := clientG1000
		if query.Get("client") == "efb" {
			client = clientEFB
		}

		if s.fromPlugin(client, query.Get("plugin"), r.Header.Get("Origin")) {
			w.Header().Set(G1000Header, "1")
		}

		route, reason = s.current(client)
	} else {
		route, reason = s.cachedRoute()
	}

	if route == nil {
		notFound(w, reason)

		return
	}

	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("X-Content-Type-Options", "nosniff")

	err := json.NewEncoder(w).Encode(route)
	if err != nil {
		s.log.Printf("route: send: %v", err)
	}
}

// notFound answers that there is no route, with why as JSON, e.g.
// {"reason":"can't read the route saved last, …"}: "" for none saved yet.
// The plugins say it once, after "SkyDemonConnect: ".
func notFound(w http.ResponseWriter, reason string) {
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.WriteHeader(http.StatusNotFound)

	_ = json.NewEncoder(w).Encode(struct { //nolint:errchkjson // a string
		Reason string `json:"reason"`
	}{reason})
}

// Watch calls changed with the newest route whenever it changes, looking
// every interval while active says so, until ctx is done. With none left,
// what was handed on stays; with the newest deleted, the one saved before
// it is the newest, and handed on.
func (s *Server) Watch(
	ctx context.Context,
	every time.Duration,
	active func() bool,
	changed func(*Route),
) {
	tick := time.NewTicker(every)
	defer tick.Stop()

	last := ""

	for {
		// Inactive, e.g. with MSFS closed, the folder is left alone.
		if active() {
			if r := s.newestRoute(); r != nil && r.ID != last {
				last = r.ID
				changed(r)
			}
		}

		select {
		case <-ctx.Done():
			return
		case <-tick.C:
		}
	}
}

// accept reports whether r asks for the route, and answers it if not,
// e.g. a POST to /vatsim.
func (s *Server) accept(w http.ResponseWriter, r *http.Request) bool {
	// A web page that makes the browser ask 127.0.0.1, or a name that
	// points there, gets nothing: the Host header gives it away.
	if r.Host != s.host {
		http.Error(w, "forbidden", http.StatusForbidden)

		return false
	}

	if r.URL.Path != "/route" || r.Method != http.MethodGet {
		s.serveVATSIM(w, r)

		return false
	}

	// A web page can't read the answer, but its request alone would
	// count as the G1000's, and could fill the log.
	if !s.allowOrigin(w, r.Header.Get("Origin")) {
		http.Error(w, "forbidden", http.StatusForbidden)

		return false
	}

	return true
}

// allowOrigin lets the plugin, on a coui:// page of the sim, read the
// answer, and reports whether to answer: not to a web page in a browser,
// whose requests carry another origin. A refused origin is logged once,
// the first few of them: should the sim's ever change, the log tells.
func (s *Server) allowOrigin(w http.ResponseWriter, origin string) bool {
	w.Header().Set("Vary", "Origin")

	if strings.HasPrefix(origin, "coui://") {
		w.Header().Set("Access-Control-Allow-Origin", origin)
		w.Header().Set("Access-Control-Expose-Headers", PluginHeader+", "+G1000Header)

		return true
	}

	if origin == "" {
		return true
	}

	s.mu.Lock()
	defer s.mu.Unlock()

	if !s.refused[origin] && len(s.refused) < maxRefused {
		s.refused[origin] = true
		s.log.Printf("route: refused a request from %q, not the sim", origin)
	}

	return false
}

// fromPlugin logs a client's first request, with its origin, which tells
// what the sim sends, and, once, that MSFS runs another plugin than the
// one installed. It notes when the G1000 asks, and returns, for the EFB,
// whether the G1000 asks for routes.
func (s *Server) fromPlugin(client, id, origin string) bool {
	s.mu.Lock()
	defer s.mu.Unlock()

	if !s.asked[client] {
		s.asked[client] = true
		s.log.Printf("route: %s asked for the first time, from origin %q", client, origin)
	}

	now := time.Now()
	g1000 := false

	if client == clientG1000 {
		s.g1000At = now
	} else {
		g1000 = !s.g1000At.IsZero() && now.Sub(s.g1000At) < g1000Fresh
	}

	// Without an ID, e.g. with a linked package, there is nothing to tell.
	if s.plugin != "" && id != s.plugin && !s.otherPlugin {
		s.otherPlugin = true
		s.log.Printf("route: MSFS runs another plugin than the one installed; " +
			"restart MSFS to load it")
	}

	return g1000
}

// current is the newest route for a client, nil without one, and why
// not, see reasonFor, and logs what changed.
func (s *Server) current(client string) (*Route, string) {
	s.mu.Lock()
	defer s.mu.Unlock()

	route := s.newestLocked()
	if route != nil && route.ID != s.served[client] {
		s.served[client] = route.ID
		s.log.Printf("route: %q, %d points, for %s", route.Name, len(route.Points), client)
	}

	return route, s.reason
}

// newestRoute is the newest route, nil without one, read again only when
// its file changed.
func (s *Server) newestRoute() *Route {
	s.mu.Lock()
	defer s.mu.Unlock()

	return s.newestLocked()
}

// cachedRoute is the route looked up last, nil without one, and why not,
// unless that was more than cacheFor ago: newestRoute then.
func (s *Server) cachedRoute() (*Route, string) {
	s.mu.Lock()
	defer s.mu.Unlock()

	if s.lookedAt.IsZero() || time.Since(s.lookedAt) >= cacheFor {
		s.newestLocked()
	}

	return s.route, s.reason
}

// newestLocked is newestRoute, with mu held.
func (s *Server) newestLocked() *Route {
	s.lookedAt = time.Now()

	f, err := newest(s.dir)
	if err != nil {
		if s.err == nil || s.err.Error() != err.Error() {
			s.log.Printf("route: %v", err)
		}

		s.err, s.route, s.read = err, nil, file{mod: time.Time{}, path: "", size: 0}
		s.aircraft = aircraftState{folder: time.Time{}, file: time.Time{}, size: 0}
		s.reason = reasonFor("", err)

		return nil
	}

	aircraft := s.aircraftNow()
	changed := !f.same(s.read) || aircraft != s.aircraft

	// A load that failed is retried, less often each time.
	switch {
	case changed:
		s.retryIn = retryLoad
		s.loadLocked(f, true)
	case s.err != nil && time.Since(s.loadedAt) >= s.retryIn:
		s.retryIn = min(retryLoadGrows*s.retryIn, maxRetryLoad)
		s.loadLocked(f, false)
	}

	return s.route
}

// loadLocked loads the route of f, with mu held. An error is logged when
// f or its aircraft changed, else, retried, only if it is another.
func (s *Server) loadLocked(f file, changed bool) {
	before := s.err
	s.read, s.loadedAt = f, time.Now()
	s.route, s.err = load(f.path, s.aircraftDir)

	if s.route != nil {
		s.route.SavedAt = f.mod.UnixMilli()
	}

	s.aircraft = s.aircraftNow()
	s.reason = reasonFor(f.path, s.err)

	switch {
	case s.err == nil:
		s.logAircraft(filepath.Base(f.path), &s.route.plan)
	case changed || before.Error() != s.err.Error():
		s.log.Printf("route: %s: %v", filepath.Base(f.path), s.err)
	}
}

var errNoRoutes = errors.New("no saved SkyDemon route yet")

// reasonFor is why there is no route, short for the MFD, by the error of
// the routes folder, or of the file at path: "" for none, or none saved
// yet. The log has the folder or the file.
func reasonFor(path string, err error) string {
	switch {
	case err == nil, errors.Is(err, errNoRoutes):
		return ""
	case path != "":
		return "the route saved last can't be read: see the log"
	case errors.Is(err, fs.ErrNotExist):
		return "SkyDemon's Routes folder not found"
	default:
		return "SkyDemon's Routes folder can't be read: see the log"
	}
}

// maxDepth is how deep below dir routes are looked for: SkyDemon's route
// folders, and folders in them.
const maxDepth = 3

// newest is the .flightplan saved last in dir or the folders below it.
func newest(dir string) (file, error) {
	_, err := os.Stat(dir)
	if err != nil {
		return file{}, fmt.Errorf("SkyDemon's routes: %w", err)
	}

	var best file

	// Links to folders aren't followed: WalkDir doesn't. Errors below dir,
	// e.g. a folder gone since the listing, skip that part only.
	_ = filepath.WalkDir(dir, func(path string, entry fs.DirEntry, err error) error {
		if err != nil {
			return nil //nolint:nilerr // skip what can't be read
		}

		if entry.IsDir() {
			return tooDeep(dir, path)
		}

		f, ok := route(path, entry)
		if ok && (best.path == "" || f.mod.After(best.mod)) {
			best = f
		}

		return nil
	})

	if best.path == "" {
		return file{}, fmt.Errorf("%w in %s", errNoRoutes, dir)
	}

	return best, nil
}

// tooDeep is filepath.SkipDir for a folder more than maxDepth-1 below dir.
func tooDeep(dir, path string) error {
	rel, _ := filepath.Rel(dir, path)
	if rel != "." && strings.Count(rel, string(filepath.Separator)) >= maxDepth-1 {
		return filepath.SkipDir
	}

	return nil
}

// route is the file at path, if it is a route.
func route(path string, entry fs.DirEntry) (file, bool) {
	// Not IsRegular: in a Documents folder synced by OneDrive the files are
	// reparse points, which Go reports as irregular.
	if !strings.EqualFold(filepath.Ext(path), ext) {
		return file{}, false
	}

	info, err := entry.Info()
	if err != nil || info.IsDir() {
		return file{}, false // gone since the listing, or a link to a folder
	}

	return file{mod: info.ModTime(), path: path, size: info.Size()}, true
}

// aircraftFolder is SkyDemon's folder of aircraft for its routes in dir:
// Aircraft beside Routes, the nearest folder of that name dir is in, else
// beside dir.
func aircraftFolder(dir string) string {
	for d := filepath.Clean(dir); ; {
		if strings.EqualFold(filepath.Base(d), "Routes") {
			return filepath.Join(filepath.Dir(d), "Aircraft")
		}

		up := filepath.Dir(d)
		if up == d {
			return filepath.Join(filepath.Dir(filepath.Clean(dir)), "Aircraft")
		}

		d = up
	}
}

// aircraftState is what a route's aircraft is read from: the folder's and
// the file's modification times and the file's size. A change, e.g. to
// the aircraft in SkyDemon, or one saved only after the route, reads the
// route again.
type aircraftState struct {
	folder, file time.Time
	size         int64
}

// aircraftNow is the state of the aircraft of the route read, with mu
// held; zero for a route that holds its aircraft.
func (s *Server) aircraftNow() aircraftState {
	var state aircraftState

	if s.route == nil || !s.route.plan.AircraftReferred {
		return state
	}

	info, err := os.Stat(s.aircraftDir)
	if err == nil {
		state.folder = info.ModTime()
	}

	if s.route.plan.AircraftFile != "" {
		info, err := os.Stat(filepath.Join(s.aircraftDir, s.route.plan.AircraftFile))
		if err == nil {
			state.file, state.size = info.ModTime(), info.Size()
		}
	}

	return state
}

// logAircraft logs where the aircraft of a route that only refers to it
// came from, if it does, and a cruise profile the aircraft no longer has.
func (s *Server) logAircraft(name string, plan *flightplan.Route) {
	if p := plan.Performance; p != nil && p.CruiseMissing {
		s.log.Printf("route: %s: %s", name, cruiseMissing(plan))
	}

	switch {
	case !plan.AircraftReferred:
	case plan.AircraftFile != "":
		s.log.Printf("route: %s: aircraft %s from %s", name, plan.Aircraft.Registration,
			filepath.Join(s.aircraftDir, plan.AircraftFile))
	case plan.AircraftErr != nil:
		s.log.Printf("route: %s: aircraft %q (%s) not found in %s: %v", name, plan.Aircraft.Name,
			plan.Aircraft.Registration, s.aircraftDir, plan.AircraftErr)
	default:
		s.log.Printf("route: %s: aircraft %q (%s) not found in %s", name, plan.Aircraft.Name,
			plan.Aircraft.Registration, s.aircraftDir)
	}
}

// cruiseMissing says that plan's cruise profile is none of its aircraft's,
// and what is used instead.
func cruiseMissing(plan *flightplan.Route) string {
	aircraft := "aircraft"
	if plan.Aircraft.Registration != "" {
		aircraft += " " + plan.Aircraft.Registration
	}

	what := fmt.Sprintf("%s has no cruise profile %q", aircraft, plan.CruiseProfile)
	if plan.CruiseProfile == "" {
		what = "the route names no cruise profile of " + aircraft
	}

	if p := plan.Performance; p.Cruise != "" {
		return fmt.Sprintf("%s, using %q instead", what, p.Cruise)
	}

	return what + ", which has none"
}

func load(path, aircraftDir string) (*Route, error) {
	f, err := os.Open(path)
	if err != nil {
		return nil, fmt.Errorf("open: %w", err)
	}

	defer func() { _ = f.Close() }()

	b, err := fileio.ReadAtMost(f, maxFile)
	if errors.Is(err, fileio.ErrTooBig) {
		return nil, errTooBig
	}

	if err != nil {
		return nil, err
	}

	plan, err := flightplan.ParseWithAircraft(bytes.NewReader(b), os.DirFS(aircraftDir))
	if err != nil {
		return nil, fmt.Errorf("parse: %w", err)
	}

	out := &Route{
		ID:            "",
		Name:          strings.TrimSuffix(filepath.Base(path), filepath.Ext(path)),
		Points:        make([]Point, 0, len(plan.Points)),
		SavedAt:       0,
		LevelFt:       plan.LevelFt,
		FlightLevel:   plan.FlightLevel,
		VFR:           plan.VFR,
		Aircraft:      Aircraft(plan.Aircraft),
		CruiseProfile: plan.CruiseProfile,
		Loads:         make([]Load, 0, len(plan.Loads)),
		FuelUnit:      fuelLitres,
		Performance:   performance(plan.Performance),

		FuelUnitAssumed: !plan.FuelUnitKnown,
		plan:            plan,
	}

	if plan.FuelMass {
		out.FuelUnit = fuelKg
	}

	for _, p := range plan.Points {
		out.Points = append(out.Points,
			Point{
				Lat: p.Lat, Lon: p.Lon, LevelFt: p.LevelFt, FlightLevel: p.FlightLevel,
				LevelAtEnd: p.LevelAtEnd, Aerodrome: p.Aerodrome, Type: p.Type,
			})
	}

	for _, l := range plan.Loads {
		out.Loads = append(out.Loads, Load(l))
	}

	out.ID = routeID(out)

	return out, nil
}

// performance is the route's, nil without.
func performance(p *flightplan.Performance) *Performance {
	if p == nil {
		return nil
	}

	out := &Performance{
		Cruise:           p.Cruise,
		TrueAirspeed:     p.TrueAirspeed,
		Entries:          make([]CruiseEntry, 0, len(p.Entries)),
		ClimbFpm:         p.ClimbFpm,
		ClimbFpmCeiling:  p.ClimbFpmCeiling,
		ClimbKIAS:        p.ClimbKIAS,
		ClimbBurn:        p.ClimbBurn,
		ClimbBurnCeiling: p.ClimbBurnCeiling,
		DescentFpm:       p.DescentFpm,
		DescentKIAS:      p.DescentKIAS,
		DescentBurn:      p.DescentBurn,
		CeilingFt:        p.CeilingFt,
		TaxiFuel:         p.TaxiFuel,
	}

	for _, e := range p.Entries {
		out.Entries = append(out.Entries, CruiseEntry(e))
	}

	return out
}

// routeID hashes what the avionics get of a route.
func routeID(r *Route) string {
	b, _ := json.Marshal(struct { //nolint:errchkjson // plain values
		Points      []Point `json:"points"`
		LevelFt     int     `json:"levelFt"`
		FlightLevel bool    `json:"flightLevel"`
		VFR         bool    `json:"vfr"`
	}{r.Points, r.LevelFt, r.FlightLevel, r.VFR})

	h := fnv.New64a()
	_, _ = h.Write(b) // a hash doesn't fail

	return strconv.FormatUint(h.Sum64(), 16)
}

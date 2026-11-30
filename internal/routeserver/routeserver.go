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
	"slices"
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
	// writeTimeout bounds a whole answer to /route. One to /vatsim or
	// /simbrief has none: it waits while the browser starts, which may
	// take long on a busy PC, also with the sim running; see openingFor.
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
	// ReportingPoint, Town, UserWaypoint or Unknown: the avionics look
	// for a navaid or a waypoint at it, but not at a Town or a
	// UserWaypoint, and name a user waypoint by it.
	Type string `json:"type"`
	// Name is the point's name from openAIP in full, e.g. "ECHO (EDQD)",
	// or a town's from GeoNames, and Ident a short one for the avionics,
	// e.g. "E": see NameRoutes and SetLocalNamer. Both are left out until
	// the names came, and for a point without.
	Name  string `json:"name,omitempty"`
	Ident string `json:"ident,omitempty"`
	// NameFrom is whose the name is, FromOpenAIP or FromGeoNames, for the
	// EFB app to credit.
	NameFrom string `json:"nameFrom,omitempty"`
	// Code is the Ident where it is the point's official code, an
	// airport's ICAO code or a navaid's identifier, for VATSIM's form
	// and SimBrief's page only: "" for an Ident made up from the name.
	Code string `json:"-"`
}

// Name is a point's name, ident, code and whose it is, see Point.
type Name struct {
	Name, Ident, Code, From string
}

// Whose a name is, see Point.NameFrom.
const (
	FromOpenAIP  = "openaip"
	FromGeoNames = "geonames"
)

// Namer names a route's points, one Name for each, empty for a point it
// has no name for.
type Namer struct {
	// Names names them, and says how long to wait before naming them
	// again: 0 once it named all it can, more when it couldn't ask for
	// all, e.g. offline. It may take long, e.g. asking a server: it
	// should give up once app, the server's, is done, and start nothing
	// new once ctx, the route's, is, which a newer route ends; what it
	// started, e.g. a fetch the newer one likely needs too, may end.
	Names func(app, ctx context.Context, points []Point) ([]Name, time.Duration)
	// Kept names them from what it holds only, at once, e.g. from a
	// cache on disk: a new route is served with these, if any.
	Kept func(points []Point) []Name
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

	// plan is the route as read, for VATSIM's form and SimBrief's page.
	plan flightplan.Route
	// local are the names of SetLocalNamer, nil without.
	local []Name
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

// PluginUpdating is PluginHeader's value while an update of the plugin
// waits for MSFS to close, see SetUpdating: the package is still the older
// one, so a restart alone may not load the new one, quitting MSFS does.
const PluginUpdating = "updating"

// G1000Header is "1" in answers to the EFB app while the G1000 plugin asks
// for routes: in the aircraft flown, as only one sim runs, whose G1000
// then loads them, and the EFB app sends none.
const G1000Header = "Skydemonconnect-G1000"

// What the plugins ask by: GET RoutePath with the query parameter
// PluginParam, their ID, the EFB app's also with ClientParam ClientEFB,
// and the EFB app's POST to VATSIMPath and SimBriefPath. The scripts have
// them as text: a test checks that they match.
const (
	RoutePath    = "/route"
	VATSIMPath   = "/vatsim"
	SimBriefPath = "/simbrief"
	PluginParam  = "plugin"
	ClientParam  = "client"
	ClientEFB    = "efb"
)

// The clients asking, by the query parameter client, for the log: the
// G1000 plugin sends none.
const (
	clientG1000 = "the G1000"
	clientEFB   = "the EFB"
)

// G1000Fresh is how long after its last request the G1000 plugin counts as
// asking: longer than it waits between requests, which a test checks.
const G1000Fresh = 15 * time.Second

// maxRefused is how many refused origins are logged.
const maxRefused = 5

// Server serves the newest route of a folder.
type Server struct {
	log *log.Logger
	dir string
	// aircraftDir is SkyDemon's folder of aircraft, see AircraftFolder,
	// for a route that only refers to its aircraft.
	aircraftDir string
	// host is the address requests must name: Addr, or where RunOn
	// listens. Set before serving, read only after.
	host string
	// plugin is the ID of the plugin installed, updating SetUpdating's,
	// nil without.
	plugin   string
	updating func() bool
	// writeTimeout is RunOn's, see the constant; shorter in tests.
	writeTimeout time.Duration
	// airports and open are SetForms', nil without.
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
	// held is what the plugins got before the newest file changed and
	// couldn't be loaded, nil otherwise: they get it until the file's
	// first retry fails too, as SkyDemon may still have been writing it.
	held *shown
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
	// opened is when each form last opened, by its form.
	opened map[form]openState
	// namings are NameRoutes', one for each of SetNamer's namers, in
	// their order, and local SetLocalNamer's.
	namings []*naming
	local   func(points []Point) []Name
}

// shown is a route the plugins get, nil for none, and why there is none.
type shown struct {
	route  *Route
	reason string
}

// naming is the naming of the routes by one namer: toName holds the
// newest route read for it to name, named the names that came last, for
// the route of its ID, and naming the ID of the route being named, ""
// for none.
type naming struct {
	namer  *Namer
	toName chan *Route
	named  namedRoute
	naming string
}

// namedRoute is the names of a route's points, by the route's ID, and
// whether they are all it gets: not after an error, e.g. offline.
type namedRoute struct {
	id    string
	names []Name
	done  bool
}

// New returns a Server for the routes in dir, for the plugin of the given
// ID.
func New(dir, plugin string, l *log.Logger) *Server {
	return &Server{
		log:         l,
		dir:         dir,
		aircraftDir: AircraftFolder(dir),
		host:        Addr,
		plugin:      plugin,
		updating:    nil,
		mu:          sync.Mutex{},
		read:        file{mod: time.Time{}, path: "", size: 0},
		aircraft:    aircraftState{folder: time.Time{}, file: time.Time{}, size: 0},
		route:       nil,
		err:         nil,
		lookedAt:    time.Time{},
		reason:      "",
		held:        nil,
		served:      map[string]string{},
		refused:     map[string]bool{},

		otherPlugin: false,
		asked:       map[string]bool{},
		g1000At:     time.Time{},
		airports:    nil,
		open:        nil,
		opened:      map[form]openState{},
		namings:     nil,
		local:       nil,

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
// see notFound, and POST /vatsim and /simbrief, see FileHeader; 403 to a
// web page: see accept. A request with a body, which none has, gets 400.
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

	query := r.URL.Query()

	if s.plugin != "" {
		w.Header().Set(PluginHeader, s.pluginHeader(query.Get(PluginParam)))
	}

	// Only the plugin sends its ID, from the sim's origin: a browser or
	// curl isn't the G1000. A web page's request without an origin, as an
	// image's, would pass for it otherwise; the plugin's carries one, as
	// it reads the answer.
	var (
		route  *Route
		reason string
	)

	if query.Has(PluginParam) && simOrigin(r.Header.Get("Origin")) {
		client := clientG1000
		if query.Get(ClientParam) == ClientEFB {
			client = clientEFB
		}

		if s.fromPlugin(client, query.Get(PluginParam), r.Header.Get("Origin")) {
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

	route = s.withKept(route)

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

// SetNamer lets the server name routes' points with namers, each on its
// own, see NameRoutes: where two name a point, the first's name goes. A
// nil namer is left out. Call it before serving: a new route is served
// with the names the namers have kept from its first answer on.
func (s *Server) SetNamer(namers ...*Namer) {
	s.mu.Lock()
	defer s.mu.Unlock()

	s.namings = nil

	for _, namer := range namers {
		if namer != nil {
			s.namings = append(s.namings, &naming{
				namer: namer, toName: make(chan *Route, 1),
				named: namedRoute{id: "", names: nil, done: false}, naming: "",
			})
		}
	}
}

// SetUpdating tells the server whether an update of the plugin waits for
// MSFS to close, as updating says when asked: meanwhile the answers to
// another plugin than the one installed carry PluginUpdating rather than
// the plugin's ID, and the log says so. Call it before serving.
func (s *Server) SetUpdating(updating func() bool) {
	s.updating = updating
}

// SetLocalNamer lets the server name routes' points with local as each
// is read, from what is on this PC only, e.g. towns from a file: at once,
// with mu held, which the requests wait for. Where SetNamer's namer names
// a point too, its name goes first. Call it before serving.
func (s *Server) SetLocalNamer(local func(points []Point) []Name) {
	s.mu.Lock()
	defer s.mu.Unlock()

	s.local = local
}

// NameRoutes names the points of the newest route with SetNamer's namers
// each time another is read, until ctx is done; without one it returns: a
// new route is served with the names the namers have kept, if any, and
// each namer's go with it once they came, apart from the others', so that
// one namer's slow fetch holds up no other's names. The route is served
// meanwhile without them, and its ID stays the same with them, so that
// the avionics don't take it for a new one. Only the newest route is
// named: a newer one stops a namer's naming of the one before, which lets
// the fetch it is making finish, as the newer one likely needs it too,
// and drops its names. Names that didn't all come, e.g. offline, are
// asked for again after the wait the namer says.
func (s *Server) NameRoutes(ctx context.Context) {
	s.mu.Lock()
	namings := s.namings
	s.mu.Unlock()

	var wg sync.WaitGroup
	defer wg.Wait()

	for _, n := range namings {
		wg.Go(func() { s.nameRoutes(ctx, n) })
	}
}

// nameRoutes is NameRoutes of one namer's naming.
func (s *Server) nameRoutes(ctx context.Context, n *naming) {
	var wg sync.WaitGroup
	defer wg.Wait()

	stop := context.CancelFunc(func() {})

	for {
		select {
		case <-ctx.Done():
			stop()

			return
		case r := <-n.toName:
			stop()
			wg.Wait()

			// Stopping meanwhile.
			if ctx.Err() != nil {
				return
			}

			one, cancel := context.WithCancel(ctx)
			stop = cancel

			wg.Go(func() { s.name(ctx, one, n, r) })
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

	if r.URL.Path != RoutePath || r.Method != http.MethodGet {
		s.serveForm(w, r)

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
// whose requests carry another origin, which is logged, see
// logRefused.
func (s *Server) allowOrigin(w http.ResponseWriter, origin string) bool {
	if allowSim(w, origin) {
		w.Header().Set("Access-Control-Expose-Headers", PluginHeader+", "+G1000Header)

		return true
	}

	if origin == "" {
		return true
	}

	s.logRefused(origin)

	return false
}

// logRefused logs a refused origin once, the first few of them: should
// the sim's ever change, the log tells.
func (s *Server) logRefused(origin string) {
	s.mu.Lock()
	defer s.mu.Unlock()

	if !s.refused[origin] && len(s.refused) < maxRefused {
		s.refused[origin] = true
		s.log.Printf("route: refused a request from %q, not the sim", origin)
	}
}

// allowSim lets a coui:// page of the sim at origin read the answer, which
// varies by origin, and reports whether origin is one.
func allowSim(w http.ResponseWriter, origin string) bool {
	w.Header().Set("Vary", "Origin")

	if !simOrigin(origin) {
		return false
	}

	w.Header().Set("Access-Control-Allow-Origin", origin)

	return true
}

// simOrigin reports whether origin is a coui:// page of the sim's: the
// plugins' requests carry one, a web page's in a browser another, and
// curl's none.
func simOrigin(origin string) bool { return strings.HasPrefix(origin, "coui://") }

// pluginHeader is PluginHeader's value for a request of the plugin of ID
// id, "" for none: the plugin's ID, or PluginUpdating while an update
// waits, to another plugin than the one installed.
func (s *Server) pluginHeader(id string) string {
	if id != s.plugin && s.updating != nil && s.updating() {
		return PluginUpdating
	}

	return s.plugin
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
		g1000 = !s.g1000At.IsZero() && now.Sub(s.g1000At) < G1000Fresh
	}

	// Without an ID, e.g. with a linked package, there is nothing to tell.
	if s.plugin != "" && id != s.plugin && !s.otherPlugin {
		s.otherPlugin = true

		if s.pluginHeader(id) == PluginUpdating {
			s.log.Printf("route: MSFS runs an older plugin, which is updated once " +
				"MSFS has closed; MSFS loads the new one at its next start")
		} else {
			s.log.Printf("route: MSFS runs another plugin than the one installed; " +
				"restart MSFS to load it")
		}
	}

	return g1000
}

// current is the newest route for a client, nil without one, and why
// not, see reasonFor, and logs what changed.
func (s *Server) current(client string) (*Route, string) {
	s.mu.Lock()
	defer s.mu.Unlock()

	s.newestLocked()

	route, reason := s.shownLocked()
	if route != nil && route.ID != s.served[client] {
		s.served[client] = route.ID
		s.log.Printf("route: %q, %d points, for %s", route.Name, len(route.Points), client)
	}

	return route, reason
}

// shownLocked is the route the plugins get, nil without one, and why
// not: the route read, else held's; with mu held.
func (s *Server) shownLocked() (*Route, string) {
	if s.held != nil {
		return s.held.route, s.held.reason
	}

	return s.route, s.reason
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

	return s.shownLocked()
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
		s.reason, s.held = reasonFor("", err), nil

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
// f or its aircraft changed, else, retried, only if it is another. A
// changed f that fails leaves the plugins what they got before until its
// retry fails too: see held.
func (s *Server) loadLocked(f file, changed bool) {
	before := s.err

	got := shown{route: s.route, reason: s.reason}
	if s.held != nil {
		got = *s.held
	}

	s.held = nil
	s.read, s.loadedAt = f, time.Now()
	s.route, s.err = load(f.path, s.aircraftDir)

	if s.route != nil {
		s.route.SavedAt = f.mod.UnixMilli()

		if s.local != nil {
			s.route.local = s.local(s.route.Points)
			s.route = withNames(s.route, nil)
		}
	}

	s.aircraft = s.aircraftNow()
	s.reason = reasonFor(f.path, s.err)

	switch {
	case s.err == nil:
		s.logAircraft(filepath.Base(f.path), &s.route.plan)
		s.nameLocked()
	case changed || before.Error() != s.err.Error():
		s.log.Printf("route: %s: %v", filepath.Base(f.path), s.err)
	}

	if s.err != nil && changed {
		s.held = &got
	}
}

// name names r's points with n's namer, again after the wait it says,
// until it named all it can, ctx is done, e.g. for a newer route, or r
// isn't the route read any more. The namer's requests run until app,
// NameRoutes', is done: a fetch in flight, e.g. of a large country's
// items, ends and is kept for the newer route too, rather than thrown
// away and made again, but no other starts.
func (s *Server) name(app, ctx context.Context, n *naming, r *Route) {
	defer s.doneNaming(n, r.ID)

	for {
		names, wait := n.namer.Names(app, ctx, r.Points)
		// A newer route's naming, or the end: these names don't count.
		if ctx.Err() != nil {
			return
		}

		if !s.setNames(n, r.ID, names, wait <= 0) || wait <= 0 {
			return
		}

		t := time.NewTimer(wait)

		select {
		case <-ctx.Done():
			t.Stop()

			return
		case <-t.C:
		}
	}
}

// doneNaming notes that n no longer names the route of ID id.
func (s *Server) doneNaming(n *naming, id string) {
	s.mu.Lock()
	defer s.mu.Unlock()

	if n.naming == id {
		n.naming = ""
	}
}

// withKept is route with the names the namers have kept for it, of those
// that have none for it yet, so that its first answer has them: the
// namers read them from the disk without mu held, which the other
// requests wait for.
func (s *Server) withKept(route *Route) *Route {
	s.mu.Lock()

	var unnamed []*naming

	for _, n := range s.namings {
		if n.namer.Kept != nil && n.named.id != route.ID {
			unnamed = append(unnamed, n)
		}
	}

	s.mu.Unlock()

	if len(unnamed) == 0 {
		return route
	}

	kept := make([][]Name, len(unnamed))
	for i, n := range unnamed {
		kept[i] = n.namer.Kept(route.Points)
	}

	s.mu.Lock()
	defer s.mu.Unlock()

	if s.route == nil || s.route.ID != route.ID {
		return route
	}

	for i, n := range unnamed {
		// Others may have come meanwhile, from NameRoutes.
		if n.named.id != route.ID {
			n.named = namedRoute{id: route.ID, names: kept[i], done: false}
		}
	}

	s.route = withNames(s.route, s.namesLocked(route.ID))

	return s.route
}

// namesLocked are the names of the route of ID id, of the namers that
// named it, each point's of the first that names it; with mu held.
func (s *Server) namesLocked(id string) []Name {
	var names []Name

	for _, n := range s.namings {
		if n.named.id != id {
			continue
		}

		for len(names) < len(n.named.names) {
			names = append(names, Name{})
		}

		for i, name := range n.named.names {
			if names[i].Name == "" {
				names[i] = name
			}
		}
	}

	return names
}

// nameLocked gives the route read the names of its ID that came, and
// hands it to each namer's naming, in place of one waiting, unless it
// got all of that namer's or is being named by it; with mu held.
func (s *Server) nameLocked() {
	id := s.route.ID
	s.route = withNames(s.route, s.namesLocked(id))

	for _, n := range s.namings {
		if (n.named.id == id && n.named.done) || n.naming == id {
			continue
		}

		n.naming = id

		select {
		case <-n.toName:
		default:
		}

		select {
		case n.toName <- s.route:
		default:
		}
	}
}

// setNames keeps n's names of the route of ID id, all it gets if done,
// and gives the names to the route read, if it is that one, as it
// reports.
func (s *Server) setNames(n *naming, id string, names []Name, done bool) bool {
	s.mu.Lock()
	defer s.mu.Unlock()

	n.named = namedRoute{id: id, names: names, done: done}
	if s.route == nil || s.route.ID != id {
		return false
	}

	s.route = withNames(s.route, s.namesLocked(id))

	return true
}

// withNames is a copy of r with names, and its local names for the
// points names gives none: r may be being sent.
func withNames(r *Route, names []Name) *Route {
	named := *r
	named.Points = slices.Clone(r.Points)

	for i := range named.Points {
		var (
			name Name
			has  bool
		)

		if i < len(names) {
			name, has = names[i], true
		}

		if name.Name == "" && i < len(r.local) {
			name, has = r.local[i], true
		}

		if has {
			p := &named.Points[i]
			p.Name, p.Ident, p.Code, p.NameFrom = name.Name, name.Ident, name.Code, name.From
		}
	}

	return &named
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

// errRoutesFolder is SkyDemon's Routes folder that isn't there or can't
// be read, as its error says, not a route.
var errRoutesFolder = errors.New("SkyDemon's routes")

// newest is the .flightplan saved last in dir or the folders below it.
// dir that can't be listed, also a file, is errRoutesFolder, as one that
// isn't there.
func newest(dir string) (file, error) {
	_, err := os.Stat(dir)
	if err != nil {
		return file{}, fmt.Errorf("%w: %w", errRoutesFolder, err)
	}

	var best file

	root := walkRoot(dir)

	// Links to folders below root aren't followed: WalkDir doesn't.
	err = filepath.WalkDir(root, func(path string, entry fs.DirEntry, err error) error {
		if err != nil {
			return walkError(root, path, err)
		}

		if entry.IsDir() {
			return tooDeep(root, path)
		}

		f, ok := route(path, entry)
		if ok && (best.path == "" || f.mod.After(best.mod)) {
			best = f
		}

		return nil
	})
	if err != nil {
		return file{}, fmt.Errorf("%w: %w", errRoutesFolder, err)
	}

	if best.path == "" {
		return file{}, fmt.Errorf("%w in %s", errNoRoutes, dir)
	}

	return best, nil
}

// walkRoot is dir as newest walks it, ending in a separator: WalkDir
// takes its root by Lstat, so that a Routes folder that is a link, or on
// Windows a junction, would be no folder, but Lstat follows a path that
// ends in one, on Windows as on POSIX. filepath.EvalSymlinks would follow
// no junction.
func walkRoot(dir string) string {
	if os.IsPathSeparator(dir[len(dir)-1]) {
		return dir
	}

	return dir + string(filepath.Separator)
}

// walkError is err of path in newest's walk of dir: dir's, which can't
// be listed, ends it; one below, e.g. of a folder gone since the listing,
// skips that part only.
func walkError(dir, path string, err error) error {
	if path == dir {
		return err
	}

	return nil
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

// AircraftFolder is SkyDemon's folder of aircraft for its routes in dir:
// Aircraft beside Routes, the nearest folder of that name dir is in, else
// beside dir.
func AircraftFolder(dir string) string {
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
		local:           nil,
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

// idPoint is a Point without its names, which come later: they don't
// make a route another.
type idPoint struct {
	Lat         float64 `json:"lat"`
	Lon         float64 `json:"lon"`
	LevelFt     int     `json:"levelFt"`
	FlightLevel bool    `json:"flightLevel"`
	LevelAtEnd  bool    `json:"levelAtEnd"`
	Aerodrome   bool    `json:"aerodrome"`
	Type        string  `json:"type"`
}

// routeID hashes what the avionics get of a route, but the points' names.
func routeID(r *Route) string {
	points := make([]idPoint, 0, len(r.Points))
	for _, p := range r.Points {
		points = append(points, idPoint{
			Lat: p.Lat, Lon: p.Lon, LevelFt: p.LevelFt, FlightLevel: p.FlightLevel,
			LevelAtEnd: p.LevelAtEnd, Aerodrome: p.Aerodrome, Type: p.Type,
		})
	}

	b, _ := json.Marshal(struct { //nolint:errchkjson // plain values
		Points      []idPoint `json:"points"`
		LevelFt     int       `json:"levelFt"`
		FlightLevel bool      `json:"flightLevel"`
		VFR         bool      `json:"vfr"`
	}{points, r.LevelFt, r.FlightLevel, r.VFR})

	h := fnv.New64a()
	_, _ = h.Write(b) // a hash doesn't fail

	return strconv.FormatUint(h.Sum64(), 16)
}

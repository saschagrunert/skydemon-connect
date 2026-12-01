// Package routeserver hands the route last saved in SkyDemon to the route
// plugin of the G1000, the G3000 and the G3X Touch and to the EFB app: it
// serves the newest .flightplan of SkyDemon's Routes folder as JSON, on
// this PC only.
package routeserver

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"net"
	"net/http"
	"strings"
	"sync"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/position"
)

// Addr is where the plugin asks: the loopback only, never the network.
const Addr = "127.0.0.1:49080"

const (
	readHeaderTimeout = 5 * time.Second
	// idleTimeout closes a kept-alive connection the plugins left: they
	// ask every few seconds, and the sim's browser engine keeps few.
	idleTimeout = 60 * time.Second
	// writeTimeout bounds a whole answer to /route. One to /vatsim or
	// /simbrief has none: it waits while the browser starts, which may
	// take long on a busy PC, also with the sim running; see OpeningFor.
	writeTimeout = 30 * time.Second
	// cacheFor is how long an answer to a request that isn't the
	// plugin's, e.g. a web page's image, is the route looked up last:
	// such requests can't make SkyDemonConnect walk the folder and read
	// routes, holding up the G1000's.
	cacheFor = 5 * time.Second
)

// PluginHeader carries the ID of the plugin SkyDemonConnect installs: the
// plugin, which sends its own as the query parameter plugin, tells by it
// that MSFS still runs an older one.
const PluginHeader = "Skydemonconnect-Plugin"

// PluginUpdating is PluginHeader's value while an update of the plugin
// waits for MSFS to close, see SetUpdating: the package is still the older
// one, so a restart alone may not load the new one, quitting MSFS does.
const PluginUpdating = "updating"

// G1000Header is set in answers to the EFB app while the route plugin asks
// for routes from avionics: in the aircraft flown, as only one sim runs,
// whose avionics then load them, and the EFB app sends none. It is "1"
// for the G1000, as the EFB apps of older versions read it, else the
// avionics' name, e.g. "G3000": see avionicsName.
const G1000Header = "Skydemonconnect-G1000"

// What the plugins ask by: GET RoutePath with the query parameter
// PluginParam, their ID, the EFB app's also with ClientParam ClientEFB,
// the route plugin's in the G3000 and the G3X Touch with ClientG3000 and
// ClientG3X, and the EFB app's POST to VATSIMPath and SimBriefPath. The
// scripts have them as text: a test checks that they match.
const (
	RoutePath    = "/route"
	VATSIMPath   = "/vatsim"
	SimBriefPath = "/simbrief"
	PluginParam  = "plugin"
	ClientParam  = "client"
	ClientEFB    = "efb"
	ClientG3000  = "g3000"
	ClientG3X    = "g3x"
)

// The clients asking, by the query parameter client, for the log: the
// route plugin in the G1000 sends none.
const (
	clientG1000 = "the G1000"
	clientG3000 = "the G3000"
	clientG3X   = "the G3X Touch"
	clientEFB   = "the EFB"
)

// clientOf is the client asking by its query parameter client: the route
// plugin in the G1000 for any but the others'.
func clientOf(param string) string {
	switch param {
	case ClientEFB:
		return clientEFB
	case ClientG3000:
		return clientG3000
	case ClientG3X:
		return clientG3X
	}

	return clientG1000
}

// avionicsName is G1000Header's value for a client that is avionics, ""
// for the EFB.
func avionicsName(client string) string {
	switch client {
	case clientG1000:
		return "1"
	case clientG3000:
		return "G3000"
	case clientG3X:
		return "G3X Touch"
	}

	return ""
}

// G1000Fresh is how long after its last request the route plugin counts
// as asking: longer than it waits between requests, which a test checks.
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
	// defaultDir: dir is SkyDemon's own, see SetDefaultFolder.
	defaultDir bool
	// writeTimeout is RunOn's, see the constant; shorter in tests.
	writeTimeout time.Duration
	// airports and open are SetForms', nil without.
	airports func() []position.Airport
	open     func(string) error
	// flight is SetFlight's, nil without.
	flight func() (position.Flight, bool)

	mu sync.Mutex
	// read is the file route, or err, is from, and aircraft the state
	// of its aircraft's file then. lookedAt is when the folder was last
	// looked at for it, loadedAt when read was, and retryIn when read is
	// read again after an error.
	read     file
	aircraft aircraftState
	// routes are those of the file read, in its order, nil without; route
	// is the one of them served, routes[chosen], with the names that came,
	// chosen since chosenAt: see choose.
	routes   []*loaded
	route    *loaded
	chosen   int
	chosenAt time.Time
	// follows is the ID of the route that route follows, "" for none: see
	// route.Route.Follows and chooseLocked.
	follows string
	// edited is whether the route served, flown, was saved anew changed
	// where it ends, before the next one was chosen: that one then
	// follows none, see onGroundAgainLocked.
	edited   bool
	err      error
	lookedAt time.Time
	loadedAt time.Time
	retryIn  time.Duration

	// good is the file last read without an error, and goodRoutes its
	// routes, of which chosen is served, or was before an error: a file
	// saved anew is told from them, also after a load or the folder failed
	// meanwhile, see firstLocked.
	good       file
	goodRoutes []*loaded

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
	// avionicsAt is when the route plugin asked last, and avionics from
	// which avionics, as G1000Header names them.
	avionicsAt time.Time
	avionics   string
	// opened is when each form last opened, by its form.
	opened map[form]openState
	// namings are NameRoutes', one for each of SetNamer's namers, in
	// their order, and locals SetLocalNamer's, with localState the state
	// of what they named the route read by, see localNow.
	namings    []*naming
	locals     []LocalNamer
	localState string
}

// shown is a route the plugins get, nil for none, and why there is none,
// with the ID of the route it follows, see route.Route.Follows.
type shown struct {
	route   *loaded
	reason  string
	follows string
}

// New returns a Server for the routes in dir, for the plugin of the given
// ID.
func New(dir, plugin string, l *log.Logger) *Server {
	return &Server{
		log:          l,
		dir:          dir,
		aircraftDir:  AircraftFolder(dir),
		host:         Addr,
		plugin:       plugin,
		writeTimeout: writeTimeout,
		served:       map[string]string{},
		refused:      map[string]bool{},
		asked:        map[string]bool{},
		opened:       map[form]openState{},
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

	srv := s.httpServer()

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
	var got shown

	if query.Has(PluginParam) && simOrigin(r.Header.Get("Origin")) {
		client := clientOf(query.Get(ClientParam))

		avionics := s.fromPlugin(client, query.Get(PluginParam), r.Header.Get("Origin"))
		if avionics != "" {
			w.Header().Set(G1000Header, avionics)
		}

		got = s.current(client)
	} else {
		got = s.cachedRoute()
	}

	if got.route == nil {
		notFound(w, got.reason)

		return
	}

	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("X-Content-Type-Options", "nosniff")

	out := s.withKept(got.route).Route
	out.Follows = got.follows

	err := json.NewEncoder(w).Encode(&out)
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

// SetUpdating tells the server whether an update of the plugin waits for
// MSFS to close, as updating says when asked: meanwhile the answers to
// another plugin than the one installed carry PluginUpdating rather than
// the plugin's ID, and the log says so. Call it before serving.
func (s *Server) SetUpdating(updating func() bool) {
	s.updating = updating
}

// SetDefaultFolder tells the server that its folder is SkyDemon's own,
// not one given with -routes: while it is missing, no route was saved on
// this PC yet, e.g. by a pilot who plans on a tablet only, which the
// plugins then aren't told as a problem; the log still names the folder,
// and the forms still fail with it. Call it before serving.
func (s *Server) SetDefaultFolder() {
	s.defaultDir = true
}

// httpServer is the server RunOn serves with. net/http's own errors,
// e.g. a handler's panic or a failed accept, whose lines start with
// "http: ", go to the log: the GUI build has no stderr, where they would
// go else.
func (s *Server) httpServer() *http.Server {
	return &http.Server{
		Handler:           s,
		ReadHeaderTimeout: readHeaderTimeout,
		WriteTimeout:      s.writeTimeout,
		IdleTimeout:       idleTimeout,
		ErrorLog:          log.New(logWriter{log: s.log}, "", 0),
	}
}

// logWriter writes what is written to log, after "route: ": a panic's
// stack, written at once, gets it on its first line only.
type logWriter struct {
	log *log.Logger
}

func (w logWriter) Write(p []byte) (int, error) {
	w.log.Print("route: " + strings.TrimSuffix(string(p), "\n"))

	return len(p), nil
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
// one installed. It notes when the route plugin asks, and in which
// avionics, and returns, for the EFB, G1000Header's value for the
// avionics that ask for routes, "" for none.
func (s *Server) fromPlugin(client, id, origin string) string {
	s.mu.Lock()
	defer s.mu.Unlock()

	if !s.asked[client] {
		s.asked[client] = true
		s.log.Printf("route: %s asked for the first time, from origin %q", client, origin)
	}

	now := time.Now()
	avionics := ""

	if name := avionicsName(client); name != "" {
		s.avionicsAt = now
		s.avionics = name
	} else if !s.avionicsAt.IsZero() && now.Sub(s.avionicsAt) < G1000Fresh {
		avionics = s.avionics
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

	return avionics
}

// current is the newest route for a client, nil without one, and why
// not, see reasonFor, and logs what changed.
func (s *Server) current(client string) shown {
	s.mu.Lock()
	defer s.mu.Unlock()

	s.newestLocked()

	got := s.shownLocked()
	if got.route != nil && got.route.ID != s.served[client] {
		s.served[client] = got.route.ID
		s.log.Printf("route: %q, %d points, for %s",
			got.route.Title(), len(got.route.Points), client)
	}

	return got
}

// shownLocked is the route the plugins get, nil without one, and why
// not: the route read, else held's; with mu held.
func (s *Server) shownLocked() shown {
	if s.held != nil {
		return *s.held
	}

	return shown{route: s.route, reason: s.reason, follows: s.follows}
}

// cachedRoute is the route looked up last, nil without one, and why not,
// unless that was more than cacheFor ago: newestRoute then.
func (s *Server) cachedRoute() shown {
	s.mu.Lock()
	defer s.mu.Unlock()

	if s.lookedAt.IsZero() || time.Since(s.lookedAt) >= cacheFor {
		s.newestLocked()
	}

	return s.shownLocked()
}

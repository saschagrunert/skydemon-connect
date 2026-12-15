// Package routeserver hands the route last saved in SkyDemon to the route
// plugin of the G1000, the G3000 and the G3X Touch and to the EFB app: it
// serves the newest .flightplan of SkyDemon's Routes folder as JSON, on
// this PC only.
package routeserver

import (
	"cmp"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"net"
	"net/http"
	"net/url"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/flightplan"
	"github.com/saschagrunert/skydemon-connect/internal/forms"
	"github.com/saschagrunert/skydemon-connect/internal/position"
	"github.com/saschagrunert/skydemon-connect/internal/route"
)

// Addr is where the plugin asks: the loopback only, never the network.
const Addr = "127.0.0.1:49080"

const (
	readHeaderTimeout = 5 * time.Second
	// maxHeaderBytes bounds a request's line and headers: the plugins'
	// are some 36 KB at most, their texts, of MaxSetupDone, MaxFreqs,
	// MaxNotes, MaxLeg and MaxGPSIdent bytes, percent-encoded, three
	// bytes each, with room for the sim's headers. A larger one gets
	// net/http's 431, as not answered, and the plugin keeps its notes;
	// net/http's 1 MB would only let a program hold more.
	maxHeaderBytes = 64 << 10
	// idleTimeout closes a kept-alive connection the plugins left: they
	// ask every few seconds, and the sim's browser engine keeps few.
	idleTimeout = 60 * time.Second
	// writeTimeout bounds a whole answer to /route. One to /vatsim or
	// /simbrief has none, see noWriteTimeout: it waits while the browser
	// starts, which may take long on a busy PC, also with the sim
	// running; see OpeningFor.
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
// waits for MSFS to close, see Config.Updating: the package is still the
// older one, so a restart alone may not load the new one, quitting MSFS
// does.
const PluginUpdating = "updating"

// PluginRefused is PluginHeader's value while a copy run as administrator
// refuses to update the plugin, see Config.Refused: quitting MSFS doesn't
// update it, and the tray says what does.
const PluginRefused = "refused"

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
// route plugin's carry FailedParam, the ID of a route it failed to load
// for good, which the EFB app may then send, SetupDoneParam and
// SetupStateParam: see fromPlugin. Both carry FreqsParam and NotesParam,
// for the log: see logFreqs and logNotes. The EFB app's carry
// SetupDoneParam too, FlightParam, LegParam, GPSPrevParam and
// GPSNextParam, for the log: see logEFB; and SeenParam, see
// Config.Notices. The scripts have them as text: a test checks that they
// match.
const (
	RoutePath    = "/route"
	VATSIMPath   = "/vatsim"
	SimBriefPath = "/simbrief"
	PluginParam  = "plugin"
	ClientParam  = "client"
	FailedParam  = "failed"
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
// as asking: longer than it takes between two requests, the answer's
// wait included, which a test checks.
const G1000Fresh = 20 * time.Second

// Config is what a Server serves with, taken as New makes it, and fixed
// from then on. Its funcs may be called from any goroutine; a nil one is
// for none.
type Config struct {
	// Dir is the folder of the routes, Plugin the ID of the plugin
	// installed, "" for none, and Log where the server logs.
	Dir    string
	Plugin string
	Log    *log.Logger
	// DefaultFolder: Dir is SkyDemon's own, not one given with -routes:
	// while it is missing, no route was saved on this PC yet, e.g. by a
	// pilot who plans on a tablet only, which the plugins then aren't
	// told as a problem; the log still names the folder, and the forms
	// still fail with it.
	DefaultFolder bool
	// Updating says whether an update of the plugin waits for MSFS to
	// close: meanwhile the answers to another plugin than the one
	// installed carry PluginUpdating rather than the plugin's ID, and the
	// log says so.
	Updating func() bool
	// Refused says whether a copy run as administrator refuses to update
	// the plugin: meanwhile those answers carry PluginRefused, also while
	// Updating says so, and the log says so.
	Refused func() bool
	// Token is the one installed with the plugin's package, see
	// ProofHeader: "" for none, as without a package installed, sends no
	// proof.
	Token string
	// Aircraft makes the profiles the EFB app's POST to AircraftPath asks
	// for, Importer imports the SimBrief plans its POST to ImportPath
	// asks for, and Answer answers their questions its POST to
	// AnswerPath answers, nil for none.
	Aircraft AircraftMaker
	Importer Importer
	Answer   Answerer
	// Flight tells which route of a file of several the aircraft flies,
	// by where the sim's aircraft is, with whether there is a flight: see
	// choose and source.first. Without, the first is served.
	Flight func() (position.Flight, bool)
	// SimFlight is the flight the sim runs, see route.Route.SimFlight,
	// which each answer tells, also while SkyDemon routes are off.
	// Without, none.
	SimFlight func() int
	// Version is SkyDemonConnect's, which each answer tells, see
	// route.Route.Version, also while SkyDemon routes are off: "" for
	// none.
	Version string
	// Namers name the routes' points, each on its own, see NameRoutes:
	// where two name a point, the first's name goes. A nil one is left
	// out. A new route is served with the names they have kept from its
	// first answer on.
	Namers []route.Namer
	// Locals name the routes' points as each is read: at once, as part
	// of the read, which the requests wait for up to lookFor, see look;
	// they are called one at a time. Where two name a point, the first's
	// name goes, and the Namers' before theirs. A nil one is left out.
	Locals []LocalNamer
	// Open opens a URL in the PC's browser, for OpenVATSIM and
	// OpenSimBrief to open their forms through, of the newest route with
	// its aerodromes among Airports, the sim's: without Open, none opens.
	Airports func() []position.Airport
	Open     func(string) error
	// KnownAirports are Airports as far as known now, without waiting,
	// e.g. for a file of them to be read, for Status, which never waits;
	// nil for Airports, which then mustn't wait.
	KnownAirports func() []position.Airport
	// AheadFile keeps the route files dated ahead of the PC's clock
	// across starts, see ahead: "" for none.
	AheadFile string
	// Withheld are the numbers of the routes of the file at path, of
	// those read, see flightplan.Route.Number, that are never chosen by
	// the aircraft's position, see choose: SimBrief's alternate, as the
	// import wrote it, its start and end where they were. Nil for none.
	Withheld func(path string, routes []flightplan.Route) []int
	// Named is the name of the routes of the file at path, "" for its
	// file's name, without its extension: SimBrief's import's, of its
	// plan's airports. Nil for none.
	Named func(path string) string
	// SimBriefOpened is called as SimBrief's dispatch page opened, for
	// the tray or the EFB app, with the departure and the destination it
	// was given, ICAO codes, "" for none, and EFBFlight as the EFB app
	// asks first in a flight, see efbStarted: the SimBrief import then
	// looks for a new plan more often, and leaves one made of that route
	// in SimBrief. Imported is the SimBrief plan it last imported by
	// itself, or left in SimBrief, nil for none, which each answer
	// carries for the EFB app, see route.Route.SimBriefImported. Each nil
	// for none.
	SimBriefOpened func(departure, destination string)
	EFBFlight      func()
	Imported       func() *route.Imported
	// SimBriefPounds is whether the pilot's latest SimBrief plan, the
	// one fetched last, gives its weights in pounds: SimBrief's dispatch
	// page then gets the route's fuel and baggage in pounds, else in kg,
	// see forms.Plan.SimBrief. Nil for kg.
	SimBriefPounds func() bool
	// SimBriefAirframes are the pilot's SimBrief airframes known for a
	// registration, SkyDemon's as the route has it, as their latest
	// SimBrief plans of it had them, newest first, none for none:
	// SimBrief's dispatch page then names the one of the aircraft's type
	// by its Internal ID, else by SimBrief's type, see
	// forms.Plan.SimBrief. Nil for none.
	SimBriefAirframes func(registration string) []forms.SimBriefAirframe
	// Notices are what the EFB app is to show, see route.Route.Notices,
	// those it showed, up to the ID seen, see SeenParam, done: each of
	// its answers, with a route or without, also while SkyDemon routes
	// are off, carries them. Nil for none.
	Notices func(seen int64) []route.Notice
	// Setup keeps whether the cockpit set-up is on, which the answers to
	// the plugins tell and the EFB app's POST to SetupPath changes:
	// without, it is on, and the POST is refused.
	Setup Setup
	// Weather takes the sim's METARs the EFB app's POST to WeatherPath
	// hands over, for GDL90, while it wants them, which each answer tells
	// it, see route.Route.GDL90Weather, also while SkyDemon routes are
	// off: without, it is never told to, and the POST is refused.
	Weather Weather
	// FIS is the FIS at lat, lon, an airport's, of code icao, "" for
	// none, that a GET of FISPath asks for: within ctx, with what it asks
	// run with app, the context Serve serves with, to its end, also once
	// ctx is done; an error tells why there is none, which the answer
	// tells, see FISAnswer. Without, there is none, as SkyDemonConnect
	// has with SkyDemon routes off.
	FIS func(app, ctx context.Context, lat, lon float64, icao string) (FISAnswer, error)
	// Off: SkyDemon routes are off in SkyDemonConnect. Each request of
	// the plugins, checked as any, gets RoutesOffReason, see serveOff,
	// with whether the cockpit set-up is on, the notices, the sim's
	// flight, whether its METARs are wanted and the version, and nothing
	// else is served but the POST to WeatherPath and the GET of FISPath,
	// with FIS, if any: Dir and the other funcs go unused, and Setup is
	// only told. OffReason, unless "", is told in RoutesOffReason's
	// place, e.g. that the Routes folder can't be found.
	Off       bool
	OffReason string
}

// RoutesOffReason is why the plugins get no route while SkyDemon routes
// are off, see Config.Off: they say it after "SkyDemonConnect: ".
const RoutesOffReason = "SkyDemon routes are off: tick them in its tray's Settings"

// Server serves the newest route of a folder.
type Server struct {
	log *log.Logger
	dir string
	// aircraftDir is SkyDemon's folder of aircraft, see flightplan.AircraftFolder,
	// for a route that only refers to its aircraft.
	aircraftDir string
	// host is the address requests must name: Addr, or where Serve
	// listens, and app the context Serve serves with, nil before. Set
	// before serving, read only after.
	host string
	app  context.Context //nolint:containedctx // Serve's, for what outlives an answer
	// plugin, updating, refused, token, defaultDir, airports, open, flight,
	// aircraft, importer, answer, withheld, named, setup, off,
	// simbriefOpened, efbFlight and imported are Config's, fixed;
	// offReason is Config.OffReason, RoutesOffReason for "".
	off        bool
	offReason  string
	plugin     string
	updating   func() bool
	refused    func() bool
	token      string
	defaultDir bool
	airports   func() []position.Airport
	open       func(string) error
	flight     func() (position.Flight, bool)
	aircraft   AircraftMaker
	importer   Importer
	answer     Answerer
	withheld   func(path string, routes []flightplan.Route) []int
	named      func(path string) string
	setup      Setup
	// weather is Config's, fixed; weatherPosts limits how often it takes
	// METARs, and weatherInvalid how often those refused are logged.
	weather        Weather
	weatherPosts   limiter
	weatherInvalid pacedLog
	// fis is Config's, fixed.
	fis func(app, ctx context.Context, lat, lon float64, icao string) (FISAnswer, error)
	// Config's SimBriefOpened, EFBFlight, Imported, SimBriefPounds,
	// SimBriefAirframes, Notices, SimFlight and Version.
	simbriefOpened func(departure, destination string)
	efbFlight      func()
	simbriefPounds func() bool
	airframesOf    func(registration string) []forms.SimBriefAirframe
	imported       func() *route.Imported
	notices        func(seen int64) []route.Notice
	simFlightOf    func() int
	version        string
	// writeTimeout is Serve's, see the constant, and readBody how long
	// the aircraft's body may take, see readBodyFor; shorter in tests.
	writeTimeout time.Duration
	readBody     time.Duration
	// makes limits the profiles aircraft makes, imports the imports
	// importer runs, answers the answers answer takes, and setups how
	// often the switch of the cockpit set-up is turned.
	makes   makeLimiter
	imports limiter
	answers limiter
	setups  limiter
	// known is Config's KnownAirports, fixed.
	known func() []position.Airport
	// stopping is set once Serve is told to stop: no form opens after it.
	// serving is set while Serve serves, see Status.
	stopping, serving atomic.Bool
	// cache is cacheFor, shorter in tests, and statusLook is set while a
	// look Status started runs.
	cache      time.Duration
	statusLook atomic.Bool
	// once logs what is logged once, and forms limits how often the forms
	// open; each has a lock of its own.
	once  logOnce
	forms formLimiter
	// efbSeen is the EFB app's flight it asked in last, see efbStarted.
	efbSeen efbSeen
	// looks runs the looks for the newest route, see look, and ahead are
	// the files they found dated ahead of the PC's clock, kept in
	// aheadFile, Config's, by now, time.Now or a test's, which only the
	// look running uses.
	looks     looks
	ahead     ahead
	aheadFile string
	now       func() time.Time

	mu sync.Mutex
	// src is the route file read and the route of it served.
	src source
	// avionicsAt is when the route plugin asked last, and avionics from
	// which avionics, as G1000Header names them; failed is the route it
	// said then it failed to load for good, "" for none, and done what
	// its cockpit set-up did, see setupDone, "" for nothing yet, and
	// state what it does, see SetupStateParam, "" while done says it.
	avionicsAt time.Time
	avionics   string
	failed     string
	done       string
	state      string
	// namings are NameRoutes', one for each of Config's Namers, in their
	// order, fixed but for what each holds, and locals Config's Locals,
	// fixed, with localState the state of what they named the route read
	// by, see localNow.
	namings    []*naming
	locals     []LocalNamer
	localState string
	// missed is the ID of the route whose points left without a name
	// were logged, see missesLocked.
	missed string
}

// shown is a route the plugins get, nil for none, and why there is none,
// with the ID of the route it follows, see route.Route.Follows, and, for
// the EFB, what the route plugin's cockpit set-up did or does, see
// route.Route.CockpitSetupDone and CockpitSetupState.
type shown struct {
	route      *loaded
	reason     string
	follows    string
	setupDone  string
	setupState string
}

// New returns a Server of cfg.
func New(cfg *Config) *Server {
	s := &Server{
		log:            cfg.Log,
		dir:            cfg.Dir,
		aircraftDir:    flightplan.AircraftFolder(cfg.Dir),
		host:           Addr,
		plugin:         cfg.Plugin,
		updating:       cfg.Updating,
		refused:        cfg.Refused,
		token:          cfg.Token,
		defaultDir:     cfg.DefaultFolder,
		airports:       cfg.Airports,
		known:          cfg.KnownAirports,
		open:           cfg.Open,
		flight:         cfg.Flight,
		aircraft:       cfg.Aircraft,
		importer:       cfg.Importer,
		answer:         cfg.Answer,
		withheld:       cfg.Withheld,
		named:          cfg.Named,
		setup:          cfg.Setup,
		weather:        cfg.Weather,
		fis:            cfg.FIS,
		off:            cfg.Off,
		offReason:      cmp.Or(cfg.OffReason, RoutesOffReason),
		simbriefOpened: cfg.SimBriefOpened,
		efbFlight:      cfg.EFBFlight,
		imported:       cfg.Imported,
		simbriefPounds: cfg.SimBriefPounds,
		airframesOf:    cfg.SimBriefAirframes,
		notices:        cfg.Notices,
		simFlightOf:    cfg.SimFlight,
		version:        cfg.Version,
		writeTimeout:   writeTimeout,
		readBody:       readBodyFor,
		cache:          cacheFor,
		once:           newLogOnce(),
		forms:          formLimiter{opened: map[form]openState{}},
		now:            time.Now,
		aheadFile:      cfg.AheadFile,
	}

	s.ahead.files = s.readAhead(cfg.AheadFile)

	for _, namer := range cfg.Namers {
		if namer != nil {
			s.namings = append(s.namings, &naming{namer: namer, toName: make(chan toName, 1)})
		}
	}

	for _, local := range cfg.Locals {
		if local != nil {
			s.locals = append(s.locals, local)
		}
	}

	return s
}

// Listen listens on addr for Serve. On Windows, a listener on 127.0.0.1
// keeps other users' programs from listening there too, also with
// SO_REUSEADDR; SO_EXCLUSIVEADDRUSE, which would keep the port from this
// copy's next start until connections the one before accepted are gone,
// isn't needed.
func Listen(ctx context.Context, addr string) (net.Listener, error) {
	lc := net.ListenConfig{}

	listener, err := lc.Listen(ctx, "tcp", addr)
	if err != nil {
		return nil, fmt.Errorf("listen on %s: %w", addr, err)
	}

	return listener, nil
}

// Serve serves on listener, e.g. one on 127.0.0.1:0 in tests, until ctx
// is done, and returns once the answers being given are done, for up to
// shutdownFor; then their connections are closed; and once the look for
// the newest route running ended, see waitLooks, waited for alongside,
// within the same shutdownFor. No form opens once ctx is done, so that
// none opens after the app said goodbye, or while an update replaces its
// files. One that failed, e.g. as the listener did, may be called again,
// on a new listener. On Windows the processes of other sessions than
// this one's are refused, see sessionListener.
func (s *Server) Serve(ctx context.Context, listener net.Listener) error {
	s.host, s.app = listener.Addr().String(), ctx
	listener = ownSession(listener, s.log)

	srv := s.httpServer()
	served := make(chan struct{})

	var wg sync.WaitGroup

	// Also should Serve fail, e.g. as the listener does: the answers being
	// given are waited for then too, but the forms stay, e.g. for the
	// tray, while it may serve again.
	wg.Go(func() {
		select {
		case <-ctx.Done():
			s.Stop()
		case <-served:
		}

		shutdown(context.WithoutCancel(ctx), srv)
	})

	// Whether the EFB app stopped asking, see checkEFB, until Serve
	// stops.
	wg.Go(func() {
		tick := time.NewTicker(efbCheckEvery)
		defer tick.Stop()

		for {
			select {
			case <-ctx.Done():
				return
			case <-served:
				return
			case now := <-tick.C:
				s.checkEFB(now)
			}
		}
	})

	s.serving.Store(true)

	err := srv.Serve(listener)

	s.serving.Store(false)

	// Serve returns at once as Shutdown starts, which waits for the
	// answers.
	close(served)
	wg.Go(func() { s.waitLooks(shutdownFor) })
	wg.Wait()

	if err != nil && !errors.Is(err, http.ErrServerClosed) {
		return fmt.Errorf("serve: %w", err)
	}

	return nil
}

// Stop lets no more forms open, see OpenVATSIM, as Serve does once ctx is
// done: also for a server that never served, e.g. as the port was taken,
// which the tray still asks.
func (s *Server) Stop() { s.stopping.Store(true) }

// shutdownFor is how long Serve waits for the answers being given as it
// stops, e.g. to the EFB's request to open a form while the browser
// starts: well within the app's wait for the routes at its end.
const shutdownFor = 3 * time.Second

// shutdown stops srv, waiting for its answers for up to shutdownFor, then
// closing their connections; ctx is for its values, not done.
func shutdown(ctx context.Context, srv *http.Server) {
	ctx, cancel := context.WithTimeout(ctx, shutdownFor)
	defer cancel()

	if srv.Shutdown(ctx) != nil {
		_ = srv.Close()
	}
}

// ServeHTTP answers GET /route with the newest route, 404 without one,
// see notFound, GET /fis with a FIS, see FISPath, and POST /vatsim,
// /simbrief, /aircraft, /simbrief-import, /simbrief-answer,
// /cockpit-setup and /weather, see FileHeader; 403 to a web page: see
// accept. A request with a body, which none has but the POSTs to
// /aircraft and /weather, gets 400. While SkyDemon routes are off, each
// but /weather and /fis, which aren't of the routes, gets
// RoutesOffReason instead, see Config.Off.
// Each answer to a request of the sim's with a nonce carries
// ProofHeader, but a refusal: see proving and send.
func (s *Server) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	// The server has no read timeout, which would cut /vatsim's answer
	// short: a body declared but never sent would hold the connection
	// until shutdown, as the server reads what is left of a body after the
	// answer. The read deadline passed ends that read at once, and the
	// connection is closed. A ResponseRecorder has no deadline to set.
	switch {
	case postsBody(r):
		// The only requests with a body: readBodyFor to send it, also
		// when refused unread.
		_ = http.NewResponseController(w).SetReadDeadline(time.Now().Add(s.readBody))
	case r.ContentLength != 0:
		_ = http.NewResponseController(w).SetReadDeadline(time.Now())

		w.Header().Set("Connection", "close")
		http.Error(w, "no body expected", http.StatusBadRequest)

		return
	}

	if !s.proving(r) {
		s.serve(w, r)

		return
	}

	p := &prover{ResponseWriter: w}
	s.serve(p, r)
	s.send(p, r)
}

// notFound answers that there is no route, with why as JSON, e.g.
// {"reason":"can't read the route saved last, …"}: "" for none saved yet.
// The plugins say it once, after "SkyDemonConnect: ". It tells whether
// the cockpit set-up is on, setup, as each answer does, and, for the
// EFB, what the route plugin's set-up did, done, or does, state, the
// SimBrief plan imported by itself, imported, nil for none, the notices,
// the sim's flight, see simFlight, whether the sim's METARs are wanted,
// see weatherSet, and SkyDemonConnect's version, as one with a route
// does, see route.Route.
func (s *Server) notFound(
	w http.ResponseWriter,
	reason string,
	setup bool,
	done, state string,
	imported *route.Imported,
	notices []route.Notice,
) {
	s.sendJSON(w, http.StatusNotFound, struct {
		Reason            string          `json:"reason"`
		CockpitSetup      bool            `json:"cockpitSetup"`
		CockpitSetupDone  string          `json:"cockpitSetupDone,omitempty"`
		CockpitSetupState string          `json:"cockpitSetupState,omitempty"`
		SimBriefImported  *route.Imported `json:"simbriefImported,omitempty"`
		Notices           []route.Notice  `json:"notices,omitempty"`
		SimFlight         int             `json:"simFlight,omitempty"`
		GDL90Weather      int             `json:"gdl90Weather,omitempty"`
		Version           string          `json:"version,omitempty"`
	}{
		reason, setup, done, state, imported, notices, s.simFlight(),
		s.weatherSet(), s.version,
	}, "send")
}

// simFlight is the flight the sim runs, by Config's SimFlight, see
// route.Route.SimFlight: 0 without.
func (s *Server) simFlight() int {
	if s.simFlightOf == nil {
		return 0
	}

	return s.simFlightOf()
}

// sendJSON answers v as JSON, with status. One that can't be sent, e.g.
// as the connection broke, is logged, after what, e.g. "aircraft: send".
func (s *Server) sendJSON(w http.ResponseWriter, status int, v any, what string) {
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.WriteHeader(status)

	err := json.NewEncoder(w).Encode(v)
	if err != nil {
		s.log.Printf("route: %s: %v", what, err)
	}
}

// noWriteTimeout lifts the write timeout of the answer w gives, see
// writeTimeout, for one that may take a while. A ResponseRecorder has
// none to lift.
func noWriteTimeout(w http.ResponseWriter) {
	_ = http.NewResponseController(w).SetWriteDeadline(time.Time{})
}

// serve answers r, see ServeHTTP, but one with a body.
func (s *Server) serve(w http.ResponseWriter, r *http.Request) {
	if !s.accept(w, r) {
		return
	}

	w.Header().Set("Cache-Control", "no-store")

	query := r.URL.Query()

	if s.plugin != "" {
		w.Header().Set(PluginHeader, s.pluginHeader(query.Get(PluginParam)))
	}

	if s.off {
		s.serveOff(w, query, r.Header.Get("Origin"))

		return
	}

	// Only the plugin sends its ID, from the sim's origin: a browser or
	// curl isn't the G1000. A web page's request without an origin, as an
	// image's, would pass for it otherwise; the plugin's carries one, as
	// it reads the answer.
	var (
		got     shown
		notices []route.Notice
	)

	if query.Has(PluginParam) && simOrigin(r.Header.Get("Origin")) {
		got = s.forPlugin(w, query, r.Header.Get("Origin"))
		notices = s.noticesFor(query)
	} else {
		got = s.cachedRoute()
	}

	if got.route == nil {
		// Before the first look ended, why, so that the plugins wait for
		// it rather than take it for none saved yet.
		s.notFound(w, cmp.Or(got.reason, s.firstLookReason()), s.setupOn(), got.setupDone,
			got.setupState, s.importedNow(), notices)

		return
	}

	kept, airports := s.withKept(got.route), s.knownAirports()
	out := kept.Route
	out.Airports = airportsAt(out.Points, airports)
	out.Alternates = alternatesAt(kept.alternate, airports)
	out.Follows = got.follows
	out.CockpitSetup = s.setupOn()
	out.CockpitSetupDone = got.setupDone
	out.CockpitSetupState = got.setupState
	out.SimBriefImported = s.importedNow()
	out.Notices = notices
	out.SimFlight = s.simFlight()
	out.GDL90Weather = s.weatherSet()
	out.Version = s.version

	s.sendJSON(w, http.StatusOK, &out, "send")
}

// serveOff answers a request for the route, of query, from origin, while
// SkyDemon routes are off, see Config.Off: no route, with
// RoutesOffReason, which the plugins show, and the EFB app's notices. A
// client's first request from the sim's origin is logged, what the EFB
// app tells of itself and what a cockpit set-up logged, as with the
// routes on, see logEFB and logNotes: the plugins drop their notes at
// any answer. A web page's, e.g. an image's without an origin, would
// take the plugin's place in the log otherwise.
func (s *Server) serveOff(w http.ResponseWriter, query url.Values, origin string) {
	var notices []route.Notice

	if query.Has(PluginParam) && simOrigin(origin) {
		notices = s.noticesFor(query)

		client := clientOf(query.Get(ClientParam))
		if s.once.askedFirst(client) {
			s.log.Printf("route: %s asked for the first time; told that SkyDemon routes "+
				"are off", client)
		}

		if client == clientEFB {
			s.logEFB(query)
		}

		s.logNotes(client, query.Get(NotesParam))
	}

	s.notFound(w, s.offReason, s.setupOn(), "", "", nil, notices)
}

// httpServer is the server Serve serves with. net/http's own errors,
// e.g. a handler's panic or a failed accept, whose lines start with
// "http: ", go to the log: the GUI build has no stderr, where they would
// go else.
func (s *Server) httpServer() *http.Server {
	return &http.Server{
		Handler:           s,
		ReadHeaderTimeout: readHeaderTimeout,
		MaxHeaderBytes:    maxHeaderBytes,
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
// e.g. a POST to /vatsim or a GET of FISPath.
func (s *Server) accept(w http.ResponseWriter, r *http.Request) bool {
	// A web page that makes the browser ask a name that points to
	// 127.0.0.1, e.g. by DNS rebinding, gets nothing: the Host header
	// gives it away. One that asks 127.0.0.1 itself passes here: what
	// keeps it out is the Origin check below, the header a form's POST
	// needs, see fileOnly, and the answers it can't read cross-origin.
	if r.Host != s.host {
		http.Error(w, "forbidden", http.StatusForbidden)

		return false
	}

	switch {
	case r.URL.Path == FISPath:
		s.serveFIS(w, r)

		return false
	case r.URL.Path != RoutePath || r.Method != http.MethodGet:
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
		w.Header().Set("Access-Control-Expose-Headers",
			PluginHeader+", "+G1000Header+", "+ProofHeader+", Content-Length")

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
	if s.once.refusedFirst(origin) {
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
// id, "" for none: the plugin's ID, or, to another plugin than the one
// installed, PluginRefused while an update is refused, else
// PluginUpdating while one waits.
func (s *Server) pluginHeader(id string) string {
	switch {
	case id == s.plugin:
		return s.plugin
	case s.refused != nil && s.refused():
		return PluginRefused
	case s.updating != nil && s.updating():
		return PluginUpdating
	}

	return s.plugin
}

// forPlugin is the route for a plugin's request of query, from origin,
// see fromPlugin, and sets G1000Header for the EFB while the avionics
// load the routes, but for a route they failed to load, which the EFB
// app may send, with what their cockpit set-up did meanwhile. What the
// EFB app tells of itself is logged, see logEFB.
func (s *Server) forPlugin(w http.ResponseWriter, query url.Values, origin string) shown {
	client := clientOf(query.Get(ClientParam))

	avionics, failed, set := s.fromPlugin(client, query.Get(PluginParam),
		query.Get(FailedParam), told{
			done:  query.Get(SetupDoneParam),
			state: query.Get(SetupStateParam),
		}, origin)

	if client == clientEFB {
		s.logEFB(query)
	}

	s.logFreqs(client, query.Get(FreqsParam))
	s.logNotes(client, query.Get(NotesParam))

	got := s.current(client)
	s.logAnswer(client, got)

	if avionics != "" && (got.route == nil || got.route.ID != failed) {
		w.Header().Set(G1000Header, avionics)

		got.setupDone = set.done
		got.setupState = set.state
	}

	return got
}

// logFreqs logs the departure's frequencies in the sim, text, as the
// cockpit set-up of client looked them up, see FreqsParam, as they
// change, see logOnce.changed: what the set-up picks the radios'
// frequencies from. The EFB app's and the route plugin's each.
func (s *Server) logFreqs(client, text string) {
	text = lineOf(text, MaxFreqs)

	told := &s.once.pluginFreqs
	if client == clientEFB {
		told = &s.once.efbFreqs
	}

	logIt, until := s.once.changed(told, text, time.Now())
	if logIt {
		s.log.Printf("route: %s's cockpit set-up: %s", client, text)
	}

	s.logCapped("the departure's frequencies "+client+" read", until)
}

// logNotes logs each line of text, what client's cockpit set-up logged
// of how it set the cockpit, see NotesParam, on its own, of the first
// maxNoteLines within setupLogWindow, e.g. "route: the G1000's cockpit
// set-up: ALT 700 stepped by K:AP_ALT_VAR_SET_ENGLISH: 11 x, ALT now
// 4500", and once that those past them aren't.
func (s *Server) logNotes(client, text string) {
	for line := range strings.SplitSeq(cleanText(text, MaxNotes), "\n") {
		line = strings.TrimSpace(line)
		if line == "" {
			continue
		}

		logIt, until := s.once.noteTaken(client, time.Now(), maxNoteLines)
		if logIt {
			s.log.Printf("route: %s's cockpit set-up: %s", client, line)
		}

		if !until.IsZero() {
			s.log.Printf("route: %s's cockpit set-up logged %d lines within an hour: "+
				"not logged again until %s", client, maxNoteLines, until.Format("15:04:05"))
		}
	}
}

// maxAnswerChanges is how often a plugin's answer is logged at most
// within setupLogWindow as it changes from a route to none or back, see
// logAnswer.
const maxAnswerChanges = 40

// logAnswer logs that client gets got, a route or none, as that changes
// from the one to the other, with why there is none, see
// logOnce.answerChanged: a route waiting at its start, e.g. for the
// cockpit set-up, goes as there is none.
func (s *Server) logAnswer(client string, got shown) {
	none := ""
	if got.route == nil {
		none = cmp.Or(got.reason, s.noRouteYet())
	}

	if !s.once.answerChanged(client, none, time.Now(), maxAnswerChanges) {
		return
	}

	if none != "" {
		s.log.Printf("route: no route for %s: %s", client, none)

		return
	}

	s.log.Printf("route: %q for %s again", got.route.Title(), client)
}

// firstLookReason is noRouteYet while the first look for a route hasn't
// ended, "" after, as the plugins take a 404 without a reason for none
// saved yet.
func (s *Server) firstLookReason() string {
	s.looks.mu.Lock()
	defer s.looks.mu.Unlock()

	if !s.looks.looked {
		return firstLookText
	}

	return ""
}

// firstLookText is noRouteYet's while the first look hasn't ended.
const firstLookText = "SkyDemon's routes are still being read"

// noRouteYet is why there is no route without a reason for the plugins:
// the first look for one hasn't ended yet, see firstLookFor, or none was
// saved yet.
func (s *Server) noRouteYet() string {
	s.looks.mu.Lock()
	defer s.looks.mu.Unlock()

	if !s.looks.looked {
		return firstLookText
	}

	return "none saved yet"
}

// told is what a route plugin's cockpit set-up did, done, or does, state,
// see SetupDoneParam and SetupStateParam.
type told struct {
	done, state string
}

// fromPlugin logs a client's first request, with its origin, which tells
// what the sim sends, and, once, that MSFS runs another plugin than the
// one installed. It notes when the route plugin asks, in which avionics,
// the route it failed to load for good, failed, logged as it changes,
// and what its cockpit set-up did or does, set. For the EFB, it returns
// G1000Header's value for the avionics that ask for routes, "" for none,
// the route they failed to load and what their set-up did or does.
func (s *Server) fromPlugin(
	client, id, failed string,
	set told,
	origin string,
) (string, string, told) {
	if s.once.askedFirst(client) {
		s.log.Printf("route: %s asked for the first time, from origin %q", client, origin)
	}

	s.mu.Lock()
	defer s.mu.Unlock()

	now := time.Now()
	avionics, failedID := "", ""

	var setTold told

	if name := avionicsName(client); name != "" {
		s.avionicsAskedLocked(client, name, failed,
			told{done: setupDone(set.done), state: setupDone(set.state)}, now)
	} else if !s.avionicsAt.IsZero() && now.Sub(s.avionicsAt) < G1000Fresh {
		avionics = s.avionics
		failedID = s.failed
		setTold = told{done: s.done, state: s.state}
	}

	// Without an ID, e.g. with a linked package, there is nothing to tell.
	if s.plugin != "" && id != s.plugin && s.once.otherPluginFirst() {
		s.logOtherPlugin(id)
	}

	return avionics, failedID, setTold
}

// setAgainHead starts the first line of what a route plugin's cockpit
// set-up did once it set again what the route, saved again in SkyDemon,
// changed: see the plugin's CockpitSetup.again.
const setAgainHead = "Cockpit set again"

// setAgain reports whether done, what a route plugin's cockpit set-up
// did, is a set again, not before, what it did before, read again: its
// first line, the MFD's, starts with setAgainHead and differs.
func setAgain(done, before string) bool {
	head, _, _ := strings.Cut(done, "\n")
	was, _, _ := strings.Cut(before, "\n")

	return strings.HasPrefix(head, setAgainHead) && head != was
}

// arrivalHead starts the line a route plugin's cockpit set-up adds last
// to what it did as it presets the COM radios' standby for the arrival:
// see the plugin's CockpitSetup.arrive.
const arrivalHead = "Arrival "

// arrived is the line done, what a route plugin's cockpit set-up did,
// has of its arrival presets, see arrivalHead, where that alone changed
// of before, what it did before, also in place of one before it: "" for
// none.
func arrived(done, before string) string {
	rest, line := lastLine(done)
	if before == "" || !strings.HasPrefix(line, arrivalHead) {
		return ""
	}

	was, wasLine := lastLine(before)
	if !strings.HasPrefix(wasLine, arrivalHead) {
		was = before
	}

	if rest != was {
		return ""
	}

	return line
}

// lastLine is text cut before its last line, and that line.
func lastLine(text string) (string, string) {
	before, line, found := strings.CutLast(text, "\n")
	if !found {
		return "", text
	}

	return before, line
}

// logOtherPlugin logs that MSFS runs the plugin of ID id, another than
// the one installed, and what loads that one: see pluginHeader.
func (s *Server) logOtherPlugin(id string) {
	switch s.pluginHeader(id) {
	case PluginRefused:
		s.log.Printf("route: MSFS runs an older plugin, which SkyDemonConnect " +
			"run as administrator doesn't update: see the tray")
	case PluginUpdating:
		s.log.Printf("route: MSFS runs an older plugin, which is updated once " +
			"MSFS has closed; MSFS loads the new one at its next start")
	default:
		s.log.Printf("route: MSFS runs another plugin than the one installed; " +
			"restart MSFS to load it")
	}
}

// avionicsAskedLocked notes that the route plugin of client asked at now,
// in the avionics G1000Header names name, saying that it failed to load
// the route of ID failed for good, "" for none, logged as it changes, and
// what its cockpit set-up did, set.done, "" for nothing yet, or does,
// set.state, e.g. that it waits for the avionics' power, each logged as
// it changes, see logOnce.changed: what it did changed without a request
// without it between, as its set-up read its values again, as checked
// again, as set again, see setAgain, or as the arrival presets, see
// arrived. Call it with s.mu held.
func (s *Server) avionicsAskedLocked(client, name, failed string, set told, now time.Time) {
	if failed != "" && failed != s.failed {
		s.log.Printf("route: %s failed to load the route; the EFB app may send it", client)
	}

	before := s.once.lastOf(&s.once.pluginDone)

	logIt, until := s.once.changed(&s.once.pluginDone, set.done, now)
	if logIt {
		s.logPluginDone(client, set.done, before)
	}

	s.logCapped("what "+client+" set up", until)

	logIt, until = s.once.changed(&s.once.pluginSetup, set.state, now)
	if logIt {
		s.log.Printf("route: %s's cockpit set-up: %s", client, oneLine(set.state))
	}

	s.logCapped(client+"'s cockpit set-up", until)

	s.avionicsAt = now
	s.avionics = name
	s.failed = failed
	s.done = set.done
	s.state = set.state
}

// logPluginDone logs done, what the route plugin of client's cockpit
// set-up did, changed of before, what it did before, "" for nothing: as
// the arrival presets, see arrived, as set again, see setAgain, as
// checked again, its values read again, else as set up.
func (s *Server) logPluginDone(client, done, before string) {
	switch {
	case arrived(done, before) != "":
		s.log.Printf("route: %s preset the COM radios' standby for the arrival: %s",
			client, arrived(done, before))
	case setAgain(done, before):
		s.log.Printf("route: %s set the cockpit again, as the route changed in SkyDemon: %s",
			client, oneLine(done))
	case before != "":
		s.log.Printf("route: %s's cockpit set-up, checked again: %s", client, oneLine(done))
	default:
		s.log.Printf("route: %s set up the cockpit; the EFB app shows what it did: %s",
			client, oneLine(done))
	}
}

// current is the newest route for a client, nil without one, and why
// not, see reasonFor, and logs what changed.
func (s *Server) current(client string) shown {
	s.look()

	s.mu.Lock()
	defer s.mu.Unlock()

	got := s.src.shown()
	if got.route != nil && s.once.servedFirst(client, got.route.ID) {
		s.log.Printf("route: %q, %d points, for %s",
			got.route.Title(), len(got.route.Points), client)
	}

	return got
}

// cachedRoute is the route looked up last, nil without one, and why not,
// unless that was more than cacheFor ago: looked up again then.
func (s *Server) cachedRoute() shown {
	s.mu.Lock()
	due := s.src.lookedAt.IsZero() || time.Since(s.src.lookedAt) >= s.cache
	s.mu.Unlock()

	if due {
		s.look()
	}

	s.mu.Lock()
	defer s.mu.Unlock()

	return s.src.shown()
}

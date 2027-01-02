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
	"math"
	"net"
	"net/http"
	"net/url"
	"slices"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/flightplan"
	"github.com/saschagrunert/skydemon-connect/internal/forms"
	"github.com/saschagrunert/skydemon-connect/internal/position"
	"github.com/saschagrunert/skydemon-connect/internal/route"
	"github.com/saschagrunert/skydemon-connect/internal/routeserver/formopen"
	"github.com/saschagrunert/skydemon-connect/internal/routeserver/pace"
	"github.com/saschagrunert/skydemon-connect/internal/routeserver/weatherpost"
	"github.com/saschagrunert/skydemon-connect/internal/simbrief"
)

// Addr is where the plugin asks: the loopback only, never the network.
const Addr = "127.0.0.1:49080"

const (
	readHeaderTimeout = 5 * time.Second
	// maxHeaderBytes bounds a request's line and headers: the plugins'
	// are some 67 KB at most, their texts, of MaxSetupDone, once for what is
	// set and once for its state, MaxBugSet, MaxFreqs, MaxNotes, MaxPlan,
	// MaxProcedures, MaxRouteText, maxFailedWhy, MaxLeg and MaxGPSIdent
	// bytes, percent-encoded, three bytes each, with room for the sim's
	// headers. A larger one gets net/http's 431, as not answered,
	// and the plugin keeps its notes; net/http's 1 MB would only let a
	// program hold more.
	maxHeaderBytes = 80 << 10
	// idleTimeout closes a kept-alive connection the plugins left: they
	// ask every few seconds, and the sim's browser engine keeps few.
	idleTimeout = 60 * time.Second
	// writeTimeout bounds a whole answer to /route. One to /vatsim or
	// /simbrief has none, see noWriteTimeout: it waits while the browser
	// starts, which may take long on a busy PC, also with the sim
	// running; see formopen.OpeningFor.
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
// ClientG3X, and the EFB app's POST to VATSIMPath, SimBriefPath and
// ChartsPath. The route plugin's carry FailedParam, the ID of a route it failed to load
// for good, which the EFB app may then send, with why, FailedWhyParam,
// TooManyParam, the ID of a route of too many points for the avionics,
// which the EFB app doesn't send, SetupDoneParam, SetupStateParam,
// BugSetParam, PlanParam, ProceduresParam and RouteStateParam: see
// fromPlugin. Both carry FreqsParam and NotesParam, for the log: see logFreqs
// and logNotes, and HoldsParam, the ID of the route they hold, see
// source.adopt. The EFB app's carry SetupDoneParam too, FlightParam, LegParam, GPSPrevParam and
// GPSNextParam, for the log: see logEFB; and SeenParam, see Config.Notices.
// The scripts have them as text: a test checks that they match.
const (
	RoutePath      = "/route"
	VATSIMPath     = "/vatsim"
	SimBriefPath   = "/simbrief"
	ChartsPath     = "/charts"
	PluginParam    = "plugin"
	ClientParam    = "client"
	FailedParam    = "failed"
	FailedWhyParam = "failedWhy"
	TooManyParam   = "tooMany"
	HoldsParam     = "holds"
	ClientEFB      = "efb"
	ClientG3000    = "g3000"
	ClientG3X      = "g3x"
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
	// for, Measured keeps the cruise its POST to MeasuredPath hands over
	// for them, MeasuredBefore tells its GET there what was kept, Importer
	// imports the SimBrief plans its POST to ImportPath asks for, Answer
	// answers their questions its POST to AnswerPath answers, and OpenPlan
	// opens the plan imported last in SkyDemon, for its POST to OpenPath, nil
	// for none.
	Aircraft       AircraftMaker
	Measured       MeasuredKeeper
	MeasuredBefore MeasuredTeller
	Importer       Importer
	Answer         Answerer
	OpenPlan       Importer
	// Distances keeps the pilot's own takeoff and landing distances, for the
	// EFB app's POST to DistancesPath, nil for none, which it then doesn't
	// answer.
	Distances OwnDistances
	// Flight tells which route of a file of several the aircraft flies,
	// by where the sim's aircraft is, with whether there is a flight: see
	// choose and source.first. Without, the first is served.
	Flight func() (position.Flight, bool)
	// SimFlight is the flight the sim runs, see route.Route.SimFlight,
	// which each answer tells, also while SkyDemon routes are off.
	// Without, none.
	SimFlight func() int
	// Takeoff is the takeoff of the flight in the air, and whether it is
	// known, see feed.Feed.Takeoff and route.Told.Takeoff, which each answer
	// to the EFB app tells. Without, none.
	Takeoff func() (position.Takeoff, bool)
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
	// Open opens a URL in the PC's browser, for OpenVATSIMRoute and
	// OpenSimBriefRoute to open their forms through, of the newest route
	// with its aerodromes among Airports, the sim's: without Open, none
	// opens.
	Airports func() []position.Airport
	Open     func(string) error
	// KnownAirports are Airports as far as known now, without waiting,
	// e.g. for a file of them to be read, for Status, which never waits;
	// nil for Airports, which then mustn't wait.
	KnownAirports func() []position.Airport
	// AheadFile keeps the route files dated ahead of the PC's clock
	// across starts, see ahead: "" for none.
	AheadFile string
	// SimBriefRecord is the file recording the imports' airports, see
	// simbrief.EndCodes. Empty without one.
	SimBriefRecord string
	// SimBriefOver is the name of the SimBrief plan imported into the file
	// at path over which SkyDemon saved a route of before, "" for none,
	// see simbriefimport.Import.SavedOver; nil for never.
	SimBriefOver func(path string) string
	// SimBriefPlanned gives the SID and the STAR of the SimBrief plan
	// imported into the file at path for a route of it, none for one that
	// isn't the plan's flight, see simbriefimport.Import.Planned; nil for
	// never.
	SimBriefPlanned func(path string) func(r *flightplan.Route) simbrief.Procedures
	// SimBriefSeated gives the SimBrief plan imported into the file at path
	// that a route of it has its people and its baggage of, nil where the
	// pilot loaded it otherwise since, and ok whether that is known, see
	// simbriefimport.Import.Seated; nil for never.
	SimBriefSeated func(path string) func(r *flightplan.Route) (plan *simbrief.Plan, ok bool)
	// SimBriefPounds is whether the pilot's latest SimBrief plan, the
	// one fetched last, gives its weights in pounds: SimBrief's dispatch
	// page then gets the route's fuel and baggage in pounds, else in kg,
	// see forms.Plan.SimBrief. known is false without such a plan, as for
	// nil: see formopen.Config.SimBriefPounds.
	SimBriefPounds func() (pounds, known bool)
	// SimBriefAirframes are the pilot's SimBrief airframes known for a
	// registration, SkyDemon's as the route has it, as their latest
	// SimBrief plans of it had them, newest first, none for none:
	// SimBrief's dispatch page then names the one of the aircraft's type
	// by its Internal ID, else by SimBrief's type, see
	// forms.Plan.SimBrief. Nil for none.
	SimBriefAirframes func(registration string) []forms.SimBriefAirframe
	// SimBriefOpened is called as SimBrief's dispatch page opened, see
	// formopen.Config.SimBriefOpened.
	SimBriefOpened func(departure, destination string)
	// FirstAsked is called as a plugin, the route plugin of an avionics or
	// the EFB app, asks for the first time since the start, also while
	// SkyDemon routes are off: MSFS has loaded the plugin. Nil for none.
	FirstAsked func()
	// Notices are what the EFB app is to show, see route.Route.Notices,
	// those it showed, up to the ID seen, see SeenParam, done: each of
	// its answers, with a route or without, also while SkyDemon routes
	// are off, carries them. Nil for none.
	Notices func(seen int64) []route.Notice
	// Setup keeps whether the cockpit set-up is on, which the answers to
	// the plugins tell and the EFB app's POST to SetupPath changes:
	// without, it is on, and the POST is refused.
	Setup Setup
	// SetupLoads keeps alike whether the cockpit set-up loads the fuel and
	// payload.
	SetupLoads Setup
	// SetupNext keeps alike whether the next frequency goes on COM1's
	// standby.
	SetupNext Setup
	// SetupBug keeps alike whether the heading bug and course are set at takeoff
	// and after it.
	SetupBug Setup
	// SetupRefuel keeps alike whether the cockpit set-up loads the fuel at
	// a stop too.
	SetupRefuel Setup
	// Weather takes the sim's METARs the EFB app's POST to WeatherPath
	// hands over, for GDL90, while it wants them, which each answer tells
	// it, see route.Route.GDL90Weather, also while SkyDemon routes are
	// off: without, it is never told to, and the POST is refused.
	Weather Weather
	// Window is the window of the EFB app's page in the PC's browser,
	// which the EFB app's POST to WindowPath hands the page to while one
	// is open, which each answer tells it, see route.Route.Window, also
	// while SkyDemon routes are off: without, none is, and the POST is
	// refused.
	Window Window
	// NotConnected is what the plugins' answers tell of a SkyDemon that
	// isn't connected, see route.Route.NotConnected, also while SkyDemon
	// routes are off. Nil for nothing.
	NotConnected func() string
	// FIS is the FIS at lat, lon, an airport's, of code icao, "" for
	// none, that a GET of FISPath asks for: within ctx, with what it asks
	// run with app, the context Serve serves with, to its end, also once
	// ctx is done; an error tells why there is none, which the answer
	// tells, see FISAnswer. Without, there is none, as SkyDemonConnect
	// has with SkyDemon routes off.
	FIS func(app, ctx context.Context, lat, lon float64, icao string) (FISAnswer, error)
	// FISAloft is FIS of an aircraft in flight at lat, lon and altFt, feet
	// above the sea, with the answer's EdgeNM and LimitFt. Without, or
	// without FIS, there is none.
	FISAloft func(app, ctx context.Context, lat, lon, altFt float64) (FISAnswer, error)
	// Off: SkyDemon routes are off in SkyDemonConnect. Each request of
	// the plugins, checked as any, gets RoutesOffReason, see serveOff,
	// with whether the cockpit set-up is on, the notices, the sim's
	// flight, whether its METARs are wanted, the version, the window
	// open and that SkyDemon isn't connected, and nothing else is served
	// but the POSTs to WeatherPath and WindowPath and the GET of FISPath,
	// with FIS, if any: Dir and the other funcs go unused, and Setup is
	// only told. OffReason, unless "", is told in RoutesOffReason's
	// place, e.g. that the Routes folder can't be found.
	Off       bool
	OffReason string
}

// RoutesOffReason is why the plugins get no route while SkyDemon routes
// are off, see Config.Off: they say it after "SkyDemonConnect: ". A
// reason that begins with RoutesOffHead, also an OffReason, says to them
// that the pilot turned the routes off, see noneKind in helpers.js.
const (
	RoutesOffHead   = "SkyDemon routes are off"
	RoutesOffReason = RoutesOffHead + ": tick them in Settings and restart"
)

// Server serves the newest route of a folder.
type Server struct {
	// cfg is New's, fixed, but Log, which is log.
	cfg Config
	log *log.Logger
	// aircraftDir is SkyDemon's folder of aircraft, see flightplan.AircraftFolder,
	// for a route that only refers to its aircraft.
	aircraftDir string
	// host is the address requests must name: Addr, or where Serve
	// listens, and app the context Serve serves with, nil before. Set
	// before serving, read only after.
	host string
	app  context.Context //nolint:containedctx // Serve's, for what outlives an answer
	// offReason is Config.OffReason, RoutesOffReason for "".
	offReason string
	// weather takes the METARs for Config's Weather, nil without, and
	// fisAsks limits how many places Config's FIS is asked for.
	weather *weatherpost.Handler
	fisAsks pace.Limiter
	// window takes the EFB app's page for Config's Window, nil without.
	window http.Handler
	// fisAgain limits how often Config's FIS is asked again for a place,
	// and fisAsked are the places it was asked for in the last hour, see
	// askFIS.
	fisAgain pace.Limiter
	fisAsked fisPlaces
	// writeTimeout is Serve's, see the constant, and readBody how long
	// a request's body may take, see readBodyFor; shorter in tests.
	writeTimeout time.Duration
	readBody     time.Duration
	// makes limits the profiles Config's Aircraft makes, imports the
	// imports its Importer runs, answers the answers its Answer takes,
	// opens how often its OpenPlan opens the plan, setups how often the
	// switch of the cockpit set-up is turned, picks the EFB app's picks of
	// the route handed out, and asks what it has the route plugin do, see
	// AskPluginPath.
	makes   makeLimiter
	imports pace.Limiter
	answers pace.Limiter
	opens   pace.Limiter
	setups  pace.Limiter
	picks   pace.Limiter
	asks    pace.Limiter

	// measured limits the cruises Config's Measured keeps, and invalid
	// how often an aircraft or a cruise refused as invalid is logged.
	measured pace.Limiter
	invalid  pace.Log
	// owns limits the own distances Config's Distances keeps, and invalidSums
	// how often an ask for distances refused as invalid is logged.
	owns        pace.Limiter
	invalidSums pace.Log
	// asked are the routes the EFB app asked something of last, the newest
	// at the end, see askedRoute: guarded by mu.
	asked []*loaded
	// stopping is set once Serve is told to stop: no form opens after it.
	// serving is set while Serve serves, see Status.
	stopping, serving atomic.Bool
	// cache is cacheFor, shorter in tests, and statusLook is set while a
	// look Status started runs.
	cache      time.Duration
	statusLook atomic.Bool
	// once logs what is logged once, and forms opens the forms, of the
	// routes of formRouteOf; each has a lock of its own.
	once  logOnce
	forms *formopen.Opener
	// alternate keeps the code of the served route's alternate, see
	// keptCode.
	alternate atomic.Pointer[codedAlternate]
	// looks runs the looks for the newest route, see look, and ahead are
	// the files they found dated ahead of the PC's clock, kept in
	// Config's AheadFile, by now, time.Now or a test's, which only the
	// look running uses.
	looks looks
	ahead ahead
	now   func() time.Time

	mu sync.Mutex
	// src is the route file read and the route of it served.
	src source
	// avionicsAt is when the route plugin asked last, and avionics from
	// which avionics, as G1000Header names them; failed is the route it
	// said then it failed to load for good, "" for none, and done what
	// its cockpit set-up did, see setupDone, "" for nothing yet, setupRun
	// its number, see SetupRunParam, setupPlan that of what it was to
	// load, see SetupPlanParam, and state what it does or has yet to do,
	// see SetupStateParam, "" while done says all of it, and bug what it set
	// the heading bug to, see BugSetParam, "" for nothing; toldRoute is what
	// it did with its route, see RouteStateParam, and flown the avionics'
	// flight plan, see PlanParam, "" while that is the route, and
	// procedures its SID and STAR, see ProceduresParam.
	avionicsAt time.Time
	avionics   string
	failed     string
	done       string
	setupRun   int64
	setupPlan  int64
	state      string
	bug        string
	toldRoute  routeTold
	flown      string
	procedures string
	// wants is what the pilot tapped for the route plugin, by DoLoad and
	// DoSetup, until it takes each, see askPlugin and takeWanted.
	wants map[string]wanted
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
// route.Told.CockpitSetupDone, CockpitSetupRun, CockpitSetupPlan and
// CockpitSetupState, bug, see route.Told.CockpitBugDone, and flown, the
// avionics' flight plan, and procedures, its SID and STAR, see
// route.Told.AvionicsPlan and AvionicsProcedures.
type shown struct {
	route *loaded
	// routes are those of route's file, see formRoutesOf.
	routes     []*loaded
	revision   string
	reason     string
	follows    string
	setupDone  string
	setupRun   int64
	setupPlan  int64
	setupState string
	bug        string
	flown      string
	procedures string
	// picked is whether the pilot picked route, see PickRoute.
	picked bool
	// served is whether current logged the route as served to client, as
	// new to it, see logOnce.servedFirst.
	served bool
}

// New returns a Server of cfg.
func New(cfg *Config) *Server {
	s := &Server{
		cfg:          *cfg,
		log:          cfg.Log,
		aircraftDir:  flightplan.AircraftFolder(cfg.Dir),
		host:         Addr,
		offReason:    cmp.Or(cfg.OffReason, RoutesOffReason),
		writeTimeout: writeTimeout,
		readBody:     readBodyFor,
		cache:        cacheFor,
		once:         newLogOnce(),
		now:          time.Now,
	}

	s.forms = formopen.New(&formopen.Config{
		Log:               s.log,
		Open:              cfg.Open,
		Route:             s.formRouteOf,
		Airports:          s.airportsNow,
		Stopping:          s.formsStopping,
		Status:            formStatus,
		EFB:               clientEFB,
		SimBriefPounds:    cfg.SimBriefPounds,
		SimBriefAirframes: cfg.SimBriefAirframes,
		SimBriefOpened:    cfg.SimBriefOpened,
	})

	if cfg.Weather != nil {
		s.weather = weatherpost.New(cfg.Weather, cfg.Log)
	}

	if cfg.Window != nil {
		s.window = cfg.Window.Handler(cfg.Token)
	}

	files, unread := s.readAhead(cfg.AheadFile)
	s.ahead = ahead{files: files, unread: unread, passed: passed}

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
	listener = OwnSession(listener, s.log, "route: ")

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

// Stop lets no more forms open, see OpenVATSIMRoute, as Serve does once
// ctx is done: also for a server that never served, e.g. as the port was
// taken, which the tray still asks.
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
// see notFound, GET /fis with a FIS, see FISPath, GET /balance with a
// route's balance, see BalancePath, GET /measured with the cruise measured,
// see MeasuredPath, GET /script-error, see ScriptErrorPath, and POST
// /vatsim, /simbrief, /charts, /aircraft, /measured, /distances,
// /simbrief-import, /simbrief-answer, /simbrief-open, /cockpit-setup,
// /pick-route, /ask-plugin, /weather and /efb-page, see
// FileHeader; 403 to a web page: see accept. A request with a body, which
// none has but the POSTs to /aircraft, /measured, /distances, /weather and
// /efb-page, gets 400. While SkyDemon routes are off, each but /weather, /efb-page,
// /fis and /script-error, which aren't of the routes, gets RoutesOffReason
// instead, see Config.Off.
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
// {"reason":"the route saved last can't be read: see the log"}, see
// unreadableReason: "" for none saved yet.
// The plugins say it once, after "SkyDemonConnect: ". It tells what each
// answer does, told, as one with a route does, see route.Told.
func (s *Server) notFound(w http.ResponseWriter, reason string, told *route.Told) {
	s.sendJSON(w, http.StatusNotFound, struct {
		route.Told

		Reason string `json:"reason"`
	}{*told, reason}, "send")
}

// told is what every answer tells, with what only a plugin's gets, of
// query, and nil for any other request, e.g. curl's: see route.Told.
func (s *Server) told(query url.Values, plugin bool) route.Told {
	setup := s.setupState()
	told := route.Told{
		CockpitSetup: setup.On, CockpitLoads: setup.Loads, CockpitNext: setup.Next,
		CockpitBug: setup.Bug, CockpitRefuel: setup.Refuel,
		SimFlight: s.simFlight(), GDL90Weather: s.weatherSet(), Version: s.cfg.Version,
	}

	if plugin {
		told.Notices, told.Window = s.noticesFor(query), s.windowFor(query)
		told.Takeoff = s.takeoffFor(query)

		if s.cfg.NotConnected != nil {
			told.NotConnected = s.cfg.NotConnected()
		}
	}

	return told
}

// takeoffFor is Config's Takeoff for the EFB app's request of query, nil
// without one, or for another client's.
func (s *Server) takeoffFor(query url.Values) *route.Takeoff {
	if s.cfg.Takeoff == nil || clientOf(query.Get(ClientParam)) != clientEFB {
		return nil
	}

	t, ok := s.cfg.Takeoff()
	if !ok {
		return nil
	}

	return &route.Takeoff{
		AgoSec: math.Round(t.Ago.Seconds()), Lat: t.Lat, Lon: t.Lon, Landings: t.Landings,
	}
}

// simFlight is the flight the sim runs, by Config's SimFlight, see
// route.Route.SimFlight: 0 without.
func (s *Server) simFlight() int {
	if s.cfg.SimFlight == nil {
		return 0
	}

	return s.cfg.SimFlight()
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

// tell tells t what the route plugin did and flies, see shown.
func (g *shown) tell(t *route.Told) {
	t.CockpitSetupDone, t.CockpitSetupRun = g.setupDone, g.setupRun
	t.CockpitSetupPlan, t.CockpitSetupState = g.setupPlan, g.setupState
	t.CockpitBugDone = g.bug
	t.AvionicsPlan, t.AvionicsProcedures = g.flown, g.procedures
}

// serve answers r, see ServeHTTP, but one with a body.
func (s *Server) serve(w http.ResponseWriter, r *http.Request) {
	if !s.accept(w, r) {
		return
	}

	w.Header().Set("Cache-Control", "no-store")

	query := r.URL.Query()

	if s.cfg.Plugin != "" {
		w.Header().Set(PluginHeader, s.pluginHeader(query.Get(PluginParam)))
	}

	if s.cfg.Off {
		s.serveOff(w, query, r.Header.Get("Origin"))

		return
	}

	// Only the plugin sends its ID, from the sim's origin: a browser or
	// curl isn't the G1000. A web page's request without an origin, as an
	// image's, would pass for it otherwise; the plugin's carries one, as
	// it reads the answer.
	var (
		got shown
		did routeTold
	)

	plugin := query.Has(PluginParam) && simOrigin(r.Header.Get("Origin"))
	if plugin {
		got, did = s.forPlugin(w, query, r.Header.Get("Origin"))
	} else {
		got = s.cachedRoute()
	}

	told := s.told(query, plugin)
	got.tell(&told)

	if plugin {
		told.Wanted = s.takeWanted(clientOf(query.Get(ClientParam)))
	}

	if got.route == nil {
		// Before the first look ended, why, so that the plugins wait for
		// it rather than take it for none saved yet.
		s.notFound(w, cmp.Or(got.reason, s.firstLookReason()), &told)

		return
	}

	kept, airports := s.withKept(got.route), s.knownAirports()
	out := kept.Route
	out.Told = told
	out.Airports = airportsAt(out.Points, airports)
	out.Alternate = s.alternateOf(kept, airports)
	out.Alternates = alternatesAt(kept.plan.Alternates, airports)
	out.NoAirfield = noAirfieldText(endsOf([]*loaded{kept}, airports))
	out.FormRoutes = formRoutesOf(got.routes, airports)

	if len(out.FormRoutes) > 0 {
		out.FormRevision = got.revision
	}

	out.Follows, out.Picked = got.follows, got.picked
	out.RouteState, out.RouteText, out.RouteChosen = did.state, did.text, did.chosen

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
	plugin := query.Has(PluginParam) && simOrigin(origin)
	if plugin {
		client := clientOf(query.Get(ClientParam))
		if s.askedFirst(client) {
			s.log.Printf("route: %s asked for the first time; told that SkyDemon routes "+
				"are off", client)
		}

		if client == clientEFB {
			s.logEFB(query)
		}

		s.logNotes(client, query.Get(NotesParam))
	}

	told := s.told(query, plugin)
	s.notFound(w, s.offReason, &told)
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

	if r.URL.Path != RoutePath || r.Method != http.MethodGet {
		s.serveOther(w, r)

		return false
	}

	// A web page can't read the answer, but its request alone would
	// count as the G1000's, and could fill the log.
	if !s.allowOrigin(w, r.Header.Get("Origin"), withoutOrigin, routeExposed) {
		http.Error(w, "forbidden", http.StatusForbidden)

		return false
	}

	return true
}

// serveOther answers what asks for no route, see accept.
func (s *Server) serveOther(w http.ResponseWriter, r *http.Request) {
	switch {
	case r.URL.Path == FISPath:
		s.serveFIS(w, r)
	case r.URL.Path == BalancePath:
		s.serveBalance(w, r)
	case r.URL.Path == MeasuredPath && r.Method == http.MethodGet && s.cfg.MeasuredBefore != nil:
		s.tellMeasured(w, r)
	case r.URL.Path == ScriptErrorPath:
		s.serveScriptError(w, r)
	default:
		s.serveForm(w, r)
	}
}

// originRule is whether a path answers a request without an origin, see
// allowOrigin.
type originRule bool

const (
	// withoutOrigin answers one, e.g. curl's: a web page can't read the
	// route, nor send the POSTs' FileHeader, see fileOnly.
	withoutOrigin originRule = true
	// simOnly doesn't: a web page's request without one, e.g. an
	// image's, would have openAIP asked with the pilot's key, see
	// FISPath.
	simOnly originRule = false
)

// The headers the plugins read of an answer, besides its body: each
// answer's proof, see ProofHeader, and its length, and those of the
// route's too.
const (
	proofExposed = ProofHeader + ", Content-Length"
	routeExposed = PluginHeader + ", " + G1000Header + ", " + proofExposed
)

// allowOrigin lets the plugins, on a coui:// page of the sim, read the
// answer and its headers exposed, and reports whether to answer: not to
// a web page in a browser, whose requests carry another origin, which
// is logged, see logRefused, and to one without an origin as rule says.
func (s *Server) allowOrigin(
	w http.ResponseWriter,
	origin string,
	rule originRule,
	exposed string,
) bool {
	if allowSim(w, origin) {
		w.Header().Set("Access-Control-Expose-Headers", exposed)

		return true
	}

	if origin == "" {
		return bool(rule)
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
	case id == s.cfg.Plugin:
		return s.cfg.Plugin
	case s.cfg.Refused != nil && s.cfg.Refused():
		return PluginRefused
	case s.cfg.Updating != nil && s.cfg.Updating():
		return PluginUpdating
	}

	return s.cfg.Plugin
}

// forPlugin is the route for a plugin's request of query, from origin,
// see fromPlugin, and sets G1000Header for the EFB while the avionics
// load the routes, but for a route they failed to load, which the EFB
// app may send, with what their cockpit set-up did meanwhile. For the EFB
// it also returns what they did with the route, see RouteStateParam. What
// the EFB app tells of itself is logged, see logEFB.
func (s *Server) forPlugin(
	w http.ResponseWriter,
	query url.Values,
	origin string,
) (shown, routeTold) {
	client := clientOf(query.Get(ClientParam))

	avionics, failed, set := s.fromPlugin(client, query.Get(PluginParam), loadFailure{
		id: query.Get(FailedParam), why: lineOf(query.Get(FailedWhyParam), maxFailedWhy),
		tooMany: query.Get(TooManyParam),
	}, &told{
		done:       query.Get(SetupDoneParam),
		run:        setupNumber(query.Get(SetupRunParam)),
		plan:       setupNumber(query.Get(SetupPlanParam)),
		state:      query.Get(SetupStateParam),
		bug:        lineOf(query.Get(BugSetParam), MaxBugSet),
		flown:      planText(query.Get(PlanParam), MaxPlan),
		procedures: planText(query.Get(ProceduresParam), MaxProcedures),
		route: routeToldOf(query.Get(RouteOfParam), query.Get(RouteStateParam),
			query.Get(RouteTextParam), query.Get(RouteChosenParam)),
	}, origin)

	if client == clientEFB {
		s.logEFB(query)
	}

	s.logFreqs(client, query.Get(FreqsParam))
	s.logNotes(client, query.Get(NotesParam))

	got := s.current(client, query.Get(HoldsParam))
	s.logAnswer(client, &got)

	if avionics != "" && (got.route == nil || got.route.ID != failed) {
		w.Header().Set(G1000Header, avionics)

		got.setupDone, got.setupRun = set.done, set.run
		got.setupPlan, got.setupState = set.plan, set.state
		got.bug, got.flown, got.procedures = set.bug, set.flown, set.procedures
	}

	// Also of a route they failed to load, for which G1000Header isn't
	// set, so that the EFB app says so.
	return got, set.route.of(got.route)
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

	s.logChangedf(told, text, time.Now(), "the departure's frequencies "+client+" read",
		"%s's cockpit set-up: %s", client, text)
}

// logNotes logs each line of text, what client's cockpit set-up logged
// of how it set the cockpit, see NotesParam, on its own, of the first
// maxNoteLines within setupLogWindow, e.g. "route: the G1000's cockpit
// set-up: ALT 700 stepped by K:AP_ALT_VAR_SET_ENGLISH: 11 x, ALT now
// 4500", and once that those past them aren't. A line of HooksNote is
// logged as client's hooks, e.g. "route: the G3000's hooks: dialog open
// (openPopup), …: found", one of FlownNote as its pilot log, and one of
// ErrorNote as its error, see logScriptError.
func (s *Server) logNotes(client, text string) {
	for line := range strings.SplitSeq(cleanText(text, MaxNotes), "\n") {
		line = strings.TrimSpace(line)
		if line == "" {
			continue
		}

		if text, isError := strings.CutPrefix(line, ErrorNote); isError {
			s.logScriptError(client, text)

			continue
		}

		logIt, until := s.once.noteTaken(client, time.Now(), maxNoteLines)
		if logIt {
			if !strings.HasPrefix(line, HooksNote) && !strings.HasPrefix(line, FlownNote) {
				line = "cockpit set-up: " + line
			}

			s.log.Printf("route: %s's %s", client, line)
		}

		if !until.IsZero() {
			s.log.Printf("route: %s sent %d lines of its cockpit set-up and hooks within "+
				"an hour: not logged again until %s", client, maxNoteLines, until.Format("15:04:05"))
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
// cockpit set-up, goes as there is none. A route got back is logged as
// again, one new to client was logged as served, see current.
func (s *Server) logAnswer(client string, got *shown) {
	none := ""
	if got.route == nil {
		none = cmp.Or(got.reason, s.noRouteYet())
	}

	logIt, until := s.once.answerChanged(client, none, got.served, time.Now(),
		maxAnswerChanges)
	s.logCapped("the plugins' answers", maxAnswerChanges, until)

	if !logIt {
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
// the first look for one hasn't ended yet, see firstLookReason, or none
// was saved yet.
func (s *Server) noRouteYet() string { return cmp.Or(s.firstLookReason(), "none saved yet") }

// told is what a route plugin's cockpit set-up did, done, and its number,
// run, 0 for none, plan, that of what it was to load, or does, state, see
// SetupDoneParam, SetupRunParam, SetupPlanParam and SetupStateParam, and
// what it set the heading bug to, bug, see BugSetParam, and, as route, what
// the plugin did with its route, see RouteStateParam, and, as flown, the
// avionics' flight plan, see PlanParam, with its procedures, see
// ProceduresParam.
type told struct {
	done, state string
	run, plan   int64
	bug         string
	route       routeTold
	flown       string
	procedures  string
}

// loadFailure is what a route plugin tells of a route it couldn't load:
// the ID of one it failed to load for good, id, "" for none, and why,
// see FailedParam and FailedWhyParam, and the ID of one of too many
// points for the avionics, tooMany, see TooManyParam.
type loadFailure struct {
	id, why, tooMany string
}

// maxFailedWhy bounds FailedWhyParam's text, as logged.
const maxFailedWhy = 200

// askedFirst reports whether client asks for the first time, and tells
// Config.FirstAsked then.
func (s *Server) askedFirst(client string) bool {
	first := s.once.askedFirst(client)
	if first && s.cfg.FirstAsked != nil {
		s.cfg.FirstAsked()
	}

	return first
}

// fromPlugin logs a client's first request, with its origin, which tells
// what the sim sends, and, once, that MSFS runs another plugin than the
// one installed. It notes when the route plugin asks, in which avionics,
// the route it failed to load for good, of failed, logged as it changes,
// and what its cockpit set-up did or does and it did with its route, set.
// For the EFB, it returns G1000Header's value for the avionics that ask
// for routes, "" for none, the route they failed to load and their set.
func (s *Server) fromPlugin(
	client, id string,
	failed loadFailure,
	set *told,
	origin string,
) (string, string, told) {
	if s.askedFirst(client) {
		s.log.Printf("route: %s asked for the first time, from origin %q", client, origin)
	}

	s.mu.Lock()
	defer s.mu.Unlock()

	now := time.Now()
	avionics, failedID := "", ""

	var setTold told

	if name := avionicsName(client); name != "" {
		s.avionicsAskedLocked(client, name, failed,
			&told{
				done: setupDone(set.done), run: set.run, plan: set.plan,
				state: setupDone(set.state), bug: set.bug, route: set.route,
				flown: set.flown, procedures: set.procedures,
			}, now)
	} else if !s.avionicsAt.IsZero() && now.Sub(s.avionicsAt) < G1000Fresh {
		avionics = s.avionics
		failedID = s.failed
		setTold = told{
			done: s.done, run: s.setupRun, plan: s.setupPlan, state: s.state, bug: s.bug,
			route: s.toldRoute, flown: s.flown, procedures: s.procedures,
		}
	}

	// Without an ID, e.g. with a linked package, there is nothing to tell.
	if s.cfg.Plugin != "" && id != s.cfg.Plugin && s.once.otherPluginFirst() {
		s.logOtherPlugin(id)
	}

	return avionics, failedID, setTold
}

// SetAgainHead starts the first line of what a route plugin's cockpit
// set-up did once it set again what the route, saved again or another from
// the same start, changed: see the plugin's CockpitSetup.again, of its
// SET_AGAIN_HEAD.
const SetAgainHead = "Cockpit set again"

// ArrivalHead starts the line a route plugin's cockpit set-up adds last
// to what it did as it presets the COM radios' standby for the arrival:
// see the plugin's CockpitSetup.arrive, of its ARRIVAL_HEAD.
const ArrivalHead = "Arrival "

// arrived is the line done, what a route plugin's cockpit set-up did,
// has of its arrival presets, see ArrivalHead, where that alone changed
// of before, what it did before, also in place of one before it: "" for
// none.
func arrived(done, before string) string {
	rest, line := lastLine(done)
	if before == "" || !strings.HasPrefix(line, ArrivalHead) {
		return ""
	}

	was, wasLine := lastLine(before)
	if !strings.HasPrefix(wasLine, ArrivalHead) {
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
// in the avionics G1000Header names name, saying what it couldn't load,
// failed, the route it failed to load for good logged with why, by its
// title where it is of the file read, see routeByIDLocked, as is the
// one of too many points, and what its cockpit
// set-up did, set.done, "" for nothing yet, or does, set.state, e.g.
// that it waits for the avionics' power, each logged as it changes, see
// logOnce.changed and logPluginDoneLocked; and what it did with its
// route, set.route, see logRouteToldLocked, and whether the avionics'
// flight plan, set.flown, is another. Call it with s.mu held.
func (s *Server) avionicsAskedLocked(
	client, name string,
	failed loadFailure,
	set *told,
	now time.Time,
) {
	why := ""
	if failed.id != "" {
		why = failed.id + "\n" + failed.why
	}

	s.logChangedf(&s.once.pluginFailed, why, now, "the route "+client+" failed to load",
		"%s failed to load %s; the EFB app may send it", client,
		s.routeByIDLocked(failed.id, failed.why))
	s.logChangedf(&s.once.pluginTooMany, failed.tooMany, now, "the route "+client+" can't load",
		"%s can't load %s", client, s.routeByIDLocked(failed.tooMany, "too many points"))
	s.logRouteToldLocked(client, set.route, failed, now)

	// With its number, so that a set-up that did the same is logged too.
	done, run := "", strconv.FormatInt(set.run, 10)
	if set.done != "" {
		done = run + "\n" + set.done
	}

	wasRun, before, _ := strings.Cut(s.once.lastOf(&s.once.pluginDone), "\n")

	logIt, until := s.once.changed(&s.once.pluginDone, done, now)
	if logIt {
		s.logPluginDoneLocked(client, set.done, run, before, wasRun)
	}

	s.logCapped("what "+client+" set up", maxSetupStates, until)

	s.logChangedf(&s.once.pluginSetup, set.state, now, client+"'s cockpit set-up",
		"%s's cockpit set-up: %s", client, oneLine(set.state))

	// Its first text, and none after one: not each change of it.
	differs := ""
	if set.flown != "" {
		differs = "differs"
	} else if s.once.lastOf(&s.once.pluginPlan) != "" {
		s.log.Printf("route: the pilot log no longer follows %s's flight plan", client)
	}

	s.logChangedf(&s.once.pluginPlan, differs, now, client+"'s flight plan",
		"%s's flight plan differs from the route: the pilot log follows it", client)

	s.avionicsAt = now
	s.avionics = name
	s.failed = failed.id
	s.done, s.setupRun = set.done, set.run
	s.setupPlan, s.state, s.bug = set.plan, set.state, set.bug
	s.toldRoute, s.flown, s.procedures = set.route, set.flown, set.procedures
}

// routeByIDLocked is the route of ID id that a route plugin tells of, by
// its title, e.g. "Padova - Venezia (route 2 of 3)", "the route" for one
// not of the file read, e.g. saved anew since, and what it tells of it,
// e.g. why it couldn't load it, "" for nothing, as of an older plugin.
// Call it with s.mu held.
func (s *Server) routeByIDLocked(id, what string) string {
	text := "the route"
	if i := slices.IndexFunc(s.src.routes, func(r *loaded) bool { return r.ID == id }); i >= 0 {
		text = strconv.Quote(s.src.routes[i].Title())
	}

	if what != "" {
		text += ": " + what
	}

	return text
}

// logPluginDoneLocked logs done, what the route plugin of client's
// cockpit set-up of number run did, changed of before, what it did
// before, of number wasRun, "" for nothing: as the arrival presets, see
// arrived, as checked again, its values read again, for the same number,
// see SetupRunParam, and the same first line where an older plugin tells
// none, else as set again, see SetAgainHead, or set up. Call it with s.mu
// held.
func (s *Server) logPluginDoneLocked(client, done, run, before, wasRun string) {
	line := arrived(done, before)
	head, _, _ := strings.Cut(done, "\n")
	wasHead, _, _ := strings.Cut(before, "\n")

	switch {
	case line != "":
		s.log.Printf("route: %s preset the COM radios' standby for the arrival: %s",
			client, line)
	case before != "" && run == wasRun && (run != "0" || head == wasHead):
		s.log.Printf("route: %s's cockpit set-up, checked again: %s", client, oneLine(done))
	case strings.HasPrefix(done, SetAgainHead):
		s.log.Printf("route: %s set the cockpit again, as the route changed: %s",
			client, oneLine(done))
	default:
		s.log.Printf("route: %s set up the cockpit; the EFB app shows what it did: %s",
			client, oneLine(done))
	}
}

// current is the newest route for a client, nil without one, and why
// not, see reasonFor, and logs what changed: a route new to client as
// served. holds is the ID of the route client holds, see adoptLocked.
func (s *Server) current(client, holds string) shown {
	s.look()

	s.mu.Lock()
	defer s.mu.Unlock()

	s.adoptLocked(client, holds)

	got := s.src.shown()
	if got.route != nil && s.once.servedFirst(client, got.route.ID) {
		got.served = true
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

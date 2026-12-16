package routeserver

import (
	"errors"
	"fmt"
	"net/http"
	"net/url"
	"path/filepath"
	"strconv"
	"sync"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/forms"
	"github.com/saschagrunert/skydemon-connect/internal/position"
)

// FileHeader is "1" in the EFB app's POST to /vatsim, which opens VATSIM's
// flight plan form in the PC's browser, to /simbrief, which opens
// SimBrief's dispatch page, and to AircraftPath, ImportPath and
// AnswerPath. A web page can't send it: a header of its own makes the
// browser ask first, with a preflight, which only the sim's coui:// pages
// are answered.
const FileHeader = "Skydemonconnect-File"

// RouteParam names, in a POST to VATSIMPath or SimBriefPath, the route of
// the newest file the form is filled in with, by its number in the file,
// from 1, as the texts say "route 2 of 3": e.g. to plan the second
// flight in SimBrief before the first. Without it, the route handed out.
// The form alone gets that route: what the avionics, the EFB app and the
// GTN get stays as it is.
const RouteParam = "route"

// RevisionParam binds a route number to the save that offered it. Requests
// without a revision continue to use the newest file.
const RevisionParam = "revision"

// MaxRoute is the highest route number RouteParam takes: more than any
// file of SkyDemon's holds routes. The EFB app has it as text of its own:
// a test checks that they match.
const MaxRoute = 999

const (
	// openEvery is how often a form is opened at most: one tap more
	// doesn't open a second tab.
	openEvery = 5 * time.Second
	// OpeningFor is how long a form being opened holds up the next
	// request for it: Windows may never return from opening the browser,
	// and the form would never open again.
	OpeningFor = 2 * time.Minute
	// formsPerHour is how often each form opens for the EFB in an hour at
	// most: any MSFS package can send its POST, see FileHeader, and each
	// opens a browser tab, SimBrief's also the watch's quicker looks, see
	// Config.SimBriefOpened. The tray's, the pilot's own, aren't counted.
	formsPerHour = 20
)

// form is a page filled in with the newest route, opened in the PC's
// browser.
type form int

const (
	// formVATSIM is VATSIM's flight plan form, to file the flight.
	formVATSIM form = iota
	// formSimBrief is SimBrief's dispatch page, to plan it with the
	// pilot's own SimBrief account: the same plan, without the need for a
	// callsign.
	formSimBrief
)

// formAt is the form of a POST's path, false for none.
func formAt(path string) (form, bool) {
	switch path {
	case VATSIMPath:
		return formVATSIM, true
	case SimBriefPath:
		return formSimBrief, true
	}

	return 0, false
}

// String is the form's name, for the log.
func (f form) String() string {
	switch f {
	case formSimBrief:
		return "SimBrief's dispatch page"
	case formVATSIM:
	}

	return "VATSIM's flight plan form"
}

// simbriefFill is what SimBrief's page is filled in with besides the
// route: whether its weights go in pounds, see Config.SimBriefPounds,
// and the pilot's SimBrief airframes of the route's registration, see
// Config.SimBriefAirframes, none for none. VATSIM's form takes neither.
type simbriefFill struct {
	pounds    bool
	airframes []forms.SimBriefAirframe
}

// of is the form filled in with route, with its aerodromes among
// airports, to go off blocks shortly after now, or at the route's
// departure time, within a day of now, see forms.New; SimBrief's with
// extra, and whether it left the weights out for the URL's length, see
// forms.Plan.SimBriefLink.
func (f form) of(
	route *loaded,
	airports []position.Airport,
	now time.Time,
	extra simbriefFill,
) (string, bool, error) {
	u, _, leftOut, err := f.filled(route, airports, now, extra)

	return u, leftOut, err
}

// filled is of's form, and the plan it is filled in with.
func (f form) filled(
	route *loaded,
	airports []position.Airport,
	now time.Time,
	extra simbriefFill,
) (string, *forms.Plan, bool, error) {
	plan, fill := forms.New, vatsimURL
	if f == formSimBrief {
		plan, fill = forms.Draft, (*forms.Plan).SimBriefLink
	}

	// No form for the route, e.g. one without a registration, or with
	// too many points.
	p, err := plan(&route.plan, airports, codes(route), now)
	if err != nil {
		return "", nil, false, fmt.Errorf("%s: %w", route.Title(), err)
	}

	p.SimBriefPounds, p.SimBriefAirframes = extra.pounds, extra.airframes

	u, leftOut, err := fill(&p)
	if err != nil {
		return "", nil, false, fmt.Errorf("%s: %w", route.Title(), err)
	}

	return u, &p, leftOut, nil
}

// vatsimURL is VATSIM's form of p, as of fills it in: it leaves nothing
// out.
func vatsimURL(p *forms.Plan) (string, bool, error) {
	u, err := p.URL()

	return u, false, err
}

// openState is when a form, for the EFB or the tray, last opened, key
// filled in how, see key, and opening whether it is being opened now,
// since when; efb is when it opened for the EFB in the last hour, see
// formsPerHour.
type openState struct {
	at      time.Time
	key     string
	opening bool
	since   time.Time
	efb     hourly
}

// Why a form didn't open.
var (
	ErrNoRoute    = errors.New("no route saved yet")
	ErrUnreadable = errors.New("the newest route can't be read")
	// ErrJustOpened: it opened less than openEvery ago; ErrBeingOpened:
	// another request is opening it.
	ErrJustOpened  = errors.New("just opened")
	ErrBeingOpened = errors.New("being opened")
	// ErrTooManyForms: it opened formsPerHour times for the EFB in the
	// last hour.
	ErrTooManyForms = errors.New("opened too often in the last hour: try again later")
	ErrNotOpened    = errors.New("no browser opened")
	// ErrStopping: the app is stopping, see Serve.
	ErrStopping = errors.New("SkyDemonConnect is stopping")
	// ErrRouteChanged means the pick came from an earlier save.
	ErrRouteChanged = errors.New("the route file changed, pick the route again")
	// ErrBadRoute: RouteParam isn't a route number; ErrNoSuchRoute: the
	// newest file has no route of it; ErrRouteSkipped: it has one, which
	// can't be read, see readRoutes; ErrAlternate: it is SimBrief's
	// alternate, as imported, which is never served by itself, so no
	// form is filled in with it alone either: see source.choose.
	ErrBadRoute     = errors.New("not a route number")
	ErrNoSuchRoute  = errors.New("not in the file saved last")
	ErrRouteSkipped = errors.New("can't be read: see the log")
	ErrAlternate    = errors.New("SimBrief's alternate, as imported: never planned by itself")
)

// airportsNow is Config's Airports now, nil without.
func (s *Server) airportsNow() []position.Airport {
	if s.cfg.Airports == nil {
		return nil
	}

	return s.cfg.Airports()
}

// codes are the official codes of route's points openAIP gave, by index,
// for the form's route.
func codes(route *loaded) []string {
	out := make([]string, 0, len(route.Points))
	for _, p := range route.Points {
		out = append(out, p.Code)
	}

	return out
}

// key tells a form's fillings apart by what the route fills in, e.g. its
// aircraft and registration, and the points' codes, which may come later:
// the form for a fixed time, as the off-block time and the date move with
// the clock. The zero time is centuries before any route's departure
// time, which the form then leaves out too, so its minute, which may
// fill them, is added: a departure time corrected in SkyDemon opens.
// extra is as for of: the units of SimBrief's weights and the airframe
// it names tell its fillings apart too.
func (f form) key(route *loaded, airports []position.Airport, extra simbriefFill) string {
	key, _, err := f.of(route, airports, time.Time{}, extra)
	if err != nil {
		return "" // fails as the form does
	}

	if d := route.plan.Departure; !d.IsZero() {
		key += " " + d.UTC().Truncate(time.Minute).Format(time.RFC3339)
	}

	return key
}

// OpenVATSIM opens VATSIM's form for the newest route in the PC's browser,
// for client, as the log says, unless the same form opened within
// openEvery: one corrected in SkyDemon meanwhile, e.g. its registration,
// opens. It may block while the browser starts.
func (s *Server) OpenVATSIM(client string) error {
	return s.openForm(formVATSIM, client, 0, "")
}

// OpenSimBrief opens SimBrief's dispatch page for the newest route as
// OpenVATSIM opens VATSIM's form, with openEvery of its own.
func (s *Server) OpenSimBrief(client string) error {
	return s.openForm(formSimBrief, client, 0, "")
}

// OpenVATSIMRoute is OpenVATSIM of the route of the newest file numbered
// number, from 1, see RouteParam, 0 for the route handed out: why not,
// ErrNoSuchRoute, ErrRouteSkipped or ErrAlternate. Another route than the
// one that opened last opens at once. A nonempty revision must match
// the latest save, see RevisionParam.
func (s *Server) OpenVATSIMRoute(client string, number int, revision string) error {
	return s.openForm(formVATSIM, client, number, revision)
}

// OpenSimBriefRoute is OpenSimBrief of the route numbered number, as
// OpenVATSIMRoute has it.
func (s *Server) OpenSimBriefRoute(client string, number int, revision string) error {
	return s.openForm(formSimBrief, client, number, revision)
}

// openForm opens f for the newest route, or that of the newest file
// numbered number, see formRoute: see OpenVATSIM. The limits, see
// formLimiter, are f's whichever route: only the key tells the routes
// apart.
func (s *Server) openForm(f form, client string, number int, revision string) error {
	if s.cfg.Open == nil {
		return ErrNotOpened
	}

	if s.stopping.Load() {
		return ErrStopping
	}

	route, err := s.formRoute(number, revision)
	if err != nil {
		return err
	}

	airports := s.airportsNow()
	extra := s.simbriefFillOf(f, route)
	key := f.key(route, airports, extra)

	efb := client == clientEFB

	since, err := s.forms.start(f, key, efb)
	if err != nil {
		return err
	}

	done := false

	defer func() { s.forms.done(f, since, done, key, efb) }()

	u, plan, leftOut, err := f.filled(route, airports, time.Now(), extra)
	if err != nil {
		return err
	}

	// Checked last: the route may have taken a while to read.
	if s.stopping.Load() {
		return ErrStopping
	}

	err = s.cfg.Open(u)
	if err != nil {
		s.log.Printf("route: %s: %v", f, err)

		return fmt.Errorf("%w: %w", ErrNotOpened, err)
	}

	done = true

	s.opened(f, client, route, plan, leftOut)

	return nil
}

// opened logs that f opened for client, with which of its file's routes
// route is, where it holds several, how SimBrief's was given the
// aircraft, see forms.Plan.SimBriefAircraft, and that it left the
// weights out where leftOut, see forms.Plan.SimBriefLink, and tells
// Config's SimBriefOpened of SimBrief's, with plan's departure and
// destination: those of route, so that a plan made of it is left in
// SimBrief, also of a route other than the one handed out.
func (s *Server) opened(f form, client string, route *loaded, plan *forms.Plan, leftOut bool) {
	if route.RouteCount > 1 {
		s.log.Printf("route: %s opened for %s, route %d of %d (%s)", f, client,
			route.RouteNumber, route.RouteCount, routeName(route, s.knownAirports()))
	} else {
		s.log.Printf("route: %s opened for %s", f, client)
	}

	if f == formSimBrief {
		s.log.Printf("route: %s: %s", f, plan.SimBriefAircraft())
	}

	if leftOut {
		s.log.Printf("route: %s: %s", f, weightsLeftOut)
	}

	if f == formSimBrief && s.cfg.SimBriefOpened != nil {
		s.cfg.SimBriefOpened(plan.SimBriefAirports())
	}
}

// weightsLeftOut is what the log says of SimBrief's page that opened
// without the fuel and the baggage, see forms.Plan.SimBriefLink.
const weightsLeftOut = "the fuel and the baggage are left out, as the route has too many " +
	"points for them as well"

// simbriefFillOf is what f is filled in with for route besides it, see
// simbriefFill: the zero for VATSIM's form, which takes none of it.
func (s *Server) simbriefFillOf(f form, route *loaded) simbriefFill {
	if f != formSimBrief {
		return simbriefFill{}
	}

	extra := simbriefFill{pounds: s.cfg.SimBriefPounds != nil && s.cfg.SimBriefPounds()}
	if s.cfg.SimBriefAirframes != nil {
		extra.airframes = s.cfg.SimBriefAirframes(route.plan.Aircraft.Registration)
	}

	return extra
}

// newestOrWhy is the newest route, with the names the namer has kept for
// it, as the route's first answer has them, so that the form has their
// codes at once; or why there is none: ErrNoRoute, a route that can't be
// read, or SkyDemon's folder that can't, errRoutesFolder.
func (s *Server) newestOrWhy() (*loaded, error) {
	return s.formRoute(0, "")
}

// formRoute is the route a form is filled in with: newestOrWhy's for
// number 0, else that of the newest file numbered number, see RouteParam,
// with the names the namers have kept for it, see withKeptOf, or why not,
// as newestOrWhy's, or that of numbered, see numbered.
func (s *Server) formRoute(number int, revision string) (*loaded, error) {
	route, err := s.readNewest(number, revision)
	if err != nil {
		return nil, err
	}

	if number == 0 {
		return s.withKept(route), nil
	}

	return s.withKeptOf(route), nil
}

// numbered is the route of routes, a file's, numbered number, served if
// it is the route served, or why there is none: ErrNoSuchRoute beyond the
// file's routes, ErrRouteSkipped for one that couldn't be read, and
// ErrAlternate for one withheld.
func numbered(routes []*loaded, served *loaded, number int) (*loaded, error) {
	if number == served.RouteNumber {
		return served, nil
	}

	for _, r := range routes {
		switch {
		case r.RouteNumber != number:
		case r.withheld:
			return nil, fmt.Errorf("route %d: %w", number, ErrAlternate)
		default:
			return r, nil
		}
	}

	if number <= served.RouteCount {
		return nil, fmt.Errorf("route %d of %d: %w", number, served.RouteCount, ErrRouteSkipped)
	}

	of := "routes"
	if served.RouteCount == 1 {
		of = "route"
	}

	return nil, fmt.Errorf("route %d: %w, of %d %s", number, ErrNoSuchRoute, served.RouteCount, of)
}

// routeNumberOf is the route number of query, see RouteParam, 0 without
// one, or ErrBadRoute: given twice, or not a number of 1 to MaxRoute in
// decimal digits alone, the first not 0, e.g. "+2", "02", "2.0" or " 2".
func routeNumberOf(query url.Values) (int, error) {
	values, ok := query[RouteParam]
	if !ok {
		return 0, nil
	}

	if len(values) != 1 {
		return 0, ErrBadRoute
	}

	// Written as Itoa writes it: no sign, space or leading 0.
	n, err := strconv.Atoi(values[0])
	if err != nil || n < 1 || n > MaxRoute || strconv.Itoa(n) != values[0] {
		return 0, ErrBadRoute
	}

	return n, nil
}

// readNewest is newestOrWhy's route, or that of the newest file numbered
// number, 0 for the route handed out, see formRoute, or why there is
// none, without the names kept, which withKept reads without mu held.
func (s *Server) readNewest(number int, revision string) (*loaded, error) {
	s.look()

	s.mu.Lock()
	defer s.mu.Unlock()

	route := s.src.route

	switch {
	case revision != "" && revision != s.src.revision:
		return nil, ErrRouteChanged
	case route != nil && number != 0:
		return numbered(s.src.routes, route, number)
	case route != nil:
		return route, nil
	case s.src.read.path != "":
		// A look keeps the file it couldn't load.
		return nil, fmt.Errorf("%w: %s: %w", ErrUnreadable, filepath.Base(s.src.read.path),
			s.src.err)
	case s.src.err != nil && !errors.Is(s.src.err, errNoRoutes):
		return nil, s.src.err
	default:
		return nil, ErrNoRoute
	}
}

// serveForm opens VATSIM's form, for /vatsim, or SimBrief's page, for
// /simbrief, in the PC's browser for a POST of the sim's, with FileHeader,
// and answers the preflight before it. The form uses the newest file, see
// RouteParam and RevisionParam. /aircraft makes an
// aircraft profile alike, see makeAircraft, /simbrief-import imports
// the pilot's latest SimBrief plan, see importPlan, /simbrief-answer
// answers its question, see answerPlan, /cockpit-setup turns the cockpit
// set-up on or off, see setSetup, and /weather takes the sim's METARs,
// see postWeather. Any other path, or one the server
// can't answer now, see postFor, is not found; to the others, a request
// of a foreign origin is 403, and then a POST without FileHeader.
func (s *Server) serveForm(w http.ResponseWriter, r *http.Request) {
	post, ok := s.postFor(r.URL.Path)
	if !ok {
		http.NotFound(w, r)

		return
	}

	origin := r.Header.Get("Origin")

	sim := allowSim(w, origin)
	if sim {
		w.Header().Set("Access-Control-Expose-Headers", ProofHeader+", Content-Length")
	}

	w.Header().Set("Cache-Control", "no-store")

	switch {
	case post == nil:
		http.NotFound(w, r)
	case !sim && origin != "":
		s.logRefused(origin)
		http.Error(w, "forbidden", http.StatusForbidden)
	case r.Method == http.MethodOptions &&
		r.Header.Get("Access-Control-Request-Method") == http.MethodPost:
		w.Header().Set("Access-Control-Allow-Methods", http.MethodPost)
		w.Header().Set("Access-Control-Allow-Headers", FileHeader)
		w.WriteHeader(http.StatusNoContent)
	case r.Method != http.MethodPost:
		w.Header().Set("Allow", http.MethodPost)
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
	default:
		post(w, r)
	}
}

// postFor is what answers a POST to path, with FileHeader only, see
// fileOnly; nil while the server can't, see answerFor; ok is false for a
// path of none.
func (s *Server) postFor(path string) (func(http.ResponseWriter, *http.Request), bool) {
	post, ok := s.answerFor(path)
	if post == nil {
		return nil, ok
	}

	return fileOnly(post), ok
}

// fileOnly is post for a POST with FileHeader, 403 for one without: each
// POST needs it, here once, so that none can do without.
func fileOnly(
	post func(http.ResponseWriter, *http.Request),
) func(http.ResponseWriter, *http.Request) {
	return func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get(FileHeader) != "1" {
			http.Error(w, "forbidden", http.StatusForbidden)

			return
		}

		post(w, r)
	}
}

// answerFor is what answers a POST to path, nil while the server can't,
// e.g. without Config's Open, refuseOff while SkyDemon routes are off,
// but for WeatherPath, which isn't of the routes; ok is false for a path
// of none.
func (s *Server) answerFor(path string) (func(http.ResponseWriter, *http.Request), bool) {
	if path == WeatherPath {
		if s.cfg.Weather == nil {
			return nil, true
		}

		return s.postWeather, true
	}

	f, form := formAt(path)
	post, own := s.ownPost(path)

	switch {
	case s.cfg.Off && (form || own):
		return s.refuseOff, true
	case own:
		return post, true
	}

	if !form || s.cfg.Open == nil {
		return nil, form
	}

	return func(w http.ResponseWriter, r *http.Request) { s.fileRoute(w, r, f) }, true
}

// ownPost is what answers a POST to AircraftPath, ImportPath, AnswerPath
// or SetupPath, nil without Config's Aircraft, Importer, Answer or Setup;
// ok is false for another path.
func (s *Server) ownPost(path string) (func(http.ResponseWriter, *http.Request), bool) {
	switch path {
	case AircraftPath:
		if s.cfg.Aircraft == nil {
			return nil, true
		}

		return s.makeAircraft, true
	case ImportPath:
		if s.cfg.Importer == nil {
			return nil, true
		}

		return s.importPlan, true
	case AnswerPath:
		if s.cfg.Answer == nil {
			return nil, true
		}

		return s.answerPlan, true
	case SetupPath:
		if s.cfg.Setup == nil {
			return nil, true
		}

		return s.setSetup, true
	}

	return nil, false
}

// refuseOff answers a POST of the EFB app's, for a form, an aircraft, an
// import, its answer or the cockpit set-up, while SkyDemon routes are off, see
// Config.Off: 503, with RoutesOffReason, or Config.OffReason, which the
// EFB app shows.
func (s *Server) refuseOff(w http.ResponseWriter, _ *http.Request) {
	http.Error(w, s.offReason, http.StatusServiceUnavailable)
}

// fileRoute opens f for r, a POST with FileHeader, of the route its
// RouteParam names, if any, see fileForm: a route number that isn't one
// is 400.
func (s *Server) fileRoute(w http.ResponseWriter, r *http.Request, f form) {
	// URL.Query silently drops malformed pairs, which would turn a bad
	// selection into a request for the route handed out.
	query, parseErr := url.ParseQuery(r.URL.RawQuery)
	number, err := routeNumberOf(query)
	revisions := query[RevisionParam]

	if parseErr != nil || err != nil || len(revisions) > 1 ||
		(len(revisions) == 1 && (number == 0 || revisions[0] == "")) {
		http.Error(w, ErrBadRoute.Error(), http.StatusBadRequest)

		return
	}

	s.fileForm(w, f, number, query.Get(RevisionParam))
}

// fileForm opens f of the route of the newest file numbered number, 0
// for the route handed out, and says why not in the answer's text: no
// route saved, or a route the newest file hasn't, or can't read, 404,
// SkyDemon's folder, or the newest route, that can't be read is this
// PC's trouble, 503, a route the form can't be filled in with, also
// SimBrief's alternate, the route's, 422. A stale selection gets 409.
func (s *Server) fileForm(w http.ResponseWriter, f form, number int, revision string) {
	// The browser may take a while to start.
	noWriteTimeout(w)

	err := s.openForm(f, clientEFB, number, revision)

	switch {
	case err == nil:
		w.WriteHeader(http.StatusNoContent)
	case errors.Is(err, ErrJustOpened), errors.Is(err, ErrBeingOpened),
		errors.Is(err, ErrTooManyForms):
		http.Error(w, err.Error(), http.StatusTooManyRequests)
	case errors.Is(err, ErrRouteChanged):
		http.Error(w, err.Error(), http.StatusConflict)
	case errors.Is(err, ErrNoRoute), errors.Is(err, ErrNoSuchRoute),
		errors.Is(err, ErrRouteSkipped):
		http.Error(w, err.Error(), http.StatusNotFound)
	case errors.Is(err, ErrNotOpened):
		http.Error(w, ErrNotOpened.Error(), http.StatusInternalServerError)
	case errors.Is(err, ErrStopping):
		http.Error(w, err.Error(), http.StatusServiceUnavailable)
	case errors.Is(err, errRoutesFolder):
		// Short, for the EFB app: the log has the folder.
		http.Error(w, reasonFor("", err), http.StatusServiceUnavailable)
	case errors.Is(err, ErrUnreadable):
		// Short too: the error may name the file by its full path, which
		// holds the Windows user name, and the answer goes to the plugins
		// of any package. The log has it.
		http.Error(w, unreadableReason, http.StatusServiceUnavailable)
	default:
		http.Error(w, err.Error(), http.StatusUnprocessableEntity)
	}
}

// formLimiter limits how often each form opens, see OpenVATSIM, under a
// lock of its own.
type formLimiter struct {
	mu sync.Mutex
	// opened is when each form last opened, by its form.
	opened map[form]openState
}

// start notes that f, filled in as key says, is being opened, for the
// EFB if efb, and returns since when: ErrBeingOpened while another
// request opens f, for up to OpeningFor, ErrJustOpened within openEvery
// of one that opened it filled in the same, ErrTooManyForms for the EFB
// once it opened formsPerHour times for it in the last hour.
func (l *formLimiter) start(f form, key string, efb bool) (time.Time, error) {
	l.mu.Lock()
	defer l.mu.Unlock()

	state := l.opened[f]
	state.efb.trim(time.Now())
	l.opened[f] = state

	switch {
	case state.opening && time.Since(state.since) < OpeningFor:
		return time.Time{}, ErrBeingOpened
	case key == state.key && !state.at.IsZero() && time.Since(state.at) < openEvery:
		return time.Time{}, ErrJustOpened
	case efb && len(state.efb) >= formsPerHour:
		return time.Time{}, ErrTooManyForms
	}

	state.opening, state.since = true, time.Now()
	l.opened[f] = state

	return state.since, nil
}

// done ends start's of since, and starts openEvery for f filled in as key
// says if it opened, counted for the EFB if efb. One taken over after
// OpeningFor leaves the state to the request that took it over.
func (l *formLimiter) done(f form, since time.Time, done bool, key string, efb bool) {
	l.mu.Lock()
	defer l.mu.Unlock()

	state := l.opened[f]
	if !state.since.Equal(since) {
		return
	}

	state.opening = false

	if done {
		state.at, state.key = time.Now(), key

		if efb {
			state.efb = append(state.efb, state.at)
		}
	}

	l.opened[f] = state
}

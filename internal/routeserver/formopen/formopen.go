// Package formopen opens VATSIM's flight plan form, SimBrief's dispatch
// page and Navigraph Charts in the PC's browser, filled in with a route, for the
// tray and for the EFB app's POSTs, which the route server hands it: how
// often each form opens, and why one didn't.
package formopen

import (
	"cmp"
	"errors"
	"fmt"
	"log"
	"net/http"
	"net/url"
	"slices"
	"strconv"
	"sync"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/flightplan"
	"github.com/saschagrunert/skydemon-connect/internal/forms"
	"github.com/saschagrunert/skydemon-connect/internal/position"
	"github.com/saschagrunert/skydemon-connect/internal/prose"
	"github.com/saschagrunert/skydemon-connect/internal/routeserver/pace"
	"github.com/saschagrunert/skydemon-connect/internal/webplan"
)

// RouteParam names, in a POST for a form, the route of the newest file
// the form is filled in with, by its number in the file, from 1, as the
// texts say "route 2 of 3": e.g. to plan the second flight in SimBrief
// before the first. Without it, the route handed out. The form alone gets
// that route: what the avionics, the EFB app and the GTN get stays as it
// is.
const RouteParam = "route"

// RevisionParam binds a route number to the save that offered it. Requests
// without a revision continue to use the newest file.
const RevisionParam = "revision"

// MaxRoute is the highest route number RouteParam takes: more than any
// file of SkyDemon's holds routes. The EFB app has it as text of its own:
// a test checks that they match.
const MaxRoute = 999

const (
	// OpenEvery is how often a form is opened at most: one tap more
	// doesn't open a second tab.
	OpenEvery = 5 * time.Second
	// OpeningFor is how long a form being opened holds up the next
	// request for it: Windows may never return from opening the browser,
	// and the form would never open again.
	OpeningFor = 2 * time.Minute
	// formsPerHour is how often each form opens for the EFB in an hour at
	// most: any MSFS package can send its POST, and each opens a browser
	// tab. The tray's, the pilot's own, aren't counted.
	formsPerHour = 20
)

// Form is a page filled in with the newest route, opened in the PC's
// browser.
type Form int

const (
	// VATSIM is VATSIM's flight plan form, to file the flight.
	VATSIM Form = iota
	// SimBrief is SimBrief's dispatch page, to plan it with the pilot's
	// own SimBrief account: the same plan, without the need for a
	// callsign.
	SimBrief
	// Charts is Navigraph Charts' page, which makes a flight of the route.
	Charts
)

// String is the form's name, for the log.
func (f Form) String() string {
	switch f {
	case SimBrief:
		return "SimBrief's dispatch page"
	case Charts:
		return "Navigraph Charts"
	case VATSIM:
	}

	return "VATSIM's flight plan form"
}

// Route is a route a form is filled in with, see Config.Route.
type Route struct {
	// Plan is the route as read, Codes the official codes of its points,
	// openAIP's or the sim's, see route.Point.Code, by index, for the
	// form's route, then of its first alternate, if any, and Title its
	// name for errors, see route.Route.Title.
	Plan  *flightplan.Route
	Codes []string
	// VFR are the sim's idents of the reporting points for VFR among them,
	// e.g. VP205, by the same index, "" for the others, and no longer than
	// Codes. Only SimBrief takes them.
	VFR   []string
	Title string
	// Number is which of its file's Count routes it is, from 1, and Name
	// names it among them for the log once its form opened, by the sim's
	// airports known then.
	Number, Count int
	Name          func() string
}

// simbriefCodes are Codes, and VFR for the points without one.
func (r *Route) simbriefCodes() []string {
	codes := slices.Clone(r.Codes)
	for i, id := range r.VFR {
		codes[i] = cmp.Or(codes[i], id)
	}

	return codes
}

// Config is what an Opener opens forms with, taken as New makes it. Its
// funcs may be called from any goroutine; a nil one of the SimBrief ones
// is for none.
type Config struct {
	// Log is where the Opener logs, after "route: ".
	Log *log.Logger
	// Open opens a URL in the PC's browser: without, none opens.
	Open func(string) error
	// Route is the route a form is filled in with: the route handed out
	// for number 0, else that of the newest file numbered number, see
	// RouteParam, of the save revision names, "" for the newest, see
	// RevisionParam; or why not: ErrRouteChanged for a revision not the
	// newest save's, ErrNoSuchRoute or ErrRouteSkipped for a number, or an
	// error Status answers.
	Route func(number int, revision string) (*Route, error)
	// Airports are the sim's airports now, which may wait, that the
	// form's aerodromes are found among.
	Airports func() []position.Airport
	// Stopping is why no form opens now, as the app stops, nil while one
	// may: asked before the route is read, and again before the browser
	// opens, as that may have taken a while. Open returns its error.
	Stopping func() error
	// Status is the status and the text Serve answers an error of Route's
	// or Stopping's with that isn't one of this package's, e.g. a short
	// one, without the path, for a folder that can't be read: 0 for the
	// error's own text, 422.
	Status func(err error) (int, string)
	// EFB is the EFB app's name in the log, which Serve opens the forms
	// for: those count for formsPerHour, also those Open opens for it.
	EFB string
	// SimBriefPounds is whether SimBrief's dispatch page gets the route's
	// fuel and baggage in pounds, else in kg, see forms.Plan.SimBrief.
	// Where it isn't known, or for nil, the aircraft tells, see
	// poundsLikely.
	SimBriefPounds func() (pounds, known bool)
	// SimBriefAirframes are the pilot's SimBrief airframes known for a
	// registration, see forms.Plan.SimBrief.
	SimBriefAirframes func(registration string) []forms.SimBriefAirframe
	// SimBriefOpened is called as SimBrief's dispatch page opened, with
	// the departure and the destination it was given, ICAO codes, "" for
	// none: nil for none.
	SimBriefOpened func(departure, destination string)
}

// Opener opens the forms, each at most as often as its limits let it,
// see start, under a lock of its own.
type Opener struct {
	cfg Config

	mu sync.Mutex
	// opened is when each form last opened, by its form.
	opened map[Form]openState
}

// New returns an Opener of cfg.
func New(cfg *Config) *Opener {
	return &Opener{cfg: *cfg, opened: map[Form]openState{}}
}

// simbriefFill is what SimBrief's page is filled in with besides the
// route: whether its weights go in pounds, see Config.SimBriefPounds,
// and the pilot's SimBrief airframes of the route's registration, see
// Config.SimBriefAirframes, none for none. VATSIM's form takes neither.
type simbriefFill struct {
	pounds    bool
	airframes []forms.SimBriefAirframe
}

// URL is f filled in with route as filled fills it in, but SimBrief's
// without the units and the airframes of the pilot's: e.g. for a test.
func (f Form) URL(route *Route, airports []position.Airport, now time.Time) (string, error) {
	u, _, _, err := f.filled(route, airports, now, simbriefFill{})

	return u, err
}

// filled is the form filled in with route, with its aerodromes among
// airports, to go off blocks shortly after now, or at the route's
// departure time, within a day of now, see forms.New, and the plan it is
// filled in with; SimBrief's with extra, and what it left out, as the log
// says it: for the URL's length the route's alternate, and what
// forms.Plan.SimBriefLink does. Charts' has no plan.
func (f Form) filled(
	route *Route,
	airports []position.Airport,
	now time.Time,
	extra simbriefFill,
) (string, *forms.Plan, []string, error) {
	if f == Charts {
		u, leftOut, err := chartsURL(route, airports)

		return u, nil, leftOut, err
	}

	fill, codes := forms.New, route.Codes
	if f == SimBrief {
		fill, codes = forms.Draft, route.simbriefCodes()
	}

	// No form for the route, e.g. one without a registration, or with
	// too many points.
	p, err := fill(route.Plan, airports, codes, now)
	if err != nil {
		return "", nil, nil, fmt.Errorf("%s: %w", route.Title, err)
	}

	var (
		u    string
		left forms.SimBriefLeftOut
	)

	if f == SimBrief {
		p.SimBriefPounds, p.SimBriefAirframes = extra.pounds, extra.airframes
		u, left, err = p.SimBriefLink()
	} else {
		p.EET = webplan.EET(route.Plan)
		u, err = p.URL()
	}

	switch {
	case errors.Is(err, forms.ErrTooLong) && len(route.Plan.Alternates) > 0:
		return f.withoutAlternate(route, airports, now, extra)
	case err != nil:
		return "", nil, nil, fmt.Errorf("%s: %w", route.Title, err)
	}

	return u, &p, leftOutTexts(&p, left), nil
}

// chartsURL is the address Navigraph Charts' page makes a flight of route by,
// with its aerodromes among airports, and what the log says of an end without a
// code: see forms.Charts.
func chartsURL(route *Route, airports []position.Airport) (string, []string, error) {
	made, err := forms.Charts(route.Plan, forms.ChartsCodes(route.Plan, route.Codes, airports))
	if err != nil {
		return "", nil, fmt.Errorf("%s: %w", route.Title, err)
	}

	if !made.Coded {
		return made.URL, []string{chartsNoCode}, nil
	}

	return made.URL, nil, nil
}

// withoutAlternate is filled, of route without its alternate, left out.
func (f Form) withoutAlternate(
	route *Route,
	airports []position.Airport,
	now time.Time,
	extra simbriefFill,
) (string, *forms.Plan, []string, error) {
	shorter, plan := *route, *route.Plan
	shorter.Plan, plan.Alternates = &plan, nil

	u, p, leftOut, err := f.filled(&shorter, airports, now, extra)

	return u, p, append(leftOut, alternateLeftOut), err
}

// leftOutTexts is what the log says of left, which SimBrief's page of p was
// opened without.
func leftOutTexts(p *forms.Plan, left forms.SimBriefLeftOut) []string {
	var out []string

	if left.Levels {
		out = append(out, fmt.Sprintf(levelsLeftOut, prose.Thousands(p.LevelFt)))
	}

	if left.Weights {
		out = append(out, weightsLeftOut)
	}

	if left.Alternate {
		out = append(out, alternateLeftOut)
	}

	return out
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
	efb     pace.Hourly
}

// Why a form didn't open.
var (
	// ErrJustOpened: it opened less than OpenEvery ago; ErrBeingOpened:
	// another request is opening it.
	ErrJustOpened  = errors.New("just opened")
	ErrBeingOpened = errors.New("being opened")
	// ErrTooManyForms: it opened formsPerHour times for the EFB in the
	// last hour.
	ErrTooManyForms = errors.New("opened too often in the last hour: try again later")
	ErrNotOpened    = errors.New("no browser opened")
	// ErrRouteChanged means the pick came from an earlier save.
	ErrRouteChanged = errors.New("the route file changed, pick the route again")
	// ErrBadRoute: RouteParam isn't a route number; ErrNoSuchRoute: the
	// newest file has no route of it; ErrRouteSkipped: it has one, which
	// can't be read.
	ErrBadRoute     = errors.New("not a route number")
	ErrNoSuchRoute  = errors.New("not in the file saved last")
	ErrRouteSkipped = errors.New("can't be read: see the log")
)

// key tells a form's fillings apart by what the route fills in, e.g. its
// aircraft and registration, and the points' codes, which may come later:
// the form for a fixed time, as the off-block time and the date move with
// the clock. The zero time is centuries before any route's departure
// time, which the form then leaves out too, so its minute, which may
// fill them, is added: a departure time corrected in SkyDemon opens.
// extra is as for filled: the units of SimBrief's weights and the airframe
// it names tell its fillings apart too.
func (f Form) key(route *Route, airports []position.Airport, extra simbriefFill) string {
	key, _, _, err := f.filled(route, airports, time.Time{}, extra)
	if err != nil {
		return "" // fails as the form does
	}

	if d := route.Plan.Departure; !d.IsZero() {
		key += " " + d.UTC().Truncate(time.Minute).Format(time.RFC3339)
	}

	return key
}

// Open opens f for the route of the newest file numbered number, 0 for
// the route handed out, see Config.Route, of the save revision names, ""
// for the newest, in the PC's browser, for client, as the log says,
// unless the same form opened within OpenEvery: one corrected in SkyDemon
// meanwhile, e.g. its registration, opens, and another route than the
// one that opened last at once. It may block while the browser starts.
// The limits, see start, are f's whichever route: only the key tells the
// routes apart.
func (o *Opener) Open(f Form, client string, number int, revision string) error {
	if o.cfg.Open == nil {
		return ErrNotOpened
	}

	err := o.cfg.Stopping()
	if err != nil {
		return err
	}

	route, err := o.cfg.Route(number, revision)
	if err != nil {
		return err
	}

	airports := o.cfg.Airports()
	extra := o.simbriefFillOf(f, route)
	key := f.key(route, airports, extra)

	efb := client == o.cfg.EFB

	since, err := o.start(f, key, efb)
	if err != nil {
		return err
	}

	done := false

	defer func() { o.done(f, since, done, key, efb) }()

	u, plan, leftOut, err := f.filled(route, airports, time.Now(), extra)
	if err != nil {
		return err
	}

	// Checked last: the route may have taken a while to read.
	err = o.cfg.Stopping()
	if err != nil {
		return err
	}

	err = o.cfg.Open(u)
	if err != nil {
		o.cfg.Log.Printf("route: %s: %v", f, err)

		return fmt.Errorf("%w: %w", ErrNotOpened, err)
	}

	done = true

	o.logOpened(f, client, route, plan, leftOut)

	return nil
}

// Serve opens f for r, the EFB app's POST, which the route server let
// through, of the route its RouteParam names, if any, see serveRoute: a
// route number that isn't one is 400.
func (o *Opener) Serve(w http.ResponseWriter, r *http.Request, f Form) {
	number, revision, err := RouteOf(r.URL.RawQuery)
	if err != nil {
		http.Error(w, err.Error(), http.StatusBadRequest)

		return
	}

	o.serveRoute(w, f, number, revision)
}

// StatusOf is the status and the text the EFB app's POST is answered with
// for err, why a form didn't open, or no route was picked: a
// form just opened, being opened or opened too often, 429, a stale
// selection, 409, a route the newest file hasn't, or can't read, 404, no
// browser opened, 500, and Route's and Stopping's other errors as
// Config's Status answers them, e.g. no route saved, 404, the app
// stopping, or SkyDemon's folder, or the newest route, that can't be
// read, this PC's trouble, 503; else a route the form can't be filled in
// with, the route's, 422.
func (o *Opener) StatusOf(err error) (int, string) {
	switch {
	case errors.Is(err, ErrJustOpened), errors.Is(err, ErrBeingOpened),
		errors.Is(err, ErrTooManyForms):
		return http.StatusTooManyRequests, err.Error()
	case errors.Is(err, ErrRouteChanged):
		return http.StatusConflict, err.Error()
	case errors.Is(err, ErrNoSuchRoute), errors.Is(err, ErrRouteSkipped):
		return http.StatusNotFound, err.Error()
	case errors.Is(err, ErrNotOpened):
		return http.StatusInternalServerError, ErrNotOpened.Error()
	}

	if status, text := o.cfg.Status(err); status != 0 {
		return status, text
	}

	return http.StatusUnprocessableEntity, err.Error()
}

// RouteOf is the number of the route that rawQuery, a POST's, names, see
// RouteParam, 0 without one, and the save that offered it, see
// RevisionParam, "" without: or ErrBadRoute, for a number that isn't one,
// or a revision that is empty, given twice or without a number.
func RouteOf(rawQuery string) (int, string, error) {
	// URL.Query silently drops malformed pairs, which would turn a bad
	// selection into a request for the route handed out.
	query, parseErr := url.ParseQuery(rawQuery)
	number, err := routeNumberOf(query)
	revisions := query[RevisionParam]

	if parseErr != nil || err != nil || len(revisions) > 1 ||
		(len(revisions) == 1 && (number == 0 || revisions[0] == "")) {
		return 0, "", ErrBadRoute
	}

	return number, query.Get(RevisionParam), nil
}

// logOpened logs that f opened for client, with which of its file's
// routes route is, where it holds several, how SimBrief's was given the
// aircraft, see forms.Plan.SimBriefAircraft, and what it left out, see
// filled; and tells of SimBrief's, see Config.SimBriefOpened.
func (o *Opener) logOpened(
	f Form,
	client string,
	route *Route,
	plan *forms.Plan,
	leftOut []string,
) {
	if route.Count > 1 {
		o.cfg.Log.Printf("route: %s opened for %s, route %d of %d (%s)", f, client,
			route.Number, route.Count, route.Name())
	} else {
		o.cfg.Log.Printf("route: %s opened for %s", f, client)
	}

	if f == SimBrief {
		o.cfg.Log.Printf("route: %s: %s", f, plan.SimBriefAircraft())

		if o.cfg.SimBriefOpened != nil {
			o.cfg.SimBriefOpened(plan.SimBriefAirports())
		}
	}

	for _, what := range leftOut {
		o.cfg.Log.Printf("route: %s: %s", f, what)
	}
}

// What the log says of a form that opened without the changes of altitude,
// the fuel and the baggage, or the alternate, see filled.
const (
	levelsLeftOut = "the changes of altitude are left out: SimBrief gets %s ft for all " +
		"of the route"
	weightsLeftOut = "the fuel and the baggage are left out, as the route has too many " +
		"points for them as well"
	alternateLeftOut = "the alternate is left out, as the route has too many points for it " +
		"as well"
	// chartsNoCode is said of a route of Charts' that Charts may not take.
	chartsNoCode = "an end without an ICAO code is its position, which Charts may not take"
)

// simbriefFillOf is what f is filled in with for route besides it, see
// simbriefFill: the zero for VATSIM's form, which takes none of it.
func (o *Opener) simbriefFillOf(f Form, route *Route) simbriefFill {
	if f != SimBrief {
		return simbriefFill{}
	}

	var (
		extra simbriefFill
		known bool
	)

	if o.cfg.SimBriefPounds != nil {
		extra.pounds, known = o.cfg.SimBriefPounds()
	}

	if !known {
		extra.pounds = forms.PoundsLikely(route.Plan)
	}

	if o.cfg.SimBriefAirframes != nil {
		extra.airframes = o.cfg.SimBriefAirframes(route.Plan.Aircraft.Registration)
	}

	return extra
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

// serveRoute opens f of the route of the newest file numbered number, 0
// for the route handed out, and says why not in the answer's text, see
// StatusOf.
func (o *Opener) serveRoute(w http.ResponseWriter, f Form, number int, revision string) {
	// The browser may take a while to start: no write timeout, which a
	// ResponseRecorder has none of to lift.
	_ = http.NewResponseController(w).SetWriteDeadline(time.Time{})

	err := o.Open(f, o.cfg.EFB, number, revision)
	if err == nil {
		w.WriteHeader(http.StatusNoContent)

		return
	}

	status, text := o.StatusOf(err)
	http.Error(w, text, status)
}

// start notes that f, filled in as key says, is being opened, for the
// EFB if efb, and returns since when: ErrBeingOpened while another
// request opens f, for up to OpeningFor, ErrJustOpened within OpenEvery
// of one that opened it filled in the same, ErrTooManyForms for the EFB
// once it opened formsPerHour times for it in the last hour.
func (o *Opener) start(f Form, key string, efb bool) (time.Time, error) {
	o.mu.Lock()
	defer o.mu.Unlock()

	state := o.opened[f]
	state.efb.Trim(time.Now())
	o.opened[f] = state

	switch {
	case state.opening && time.Since(state.since) < OpeningFor:
		return time.Time{}, ErrBeingOpened
	case key == state.key && !state.at.IsZero() && time.Since(state.at) < OpenEvery:
		return time.Time{}, ErrJustOpened
	case efb && len(state.efb) >= formsPerHour:
		return time.Time{}, ErrTooManyForms
	}

	state.opening, state.since = true, time.Now()
	o.opened[f] = state

	return state.since, nil
}

// done ends start's of since, and starts OpenEvery for f filled in as key
// says if it opened, counted for the EFB if efb. One taken over after
// OpeningFor leaves the state to the request that took it over.
func (o *Opener) done(f Form, since time.Time, done bool, key string, efb bool) {
	o.mu.Lock()
	defer o.mu.Unlock()

	state := o.opened[f]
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

	o.opened[f] = state
}

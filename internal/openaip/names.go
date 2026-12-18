package openaip

import (
	"context"
	"errors"
	"fmt"
	"log"
	"slices"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/ident"
	"github.com/saschagrunert/skydemon-connect/internal/position"
	"github.com/saschagrunert/skydemon-connect/internal/prose"
	"github.com/saschagrunert/skydemon-connect/internal/report"
	"github.com/saschagrunert/skydemon-connect/internal/route"
	"github.com/saschagrunert/skydemon-connect/internal/throttle"
)

// How far openAIP's item may be from SkyDemon's point, by the point's
// type.
const (
	// aerodromeM is as for the sim's airports.
	aerodromeM = position.AerodromeMatchM
	// radioAidM is as for the sim's VOR or NDB.
	radioAidM = position.MetersPerNM / 4
	// reportingM is a guess: SkyDemon's and openAIP's positions of a
	// reporting point differ more than a navaid's. The log tells how far
	// each was, to tune it by.
	reportingM = 300
	// unknownM is for a point SkyDemon knows no type of: only one right
	// on a reporting point gets its name.
	unknownM = 100
	// heldBackFor is how long a country of more than maxPages pages, of
	// items too large to keep, of a page too large to read, or one whose
	// items are all left out, isn't asked for again: it would be the same
	// again soon.
	heldBackFor = 24 * time.Hour
	// incompleteFor is how long a country whose answer wasn't all of the
	// list isn't asked for again: as long as the pages of a failed request
	// are kept, resumeFor, so that the next try starts anew, and a count
	// that changed while it was asked for, as openAIP's data was edited,
	// has settled.
	incompleteFor = resumeFor
	// maxTimeouts is how many requests in a row may time out before the
	// rest wait for the next try: a link that hangs would hold each for
	// the client's timeout.
	maxTimeouts = 2
)

// kind is what a point is looked up as.
type kind int

const (
	kindUnknown kind = iota
	kindAerodrome
	kindRadioAid
	kindReporting
	// kindOwn is a point of the pilot's own: one SkyDemon has on a town,
	// which openAIP has none of, or one of the pilot's user waypoints in
	// SkyDemon. It is looked up in nothing, also not as a reporting point
	// near it.
	kindOwn
)

// kindOf is the kind of SkyDemon's type: any it doesn't name is
// Unknown.
func kindOf(typ string) kind {
	switch {
	case route.IsType(typ, route.TypeAerodrome):
		return kindAerodrome
	case route.IsType(typ, route.TypeRadioAid):
		return kindRadioAid
	case route.IsType(typ, route.TypeReporting):
		return kindReporting
	case route.IsOwnType(typ):
		return kindOwn
	default:
		return kindUnknown
	}
}

// endpoints are what a kind is looked up in: a reporting point's airports
// too, for their ICAO codes.
func (k kind) endpoints() []Endpoint {
	switch k {
	case kindAerodrome:
		return []Endpoint{Airports}
	case kindRadioAid:
		return []Endpoint{Navaids}
	case kindReporting, kindUnknown:
		return []Endpoint{ReportingPoints, Airports}
	case kindOwn:
		return nil
	}

	return nil
}

// radiusM is how far a kind's item may be.
func (k kind) radiusM() float64 {
	switch k {
	case kindAerodrome:
		return aerodromeM
	case kindRadioAid:
		return radioAidM
	case kindReporting:
		return reportingM
	case kindUnknown:
		return unknownM
	case kindOwn:
		return 0
	}

	return 0
}

// takes reports whether an item of endpoint can be a point of kind k: a radio
// aid is an NDB or a VOR of any sort (openAIP's types 2 to 8), not a DME
// or TACAN alone. Filtered here, not in the request, which then needs no
// array parameter.
func (k kind) takes(endpoint Endpoint, item *Item) bool {
	switch k {
	case kindAerodrome:
		return endpoint == Airports
	case kindRadioAid:
		const ndb, dvortac = 2, 8

		return endpoint == Navaids && item.Type >= ndb && item.Type <= dvortac
	case kindReporting, kindUnknown:
		return endpoint == ReportingPoints
	case kindOwn:
		return false
	}

	return false
}

// lister is what a Namer asks: a Client, or a test's.
type lister interface {
	List(ctx context.Context, ep Endpoint, country string) ([]Item, error)
	// Backoff is how long it asks nothing more, 0 when it asks.
	Backoff() time.Duration
}

// Namer names points from openAIP, by the items of their countries: those
// kept, else asked for. The countries are those of the sim's airports
// near the points, see countriesOf.
type Namer struct {
	client lister
	cache  *Cache
	log    *log.Logger
	// airports are the sim's, nil or empty before it gave them.
	airports func() []position.Airport
	// now is time.Now, a test's clock.
	now func() time.Time
	// lastErr tells the last naming's error, "" for none.
	lastErr report.Changes

	mu sync.Mutex
	// lastNames are the names logged last.
	lastNames []route.Name
	// lastPoints are the points logCountries looked at last, and
	// lastLeft those with the countries left out then.
	lastPoints, lastLeft string
	// heldBack is until when a country's items of an endpoint aren't
	// asked for, see fetch, and failures those held back by
	// holdBackFailed, see heldFailure.
	heldBack map[need]time.Time
	failures map[need]failure
	// fetching are the countries' FIS sectors being fetched, see
	// sectors, memos those fetched that the cache may not keep, see memo,
	// and lastFIS is what FIS logged last.
	fetching map[need]*fetched
	memos    map[need]memo
	lastFIS  string
}

// NewNamer returns a namer that asks c, keeping countries' items in cache,
// with the sim's airports, and logging to l.
func NewNamer(c *Client, cache *Cache, airports func() []position.Airport, l *log.Logger) *Namer {
	return &Namer{
		client: c, cache: cache, log: l, airports: airports, now: time.Now,
		heldBack: map[need]time.Time{}, failures: map[need]failure{},
		fetching: map[need]*fetched{}, memos: map[need]memo{},
	}
}

// failure is a request's error that holds its need back, see
// holdBackFailed, and until when.
type failure struct {
	err   error
	until time.Time
}

// errNoAirports: the sim never gave its airports, by which the points'
// countries are told.
var errNoAirports = errors.New("the sim's airports, by which the route's countries are told, " +
	"aren't known yet; MSFS gives them once SkyDemonConnect connects")

// need is a country's items of an endpoint.
type need struct {
	ep      Endpoint
	country string
}

// wanted is what a route's points need of openAIP, see needsOf: needs,
// the countries' items of each endpoint; each, the countries of each
// point, see lookedUpCountries; kept, those asked for, see
// route.Busiest; and short, whether the sim's airports are fewer than a
// whole world's, position.WholeWorld, which may leave out countries.
type wanted struct {
	needs []need
	each  [][]string
	kept  []string
	short bool
}

// Kept is Names from the countries' items kept only, fresh or not,
// without asking openAIP: quick, for a route about to be served. A point
// whose countries aren't kept has no name.
func (n *Namer) Kept(points []route.Point) []route.Name {
	w, err := n.needsOf(points)
	if err != nil {
		return make([]route.Name, len(points))
	}

	items := map[Endpoint][]Item{}

	for _, want := range w.needs {
		kept, _, _ := n.cache.Get(want.ep, want.country)
		items[want.ep] = append(items[want.ep], kept...)
	}

	n.cache.retain(w.needs)

	return n.match(points, items)
}

var _ route.Peeker = (*Namer)(nil)

// Peek is Kept for a route that isn't about to be served, e.g. another
// of its file for a form: of the countries' items read, or their files,
// without keeping any read nor letting any go, see Cache.Peek, nor
// logging, so that the route served is named as it was.
func (n *Namer) Peek(points []route.Point) []route.Name {
	w, _, _, err := n.wantedOf(points)
	if err != nil {
		return make([]route.Name, len(points))
	}

	items := map[Endpoint][]Item{}

	for _, want := range w.needs {
		items[want.ep] = append(items[want.ep], n.cache.Peek(want.ep, want.country)...)
	}

	names, _ := matched(points, items)

	return names
}

// Names is a name for each of points, empty for those openAIP has nothing
// at, and how long to wait before asking again, 0 for all named that
// openAIP has. Requests run until app is done, countries are asked for
// until ctx is, e.g. for a newer route: a country being fetched is
// fetched whole, and kept. After a back-off error, see stops, or with ctx
// done, the rest come from the cache, if kept, and the wait is
// throttle.Retry's of the client's back-off; with ctx done it is 0.
// Without the sim's airports there are no names, and the wait is
// throttle.MinRetry, for them to come; so it is with fewer than a whole
// world's, as in MSFS's main menu, which may lack those that tell some
// points' countries. A country held back, see fetch, is asked for again
// once its wait is over, without another route.
func (n *Namer) Names(
	app, ctx context.Context,
	points []route.Point,
) ([]route.Name, time.Duration) {
	w, err := n.needsOf(points)
	if err != nil {
		if n.lastErr.Changed(err.Error()) {
			n.log.Printf("route: names from openAIP: %v", err)
		}

		return make([]route.Name, len(points)), throttle.MinRetry
	}

	items, failed := n.fetchAll(app, ctx, w.needs)

	// With ctx done, a newer route's files, which Kept read, stay.
	if ctx.Err() == nil {
		n.cache.retain(w.needs)
	}

	names := n.match(points, items)

	wait := n.heldBackFor(w.needs)
	if w.short {
		wait = throttle.Sooner(wait, throttle.MinRetry)
	}

	retries := throttle.Retries{
		Backoff: func() time.Duration { return n.client.Backoff() },
		LastErr: &n.lastErr,
		Tell: func(text string, retry time.Duration) {
			n.log.Printf("route: names from openAIP: %s; using those kept only, trying again in %s",
				text, retry.Round(time.Second))
		},
	}

	return names, retries.After(app, ctx, failed, wait)
}

// Near tells, for each of points looked up as a reporting point, a radio
// aid or one of no type, the item of the countries' items kept nearest to
// it within route.NearM that the point could be, e.g. `nearest openAIP
// reporting point "ECHO" 640 m away`, or that there is none, see
// route.Nearer, of a radio aid also why openAIP names none there, see
// radioAidNear, e.g. `no openAIP VOR or NDB within 0.25 NM, nearest
// openAIP navaid "RODING" (RDG) 740 m away`; "" for any other, and for
// all without the sim's airports. It asks openAIP nothing.
func (n *Namer) Near(points []route.Point) []string {
	out := make([]string, len(points))

	w, err := n.needsOf(points)
	if err != nil {
		return out
	}

	items := map[Endpoint][]Item{}
	have := map[need]bool{}

	for _, want := range w.needs {
		kept, _, _ := n.cache.Get(want.ep, want.country)
		items[want.ep] = append(items[want.ep], kept...)
		have[want] = len(kept) > 0
	}

	for i, p := range points {
		pointKind := kindOf(p.Type)

		what := "reporting point"

		switch pointKind {
		case kindReporting, kindUnknown:
		case kindRadioAid:
			out[i] = radioAidNear(p, w.each[i], w.kept, have, items)

			continue
		case kindAerodrome, kindOwn:
			continue
		}

		item, _, dist := nearestWithin(p, pointKind, items, route.NearM)
		if item == nil {
			out[i] = fmt.Sprintf("no openAIP %s within %s", what,
				position.DistanceText(route.NearM))

			continue
		}

		out[i] = fmt.Sprintf("nearest openAIP %s %q %s away", what, ident.Clean(item.Name),
			position.DistanceText(dist))
	}

	return out
}

// fetchAll is the items of needs, by endpoint, see fetch, asked for with
// app until ctx or app is done, one stops the requests, see stops, or
// maxTimeouts in a row timed out, and the requests' errors, see
// throttle.Fetches. One country failing otherwise, e.g. one openAIP
// doesn't take or by a request's timeout, doesn't keep the others from
// being asked for.
func (n *Namer) fetchAll(app, ctx context.Context, needs []need) (map[Endpoint][]Item, error) {
	items := map[Endpoint][]Item{}

	fetches := throttle.Fetches[need]{
		Fetch: func(ctx context.Context, want need, offline bool) (bool, error) {
			got, asked, err := n.fetch(ctx, want, offline)
			items[want.ep] = append(items[want.ep], got...)

			if !asked && err == nil {
				err = n.heldFailure(want)
			}

			return asked, err
		},
		// A request's own timeout is a context.DeadlineExceeded too: only
		// app done stops the others, or a few in a row.
		Stops:       func(err error) bool { return stops(err) || app.Err() != nil },
		MaxTimeouts: maxTimeouts,
	}

	err := fetches.All(app, ctx, needs)

	return items, err
}

// stops reports whether err, a back-off, stops the requests.
func stops(err error) bool {
	_, wait := errors.AsType[*throttle.WaitError](err)

	return errors.Is(err, ErrAuth) || errors.Is(err, ErrBlocked) || wait
}

// heldBackFor is how long until the first of needs held back, see fetch,
// is asked for again, 0 for none.
func (n *Namer) heldBackFor(needs []need) time.Duration {
	n.mu.Lock()
	defer n.mu.Unlock()

	var wait time.Duration

	for _, want := range needs {
		wait = throttle.Sooner(wait, n.heldBack[want].Sub(n.now()))
	}

	return wait
}

// needsOf is what points need of openAIP, see wanted, or errNoAirports;
// nothing for points looked up in nothing, e.g. towns and user waypoints
// alone.
func (n *Namer) needsOf(points []route.Point) (wanted, error) {
	w, none, left, err := n.wantedOf(points)
	if err == nil && w.each != nil {
		n.logCountries(points, none, left)
	}

	return w, err
}

// wantedOf is needsOf without its log: how many points have no country,
// and the countries left out, see route.Busiest, besides.
func (n *Namer) wantedOf(points []route.Point) (wanted, int, []string, error) {
	lookedUp := func(p route.Point) bool { return len(kindOf(p.Type).endpoints()) > 0 }
	if !slices.ContainsFunc(points, lookedUp) {
		return wanted{}, 0, nil, nil
	}

	var airports []position.Airport
	if n.airports != nil {
		airports = n.airports()
	}

	if len(airports) == 0 {
		return wanted{}, 0, nil, errNoAirports
	}

	each, none := lookedUpCountries(airports, points)
	kept, left := route.Busiest(each)

	var needs []need

	for i, countries := range each {
		for _, ep := range kindOf(points[i].Type).endpoints() {
			for _, country := range countries {
				want := need{ep: ep, country: country}
				if slices.Contains(kept, country) && !slices.Contains(needs, want) {
					needs = append(needs, want)
				}
			}
		}
	}

	return wanted{
		needs: needs, each: each, kept: kept, short: !position.IsWholeWorld(airports),
	}, none, left, nil
}

// lookedUpCountries are the countries of each of points by airports, see
// countriesOf, nil for a point looked up in nothing, and how many of the
// others have none.
func lookedUpCountries(airports []position.Airport, points []route.Point) ([][]string, int) {
	each := countriesOf(countryTable(), airports, points)
	none := 0

	for i := range each {
		// A point of the pilot's own is looked up in nothing: it needs no
		// country.
		if len(kindOf(points[i].Type).endpoints()) == 0 {
			each[i] = nil
		} else if len(each[i]) == 0 {
			none++
		}
	}

	return each, none
}

// logCountries logs how many of points have no country, none, once for
// the points' places: not again for names or levels added since; and the
// countries left out, see route.Busiest, once for those places and
// countries, which may change as the sim's airports come.
func (n *Namer) logCountries(points []route.Point, none int, left []string) {
	key := placesOf(points)
	leftKey := key + strings.Join(left, ",")

	n.mu.Lock()
	logged, loggedLeft := n.lastPoints == key, n.lastLeft == leftKey
	n.lastPoints, n.lastLeft = key, leftKey
	n.mu.Unlock()

	if none > 0 && !logged {
		n.log.Printf("route: names from openAIP: %d of %d points have no country, "+
			"no airport of the sim being within %d km", none, len(points), farKm)
	}

	if len(left) > 0 && !loggedLeft {
		n.log.Printf("route: names from openAIP: the route's points are in more than %d "+
			"countries; those only in %s have no name from openAIP", route.MaxCountries,
			strings.Join(left, ", "))
	}
}

// placesOf is what tells points' places and types from others', as
// logCountries logs them once for.
func placesOf(points []route.Point) string {
	var b strings.Builder

	for _, p := range points {
		fmt.Fprintf(&b, "%v %v %v;", p.Lat, p.Lon, p.Type)
	}

	return b.String()
}

// heldBackAfter is how long a country isn't asked for again after err,
// List's, 0 for an error to try again soon after, or none: heldBackFor
// for one that would be the same, incompleteFor for an answer that wasn't
// all of the list.
func heldBackAfter(err error) time.Duration {
	switch {
	case errors.Is(err, errTooManyPages), errors.Is(err, errTooLarge),
		errors.Is(err, errPageTooBig), errors.Is(err, errNoneUsable):
		return heldBackFor
	case errors.Is(err, errIncomplete):
		return incompleteFor
	}

	return 0
}

// fetch is want's items: kept and fresh, else asked for unless offline,
// else kept, if stale, and whether they were asked for. An error is the
// request's. A country of more than maxPages pages, whose items are all
// left out, or whose answer wasn't all of the list, see Client.List,
// isn't one, but is logged, and is held back, see heldBackAfter: asked
// for again and again, it may be the same, and cost as many requests,
// up to maxPages, each time. One that failed otherwise is held back for
// a while too, see holdBackFailed.
func (n *Namer) fetch(ctx context.Context, want need, offline bool) ([]Item, bool, error) {
	kept, fresh, ok := n.cache.Get(want.ep, want.country)

	n.mu.Lock()
	until := n.heldBack[want]
	n.mu.Unlock()

	if (ok && fresh) || offline || n.now().Before(until) {
		return kept, false, nil
	}

	if ctx.Err() != nil {
		return kept, false, fmt.Errorf("openAIP: %w", ctx.Err())
	}

	got, err := n.client.List(ctx, want.ep, want.country)
	if wait := heldBackAfter(err); wait > 0 {
		n.mu.Lock()
		n.heldBack[want] = n.now().Add(wait)
		n.mu.Unlock()

		n.log.Printf("route: %s: %v; using those kept of it, asking again in %s",
			topic(want.ep), err, wait)

		return kept, true, nil
	}

	if err != nil {
		n.holdBackFailed(ctx, want, err)

		return kept, true, err
	}

	n.checkFields(want, got)

	err = n.cache.Put(want.ep, want.country, got)
	if err != nil {
		n.log.Printf("route: %s: %v", topic(want.ep), err)
	}

	return got, true, nil
}

// holdBackFailed holds want back for throttle.RetryLater after err, a
// request's that failed otherwise than heldBackAfter's, e.g. openAIP's
// server down or a timeout, so that a naming tried again sooner, e.g.
// every throttle.MinRetry for the sim's airports, doesn't ask for it each
// time. Not without a key, nor while the client backs off by itself, nor
// with ctx done, as when quitting: that failure isn't openAIP's.
func (n *Namer) holdBackFailed(ctx context.Context, want need, err error) {
	if ctx.Err() != nil || errors.Is(err, ErrNoKey) || n.client.Backoff() > 0 {
		return
	}

	n.mu.Lock()
	n.heldBack[want] = n.now().Add(throttle.RetryLater)
	n.failures[want] = failure{err: err, until: n.heldBack[want]}
	n.mu.Unlock()
}

// heldFailure is the error that holds want back, see holdBackFailed,
// while it does, else nil: a naming in between fails as the one before,
// so that its error isn't told again as a new one, see throttle.Retries.
func (n *Namer) heldFailure(want need) error {
	n.mu.Lock()
	defer n.mu.Unlock()

	f, ok := n.failures[want]
	if !ok || !n.now().Before(f.until) {
		return nil
	}

	return f.err
}

// topic is what the log calls what ep's items are asked for: the FIS of
// Airspaces, else the names.
func topic(ep Endpoint) string {
	if ep == Airspaces {
		return "FIS from openAIP"
	}

	return "names from openAIP"
}

// checkFields logs a field that none of a country's items has, e.g. an
// airport's icaoCode: the API may name it otherwise, see apiItem, and a
// field missing makes no error, only fewer names or idents.
func (n *Namer) checkFields(want need, items []Item) {
	if len(items) == 0 {
		return
	}

	var missing []string

	switch want.ep {
	case Airports:
		if !slices.ContainsFunc(items, func(it Item) bool { return it.ICAO != "" }) {
			missing = append(missing, "icaoCode")
		}
	case Navaids:
		if !slices.ContainsFunc(
			items,
			func(it Item) bool { return kindRadioAid.takes(Navaids, &it) },
		) {
			missing = append(missing, "type")
		}

		if !slices.ContainsFunc(items, func(it Item) bool { return it.Identifier != "" }) {
			missing = append(missing, "identifier")
		}
	case ReportingPoints, Airspaces:
	}

	for _, field := range missing {
		n.log.Printf("route: names from openAIP: none of the %d %s of %s has the field %s; "+
			"openAIP may call it otherwise", len(items), want.ep, want.country, field)
	}
}

// match names each point by the nearest item it takes within its kind's
// radius, and logs how many were named, and how far each was, unless the
// names are those logged last.
func (n *Namer) match(points []route.Point, items map[Endpoint][]Item) []route.Name {
	names, dists := matched(points, items)

	n.mu.Lock()
	same := slices.Equal(names, n.lastNames)
	n.lastNames = names
	n.mu.Unlock()

	if !same {
		n.logNames(points, names, dists)
	}

	return names
}

// matched is match's names of points among items, and how far each is
// from its item, without the log.
func matched(points []route.Point, items map[Endpoint][]Item) ([]route.Name, []float64) {
	icao := map[string]string{}

	for _, a := range items[Airports] {
		if a.ID != "" && ident.Valid(a.ICAO) {
			icao[a.ID] = a.ICAO
		}
	}

	names := make([]route.Name, len(points))
	dists := make([]float64, len(points))

	for i, p := range points {
		it, ep, dist := nearest(p, kindOf(p.Type), items)
		if it != nil {
			names[i], dists[i] = nameOf(it, ep, icao), dist
		}
	}

	return names, dists
}

// logNames logs the points named, how far openAIP's item was, and how
// many.
func (n *Namer) logNames(points []route.Point, names []route.Name, dists []float64) {
	named := 0

	for i, name := range names {
		if name.Name == "" {
			continue
		}

		named++

		n.log.Printf("route: point %d (%s) is openAIP's %q, %.0f m away",
			i+1, points[i].Type, name.Name, dists[i])
	}

	if named > 0 {
		n.log.Printf("route: names of %d of %d points from openAIP (www.openaip.net)",
			named, len(points))
	}
}

// radioAidNear is what openAIP's data kept tells of p, a radio aid of
// countries, kept those of the route asked for, have those of their
// navaids kept that have any, and items those kept: why openAIP names
// none at p, or the navaid it names p by, see Namer.Near. The why is
// that p has no country, its countries were left out or none of their
// navaids are kept, that openAIP's VOR or NDB within the radius has no
// name, that only a DME or TACAN is within it, the nearest VOR or NDB
// farther, or none within route.NearM; with what is missing besides,
// e.g. "; openAIP has no navaids of CZ fetched or kept".
func radioAidNear(
	p route.Point,
	countries, kept []string,
	have map[need]bool,
	items map[Endpoint][]Item,
) string {
	var asked, left, missing []string

	for _, c := range countries {
		switch {
		case !slices.Contains(kept, c):
			left = append(left, c)
		case !have[need{ep: Navaids, country: c}]:
			missing = append(missing, c)
		default:
			asked = append(asked, c)
		}
	}

	var besides []string

	if len(missing) > 0 {
		besides = append(besides, "openAIP has no navaids of "+strings.Join(missing, ", ")+
			" fetched or kept")
	}

	if len(left) > 0 {
		besides = append(besides, fmt.Sprintf("%s left out of openAIP's, the route being in "+
			"more than %d countries", strings.Join(left, ", "), route.MaxCountries))
	}

	switch {
	case len(countries) == 0:
		return fmt.Sprintf("no country for openAIP, no airport of the sim being within %d km",
			farKm)
	case len(asked) == 0:
		return strings.Join(besides, "; ")
	}

	return strings.Join(append([]string{radioAidItem(p, items)}, besides...), "; ")
}

// radioAidItem is what openAIP's navaids tell of p, a radio aid: the VOR
// or NDB it names p by, as `nearest openAIP navaid "RODING" (RDG) 12 m
// away`, else why none, see radioAidNear.
func radioAidItem(p route.Point, items map[Endpoint][]Item) string {
	radius := strconv.FormatFloat(float64(radioAidM)/position.MetersPerNM, 'f', -1, 64) + " NM"

	item, _, dist := nearestWithin(p, kindRadioAid, items, route.NearM)
	if item != nil && dist <= radioAidM {
		if ident.Clean(item.Name) == "" {
			return fmt.Sprintf("openAIP's VOR or NDB %s away has no name",
				position.DistanceText(dist))
		}

		return fmt.Sprintf("nearest openAIP navaid %s %s away", navaidText(item),
			position.DistanceText(dist))
	}

	if other := nearestOther(p, items[Navaids]); other != nil {
		return fmt.Sprintf("only an openAIP DME or TACAN within %s: %s %s away", radius,
			navaidText(other),
			position.DistanceText(position.DistanceM(p.Lat, p.Lon, other.Lat, other.Lon)))
	}

	if item == nil {
		return "no openAIP VOR or NDB within " + position.DistanceText(route.NearM)
	}

	return fmt.Sprintf("no openAIP VOR or NDB within %s, nearest openAIP navaid %s %s away",
		radius, navaidText(item), position.DistanceText(dist))
}

// nearestOther is the navaid of navaids within radioAidM of p that no
// radio aid takes, e.g. a DME alone, the nearest; nil without.
func nearestOther(p route.Point, navaids []Item) *Item {
	var best *Item

	bestM := float64(radioAidM)

	for i := range navaids {
		item := &navaids[i]
		if kindRadioAid.takes(Navaids, item) {
			continue
		}

		if d := position.DistanceM(p.Lat, p.Lon, item.Lat, item.Lon); d <= bestM {
			best, bestM = item, d
		}
	}

	return best
}

// navaidText is how the log names navaid item: its name, quoted, and its
// identifier, e.g. `"RODING" (RDG)`.
func navaidText(item *Item) string {
	text := strconv.Quote(ident.Clean(item.Name))
	if id := ident.Clean(item.Identifier); id != "" {
		text += " (" + id + ")"
	}

	return text
}

// nearest is the item nearest to p of those pointKind takes, within its
// radius, the item's endpoint and its distance in metres; nil without.
func nearest(p route.Point, pointKind kind, items map[Endpoint][]Item) (*Item, Endpoint, float64) {
	return nearestWithin(p, pointKind, items, pointKind.radiusM())
}

// nearestWithin is nearest within maxM metres.
func nearestWithin(
	p route.Point, pointKind kind, items map[Endpoint][]Item, maxM float64,
) (*Item, Endpoint, float64) {
	var (
		best   *Item
		bestEp Endpoint
	)

	bestM := maxM

	for _, endpoint := range pointKind.endpoints() {
		for i := range items[endpoint] {
			item := &items[endpoint][i]
			// A little over bestM still compares: the latitude's distance
			// may round above an equal haversine one, a tie the later
			// item wins.
			if position.LatDistanceM(p.Lat, item.Lat) > bestM+1e-6 ||
				!pointKind.takes(endpoint, item) {
				continue
			}

			if d := position.DistanceM(p.Lat, p.Lon, item.Lat, item.Lon); d <= bestM {
				best, bestEp, bestM = item, endpoint, d
			}
		}
	}

	return best, bestEp, bestM
}

// nameOf is item's name, a reporting point's with the ICAO code of its
// first airport that has one, e.g. "ECHO (EDQD)". The ident is an
// airport's ICAO code or a navaid's identifier, which are its code too,
// else made from the name, without a code. A name is route.FromOpenAIP's.
func nameOf(item *Item, endpoint Endpoint, icao map[string]string) route.Name {
	name := ident.Clean(item.Name)
	if name == "" {
		return route.Name{}
	}

	switch endpoint {
	case Airports:
		if ident.Valid(item.ICAO) {
			return route.Name{
				Name:  name,
				Ident: item.ICAO,
				Code:  item.ICAO,
				From:  route.FromOpenAIP,
			}
		}
	case Navaids:
		if ident.Valid(item.Identifier) {
			return route.Name{
				Name: name, Ident: item.Identifier, Code: item.Identifier, From: route.FromOpenAIP,
			}
		}
	case ReportingPoints:
		for _, id := range item.Airports {
			if code := icao[id]; code != "" {
				// Cut to leave room for the code: a name is
				// ident.MaxName characters at most.
				suffix := " (" + code + ")"

				return route.Name{
					Name:  prose.OneLine(name, ident.MaxName-len(suffix)) + suffix,
					Ident: ident.Of(name),
					From:  route.FromOpenAIP,
				}
			}
		}
	case Airspaces:
	}

	return route.Name{Name: name, Ident: ident.Of(name), From: route.FromOpenAIP}
}

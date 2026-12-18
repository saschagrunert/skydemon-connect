package geonames

import (
	"context"
	"errors"
	"io/fs"
	"log"
	"maps"
	"math"
	"slices"
	"strings"
	"sync"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/diskcache"
	"github.com/saschagrunert/skydemon-connect/internal/ident"
	"github.com/saschagrunert/skydemon-connect/internal/places"
	"github.com/saschagrunert/skydemon-connect/internal/report"
	"github.com/saschagrunert/skydemon-connect/internal/route"
	"github.com/saschagrunert/skydemon-connect/internal/throttle"
)

const (
	// townM is how far GeoNames' place may be from SkyDemon's town: a
	// town's centre, which SkyDemon and GeoNames may put a few hundred
	// metres apart, but less than the next village.
	townM = 1000
	// borderM bounds how much farther than the nearest place one of
	// another country is, less, for a town to be taken as in both, as near
	// a border: about as near, not merely the next country over.
	borderM = 3000
	// noListFor is how long a country GeoNames has no list of, or a
	// list that can't be used of, isn't asked for again.
	noListFor = 24 * time.Hour
)

// foundTown is a town's name from GeoNames, "" for none, how far
// GeoNames' place is from it, and which list it is of, e.g. "GeoNames AT"
// or "GeoNames cities500".
type foundTown struct {
	Name string
	M    float64
	From string
}

// namesOf are the names of towns: GeoNames' name, cleaned by ident.Clean,
// and an ident made of it by ident.OfPlace, without a code, as it isn't one;
// empty for a point without.
func namesOf(towns []foundTown) []route.Name {
	names := make([]route.Name, len(towns))

	for i, town := range towns {
		if name := ident.Clean(town.Name); name != "" {
			names[i] = route.Name{Name: name, Ident: ident.OfPlace(name), From: route.FromGeoNames}
		}
	}

	return names
}

// lister is what a Namer fetches from: a Client, or a test's.
type lister interface {
	Country(ctx context.Context, country, dir string) (Dump, error)
	// Backoff is how long it asks nothing more, 0 when it asks.
	Backoff() time.Duration
}

// Namer names towns from GeoNames: by the populated places of their
// countries, kept or fetched, else by the bundled places of 500 people or
// more. A town's countries are those of the bundled places nearest to it,
// see countriesAt, so none is needed but the bundled file.
type Namer struct {
	bundled *places.Places
	client  lister
	cache   *Cache
	log     *log.Logger
	// now is time.Now, a test's clock.
	now func() time.Time
	// lastErr tells the last naming's error, "" for none, and lastLeft
	// the countries left out last, see countriesOf.
	lastErr, lastLeft report.Changes
	// reading lets one goroutine at a time read a country's places, see
	// read.
	reading diskcache.Loads[string]

	mu sync.Mutex
	// lists are the countries' places read, by their codes.
	lists map[string]list
	// lastNames are the names logged last.
	lastNames []route.Name
	// noList is until when a country GeoNames has no list of isn't asked
	// for.
	noList map[string]time.Time
	// failures are the countries whose fetch failed otherwise, held back
	// by holdBackFailed, and until when.
	failures map[string]failure
}

// failure is a fetch's error, and until when its country is held back
// after it, and the back-off of a download held on this PC, see
// holdBackFailed, none for another error.
type failure struct {
	err   error
	until time.Time
	held  throttle.Backoff
}

// list is a country's places, and when they were fetched.
type list struct {
	places  *places.Places
	fetched time.Time
}

// NewNamer returns a namer of the bundled places that fetches countries'
// places with c, keeps them in cache, and logs to l.
func NewNamer(bundled *places.Places, c *Client, cache *Cache, l *log.Logger) *Namer {
	n := &Namer{
		bundled: bundled, cache: cache, log: l, now: time.Now,
		lists: map[string]list{}, noList: map[string]time.Time{}, failures: map[string]failure{},
	}

	// Without a client nothing is fetched: a nil *Client isn't a nil
	// lister.
	if c != nil {
		n.client = c
	}

	return n
}

// Local are the names of points, see local: quick, as a route is read.
// It logs nothing of them, nor changes the names logged last: it names
// every route of a file, not only the one served, which Kept and Names
// log.
func (n *Namer) Local(points []route.Point) []route.Name { return namesOf(n.local(points)) }

// Kept are the names of points, see kept: for a route about to be served.
func (n *Namer) Kept(points []route.Point) []route.Name { return n.logged(n.kept(points)) }

var _ route.Peeker = (*Namer)(nil)

// Peek is Local, for a route that isn't about to be served, e.g. another
// of its file for a form: it neither reads the places kept on disk, as
// Kept does, nor logs, so that the route served is named and logged as it
// was.
func (n *Namer) Peek(points []route.Point) []route.Name { return n.Local(points) }

// Names are the names of points, see towns, and how long to wait before
// naming them again.
func (n *Namer) Names(app, ctx context.Context, points []route.Point) (
	[]route.Name, time.Duration,
) {
	found, wait := n.towns(app, ctx, points)

	return n.logged(found), wait
}

// logged are the names of found, see namesOf. The points named are
// logged, unless they are those logged last.
func (n *Namer) logged(found []foundTown) []route.Name {
	names := namesOf(found)

	n.mu.Lock()
	same := slices.Equal(names, n.lastNames)
	n.lastNames = names
	n.mu.Unlock()

	if same {
		return names
	}

	named := 0

	for i, name := range names {
		if name.Name == "" {
			continue
		}

		named++

		n.log.Printf("route: point %d (Town) is GeoNames' %q, %.0f m away, of %s",
			i+1, name.Name, found[i].M, found[i].From)
	}

	if named > 0 {
		n.log.Printf("route: names of %d of %d points from GeoNames (geonames.org)",
			named, len(names))
	}

	return names
}

// local is a foundTown for each of points, from the countries' places
// read and the bundled ones only. All but towns have none.
func (n *Namer) local(points []route.Point) []foundTown {
	n.mu.Lock()
	lists := maps.Clone(n.lists)
	n.mu.Unlock()

	towns := make([]foundTown, len(points))

	for i, pt := range points {
		if isTown(pt) {
			towns[i] = n.town(lists, pt.Lat, pt.Lon)
		}
	}

	return towns
}

// kept is local after reading the places kept of the towns' countries,
// fresh or not, without fetching any.
func (n *Namer) kept(points []route.Point) []foundTown {
	countries, _ := n.countriesOf(points)
	for _, country := range countries {
		n.read(country)
	}

	return n.local(points)
}

// towns is kept after fetching the places of the towns' countries that
// aren't kept or not fresh, one after the other, and how long to wait
// before naming them again, 0 once all are. Fetches run until app is
// done, countries are fetched until ctx is, e.g. for a newer route. A
// route without towns fetches nothing. After a back-off, see stops, or
// with ctx done, the rest are as kept, if they are, and the wait is
// throttle.Retry's of the client's back-off; with ctx done it is 0. A
// country GeoNames has no list of, see fetch, is fetched again once its
// wait is over, without another route.
func (n *Namer) towns(app, ctx context.Context, points []route.Point) ([]foundTown, time.Duration) {
	countries, left := n.countriesOf(points)
	if text := strings.Join(left, ", "); n.lastLeft.Changed(text) && text != "" {
		n.log.Printf("route: town names from GeoNames: the route's towns are in more than %d "+
			"countries; those of %s are named from the places bundled", route.MaxCountries, text)
	}

	failed := n.updateAll(app, ctx, countries)

	// With ctx done, a newer route's places, which kept read, stay.
	if ctx.Err() == nil {
		n.retain(countries)
	}

	towns := n.local(points)

	retries := throttle.Retries{
		// Called only after a fetch failed: without a client, none is
		// fetched.
		Backoff: func() time.Duration { return n.client.Backoff() },
		LastErr: &n.lastErr,
		Tell: func(text string, retry time.Duration) {
			using := "the places kept"
			if !n.allKept(countries) {
				using = "the places bundled where none are kept"
			}

			n.log.Printf("route: town names from GeoNames: %s; using %s, trying again in %s",
				text, using, retry.Round(time.Second))
		},
	}

	return towns, retries.After(app, ctx, failed, n.noListWait(countries))
}

// retain drops the places read but those of countries, a route's, as
// openAIP's Cache.retain does: a country flown in before, e.g. a large
// one of tens of MB, isn't held for the rest of the session. Kept on
// disk, its places are read again once a route needs them.
func (n *Namer) retain(countries []string) {
	n.mu.Lock()
	defer n.mu.Unlock()

	for country := range n.lists {
		if !slices.Contains(countries, country) {
			delete(n.lists, country)
		}
	}
}

// noListWait is how long until the first of countries GeoNames had no
// list of, see fetch, or held back after a failure, see holdBackFailed,
// is fetched again, 0 for none.
func (n *Namer) noListWait(countries []string) time.Duration {
	n.mu.Lock()
	defer n.mu.Unlock()

	var wait time.Duration

	for _, country := range countries {
		wait = throttle.Sooner(wait, n.noList[country].Sub(n.now()))
		wait = throttle.Sooner(wait, n.failures[country].until.Sub(n.now()))
	}

	return wait
}

// allKept reports whether the places of all countries are read.
func (n *Namer) allKept(countries []string) bool {
	n.mu.Lock()
	defer n.mu.Unlock()

	for _, country := range countries {
		if _, kept := n.lists[country]; !kept {
			return false
		}
	}

	return true
}

// updateAll updates the countries' places, see update, with app until
// ctx is done or one stops the fetches, see stops, and returns the
// fetches' errors, each once, see throttle.Fetches.
func (n *Namer) updateAll(app, ctx context.Context, countries []string) error {
	fetches := throttle.Fetches[string]{
		Fetch:       n.update,
		Stops:       stops,
		MaxTimeouts: 0,
	}

	return fetches.All(app, ctx, countries)
}

// stops reports whether err stops the fetches: a back-off, or app done.
func stops(err error) bool {
	return errors.Is(err, errBackOff) || errors.Is(err, context.Canceled) ||
		errors.Is(err, context.DeadlineExceeded)
}

// update makes a country's places read fresh, kept or else fetched
// unless offline, and whether they were fetched: an error is the
// fetch's, and the places kept, if any, stay. Places fetched at a time
// ahead, by a clock that was wrong then, aren't fresh. A country held
// back after a failure, see holdBackFailed, isn't fetched, but fails as
// it did, so that its error isn't told again as a new one, see
// throttle.Retries.
func (n *Namer) update(ctx context.Context, country string, offline bool) (bool, error) {
	n.read(country)

	n.mu.Lock()
	kept, ok := n.lists[country]
	until := n.noList[country]
	held := n.failures[country]
	n.mu.Unlock()

	if ok && diskcache.Fresh(kept.fetched, n.now(), freshFor) || offline || n.now().Before(until) ||
		n.client == nil {
		return false, nil
	}

	if n.now().Before(held.until) {
		return false, held.err
	}

	err := n.fetch(ctx, country)
	n.holdBackFailed(ctx, country, err)

	return true, err
}

// holdBackFailed holds a country back for throttle.RetryLater after err,
// its fetch's, as openAIP's Namer does, e.g. after GeoNames' server
// failed or offline, so that each newer route, e.g. each save in
// SkyDemon, doesn't fetch it again at once. A download that came but was
// held on this PC, a *fs.PathError, e.g. as a virus scanner checks each
// for longer than ReadZip waits, is held back twice as long each time
// again, up to maxSlowBackoff, as one that broke off is: it isn't
// downloaded again and again for nothing. Not after a back-off, as the
// client holds back by itself then, nor with ctx done, as when quitting:
// that failure isn't GeoNames'. Without err, it is held back no more.
func (n *Namer) holdBackFailed(ctx context.Context, country string, err error) {
	if err != nil && (ctx.Err() != nil || errors.Is(err, errBackOff) || n.client.Backoff() > 0) {
		return
	}

	n.mu.Lock()
	defer n.mu.Unlock()

	if err == nil {
		delete(n.failures, country)

		return
	}

	wait := throttle.RetryLater

	var held throttle.Backoff
	if _, ok := errors.AsType[*fs.PathError](err); ok {
		held = n.failures[country].held
		held.Min, held.Max = throttle.RetryLater, maxSlowBackoff
		wait = held.Next()
	}

	n.failures[country] = failure{err: err, until: n.now().Add(wait), held: held}
}

// fetch fetches a country's places, and keeps them: an error is the
// fetch's. One that would be the same if fetched again soon, as there is
// no list or it can't be used, isn't one, but is logged, and the country
// isn't fetched again for noListFor; its places kept, if any, stay.
func (n *Namer) fetch(ctx context.Context, country string) error {
	dump, err := n.client.Country(ctx, country, n.cache.Downloads())
	if err != nil && !errors.Is(err, ErrNoCountry) && !errors.Is(err, ErrUnusable) {
		return err
	}

	var p *places.Places
	if err == nil {
		p, err = n.cache.Put(country, dump)
	}

	// Not to be fetched again soon, as it would be the same.
	if p == nil {
		n.mu.Lock()
		n.noList[country] = n.now().Add(noListFor)
		_, kept := n.lists[country]
		n.mu.Unlock()

		from := "bundled"
		if kept {
			from = "kept"
		}

		n.log.Printf("route: town names from GeoNames: %v; the towns of %s are named "+
			"from the places %s, asking again in %s", err, country, from, noListFor)

		return nil
	}

	if err != nil {
		n.log.Printf("route: town names from GeoNames: %v", err)
	}

	n.mu.Lock()
	n.lists[country] = list{places: p, fetched: n.now()}
	n.mu.Unlock()

	n.log.Printf("route: town names from GeoNames: %d places of %s, of %s, fetched "+
		"(%d lines left out)", p.Len(), country, dump.Date, dump.Skipped)

	return nil
}

// read reads a country's places kept, if they aren't read yet. One
// goroutine at a time reads them: another, e.g. a newer route's Kept
// while the names of the one before are looked up, waits for it and
// finds them read, rather than reading the same file at once.
func (n *Namer) read(country string) {
	defer n.reading.Lock(country)()

	n.mu.Lock()
	_, ok := n.lists[country]
	n.mu.Unlock()

	if ok {
		return
	}

	p, fetched, ok := n.cache.Get(country)
	if !ok {
		return
	}

	n.mu.Lock()
	defer n.mu.Unlock()

	// Fetched meanwhile, newer.
	if _, had := n.lists[country]; !had {
		n.lists[country] = list{places: p, fetched: fetched}
	}
}

// town is the foundTown at lat, lon, see places.Best, of the places within
// townM: of a country's places where they are read, else the bundled.
func (n *Namer) town(lists map[string]list, lat, lon float64) foundTown {
	near := n.bundled.Within(lat, lon, townM, func(country string) bool {
		_, read := lists[country]

		return !read
	})

	from := slices.Repeat([]string{n.bundled.Source}, len(near))

	for _, country := range slices.Sorted(maps.Keys(lists)) {
		p := lists[country].places
		more := p.Within(lat, lon, townM, nil)
		near = append(near, more...)
		from = append(from, slices.Repeat([]string{p.Source}, len(more))...)
	}

	i := places.Best(near)
	if i < 0 {
		return foundTown{}
	}

	return foundTown{Name: near[i].Name, M: near[i].M, From: from[i]}
}

// countriesOf are the countries of points' towns, see countriesAt, in
// the route's order, each once, those of the most towns of at most
// route.MaxCountries, see route.Busiest, and those left out: their towns
// are named from the bundled places, as their lists aren't read.
func (n *Namer) countriesOf(points []route.Point) ([]string, []string) {
	var each [][]string

	for _, pt := range points {
		if isTown(pt) {
			each = append(each, n.countriesAt(pt.Lat, pt.Lon))
		}
	}

	return route.Busiest(each)
}

// countriesAt are the countries of a town at lat, lon: that of the
// nearest bundled place with one, as far as Within looks, 50 km, and
// another's, of a place less than borderM farther, as near a border; none
// without a place.
func (n *Namer) countriesAt(lat, lon float64) []string {
	near := n.bundled.Within(lat, lon, math.Inf(1), func(country string) bool {
		return country != ""
	})
	if len(near) == 0 {
		return nil
	}

	first := near[0]

	for _, other := range near[1:] {
		if other.M >= first.M+borderM {
			break
		}

		if other.Country != first.Country {
			return []string{first.Country, other.Country}
		}
	}

	return []string{first.Country}
}

// isTown reports whether SkyDemon has pt on a town.
func isTown(pt route.Point) bool { return pt.Is(route.TypeTown) }

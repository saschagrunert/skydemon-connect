package openaip

import (
	"cmp"
	"context"
	"errors"
	"fmt"
	"math"
	"strings"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/diskcache"
	"github.com/saschagrunert/skydemon-connect/internal/position"
	"github.com/saschagrunert/skydemon-connect/internal/route"
)

const (
	// The highest lower limits of a FIS sector taken for an airport's:
	// GND, or as high above it or the sea. A FIS sector mostly reaches
	// from GND to a flight level; one from higher up is the upper
	// airspace's, not that of a departure or an arrival.
	maxLowerAGLFt = 1000
	maxLowerMSLFt = 3000
	// fisRetry is how long a country's FIS sectors aren't asked for again
	// after a request for them failed: they are asked for as a cockpit
	// set-up asks, which any program may do.
	fisRetry = 5 * time.Minute
)

// Errors of FIS.
var (
	// errNoCountry: neither the ICAO code nor the sim's airports tell the
	// place's country.
	errNoCountry = fmt.Errorf("no country for openAIP, no airport of the sim being within %d km",
		farKm)
	// errNoSector: none of the countries' FIS sectors covers the place
	// from low enough, see Sector.low.
	errNoSector = errors.New("no FIS sector of openAIP's covers it from GND, " +
		"1000 ft AGL or 3000 ft MSL")
	// errNoneAloft: none covers it at the aircraft's altitude.
	errNoneAloft = errors.New("no FIS sector of openAIP's covers it at its altitude")
	// errNotYet: a country's FIS sectors weren't fetched before ctx was
	// done; they are fetched on, for the next time. errHeldBack: a
	// country's aren't asked for now, see Namer.fetch and fisRetry, and
	// none are kept.
	errNotYet   = errors.New("aren't fetched yet")
	errHeldBack = errors.New("aren't asked for now, see the log")
	// errFailed: a request of a country's failed, and none are kept.
	errFailed = errors.New("couldn't be fetched")
)

// sectorState is how far a country's FIS sectors are known, see
// Namer.sectors.
type sectorState int

const (
	// sectorsKnown: kept, or fetched, also none.
	sectorsKnown sectorState = iota
	// sectorsNotYet: being fetched still.
	sectorsNotYet
	// sectorsHeldBack: not asked for now, and none kept.
	sectorsHeldBack
	// sectorsFailed: a request failed, and none kept.
	sectorsFailed
)

// fetched is the end of a request of a country's FIS sectors, see
// Namer.fetchSectors: its items, also those kept where it failed, how
// far they are known, and, of one failed, how long until it is sent
// again; done is closed once they are set.
type fetched struct {
	done  chan struct{}
	items []Item
	state sectorState
	retry time.Duration
}

// memo is a country's FIS sectors fetched, and when, kept in memory for
// a cache that keeps none, e.g. without a folder, or couldn't write
// them, see Namer.memo.
type memo struct {
	items []Item
	at    time.Time
}

// FIS is openAIP's FIS at a place: the frequency of the FIS sector over
// it, MHz, the name of it, Station, e.g. "LANGEN INFORMATION", "" for
// none, and the sector, e.g. "ALPINE AREA FIS LANGEN", with its lower
// and upper limit, as Limit.String says them. EdgeNM is, of an
// aircraft's, see Namer.FISAloft, how far the nearest edge of a sector
// is, and LimitFt how far up or down the nearest lower or upper limit of
// one over or below it, where another FIS may begin; 0 of an airport's.
type FIS struct {
	MHz     float64
	Station string
	Sector  string
	Lower   string
	Upper   string
	EdgeNM  float64
	LimitFt float64
}

// low reports whether s reaches down to an airport, see maxLowerAGLFt.
func (s *Sector) low() bool {
	switch s.Lower.Datum {
	case DatumGND:
		return s.Lower.Ft <= maxLowerAGLFt
	case DatumMSL:
		return s.Lower.Ft <= maxLowerMSLFt
	case DatumSTD:
	}

	return false
}

// at reports whether s reaches over altFt, feet above the sea, by the
// feet of its limits, whatever they are above.
func (s *Sector) at(altFt float64) bool {
	return s.Lower.Ft <= altFt && altFt <= s.Upper.Ft
}

// aloft is covering at altFt, an aircraft's, with the FIS's EdgeNM and
// LimitFt: of all sectors, also those not at altFt, as the aircraft may
// climb or descend into one on its way to an edge.
func aloft(items []Item, lat, lon, altFt float64) (FIS, bool) {
	fis, ok := coveringOf(items, lat, lon, func(s *Sector) bool { return s.at(altFt) })
	if !ok {
		return FIS{}, false
	}

	edge, limit := math.Inf(1), math.Inf(1)

	for i := range items {
		s := items[i].Sector
		if s == nil {
			continue
		}

		edge = min(edge, position.EdgeM(lat, lon, s.Rings))

		if position.InPolygon(lat, lon, s.Rings) {
			limit = min(limit, math.Abs(altFt-s.Lower.Ft), math.Abs(altFt-s.Upper.Ft))
		}
	}

	fis.EdgeNM, fis.LimitFt = edge/position.MetersPerNM, limit

	return fis, true
}

// covering is the FIS of the sector of items that covers lat, lon, an
// airport's, from low enough, see Sector.low and coveringOf.
func covering(items []Item, lat, lon float64) (FIS, bool) {
	return coveringOf(items, lat, lon, (*Sector).low)
}

// coveringOf is the FIS of the sector of items that covers lat, lon, of
// those takes takes: of several, the one of the lowest lower limit, its
// feet whatever they are above, then the smallest, see position.AreaKm2,
// then the first by name; false for none.
func coveringOf(items []Item, lat, lon float64, takes func(*Sector) bool) (FIS, bool) {
	var (
		best *Item
		area float64
	)

	for i := range items {
		item := &items[i]

		s := item.Sector
		if s == nil || !takes(s) || !position.InPolygon(lat, lon, s.Rings) {
			continue
		}

		a := position.AreaKm2(s.Rings)
		if best == nil || cmp.Or(cmp.Compare(s.Lower.Ft, best.Sector.Lower.Ft),
			cmp.Compare(a, area), strings.Compare(item.Name, best.Name)) < 0 {
			best, area = item, a
		}
	}

	if best == nil {
		return FIS{}, false
	}

	s := best.Sector

	return FIS{
		MHz: s.MHz, Station: s.Station, Sector: best.Name, Lower: s.Lower.String(),
		Upper: s.Upper.String(),
	}, true
}

// FIS is openAIP's FIS at lat, lon, an airport's, of ICAO code icao, ""
// for none, see covering: of the FIS sectors of its countries, those of
// its code and of the sim's airports near it, see countriesOf, kept and
// fresh, else asked for, with app, until ctx is done, else kept, if
// stale. A country asked for meanwhile isn't asked again: its request is
// waited for. One not got by then is still fetched, for the next time,
// with errNotYet now, as long as none of the others' covers it; one held
// back without any kept is errHeldBack. A request that failed isn't sent
// again for fisRetry, or while the client backs off. What it found, or
// why not, is logged as it changes, with openAIP's attribution.
func (n *Namer) FIS(app, ctx context.Context, lat, lon float64, icao string) (FIS, error) {
	fis, err := n.fisAt(app, ctx, lat, lon, icao, errNoSector,
		func(items []Item) (FIS, bool) { return covering(items, lat, lon) })

	where := fmt.Sprintf("%.4f, %.4f", lat, lon)
	if icao != "" {
		where = icao + " (" + where + ")"
	}

	n.logFIS(where, fis, err)

	return fis, err
}

// FISAloft is FIS of an aircraft at lat, lon, at altFt, feet above the
// sea, of the sectors at that altitude, see aloft. Logged without where
// it is, so that only another FIS is a new line.
func (n *Namer) FISAloft(app, ctx context.Context, lat, lon, altFt float64) (FIS, error) {
	fis, err := n.fisAt(app, ctx, lat, lon, "", errNoneAloft,
		func(items []Item) (FIS, bool) { return aloft(items, lat, lon, altFt) })
	n.logFIS("the aircraft in flight", fis, err)

	return fis, err
}

// fisAt is FIS, without the log: the one cover finds of the countries'
// sectors, else none.
func (n *Namer) fisAt(
	app, ctx context.Context,
	lat, lon float64,
	icao string,
	none error,
	cover func([]Item) (FIS, bool),
) (FIS, error) {
	countries, err := n.fisCountries(lat, lon, icao)
	if err != nil {
		return FIS{}, err
	}

	var (
		items                 []Item
		notYet, ofNow, failed []string
		retry                 time.Duration
	)

	for _, country := range countries {
		got, state, wait := n.sectors(app, ctx, country)

		switch state {
		case sectorsNotYet:
			notYet = append(notYet, country)
		case sectorsHeldBack:
			ofNow = append(ofNow, country)
		case sectorsFailed:
			failed = append(failed, country)
			retry = max(retry, wait)
		case sectorsKnown:
		}

		items = append(items, got...)
	}

	if fis, ok := cover(items); ok {
		return fis, nil
	}

	err = sectorsErr(notYet, ofNow, failed, retry)
	if err != nil {
		return FIS{}, err
	}

	return FIS{}, fmt.Errorf("%w, of those of %s", none, strings.Join(countries, ", "))
}

// sectorsErr is why there is no FIS where the countries failed, notYet
// or ofNow have none known, see sectorState, with when those failed are
// asked again, retry, the longest wait: nil for none.
func sectorsErr(notYet, ofNow, failed []string, retry time.Duration) error {
	ofThose := func(countries []string, err error) error {
		return fmt.Errorf("openAIP's FIS sectors of %s %w", strings.Join(countries, ", "), err)
	}

	switch {
	case len(failed) > 0:
		return fmt.Errorf("%w; asking again in %s", ofThose(failed, errFailed),
			retry.Round(time.Second))
	case len(notYet) > 0:
		return ofThose(notYet, errNotYet)
	case len(ofNow) > 0:
		return ofThose(ofNow, errHeldBack)
	}

	return nil
}

// fisCountries are the countries of lat, lon, of ICAO code icao, and of
// the sim's airports near it, see countriesOf: icao's first, as they are
// asked one after the other, and the FIS is mostly of its own country,
// then the others. errNoCountry for none, errNoAirports where the
// sim's airports aren't known yet either.
func (n *Namer) fisCountries(lat, lon float64, icao string) ([]string, error) {
	table := countryTable()

	var countries []string
	if c := countryOf(table, icao); c != "" {
		countries = addCountry(table, countries, c)
	}

	var airports []position.Airport
	if n.airports != nil {
		airports = n.airports()
	}

	for _, c := range countriesOf(table, airports, []route.Point{{Lat: lat, Lon: lon}})[0] {
		countries = addCountry(table, countries, c)
	}

	switch {
	case len(countries) > 0:
		return countries, nil
	case len(airports) == 0:
		return nil, errNoAirports
	}

	return nil, errNoCountry
}

// sectors are a country's FIS sectors: kept and fresh, in the cache or,
// where it keeps none, in memory, see memo; else as fetched, see
// fetchSectors, once its request ended, or as kept, if stale, once ctx
// is done before; how far they are known, and of a request failed, how
// long until it is sent again. The memory goes first where the cache has
// only stale ones, as one whose file couldn't be written. The request
// runs with app, to its end, also once ctx is done; one running is
// waited for, not sent again.
func (n *Namer) sectors(
	app, ctx context.Context,
	country string,
) ([]Item, sectorState, time.Duration) {
	want := need{ep: Airspaces, country: country}

	kept, fresh, ok := n.cache.Get(Airspaces, country)
	if !fresh {
		if mem, memFresh, memOK := n.memo(want); memOK {
			kept, fresh, ok = mem, memFresh, memOK
		}
	}

	if ok && fresh {
		return kept, sectorsKnown, 0
	}

	n.mu.Lock()

	f, running := n.fetching[want]
	if !running {
		f = &fetched{done: make(chan struct{})}
		n.fetching[want] = f

		go n.fetchSectors(app, want, f)
	}

	n.mu.Unlock()

	select {
	case <-f.done:
		return f.items, f.state, f.retry
	case <-ctx.Done():
		if ok {
			return kept, sectorsKnown, 0
		}

		return nil, sectorsNotYet, 0
	}
}

// memo is want's FIS sectors fetched and kept in memory, see remember,
// whether they are fresh, and whether there are any; those older than
// freshFor go.
func (n *Namer) memo(want need) ([]Item, bool, bool) {
	n.mu.Lock()
	defer n.mu.Unlock()

	kept, ok := n.memos[want]
	if !ok {
		return nil, false, false
	}

	if !diskcache.Fresh(kept.at, n.now(), freshFor) {
		delete(n.memos, want)

		return nil, false, false
	}

	return kept.items, true, true
}

// fetchSectors fetches want, see fetch, with app, and hands what it got
// to f, then closes f.done: fetched, also in memory, see memo, should
// the cache keep none. A request that failed holds the country back for
// fisRetry, or as long as the client backs off, which is logged; what
// was kept goes to f then, as known, else none, not yet known. A country
// held back, see fetch, is so, with what was kept.
func (n *Namer) fetchSectors(app context.Context, want need, f *fetched) {
	got, _, err := n.fetch(app, want, false)

	n.mu.Lock()
	held := n.now().Before(n.heldBack[want])
	n.mu.Unlock()

	switch {
	case err == nil && !held:
		f.items, f.state = got, sectorsKnown

		n.mu.Lock()
		n.memos[want] = memo{items: got, at: n.now()}
		n.mu.Unlock()
	case len(got) > 0:
		f.items, f.state = got, sectorsKnown
	case err == nil:
		f.state = sectorsHeldBack
	case app.Err() != nil:
		f.state = sectorsNotYet
	default:
		f.state = sectorsFailed
	}

	if err != nil && app.Err() == nil {
		wait := max(fisRetry, n.client.Backoff())
		f.retry = wait

		n.mu.Lock()
		n.heldBack[want] = n.now().Add(wait)
		n.mu.Unlock()

		n.log.Printf("route: FIS from openAIP: %v; using those kept of it, asking again in %s",
			err, wait.Round(time.Second))
	}

	n.mu.Lock()
	delete(n.fetching, want)
	n.mu.Unlock()
	close(f.done)
}

// logFIS logs what FIS found at where, or why not, unless it is what was
// logged last.
func (n *Namer) logFIS(where string, fis FIS, err error) {
	text := fmt.Sprintf("route: FIS of %s from openAIP (www.openaip.net): %s %.3f, of its FIS "+
		"sector %q, %s to %s", where, cmp.Or(fis.Station, "unnamed"), fis.MHz, fis.Sector,
		fis.Lower, fis.Upper)
	if err != nil {
		text = fmt.Sprintf("route: FIS of %s from openAIP: none, %v", where, err)
	}

	n.mu.Lock()
	same := text == n.lastFIS
	n.lastFIS = text
	n.mu.Unlock()

	if !same {
		n.log.Print(text)
	}
}

package openaip

import (
	"context"
	"errors"
	"fmt"
	"reflect"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/places"
	"github.com/saschagrunert/skydemon-connect/internal/position"
	"github.com/saschagrunert/skydemon-connect/internal/route"
	"github.com/saschagrunert/skydemon-connect/internal/testutil"
	"github.com/saschagrunert/skydemon-connect/internal/throttle"
)

// Each entry of the table is one to four letters, once, for an ISO code.
func TestCountryTable(t *testing.T) {
	t.Parallel()

	seen := map[string]bool{}

	for entry := range strings.FieldsSeq(icaoCountries) {
		prefix, country, ok := strings.Cut(entry, ":")
		if !ok || len(prefix) < 1 || len(prefix) > icaoLen || !places.IsCountry(country) ||
			strings.Trim(prefix, "ABCDEFGHIJKLMNOPQRSTUVWXYZ") != "" || seen[prefix] {
			t.Errorf("entry %q", entry)
		}

		seen[prefix] = true
	}

	for entry := range strings.FieldsSeq(alsoAsk) {
		country, also, ok := strings.Cut(entry, ":")
		if !ok || !places.IsCountry(country) || !places.IsCountry(also) || seen["+"+country] {
			t.Errorf("also %q", entry)
		}

		seen["+"+country] = true
	}
}

// ICAO codes by their nationality letters, the longest that match, also
// of the States that share theirs.
func TestCountryOf(t *testing.T) {
	t.Parallel()

	table := countryTable()

	for icao, want := range map[string]string{
		"EDDP": "DE", "ETNL": "DE", "EBBR": "BE", "LFPG": "FR", "EGLL": "GB", "EGJJ": "JE",
		"EGJB": "GG", "EGNS": "IM", "LOWW": "AT", "LSZH": "CH", "EHAM": "NL", "LKPR": "CZ",
		"EPWA": "PL", "LIRF": "IT", "ELLX": "LU", "EKCH": "DK", "EKVG": "FO", "ENGM": "NO",
		"ENSB": "SJ", "ESSA": "SE", "EFHK": "FI", "EIDW": "IE", "LEMD": "ES", "GCLP": "ES",
		"LPPT": "PT", "LGAV": "GR", "LTFM": "TR", "LYBE": "RS", "LYPG": "ME", "BKPR": "XK",
		"LQSA": "BA", "LDZA": "HR", "LJLJ": "SI", "LZIB": "SK", "LHBP": "HU", "LROP": "RO",
		"KJFK": "US", "PANC": "US", "PHNL": "US", "CYYZ": "CA", "MMMX": "MX", "SBGR": "BR",
		"YSSY": "AU", "NZAA": "NZ", "ZBAA": "CN", "ZKPY": "KP", "ZMUB": "MN", "RCTP": "TW",
		"VHHH": "HK", "VMMC": "MO", "UUEE": "RU", "UMKK": "RU", "UMMS": "BY", "UKBB": "UA",
		"UAAA": "KZ", "UTTT": "UZ", "UTAA": "TM", "UTDD": "TJ", "FMMI": "MG", "FMEE": "RE",
		"FMCH": "KM", "FMCZ": "YT", "TNCA": "AW", "TNCM": "SX", "TFFR": "GP", "TFFF": "MQ",
		"PGUM": "GU", "PGSN": "MP", "PTRO": "PW", "PTPN": "FM", "NSTU": "AS", "NSFA": "WS",
		"NFTF": "TO", "NFFN": "FJ", "NGFU": "TV", "NGTA": "KI", "WBSB": "BN", "WMKK": "MY",
		"LXGB": "GI", "LFVP": "PM", "HJJJ": "SS", "HSSS": "SD", "OMDB": "AE", "OOMS": "OM",
		// Those of several States' letters, and old codes still in use.
		"UAFM": "KG", "UACC": "KZ", "LYNK": "ME", "LYPO": "ME", "EGYP": "FK", "ENSA": "SJ",
		"UTOD": "TJ", "UTDL": "TJ", "UZTT": "UZ", "WBAK": "BN", "WBKK": "MY", "NSAS": "AS",
		"NSFQ": "AS", "YPCC": "CC", "YPXM": "CX", "YSNF": "NF", "YPPH": "AU", "UUDD": "RU",
		"HSSJ": "SS", "HSMK": "SS", "HSWW": "SS", "HSSK": "SD", "HSPN": "SD", "HSAK": "SS",
		"HSAT": "SD", "HSKJ": "SS", "HSKA": "SD", "HSYL": "SS", "HSTU": "SS", "HSSM": "SS",
		"HSSW": "SD", "LYPT": "XK", "GMMH": "EH", "GMML": "EH", "GMMA": "EH", "GMMN": "MA",
		// The Faroes' heliports, and Svalbard's Bjørnøya and Hopen.
		"EKFA": "FO", "EKKV": "FO", "EKMS": "FO", "EKSO": "FO", "EKSR": "FO", "EKSY": "FO",
		"EKTB": "FO", "ENBJ": "SJ", "ENHO": "SJ", "EKBI": "DK", "ENBR": "NO",
		// No country: not four letters, or no State's.
		"ED": "", "EDD1": "", "eddp": "", "EDDPX": "", "QQTA": "", "XXXX": "", "": "",
	} {
		if got := countryOf(table, icao); got != want {
			t.Errorf("countryOf(%q) = %q, want %q", icao, got, want)
		}
	}
}

// A point gets the countries of the airports near it, else of the
// nearest within farM, with those to also ask; one far from any, none.
func TestCountriesOf(t *testing.T) {
	t.Parallel()

	airports := append(testAirports(),
		position.Airport{Ident: "EGJJ", Lat: 49.2079, Lon: -2.1955},
		position.Airport{Ident: "LFRD", Lat: 48.5877, Lon: -2.08})

	got := countriesOf(countryTable(), airports, []route.Point{
		{Lat: 50.1005, Lon: 8.9005, Type: "ReportingPoint"}, // 21 km from LFZA and EDZA
		{Lat: 50.1, Lon: 8.6, Type: "Aerodrome"},            // on EDZA, LFZA 43 km off
		{Lat: 50.1, Lon: 9.2, Type: "Aerodrome"},            // on LFZA, EDZA 43 km off
		{Lat: 0, Lon: 0, Type: "Unknown"},                   // open sea
		{Lat: 52.5, Lon: 8.6, Type: "Unknown"},              // 256 km from EDZB
		{Lat: 53.5, Lon: 8.6, Type: "Unknown"},              // beyond 300 km
		{Lat: 49.21, Lon: -2.2, Type: "Aerodrome"},          // on EGJJ, Jersey, LFRD 69 km off
	})

	want := [][]string{
		{"DE", "FR"},
		{"DE"},
		{"FR"},
		nil,
		{"DE"},
		nil,
		// Jersey's, and the United Kingdom's, which openAIP may list it
		// under.
		{"GB", "JE"},
	}
	if !reflect.DeepEqual(got, want) {
		t.Errorf("countries %q, want %q", got, want)
	}
}

// A route along a border asks for both countries, and names its point
// beyond it from the other's items.
func TestNamesAcrossBorder(t *testing.T) {
	t.Parallel()

	s := &stub{t: t}
	c, _ := testClient(t, s)
	n := NewNamer(c, NewCache(t.TempDir()), testAirports, testutil.Log(t))

	points := append(testPoints(), route.Point{Lat: 50.1005, Lon: 8.9005, Type: "ReportingPoint"})

	names, retry := n.Names(t.Context(), t.Context(), points)
	if retry != 0 ||
		names[8] != (route.Name{Name: "SIERRA (QQFA)", Ident: "S", From: route.FromOpenAIP}) {
		t.Errorf("names %+v, retry %s", names, retry)
	}

	checkNames(t, names[:8])

	s.mu.Lock()
	defer s.mu.Unlock()

	countries := map[string]bool{}

	for _, q := range s.queries {
		countries[q[strings.Index(q, "country=")+len("country="):][:2]] = true
	}

	if !countries["DE"] || !countries["FR"] || len(countries) != 2 {
		t.Errorf("queries %q", s.queries)
	}
}

// Without the sim's airports there are no names, and nothing is asked:
// the log says why once, and the names come once the airports did.
func TestNamesWithoutAirports(t *testing.T) {
	t.Parallel()

	l, out := testutil.Logger()
	lister := &fakeLister{mu: sync.Mutex{}, items: testItems(t), err: nil, calls: 0, backoff: 0}

	var (
		lock     sync.Mutex
		airports []position.Airport
	)

	n := testNamer(lister, NewCache(t.TempDir()), l)
	n.airports = func() []position.Airport {
		lock.Lock()
		defer lock.Unlock()

		return airports
	}

	for range 2 {
		names, retry := n.Names(t.Context(), t.Context(), testPoints())
		if len(names) != 8 || names[0] != (route.Name{}) || retry != throttle.MinRetry ||
			lister.calls != 0 {
			t.Errorf("names %+v, retry %s, %d requests", names, retry, lister.calls)
		}
	}

	if strings.Count(out.String(), "airports, by which the route's countries are told") != 1 {
		t.Errorf("log:\n%s", out)
	}

	if names := n.Kept(testPoints()); len(names) != 8 || names[0] != (route.Name{}) {
		t.Errorf("kept %+v", names)
	}

	lock.Lock()
	airports = testAirports()
	lock.Unlock()

	if retry := check(t)(n.Names(t.Context(), t.Context(), testPoints())); retry != 0 {
		t.Errorf("trying again in %s", retry)
	}

	// Also a namer without any.
	none := testNamer(lister, NewCache(""), l)
	none.airports = nil

	if _, retry := none.Names(t.Context(), t.Context(), testPoints()); retry != throttle.MinRetry {
		t.Errorf("trying again in %s", retry)
	}
}

// With fewer of the sim's airports than a whole world's, as MSFS gives
// them in its main menu, points without one of them near have no
// country, and the names are asked for again a minute later, also when
// all came, until the whole list did.
func TestNamesShortAirports(t *testing.T) {
	t.Parallel()

	lister := &fakeLister{mu: sync.Mutex{}, items: testItems(t), err: nil, calls: 0, backoff: 0}
	whole := testAirports()

	var (
		lock     sync.Mutex
		airports = whole[len(whole)-1:]
	)

	n := testNamer(lister, NewCache(t.TempDir()), testutil.Log(t))
	n.airports = func() []position.Airport {
		lock.Lock()
		defer lock.Unlock()

		return airports
	}

	names, retry := n.Names(t.Context(), t.Context(), testPoints())
	if len(names) != 8 || names[0] != (route.Name{}) || retry != throttle.MinRetry ||
		lister.calls != 0 {
		t.Errorf("far ones only: names %+v, retry %s, %d requests", names, retry, lister.calls)
	}

	lock.Lock()
	airports = whole[:4]
	lock.Unlock()

	if retry := check(t)(n.Names(t.Context(), t.Context(), testPoints())); retry !=
		throttle.MinRetry {
		t.Errorf("near ones only: trying again in %s", retry)
	}

	lock.Lock()
	airports = whole
	lock.Unlock()

	if retry := check(t)(n.Names(t.Context(), t.Context(), testPoints())); retry != 0 {
		t.Errorf("whole list: trying again in %s", retry)
	}

	// Also when openAIP asks to wait longer.
	failing := &fakeLister{
		mu: sync.Mutex{}, items: testItems(t), err: ErrAuth, calls: 0, backoff: time.Hour,
	}
	short := testNamer(failing, NewCache(t.TempDir()), testutil.Log(t))
	short.airports = func() []position.Airport { return whole[:4] }

	if _, retry := short.Names(t.Context(), t.Context(), testPoints()); retry !=
		throttle.MinRetry {
		t.Errorf("short and failing: trying again in %s", retry)
	}
}

// Points without a country are logged once for a route; a town or a user
// waypoint, which is looked up in nothing, isn't one of them.
func TestNamesNoCountry(t *testing.T) {
	t.Parallel()

	l, out := testutil.Logger()
	lister := &fakeLister{mu: sync.Mutex{}, items: testItems(t), err: nil, calls: 0, backoff: 0}
	n := testNamer(lister, NewCache(""), l)

	points := append(testPoints(),
		route.Point{Lat: 0, Lon: 0, Type: "Unknown"}, route.Point{Lat: 0, Lon: 0.1, Type: "Town"},
		route.Point{Lat: 0, Lon: 0.2, Type: "UserWaypoint"})

	for range 2 {
		_, _ = n.Names(t.Context(), t.Context(), points)
	}

	if strings.Count(out.String(), "1 of 11 points have no country") != 1 {
		t.Errorf("log:\n%s", out)
	}
}

// A route of points in more than route.MaxCountries countries asks for
// those of the most points only, and logs the rest once.
func TestNeedsManyCountries(t *testing.T) {
	t.Parallel()

	prefixes := []string{"EB", "ED", "EE", "EF", "EH", "EI", "EK", "EL", "EN", "EP", "ES", "EV"}
	codes := []string{"BE", "DE", "EE", "FI", "NL", "IE", "DK", "LU", "NO", "PL", "SE", "LV"}

	airports := make([]position.Airport, 0, route.MaxCountries+2)
	points := make([]route.Point, 0, route.MaxCountries+3)

	for i, prefix := range prefixes[:route.MaxCountries+2] {
		lat := float64(i*10 - 60)
		airports = append(airports, position.Airport{Ident: prefix + "ZZ", Lat: lat, Lon: 0})
		points = append(points, route.Point{Lat: lat, Lon: 0.01, Type: "ReportingPoint"})
	}

	// The last country has two points: it is kept, the two before it not.
	points = append(points, points[len(points)-1])

	l, out := testutil.Logger()
	n := testNamer(&fakeLister{mu: sync.Mutex{}}, NewCache(""), l)
	n.airports = func() []position.Airport { return airports }

	for range 2 {
		needs, _, err := n.needsOf(points)
		if err != nil {
			t.Fatal(err)
		}

		var asked []string

		for _, want := range needs {
			if !slices.Contains(asked, want.country) {
				asked = append(asked, want.country)
			}
		}

		want := append(slices.Clone(codes[:route.MaxCountries-1]), codes[route.MaxCountries+1])
		if !slices.Equal(asked, want) {
			t.Errorf("asked %v", asked)
		}
	}

	left := codes[route.MaxCountries-1] + ", " + codes[route.MaxCountries]
	if strings.Count(out.String(), "those only in "+left+" have no name from openAIP") != 1 {
		t.Errorf("log:\n%s", out)
	}

	// Others left out, as the sim's airports changed: logged again.
	airports = airports[:len(airports)-1]

	_, _, err := n.needsOf(points)
	if err != nil {
		t.Fatal(err)
	}

	left = codes[route.MaxCountries]
	if strings.Count(out.String(), "those only in "+left+" have no name from openAIP") != 1 {
		t.Errorf("log:\n%s", out)
	}
}

var errNoSuchCountry = errors.New("status 400")

// One country failing, also by a request's timeout, doesn't keep the
// others from being asked for, but a back-off stops the requests.
func TestNamesCountryFails(t *testing.T) {
	t.Parallel()

	border := route.Point{Lat: 50.1005, Lon: 8.9005, Type: "ReportingPoint"}
	points := append([]route.Point{border}, testPoints()...)

	for _, tc := range []struct {
		err   error
		calls int
	}{
		{errNoSuchCountry, 5},
		{fmt.Errorf("request: %w", context.DeadlineExceeded), 5},
		{ErrBlocked, 2},
	} {
		l, out := testutil.Logger()
		lister := &fakeLister{
			mu: sync.Mutex{}, items: testItems(t), err: nil, calls: 0, backoff: 0,
			failFor: map[string]error{"FR": tc.err}, onList: nil, asked: nil,
		}
		n := testNamer(lister, NewCache(t.TempDir()), l)

		names, retry := n.Names(t.Context(), t.Context(), points)
		if lister.calls != tc.calls || retry < throttle.MinRetry ||
			strings.Count(out.String(), tc.err.Error()) != 1 {
			t.Errorf(
				"%v: %d requests %v, retry %s:\n%s",
				tc.err,
				lister.calls,
				lister.asked,
				retry,
				out,
			)
		}

		if errors.Is(tc.err, errNoSuchCountry) {
			checkNames(t, names[1:])
		}
	}
}

// Requests that time out, as on a link that hangs, stop the others after
// two in a row, until the next try.
func TestNamesTimeoutsStop(t *testing.T) {
	t.Parallel()

	timeout := fmt.Errorf("request: %w", context.DeadlineExceeded)
	lister := &fakeLister{
		mu: sync.Mutex{}, items: testItems(t), err: timeout, calls: 0, backoff: 0,
		failFor: nil, onList: nil, asked: nil,
	}
	n := testNamer(lister, NewCache(t.TempDir()), testutil.Log(t))

	_, retry := n.Names(t.Context(), t.Context(), testPoints())
	if lister.calls != maxTimeouts || retry < throttle.MinRetry {
		t.Errorf("%d requests %v, retry %s", lister.calls, lister.asked, retry)
	}
}

// Along a border, a country kept between two that time out doesn't count:
// the requests stop after two timeouts all the same.
func TestNamesTimeoutsStopBetweenKept(t *testing.T) {
	t.Parallel()

	timeout := fmt.Errorf("request: %w", context.DeadlineExceeded)
	lister := &fakeLister{
		mu: sync.Mutex{}, items: testItems(t), err: nil, calls: 0, backoff: 0,
		failFor: map[string]error{"FR": timeout}, onList: nil, asked: nil,
	}
	cache := NewCache(t.TempDir())
	n := testNamer(lister, cache, testutil.Log(t))

	endpoints := []Endpoint{Airports, Navaids, ReportingPoints}
	needs := make([]need, 0, 2*len(endpoints))

	for _, endpoint := range endpoints {
		err := cache.Put(endpoint, "DE", nil)
		if err != nil {
			t.Fatal(err)
		}

		needs = append(needs, need{ep: endpoint, country: "DE"}, need{ep: endpoint, country: "FR"})
	}

	_, err := n.fetchAll(t.Context(), t.Context(), needs)
	if !errors.Is(err, context.DeadlineExceeded) || lister.calls != maxTimeouts {
		t.Errorf("%d requests %v, error %v", lister.calls, lister.asked, err)
	}
}

// A newer route, which ends the route's context, lets the fetch in flight
// end, and keeps it, but stops the others.
func TestNamesStoppedBetweenCountries(t *testing.T) {
	t.Parallel()

	ctx, cancel := context.WithCancel(t.Context())
	defer cancel()

	lister := &fakeLister{
		mu: sync.Mutex{}, items: testItems(t), err: nil, calls: 0, backoff: 0,
		failFor: nil, onList: cancel, asked: nil,
	}
	cache := NewCache(t.TempDir())
	n := testNamer(lister, cache, testutil.Log(t))

	_, retry := n.Names(t.Context(), ctx, testPoints())
	if lister.calls != 1 || retry != 0 {
		t.Fatalf("%d requests, retry %s", lister.calls, retry)
	}

	if _, _, ok := cache.Get(lister.asked[0].ep, lister.asked[0].country); !ok {
		t.Error("the fetch in flight not kept")
	}
}

// A field that none of a country's items has is logged, by its name.
func TestCheckFields(t *testing.T) {
	t.Parallel()

	l, out := testutil.Logger()
	n := testNamer(&fakeLister{}, NewCache(""), l)
	items := testItems(t)

	n.checkFields(
		need{ep: Airports, country: testCountry},
		items[need{ep: Airports, country: testCountry}],
	)
	n.checkFields(
		need{ep: Navaids, country: testCountry},
		items[need{ep: Navaids, country: testCountry}],
	)
	n.checkFields(need{ep: Navaids, country: "FR"}, nil)

	if out.String() != "" {
		t.Errorf("logged:\n%s", out)
	}

	n.checkFields(need{ep: Airports, country: "XX"}, []Item{{ID: "1", Name: "A"}})
	n.checkFields(need{ep: Navaids, country: "XX"}, []Item{{ID: "2", Name: "B", Type: 0}})

	for _, field := range []string{"icaoCode", "type", "identifier"} {
		if !strings.Contains(out.String(), "has the field "+field+";") {
			t.Errorf("log without %s:\n%s", field, out)
		}
	}
}

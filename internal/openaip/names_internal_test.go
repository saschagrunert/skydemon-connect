package openaip

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"log"
	"os"
	"path/filepath"
	"runtime"
	"slices"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"testing/synctest"
	"time"
	"unicode/utf8"

	"github.com/saschagrunert/skydemon-connect/internal/diskcache"
	"github.com/saschagrunert/skydemon-connect/internal/ident"
	"github.com/saschagrunert/skydemon-connect/internal/position"
	"github.com/saschagrunert/skydemon-connect/internal/route"
	"github.com/saschagrunert/skydemon-connect/internal/testutil"
	"github.com/saschagrunert/skydemon-connect/internal/throttle"
)

var errOffline = errors.New("offline")

// fakeLister serves items by endpoint and country, or fails.
type fakeLister struct {
	mu    sync.Mutex
	items map[need][]Item
	err   error
	calls int
	// backoff is Backoff's.
	backoff time.Duration
	// failFor fails the requests for some countries, onList, if set, is
	// called with each request, and asked lists them.
	failFor map[string]error
	onList  func()
	asked   []need
}

func (f *fakeLister) Backoff() time.Duration {
	f.mu.Lock()
	defer f.mu.Unlock()

	return f.backoff
}

func (f *fakeLister) List(ctx context.Context, endpoint Endpoint, country string) ([]Item, error) {
	f.mu.Lock()
	defer f.mu.Unlock()

	f.calls++
	f.asked = append(f.asked, need{ep: endpoint, country: country})

	if f.onList != nil {
		f.onList()
	}

	// As a request would, done with ctx.
	if ctx.Err() != nil {
		return nil, fmt.Errorf("list: %w", ctx.Err())
	}

	if f.err != nil {
		return nil, f.err
	}

	err := f.failFor[country]
	if err != nil {
		return nil, err
	}

	return f.items[need{ep: endpoint, country: country}], nil
}

// testAirports are the sim's airports, made up: two in DE, one in FR,
// among a whole world's, the others far away.
func testAirports() []position.Airport {
	airports := []position.Airport{
		{Ident: "EDZA", Lat: 50.10, Lon: 8.60},
		{Ident: "EDZB", Lat: 50.20, Lon: 8.70},
		{Ident: "LFZA", Lat: 50.10, Lon: 9.20},
		// The sim's own code of a strip tells no country.
		{Ident: "ZZ01", Lat: 50.12, Lon: 8.62},
	}

	for i := len(airports); i < position.WholeWorld; i++ {
		airports = append(airports, position.Airport{Ident: "FAR", Lat: -80, Lon: float64(i) / 10})
	}

	return airports
}

// testNamer is a namer that asks lister, with the sim's testAirports.
func testNamer(lister lister, cache *Cache, l *log.Logger) *Namer {
	return &Namer{
		client: lister, cache: cache, log: l, airports: testAirports,
		now:      func() time.Time { return cache.now() },
		heldBack: map[need]time.Time{}, failures: map[need]failure{},
		fetching: map[need]*fetched{}, memos: map[need]memo{},
	}
}

// testPoints are a route's points in DE, each near one of testdata's
// items, or not.
func testPoints() []route.Point {
	return []route.Point{
		{Lat: 50.1003, Lon: 8.6004, Type: "Aerodrome"},      // TESTHAUSEN, QQTA
		{Lat: 50.1505, Lon: 8.6505, Type: "RadioAid"},       // on the DME, 66 m from the VOR
		{Lat: 50.1215, Lon: 8.6210, Type: "ReportingPoint"}, // ECHO, 181 m
		{Lat: 50.1800, Lon: 8.6818, Type: "ReportingPoint"}, // NOVEMBER 1, 128 m
		{Lat: 50.0100, Lon: 8.5120, Type: "Unknown"},        // WHISKEY, 143 m: too far
		{Lat: 50.2004, Lon: 8.7000, Type: "Aerodrome"},      // the strip, without ICAO code
		{Lat: 50.0300, Lon: 8.5300, Type: "ReportingPoint"}, // nothing near
		{Lat: 50.0103, Lon: 8.5100, Type: "Unknown"},        // WHISKEY, 33 m
	}
}

// testItems are testdata's items, by endpoint and country.
func testItems(t *testing.T) map[need][]Item {
	t.Helper()

	files, err := filepath.Glob(filepath.Join("testdata", "*.json"))
	if err != nil || len(files) == 0 {
		t.Fatal(files, err)
	}

	out := map[need][]Item{}

	for _, f := range files {
		b, err := os.ReadFile(f)
		if err != nil {
			t.Fatal(err)
		}

		p, err := decodePage(b, 1)
		if err != nil {
			t.Fatal(err)
		}

		items := p.items

		// E.g. reporting-points-DE-1.json.
		parts := strings.Split(strings.TrimSuffix(filepath.Base(f), ".json"), "-")
		want := need{
			ep:      Endpoint(strings.Join(parts[:len(parts)-2], "-")),
			country: parts[len(parts)-2],
		}
		out[want] = append(out[want], items...)
	}

	return out
}

func wantNames() []route.Name {
	return []route.Name{
		{Name: "TESTHAUSEN", Ident: "QQTA", Code: "QQTA", From: route.FromOpenAIP},
		{Name: "TESTVOR", Ident: "TVR", Code: "TVR", From: route.FromOpenAIP},
		{Name: "ECHO (QQTA)", Ident: "E", From: route.FromOpenAIP},
		{Name: "NOVEMBER 1", Ident: "N1", From: route.FromOpenAIP},
		{},
		{Name: "Mühlwiese Strip", Ident: "MUHLW", From: route.FromOpenAIP},
		{},
		{Name: "WHISKEY", Ident: "W", From: route.FromOpenAIP},
	}
}

// A reporting point's name with its airport's code is ident.MaxName
// characters at most, as every name: the name is cut, not the code.
func TestNameOfLongReportingPoint(t *testing.T) {
	t.Parallel()

	item := &Item{Name: strings.Repeat("Nord Kreuz ", 5), Airports: []string{"a"}}

	got := nameOf(item, ReportingPoints, map[string]string{"a": "EDQD"})
	if want := "Nord Kreuz Nord Kreuz Nord Kreuz (EDQD)"; got.Name != want ||
		utf8.RuneCountInString(got.Name) > ident.MaxName {
		t.Errorf("name %q, want %q", got.Name, want)
	}
}

// check returns a check of Names' answer against wantNames, which
// returns the wait.
func check(t *testing.T) func([]route.Name, time.Duration) time.Duration {
	t.Helper()

	return func(got []route.Name, retry time.Duration) time.Duration {
		t.Helper()
		checkNames(t, got)

		return retry
	}
}

func checkNames(t *testing.T, got []route.Name) {
	t.Helper()

	want := wantNames()
	if len(got) != len(want) {
		t.Fatalf("names %+v", got)
	}

	for i := range want {
		if got[i] != want[i] {
			t.Errorf("point %d: %+v, want %+v", i+1, got[i], want[i])
		}
	}
}

// Each point gets the name of the nearest item of its kind within its
// radius, kept for the next time.
func TestNames(t *testing.T) {
	t.Parallel()

	l, out := testutil.Logger()
	lister := &fakeLister{mu: sync.Mutex{}, items: testItems(t), err: nil, calls: 0, backoff: 0}
	cache := NewCache(t.TempDir())
	n := testNamer(lister, cache, l)

	if retry := check(t)(n.Names(t.Context(), t.Context(), testPoints())); retry != 0 {
		t.Errorf("trying again in %s", retry)
	}

	// Airports, navaids and reporting points of DE: the points are far
	// from FR's airport.
	if lister.calls != 3 {
		t.Errorf("%d requests", lister.calls)
	}

	for _, want := range []string{
		`point 3 (ReportingPoint) is openAIP's "ECHO (QQTA)", 181 m away`,
		"names of 6 of 8 points from openAIP (www.openaip.net)",
	} {
		if !strings.Contains(out.String(), want) {
			t.Errorf("log without %q:\n%s", want, out)
		}
	}

	// Kept: openAIP isn't asked again, also when it would fail.
	lister.err = ErrAuth

	if retry := check(t)(n.Names(t.Context(), t.Context(), testPoints())); retry != 0 {
		t.Errorf("trying again in %s", retry)
	}

	// The same names again: logged once.
	if lister.calls != 3 || strings.Contains(out.String(), "refused") ||
		strings.Count(
			out.String(),
			"point 3 ",
		) != 1 || strings.Count(out.String(), "names of") != 1 {
		t.Errorf("%d requests:\n%s", lister.calls, out)
	}

	// The names kept, without asking.
	checkNames(t, n.Kept(testPoints()))

	if lister.calls != 3 {
		t.Errorf("%d requests", lister.calls)
	}
	// Their files are kept read; none once a route needs none.
	if got := len(cache.read); got != 3 {
		t.Errorf("%d files kept read", got)
	}

	n.Kept([]route.Point{{Lat: 50.1, Lon: 8.6, Type: "Town"}})

	if got := len(cache.read); got != 0 {
		t.Errorf("%d files kept read after a route without any", got)
	}

	// Peek names alike, of the files, for a route not about to be served,
	// without keeping them read, nor logging, nor changing the names
	// logged last.
	logged := out.String()

	n.mu.Lock()
	last := slices.Clone(n.lastNames)
	n.mu.Unlock()

	checkNames(t, n.Peek(testPoints()))

	n.mu.Lock()
	same := slices.Equal(n.lastNames, last)
	n.mu.Unlock()

	if got := len(cache.read); got != 0 || out.String() != logged || !same {
		t.Errorf("peeked: %d files kept read, names logged last changed %v, log:\n%s", got,
			!same, strings.TrimPrefix(out.String(), logged))
	}

	// Names for a route since replaced, thrown away, leave the newer
	// route's files read.
	checkNames(t, n.Kept(testPoints()))

	ctx, cancel := context.WithCancel(t.Context())
	cancel()

	n.Names(t.Context(), ctx, []route.Point{{Lat: 50.1, Lon: 8.6, Type: "Town"}})

	if got := len(cache.read); got != 3 {
		t.Errorf("%d files kept read after names thrown away", got)
	}

	// Nor does Peek let go of those read, as Kept does.
	checkNames(t, n.Peek(testPoints()))
	n.Peek([]route.Point{{Lat: 50.1, Lon: 8.6, Type: "Town"}})

	if got := len(cache.read); got != 3 {
		t.Errorf("%d files kept read after Peek", got)
	}
}

// A point of the pilot's own, one SkyDemon has on a town or one of the
// pilot's user waypoints, gets no name, also right on an airport, a
// navaid or a reporting point: openAIP has no towns and none of the
// pilot's points, and a route of them asks it nothing, also before the
// sim's airports came.
func TestNamesOwn(t *testing.T) {
	t.Parallel()

	for _, typ := range []string{"Town", "UserWaypoint"} {
		t.Run(typ, func(t *testing.T) {
			t.Parallel()

			l, out := testutil.Logger()
			lister := &fakeLister{
				mu: sync.Mutex{}, items: testItems(t), err: nil, calls: 0, backoff: 0,
			}
			n := testNamer(lister, NewCache(t.TempDir()), l)

			own := []route.Point{
				{Lat: 50.1003, Lon: 8.6004, Type: typ},                  // TESTHAUSEN
				{Lat: 50.1505, Lon: 8.6505, Type: strings.ToLower(typ)}, // the VOR
				{Lat: 50.0103, Lon: 8.5100, Type: typ},                  // WHISKEY, 33 m
			}

			named := func(n route.Name) bool { return n != route.Name{} }

			names, retry := n.Names(t.Context(), t.Context(), own)
			if len(names) != 3 || slices.ContainsFunc(names, named) ||
				retry != 0 || lister.calls != 0 || out.String() != "" {
				t.Errorf("names %+v, retry %s, %d requests:\n%s", names, retry, lister.calls, out)
			}

			early := testNamer(lister, NewCache(""), l)
			early.airports = nil

			names, retry = early.Names(t.Context(), t.Context(), own)
			if len(names) != 3 || retry != 0 || lister.calls != 0 || out.String() != "" {
				t.Errorf("without airports: names %+v, retry %s:\n%s", names, retry, out)
			}

			// Beside a reporting point, only its endpoints are asked for.
			points := append(
				[]route.Point{{Lat: 50.0103, Lon: 8.5100, Type: "ReportingPoint"}},
				own...)

			names, _ = n.Names(t.Context(), t.Context(), points)
			navaids := func(w need) bool { return w.ep == Navaids }

			if names[0].Name != "WHISKEY" || slices.ContainsFunc(names[1:], named) ||
				lister.calls != 2 || slices.ContainsFunc(lister.asked, navaids) {
				t.Errorf("names %+v, asked %+v", names, lister.asked)
			}
		})
	}
}

// Without countries kept, Kept names nothing, and asks nothing.
func TestKeptNone(t *testing.T) {
	t.Parallel()

	l, out := testutil.Logger()
	lister := &fakeLister{mu: sync.Mutex{}, items: testItems(t), err: nil, calls: 0, backoff: 0}
	n := testNamer(lister, NewCache(t.TempDir()), l)

	names := n.Kept(testPoints())
	if len(names) != 8 ||
		slices.ContainsFunc(names, func(n route.Name) bool { return n != route.Name{} }) ||
		lister.calls != 0 ||
		out.String() != "" {
		t.Errorf("names %+v, %d requests:\n%s", names, lister.calls, out)
	}
}

// An answer that isn't all of a list, at the refresh after freshFor,
// replaces nothing kept: the names stay, and are asked for again an hour
// later, not each time before.
func TestNamesIncompleteKeepsKept(t *testing.T) {
	t.Parallel()

	lister := &fakeLister{mu: sync.Mutex{}, items: testItems(t), err: nil, calls: 0, backoff: 0}
	cache := NewCache(t.TempDir())
	clock := testutil.NewClock(time.Date(2026, 11, 1, 12, 0, 0, 0, time.UTC))
	cache.now = clock.Now
	n := testNamer(lister, cache, testutil.Log(t))

	check(t)(n.Names(t.Context(), t.Context(), testPoints()))
	clock.Add(freshFor)

	lister.err = fmt.Errorf("openAIP airports of DE: %w: 3 items, of 4 counted", errIncomplete)

	for range 2 {
		if retry := check(t)(n.Names(t.Context(), t.Context(), testPoints())); retry !=
			incompleteFor || lister.calls != 6 {
			t.Errorf("%d requests, trying again in %s", lister.calls, retry)
		}
	}

	if items, fresh, ok := cache.Get(Airports, testCountry); !ok || fresh || len(items) != 4 {
		t.Errorf("kept %d airports, fresh %v, %v", len(items), fresh, ok)
	}
}

// Countries kept longer than freshFor are asked for again, and used when
// openAIP fails, which stops the requests for this time.
func TestNamesStale(t *testing.T) {
	t.Parallel()

	l, out := testutil.Logger()
	lister := &fakeLister{mu: sync.Mutex{}, items: testItems(t), err: nil, calls: 0, backoff: 0}
	cache := NewCache(t.TempDir())
	clock := testutil.NewClock(time.Date(2026, 11, 1, 12, 0, 0, 0, time.UTC))
	cache.now = clock.Now
	n := testNamer(lister, cache, l)

	check(t)(n.Names(t.Context(), t.Context(), testPoints()))
	clock.Add(freshFor)

	// Stale names until the back-off ends.
	lister.err, lister.backoff = &throttle.WaitError{
		Err:  errRateLimit,
		Wait: 2 * time.Minute,
	}, 110*time.Second

	if retry := check(
		t,
	)(
		n.Names(t.Context(), t.Context(), testPoints()),
	); retry != 110*time.Second {
		t.Errorf("trying again in %s", retry)
	}

	if lister.calls != 4 || strings.Count(out.String(), "rate limit") != 1 {
		t.Errorf("%d requests:\n%s", lister.calls, out)
	}

	// Asked again, with a new answer: a name gone.
	lister.err, lister.backoff = nil, 0
	lister.items[need{ep: Navaids, country: testCountry}] = nil

	if got, retry := n.Names(
		t.Context(),
		t.Context(),
		testPoints(),
	); got[1] != (route.Name{}) ||
		lister.calls != 7 ||
		retry != 0 {
		t.Errorf("%d requests, names %+v", lister.calls, got)
	}
}

// Without anything kept, a failing openAIP gives no names, and the route
// goes on without.
func TestNamesFailing(t *testing.T) {
	t.Parallel()

	l, out := testutil.Logger()
	lister := &fakeLister{mu: sync.Mutex{}, items: nil, err: errOffline, calls: 0, backoff: 0}
	n := testNamer(lister, NewCache(""), l)

	got, retry := n.Names(t.Context(), t.Context(), testPoints())
	// Each country is tried: one failing may be the only one.
	if len(got) != 8 || got[0] != (route.Name{}) || lister.calls != 3 ||
		retry <= throttle.RetryLater-time.Second || retry > throttle.RetryLater ||
		!strings.Contains(out.String(),
			"names from openAIP: offline; using those kept only, trying again in 5m0s") {
		t.Errorf("%d requests, names %+v:\n%s", lister.calls, got, out)
	}

	// Stopping, nothing is asked nor logged.
	ctx, cancel := context.WithCancel(t.Context())
	cancel()

	l, out = testutil.Logger()
	n.log = l

	if _, retry := n.Names(ctx, ctx, testPoints()); retry != 0 {
		t.Errorf("stopping, trying again in %s", retry)
	}

	if out.String() != "" {
		t.Errorf("logged while stopping:\n%s", out)
	}
}

// A request that failed otherwise, e.g. as openAIP's server is down, holds
// its country back for throttle.RetryLater: with fewer than a whole
// world's airports, named again every minute, it isn't asked for each
// time, and its error is told once, not again with each try. A request
// that failed as the app quits holds back nothing.
func TestNamesFailingHeldBack(t *testing.T) {
	t.Parallel()

	l, out := testutil.Logger()
	lister := &fakeLister{mu: sync.Mutex{}, items: testItems(t), err: errOffline}
	cache := NewCache(t.TempDir())
	clock := testutil.NewClock(time.Date(2026, 11, 1, 12, 0, 0, 0, time.UTC))
	cache.now = clock.Now
	n := testNamer(lister, cache, l)
	n.airports = func() []position.Airport { return testAirports()[:4] }

	_, retry := n.Names(t.Context(), t.Context(), testPoints())

	asked := lister.calls
	if asked == 0 || retry != throttle.MinRetry {
		t.Fatalf("%d requests, trying again in %s", asked, retry)
	}

	for _, tc := range []struct {
		after time.Duration
		calls int
	}{
		{throttle.MinRetry, asked},
		{throttle.RetryLater - throttle.MinRetry, 2 * asked},
	} {
		clock.Add(tc.after)
		n.Names(t.Context(), t.Context(), testPoints())

		if lister.calls != tc.calls {
			t.Errorf("after %s more: %d requests, want %d", tc.after, lister.calls, tc.calls)
		}
	}

	// Half an hour more, a naming a minute: asked for every
	// throttle.RetryLater, told once.
	for range 30 {
		clock.Add(throttle.MinRetry)
		n.Names(t.Context(), t.Context(), testPoints())
	}

	const want = 8

	if told := strings.Count(out.String(), "offline; using those kept only"); told != 1 ||
		lister.calls != want*asked {
		t.Errorf("%d requests, want %d, told %d times:\n%s", lister.calls, want*asked, told, out)
	}

	// Failed as the app quits: asked for again at once.
	quit := &fakeLister{mu: sync.Mutex{}, items: testItems(t)}
	n = testNamer(quit, NewCache(t.TempDir()), testutil.Log(t))
	app, cancel := context.WithCancel(t.Context())
	quit.onList = cancel

	n.Names(app, t.Context(), testPoints())

	quit.onList = nil

	n.Names(t.Context(), t.Context(), testPoints())

	if len(quit.asked) < 2 || quit.asked[1] != quit.asked[0] {
		t.Errorf("after quitting, asked for %v", quit.asked)
	}
}

// A country held back after its request failed, see holdBackFailed, is
// asked for again once that wait is over; got then, it is named from the
// cache while fresh, without the failure before taken for the naming's.
func TestNamesFailedThenGot(t *testing.T) {
	t.Parallel()

	lister := &fakeLister{mu: sync.Mutex{}, items: testItems(t), err: errOffline}
	cache := NewCache(t.TempDir())
	clock := testutil.NewClock(time.Date(2026, 11, 1, 12, 0, 0, 0, time.UTC))
	cache.now = clock.Now
	n := testNamer(lister, cache, testutil.Log(t))

	if _, retry := n.Names(t.Context(), t.Context(), testPoints()); retry == 0 {
		t.Fatal("failed, not tried again")
	}

	lister.mu.Lock()
	lister.err = nil
	lister.mu.Unlock()

	for i, after := range []time.Duration{throttle.RetryLater, throttle.MinRetry} {
		clock.Add(after)

		asked := lister.calls
		if retry := check(t)(n.Names(t.Context(), t.Context(), testPoints())); retry != 0 ||
			(lister.calls == asked) != (i > 0) {
			t.Errorf("naming %d: trying again in %s, %d requests", i+1, retry,
				lister.calls-asked)
		}
	}
}

// Without an API key nothing is held back: the key may be set at any
// time, and is used at the next naming.
func TestNamesNoKeyNotHeldBack(t *testing.T) {
	t.Parallel()

	lister := &fakeLister{mu: sync.Mutex{}, items: testItems(t), err: ErrNoKey}
	cache := NewCache(t.TempDir())
	clock := testutil.NewClock(time.Date(2026, 11, 1, 12, 0, 0, 0, time.UTC))
	cache.now = clock.Now
	n := testNamer(lister, cache, testutil.Log(t))

	n.Names(t.Context(), t.Context(), testPoints())

	lister.mu.Lock()
	lister.err = nil
	lister.mu.Unlock()

	clock.Add(throttle.MinRetry)
	check(t)(n.Names(t.Context(), t.Context(), testPoints()))
}

// From openAIP's API, as the stub serves it, to the names.
func TestNamesFromAPI(t *testing.T) {
	t.Parallel()

	c, _ := testClient(t, &stub{t: t})
	n := NewNamer(c, NewCache(t.TempDir()), testAirports, testutil.Log(t))

	check(t)(n.Names(t.Context(), t.Context(), testPoints()))
}

// The cache keeps a country's items for freshFor, and stale ones after, but
// not what it can't read.
func TestCache(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()
	c := NewCache(filepath.Join(dir, "openaip"))
	clock := testutil.NewClock(time.Date(2026, 11, 1, 12, 0, 0, 0, time.UTC))
	c.now = clock.Now

	const south = "AU"
	if _, _, ok := c.Get(Airports, south); ok {
		t.Error("kept before put")
	}

	err := c.Put(Airports, south, []Item{{ID: "1", Name: "A", Lat: -33.9, Lon: 151.2}})
	if err != nil {
		t.Fatal(err)
	}

	err = c.Put(Navaids, south, nil)
	if err != nil {
		t.Fatal(err)
	}

	_, err = os.Stat(filepath.Join(dir, "openaip", "airports_AU.json.gz"))
	if err != nil {
		t.Error(err)
	}

	// Not a country, nothing is kept: the code names a file.
	if c.Put(Airports, "../x", nil) != nil || c.Put(Airports, "de", nil) != nil {
		t.Error("put of no country")
	}

	if _, _, ok := c.Get(Airports, "../x"); ok {
		t.Error("kept for no country")
	}

	// Fetched ahead of now, by a clock that was wrong: not fresh.
	clock.Add(-time.Hour)

	if _, fresh, ok := c.Get(Airports, south); fresh || !ok {
		t.Errorf("fetched ahead: fresh %v, kept %v", fresh, ok)
	}

	clock.Add(time.Hour)

	for _, tc := range []struct {
		after        time.Duration
		fresh, found bool
	}{
		{0, true, true},
		{freshFor - time.Second, true, true},
		{time.Second, false, true},
		{365 * 24 * time.Hour, false, true},
	} {
		clock.Add(tc.after)

		items, fresh, ok := c.Get(Airports, south)
		if fresh != tc.fresh || ok != tc.found || len(items) != 1 || items[0].Name != "A" {
			t.Errorf("after %s: %+v, fresh %v, kept %v", tc.after, items, fresh, ok)
		}
	}

	// A country without items is kept as one.
	if items, _, ok := c.Get(Navaids, south); !ok || len(items) != 0 {
		t.Errorf("empty country: %+v, %v", items, ok)
	}

	err = os.WriteFile(c.path(Airports, south), []byte("not gzip"), 0o600)
	if err != nil {
		t.Fatal(err)
	}

	if _, _, ok := c.Get(Airports, south); ok {
		t.Error("broken file read")
	}

	// Countries fetched longer than keepFor ago go, others stay, as do
	// files not the cache's; the tiles of an earlier version go, whenever
	// fetched, as do files being written left over for a day.
	other := filepath.Join(dir, "openaip", "notes.txt")
	tile := filepath.Join(dir, "openaip", "reporting-points_51.25_-12.00.json.gz")
	leftOver := c.path(Airports, "DE") + ".123.tmp"
	written := c.path(Navaids, "DE") + ".456.tmp"

	for _, path := range []string{other, tile, leftOver, written} {
		err = os.WriteFile(path, nil, 0o600)
		if err != nil {
			t.Fatal(err)
		}
	}

	old := clock.Now().Add(-keepFor - time.Hour)
	touch := func(path string, at time.Time) {
		t.Helper()

		err := os.Chtimes(path, at, at)
		if err != nil {
			t.Fatal(err)
		}
	}

	touch(c.path(Airports, south), old)
	touch(other, old)
	touch(c.path(Navaids, south), clock.Now().Add(-keepFor+time.Hour))
	touch(leftOver, clock.Now().Add(-diskcache.PartsFor-time.Hour))
	touch(written, clock.Now().Add(-time.Minute))

	if n := c.Prune(); n != 3 {
		t.Errorf("pruned %d", n)
	}

	for path, want := range map[string]bool{
		c.path(Airports, south): false, c.path(Navaids, south): true, other: true, tile: false,
		leftOver: false, written: true,
	} {
		_, err := os.Stat(path)
		if (err == nil) != want {
			t.Errorf("%s: %v", path, err)
		}
	}

	none := NewCache("")
	if none.Prune() != 0 {
		t.Error("pruned without a folder")
	}

	if _, _, ok := none.Get(Airports, south); ok {
		t.Error("kept without a folder, before a put")
	}
}

// Without a folder, the items put are kept in memory, fresh, as long as
// retain keeps them: not fetched again for each route.
func TestCacheWithoutFolder(t *testing.T) {
	t.Parallel()

	none := NewCache("")
	one := []Item{{ID: "1", Name: "A", Lat: 50.1, Lon: 8.6}}

	if none.Put(Airports, testCountry, nil) != nil || none.Put(Navaids, testCountry, one) != nil {
		t.Error("put without a folder")
	}

	if got, fresh, ok := none.Get(Airports, testCountry); !ok || !fresh || got == nil ||
		len(got) != 0 {
		t.Errorf("airports: %v, fresh %t, kept %t", got, fresh, ok)
	}

	if got, fresh, ok := none.Get(Navaids, testCountry); !ok || !fresh || len(got) != 1 {
		t.Errorf("navaids: %d, fresh %t, kept %t", len(got), fresh, ok)
	}

	// Another route's form peeks at them too.
	if got := none.Peek(Navaids, testCountry); len(got) != 1 {
		t.Errorf("navaids peeked: %d", len(got))
	}

	none.retain([]need{{ep: Navaids, country: testCountry}})

	if _, _, ok := none.Get(Airports, testCountry); ok {
		t.Error("kept once retain let go")
	}

	if got := none.Peek(Airports, testCountry); len(got) != 0 {
		t.Errorf("peeked once retain let go: %v", got)
	}
}

// A file that can't be used, here of another version, is read once while
// it doesn't change, not for each Get, and again once it does.
func TestCacheUnusableReadOnce(t *testing.T) {
	t.Parallel()

	c := NewCache(t.TempDir())
	path := c.path(Airports, testCountry)

	write := func(version int, mod time.Time) {
		t.Helper()

		raw, err := json.Marshal(cached{Version: version, Items: []Item{{ID: "1"}}})
		if err == nil {
			raw, err = diskcache.Gzip(raw)
		}

		if err == nil {
			err = os.WriteFile(path, raw, 0o600)
		}

		if err == nil {
			err = os.Chtimes(path, mod, mod)
		}

		if err != nil {
			t.Fatal(err)
		}
	}

	var reads atomic.Int32

	c.load = func(path string) ([]Item, time.Time, error) {
		reads.Add(1)

		return load(path)
	}

	mod := time.Now().Add(-time.Hour)
	write(cacheVersion+1, mod)

	for range 2 {
		if _, _, ok := c.Get(Airports, testCountry); ok {
			t.Error("another version kept")
		}

		if got := c.Peek(Airports, testCountry); got != nil {
			t.Errorf("another version peeked: %v", got)
		}
	}

	if got := reads.Load(); got != 1 {
		t.Errorf("read %d times", got)
	}

	write(cacheVersion, mod.Add(time.Second))

	if items, _, ok := c.Get(Airports, testCountry); !ok || len(items) != 1 {
		t.Errorf("replaced: %+v, %t", items, ok)
	}

	if got := reads.Load(); got != 2 {
		t.Errorf("read %d times once replaced", got)
	}
}

// A file that couldn't be read, e.g. as another program had it open for a
// moment, is read again at the next Get, unlike one that can't be used.
func TestCacheReadFailedAgain(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()

	items := []Item{{ID: "1", Name: "A", Lat: 50.1, Lon: 8.6}}

	err := NewCache(dir).Put(Airports, testCountry, items)
	if err != nil {
		t.Fatal(err)
	}

	c := NewCache(dir)

	var reads atomic.Int32

	c.load = func(path string) ([]Item, time.Time, error) {
		if reads.Add(1) == 1 {
			return nil, time.Time{}, &fs.PathError{Op: "read", Path: path, Err: errOffline}
		}

		return load(path)
	}

	if _, _, ok := c.Get(Airports, testCountry); ok {
		t.Error("kept, read failed")
	}

	if items, _, ok := c.Get(Airports, testCountry); !ok || len(items) != 1 {
		t.Errorf("read again: %+v, %t", items, ok)
	}

	// load tells which: a folder can be opened but not read; a file that
	// isn't gzip can be read but not used.
	_, _, err = load(dir)
	if err == nil || errors.Is(err, errUnusable) {
		t.Errorf("a folder: %v", err)
	}

	damaged := filepath.Join(dir, "damaged.json.gz")

	err = os.WriteFile(damaged, []byte("not gzip"), 0o600)
	if err != nil {
		t.Fatal(err)
	}

	_, _, err = load(damaged)
	if !errors.Is(err, errUnusable) {
		t.Errorf("damaged: %v", err)
	}
}

// A file is read once while it doesn't change, here by its time and
// size, and again once it does; one written is kept as read.
func TestCacheReadOnce(t *testing.T) {
	t.Parallel()

	c := NewCache(t.TempDir())

	err := c.Put(Airports, testCountry, []Item{{ID: "1", Name: "A", Lat: 50.1, Lon: 8.6}})
	if err != nil {
		t.Fatal(err)
	}

	path := c.path(Airports, testCountry)

	info, err := os.Stat(path)
	if err != nil {
		t.Fatal(err)
	}

	err = os.WriteFile(path, bytes.Repeat([]byte("x"), int(info.Size())), 0o600)
	if err == nil {
		err = os.Chtimes(path, info.ModTime(), info.ModTime())
	}

	if err != nil {
		t.Fatal(err)
	}

	if items, fresh, ok := c.Get(Airports, testCountry); !ok || !fresh || len(items) != 1 {
		t.Errorf("read again: %+v, %v", items, ok)
	}

	// Kept while a route needs it, read anew once none does.
	key := need{ep: Airports, country: testCountry}
	c.retain([]need{key, {ep: Navaids, country: testCountry}})

	if _, _, ok := c.Get(Airports, testCountry); !ok {
		t.Error("needed, read again")
	}

	c.retain([]need{{ep: Navaids, country: testCountry}})

	if _, _, ok := c.Get(Airports, testCountry); ok {
		t.Error("not needed, still kept")
	}

	err = c.Put(Airports, testCountry, []Item{{ID: "1", Name: "A", Lat: 50.1, Lon: 8.6}})
	if err != nil {
		t.Fatal(err)
	}

	info, err = os.Stat(path)
	if err != nil {
		t.Fatal(err)
	}

	// Of the same size, but another time: read anew.
	later := info.ModTime().Add(time.Second)

	err = os.WriteFile(path, bytes.Repeat([]byte("x"), int(info.Size())), 0o600)
	if err == nil {
		err = os.Chtimes(path, later, later)
	}

	if err != nil {
		t.Fatal(err)
	}

	if _, _, ok := c.Get(Airports, testCountry); ok {
		t.Error("changed file not read again")
	}

	// Gone, it is gone.
	err = c.Put(Airports, testCountry, nil)
	if err == nil {
		err = os.Remove(path)
	}

	if err != nil {
		t.Fatal(err)
	}

	if _, _, ok := c.Get(Airports, testCountry); ok {
		t.Error("removed file read")
	}
}

// A file asked for by several at once, e.g. a newer route's Kept while
// the route before's names are looked up, is read by one of them only.
func TestCacheReadAtOnce(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		dir := t.TempDir()
		items := []Item{{ID: "1", Name: "A", Lat: 50.1, Lon: 8.6}}

		err := NewCache(dir).Put(Airports, testCountry, items)
		if err != nil {
			t.Fatal(err)
		}

		c := NewCache(dir)

		var reads atomic.Int32

		c.load = func(path string) ([]Item, time.Time, error) {
			reads.Add(1)
			time.Sleep(time.Second)

			return load(path)
		}

		var wg sync.WaitGroup

		for range 4 {
			wg.Go(func() {
				if items, _, ok := c.Get(Airports, testCountry); !ok || len(items) != 1 {
					t.Errorf("%+v, %v", items, ok)
				}
			})
		}

		wg.Wait()

		if got := reads.Load(); got != 1 {
			t.Errorf("read %d times", got)
		}
	})
}

// Items put while their file is being read, here ones that can't be
// written to a folder that can't be written to, are those kept: the read
// doesn't put the file's over them.
func TestCachePutWhileRead(t *testing.T) {
	t.Parallel()

	if runtime.GOOS == "windows" || os.Geteuid() == 0 {
		t.Skip("needs a folder that can't be written to")
	}

	synctest.Test(t, func(t *testing.T) {
		dir := t.TempDir()

		old := []Item{{ID: "1", Name: "OLD", Lat: 50.1, Lon: 8.6}}

		err := NewCache(dir).Put(Airports, testCountry, old)
		if err != nil {
			t.Fatal(err)
		}

		err = os.Chmod(dir, 0o500) // a folder: read, not written
		if err != nil {
			t.Fatal(err)
		}

		t.Cleanup(func() { _ = os.Chmod(dir, 0o700) }) // a folder, as it was

		c := NewCache(dir)
		release := make(chan struct{})

		c.load = func(path string) ([]Item, time.Time, error) {
			<-release

			return load(path)
		}

		var wg sync.WaitGroup

		wg.Go(func() { _, _, _ = c.Get(Airports, testCountry) })
		synctest.Wait()

		wg.Go(func() {
			err := c.Put(Airports, testCountry, []Item{{ID: "1", Name: "NEW", Lat: 50.1, Lon: 8.6}})
			if err == nil {
				t.Error("written to a folder that can't be")
			}
		})
		synctest.Wait()
		close(release)
		wg.Wait()

		if items, _, ok := c.Get(Airports, testCountry); !ok || names(items) != "NEW" {
			t.Errorf("%+v, kept %v", items, ok)
		}
	})
}

// Items that can't be written, here as the cache's folder is a file, are
// kept in memory while there is no file, fresh as fetched, until no
// route needs them.
func TestCacheUnwritten(t *testing.T) {
	t.Parallel()

	blocked := filepath.Join(t.TempDir(), "openaip")

	err := os.WriteFile(blocked, nil, 0o600)
	if err != nil {
		t.Fatal(err)
	}

	c := NewCache(blocked)
	clock := testutil.NewClock(time.Date(2026, 11, 1, 12, 0, 0, 0, time.UTC))
	c.now = clock.Now

	err = c.Put(Airports, testCountry, []Item{{ID: "1", Name: "A", Lat: 50.1, Lon: 8.6}})
	if err == nil {
		t.Fatal("written into a file")
	}

	if items, fresh, ok := c.Get(Airports, testCountry); !ok || !fresh || len(items) != 1 {
		t.Errorf("unwritten: %+v, fresh %v, kept %v", items, fresh, ok)
	}

	clock.Add(freshFor)

	if _, fresh, ok := c.Get(Airports, testCountry); !ok || fresh {
		t.Errorf("unwritten, later: fresh %v, kept %v", fresh, ok)
	}

	c.retain(nil)

	if _, _, ok := c.Get(Airports, testCountry); ok {
		t.Error("unwritten, kept though no route needs it")
	}
}

// Items that can't be written over a file kept, here to a folder that
// can't be written to, are those used while the file doesn't change.
func TestCacheUnwrittenOver(t *testing.T) {
	t.Parallel()

	if runtime.GOOS == "windows" || os.Geteuid() == 0 {
		t.Skip("needs a folder that can't be written to")
	}

	dir := t.TempDir()
	c := NewCache(dir)

	err := c.Put(Airports, testCountry, []Item{{ID: "1", Name: "OLD", Lat: 50.1, Lon: 8.6}})
	if err != nil {
		t.Fatal(err)
	}

	err = os.Chmod(dir, 0o500) // a folder: read, not written
	if err != nil {
		t.Fatal(err)
	}

	t.Cleanup(func() { _ = os.Chmod(dir, 0o700) }) // a folder, as it was

	err = c.Put(Airports, testCountry, []Item{{ID: "1", Name: "NEW", Lat: 50.1, Lon: 8.6}})
	if err == nil {
		t.Fatal("written to a folder that can't be")
	}

	if items, fresh, ok := c.Get(Airports, testCountry); !ok || !fresh || names(items) != "NEW" {
		t.Errorf("unwritten: %+v, fresh %v, kept %v", items, fresh, ok)
	}

	// The file changed: read anew.
	later := time.Now().Add(time.Hour)

	err = os.Chtimes(c.path(Airports, testCountry), later, later)
	if err != nil {
		t.Fatal(err)
	}

	if items, _, ok := c.Get(Airports, testCountry); !ok || names(items) != "OLD" {
		t.Errorf("changed: %+v, kept %v", items, ok)
	}
}

// Items fetched that can't be kept are used, and not asked for again
// while fresh; the log says why they aren't kept, each time it fails.
func TestNamesUnwritten(t *testing.T) {
	t.Parallel()

	blocked := filepath.Join(t.TempDir(), "openaip")

	err := os.WriteFile(blocked, nil, 0o600)
	if err != nil {
		t.Fatal(err)
	}

	l, out := testutil.Logger()
	lister := &fakeLister{mu: sync.Mutex{}, items: testItems(t), err: nil, calls: 0, backoff: 0}
	n := testNamer(lister, NewCache(blocked), l)

	for range 2 {
		if retry := check(t)(n.Names(t.Context(), t.Context(), testPoints())); retry != 0 {
			t.Errorf("trying again in %s", retry)
		}
	}

	checkNames(t, n.Kept(testPoints()))

	if lister.calls != 3 || strings.Count(out.String(), "openAIP cache: mkdir ") != 3 {
		t.Errorf("%d requests:\n%s", lister.calls, out)
	}
}

// The app stopping before a country is asked for asks nothing more, and
// tells no one: there is no one to tell.
func TestNamesAppDone(t *testing.T) {
	t.Parallel()

	l, out := testutil.Logger()
	lister := &fakeLister{mu: sync.Mutex{}, items: testItems(t), err: nil, calls: 0, backoff: 0}
	n := testNamer(lister, NewCache(t.TempDir()), l)

	app, cancel := context.WithCancel(t.Context())
	cancel()

	_, asked, err := n.fetch(app, need{ep: Airports, country: testCountry}, false)
	if !errors.Is(err, context.Canceled) || asked || lister.calls != 0 {
		t.Errorf("%d requests, error %v", lister.calls, err)
	}

	got, retry := n.Names(app, t.Context(), testPoints())
	if len(got) != 8 || got[0] != (route.Name{}) || retry != 0 || lister.calls != 0 ||
		out.String() != "" {
		t.Errorf("%d requests, names %+v, trying again in %s:\n%s", lister.calls, got, retry, out)
	}
}

// A country of more than maxPages pages, or whose items are all left
// out, isn't asked for again for a day, one whose answer wasn't all of
// the list for an hour, nor taken as an error to try again soon for: it
// may be the same, and cost as many requests. The names are asked for
// again once the wait is over, without another route.
func TestNamesTooLarge(t *testing.T) {
	t.Parallel()

	for _, held := range []struct {
		err  error
		wait time.Duration
	}{
		{errTooManyPages, heldBackFor},
		{errNoneUsable, heldBackFor},
		{fmt.Errorf("%w: its count changed between pages", errIncomplete), incompleteFor},
	} {
		l, out := testutil.Logger()
		lister := &fakeLister{
			mu: sync.Mutex{}, items: testItems(t), err: nil, calls: 0, backoff: 0,
			failFor: map[string]error{testCountry: held.err}, onList: nil, asked: nil,
		}
		cache := NewCache(t.TempDir())
		clock := testutil.NewClock(time.Date(2026, 11, 1, 12, 0, 0, 0, time.UTC))
		cache.now = clock.Now
		n := testNamer(lister, cache, l)

		for _, tc := range []struct {
			after, retry time.Duration
			calls        int
		}{
			{0, held.wait, 3},
			{held.wait - time.Second, time.Second, 3},
			{time.Second, held.wait, 6},
		} {
			clock.Add(tc.after)

			names, retry := n.Names(t.Context(), t.Context(), testPoints())
			if retry != tc.retry || names[0] != (route.Name{}) || lister.calls != tc.calls {
				t.Errorf("%v after %s: %d requests, trying again in %s", held.err, tc.after,
					lister.calls, retry)
			}
		}

		if strings.Count(out.String(), held.err.Error()+"; using those kept of it, "+
			"asking again in "+held.wait.String()) != 6 {
			t.Errorf("log:\n%s", out)
		}
	}
}

// However short openAIP's back-off, names are asked for again a minute
// later at the earliest, and an error is logged once until another comes,
// or until the names came.
func TestNamesRetry(t *testing.T) {
	t.Parallel()

	l, out := testutil.Logger()
	lister := &fakeLister{
		mu:      sync.Mutex{},
		items:   testItems(t),
		err:     ErrAuth,
		calls:   0,
		backoff: time.Second,
	}
	n := testNamer(lister, NewCache(""), l)

	for range 3 {
		if _, retry := n.Names(t.Context(), t.Context(), testPoints()); retry != throttle.MinRetry {
			t.Errorf("trying again in %s", retry)
		}
	}

	lister.err = errOffline

	_, _ = n.Names(t.Context(), t.Context(), testPoints())

	lister.err = nil

	_, _ = n.Names(t.Context(), t.Context(), testPoints())

	// None kept, so that they are asked for again.
	lister.err, n.cache = errOffline, NewCache("")

	_, _ = n.Names(t.Context(), t.Context(), testPoints())

	if strings.Count(out.String(), "refused") != 1 || strings.Count(out.String(), "offline") != 2 {
		t.Errorf("log:\n%s", out)
	}
}

// Near tells the nearest item kept within 5 km of each point looked up
// as a reporting point, a radio aid or one of no type, without asking
// openAIP: nothing for an aerodrome or a point of the pilot's own, and
// nothing at all without the sim's airports.
func TestNear(t *testing.T) {
	t.Parallel()

	l, _ := testutil.Logger()
	lister := &fakeLister{mu: sync.Mutex{}, items: testItems(t), err: nil, calls: 0, backoff: 0}
	cache := NewCache(t.TempDir())
	n := testNamer(lister, cache, l)

	points := append(testPoints(), route.Point{Lat: 50.0103, Lon: 8.5100, Type: "Town"})

	// Nothing kept yet.
	if got := n.Near(points); got[4] != "no openAIP reporting point within 5 km" ||
		got[1] != "openAIP has no navaids of DE fetched or kept" || lister.calls != 0 {
		t.Errorf("none kept: %q, %d requests", got, lister.calls)
	}

	n.Names(t.Context(), t.Context(), points)

	calls := lister.calls
	got := n.Near(points)

	for i, want := range map[int]string{
		0: "",
		1: `nearest openAIP navaid "TESTVOR" (TVR) 66 m away`,
		4: `nearest openAIP reporting point "WHISKEY" 143 m away`,
		5: "",
		8: "",
	} {
		if got[i] != want {
			t.Errorf("point %d: %q, want %q", i+1, got[i], want)
		}
	}

	if lister.calls != calls {
		t.Errorf("%d requests", lister.calls-calls)
	}

	n.airports = func() []position.Airport { return nil }
	if got := n.Near(points); slices.ContainsFunc(got, func(s string) bool { return s != "" }) {
		t.Errorf("without airports: %q", got)
	}
}

// Of two items at the same position, the later one wins, also where the
// latitude's distance, which skips far items, rounds above the
// haversine distance of the first.
func TestNearestWithinTie(t *testing.T) {
	t.Parallel()

	const lon = 110.1112430094202

	p := route.Point{Lat: 76.35989960220121, Lon: lon, Type: "ReportingPoint"}
	items := map[Endpoint][]Item{ReportingPoints: {
		{ID: "first", Lat: 76.50661208000393, Lon: lon},
		{ID: "second", Lat: 76.50661208000393, Lon: lon},
	}}

	got, _, _ := nearestWithin(p, kindReporting, items, 1e6)
	if got == nil || got.ID != "second" {
		t.Errorf("nearest %+v", got)
	}
}

// Near tells of a radio aid why openAIP names none there: the nearest VOR
// too far, none near, none of its country kept, no country; with the
// navaids of another of its countries missing besides.
func TestNearRadioAids(t *testing.T) {
	t.Parallel()

	l, _ := testutil.Logger()
	lister := &fakeLister{mu: sync.Mutex{}, items: testItems(t), err: nil, calls: 0, backoff: 0}
	n := testNamer(lister, NewCache(t.TempDir()), l)

	points := []route.Point{
		{Lat: 50.1003, Lon: 8.6004, Type: "Aerodrome"},
		{Lat: 50.1500, Lon: 8.6600, Type: "RadioAid"},
		{Lat: 50.0300, Lon: 8.5300, Type: "RadioAid"},
		{Lat: 50.1000, Lon: 9.2500, Type: "RadioAid"},
		{Lat: 10, Lon: 10, Type: "RadioAid"},
		// Within 30 km of a DE and an FR airport: in both, FR's navaids
		// none.
		{Lat: 50.1500, Lon: 8.9000, Type: "RadioAid"},
	}

	n.Names(t.Context(), t.Context(), points)

	got := n.Near(points)
	for i, want := range []string{
		"",
		`no openAIP VOR or NDB within 0.25 NM, nearest openAIP navaid "TESTVOR" (TVR) 713 m away`,
		"no openAIP VOR or NDB within 5 km",
		"openAIP has no navaids of FR fetched or kept",
		"no country for openAIP, no airport of the sim being within 300 km",
		"no openAIP VOR or NDB within 5 km; openAIP has no navaids of FR fetched or kept",
	} {
		if got[i] != want {
			t.Errorf("point %d: %q, want %q", i+1, got[i], want)
		}
	}
}

// radioAidNear also tells of countries left out, alone or besides, a DME
// alone, the nearer of two, and a VOR without a name, which goes before a
// DME nearer.
func TestRadioAidNear(t *testing.T) {
	t.Parallel()

	p := route.Point{Lat: 50, Lon: 8.001, Type: "RadioAid"}
	have := map[need]bool{{ep: Navaids, country: "DE"}: true}
	dme := func(name string, lon float64) Item {
		return Item{Name: name, Identifier: "TDM", Type: 0, Lat: 50, Lon: lon}
	}

	for _, c := range []struct {
		name      string
		countries []string
		navaids   []Item
		want      string
	}{
		{
			name: "left out", countries: []string{"CZ", "PL"}, navaids: nil,
			want: "CZ, PL left out of openAIP's, the route being in more than 10 countries",
		},
		{
			name: "missing and left out", countries: []string{"AT", "CZ"}, navaids: nil,
			want: "openAIP has no navaids of AT fetched or kept; CZ left out of openAIP's, " +
				"the route being in more than 10 countries",
		},
		{
			name: "two missing", countries: []string{"DE", "AT", "CH"},
			navaids: []Item{{Name: "FAR", Identifier: "FAR", Type: 3, Lat: 50, Lon: 8.02}},
			want: `no openAIP VOR or NDB within 0.25 NM, nearest openAIP navaid "FAR" (FAR) ` +
				"1.4 km away; openAIP has no navaids of AT, CH fetched or kept",
		},
		{
			name: "DME", countries: []string{"DE", "CZ"},
			navaids: []Item{dme("TESTDME", 8), dme("FARDME", 8.004)},
			want: `only an openAIP DME or TACAN within 0.25 NM: "TESTDME" (TDM) 71 m away; ` +
				"CZ left out of openAIP's, the route being in more than 10 countries",
		},
		{
			name: "unnamed", countries: []string{"DE"},
			navaids: []Item{dme("TESTDME", 8.001), {Type: 3, Lat: 50, Lon: 8}},
			want:    "openAIP's VOR or NDB 71 m away has no name",
		},
		{
			name: "no identifier", countries: []string{"DE"},
			navaids: []Item{{Name: "FAR", Type: 3, Lat: 50, Lon: 8.02}},
			want:    `no openAIP VOR or NDB within 0.25 NM, nearest openAIP navaid "FAR" 1.4 km away`,
		},
	} {
		items := map[Endpoint][]Item{Navaids: c.navaids}

		got := radioAidNear(p, c.countries, []string{"DE", "AT", "CH"}, have, items)
		if got != c.want {
			t.Errorf("%s: %q, want %q", c.name, got, c.want)
		}
	}
}

package geonames

import (
	"context"
	"errors"
	"fmt"
	"io/fs"
	"maps"
	"math"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"testing/synctest"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/diskcache"
	"github.com/saschagrunert/skydemon-connect/internal/places"
	"github.com/saschagrunert/skydemon-connect/internal/route"
	"github.com/saschagrunert/skydemon-connect/internal/testutil"
	"github.com/saschagrunert/skydemon-connect/internal/throttle"
)

// errOffline is a fetch's error without a back-off.
var errOffline = errors.New("offline")

// A town's name is cleaned, with an ident made of it and no code, as
// GeoNames', without spelled letters: Lima is a town, not L; a point
// without a town has none.
func TestNamesOfTowns(t *testing.T) {
	t.Parallel()

	got := namesOf([]foundTown{
		{Name: " Mühlwiese  an der Probe ", M: 12, From: "GeoNames AT"},
		{},
		{Name: "\x00", M: 3, From: "GeoNames cities500"},
		{Name: "Lima", M: 5, From: "GeoNames cities500"},
	})
	want := []route.Name{
		{Name: "Mühlwiese an der Probe", Ident: "MUHLW", From: route.FromGeoNames},
		{},
		{},
		{Name: "Lima", Ident: "LIMA", From: route.FromGeoNames},
	}

	if !slices.Equal(got, want) {
		t.Errorf("%+v", got)
	}
}

// fakeLister lists dumps by country, else fails with err, counting the
// requests.
type fakeLister struct {
	mu      sync.Mutex
	dumps   map[string]Dump
	err     error
	backoff time.Duration
	asked   []string
}

func (f *fakeLister) Country(_ context.Context, country, _ string) (Dump, error) {
	f.mu.Lock()
	defer f.mu.Unlock()

	f.asked = append(f.asked, country)

	if f.err != nil {
		return Dump{}, f.err
	}

	d, ok := f.dumps[country]
	if !ok {
		return Dump{}, fmt.Errorf("GeoNames %s: %w", country, ErrNoCountry)
	}

	return d, nil
}

func (f *fakeLister) Backoff() time.Duration { return f.backoff }

func (f *fakeLister) requests() []string {
	f.mu.Lock()
	defer f.mu.Unlock()

	return slices.Clone(f.asked)
}

// testNamer is a namer of bundled, its clock and its lister, which has
// Austria's dump.
func testNamer(t *testing.T, bundled []places.Place) (*Namer, *testutil.Clock, *fakeLister) {
	t.Helper()

	p, err := places.Of(places.Origin{Source: "GeoNames cities500", Date: "d", SHA256: "s"},
		bundled)
	if err != nil {
		t.Fatal(err)
	}

	clk := testutil.NewClock(time.Now())
	f := &fakeLister{
		mu: sync.Mutex{}, dumps: map[string]Dump{"AT": townDump()}, err: nil, backoff: 0,
		asked: nil,
	}
	cache := NewCache(t.TempDir())
	cache.now = clk.Now

	n := NewNamer(p, nil, cache, testutil.Log(t))
	n.client, n.now = f, clk.Now

	return n, clk, f
}

// Made up: SkyDemon's town Talheim, at townLat, townLon, which GeoNames
// has as the village Talheim im Tale, 40 m away, with its municipality's
// seat Großgemeinde 102 m away; the bundled places have only the seat.
const (
	townLat = 47.21234
	townLon = 13.72345
)

// seat is the municipality's seat Großgemeinde, of Austria.
func seat() places.Place {
	return places.Place{
		Name: "Großgemeinde", Lat: townLat + testutil.MetresNorth(102), Lon: townLon, Country: "AT",
		Kind: places.KindLocalSeat,
	}
}

// townDump is Austria's places at Talheim: the seat and the village.
func townDump() Dump {
	return Dump{
		Source: "GeoNames AT", Date: "2026-11-29", SHA256: "ab",
		Places: []places.Place{
			seat(),
			{
				Name:    "Talheim im Tale",
				Lat:     townLat - testutil.MetresNorth(40),
				Lon:     townLon,
				Country: "AT",
				Kind:    places.KindPlace,
			},
		},
		Skipped: 0,
	}
}

// talheim is SkyDemon's town Talheim.
func talheim() route.Point { return route.Point{Lat: townLat, Lon: townLon, Type: "Town"} }

// A town's countries are those of the nearest bundled place, and of
// another country's about as near.
func TestCountriesAt(t *testing.T) {
	t.Parallel()

	north := testutil.MetresNorth

	n, _, _ := testNamer(t, []places.Place{
		{Name: "Grenzau", Lat: 48.41234 + north(300), Lon: 13.21234, Country: "AT"},
		{Name: "Grenzbach", Lat: 48.41234 - north(1200), Lon: 13.21234, Country: "DE"},
		{Name: "Bergau", Lat: 47.41234 + north(6600), Lon: 12.91234, Country: "AT"},
		{Name: "Weit", Lat: 47.41234 - north(9700), Lon: 12.91234, Country: "IT"},
		{Name: "Nordheim", Lat: 46.51234 + north(1000), Lon: 14.11234, Country: "AT"},
		{Name: "Südheim", Lat: 46.51234 - north(3990), Lon: 14.11234, Country: "SI"},
		{Name: "Niemandsland", Lat: 10, Lon: 10, Country: ""},
		{Name: "Niemand", Lat: 20, Lon: 20, Country: ""},
		{Name: "Fernland", Lat: 20.01, Lon: 20, Country: "IT"},
		// Exactly 3 km apart from a town at borderLat, 13, see below.
		{Name: "Nordhaus", Lat: 0.01, Lon: 13, Country: "AT"},
		{Name: "Südhaus", Lat: -0.02, Lon: 13, Country: "SI"},
	})

	// borderLat is where Südhaus is exactly 3 km farther than Nordhaus, as
	// the places have them.
	const borderLat = 0.0084898054558680686

	near := n.bundled.Within(borderLat, 13, math.Inf(1), nil)
	if len(near) != 2 || near[0].M+borderM != near[1].M {
		t.Fatalf("not 3 km farther: %+v", near)
	}

	for _, tc := range []struct {
		name     string
		lat, lon float64
		want     string
	}{
		{"a border town", 48.41234, 13.21234, "AT DE"},
		{"the next country farther", 47.41234, 12.91234, "AT"},
		{"a border a little less than 3 km farther", 46.51234, 14.11234, "AT SI"},
		{"no place near", 0, 0, ""},
		{"no country", 10, 10, ""},
		{"the nearest with a country", 20, 20, "IT"},
		{"a place of another country exactly 3 km farther", borderLat, 13, "AT"},
	} {
		if got := strings.Join(n.countriesAt(tc.lat, tc.lon), " "); got != tc.want {
			t.Errorf("%s: %q", tc.name, got)
		}
	}

	points := []route.Point{
		{Lat: 48.41234, Lon: 13.21234, Type: "Town"},
		{Lat: 47.41234, Lon: 12.91234, Type: "Aerodrome"},
		{Lat: 47.41234, Lon: 12.91234, Type: "town"},
	}
	if got, left := n.countriesOf(points); !slices.Equal(got, []string{"AT", "DE"}) || left != nil {
		t.Errorf("of the route %v, left %v", got, left)
	}
}

// A route of towns in more than route.MaxCountries countries fetches the
// lists of those of the most towns only, and logs the rest once.
func TestNamesManyCountries(t *testing.T) {
	t.Parallel()

	bundled := make([]places.Place, 0, route.MaxCountries+2)
	points := make([]route.Point, 0, route.MaxCountries+3)
	country := func(i int) string { return "X" + string(rune('A'+i)) }

	for i := range route.MaxCountries + 2 {
		lat := float64(i)
		bundled = append(bundled, places.Place{
			Name: fmt.Sprintf("Town %d", i), Lat: lat, Lon: 0, Country: country(i),
			Kind: places.KindLocalSeat,
		})
		points = append(points, route.Point{Lat: lat, Lon: 0, Type: "Town"})
	}

	// The last country has two towns: it is kept, the two before it not.
	points = append(points, points[len(points)-1])

	n, _, f := testNamer(t, bundled)
	l, out := testutil.Logger()
	n.log = l

	towns, _ := n.towns(t.Context(), t.Context(), points)
	_, _ = n.towns(t.Context(), t.Context(), points)

	if asked := f.requests(); len(asked) != route.MaxCountries ||
		asked[len(asked)-1] != country(route.MaxCountries+1) {
		t.Errorf("asked %v", asked)
	}

	left := country(route.MaxCountries-1) + ", " + country(route.MaxCountries)
	if strings.Count(out.String(), "those of "+left+" are named from the places bundled") != 1 ||
		towns[route.MaxCountries].Name != fmt.Sprintf("Town %d", route.MaxCountries) {
		t.Errorf("towns %+v, log:\n%s", towns, out.String())
	}
}

// The town has the bundled seat's name until its country's places are
// fetched, and the village's after, fetched once while fresh, again once
// stale; a route without towns fetches nothing.
func TestNames(t *testing.T) {
	t.Parallel()

	n, clk, f := testNamer(t, []places.Place{seat()})
	points := []route.Point{{Lat: 47.3, Lon: 13.7, Type: "Aerodrome"}, talheim()}

	if got := n.local(points); got[0].Name != "" || got[1].Name != "Großgemeinde" ||
		got[1].From != "GeoNames cities500" || math.Abs(got[1].M-102) > 1 {
		t.Errorf("local %+v", got)
	}

	if towns, wait := n.towns(t.Context(), t.Context(), points[:1]); towns[0].Name != "" ||
		wait != 0 || len(f.requests()) != 0 {
		t.Errorf("without towns %+v, %s, asked %v", towns, wait, f.requests())
	}

	towns, wait := n.towns(t.Context(), t.Context(), points)
	if towns[1].Name != "Talheim im Tale" || towns[1].From != "GeoNames AT" || wait != 0 {
		t.Errorf("fetched %+v, %s", towns, wait)
	}

	_, _ = n.towns(t.Context(), t.Context(), points)

	if got := n.local(points); got[1].Name != "Talheim im Tale" ||
		!slices.Equal(f.requests(), []string{"AT"}) {
		t.Errorf("local %+v, asked %v", got, f.requests())
	}

	// Stale: fetched again; failing, the stale ones stay, and it tries
	// again later.
	clk.Add(freshFor)

	f.err = errOffline

	towns, wait = n.towns(t.Context(), t.Context(), points)
	if towns[1].Name != "Talheim im Tale" || wait != throttle.RetryLater || len(f.requests()) != 2 {
		t.Errorf("stale %+v, %s, asked %v", towns, wait, f.requests())
	}

	// Held back after the failure, also for a newer route, e.g. another
	// save in SkyDemon, until the wait is over.
	clk.Add(time.Minute)

	towns, wait = n.towns(t.Context(), t.Context(), points)
	if towns[1].Name != "Talheim im Tale" || wait != throttle.RetryLater-time.Minute ||
		len(f.requests()) != 2 {
		t.Errorf("held back %+v, %s, asked %v", towns, wait, f.requests())
	}

	f.err = nil

	clk.Add(throttle.RetryLater - time.Minute)

	if _, wait := n.towns(t.Context(), t.Context(), points); wait != 0 || len(f.requests()) != 3 {
		t.Errorf("again %s, asked %v", wait, f.requests())
	}
}

// Kept reads the places kept of the towns' countries, without fetching.
func TestKept(t *testing.T) {
	t.Parallel()

	n, _, f := testNamer(t, []places.Place{seat()})

	_, err := n.cache.Put("AT", townDump())
	if err != nil {
		t.Fatal(err)
	}

	if got := n.local([]route.Point{talheim()}); got[0].Name != "Großgemeinde" {
		t.Errorf("local before %+v", got)
	}

	// Peek, for a route not about to be served, reads none: of the
	// bundled places, until Kept read them.
	if got := n.Peek([]route.Point{talheim()}); got[0].Name != "Großgemeinde" {
		t.Errorf("peeked before %+v", got)
	}

	if got := n.kept([]route.Point{talheim()}); got[0].Name != "Talheim im Tale" ||
		len(f.requests()) != 0 {
		t.Errorf("kept %+v, asked %v", got, f.requests())
	}

	if got := n.Peek([]route.Point{talheim()}); got[0].Name != "Talheim im Tale" {
		t.Errorf("peeked %+v", got)
	}
}

// Peek logs nothing, and leaves the names logged last as they were: the
// route served's are logged again only once they change.
func TestPeekQuiet(t *testing.T) {
	t.Parallel()

	n, _, _ := testNamer(t, []places.Place{seat()})

	l, out := testutil.Logger()
	n.log = l

	n.Kept([]route.Point{talheim()})

	logged := out.String()

	n.Peek([]route.Point{talheim(), talheim()})
	n.Kept([]route.Point{talheim()})

	if logged == "" || out.String() != logged {
		t.Errorf("logged %q, then %q", logged, out.String())
	}
}

// A country's places asked for by several at once, e.g. a newer route's
// Kept while the route before's names are looked up, are read by one of
// them only.
func TestKeptAtOnce(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		n, _, _ := testNamer(t, []places.Place{seat()})

		_, err := n.cache.Put("AT", townDump())
		if err != nil {
			t.Fatal(err)
		}

		var reads atomic.Int32

		n.cache.load = func(path string) (*places.Places, error) {
			reads.Add(1)
			time.Sleep(time.Second)

			return places.Load(path)
		}

		var wg sync.WaitGroup

		for range 4 {
			wg.Go(func() {
				if got := n.kept([]route.Point{talheim()}); got[0].Name != "Talheim im Tale" {
					t.Errorf("kept %+v", got)
				}
			})
		}

		wg.Wait()

		if got := reads.Load(); got != 1 {
			t.Errorf("read %d times", got)
		}
	})
}

// The places of a country no longer needed are dropped once a route
// without it was named, and read again from the disk, not fetched, once
// a route needs them again.
func TestNamesRetain(t *testing.T) {
	t.Parallel()

	elsewhere := places.Place{Name: "Irgendwo", Lat: 50, Lon: 8, Country: "DE"}
	n, clk, f := testNamer(t, []places.Place{seat(), elsewhere})

	read := func() []string {
		n.mu.Lock()
		defer n.mu.Unlock()

		return slices.Sorted(maps.Keys(n.lists))
	}

	if towns, _ := n.towns(t.Context(), t.Context(), []route.Point{talheim()}); towns[0].Name !=
		"Talheim im Tale" || !slices.Equal(read(), []string{"AT"}) {
		t.Fatalf("%+v, read %v", towns, read())
	}

	// Asked for while a newer route is named: kept for it.
	done, cancel := context.WithCancel(t.Context())
	cancel()

	other := []route.Point{{Lat: 50, Lon: 8, Type: "Town"}}
	_, _ = n.towns(t.Context(), done, other)

	if got := read(); !slices.Equal(got, []string{"AT"}) {
		t.Errorf("with the route's context done, read %v", got)
	}

	_, _ = n.towns(t.Context(), t.Context(), other)

	if got := read(); len(got) != 0 {
		t.Errorf("not needed, still read %v", got)
	}

	// The file's time, by the PC's clock, is not ahead of the namer's.
	clk.Add(time.Minute)

	towns, _ := n.towns(t.Context(), t.Context(), []route.Point{talheim()})
	if towns[0].Name != "Talheim im Tale" || !slices.Equal(read(), []string{"AT"}) ||
		!slices.Equal(f.requests(), []string{"AT", "DE"}) {
		t.Errorf("again %+v, read %v, asked %v", towns, read(), f.requests())
	}
}

// Places fetched that can't be kept, here as the cache's folder is a
// file, name the towns all the same, and aren't fetched again while
// fresh; the log says why they aren't kept.
func TestNamesUnwritten(t *testing.T) {
	t.Parallel()

	elsewhere := places.Place{Name: "Irgendwo", Lat: 50, Lon: 8, Country: "DE"}
	n, _, f := testNamer(t, []places.Place{seat(), elsewhere})

	blocked := filepath.Join(t.TempDir(), "geonames")

	err := os.WriteFile(blocked, nil, 0o600)
	if err != nil {
		t.Fatal(err)
	}

	l, out := testutil.Logger()
	n.cache.files, n.log = diskcache.New(blocked, cacheExt, keepFor), l

	for range 2 {
		towns, wait := n.towns(t.Context(), t.Context(), []route.Point{talheim()})
		if towns[0].Name != "Talheim im Tale" || wait != 0 ||
			!slices.Equal(f.requests(), []string{"AT"}) {
			t.Errorf("%+v, %s, asked %v", towns, wait, f.requests())
		}
	}

	if strings.Count(out.String(), "route: town names from GeoNames: GeoNames cache: ") != 1 ||
		!strings.Contains(out.String(), "2 places of AT, of 2026-11-29, fetched") {
		t.Errorf("log:\n%s", out)
	}

	// Held while a route needs them only: a later route that needs them
	// again fetches them again.
	_, _ = n.towns(t.Context(), t.Context(), []route.Point{{Lat: 50, Lon: 8, Type: "Town"}})

	towns, _ := n.towns(t.Context(), t.Context(), []route.Point{talheim()})
	if towns[0].Name != "Talheim im Tale" ||
		!slices.Equal(f.requests(), []string{"AT", "DE", "AT"}) {
		t.Errorf("later %+v, asked %v", towns, f.requests())
	}
}

// Places kept with a time ahead, by a clock that was wrong when they were
// fetched, aren't fresh: they are fetched again.
func TestNamesFetchedAhead(t *testing.T) {
	t.Parallel()

	n, clk, f := testNamer(t, []places.Place{seat()})

	_, err := n.cache.Put("AT", townDump())
	if err != nil {
		t.Fatal(err)
	}

	ahead := clk.Now().Add(365 * 24 * time.Hour)

	err = os.Chtimes(n.cache.path("AT"), ahead, ahead)
	if err != nil {
		t.Fatal(err)
	}

	towns, wait := n.towns(t.Context(), t.Context(), []route.Point{talheim()})
	if towns[0].Name != "Talheim im Tale" || wait != 0 ||
		!slices.Equal(f.requests(), []string{"AT"}) {
		t.Errorf("%+v, %s, asked %v", towns, wait, f.requests())
	}
}

// A stale list that GeoNames has no more, or none that can be used of,
// stays, and the log says the towns are named from it; without a list
// kept, from the bundled places.
func TestNamesNoListKept(t *testing.T) {
	t.Parallel()

	n, clk, f := testNamer(t, []places.Place{seat()})
	l, out := testutil.Logger()
	n.log = l

	_, err := n.cache.Put("AT", townDump())
	if err != nil {
		t.Fatal(err)
	}

	// Kept a little after the clock's start.
	clk.Add(freshFor + time.Minute)

	f.err = fmt.Errorf("GeoNames AT: %w", ErrNoCountry)

	towns, wait := n.towns(t.Context(), t.Context(), []route.Point{talheim()})
	if towns[0].Name != "Talheim im Tale" || wait != noListFor || len(f.requests()) != 1 ||
		!strings.Contains(out.String(), "the towns of AT are named from the places kept,") {
		t.Errorf("kept %+v, %s, asked %v; log:\n%s", towns, wait, f.requests(), out)
	}

	n, _, f = testNamer(t, []places.Place{seat()})
	l, out = testutil.Logger()
	n.log = l
	f.err = fmt.Errorf("GeoNames AT: %w: too large", ErrUnusable)

	towns, _ = n.towns(t.Context(), t.Context(), []route.Point{talheim()})
	if towns[0].Name != "Großgemeinde" ||
		!strings.Contains(out.String(), "the towns of AT are named from the places bundled,") {
		t.Errorf("bundled %+v; log:\n%s", towns, out)
	}
}

// A naming's error is logged once while it stays the same, and again
// after one without, each error once, saying which places name the towns
// meanwhile.
func TestNamesLog(t *testing.T) {
	t.Parallel()

	north := testutil.MetresNorth

	n, clk, f := testNamer(t, []places.Place{
		{Name: "Grenzau", Lat: 48.41234 + north(300), Lon: 13.21234, Country: "AT"},
		{Name: "Grenzbach", Lat: 48.41234 - north(1200), Lon: 13.21234, Country: "DE"},
	})
	l, out := testutil.Logger()
	n.log = l
	f.err = errOffline
	points := []route.Point{{Lat: 48.41234, Lon: 13.21234, Type: "Town"}}

	for range 2 {
		_, _ = n.towns(t.Context(), t.Context(), points)
	}

	// The second naming, held back, asks nothing and tells nothing new.
	want := "route: town names from GeoNames: offline; using the places bundled " +
		"where none are kept, trying again in 5m0s\n"
	if out.String() != want || !slices.Equal(f.requests(), []string{"AT", "DE"}) {
		t.Errorf("asked %v; log:\n%s", f.requests(), out)
	}

	// Asked again after the wait, failing as before, it tells nothing new
	// either: the naming held back failed as it did.
	clk.Add(throttle.RetryLater)

	_, _ = n.towns(t.Context(), t.Context(), points)

	if out.String() != want || len(f.requests()) != 4 {
		t.Errorf("asked again %v; log:\n%s", f.requests(), out)
	}

	// Both countries' places come; stale, they are kept.
	clk.Add(throttle.RetryLater)
	f.mu.Lock()
	f.err, f.dumps["DE"] = nil, Dump{
		Source: "GeoNames DE", Date: "2026-11-29", SHA256: "cd", Places: nil, Skipped: 0,
	}
	f.mu.Unlock()

	_, _ = n.towns(t.Context(), t.Context(), points)

	clk.Add(freshFor + time.Minute)

	f.mu.Lock()

	f.err = errOffline
	f.mu.Unlock()

	before := out.String()

	_, _ = n.towns(t.Context(), t.Context(), points)

	if got := strings.TrimPrefix(out.String(), before); got != "route: town names from "+
		"GeoNames: offline; using the places kept, trying again in 5m0s\n" {
		t.Errorf("log again:\n%s", got)
	}
}

// After a back-off no more countries are asked for, and the wait is the
// back-off; a country GeoNames has no list of isn't asked for again for
// a day, and is no error, but the wait is until then, so that it is asked
// for again without another route; with the route's ctx done nothing is
// asked.
func TestNamesFails(t *testing.T) {
	t.Parallel()

	north := testutil.MetresNorth

	bundled := []places.Place{
		{Name: "Grenzau", Lat: 48.41234 + north(300), Lon: 13.21234, Country: "AT"},
		{Name: "Grenzbach", Lat: 48.41234 - north(1200), Lon: 13.21234, Country: "DE"},
	}
	points := []route.Point{{Lat: 48.41234, Lon: 13.21234, Type: "Town"}}

	n, _, f := testNamer(t, bundled)
	f.err, f.backoff = waitError("status 429", time.Hour), time.Hour

	towns, wait := n.towns(t.Context(), t.Context(), points)
	if towns[0].Name != "Grenzau" || wait != time.Hour ||
		!slices.Equal(f.requests(), []string{"AT"}) {
		t.Errorf("back-off %+v, %s, asked %v", towns, wait, f.requests())
	}

	// A back-off of a second waits a minute.
	f.backoff = time.Second

	if _, wait := n.towns(t.Context(), t.Context(), points); wait != throttle.MinRetry {
		t.Errorf("short back-off %s", wait)
	}

	// A country without a list, due to be asked for again before the
	// back-off ends, sets the wait.
	n, clk, f := testNamer(t, bundled)
	f.err, f.backoff = waitError("status 429", time.Hour), time.Hour

	n.mu.Lock()
	n.noList["DE"] = clk.Now().Add(time.Minute)
	n.mu.Unlock()

	if _, wait := n.towns(t.Context(), t.Context(), points); wait != time.Minute {
		t.Errorf("no list due before the back-off ends: %s", wait)
	}

	// Austria's places, once fetched, stand for the bundled ones of it:
	// they have no Grenzau.
	n, clk, f = testNamer(t, bundled)

	towns, wait = n.towns(t.Context(), t.Context(), points)
	if towns[0].Name != "" || wait != noListFor ||
		!slices.Equal(f.requests(), []string{"AT", "DE"}) {
		t.Errorf("no list of DE %+v, %s, asked %v", towns, wait, f.requests())
	}

	clk.Add(time.Hour)

	if _, wait := n.towns(t.Context(), t.Context(), points); wait != noListFor-time.Hour {
		t.Errorf("no list of DE an hour later: %s", wait)
	}

	clk.Add(noListFor - time.Hour)

	_, _ = n.towns(t.Context(), t.Context(), points)

	if !slices.Equal(f.requests(), []string{"AT", "DE", "DE"}) {
		t.Errorf("asked %v", f.requests())
	}

	// A list that can't be used is asked for again a day later too.
	n, _, f = testNamer(t, bundled[:1])
	f.err = fmt.Errorf("GeoNames AT: %w: too large", ErrUnusable)

	for range 2 {
		if _, wait := n.towns(t.Context(), t.Context(), points); wait != noListFor {
			t.Errorf("unusable: %s", wait)
		}
	}

	if !slices.Equal(f.requests(), []string{"AT"}) {
		t.Errorf("unusable: asked %v", f.requests())
	}

	// A zip that couldn't be read on this PC, e.g. as a virus scanner
	// held it, is asked for again soon, not a day later.
	n, _, f = testNamer(t, bundled[:1])
	f.err = fmt.Errorf("GeoNames AT: %w",
		&fs.PathError{Op: "open", Path: "AT-1.zip.part", Err: fs.ErrPermission})

	if _, wait := n.towns(t.Context(), t.Context(), points); wait != throttle.RetryLater ||
		len(n.noList) != 0 {
		t.Errorf("unread: %s, no list %v", wait, n.noList)
	}

	n, _, f = testNamer(t, bundled)
	done, cancel := context.WithCancel(t.Context())
	cancel()

	if _, wait := n.towns(t.Context(), done, points); wait != 0 || len(f.requests()) != 0 {
		t.Errorf("done: %s, asked %v", wait, f.requests())
	}
}

// A failed fetch holds its country back, but not one of a back-off, the
// client's or GeoNames', which holds back by itself, nor one ended as ctx
// is done, e.g. on quitting: those failures aren't GeoNames'. A fetch
// that succeeds holds it back no more.
func TestHoldBackFailed(t *testing.T) {
	t.Parallel()

	failed := fmt.Errorf("GeoNames AT: %w", errOffline)
	done, cancel := context.WithCancel(t.Context())
	cancel()

	for _, tc := range []struct {
		name    string
		ctx     context.Context //nolint:containedctx // each case's
		err     error
		backoff time.Duration
		held    bool
	}{
		{name: "failed", ctx: t.Context(), err: failed, held: true},
		{name: "ctx done", ctx: done, err: failed},
		{name: "GeoNames asks to wait", ctx: t.Context(), err: fmt.Errorf("AT: %w", errBackOff)},
		{name: "the client waits", ctx: t.Context(), err: failed, backoff: time.Minute},
	} {
		n, _, f := testNamer(t, nil)
		f.backoff = tc.backoff

		n.holdBackFailed(tc.ctx, "AT", tc.err)

		if _, held := n.failures["AT"]; held != tc.held {
			t.Errorf("%s: held %v", tc.name, held)
		}

		if !tc.held {
			continue
		}

		n.holdBackFailed(t.Context(), "AT", nil)

		if _, held := n.failures["AT"]; held {
			t.Errorf("%s: held after a fetch", tc.name)
		}
	}
}

// A download held on this PC each time it is read, e.g. by a virus
// scanner, is held back twice as long each time again, up to a day: it
// isn't downloaded again every 5 minutes. Another failure in between, or
// a fetch that succeeds, starts again at 5 minutes.
func TestHoldBackHeld(t *testing.T) {
	t.Parallel()

	n, clk, _ := testNamer(t, nil)
	held := fmt.Errorf("GeoNames AT: %w",
		&fs.PathError{Op: "read", Path: "AT-1.zip.part", Err: errOffline})
	failed := fmt.Errorf("GeoNames AT: %w", errOffline)

	for i, tc := range []struct {
		err  error
		wait time.Duration
	}{
		{held, throttle.RetryLater},
		{held, 2 * throttle.RetryLater},
		{held, 4 * throttle.RetryLater},
		{failed, throttle.RetryLater},
		{held, throttle.RetryLater},
		{held, 2 * throttle.RetryLater},
		{nil, 0},
		{held, throttle.RetryLater},
	} {
		n.holdBackFailed(t.Context(), "AT", tc.err)

		if got := n.failures["AT"].until.Sub(clk.Now()); tc.err != nil && got != tc.wait {
			t.Errorf("%d: held back %s, want %s", i, got, tc.wait)
		}
	}

	for range 20 {
		n.holdBackFailed(t.Context(), "AT", held)
	}

	if got := n.failures["AT"].until.Sub(clk.Now()); got != maxSlowBackoff {
		t.Errorf("held back %s at last", got)
	}
}

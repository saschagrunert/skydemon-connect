package openaip

import (
	"bytes"
	"context"
	"errors"
	"log"
	"os"
	"path/filepath"
	"runtime"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"
	"unicode"

	"github.com/saschagrunert/skydemon-connect/internal/position"
	"github.com/saschagrunert/skydemon-connect/internal/testutil"
	"github.com/saschagrunert/skydemon-connect/internal/throttle"
)

var errOffline = errors.New("offline")

func TestIdentOf(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct{ name, want string }{
		{"ECHO", "E"},
		{"NOVEMBER 1", "N1"},
		{"Sierra 2", "S2"},
		{"WHISKY-1", "W1"},
		{"X-RAY", "X"},
		{"ALFA BRAVO", "AB"},
		{"AUTOKINO", "AUTOK"},
		{"KREUZUNG", "KREUZ"},
		{"D", "D"},
		{"Mühlwiese", "MUHLW"},
		{"ÄÖÜ ß", "AOUSS"},
		{"Žatec", "ZATEC"},
		// Romanian's comma below, Icelandic's eth, the Baltic languages'
		// macrons, dots, ogoneks and cedillas, Maltese's dots and h.
		{"Brașov", "BRASO"},
		{"ȘȚ șț", "STST"},
		{"Ðð", "DD"},
		{"Āā Ēē Īī Ūū", "AAEEI"},
		{"Ėė Įį Ųų", "EEIIU"},
		{"Ģģ Ķķ Ļļ Ņņ", "GGKKL"},
		{"Ħħ Ġġ Ċċ", "HHGGC"},
		{"Ķekava", "KEKAV"},
		{"Ħamrun", "HAMRU"},
		// Japanese's macrons, Vietnamese's, Esperanto's, Sami's, Welsh's
		// and Azerbaijani's letters.
		{"Ōsaka", "OSAKA"},
		{"Hà Nội", "HANOI"},
		{"Đà Nẵng", "DANAN"},
		{"ĉĝĥĵŝŭ", "CGHJS"},
		{"Ŋŧ Ŵŷ", "NTWY"},
		{"Gəncə", "GANCA"},
		// Transliterations' dots and lines below, e.g. of Arabic names.
		{"Ḩalab", "HALAB"},
		{"Ṣūr", "SUR"},
		{"Ẕẖ", "ZH"},
		{"AUTOBAHNKREUZ 3", "AUTO3"},
		{"TOWER 12", "TOW12"},
		{"ECHO (EDQD)", "E"},
		{"(ONLY)", ""},
		{"---", ""},
		{"", ""},
	} {
		if got := identOf(tc.name); got != tc.want {
			t.Errorf("identOf(%q) = %q, want %q", tc.name, got, tc.want)
		}

		if got := identOf(tc.name); got != "" && !validIdent(got) {
			t.Errorf("identOf(%q) = %q, not an ident", tc.name, got)
		}
	}
}

// Each letter of Latin alphabets, U+00C0 to U+024F and U+1E00 to U+1EFF,
// folds to A-Z once upper case, as identOf has it, but those listed:
// letters that are none of A-Z, which an ident leaves out.
func TestFoldLatin(t *testing.T) {
	t.Parallel()

	// By the capital where there is one, e.g. Ƣ for ƣ.
	unfolded := "ĸƄƍƔƛƜƢƧƩƪƱƷƸƺƻƼƾǶǷǀǁǂǃǮȜȸȹɁɅẟ"

	for _, block := range [][2]rune{{0x00C0, 0x024F}, {0x1E00, 0x1EFF}} {
		for r := block[0]; r <= block[1]; r++ {
			if !unicode.IsLetter(r) {
				continue
			}

			upper := strings.ToUpper(string(r))
			got := fold(upper)
			azOnly := strings.IndexFunc(got, func(c rune) bool { return c < 'A' || c > 'Z' }) < 0
			listed := strings.Contains(unfolded, upper) || strings.ContainsRune(unfolded, r)

			if azOnly == listed {
				t.Errorf("%U %c: folds to %q, listed as unfolded: %v", r, r, got, listed)
			}
		}
	}
}

// A letter an ident leaves out is one that folds to none of A-Z, outside
// brackets; digits and marks are no letters.
func TestDropsLetter(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		name string
		want bool
	}{
		{"Bühl", false},
		{"Ærø 2", false},
		{"Ḩalab", false},
		{"Ɣana", true},
		{"Тестово", true},
		{"ĸ", true},
		{"Bühl (Ɣ)", false},
		{"A-1 ·", false},
		{"", false},
	} {
		if got := DropsLetter(tc.name); got != tc.want {
			t.Errorf("DropsLetter(%q) = %v", tc.name, got)
		}
	}
}

func TestCleanName(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct{ name, want string }{
		{"  ECHO\t\n 1 ", "ECHO 1"},
		{"A\x00B\u200bC", "ABC"},
		{strings.Repeat("A", 50), strings.Repeat("A", maxName)},
	} {
		if got := cleanName(tc.name); got != tc.want {
			t.Errorf("cleanName(%q) = %q, want %q", tc.name, got, tc.want)
		}
	}
}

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

func (f *fakeLister) List(_ context.Context, endpoint Endpoint, country string) ([]Item, error) {
	f.mu.Lock()
	defer f.mu.Unlock()

	f.calls++
	f.asked = append(f.asked, need{ep: endpoint, country: country})

	if f.onList != nil {
		f.onList()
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

// testAirports are the sim's airports, made up: two in DE, one in FR.
func testAirports() []position.Airport {
	return []position.Airport{
		{Ident: "EDZA", Lat: 50.10, Lon: 8.60},
		{Ident: "EDZB", Lat: 50.20, Lon: 8.70},
		{Ident: "LFZA", Lat: 50.10, Lon: 9.20},
		// The sim's own code of a strip tells no country.
		{Ident: "ZZ01", Lat: 50.12, Lon: 8.62},
	}
}

// testNamer is a namer that asks lister, with the sim's testAirports.
func testNamer(lister lister, cache *Cache, l *log.Logger) *Namer {
	return &Namer{
		client: lister, cache: cache, log: l, airports: testAirports,
		now:     func() time.Time { return cache.now() },
		lastErr: throttle.Changes{}, mu: sync.Mutex{}, lastNames: nil, lastPoints: "",
		tooLarge: map[need]time.Time{},
	}
}

// testPoints are a route's points in DE, each near one of testdata's
// items, or not.
func testPoints() []Point {
	return []Point{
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

		items, _, err := decodePage(b, 1)
		if err != nil {
			t.Fatal(err)
		}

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

func wantNames() []Name {
	return []Name{
		{Name: "TESTHAUSEN", Ident: "QQTA", Code: "QQTA"},
		{Name: "TESTVOR", Ident: "TVR", Code: "TVR"},
		{Name: "ECHO (QQTA)", Ident: "E"},
		{Name: "NOVEMBER 1", Ident: "N1"},
		{},
		{Name: "Mühlwiese Strip", Ident: "MUHLW"},
		{},
		{Name: "WHISKEY", Ident: "W"},
	}
}

// check returns a check of Names' answer against wantNames, which
// returns the wait.
func check(t *testing.T) func([]Name, time.Duration) time.Duration {
	t.Helper()

	return func(got []Name, retry time.Duration) time.Duration {
		t.Helper()
		checkNames(t, got)

		return retry
	}
}

func checkNames(t *testing.T, got []Name) {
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

	n.Kept([]Point{{Lat: 50.1, Lon: 8.6, Type: "Town"}})

	if got := len(cache.read); got != 0 {
		t.Errorf("%d files kept read after a route without any", got)
	}

	// Names for a route since replaced, thrown away, leave the newer
	// route's files read.
	checkNames(t, n.Kept(testPoints()))

	ctx, cancel := context.WithCancel(t.Context())
	cancel()

	n.Names(t.Context(), ctx, []Point{{Lat: 50.1, Lon: 8.6, Type: "Town"}})

	if got := len(cache.read); got != 3 {
		t.Errorf("%d files kept read after names thrown away", got)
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

			own := []Point{
				{Lat: 50.1003, Lon: 8.6004, Type: typ},                  // TESTHAUSEN
				{Lat: 50.1505, Lon: 8.6505, Type: strings.ToLower(typ)}, // the VOR
				{Lat: 50.0103, Lon: 8.5100, Type: typ},                  // WHISKEY, 33 m
			}

			named := func(n Name) bool { return n != Name{} }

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
			route := append([]Point{{Lat: 50.0103, Lon: 8.5100, Type: "ReportingPoint"}}, own...)

			names, _ = n.Names(t.Context(), t.Context(), route)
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
	if len(names) != 8 || slices.ContainsFunc(names, func(n Name) bool { return n != Name{} }) ||
		lister.calls != 0 || out.String() != "" {
		t.Errorf("names %+v, %d requests:\n%s", names, lister.calls, out)
	}
}

// Countries kept longer than FreshFor are asked for again, and used when
// openAIP fails, which stops the requests for this time.
func TestNamesStale(t *testing.T) {
	t.Parallel()

	l, out := testutil.Logger()
	lister := &fakeLister{mu: sync.Mutex{}, items: testItems(t), err: nil, calls: 0, backoff: 0}
	cache := NewCache(t.TempDir())
	clock := &fakeClock{mu: sync.Mutex{}, at: time.Date(2026, 11, 1, 12, 0, 0, 0, time.UTC)}
	cache.now = clock.now
	n := testNamer(lister, cache, l)

	check(t)(n.Names(t.Context(), t.Context(), testPoints()))
	clock.add(FreshFor)

	// Stale names until the back-off ends.
	lister.err, lister.backoff = &RateLimitError{RetryAfter: 2 * time.Minute}, 110*time.Second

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
	); got[1] != (Name{}) ||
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
	if len(got) != 8 || got[0] != (Name{}) || lister.calls != 3 || retry != throttle.RetryLater ||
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

// From openAIP's API, as the stub serves it, to the names.
func TestNamesFromAPI(t *testing.T) {
	t.Parallel()

	c, _ := testClient(t, &stub{t: t})
	n := NewNamer(c, NewCache(t.TempDir()), testAirports, testutil.Log(t))

	check(t)(n.Names(t.Context(), t.Context(), testPoints()))
}

// The cache keeps a country's items for FreshFor, and stale ones after, but
// not what it can't read.
func TestCache(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()
	c := NewCache(filepath.Join(dir, "openaip"))
	clock := &fakeClock{mu: sync.Mutex{}, at: time.Date(2026, 11, 1, 12, 0, 0, 0, time.UTC)}
	c.now = clock.now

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
	clock.add(-time.Hour)

	if _, fresh, ok := c.Get(Airports, south); fresh || !ok {
		t.Errorf("fetched ahead: fresh %v, kept %v", fresh, ok)
	}

	clock.add(time.Hour)

	for _, tc := range []struct {
		after        time.Duration
		fresh, found bool
	}{
		{0, true, true},
		{FreshFor - time.Second, true, true},
		{time.Second, false, true},
		{365 * 24 * time.Hour, false, true},
	} {
		clock.add(tc.after)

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

	// Countries fetched longer than KeepFor ago go, others stay, as do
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

	old := clock.now().Add(-KeepFor - time.Hour)
	touch := func(path string, at time.Time) {
		t.Helper()

		err := os.Chtimes(path, at, at)
		if err != nil {
			t.Fatal(err)
		}
	}

	touch(c.path(Airports, south), old)
	touch(other, old)
	touch(c.path(Navaids, south), clock.now().Add(-KeepFor+time.Hour))
	touch(leftOver, clock.now().Add(-throttle.PartsFor-time.Hour))
	touch(written, clock.now().Add(-time.Minute))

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

	if none.Put(Airports, south, nil) != nil {
		t.Error("put without a folder")
	}

	if _, _, ok := none.Get(Airports, south); ok {
		t.Error("kept without a folder")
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
	clock := &fakeClock{mu: sync.Mutex{}, at: time.Date(2026, 11, 1, 12, 0, 0, 0, time.UTC)}
	c.now = clock.now

	err = c.Put(Airports, testCountry, []Item{{ID: "1", Name: "A", Lat: 50.1, Lon: 8.6}})
	if err == nil {
		t.Fatal("written into a file")
	}

	if items, fresh, ok := c.Get(Airports, testCountry); !ok || !fresh || len(items) != 1 {
		t.Errorf("unwritten: %+v, fresh %v, kept %v", items, fresh, ok)
	}

	clock.add(FreshFor)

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

	err = os.Chmod(dir, 0o500) //nolint:gosec // a folder: read, not written
	if err != nil {
		t.Fatal(err)
	}

	t.Cleanup(func() { _ = os.Chmod(dir, 0o700) }) //nolint:gosec // a folder, as it was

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

	_, err := n.fetch(app, need{ep: Airports, country: testCountry}, false)
	if !errors.Is(err, context.Canceled) || lister.calls != 0 {
		t.Errorf("%d requests, error %v", lister.calls, err)
	}

	got, retry := n.Names(app, t.Context(), testPoints())
	if len(got) != 8 || got[0] != (Name{}) || retry != 0 || lister.calls != 0 ||
		out.String() != "" {
		t.Errorf("%d requests, names %+v, trying again in %s:\n%s", lister.calls, got, retry, out)
	}
}

// A country of more than maxPages pages isn't asked for again for a day,
// nor taken as an error to try again soon for: it would be as large.
func TestNamesTooLarge(t *testing.T) {
	t.Parallel()

	l, out := testutil.Logger()
	lister := &fakeLister{
		mu: sync.Mutex{}, items: testItems(t), err: nil, calls: 0, backoff: 0,
		failFor: map[string]error{testCountry: errTooManyPages}, onList: nil, asked: nil,
	}
	cache := NewCache(t.TempDir())
	clock := &fakeClock{mu: sync.Mutex{}, at: time.Date(2026, 11, 1, 12, 0, 0, 0, time.UTC)}
	cache.now = clock.now
	n := testNamer(lister, cache, l)

	for _, tc := range []struct {
		after time.Duration
		calls int
	}{
		{0, 3},
		{tooLargeFor - time.Second, 3},
		{time.Second, 6},
	} {
		clock.add(tc.after)

		names, retry := n.Names(t.Context(), t.Context(), testPoints())
		if retry != 0 || names[0] != (Name{}) || lister.calls != tc.calls {
			t.Errorf("after %s: %d requests, trying again in %s", tc.after, lister.calls, retry)
		}
	}

	if strings.Count(out.String(), "more than 50 pages; using those kept of it, "+
		"asking again in 24h0m0s") != 6 {
		t.Errorf("log:\n%s", out)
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

	lister.err = errOffline

	_, _ = n.Names(t.Context(), t.Context(), testPoints())

	if strings.Count(out.String(), "refused") != 1 || strings.Count(out.String(), "offline") != 2 {
		t.Errorf("log:\n%s", out)
	}
}

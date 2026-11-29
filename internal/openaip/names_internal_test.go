package openaip

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/testutil"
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

// fakeLister serves items by endpoint and tile, or fails.
type fakeLister struct {
	mu    sync.Mutex
	items map[Endpoint][]Item
	err   error
	calls int
	// backoff is Backoff's.
	backoff time.Duration
}

func (f *fakeLister) Backoff() time.Duration {
	f.mu.Lock()
	defer f.mu.Unlock()

	return f.backoff
}

func (f *fakeLister) List(_ context.Context, endpoint Endpoint, t Tile) ([]Item, error) {
	f.mu.Lock()
	defer f.mu.Unlock()

	f.calls++

	if f.err != nil {
		return nil, f.err
	}

	var out []Item

	for _, it := range f.items[endpoint] {
		if t.contains(it.Lat, it.Lon) {
			out = append(out, it)
		}
	}

	return out, nil
}

// testPoints are a route's points around the test tile, each near one of
// testdata's items, or not.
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

func testItems(t *testing.T) map[Endpoint][]Item {
	t.Helper()

	out := map[Endpoint][]Item{}

	for _, f := range []string{"airports-1", "airports-2", "navaids-1", "reporting-points-1"} {
		b, err := os.ReadFile(filepath.Join("testdata", f+".json"))
		if err != nil {
			t.Fatal(err)
		}

		items, _, err := decodePage(b)
		if err != nil {
			t.Fatal(err)
		}

		ep := Endpoint(strings.TrimSuffix(f, f[strings.LastIndex(f, "-"):]))
		out[ep] = append(out[ep], items...)
	}

	return out
}

func wantNames() []Name {
	return []Name{
		{Name: "TESTHAUSEN", Ident: "QQTA"},
		{Name: "TESTVOR", Ident: "TVR"},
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
	n := &Namer{client: lister, cache: cache, log: l, mu: sync.Mutex{}, lastErr: "", lastNames: nil}

	if retry := check(t)(n.Names(t.Context(), testPoints())); retry != 0 {
		t.Errorf("trying again in %s", retry)
	}

	// Airports, navaids and reporting points of the test tile, and the
	// airports and reporting points of the three tiles to its south and
	// west, which two points are near.
	if lister.calls != 9 {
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

	if retry := check(t)(n.Names(t.Context(), testPoints())); retry != 0 {
		t.Errorf("trying again in %s", retry)
	}

	// The same names again: logged once.
	if lister.calls != 9 || strings.Contains(out.String(), "refused") ||
		strings.Count(
			out.String(),
			"point 3 ",
		) != 1 || strings.Count(out.String(), "names of") != 1 {
		t.Errorf("%d requests:\n%s", lister.calls, out)
	}

	// The names kept, without asking.
	checkNames(t, n.Kept(testPoints()))

	if lister.calls != 9 {
		t.Errorf("%d requests", lister.calls)
	}
}

// Without tiles kept, Kept names nothing, and asks nothing.
func TestKeptNone(t *testing.T) {
	t.Parallel()

	l, out := testutil.Logger()
	lister := &fakeLister{mu: sync.Mutex{}, items: testItems(t), err: nil, calls: 0, backoff: 0}
	n := &Namer{
		client:    lister,
		cache:     NewCache(t.TempDir()),
		log:       l,
		mu:        sync.Mutex{},
		lastErr:   "",
		lastNames: nil,
	}

	names := n.Kept(testPoints())
	if len(names) != 8 || slices.ContainsFunc(names, func(n Name) bool { return n != Name{} }) ||
		lister.calls != 0 || out.String() != "" {
		t.Errorf("names %+v, %d requests:\n%s", names, lister.calls, out)
	}
}

// Tiles kept longer than FreshFor are asked for again, and used when
// openAIP fails, which stops the requests for this time.
func TestNamesStale(t *testing.T) {
	t.Parallel()

	l, out := testutil.Logger()
	lister := &fakeLister{mu: sync.Mutex{}, items: testItems(t), err: nil, calls: 0, backoff: 0}
	cache := NewCache(t.TempDir())
	clock := &fakeClock{mu: sync.Mutex{}, at: time.Date(2026, 11, 1, 12, 0, 0, 0, time.UTC)}
	cache.now = clock.now
	n := &Namer{client: lister, cache: cache, log: l, mu: sync.Mutex{}, lastErr: "", lastNames: nil}

	check(t)(n.Names(t.Context(), testPoints()))
	clock.add(FreshFor)

	// Stale names until the back-off ends.
	lister.err, lister.backoff = &RateLimitError{RetryAfter: 2 * time.Minute}, 110*time.Second

	if retry := check(t)(n.Names(t.Context(), testPoints())); retry != 110*time.Second {
		t.Errorf("trying again in %s", retry)
	}

	if lister.calls != 10 || strings.Count(out.String(), "rate limit") != 1 {
		t.Errorf("%d requests:\n%s", lister.calls, out)
	}

	// Asked again, with a new answer: a name gone.
	lister.err, lister.backoff = nil, 0
	lister.items[Navaids] = nil

	if got, retry := n.Names(t.Context(), testPoints()); got[1] != (Name{}) || lister.calls != 19 ||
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
	n := &Namer{
		client:    lister,
		cache:     NewCache(""),
		log:       l,
		mu:        sync.Mutex{},
		lastErr:   "",
		lastNames: nil,
	}

	got, retry := n.Names(t.Context(), testPoints())
	if len(got) != 8 || got[0] != (Name{}) || lister.calls != 1 || retry != retryLater ||
		!strings.Contains(out.String(),
			"names from openAIP: offline; using those kept only, trying again in 5m0s") {
		t.Errorf("%d requests, names %+v:\n%s", lister.calls, got, out)
	}

	// Stopping, nothing is asked nor logged.
	ctx, cancel := context.WithCancel(t.Context())
	cancel()

	l, out = testutil.Logger()
	n.log = l

	if _, retry := n.Names(ctx, testPoints()); retry != 0 {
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
	n := NewNamer(c, NewCache(t.TempDir()), testutil.Log(t))

	check(t)(n.Names(t.Context(), testPoints()))
}

// The cache keeps a tile's items for FreshFor, and stale ones after, but
// not what it can't read.
func TestCache(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()
	c := NewCache(filepath.Join(dir, "openaip"))
	clock := &fakeClock{mu: sync.Mutex{}, at: time.Date(2026, 11, 1, 12, 0, 0, 0, time.UTC)}
	c.now = clock.now

	south := Tile{Lat: -136, Lon: 604}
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

	_, err = os.Stat(filepath.Join(dir, "openaip", "airports_-34.00_151.00.json.gz"))
	if err != nil {
		t.Error(err)
	}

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

	// An empty tile is kept as one.
	if items, _, ok := c.Get(Navaids, south); !ok || len(items) != 0 {
		t.Errorf("empty tile: %+v, %v", items, ok)
	}

	err = os.WriteFile(c.path(Airports, south), []byte("not gzip"), 0o600)
	if err != nil {
		t.Fatal(err)
	}

	if _, _, ok := c.Get(Airports, south); ok {
		t.Error("broken file read")
	}

	// Tiles fetched longer than KeepFor ago go, others stay, as do
	// files not the cache's.
	other := filepath.Join(dir, "openaip", "notes.txt")

	err = os.WriteFile(other, nil, 0o600)
	if err != nil {
		t.Fatal(err)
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

	if n := c.Prune(); n != 1 {
		t.Errorf("pruned %d", n)
	}

	for path, want := range map[string]bool{
		c.path(Airports, south): false, c.path(Navaids, south): true, other: true,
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
	n := &Namer{
		client:    lister,
		cache:     NewCache(""),
		log:       l,
		mu:        sync.Mutex{},
		lastErr:   "",
		lastNames: nil,
	}

	for range 3 {
		if _, retry := n.Names(t.Context(), testPoints()); retry != minRetry {
			t.Errorf("trying again in %s", retry)
		}
	}

	lister.err = errOffline

	_, _ = n.Names(t.Context(), testPoints())

	lister.err = nil

	_, _ = n.Names(t.Context(), testPoints())

	lister.err = errOffline

	_, _ = n.Names(t.Context(), testPoints())

	if strings.Count(out.String(), "refused") != 1 || strings.Count(out.String(), "offline") != 2 {
		t.Errorf("log:\n%s", out)
	}
}

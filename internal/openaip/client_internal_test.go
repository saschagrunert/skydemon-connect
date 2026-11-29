package openaip

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"
)

// The files in testdata are made up, names and positions alike, in the
// shape of openAIP's answers: no recorded data of openAIP's, which isn't
// under this repository's license, goes into it.

const testKey = "test-key-0123456789"

// testTile holds every item of testdata but OUTSIDEFELD.
var testTile = Tile{Lat: 200, Lon: 34} //nolint:gochecknoglobals // a test's constant

// stub is a stand-in for openAIP's Core API, serving testdata's pages by
// endpoint and page, and checking what each request sends.
type stub struct {
	t *testing.T
	// answer, if set, answers instead of testdata.
	answer func(w http.ResponseWriter, r *http.Request) bool
	// noBBox answers 400 to bbox.
	noBBox bool

	requests atomic.Int32
	mu       sync.Mutex
	queries  []string
}

func (s *stub) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	s.requests.Add(1)

	s.mu.Lock()
	s.queries = append(s.queries, r.URL.RawQuery)
	s.mu.Unlock()

	query := r.URL.Query()

	switch {
	case r.Header.Get(keyHeader) != testKey:
		s.t.Errorf("key header %q", r.Header.Get(keyHeader))
	case strings.Contains(r.URL.String(), testKey) || query.Has("apiKey"):
		s.t.Errorf("key in the URL: %s", r.URL)
	case r.Header.Get("User-Agent") != "SkyDemonConnect/test":
		s.t.Errorf("User-Agent %q", r.Header.Get("User-Agent"))
	case query.Get("limit") != "1000" || query.Get("fields") != fields || query.Get("page") == "":
		s.t.Errorf("query %s", r.URL.RawQuery)
	}

	if s.answer != nil && s.answer(w, r) {
		return
	}

	if s.noBBox && query.Has("bbox") {
		http.Error(w, `{"statusCode":400,"message":"bbox not allowed"}`, http.StatusBadRequest)

		return
	}

	b, err := os.ReadFile(filepath.Join("testdata",
		strings.TrimPrefix(r.URL.Path, "/api/")+"-"+query.Get("page")+".json"))
	if err != nil {
		http.NotFound(w, r)

		return
	}

	w.Header().Set("Content-Type", "application/json")
	_, _ = w.Write(b) //nolint:gosec // testdata's JSON
}

// fakeClock is a clock that sleeps by moving on.
type fakeClock struct {
	mu    sync.Mutex
	at    time.Time
	slept []time.Duration
}

func (c *fakeClock) now() time.Time {
	c.mu.Lock()
	defer c.mu.Unlock()

	return c.at
}

func (c *fakeClock) add(d time.Duration) {
	c.mu.Lock()
	defer c.mu.Unlock()

	c.at = c.at.Add(d)
}

func (c *fakeClock) sleep(_ context.Context, d time.Duration) error {
	c.mu.Lock()
	defer c.mu.Unlock()

	c.slept = append(c.slept, d)
	c.at = c.at.Add(d)

	return nil
}

// testClient is a client of s on a fake clock.
func testClient(t *testing.T, s *stub) (*Client, *fakeClock) {
	t.Helper()

	srv := httptest.NewServer(s)
	t.Cleanup(srv.Close)

	clock := &fakeClock{mu: sync.Mutex{}, at: time.Date(2026, 11, 1, 12, 0, 0, 0, time.UTC)}

	c := New(testKey, "SkyDemonConnect/test")
	c.base = srv.URL + "/api"
	c.http.Timeout = time.Second
	c.now, c.sleep = clock.now, clock.sleep

	return c, clock
}

func names(items []Item) string {
	out := make([]string, 0, len(items))
	for _, it := range items {
		out = append(out, it.Name)
	}

	return strings.Join(out, ",")
}

// The pages of a tile come together, without what lies outside it; one
// request a second.
func TestListPages(t *testing.T) {
	t.Parallel()

	s := &stub{t: t}
	c, clock := testClient(t, s)

	items, err := c.List(t.Context(), Airports, testTile)
	if err != nil {
		t.Fatal(err)
	}

	if got := names(items); got != "TESTHAUSEN,Mühlwiese Strip,OTHERFELD" {
		t.Errorf("items %s", got)
	}

	if items[0].ICAO != "QQTA" || items[0].Lat != 50.1 || items[0].Lon != 8.6 || items[0].ID == "" {
		t.Errorf("item %+v", items[0])
	}

	if s.requests.Load() != 2 || !strings.Contains(s.queries[0], "bbox=8.5%2C50%2C8.75%2C50.25") {
		t.Errorf("requests %d: %q", s.requests.Load(), s.queries)
	}

	if len(clock.slept) != 1 || clock.slept[0] != requestGap {
		t.Errorf("slept %v", clock.slept)
	}

	rp, err := c.List(t.Context(), ReportingPoints, testTile)
	if err != nil || len(rp) != 3 || len(rp[0].Airports) != 1 || rp[0].Airports[0] == "" {
		t.Errorf("reporting points %+v, %v", rp, err)
	}
}

// Without bbox, a 400, the tile's centre and a radius are asked for, from
// then on.
func TestListByPos(t *testing.T) {
	t.Parallel()

	s := &stub{t: t, noBBox: true}
	c, _ := testClient(t, s)

	for range 2 {
		items, err := c.List(t.Context(), Navaids, testTile)
		if err != nil || names(items) != "TESTVOR,TESTDME" {
			t.Fatalf("items %v, %v", names(items), err)
		}
	}

	if len(s.queries) != 3 || !strings.Contains(s.queries[1], "pos=50.125%2C8.625") ||
		!strings.Contains(s.queries[1], "dist=20000") || strings.Contains(s.queries[2], "bbox") {
		t.Errorf("queries %q", s.queries)
	}
}

// Errors are told apart, and a refused key or a rate limit stop the
// requests for a while.
func TestListErrors(t *testing.T) {
	t.Parallel()

	until := time.Date(2026, 11, 1, 12, 10, 0, 0, time.UTC)

	for _, tc := range []struct {
		name, contentType, retryAfter, body string
		status                              int
		auth                                bool
		wait                                time.Duration
	}{
		{"refused key", "application/json", "", `{"message":"Unauthorized"}`, 401, true, authBackoff},
		{"web page", "text/html; charset=UTF-8", "", "<html>blocked</html>", 403, true, authBackoff},
		{"rate limit", "application/json", "120", "", 429, false, 2 * time.Minute},
		{"rate limit until", "", until.Format(http.TimeFormat), "", 429, false, 10 * time.Minute},
		{"rate limit without", "", "", "", 429, false, rateBackoff},
		{"server", "text/plain", "", "oops", 500, false, 0},
	} {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()

			s := &stub{t: t}
			s.answer = answer(tc.status, tc.contentType, tc.retryAfter, tc.body)

			c, clock := testClient(t, s)

			_, err := c.List(t.Context(), Airports, testTile)

			var rate *RateLimitError
			if errors.Is(err, ErrAuth) != tc.auth || errors.As(err, &rate) != (tc.status == 429) ||
				strings.Contains(err.Error(), testKey) {
				t.Fatalf("error %v", err)
			}

			if rate != nil && rate.RetryAfter != tc.wait {
				t.Errorf("retry after %s, want %s", rate.RetryAfter, tc.wait)
			}

			if tc.contentType == "text/html; charset=UTF-8" &&
				!strings.Contains(err.Error(), "web page") {
				t.Errorf("error %v", err)
			}

			checkBackoff(t, c, clock, s, tc.wait)
		})
	}
}

// answer answers every request with status, the headers given and body.
func answer(
	status int,
	contentType, retryAfter, body string,
) func(http.ResponseWriter, *http.Request) bool {
	return func(w http.ResponseWriter, _ *http.Request) bool {
		if contentType != "" {
			w.Header().Set("Content-Type", contentType)
		}

		if retryAfter != "" {
			w.Header().Set("Retry-After", retryAfter)
		}

		w.WriteHeader(status)
		_, _ = w.Write([]byte(body))

		return true
	}
}

// checkBackoff checks that, after one request, c asks nothing more for
// wait, and again after it.
func checkBackoff(t *testing.T, c *Client, clock *fakeClock, s *stub, wait time.Duration) {
	t.Helper()

	if c.Backoff() != wait {
		t.Errorf("backing off %s, want %s", c.Backoff(), wait)
	}

	clock.add(wait - time.Second)

	_, err := c.List(t.Context(), Navaids, testTile)

	want := int32(1)
	if wait == 0 {
		want = 2
	}

	if s.requests.Load() != want || err == nil {
		t.Errorf("requests %d while backing off, error %v", s.requests.Load(), err)
	}

	clock.add(time.Second)

	_, _ = c.List(t.Context(), Navaids, testTile)
	if s.requests.Load() != want+1 {
		t.Errorf("requests %d after backing off", s.requests.Load())
	}
}

// A redirect isn't followed, so the key goes nowhere else, and the error
// doesn't say where it pointed.
func TestListRedirect(t *testing.T) {
	t.Parallel()

	var elsewhere atomic.Int32

	other := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		elsewhere.Add(1)

		if r.Header.Get(keyHeader) != "" {
			t.Errorf("key sent elsewhere: %s", r.URL)
		}

		w.WriteHeader(http.StatusOK)
	}))
	t.Cleanup(other.Close)

	for _, status := range []int{301, 302, 303, 307, 308} {
		s := &stub{t: t}
		s.answer = func(w http.ResponseWriter, r *http.Request) bool {
			http.Redirect(w, r, other.URL+"/steal?secret=query", status)

			return true
		}

		c, _ := testClient(t, s)

		_, err := c.List(t.Context(), Airports, testTile)
		if err == nil || !strings.Contains(err.Error(), "redirect, not followed") ||
			strings.Contains(err.Error(), "secret") || strings.Contains(err.Error(), other.URL) {
			t.Errorf("%d: error %v", status, err)
		}
	}

	// Without a place to go, it is an error all the same.
	s := &stub{t: t}
	s.answer = func(w http.ResponseWriter, _ *http.Request) bool {
		w.WriteHeader(http.StatusFound)

		return true
	}

	c, _ := testClient(t, s)

	_, err := c.List(t.Context(), Airports, testTile)
	if err == nil || !strings.Contains(err.Error(), "302, a redirect, not followed") {
		t.Errorf("without Location: error %v", err)
	}

	if elsewhere.Load() != 0 {
		t.Errorf("%d requests elsewhere", elsewhere.Load())
	}
}

// A server that doesn't answer in time is an error, after which the next
// request is tried.
func TestListTimeout(t *testing.T) {
	t.Parallel()

	release := make(chan struct{})
	s := &stub{t: t}
	s.answer = func(_ http.ResponseWriter, r *http.Request) bool {
		if s.requests.Load() == 1 {
			select {
			case <-r.Context().Done():
			case <-release:
			}

			return true
		}

		return false
	}

	c, _ := testClient(t, s)
	c.http.Timeout = 50 * time.Millisecond

	defer close(release)

	_, err := c.List(t.Context(), Airports, testTile)
	if err == nil || errors.Is(err, ErrAuth) {
		t.Fatalf("error %v", err)
	}

	items, err := c.List(t.Context(), Navaids, testTile)
	if err != nil || len(items) != 2 {
		t.Errorf("after the timeout: %v, %v", names(items), err)
	}
}

// Without a key nothing is asked; the key doesn't print.
func TestNoKeyAndRedacted(t *testing.T) {
	t.Parallel()

	_, err := New("", "SkyDemonConnect/test").List(t.Context(), Airports, testTile)
	if !errors.Is(err, ErrNoKey) {
		t.Errorf("error %v", err)
	}

	c := New(testKey, "SkyDemonConnect/test")

	if out := fmt.Sprint(*c.key); out != "[redacted]" {
		t.Errorf("key prints as %q", out)
	}

	for _, verb := range []string{"%v", "%+v", "%#v", "%s", "%q", "%x"} {
		if out := fmt.Sprintf(verb, c); strings.Contains(out, testKey) ||
			strings.Contains(out, fmt.Sprintf("%x", testKey)) {
			t.Errorf("%s shows the key: %s", verb, out)
		}
	}
}

// Pages stop at the last one, at a missing next page, and at maxPages.
func TestDecodePage(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		body string
		next int
		n    int
	}{
		{`{"page":1,"nextPage":2,"totalPages":3,"items":[{"name":"A","geometry":{"coordinates":[1,2]}}]}`, 2, 1},
		{`{"page":3,"nextPage":null,"totalPages":3,"items":[{"name":"A","geometry":{"coordinates":[1,2]}}]}`, 0, 1},
		{`{"page":3,"nextPage":4,"totalPages":3,"items":[{"name":"A","geometry":{"coordinates":[1,2]}}]}`, 0, 1},
		{`{"page":1,"nextPage":2,"items":[]}`, 0, 0},
		// Without a name or a position an item is left out.
		{`{"page":1,"items":[{"name":"","geometry":{"coordinates":[1,2]}},{"name":"B"},` +
			`{"name":"C","geometry":{"coordinates":[1,95]}}]}`, 0, 0},
		{`{"page":1,"items":[{"name":"A","airports":[{"_id":"x"},"y",3],"geometry":{"coordinates":[1,2]}}]}`, 0, 1},
	} {
		items, next, err := decodePage([]byte(tc.body))
		if err != nil || next != tc.next || len(items) != tc.n {
			t.Errorf("%s: %d items, next %d, %v", tc.body, len(items), next, err)
		}

		if strings.Contains(tc.body, `"_id":"x"`) && strings.Join(items[0].Airports, ",") != "x,y" {
			t.Errorf("airports %q", items[0].Airports)
		}
	}

	_, _, err := decodePage([]byte("<html>"))
	if err == nil {
		t.Error("HTML decoded")
	}
}

// Tiles are 0.25° by their south-west corner, wrapping at 180°.
func TestTiles(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		lat, lon float64
		want     Tile
	}{
		{50.1, 8.6, Tile{Lat: 200, Lon: 34}},
		{-33.9, 151.2, Tile{Lat: -136, Lon: 604}},
		{0, -0.01, Tile{Lat: 0, Lon: -1}},
		{10, 180, Tile{Lat: 40, Lon: -720}},
		{10, 179.99, Tile{Lat: 40, Lon: 719}},
	} {
		if got := TileOf(tc.lat, tc.lon); got != tc.want {
			t.Errorf("TileOf(%v, %v) = %+v, want %+v", tc.lat, tc.lon, got, tc.want)
		}
	}

	for _, tc := range []struct {
		lat, lon float64
		n        int
	}{
		{50.125, 8.625, 1},
		{50.005, 8.625, 2},  // 560 m from the south edge
		{50.005, 8.7495, 4}, // and 36 m from the east edge
		{50.125, 179.999, 2},
	} {
		if got := tilesAround(tc.lat, tc.lon); len(got) != tc.n {
			t.Errorf("tilesAround(%v, %v) = %+v, want %d", tc.lat, tc.lon, got, tc.n)
		}
	}
}

// Retry-After in seconds or as a date, between a second and a day.
func TestRetryAfter(t *testing.T) {
	t.Parallel()

	now := time.Date(2026, 11, 1, 12, 0, 0, 0, time.UTC)

	for _, tc := range []struct {
		value string
		want  time.Duration
	}{
		{"120", 2 * time.Minute},
		{" 5 ", 5 * time.Second},
		{"0", time.Second},
		{"-5", time.Second},
		{"9300000000", maxRetryAfter},
		{"9223372036854775807", maxRetryAfter},
		{now.Add(10 * time.Minute).Format(http.TimeFormat), 10 * time.Minute},
		{now.Add(-time.Hour).Format(http.TimeFormat), time.Second},
		{now.Add(1000 * time.Hour).Format(http.TimeFormat), maxRetryAfter},
		{"", rateBackoff},
		{"soon", rateBackoff},
	} {
		if got := retryAfter(tc.value, now); got != tc.want {
			t.Errorf("retryAfter(%q) = %s, want %s", tc.value, got, tc.want)
		}
	}
}

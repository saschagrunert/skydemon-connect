package openaip

import (
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"testing/synctest"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/places"
	"github.com/saschagrunert/skydemon-connect/internal/testutil"
	"github.com/saschagrunert/skydemon-connect/internal/throttle"
)

// The files in testdata are made up, names and positions alike, in the
// shape of openAIP's answers: no recorded data of openAIP's, which isn't
// under this repository's license, goes into it.

const testKey = "test-key-0123456789"

// testCountry is the country of most of testdata's items.
const testCountry = "DE"

// stub is a stand-in for openAIP's Core API, serving testdata's pages by
// endpoint, country and page, and checking what each request sends: never
// an area, which openAIP blocks.
type stub struct {
	t *testing.T
	// answer, if set, answers instead of testdata.
	answer func(w http.ResponseWriter, r *http.Request) bool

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
	endpoint := Endpoint(strings.TrimPrefix(r.URL.Path, "/api/"))

	switch {
	case r.Header.Get(keyHeader) != testKey:
		s.t.Errorf("key header %q", r.Header.Get(keyHeader))
	case strings.Contains(r.URL.String(), testKey) || query.Has("apiKey"):
		s.t.Errorf("key in the URL: %s", r.URL)
	case r.Header.Get("User-Agent") != "SkyDemonConnect/test":
		s.t.Errorf("User-Agent %q", r.Header.Get("User-Agent"))
	case query.Get("limit") != strconv.Itoa(limitOf(endpoint)) || query.Get("page") == "" ||
		query.Get("fields") != fieldsOf(endpoint) || !places.IsCountry(query.Get("country")) ||
		(endpoint == Airspaces) != (query.Get("type") == "33"):
		s.t.Errorf("query %s", r.URL.RawQuery)
	case query.Has("bbox") || query.Has("pos") || query.Has("dist"):
		s.t.Errorf("an area asked for: %s", r.URL.RawQuery)
	}

	if s.answer != nil && s.answer(w, r) {
		return
	}

	b, err := os.ReadFile(filepath.Join("testdata", strings.TrimPrefix(r.URL.Path, "/api/")+
		"-"+query.Get("country")+"-"+query.Get("page")+".json"))
	if err != nil {
		http.NotFound(w, r)

		return
	}

	w.Header().Set("Content-Type", "application/json")
	_, _ = w.Write(b) //nolint:gosec // testdata's JSON
}

// testClient is a client of s on a fake clock, with a transport of its
// own: a test server that closes, of a test beside it, closes the idle
// connections of the default one, and with them one whose answer without
// a body isn't read yet.
func testClient(t *testing.T, s *stub) (*Client, *testutil.Clock) {
	t.Helper()

	srv := httptest.NewServer(s)
	t.Cleanup(srv.Close)

	clock := testutil.NewClock(time.Date(2026, 11, 1, 12, 0, 0, 0, time.UTC))

	c := New(testKey, "SkyDemonConnect/test")
	c.base = srv.URL + "/api"
	c.http.Timeout, c.http.Transport = time.Second, srv.Client().Transport
	c.now, c.gate = clock.Now, throttle.NewGate(requestGap, clock.Now, clock.Sleep)

	return c, clock
}

func names(items []Item) string {
	out := make([]string, 0, len(items))
	for _, it := range items {
		out = append(out, it.Name)
	}

	return strings.Join(out, ",")
}

// The pages of a country come together, one request a second, asked for
// by the country only.
func TestListPages(t *testing.T) {
	t.Parallel()

	s := &stub{t: t}
	c, clock := testClient(t, s)

	items, err := c.List(t.Context(), Airports, testCountry)
	if err != nil {
		t.Fatal(err)
	}

	if got := names(items); got != "TESTHAUSEN,Mühlwiese Strip,NORDFELD,OTHERFELD" {
		t.Errorf("items %s", got)
	}

	if items[0].ICAO != "QQTA" || items[0].Lat != 50.1 || items[0].Lon != 8.6 || items[0].ID == "" {
		t.Errorf("item %+v", items[0])
	}

	if s.requests.Load() != 2 || !strings.Contains(s.queries[0], "country=DE") ||
		!strings.Contains(s.queries[1], "page=2") {
		t.Errorf("requests %d: %q", s.requests.Load(), s.queries)
	}

	if len(clock.Slept()) != 1 || clock.Slept()[0] != requestGap {
		t.Errorf("slept %v", clock.Slept())
	}

	rp, err := c.List(t.Context(), ReportingPoints, testCountry)
	if err != nil || len(rp) != 3 || len(rp[0].Airports) != 1 || rp[0].Airports[0] == "" {
		t.Errorf("reporting points %+v, %v", rp, err)
	}

	// A country openAIP has nothing of: none, without an error.
	fr, err := c.List(t.Context(), Navaids, "FR")
	if err != nil || len(fr) != 0 {
		t.Errorf("navaids of FR %+v, %v", fr, err)
	}
}

// openAIP's site blocking a request, with a web page, isn't a refused
// key, which only a JSON answer is: the error says which, with the page's
// title and Cloudflare's cf-ray.
func TestListBlocked(t *testing.T) {
	t.Parallel()

	page := "<!DOCTYPE html><html><head><title>Attention Required! | Cloudflare\n" +
		"</title></head><body>" + strings.Repeat("x", 100<<10) + "</body></html>"

	for _, tc := range []struct {
		name, contentType, ray, body string
		status                       int
		want                         error
		text                         string
	}{
		{
			"html 403", "text/html; charset=UTF-8", "8f1c2b3a4d5e6f70-FRA", page, 403, ErrBlocked,
			`blocked the request (Cloudflare): status 403, cf-ray 8f1c2b3a4d5e6f70-FRA, ` +
				`page "Attention Required! | Cloudflare"`,
		},
		{
			"html 200", "text/html", "", "<title>Just a moment...</title>", 200, ErrBlocked,
			`status 200, page "Just a moment..."`,
		},
		{"plain 403", "text/plain", "x y<z>", "forbidden", 403, ErrBlocked, "status 403, cf-ray xyz"},
		{
			// As openAIP answers without a key.
			"json 403", "application/json; charset=utf-8", "",
			`{"message":"No authenticated user found. Verify user first!","status":403,` +
				`"code":"auth/forbidden"}`, 403, ErrAuth,
			`refused the API key; check it: status 403, code "auth/forbidden", ` +
				`"No authenticated user found. Verify user first!"`,
		},
		{"json 401", "application/problem+json", "", `{}`, 401, ErrAuth, "status 401"},
	} {
		s := &stub{t: t}
		s.answer = func(w http.ResponseWriter, _ *http.Request) bool {
			w.Header().Set("Content-Type", tc.contentType)

			if tc.ray != "" {
				w.Header().Set("Cf-Ray", tc.ray)
			}

			w.WriteHeader(tc.status)
			_, _ = w.Write([]byte(tc.body))

			return true
		}

		c, _ := testClient(t, s)

		_, err := c.List(t.Context(), Airports, testCountry)
		if !errors.Is(err, tc.want) || !strings.Contains(err.Error(), tc.text) ||
			errors.Is(tc.want, ErrBlocked) == strings.Contains(err.Error(), "check it") {
			t.Errorf("%s: error %v", tc.name, err)
		}

		if c.Backoff() != authBackoff {
			t.Errorf("%s: backing off %s", tc.name, c.Backoff())
		}
	}
}

// Errors are told apart, a refused key is told to SetRefused's func, and
// a refused key or a rate limit stop the requests for a while.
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
		{"web page", "text/html; charset=UTF-8", "", "<html>blocked</html>", 403, false, authBackoff},
		{"rate limit", "application/json", "120", "", 429, false, 2 * time.Minute},
		{"rate limit until", "", until.Format(http.TimeFormat), "", 429, false, 10 * time.Minute},
		{"rate limit without", "", "", "", 429, false, throttle.RateBackoff},
		{"server", "text/plain", "", "oops", 500, false, 0},
		// Cloudflare's pages of openAIP's server down, and of its rate
		// limit: neither is a block.
		{
			"outage page", "text/html", "", "<title>openaip.net | 522: Connection timed out</title>",
			522, false, 0,
		},
		{"rate limit page", "text/html", "60", "<title>Too many requests</title>", 429, false, time.Minute},
	} {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()

			s := &stub{t: t}
			s.answer = answer(tc.status, tc.contentType, tc.retryAfter, tc.body)

			c, clock := testClient(t, s)

			refused := 0

			c.SetRefused(func() { refused++ })

			_, err := c.List(t.Context(), Airports, testCountry)

			if (refused == 1) != tc.auth || refused > 1 {
				t.Errorf("told refused %d times", refused)
			}

			rate, isRate := errors.AsType[*throttle.WaitError](err)
			if errors.Is(err, ErrAuth) != tc.auth || isRate != (tc.status == 429) ||
				isRate && !errors.Is(err, errRateLimit) || strings.Contains(err.Error(), testKey) {
				t.Fatalf("error %v", err)
			}

			if isRate && rate.Wait != tc.wait {
				t.Errorf("retry after %s, want %s", rate.Wait, tc.wait)
			}

			if errors.Is(err, ErrBlocked) != (tc.name == "web page") ||
				tc.name == "outage page" &&
					!strings.Contains(err.Error(), `522, page "openaip.net | 522`) {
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
func checkBackoff(t *testing.T, c *Client, clock *testutil.Clock, s *stub, wait time.Duration) {
	t.Helper()

	if c.Backoff() != wait {
		t.Errorf("backing off %s, want %s", c.Backoff(), wait)
	}

	clock.Add(wait - time.Second)

	_, err := c.List(t.Context(), Navaids, testCountry)

	want := int32(1)
	if wait == 0 {
		want = 2
	}

	if s.requests.Load() != want || err == nil {
		t.Errorf("requests %d while backing off, error %v", s.requests.Load(), err)
	}

	clock.Add(time.Second)

	_, _ = c.List(t.Context(), Navaids, testCountry)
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

		_, err := c.List(t.Context(), Airports, testCountry)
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

	_, err := c.List(t.Context(), Airports, testCountry)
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
		// By endpoint, not by count: the first request may time out
		// before it reaches the server, and the next is then the first.
		if strings.HasSuffix(r.URL.Path, "/"+string(Airports)) {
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

	_, err := c.List(t.Context(), Airports, testCountry)
	if err == nil || errors.Is(err, ErrAuth) {
		t.Fatalf("error %v", err)
	}

	// The next request is to work, not to be quick: 50 ms is too short for
	// one under the race detector on a busy runner, e.g. on Windows.
	c.http.Timeout = 10 * time.Second

	items, err := c.List(t.Context(), Navaids, testCountry)
	if err != nil || len(items) != 2 {
		t.Errorf("after the timeout: %v, %v", names(items), err)
	}
}

// A country of more than maxPages pages is an error, not part of it.
// pagesOfOne answers pages of one item each, of n pages, counting n
// times a page's limit.
func pagesOfOne(n int) func(w http.ResponseWriter, r *http.Request) bool {
	return func(w http.ResponseWriter, r *http.Request) bool {
		page, _ := strconv.Atoi(r.URL.Query().Get("page"))

		w.Header().Set("Content-Type", "application/json")
		_, _ = fmt.Fprintf(w, `{"limit":1000,"totalCount":%d,"totalPages":%d,"page":%d,`+
			`"items":[{"name":"A","geometry":{"coordinates":[1,2]}}]}`, n*pageLimit, n, page)

		return true
	}
}

func TestListTooManyPages(t *testing.T) {
	t.Parallel()

	s := &stub{t: t}
	s.answer = pagesOfOne(100)

	c, _ := testClient(t, s)

	items, err := c.List(t.Context(), Airports, testCountry)
	if !errors.Is(err, errTooManyPages) || items != nil || s.requests.Load() != maxPages ||
		c.Backoff() != 0 {
		t.Errorf("%d items, %d requests, error %v", len(items), s.requests.Load(), err)
	}
}

// Items of more than a cache file holds end the list, at the page that
// passes it: kept, the file would be refused at the next start.
func TestListTooLarge(t *testing.T) {
	t.Parallel()

	s := &stub{t: t}
	s.answer = pagesOfOne(10)

	c, _ := testClient(t, s)
	c.maxSize = 3 * (itemOverhead + len("A"))

	items, err := c.List(t.Context(), Airports, testCountry)
	if !errors.Is(err, errTooLarge) || items != nil || s.requests.Load() != 4 ||
		heldBackAfter(err) != heldBackFor {
		t.Errorf("%d items, %d requests, error %v", len(items), s.requests.Load(), err)
	}
}

// A request failing, the next List goes on from its page, within
// resumeFor, with the pages before counted; after it, from the first.
func TestListResume(t *testing.T) {
	t.Parallel()

	var fail atomic.Int32

	s := &stub{t: t}
	s.answer = func(w http.ResponseWriter, r *http.Request) bool {
		if r.URL.Query().Get("page") == "2" && fail.Add(-1) >= 0 {
			w.WriteHeader(http.StatusServiceUnavailable)

			return true
		}

		return false
	}

	c, clock := testClient(t, s)
	pagesAsked := func() string {
		s.mu.Lock()
		defer s.mu.Unlock()

		out := make([]string, 0, len(s.queries))
		for _, q := range s.queries {
			query, _ := url.ParseQuery(q)
			out = append(out, query.Get("page"))
		}

		return strings.Join(out, ",")
	}

	for _, tc := range []struct {
		name  string
		fails int32
		after time.Duration
		pages string
	}{
		{"failing", 1, 0, "1,2"},
		{"resumed", 0, time.Minute, "1,2,2"},
		{"failing again", 1, 0, "1,2,2,1,2"},
		{"too late", 0, resumeFor, "1,2,2,1,2,1,2"},
	} {
		fail.Store(tc.fails)
		clock.Add(tc.after)

		items, err := c.List(t.Context(), Airports, testCountry)
		if (err != nil) != (tc.fails > 0) || pagesAsked() != tc.pages ||
			err == nil && names(items) != "TESTHAUSEN,Mühlwiese Strip,NORDFELD,OTHERFELD" {
			t.Errorf("%s: items %s, error %v, pages %s", tc.name, names(items), err, pagesAsked())
		}
	}

	// Of other countries, pages too old go.
	fail.Store(1)

	_, _ = c.List(t.Context(), Airports, testCountry)

	clock.Add(resumeFor)

	_, _ = c.List(t.Context(), Navaids, testCountry)

	if len(c.partial) != 0 {
		t.Errorf("kept %+v", c.partial)
	}
}

// Pages kept go resumeFor after they were kept, also without a List to
// drop them, but not those kept anew of a try started later.
func TestListPartialDropped(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		c := New(testKey, "SkyDemonConnect/test")
		large := need{ep: ReportingPoints, country: "US"}
		none := need{ep: Airports, country: testCountry}
		kept := func(key need) bool {
			c.mu.Lock()
			defer c.mu.Unlock()

			_, ok := c.partial[key]

			return ok
		}

		c.mu.Lock()
		c.keep(large, pages{items: make([]Item, 1000), requests: 1, next: 2, since: time.Now()})
		c.keep(none, pages{items: nil, requests: 0, next: 1, since: time.Time{}})
		c.mu.Unlock()

		if !kept(large) || kept(none) {
			t.Errorf("kept US %v, DE without pages %v", kept(large), kept(none))
		}

		time.Sleep(resumeFor / 2)

		// Taken and started anew, kept again.
		c.mu.Lock()
		got := c.resume(large)
		got.since = time.Now()
		c.keep(large, got)
		c.mu.Unlock()

		time.Sleep(resumeFor / 2)
		synctest.Wait()

		if !kept(large) {
			t.Error("pages of a later try dropped by an earlier one's time")
		}

		time.Sleep(resumeFor / 2)
		synctest.Wait()

		if kept(large) {
			t.Error("pages kept past resumeFor")
		}
	})
}

// Pages got before a request failed count towards maxPages.
func TestListResumeTooMany(t *testing.T) {
	t.Parallel()

	var requests atomic.Int32

	s := &stub{t: t}
	s.answer = func(w http.ResponseWriter, r *http.Request) bool {
		if requests.Add(1) == 10 {
			w.WriteHeader(http.StatusBadGateway)

			return true
		}

		page, _ := strconv.Atoi(r.URL.Query().Get("page"))

		w.Header().Set("Content-Type", "application/json")
		_, _ = fmt.Fprintf(w, `{"limit":1000,"totalCount":100000,"totalPages":100,"page":%d,`+
			`"items":[{"name":"A","geometry":{"coordinates":[1,2]}}]}`, page)

		return true
	}

	c, _ := testClient(t, s)

	_, err := c.List(t.Context(), Airports, testCountry)
	if err == nil || errors.Is(err, errTooManyPages) {
		t.Fatalf("error %v", err)
	}

	items, err := c.List(t.Context(), Airports, testCountry)
	if !errors.Is(err, errTooManyPages) || items != nil || requests.Load() != maxPages+1 ||
		len(c.partial) != 0 {
		t.Errorf("%d items, %d requests, error %v", len(items), requests.Load(), err)
	}
}

// Without a key nothing is asked; the key doesn't print.
func TestNoKeyAndRedacted(t *testing.T) {
	t.Parallel()

	_, err := New("", "SkyDemonConnect/test").List(t.Context(), Airports, testCountry)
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

// Pages stop at the last one, at a missing next page, and past the
// total; the next is always after the page asked for, whatever the
// answer says.
func TestDecodePage(t *testing.T) {
	t.Parallel()

	const item = `{"name":"A","geometry":{"coordinates":[1,2]}}`

	for _, tc := range []struct {
		body          string
		page, next, n int
	}{
		{`{"page":1,"nextPage":2,"totalPages":3,"items":[` + item + `]}`, 1, 2, 1},
		{`{"page":3,"nextPage":null,"totalPages":3,"items":[` + item + `]}`, 3, 0, 1},
		{`{"page":3,"nextPage":4,"totalPages":3,"items":[` + item + `]}`, 3, 0, 1},
		{`{"page":1,"nextPage":2,"items":[]}`, 1, 0, 0},
		// As openAIP answers: by totalPages, without nextPage.
		{`{"limit":1000,"totalCount":2,"totalPages":2,"page":1,"items":[` + item + `]}`, 1, 2, 1},
		{`{"limit":1000,"totalCount":2,"totalPages":2,"page":2,"items":[` + item + `]}`, 2, 0, 1},
		{`{"limit":1000,"totalCount":0,"totalPages":0,"page":1,"items":[]}`, 1, 0, 0},
		// A server's own page numbers don't count: the page asked for does.
		{`{"page":1,"totalPages":3,"items":[` + item + `]}`, 3, 0, 1},
		{`{"totalPages":3,"items":[` + item + `]}`, 2, 3, 1},
		{`{"page":1,"nextPage":2,"items":[` + item + `]}`, 2, 0, 1},
		// Without a name or a position an item is left out.
		{`{"page":1,"items":[{"name":"","geometry":{"coordinates":[1,2]}},{"name":"B"},` +
			`{"name":"C","geometry":{"coordinates":[1,95]}}]}`, 1, 0, 0},
		{`{"page":1,"items":[{"name":"A","airports":[{"_id":"x"},"y",3],` +
			`"geometry":{"coordinates":[1,2]}}]}`, 1, 0, 1},
		// Nor with an ID, or airports, larger than openAIP's.
		{`{"page":1,"items":[{"_id":"` + strings.Repeat("x", maxID+1) + `","name":"A",` +
			`"geometry":{"coordinates":[1,2]}},{"name":"B","airports":[` +
			strings.TrimSuffix(strings.Repeat(`"a",`, maxAirports+1), ",") +
			`],"geometry":{"coordinates":[1,2]}}]}`, 1, 0, 0},
	} {
		p, err := decodePage([]byte(tc.body), tc.page)
		if err != nil || p.next != tc.next || len(p.items) != tc.n {
			t.Errorf("%s: %d items, next %d, %v", tc.body, len(p.items), p.next, err)
		}

		if strings.Contains(tc.body, `"_id":"x"`) &&
			strings.Join(p.items[0].Airports, ",") != "x,y" {
			t.Errorf("airports %q", p.items[0].Airports)
		}
	}

	// Names are Clean, codes on one line, an airport's ID larger than
	// openAIP's left out.
	p, err := decodePage([]byte(`{"items":[{"name":"Mike\n1\u0007 `+strings.Repeat("x", 60)+
		`","icaoCode":"ED\nDP","identifier":"`+strings.Repeat("L", 40)+`","airports":["`+
		strings.Repeat("y", maxID+1)+`","z"],"geometry":{"coordinates":[1,2]}}]}`), 1)
	if err != nil || len(p.items) != 1 || p.items[0].Name != ("Mike 1 "+strings.Repeat("x", 33)) ||
		p.items[0].ICAO != "ED DP" || len(p.items[0].Identifier) != maxCode ||
		strings.Join(p.items[0].Airports, ",") != "z" || p.size != p.items[0].size() {
		t.Errorf("cleaned %+v, %v", p.items, err)
	}

	// What a page had, also the items left out, and what the answer
	// counts, -1 without.
	for _, tc := range []struct {
		body       string
		raw, total int
	}{
		{`{"totalCount":7,"items":[` + item + `,{"name":"B"}]}`, 2, 7},
		{`{"items":[` + item + `]}`, 1, -1},
		{`{"totalCount":0,"items":[]}`, 0, 0},
	} {
		p, err := decodePage([]byte(tc.body), 1)
		if err != nil || p.raw != tc.raw || p.total != tc.total {
			t.Errorf("%s: %d items, %d counted, %v", tc.body, p.raw, p.total, err)
		}
	}

	// Not a page: HTML, an answer without items, as a message of
	// openAIP's with 200, or with none, and an empty page before the
	// last.
	for _, tc := range []struct {
		body string
		want error
	}{
		{"<html>", nil},
		{`{"message":"Something went wrong","status":200}`, errNoItems},
		{`{"page":1,"totalPages":1,"items":null}`, errNoItems},
		{`{"limit":1000,"totalCount":2001,"totalPages":3,"page":2,"items":[]}`, errIncomplete},
	} {
		_, err := decodePage([]byte(tc.body), 2)
		if err == nil || tc.want != nil && !errors.Is(err, tc.want) {
			t.Errorf("%s: %v, want %v", tc.body, err, tc.want)
		}
	}
}

// An answer that isn't all of the list is an error, so that the country
// kept stays: one without items, one whose pages had fewer items than it
// counts, also by an empty page, and one of items that are all left out,
// e.g. without their geometry. Only a page that failed, e.g. with a
// message, keeps the pages before it, to go on from; the others start
// anew, so does one after an empty page, which is held back as long as
// they would be kept, see resumable.
func TestListIncomplete(t *testing.T) {
	t.Parallel()

	const item = `{"name":"A","geometry":{"coordinates":[1,2]}}`

	for _, tc := range []struct {
		name  string
		pages []string
		want  error
		kept  int
	}{
		{"a message", []string{`{"message":"Server busy"}`}, errNoItems, 0},
		{"a message on a later page", []string{
			`{"totalCount":3,"totalPages":3,"page":1,"items":[` + item + `]}`,
			`{"message":"Server busy"}`,
		}, errNoItems, 1},
		{"an empty page", []string{
			`{"totalCount":3,"totalPages":3,"page":1,"items":[` + item + `]}`,
			`{"totalCount":3,"totalPages":3,"page":2,"items":[]}`,
		}, errIncomplete, 0},
		{"fewer than counted", []string{
			`{"totalCount":3,"totalPages":2,"page":1,"items":[` + item + `]}`,
			`{"totalCount":3,"totalPages":2,"page":2,"items":[` + item + `]}`,
		}, errIncomplete, 0},
		{"counted less later", []string{
			`{"totalCount":3,"totalPages":2,"page":1,"items":[` + item + `]}`,
			`{"totalCount":2,"totalPages":2,"page":2,"items":[` + item + `]}`,
		}, errIncomplete, 0},
		{"counted more later", []string{
			`{"totalCount":2,"totalPages":2,"page":1,"items":[` + item + `]}`,
			`{"totalCount":3,"totalPages":2,"page":2,"items":[` + item + `]}`,
		}, errIncomplete, 0},
		{"more than counted", []string{
			`{"totalCount":1,"totalPages":1,"page":1,"items":[` + item + `,` + item + `]}`,
		}, errIncomplete, 0},
		{"without geometry", []string{
			`{"totalCount":2,"totalPages":1,"page":1,"items":[{"name":"A"},{"name":"B"}]}`,
		}, errNoneUsable, 0},
	} {
		s := &stub{t: t}
		s.answer = func(w http.ResponseWriter, r *http.Request) bool {
			page, _ := strconv.Atoi(r.URL.Query().Get("page"))

			w.Header().Set("Content-Type", "application/json")
			_, _ = w.Write([]byte(tc.pages[min(page, len(tc.pages))-1]))

			return true
		}

		c, _ := testClient(t, s)

		items, err := c.List(t.Context(), Airports, testCountry)
		if !errors.Is(err, tc.want) || items != nil || len(c.partial) != tc.kept {
			t.Errorf("%s: %d items, error %v, kept %+v", tc.name, len(items), err, c.partial)
		}
	}

	// A page too big after one got: none kept, as it is held back past
	// resumeFor, see heldBackAfter.
	big := &stub{t: t, answer: func(w http.ResponseWriter, r *http.Request) bool {
		w.Header().Set("Content-Type", "application/json")

		if r.URL.Query().Get("page") == "1" {
			_, _ = w.Write([]byte(`{"totalCount":3,"totalPages":2,"page":1,"items":[` + item +
				`]}`))
		} else {
			_, _ = w.Write([]byte(`{"items":[` + strings.Repeat(" ", maxBody) + `]}`))
		}

		return true
	}}
	c, _ := testClient(t, big)
	// 16 MiB take a busy PC longer than testClient's second.
	c.http.Timeout = time.Minute

	items, err := c.List(t.Context(), Airports, testCountry)
	if !errors.Is(err, errPageTooBig) || items != nil || len(c.partial) != 0 {
		t.Errorf("a page too big: %d items, error %v, kept %+v", len(items), err, c.partial)
	}

	// Some left out, the others are the list.
	s := &stub{t: t}
	s.answer = answer(http.StatusOK, "application/json", "",
		`{"totalCount":2,"totalPages":1,"page":1,"items":[{"name":"A"},`+item+`]}`)

	c, _ = testClient(t, s)

	items, err = c.List(t.Context(), Airports, testCountry)
	if err != nil || len(items) != 1 {
		t.Errorf("some left out: %d items, %v", len(items), err)
	}
}

// A server whose pages don't say where they are ends all the same.
func TestListOddPages(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		body     string
		requests int32
	}{
		{`{"page":1,"totalPages":3,"items":[{"name":"A","geometry":{"coordinates":[1,2]}}]}`, 3},
		{`{"totalPages":3,"items":[{"name":"A","geometry":{"coordinates":[1,2]}}]}`, 3},
		{`{"page":1,"nextPage":2,"items":[{"name":"A","geometry":{"coordinates":[1,2]}}]}`, 2},
	} {
		s := &stub{t: t}
		s.answer = answer(http.StatusOK, "application/json", "", tc.body)

		c, _ := testClient(t, s)

		items, err := c.List(t.Context(), Airports, testCountry)
		if err != nil || s.requests.Load() != tc.requests || len(items) != int(tc.requests) {
			t.Errorf("%s: %d requests, %d items, %v", tc.body, s.requests.Load(), len(items), err)
		}
	}
}

// A web page's title is found in either case, also after bytes that
// aren't UTF-8 or letters whose lower case is of another length.
func TestPageTitle(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		name, page, want string
	}{
		{"plain", "<html><head><title>Just a moment...</title></head>", "Just a moment..."},
		{"upper case", "<HTML><TITLE>Attention Required!</TITLE>", "Attention Required!"},
		{"attributes", `<title lang="en">502 &amp; down</title>`, "502 & down"},
		{"no end", "<title>x", "x"},
		{"no title", "<html><body>x</body></html>", ""},
		{"unclosed tag", "<html><title", ""},
		{"not UTF-8 before", "<html>\xe9\xe9\xe9\xe9\xe9<title>x", "x"},
		{"not UTF-8 within", "<title>\xe9\xe9x</title>y", "��x"},
		{"longer in lower case", "İİİİİİİİ<title>x</title>", "x"},
		{"shorter in lower case", "ȺȺȺȺȺȺȺȺ<title>x</title>", "x"},
		{"over lines", "<title>\n  Just\n  a moment\n</title>", "Just a moment"},
	} {
		if got := pageTitle([]byte(tc.page)); got != tc.want {
			t.Errorf("%s: %q, want %q", tc.name, got, tc.want)
		}
	}
}

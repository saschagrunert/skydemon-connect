// Package openaip names the points of a SkyDemon route from openAIP
// (https://www.openaip.net), whose airports, navaids and reporting points
// have names where SkyDemon saves positions only. It asks openAIP's Core
// API with the user's own API key for all items of the countries the
// points are in, told by the sim's airports near them, never for an area
// or the points themselves, matches the points here, and keeps what it
// got on disk for an AIRAC cycle. See api.go for what it assumes about
// the API.
package openaip

import (
	"context"
	"errors"
	"fmt"
	"io"
	"net/http"
	"sync"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/diskcache"
	"github.com/saschagrunert/skydemon-connect/internal/fileio"
	"github.com/saschagrunert/skydemon-connect/internal/throttle"
)

const (
	// timeout bounds a request, its answer included.
	timeout = 10 * time.Second
	// requestGap is the least time between two requests: openAIP asks
	// clients to go easy on it.
	requestGap = time.Second
	// maxPages bounds the pages of one country: 50000 items, more than
	// the USA's airports.
	maxPages = 50
	// resumeFor is how long the pages of a country got before a request
	// failed are kept, to go on from at the next try: openAIP's data
	// changes little in that time, and a country of many pages isn't
	// asked for from its first again for each error.
	resumeFor = time.Hour
)

// Errors of List.
var (
	// errTooManyPages: a country has more than maxPages pages.
	errTooManyPages = fmt.Errorf("more than %d pages", maxPages)
	// ErrNoKey: the client has no API key, so asks nothing.
	ErrNoKey = errors.New("no openAIP API key")
	// ErrAuth: openAIP refused the key.
	ErrAuth = errors.New("openAIP refused the API key; check it")
	// ErrBlocked: openAIP's site, not its API, answered: Cloudflare,
	// which guards it, blocked the request, whatever the key.
	ErrBlocked = errors.New("openAIP's site blocked the request (Cloudflare)")
)

// RateLimitError is openAIP's answer that too many requests came: none
// is sent for RetryAfter.
type RateLimitError struct {
	RetryAfter time.Duration
}

// Error says how long the client waits.
func (e *RateLimitError) Error() string {
	return fmt.Sprintf("openAIP's rate limit reached; waiting %s", e.RetryAfter.Round(time.Second))
}

// Endpoint is a list of the Core API: Airports, Navaids or
// ReportingPoints.
type Endpoint string

// Item is an airport, navaid or reporting point, as kept: the API's
// answer without what isn't used.
type Item struct {
	ID   string  `json:"id"`
	Name string  `json:"name"`
	Lat  float64 `json:"lat"`
	Lon  float64 `json:"lon"`
	// ICAO is an airport's code, "" for one without, e.g. a strip.
	ICAO string `json:"icao,omitempty"`
	// Identifier is a navaid's, e.g. "LEG".
	Identifier string `json:"identifier,omitempty"`
	// Type is openAIP's number of the airport's or navaid's type.
	Type int `json:"type"`
	// Airports are a reporting point's airports, by their IDs.
	Airports []string `json:"airports,omitempty"`
}

// secret is a string that prints as "[redacted]", with any verb. The
// client holds it by a pointer, which fmt prints as an address: the key
// never ends up in a log by a %v of the client either.
type secret string

// Format writes "[redacted]".
func (secret) Format(f fmt.State, _ rune) { _, _ = io.WriteString(f, "[redacted]") }

// Client asks openAIP's Core API, one request at a time, at most one a
// second, and none for a while after it refused the key or said that too
// many requests came.
type Client struct {
	base      string
	key       *secret
	userAgent string
	http      *http.Client
	// now is time.Now, a test's clock, as gate's.
	now  func() time.Time
	gate *throttle.Gate

	// mu makes the requests one at a time, and guards partial.
	mu sync.Mutex
	// partial are the countries' pages got before a request failed, by
	// endpoint and country.
	partial map[need]pages
}

// pages are a country's pages got: their items, how many requests got
// them, the page to ask for next, and when the first came.
type pages struct {
	items    []Item
	requests int
	next     int
	since    time.Time
}

// New returns a client with key that sends userAgent, e.g.
// "SkyDemonConnect/v1.2.0": requests without one may be refused.
func New(key, userAgent string) *Client {
	k := secret(key)

	return &Client{
		base:      defaultBaseURL,
		key:       &k,
		userAgent: userAgent,
		http:      &http.Client{Timeout: timeout, CheckRedirect: noRedirects},
		now:       time.Now,
		gate:      throttle.NewGate(requestGap, time.Now, throttle.Sleep),
		mu:        sync.Mutex{},
		partial:   map[need]pages{},
	}
}

// noRedirects follows no redirect: Go would send the key's header along
// to any host, also over plain HTTP, as it does with all but a few. The
// redirect is then the answer, an error: see statusError.
func noRedirects(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }

// List is endpoint's items in a country, by its ISO 3166-1 alpha-2 code,
// of up to maxPages pages, an error with more. A request failing, the
// pages got before it are kept for resumeFor, and the next List of the
// country goes on from the page that failed. After ErrAuth or ErrBlocked
// it asks nothing for an hour, and after a RateLimitError for its
// RetryAfter, returning that error meanwhile.
func (c *Client) List(ctx context.Context, endpoint Endpoint, country string) ([]Item, error) {
	if *c.key == "" {
		return nil, ErrNoKey
	}

	c.mu.Lock()
	defer c.mu.Unlock()

	err := c.gate.Err()
	if err != nil {
		return nil, err
	}

	key := need{ep: endpoint, country: country}
	got := c.resume(key)

	// Requests are counted, not pages: a server's page numbers may be
	// any.
	for got.requests < maxPages {
		items, next, err := c.page(ctx, endpoint, country, got.next)
		if err != nil {
			c.keep(key, got)

			return nil, c.backOff(fmt.Errorf("openAIP %s of %s: %w", endpoint, country, err))
		}

		if got.requests == 0 {
			got.since = c.now()
		}

		got.items = append(got.items, items...)
		got.requests++

		got.next = next
		if next == 0 {
			break
		}
	}

	// Part of a country would be kept for an AIRAC cycle as all of it.
	if got.next != 0 {
		return nil, fmt.Errorf("openAIP %s of %s: %w", endpoint, country, errTooManyPages)
	}

	return got.items, nil
}

// Backoff is how long the client asks nothing more, after ErrAuth,
// ErrBlocked or a RateLimitError, 0 when it asks.
func (c *Client) Backoff() time.Duration { return c.gate.Backoff() }

// resume is key's pages got before, taken, if they are younger than
// resumeFor, else none, to start at the first page; older ones of other
// countries go. c.mu is held.
func (c *Client) resume(key need) pages {
	got, ok := c.partial[key]
	delete(c.partial, key)

	for other, p := range c.partial {
		if !diskcache.Fresh(p.since, c.now(), resumeFor) {
			delete(c.partial, other)
		}
	}

	if !ok || !diskcache.Fresh(got.since, c.now(), resumeFor) {
		return pages{items: nil, requests: 0, next: 1, since: time.Time{}}
	}

	return got
}

// keep keeps got, key's pages before a request failed, if any, for
// resume, and drops them resumeFor later unless they were taken: also
// when no List comes, e.g. as no route needs the country any more or the
// client backs off, a large country's items aren't held on. c.mu is
// held.
func (c *Client) keep(key need, got pages) {
	if got.requests == 0 {
		return
	}

	c.partial[key] = got

	// Not got: the timer would hold its items for as long.
	since := got.since

	time.AfterFunc(resumeFor, func() {
		c.mu.Lock()
		defer c.mu.Unlock()

		// These pages, or more of them kept since; not those of a try
		// started anew, whose first page came later.
		if p, ok := c.partial[key]; ok && p.since.Equal(since) {
			delete(c.partial, key)
		}
	})
}

// backOff notes when to ask again after err, and returns err.
func (c *Client) backOff(err error) error {
	var rate *RateLimitError

	switch {
	case errors.As(err, &rate):
		c.gate.BackOff(rate.RetryAfter, err)
	case errors.Is(err, ErrAuth), errors.Is(err, ErrBlocked):
		c.gate.BackOff(authBackoff, err)
	}

	return err
}

// page asks for one page, after waiting for requestGap since the last
// request.
func (c *Client) page(
	ctx context.Context,
	endpoint Endpoint,
	country string,
	n int,
) ([]Item, int, error) {
	err := c.gate.Wait(ctx)
	if err != nil {
		return nil, 0, err
	}

	req, err := http.NewRequestWithContext(ctx, http.MethodGet,
		listURL(c.base, endpoint, country, n), http.NoBody)
	if err != nil {
		return nil, 0, fmt.Errorf("request: %w", err)
	}

	req.Header.Set(keyHeader, string(*c.key))
	req.Header.Set("Accept", "application/json")
	req.Header.Set("User-Agent", c.userAgent)

	resp, err := c.http.Do(req)
	if err != nil {
		// The URL in err holds no key: that goes in the header only.
		return nil, 0, fmt.Errorf("request: %w", err)
	}

	defer func() { _ = resp.Body.Close() }()

	// A web page with 200, too, isn't the API's answer.
	if resp.StatusCode != http.StatusOK || isHTML(resp.Header.Get("Content-Type")) {
		body, _ := io.ReadAll(io.LimitReader(resp.Body, maxErrBody))

		return nil, 0, statusError(resp, body, c.now())
	}

	b, err := fileio.ReadAtMost(resp.Body, maxBody)
	if err != nil {
		return nil, 0, fmt.Errorf("answer: %w", err)
	}

	return decodePage(b, n)
}

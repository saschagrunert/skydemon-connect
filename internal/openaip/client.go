// Package openaip names the points of a SkyDemon route from openAIP
// (https://www.openaip.net), whose airports, navaids and reporting points
// have names where SkyDemon saves positions only. It asks openAIP's Core
// API with the user's own API key for all items of the countries the
// points are in, told by the sim's airports near them, never for an area
// or the points themselves, matches the points here, and keeps what it
// got on disk for an AIRAC cycle. It also tells the FIS of an airport,
// from the FIS sectors of its countries, see Namer.FIS. See api.go for
// what it assumes about the API.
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
	"github.com/saschagrunert/skydemon-connect/internal/fetch"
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
	// errTooLarge: a country's items would take more than a cache file
	// holds, see maxCached; errPageTooBig: one of its pages is larger
	// than maxBody.
	errTooLarge   = errors.New("items of more than a cache file holds")
	errPageTooBig = fmt.Errorf("a page larger than %d MiB", maxBodyMiB)
	// ErrNoKey: the client has no API key, so asks nothing.
	ErrNoKey = errors.New("no openAIP API key")
	// ErrAuth: openAIP refused the key.
	ErrAuth = errors.New("openAIP refused the API key; check it")
	// ErrBlocked: openAIP's site, not its API, answered: Cloudflare,
	// which guards it, blocked the request, whatever the key.
	ErrBlocked = errors.New("openAIP's site blocked the request (Cloudflare)")
	// errRateLimit: openAIP said that too many requests came, in a
	// throttle.WaitError, which tells how long none is sent.
	errRateLimit = errors.New("openAIP's rate limit reached")
)

// Endpoint is a list of the Core API: Airports, Navaids or
// ReportingPoints.
type Endpoint string

// Item is an airport, navaid, reporting point or FIS sector, as kept: the
// API's answer without what isn't used.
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
	// Sector is a FIS sector's, nil for any other item; Lat and Lon are
	// then its first corner's.
	Sector *Sector `json:"sector,omitempty"`
}

// itemOverhead is about what an Item takes in a cache file besides its
// strings: the JSON's names, its position and type.
const itemOverhead = 96

// size is about how many bytes it takes in a cache file.
func (it *Item) size() int {
	n := itemOverhead + len(it.ID) + len(it.Name) + len(it.ICAO) + len(it.Identifier)
	for _, a := range it.Airports {
		n += len(a) + len(`"",`)
	}

	if it.Sector != nil {
		n += it.Sector.size()
	}

	return n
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
	// refused, if set, is called each time openAIP refuses the key, see
	// SetRefused.
	refused func()
	// maxSize bounds a country's items, see Item.size: maxCached, a
	// test's less.
	maxSize int

	// mu makes the requests one at a time, and guards partial.
	mu sync.Mutex
	// partial are the countries' pages got before a request failed, by
	// endpoint and country.
	partial map[need]pages
}

// pages are a country's pages got: their items, how many requests got
// them, the page to ask for next, and when the first came; how many
// items they had, also those left out, the last page's totalCount, -1
// without one, and whether one page's differed from the page's before.
type pages struct {
	items    []Item
	requests int
	next     int
	since    time.Time
	raw      int
	total    int
	size     int
	recount  bool
}

// New returns a client with key that sends userAgent, e.g.
// "SkyDemonConnect/v1.2.0": requests without one may be refused.
func New(key, userAgent string) *Client {
	k := secret(key)

	return &Client{
		base:      defaultBaseURL,
		key:       &k,
		userAgent: userAgent,
		// No redirect is followed: Go would send the key's header along
		// to any host, also over plain HTTP, as it does with all but a
		// few. The redirect is then the answer, an error: see
		// statusError.
		http:    fetch.NewClient(timeout, 0, fetch.NoRedirects),
		now:     time.Now,
		gate:    throttle.NewGate(requestGap, time.Now, throttle.Sleep),
		maxSize: maxCached,
		partial: map[need]pages{},
	}
}

// List is endpoint's items in a country, by its ISO 3166-1 alpha-2 code,
// of up to maxPages pages, an error with more, or with more than a cache
// file holds, see maxCached, or of Airspaces more than maxSectors FIS
// sectors. An answer that isn't all of the list, as the pages had more or
// fewer items than it counts, or counted them otherwise, or one that has
// items but none with a name and a position, is an error too: kept, it
// would stand for the whole country for an AIRAC cycle. A request
// failing, the pages got before it are kept for resumeFor, and the next
// List of the country goes on from the page that failed, unless it can't,
// see resumable. After ErrAuth or ErrBlocked it asks nothing for an hour,
// and after openAIP's rate limit for the throttle.WaitError's Wait,
// returning that error meanwhile.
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
		p, err := c.page(ctx, endpoint, country, got.next)
		if err != nil {
			if resumable(err) {
				c.keep(key, got)
			}

			return nil, c.holdBack(fmt.Errorf("openAIP %s of %s: %w", endpoint, country, err))
		}

		if got.requests == 0 {
			got.since = c.now()
		}

		err = got.add(&p, c.maxSize)
		if err != nil {
			return nil, fmt.Errorf("openAIP %s of %s: %w", endpoint, country, err)
		}

		got.next = p.next
		if p.next == 0 {
			break
		}
	}

	part := got.whole(endpoint)
	if part != nil {
		return nil, fmt.Errorf("openAIP %s of %s: %w", endpoint, country, part)
	}

	return got.items, nil
}

// add adds the page p to the pages got: errTooLarge once their items take
// more than maxSize, see Item.size, which kept would make a cache file
// the next start refuses, to ask for all of them again.
func (p *pages) add(page *listPage, maxSize int) error {
	// A count that changed between pages, e.g. as openAIP's data was
	// edited meanwhile, or since pages kept before, tells of items
	// shifted between pages: some may be missed.
	p.recount = p.recount || p.requests > 0 && page.total != p.total
	p.items = append(p.items, page.items...)
	p.raw += page.raw
	p.size += page.size
	p.total = page.total
	p.requests++

	if p.size > maxSize {
		return errTooLarge
	}

	return nil
}

// whole is the error of pages of endpoint that aren't all of a list, nil
// for those that are: part of a country would be kept for an AIRAC cycle
// as all of it. Of Airspaces, more than maxSectors are errTooManySectors.
func (p *pages) whole(endpoint Endpoint) error {
	switch {
	case p.next != 0:
		return errTooManyPages
	case endpoint == Airspaces && len(p.items) > maxSectors:
		return errTooManySectors
	case p.recount:
		return fmt.Errorf("%w: its count changed between pages", errIncomplete)
	case p.total >= 0 && p.raw != p.total:
		return fmt.Errorf("%w: %d items, of %d counted", errIncomplete, p.raw, p.total)
	case p.raw > 0 && len(p.items) == 0:
		return fmt.Errorf("all %d %w", p.raw, errNoneUsable)
	}

	return nil
}

// Backoff is how long the client asks nothing more, after ErrAuth,
// ErrBlocked or openAIP's rate limit, 0 when it asks.
func (c *Client) Backoff() time.Duration { return c.gate.Remaining() }

// SetRefused has f called each time openAIP refuses the key, ErrAuth,
// e.g. for the tray to tell the pilot, who would see only that no point
// got openAIP's name. f must not block. Set it before the first request.
func (c *Client) SetRefused(f func()) { c.refused = f }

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
		return pages{next: 1}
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

// resumable reports whether the next List of a country may go on from
// the pages got before a page failed with err: not after errPageTooBig,
// held back past resumeFor, nor after errIncomplete, after which it
// starts anew, see heldBackAfter.
func resumable(err error) bool {
	return !errors.Is(err, errPageTooBig) && !errors.Is(err, errIncomplete)
}

// holdBack notes when to ask again after err, and returns err.
func (c *Client) holdBack(err error) error {
	wait, isWait := errors.AsType[*throttle.WaitError](err)

	switch {
	case isWait:
		c.gate.BackOff(wait.Wait, err)
	case errors.Is(err, ErrAuth), errors.Is(err, ErrBlocked):
		c.gate.BackOff(authBackoff, err)
	}

	if c.refused != nil && errors.Is(err, ErrAuth) {
		c.refused()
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
) (listPage, error) {
	err := c.gate.Wait(ctx)
	if err != nil {
		return listPage{}, err
	}

	resp, err := fetch.Get(ctx, c.http, listURL(c.base, endpoint, country, n), c.userAgent,
		map[string]string{keyHeader: string(*c.key), "Accept": "application/json"})
	if err != nil {
		// The URL in err holds no key: that goes in the header only.
		return listPage{}, err
	}

	defer func() { _ = resp.Body.Close() }()

	// A web page with 200, too, isn't the API's answer.
	if resp.StatusCode != http.StatusOK || isHTML(resp.Header.Get("Content-Type")) {
		return listPage{}, statusError(resp, fetch.ErrBody(resp.Body), c.now())
	}

	b, err := fileio.ReadAtMost(resp.Body, maxBody)
	if errors.Is(err, fileio.ErrTooBig) {
		// Too large again at the next try: held back, see heldBackAfter.
		return listPage{}, errPageTooBig
	}

	if err != nil {
		return listPage{}, fmt.Errorf("answer: %w", err)
	}

	return decodePage(b, n)
}

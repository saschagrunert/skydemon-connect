// Package openaip names the points of a SkyDemon route from openAIP
// (https://www.openaip.net), whose airports, navaids and reporting points
// have names where SkyDemon saves positions only. It asks openAIP's Core
// API with the user's own API key, for 0.25° tiles around the points, not
// for the points themselves, and keeps what it got on disk for an AIRAC
// cycle. See api.go for what it assumes about the API.
package openaip

import (
	"context"
	"errors"
	"fmt"
	"io"
	"math"
	"net/http"
	"sync"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/fileio"
)

const (
	// timeout bounds a request, its answer included.
	timeout = 10 * time.Second
	// requestGap is the least time between two requests: openAIP asks
	// clients to go easy on it.
	requestGap = time.Second
	// maxPages bounds the pages of one tile: 5000 items, far more than a
	// tile has.
	maxPages = 5
)

// Errors of List.
var (
	// ErrNoKey: the client has no API key, so asks nothing.
	ErrNoKey = errors.New("no openAIP API key")
	// ErrAuth: openAIP refused the key, or the request.
	ErrAuth = errors.New("openAIP refused the request; check the API key")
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

// TileDeg is the size of a tile, in degrees of latitude and longitude.
const TileDeg = 0.25

// tilesPerDeg is how many tiles a degree holds.
const tilesPerDeg = 1 / TileDeg

// Tile is a square of TileDeg by its south-west corner, in tiles from 0°
// N 0° E: the area asked for, which tells openAIP less than the points
// do and is likely asked for already.
type Tile struct {
	Lat int `json:"lat"`
	Lon int `json:"lon"`
}

// TileOf is the tile a position is in.
func TileOf(lat, lon float64) Tile {
	return Tile{
		Lat: int(math.Floor(lat * tilesPerDeg)),
		Lon: wrapLon(int(math.Floor(lon * tilesPerDeg))),
	}
}

// wrapLon is a tile's longitude between -180° and 180°.
func wrapLon(lon int) int {
	const tiles = 360 * tilesPerDeg

	return ((lon+tiles/2)%tiles+tiles)%tiles - tiles/2
}

// Bounds are t's south, west, north and east edges, in degrees.
func (t Tile) Bounds() (float64, float64, float64, float64) {
	lat, lon := float64(t.Lat)/tilesPerDeg, float64(t.Lon)/tilesPerDeg

	return lat, lon, lat + TileDeg, lon + TileDeg
}

// contains reports whether a position is in t, its edges included.
func (t Tile) contains(lat, lon float64) bool {
	minLat, minLon, maxLat, maxLon := t.Bounds()

	return lat >= minLat && lat <= maxLat && lon >= minLon && lon <= maxLon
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
	// now and sleep are time.Now and sleepCtx, a test's fakes.
	now   func() time.Time
	sleep func(context.Context, time.Duration) error

	mu sync.Mutex
	// last is when the last request was sent.
	last time.Time
	// until is when the back-off after err ends.
	until time.Time
	err   error
	// byPos: bbox was refused, pos and dist are used.
	byPos bool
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
		sleep:     sleepCtx,
		mu:        sync.Mutex{},
		last:      time.Time{},
		until:     time.Time{},
		err:       nil,
		byPos:     false,
	}
}

// noRedirects follows no redirect: Go would send the key's header along
// to any host, also over plain HTTP, as it does with all but a few. The
// redirect is then the answer, an error: see statusError.
func noRedirects(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }

// sleepCtx sleeps for d, or until ctx is done.
func sleepCtx(ctx context.Context, d time.Duration) error {
	t := time.NewTimer(d)
	defer t.Stop()

	select {
	case <-ctx.Done():
		return fmt.Errorf("openAIP: %w", ctx.Err())
	case <-t.C:
		return nil
	}
}

// List is endpoint's items in t, of up to maxPages pages. After ErrAuth it asks
// nothing for an hour, and after a RateLimitError for its RetryAfter,
// returning that error meanwhile.
func (c *Client) List(ctx context.Context, endpoint Endpoint, t Tile) ([]Item, error) {
	if *c.key == "" {
		return nil, ErrNoKey
	}

	c.mu.Lock()
	defer c.mu.Unlock()

	if c.now().Before(c.until) {
		return nil, c.err
	}

	var items []Item

	for page := 1; page != 0 && page <= maxPages; {
		got, next, err := c.page(ctx, endpoint, t, page)
		if errors.Is(err, errBadArea) && !c.byPos {
			// No bbox, it seems: pos and dist then, from the start.
			c.byPos, items, page = true, nil, 1

			continue
		}

		if err != nil {
			return nil, c.backOff(fmt.Errorf("openAIP %s: %w", endpoint, err))
		}

		items = append(items, got...)
		page = next
	}

	// pos and dist give a circle: the tile's items only, as for bbox.
	inTile := items[:0]

	for _, it := range items {
		if t.contains(it.Lat, it.Lon) {
			inTile = append(inTile, it)
		}
	}

	return inTile, nil
}

// Backoff is how long the client asks nothing more, after ErrAuth or a
// RateLimitError, 0 when it asks.
func (c *Client) Backoff() time.Duration {
	c.mu.Lock()
	defer c.mu.Unlock()

	return max(c.until.Sub(c.now()), 0)
}

// backOff notes when to ask again after err, and returns err.
func (c *Client) backOff(err error) error {
	var rate *RateLimitError

	switch {
	case errors.As(err, &rate):
		c.until, c.err = c.now().Add(rate.RetryAfter), err
	case errors.Is(err, ErrAuth):
		c.until, c.err = c.now().Add(authBackoff), err
	}

	return err
}

// page asks for one page, after waiting for requestGap since the last
// request.
func (c *Client) page(ctx context.Context, endpoint Endpoint, t Tile, n int) ([]Item, int, error) {
	if wait := requestGap - c.now().Sub(c.last); !c.last.IsZero() && wait > 0 {
		err := c.sleep(ctx, wait)
		if err != nil {
			return nil, 0, err
		}
	}

	c.last = c.now()

	req, err := http.NewRequestWithContext(ctx, http.MethodGet,
		listURL(c.base, endpoint, t, n, c.byPos), http.NoBody)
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

	if resp.StatusCode != http.StatusOK {
		return nil, 0, statusError(resp, c.now())
	}

	b, err := fileio.ReadAtMost(resp.Body, maxBody)
	if err != nil {
		return nil, 0, fmt.Errorf("answer: %w", err)
	}

	return decodePage(b)
}

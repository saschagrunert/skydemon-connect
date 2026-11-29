package geonames

import (
	"context"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/fileio"
	"github.com/saschagrunert/skydemon-connect/internal/places"
)

const (
	// BaseURL is where GeoNames' dumps are, e.g. BaseURL+"/AT.zip".
	BaseURL = "https://download.geonames.org/export/dump"
	// maxZip bounds a country's zip: the largest, e.g. the USA's, are a
	// few tens of MB, Austria's 1.5 MB.
	maxZip = 128 << 20
	// headerTimeout bounds the wait for an answer; downloadTimeout a
	// download, slowly too.
	headerTimeout   = 30 * time.Second
	downloadTimeout = 15 * time.Minute
	// requestGap is the least time between two requests: GeoNames' server
	// is free, and there is no hurry.
	requestGap = time.Second
	// blockedBackoff follows a refusal, e.g. 403; rateBackoff a 429
	// without a Retry-After; maxRetryAfter bounds one with.
	blockedBackoff = time.Hour
	rateBackoff    = 15 * time.Minute
	maxRetryAfter  = 24 * time.Hour
	// slowBackoff follows a download that broke off or took too long, as
	// on a slow link, doubling each time it happens again, up to
	// maxSlowBackoff: a large country's, tens of MB, isn't fetched again
	// and again for nothing.
	slowBackoff    = time.Hour
	slowGrows      = 2
	maxSlowBackoff = 24 * time.Hour
	// partExt ends the name of a zip being downloaded.
	partExt = ".zip.part"
)

// Errors of Country.
var (
	// ErrNoCountry: GeoNames has no dump of the country (404).
	ErrNoCountry = errors.New("GeoNames has no list of the country")
	// ErrUnusable: the dump came, but too large, or not a zip of its
	// places.
	ErrUnusable = errors.New("GeoNames' list can't be used")
	// errBackOff: GeoNames refused the request or said too many came;
	// none is sent for a while.
	errBackOff = errors.New("GeoNames asks to wait")
	errStatus  = errors.New("status")
	// errBroken: the answer broke off.
	errBroken = errors.New("broke off")
)

// Client downloads countries' dumps from GeoNames, one at a time, at most
// one request a second, and none for a while after GeoNames refused one
// or said that too many came.
type Client struct {
	base      string
	userAgent string
	http      *http.Client
	// maxZip is maxZip, a test's less.
	maxZip int64
	// now and sleep are time.Now and sleepCtx, a test's fakes.
	now   func() time.Time
	sleep func(context.Context, time.Duration) error

	mu sync.Mutex
	// last is when the last request was sent.
	last time.Time
	// until is when the back-off after err ends.
	until time.Time
	err   error
	// slow is the last back-off after a download that broke off or took
	// too long, 0 after one that didn't.
	slow time.Duration
}

// New returns a client of the dumps at base, e.g. BaseURL, that sends
// userAgent, e.g. "SkyDemonConnect/v1.2.0".
func New(base, userAgent string) *Client {
	transport := http.DefaultTransport
	if t, ok := transport.(*http.Transport); ok {
		t = t.Clone()
		t.ResponseHeaderTimeout = headerTimeout
		transport = t
	}

	return &Client{
		base:      strings.TrimRight(base, "/"),
		userAgent: userAgent,
		http: &http.Client{
			Transport: transport, Timeout: downloadTimeout, CheckRedirect: httpsOnly,
			Jar: nil,
		},
		maxZip: maxZip,
		now:    time.Now,
		sleep:  sleepCtx,
		mu:     sync.Mutex{},
		last:   time.Time{},
		until:  time.Time{},
		err:    nil,
		slow:   0,
	}
}

var errNotHTTPS = errors.New("a redirect to other than HTTPS, not followed")

// httpsOnly follows a redirect to HTTPS only, at most a few: GeoNames
// gets nothing but the country's code, so where to doesn't matter more.
func httpsOnly(req *http.Request, via []*http.Request) error {
	const maxRedirects = 5

	if req.URL.Scheme != "https" || len(via) >= maxRedirects {
		return errNotHTTPS
	}

	return nil
}

// sleepCtx sleeps for d, or until ctx is done.
func sleepCtx(ctx context.Context, d time.Duration) error {
	t := time.NewTimer(d)
	defer t.Stop()

	select {
	case <-ctx.Done():
		return fmt.Errorf("GeoNames: %w", ctx.Err())
	case <-t.C:
		return nil
	}
}

// Country is the populated places of a country, by its ISO 3166-1
// alpha-2 code, from GeoNames' dump of it, e.g. AT.zip: downloaded into a
// file in dir, "" for the system's temporary folder, which goes once
// read. A dump that came but can't be used is ErrUnusable. After a
// refusal or a 429 it asks nothing for a while, returning that error
// meanwhile.
func (c *Client) Country(ctx context.Context, country, dir string) (Dump, error) {
	if !places.IsCountry(country) {
		return Dump{}, fmt.Errorf("GeoNames %q: %w", country, ErrNoCountry)
	}

	c.mu.Lock()
	defer c.mu.Unlock()

	if c.now().Before(c.until) {
		return Dump{}, c.err
	}

	path, err := c.download(ctx, country, dir)
	if path != "" {
		defer func() { _ = os.Remove(path) }()
	}

	err = c.downloaded(ctx, err)
	if err != nil {
		return Dump{}, c.backOff(fmt.Errorf("GeoNames %s: %w", country, err))
	}

	dump, err := ReadZip(path, country)
	if err != nil {
		return Dump{}, fmt.Errorf("GeoNames %s: %w: %w", country, ErrUnusable, err)
	}

	return dump, nil
}

// Backoff is how long the client asks nothing more, 0 when it asks.
func (c *Client) Backoff() time.Duration {
	c.mu.Lock()
	defer c.mu.Unlock()

	return max(c.until.Sub(c.now()), 0)
}

// downloaded is err of a download, as Country returns it: one too large
// can't be used, and one that broke off or took too long, unless ctx is
// done, makes the client wait, see slowBackoff; one that came ends that.
func (c *Client) downloaded(ctx context.Context, err error) error {
	switch {
	case err == nil:
		c.slow = 0
	case errors.Is(err, fileio.ErrTooBig):
		err = fmt.Errorf("%w: %w", ErrUnusable, err)
	case ctx.Err() == nil && slow(err):
		c.slow = min(max(slowGrows*c.slow, slowBackoff), maxSlowBackoff)
		err = &waitError{why: err.Error(), wait: c.slow}
	}

	return err
}

// backOff notes when to ask again after err, and returns err.
func (c *Client) backOff(err error) error {
	if wait, ok := errors.AsType[*waitError](err); ok {
		c.until, c.err = c.now().Add(wait.wait), err
	}

	return err
}

// slow reports whether err is of a download that broke off or took too
// long, as on a slow link, not one refused at once, as offline.
func slow(err error) bool {
	if errors.Is(err, errBroken) {
		return true
	}

	var timeout interface{ Timeout() bool }

	return errors.As(err, &timeout) && timeout.Timeout()
}

// waitError is errBackOff for wait, after why, e.g. "status 429".
type waitError struct {
	why  string
	wait time.Duration
}

func (e *waitError) Error() string {
	return fmt.Sprintf("%v: %s; waiting %s", errBackOff, e.why, e.wait.Round(time.Second))
}

func (*waitError) Unwrap() error { return errBackOff }

// download downloads country's zip into a new file in dir, and returns
// its path, "" when none was made.
func (c *Client) download(ctx context.Context, country, dir string) (string, error) {
	resp, err := c.get(ctx, country)
	if err != nil {
		return "", err
	}

	defer func() { _ = resp.Body.Close() }()

	return c.save(resp, country, dir)
}

// get asks for country's zip, after waiting for requestGap since the last
// request: an answer other than 200 OK is an error.
func (c *Client) get(ctx context.Context, country string) (*http.Response, error) {
	if wait := requestGap - c.now().Sub(c.last); !c.last.IsZero() && wait > 0 {
		err := c.sleep(ctx, wait)
		if err != nil {
			return nil, err
		}
	}

	c.last = c.now()

	req, err := http.NewRequestWithContext(ctx, http.MethodGet,
		c.base+"/"+country+".zip", http.NoBody)
	if err != nil {
		return nil, fmt.Errorf("request: %w", err)
	}

	req.Header.Set("User-Agent", c.userAgent)

	resp, err := c.http.Do(req)
	if err != nil {
		return nil, fmt.Errorf("request: %w", err)
	}

	if resp.StatusCode != http.StatusOK {
		_ = resp.Body.Close()

		return nil, statusError(resp, c.now())
	}

	return resp, nil
}

// save writes resp's zip of country into a new file in dir, up to maxZip,
// and returns its path, "" when none was made.
func (c *Client) save(resp *http.Response, country, dir string) (string, error) {
	if resp.ContentLength > c.maxZip {
		return "", fmt.Errorf("answer of %d bytes: %w", resp.ContentLength, fileio.ErrTooBig)
	}

	f, err := os.CreateTemp(dir, country+"-*"+partExt)
	if err != nil {
		return "", err
	}

	n, err := io.Copy(f, io.LimitReader(resp.Body, c.maxZip+1))
	if err != nil {
		err = fmt.Errorf("%w: %w", errBroken, err)
	}

	err = errors.Join(err, f.Close())

	switch {
	case err != nil:
		return f.Name(), fmt.Errorf("answer: %w", err)
	case n > c.maxZip:
		return f.Name(), fmt.Errorf("answer: %w", fileio.ErrTooBig)
	}

	return f.Name(), nil
}

// statusError is the error of an answer other than 200 OK, as of now:
// ErrNoCountry for 404, a waitError for 429, with its Retry-After, and
// for 403, a refusal.
func statusError(resp *http.Response, now time.Time) error {
	switch resp.StatusCode {
	case http.StatusNotFound:
		return ErrNoCountry
	case http.StatusTooManyRequests:
		return &waitError{
			why: "status 429", wait: retryAfter(resp.Header.Get("Retry-After"), now),
		}
	case http.StatusForbidden:
		return &waitError{why: "status 403", wait: blockedBackoff}
	default:
		return fmt.Errorf("%w %d", errStatus, resp.StatusCode)
	}
}

// retryAfter is how long a Retry-After says to wait, rateBackoff without
// one, at most maxRetryAfter.
func retryAfter(v string, now time.Time) time.Duration {
	d := rateBackoff

	secs, err := strconv.Atoi(strings.TrimSpace(v))
	if err == nil {
		// Bounded first: a huge number would overflow a Duration.
		d = time.Duration(min(secs, int(maxRetryAfter/time.Second))) * time.Second
	} else if at, err := http.ParseTime(v); err == nil { //nolint:noinlineerr // the else's
		d = at.Sub(now)
	}

	return min(max(d, time.Second), maxRetryAfter)
}

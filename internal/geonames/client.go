package geonames

import (
	"archive/zip"
	"context"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"net/http"
	"os"
	"strings"
	"sync"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/fetch"
	"github.com/saschagrunert/skydemon-connect/internal/fileio"
	"github.com/saschagrunert/skydemon-connect/internal/places"
	"github.com/saschagrunert/skydemon-connect/internal/throttle"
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
	// blockedBackoff follows a refusal, e.g. 403.
	blockedBackoff = time.Hour
	// slowBackoff follows a download that broke off or took too long, as
	// on a slow link, doubling each time it happens again, up to
	// maxSlowBackoff: a large country's, tens of MB, isn't fetched again
	// and again for nothing.
	slowBackoff    = time.Hour
	maxSlowBackoff = 24 * time.Hour
	// unwrittenBackoff follows a download that couldn't be written, e.g.
	// to a full disk, which would come again up to the free space each
	// time: not doubled, so that a disk freed meanwhile is used within
	// it.
	unwrittenBackoff = time.Hour
	// partExt ends the name of a zip being downloaded.
	partExt = ".zip.part"
)

// Errors of Country.
var (
	// ErrNoCountry: GeoNames has no dump of the country (404).
	ErrNoCountry = errors.New("GeoNames has no list of the country")
	// ErrUnusable: the dump came, but too large, or a zip without its
	// places.
	ErrUnusable = errors.New("GeoNames' list can't be used")
	// errBackOff: GeoNames refused the request or said too many came,
	// or the download broke off or couldn't be written, in a
	// throttle.WaitError: none is sent for a while.
	errBackOff = errors.New("GeoNames asks to wait")
	errStatus  = errors.New("status")
	// errBroken: the answer broke off.
	errBroken = errors.New("broke off")
	// errUnwritten: the download couldn't be written, e.g. to a full
	// disk.
	errUnwritten = errors.New("can't be written")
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
	// now is time.Now, a test's clock, as gate's.
	now  func() time.Time
	gate *throttle.Gate

	// mu makes the downloads one at a time.
	mu sync.Mutex
	// slow is the back-offs after a download that broke off or took too
	// long, reset by one that didn't.
	slow throttle.Backoff
}

// New returns a client of the dumps at base, e.g. BaseURL, that sends
// userAgent, e.g. "SkyDemonConnect/v1.2.0".
func New(base, userAgent string) *Client {
	return &Client{
		base:      strings.TrimRight(base, "/"),
		userAgent: userAgent,
		http: fetch.NewClient(downloadTimeout, headerTimeout,
			fetch.Follow(fetch.Within(domain))),
		maxZip: maxZip,
		now:    time.Now,
		gate:   throttle.NewGate(requestGap, time.Now, throttle.Sleep),
		slow:   throttle.Backoff{Min: slowBackoff, Max: maxSlowBackoff},
	}
}

// domain is GeoNames': a download is redirected over HTTPS to
// geonames.org or one of its subdomains only, e.g.
// download.geonames.org, at most a few times: the dump is trusted as
// GeoNames', as SimBrief's plan is SimBrief's.
const domain = "geonames.org"

// Country is the populated places of a country, by its ISO 3166-1
// alpha-2 code, from GeoNames' dump of it, e.g. AT.zip: downloaded into a
// file in dir, "" for the system's temporary folder, which goes once
// read. A dump that came but can't be used is ErrUnusable. After a
// refusal or a 429, or a download that broke off or isn't a whole zip, it
// asks nothing for a while, returning that error meanwhile.
func (c *Client) Country(ctx context.Context, country, dir string) (Dump, error) {
	if !places.IsCountry(country) {
		return Dump{}, fmt.Errorf("GeoNames %q: %w", country, ErrNoCountry)
	}

	c.mu.Lock()
	defer c.mu.Unlock()

	err := c.gate.Err()
	if err != nil {
		return Dump{}, err
	}

	path, err := c.download(ctx, country, dir)
	if path != "" {
		defer func() { _ = os.Remove(path) }()
	}

	err = c.downloaded(ctx, err)
	if err != nil {
		return Dump{}, c.holdBack(fmt.Errorf("GeoNames %s: %w", country, err))
	}

	dump, err := ReadZip(path, country)
	if err != nil {
		return Dump{}, c.holdBack(fmt.Errorf("GeoNames %s: %w", country, c.zipErr(err)))
	}

	c.slow.Reset()

	return dump, nil
}

// Backoff is how long the client asks nothing more, 0 when it asks.
func (c *Client) Backoff() time.Duration { return c.gate.Remaining() }

// zipErr is err of ReadZip, as Country returns it: one of the file, that
// couldn't be opened or read on this PC, e.g. as a virus scanner held it
// for more than a moment, is as it is, so that the country is asked for
// again soon, and then less often, see Namer.holdBackFailed; one that
// isn't a whole zip, e.g. a captive portal's page or an answer cut short,
// is as a download that broke off, see downloaded; any other, e.g. a list
// too large, a zip without it or one whose method this can't read, can't
// be used.
func (c *Client) zipErr(err error) error {
	if _, ok := errors.AsType[*fs.PathError](err); ok {
		c.slow.Reset()

		return err
	}

	if !errors.Is(err, zip.ErrFormat) && !errors.Is(err, io.ErrUnexpectedEOF) {
		c.slow.Reset()

		return fmt.Errorf("%w: %w", ErrUnusable, err)
	}

	return waitError("no whole zip: "+err.Error(), c.slow.Next())
}

// downloaded is err of a download, as Country returns it: one too large
// can't be used, and one that broke off or took too long, unless ctx is
// done, makes the client wait, see slowBackoff; one whose zip is read,
// see Country, ends that.
func (c *Client) downloaded(ctx context.Context, err error) error {
	switch {
	case errors.Is(err, fileio.ErrTooBig):
		err = fmt.Errorf("%w: %w", ErrUnusable, err)
	case ctx.Err() == nil && errors.Is(err, errUnwritten):
		err = waitError(err.Error(), unwrittenBackoff)
	case ctx.Err() == nil && slow(err):
		err = waitError(err.Error(), c.slow.Next())
	}

	return err
}

// holdBack notes when to ask again after err, and returns err.
func (c *Client) holdBack(err error) error {
	if wait, ok := errors.AsType[*throttle.WaitError](err); ok {
		c.gate.BackOff(wait.Wait, err)
	}

	return err
}

// slow reports whether err is of a download that broke off or took too
// long, as on a slow link, not one refused at once, as offline.
func slow(err error) bool { return errors.Is(err, errBroken) || fetch.TimedOut(err) }

// waitError is errBackOff for wait, after why, e.g. "status 429".
func waitError(why string, wait time.Duration) *throttle.WaitError {
	return &throttle.WaitError{Err: fmt.Errorf("%w: %s", errBackOff, why), Wait: wait}
}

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
	err := c.gate.Wait(ctx)
	if err != nil {
		return nil, err
	}

	resp, err := fetch.Get(ctx, c.http, c.base+"/"+country+".zip", c.userAgent, nil)
	if err != nil {
		return nil, err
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
		return "", fmt.Errorf("%w: %w", errUnwritten, err)
	}

	n, err := copyBody(f, resp.Body, c.maxZip+1)

	// A full disk may fail the file's close only.
	closeErr := f.Close()
	if closeErr != nil && err == nil {
		err = fmt.Errorf("%w: %w", errUnwritten, closeErr)
	}

	switch {
	case err != nil:
		return f.Name(), fmt.Errorf("answer: %w", err)
	case n > c.maxZip:
		return f.Name(), fmt.Errorf("answer: %w", fileio.ErrTooBig)
	}

	return f.Name(), nil
}

// copyBody copies up to n bytes of body to w: an error reading body, as
// the answer broke off, is errBroken, one writing to w, e.g. of a full
// disk, errUnwritten, as it isn't the link's.
func copyBody(w io.Writer, body io.Reader, n int64) (int64, error) {
	written, err := io.Copy(unwrittenWriter{w: w}, brokenReader{r: io.LimitReader(body, n)})

	return written, err //nolint:wrapcheck // unwrittenWriter's or brokenReader's
}

// unwrittenWriter is w with its errors errUnwritten.
type unwrittenWriter struct{ w io.Writer }

func (u unwrittenWriter) Write(p []byte) (int, error) {
	n, err := u.w.Write(p)
	if err != nil {
		err = fmt.Errorf("%w: %w", errUnwritten, err)
	}

	return n, err
}

// brokenReader is r with its errors errBroken, but io.EOF, which io.Copy
// takes as the end.
type brokenReader struct{ r io.Reader }

func (b brokenReader) Read(p []byte) (int, error) {
	n, err := b.r.Read(p)
	if err != nil && !errors.Is(err, io.EOF) {
		err = fmt.Errorf("%w: %w", errBroken, err)
	}

	return n, err
}

// statusError is the error of an answer other than 200 OK, as of now:
// ErrNoCountry for 404, a waitError for 429, with its Retry-After, and
// for 403, a refusal.
func statusError(resp *http.Response, now time.Time) error {
	switch resp.StatusCode {
	case http.StatusNotFound:
		return ErrNoCountry
	case http.StatusTooManyRequests:
		return waitError("status 429", throttle.RetryAfter(resp.Header.Get("Retry-After"), now))
	case http.StatusForbidden:
		return waitError("status 403", blockedBackoff)
	default:
		return fmt.Errorf("%w %d", errStatus, resp.StatusCode)
	}
}

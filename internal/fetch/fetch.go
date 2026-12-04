// Package fetch holds what the clients of SimBrief, openAIP, GeoNames and
// GitHub's releases share in asking a server: the HTTP client, the
// redirects it follows, a GET with the app's User-Agent, an error
// answer's body, read up to a bound, and telling a timeout.
package fetch

import (
	"context"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strings"
	"time"
)

const (
	// MaxRedirects bounds the redirects Follow follows.
	MaxRedirects = 5
	// maxErrBody bounds what ErrBody reads.
	maxErrBody = 64 << 10
)

var (
	// ErrOffSite is a redirect that Follow's allowed refused.
	ErrOffSite = errors.New("a redirect elsewhere, not followed")
	// ErrTooManyRedirects is more redirects than Follow follows.
	ErrTooManyRedirects = errors.New("too many redirects")
)

// NewClient returns a client whose requests, their answers included, take
// at most timeout, and that follows redirects as checkRedirect tells. A
// headerTimeout above 0 bounds the wait for an answer, e.g. of a download
// that may take much longer than that.
func NewClient(
	timeout, headerTimeout time.Duration,
	checkRedirect func(*http.Request, []*http.Request) error,
) *http.Client {
	c := &http.Client{Timeout: timeout, CheckRedirect: checkRedirect}

	if t, ok := http.DefaultTransport.(*http.Transport); ok && headerTimeout > 0 {
		t = t.Clone()
		t.ResponseHeaderTimeout = headerTimeout
		c.Transport = t
	}

	return c
}

// Follow is a CheckRedirect that follows a few redirects, to URLs that
// allowed takes only, e.g. Within's.
func Follow(allowed func(*url.URL) bool) func(*http.Request, []*http.Request) error {
	return func(req *http.Request, via []*http.Request) error {
		switch {
		case !allowed(req.URL):
			// Not where to: its URL may hold anything.
			return ErrOffSite
		case len(via) >= MaxRedirects:
			return ErrTooManyRedirects
		}

		return nil
	}
}

// Within takes URLs over HTTPS of domain or its subdomains, e.g. of
// simbrief.com and www.simbrief.com, in any case.
func Within(domain string) func(*url.URL) bool {
	return func(u *url.URL) bool {
		host := strings.ToLower(u.Hostname())

		return u.Scheme == "https" && (host == domain || strings.HasSuffix(host, "."+domain))
	}
}

// NoRedirects is a CheckRedirect that follows no redirect: the redirect
// is the answer.
func NoRedirects(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }

// Get asks c for rawURL, sending userAgent, e.g.
// "SkyDemonConnect/v1.2.0", and header's fields, set as http.Header's Set
// does. Its errors start with "request: ".
func Get(
	ctx context.Context,
	c *http.Client,
	rawURL, userAgent string,
	header map[string]string,
) (*http.Response, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, rawURL, http.NoBody)
	if err != nil {
		return nil, fmt.Errorf("request: %w", err)
	}

	req.Header.Set("User-Agent", userAgent)

	for k, v := range header {
		req.Header.Set(k, v)
	}

	resp, err := c.Do(req)
	if err != nil {
		return nil, fmt.Errorf("request: %w", err)
	}

	return resp, nil
}

// ErrBody is the start of body, of an answer that isn't the one asked
// for, for what it says, e.g. why: as much of it as came, up to 64 KiB.
func ErrBody(body io.Reader) []byte {
	b, _ := io.ReadAll(io.LimitReader(body, maxErrBody))

	return b
}

// TimedOut reports whether err is of a request that timed out: the
// client's timeout, a context's deadline or the network's.
func TimedOut(err error) bool {
	timeout, ok := errors.AsType[interface {
		error
		Timeout() bool
	}](err)

	return ok && timeout.Timeout()
}

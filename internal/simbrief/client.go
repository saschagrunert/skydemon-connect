//go:build !js

package simbrief

import (
	"context"
	"errors"
	"fmt"
	"net"
	"net/http"
	"net/url"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/fetch"
	"github.com/saschagrunert/skydemon-connect/internal/fileio"
	"github.com/saschagrunert/skydemon-connect/internal/throttle"
)

const (
	// timeout bounds a request, its answer included: SimBrief may take a
	// while to put an OFP together.
	timeout = 20 * time.Second
	// allowedDomain is where the fetcher may redirect to: simbrief.com and
	// its subdomains, over HTTPS only.
	allowedDomain = "simbrief.com"
)

var (
	// ErrUnreachable is no answer from SimBrief: no connection, a name
	// that didn't resolve, or a timeout. It wraps the error.
	ErrUnreachable = errors.New("couldn't reach SimBrief")
	errStatus      = errors.New("SimBrief answered with status")
)

// Client fetches OFPs from SimBrief.
type Client struct {
	base      string
	userAgent string
	app       string
	http      *http.Client
	maxBody   int64
}

// New returns a client that sends userAgent, e.g.
// "SkyDemonConnect/v1.2.0", and names app, the app and its version, e.g.
// "SkyDemonConnect-1.2.0", in each request's client=, as SimBrief asks.
func New(userAgent, app string) *Client {
	return newClient(defaultBaseURL, userAgent, app, fetch.Within(allowedDomain), MaxAnswer)
}

// newClient is New with SimBrief's fetcher at base, redirects followed
// only to URLs that allowed takes, and an OFP of at most limit bytes.
func newClient(
	base, userAgent, app string,
	allowed func(*url.URL) bool,
	limit int64,
) *Client {
	return &Client{
		base:      base,
		userAgent: userAgent,
		app:       app,
		http:      fetch.NewClient(timeout, 0, fetch.Follow(allowed)),
		maxBody:   limit,
	}
}

// Latest is the latest OFP of u. Its errors never name u: SimBrief's
// refusal is ErrUnknownUser, ErrNoPlan, or ErrRefused with what it says.
func (c *Client) Latest(ctx context.Context, u User) (*Plan, error) {
	b, err := c.latestBody(ctx, u)
	if err != nil {
		return nil, err
	}

	return DecodePlan(b)
}

// LatestAirframe is the aircraft of the latest OFP of u: as Latest, also
// of a plan whose route couldn't be read. Its errors never name u.
func (c *Client) LatestAirframe(ctx context.Context, u User) (*Airframe, error) {
	b, err := c.latestBody(ctx, u)
	if err != nil {
		return nil, err
	}

	return DecodeAirframe(b)
}

// latestBody is SimBrief's answer of the latest OFP of u, as Latest
// fetches it: SimBrief's refusal with another status than 200 is an
// error, one with 200 is left to the decoding.
func (c *Client) latestBody(ctx context.Context, u User) ([]byte, error) {
	resp, err := fetch.Get(ctx, c.http, fetchURL(c.base, u, c.app), c.userAgent,
		map[string]string{"Accept": "application/json"})
	if err != nil {
		return nil, reached(unnamed(err))
	}

	defer func() { _ = resp.Body.Close() }()

	if resp.StatusCode != http.StatusOK {
		return nil, statusError(resp, time.Now())
	}

	b, err := fileio.ReadAtMost(resp.Body, c.maxBody)
	if err != nil {
		return nil, fmt.Errorf("SimBrief's answer: %w", reached(unnamed(err)))
	}

	return b, nil
}

// HoldError is an answer after which nothing may ask SimBrief by itself
// for For: one that refuses the request, e.g. a 429, for RefusedFor, or
// one with a Retry-After.
type HoldError struct {
	Err error
	For time.Duration
}

func (e *HoldError) Error() string { return e.Err.Error() }

func (e *HoldError) Unwrap() error { return e.Err }

// RefusedFor is how long a refusal holds at least.
const RefusedFor = time.Hour

// statusError is the error of resp, come at now with another status than
// 200, with which SimBrief may say why too.
func statusError(resp *http.Response, now time.Time) error {
	err := fmt.Errorf("%w %d", errStatus, resp.StatusCode)
	if message, ok := refusal(fetch.ErrBody(resp.Body)); ok && message != "" {
		err = refusedError(message)
	}

	var hold time.Duration

	switch resp.StatusCode {
	case http.StatusUnauthorized, http.StatusForbidden, http.StatusTooManyRequests:
		hold = RefusedFor
	}

	if after := resp.Header.Get("Retry-After"); after != "" {
		hold = max(hold, throttle.RetryAfter(after, now))
	}

	if hold == 0 {
		return err
	}

	return &HoldError{Err: err, For: hold}
}

// reached is err, an error of asking SimBrief, as ErrUnreachable where it
// is the network's: a net.Error, as a refused connection, a name that
// didn't resolve or the client's timeout are, or the context's deadline.
func reached(err error) error {
	_, isNet := errors.AsType[net.Error](err)
	if isNet || errors.Is(err, context.DeadlineExceeded) {
		return fmt.Errorf("%w: %w", ErrUnreachable, err)
	}

	return err
}

// unnamed is err without the URL a *url.Error has, which names the
// user, and what wraps it, e.g. fetch.Get's "request: ".
func unnamed(err error) error {
	if urlErr, ok := errors.AsType[*url.Error](err); ok {
		return urlErr.Err
	}

	return err
}

// Package throttle holds what the clients of openAIP and GeoNames share
// in asking a server sparingly, and their namers in trying again: a gate
// that spaces requests and holds them back after the server asked to
// wait, a Retry-After's wait, when to try a naming again, and logging
// an error that comes again and again once.
package throttle

import (
	"context"
	"fmt"
	"net/http"
	"slices"
	"strconv"
	"strings"
	"sync"
	"time"
)

const (
	// RateBackoff follows a 429 without a Retry-After.
	RateBackoff = 15 * time.Minute
	// MaxRetryAfter bounds a Retry-After.
	MaxRetryAfter = 24 * time.Hour
	// RetryLater is when to try a naming again after an error without a
	// back-off, e.g. offline.
	RetryLater = 5 * time.Minute
	// MinRetry is the least wait before trying a naming again, also
	// after a back-off of a second.
	MinRetry = time.Minute
)

// Gate spaces the requests to a server and holds them back for a while
// after it asked to wait.
type Gate struct {
	gap time.Duration
	// now and sleep are time.Now and Sleep, a test's fakes.
	now   func() time.Time
	sleep func(context.Context, time.Duration) error

	mu sync.Mutex
	// last is when the last request was sent.
	last time.Time
	// until is when the back-off after err ends.
	until time.Time
	err   error
}

// NewGate returns a gate that spaces requests by gap, by the clock of
// now and sleep: time.Now and Sleep, or a test's fakes.
func NewGate(
	gap time.Duration,
	now func() time.Time,
	sleep func(context.Context, time.Duration) error,
) *Gate {
	return &Gate{
		gap: gap, now: now, sleep: sleep,
		mu: sync.Mutex{}, last: time.Time{}, until: time.Time{}, err: nil,
	}
}

// Wait waits until gap has passed since the last request, or ctx is
// done, and then notes a request as sent. It is for one request at a
// time: the clients send them so.
func (g *Gate) Wait(ctx context.Context) error {
	g.mu.Lock()
	wait := g.gap - g.now().Sub(g.last)
	first := g.last.IsZero()
	g.mu.Unlock()

	if !first && wait > 0 {
		err := g.sleep(ctx, wait)
		if err != nil {
			return err
		}
	}

	g.mu.Lock()
	g.last = g.now()
	g.mu.Unlock()

	return nil
}

// BackOff holds the requests back for d after err, which Err returns
// meanwhile.
func (g *Gate) BackOff(d time.Duration, err error) {
	g.mu.Lock()
	defer g.mu.Unlock()

	g.until, g.err = g.now().Add(d), err
}

// Err is the error the requests are held back after, nil when they
// aren't.
func (g *Gate) Err() error {
	g.mu.Lock()
	defer g.mu.Unlock()

	if g.now().Before(g.until) {
		return g.err
	}

	return nil
}

// Backoff is how long the requests are held back, 0 when they aren't.
func (g *Gate) Backoff() time.Duration {
	g.mu.Lock()
	defer g.mu.Unlock()

	return max(g.until.Sub(g.now()), 0)
}

// Sleep sleeps for d, or until ctx is done.
func Sleep(ctx context.Context, d time.Duration) error {
	t := time.NewTimer(d)
	defer t.Stop()

	select {
	case <-ctx.Done():
		return fmt.Errorf("waiting: %w", ctx.Err())
	case <-t.C:
		return nil
	}
}

// RetryAfter is how long a Retry-After says to wait, as of now:
// RateBackoff without one, at least a second, at most MaxRetryAfter.
func RetryAfter(v string, now time.Time) time.Duration {
	d := RateBackoff

	secs, err := strconv.Atoi(strings.TrimSpace(v))
	if err == nil {
		// Bounded first: a huge number would overflow a Duration.
		d = time.Duration(min(secs, int(MaxRetryAfter/time.Second))) * time.Second
	} else if at, err := http.ParseTime(v); err == nil { //nolint:noinlineerr // the else's
		d = at.Sub(now)
	}

	return min(max(d, time.Second), MaxRetryAfter)
}

// Retry is when to try a naming that failed again: after backoff, the
// client's, else after RetryLater, and after MinRetry at least.
func Retry(backoff time.Duration) time.Duration {
	if backoff <= 0 {
		backoff = RetryLater
	}

	return max(backoff, MinRetry)
}

// AppendNew is errs with err, unless one of errs says the same.
func AppendNew(errs []error, err error) []error {
	if slices.ContainsFunc(errs, func(e error) bool { return e.Error() == err.Error() }) {
		return errs
	}

	return append(errs, err)
}

// Changes tells a text, e.g. of a naming's error, from the last one, so
// that one that comes again and again is logged once. Its zero value is
// ready, with "" as the last.
type Changes struct {
	mu   sync.Mutex
	last string
}

// Changed notes text as the last, and reports whether it is another than
// before.
func (c *Changes) Changed(text string) bool {
	c.mu.Lock()
	defer c.mu.Unlock()

	changed := text != c.last
	c.last = text

	return changed
}

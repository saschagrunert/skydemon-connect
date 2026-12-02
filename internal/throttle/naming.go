package throttle

import (
	"context"
	"errors"
	"strings"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/fetch"
	"github.com/saschagrunert/skydemon-connect/internal/report"
)

// Fetches are how a namer fetches the lists of a route's countries, of
// keys K, one after the other: openAIP's items of an endpoint, or
// GeoNames' places.
type Fetches[K any] struct {
	// Fetch fetches key's list with ctx, or keeps it if offline, and
	// reports whether it sent a request: an error is the request's.
	Fetch func(ctx context.Context, key K, offline bool) (bool, error)
	// Stops reports whether err stops the fetches left, e.g. a back-off.
	Stops func(err error) bool
	// MaxTimeouts is how many requests in a row may time out before the
	// fetches left stop, 0 for any number.
	MaxTimeouts int
}

// All fetches keys with app until ctx is done, one stops the fetches,
// see Stops, or MaxTimeouts requests in a row timed out: those left are
// kept, offline. It returns the fetches' errors, each once, joined. One
// key failing otherwise doesn't keep the others from being fetched.
func (f Fetches[K]) All(app, ctx context.Context, keys []K) error {
	var (
		failed   []error
		stopped  bool
		timeouts int
	)

	for _, key := range keys {
		asked, err := f.Fetch(app, key, stopped || ctx.Err() != nil)

		// Only requests count: a key kept in between, e.g. a country along
		// a border, doesn't keep a link that hangs from stopping them.
		switch {
		case !asked:
		case fetch.TimedOut(err):
			timeouts++
		default:
			timeouts = 0
		}

		if err == nil {
			continue
		}

		failed = report.AppendNew(failed, err)
		stopped = stopped || f.Stops(err) || f.MaxTimeouts > 0 && timeouts >= f.MaxTimeouts
	}

	return errors.Join(failed...)
}

// Retries are how a namer tells of its fetches' errors, and when it
// tries them again.
type Retries struct {
	// Backoff is the client's: how long it asks nothing more, 0 when it
	// asks.
	Backoff func() time.Duration
	// LastErr is the last error told, "" for none.
	LastErr *report.Changes
	// Tell logs text, an error other than the last, and that the naming
	// is tried again in retry.
	Tell func(text string, retry time.Duration)
}

// After is how long to wait before naming again after the fetches of
// app and ctx, which failed, nil for none, and some of which are held
// back for heldBack, 0 for none: with ctx or app done 0, else the
// sooner of heldBack and, after failed, Retry's of the back-off. Tried
// again and again, e.g. with a key refused for good, failed is told
// only when it is another error than the last.
func (r Retries) After(
	app, ctx context.Context,
	failed error,
	heldBack time.Duration,
) time.Duration {
	if failed == nil {
		r.LastErr.Changed("")
	}

	// Stopping, there is no one to tell, nor a reason to try again.
	if ctx.Err() != nil || app.Err() != nil {
		return 0
	}

	if failed == nil {
		return heldBack
	}

	retry := Sooner(heldBack, Retry(r.Backoff()))

	text := strings.ReplaceAll(failed.Error(), "\n", "; ")
	if r.LastErr.Changed(text) {
		r.Tell(text, retry)
	}

	return retry
}

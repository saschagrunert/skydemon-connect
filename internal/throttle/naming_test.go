package throttle_test

import (
	"context"
	"errors"
	"fmt"
	"slices"
	"testing"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/report"
	"github.com/saschagrunert/skydemon-connect/internal/throttle"
)

var (
	errStop  = errors.New("status 403")
	errOther = errors.New("status 400")
)

// timeout is a request's own timeout.
type timeout struct{}

func (timeout) Error() string { return "request timed out" }
func (timeout) Timeout() bool { return true }

// A key failing doesn't keep the others from being fetched, but one that
// stops them, or timeouts in a row, keep the rest offline; each error is
// told once.
func TestFetchesAll(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		name        string
		errs        map[string]error
		kept        []string
		maxTimeouts int
		asked       []string
		want        []error
	}{
		{name: "none", asked: []string{"a", "b", "c", "d"}},
		{
			name:  "one fails",
			errs:  map[string]error{"a": errOther, "c": errOther},
			asked: []string{"a", "b", "c", "d"},
			want:  []error{errOther},
		},
		{
			name:  "one stops",
			errs:  map[string]error{"b": errStop},
			asked: []string{"a", "b"},
			want:  []error{errStop},
		},
		{
			name:        "timeouts in a row",
			errs:        map[string]error{"a": timeout{}, "b": timeout{}},
			maxTimeouts: 2,
			asked:       []string{"a", "b"},
			want:        []error{timeout{}},
		},
		{
			name:        "a timeout between",
			errs:        map[string]error{"a": timeout{}, "c": timeout{}},
			maxTimeouts: 2,
			asked:       []string{"a", "b", "c", "d"},
			want:        []error{timeout{}},
		},
		{
			name:        "a key kept between",
			errs:        map[string]error{"a": timeout{}, "c": timeout{}},
			kept:        []string{"b"},
			maxTimeouts: 2,
			asked:       []string{"a", "c"},
			want:        []error{timeout{}},
		},
		{
			name:  "timeouts not counted",
			errs:  map[string]error{"a": timeout{}, "b": timeout{}, "c": timeout{}},
			asked: []string{"a", "b", "c", "d"},
			want:  []error{timeout{}},
		},
	} {
		var asked []string

		fetches := throttle.Fetches[string]{
			Fetch: func(_ context.Context, key string, offline bool) (bool, error) {
				if offline || slices.Contains(tc.kept, key) {
					return false, nil
				}

				asked = append(asked, key)

				return true, tc.errs[key]
			},
			Stops:       func(err error) bool { return errors.Is(err, errStop) },
			MaxTimeouts: tc.maxTimeouts,
		}

		err := fetches.All(t.Context(), t.Context(), []string{"a", "b", "c", "d"})
		if !slices.Equal(asked, tc.asked) ||
			fmt.Sprint(err) != fmt.Sprint(errors.Join(tc.want...)) {
			t.Errorf("%s: asked %v, error %v", tc.name, asked, err)
		}
	}
}

// With ctx done, the keys left are kept, offline.
func TestFetchesAllCtxDone(t *testing.T) {
	t.Parallel()

	ctx, cancel := context.WithCancel(t.Context())

	var asked []string

	fetches := throttle.Fetches[string]{
		Fetch: func(_ context.Context, key string, offline bool) (bool, error) {
			if offline {
				return false, nil
			}

			asked = append(asked, key)

			cancel()

			return true, nil
		},
		Stops:       func(error) bool { return false },
		MaxTimeouts: 0,
	}

	err := fetches.All(t.Context(), ctx, []string{"a", "b"})
	if err != nil || !slices.Equal(asked, []string{"a"}) {
		t.Errorf("asked %v, error %v", asked, err)
	}
}

// After a failure the wait is the sooner of the one held back and
// Retry's of the back-off, and an error is told only when it is new;
// without, it is the one held back, and the error is forgotten; with ctx
// done, it is 0, and nothing is told.
func TestRetriesAfter(t *testing.T) {
	t.Parallel()

	var (
		lastErr report.Changes
		told    []string
	)

	retries := throttle.Retries{
		Backoff: func() time.Duration { return time.Hour },
		LastErr: &lastErr,
		Tell:    func(text string, _ time.Duration) { told = append(told, text) },
	}

	done, cancel := context.WithCancel(t.Context())
	cancel()

	app := t.Context()
	twoLines := errors.Join(errOther, errStop)

	for _, tc := range []struct {
		ctx      context.Context //nolint:containedctx // a case's
		failed   error
		heldBack time.Duration
		want     time.Duration
		told     []string
	}{
		{t.Context(), errOther, 0, time.Hour, []string{"status 400"}},
		{t.Context(), errOther, time.Minute, time.Minute, []string{"status 400"}},
		{t.Context(), nil, 2 * time.Minute, 2 * time.Minute, []string{"status 400"}},
		{t.Context(), errOther, 0, time.Hour, []string{"status 400", "status 400"}},
		{done, twoLines, 0, 0, []string{"status 400", "status 400"}},
		{
			t.Context(), twoLines, 0, time.Hour,
			[]string{"status 400", "status 400", "status 400; status 403"},
		},
	} {
		got := retries.After(app, tc.ctx, tc.failed, tc.heldBack)
		if got != tc.want || !slices.Equal(told, tc.told) {
			t.Errorf("%v, %s: %s, told %q", tc.failed, tc.heldBack, got, told)
		}
	}
}

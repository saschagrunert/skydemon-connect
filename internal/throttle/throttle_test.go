package throttle_test

import (
	"context"
	"errors"
	"net/http"
	"sync"
	"testing"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/throttle"
)

// clock is a test's time, which sleeping moves on.
type clock struct {
	mu     sync.Mutex
	t      time.Time
	slept  []time.Duration
	failed error
}

func (c *clock) now() time.Time {
	c.mu.Lock()
	defer c.mu.Unlock()

	return c.t
}

func (c *clock) sleep(_ context.Context, d time.Duration) error {
	c.mu.Lock()
	defer c.mu.Unlock()

	if c.failed != nil {
		return c.failed
	}

	c.slept = append(c.slept, d)
	c.t = c.t.Add(d)

	return nil
}

func (c *clock) add(d time.Duration) {
	c.mu.Lock()
	defer c.mu.Unlock()

	c.t = c.t.Add(d)
}

var errTest = errors.New("status 429")

// Requests are a gap apart, the first at once; a back-off holds them
// back, with its error, until it ends.
func TestGate(t *testing.T) {
	t.Parallel()

	clk := &clock{t: time.Date(2026, 11, 1, 12, 0, 0, 0, time.UTC)}
	gate := throttle.NewGate(time.Second, clk.now, clk.sleep)

	for range 2 {
		err := gate.Wait(t.Context())
		if err != nil {
			t.Fatal(err)
		}
	}

	clk.add(300 * time.Millisecond)

	err := gate.Wait(t.Context())
	if err != nil || len(clk.slept) != 2 || clk.slept[0] != time.Second ||
		clk.slept[1] != 700*time.Millisecond {
		t.Errorf("slept %v, %v", clk.slept, err)
	}

	// Long after the last, at once.
	clk.add(time.Hour)

	err = gate.Wait(t.Context())
	if err != nil || len(clk.slept) != 2 {
		t.Errorf("slept %v, %v", clk.slept, err)
	}

	if gate.Err() != nil || gate.Remaining() != 0 {
		t.Errorf("backing off: %v, %s", gate.Err(), gate.Remaining())
	}

	gate.BackOff(time.Hour, errTest)
	clk.add(time.Minute)

	if !errors.Is(gate.Err(), errTest) || gate.Remaining() != 59*time.Minute {
		t.Errorf("not backing off: %v, %s", gate.Err(), gate.Remaining())
	}

	clk.add(time.Hour)

	if gate.Err() != nil || gate.Remaining() != 0 {
		t.Errorf("still backing off: %v, %s", gate.Err(), gate.Remaining())
	}

	// A wait cut short is the error.
	err = gate.Wait(t.Context())
	if err != nil {
		t.Fatal(err)
	}

	clk.failed = context.Canceled

	err = gate.Wait(t.Context())
	if !errors.Is(err, context.Canceled) {
		t.Errorf("cut short: %v", err)
	}
}

// Sleep sleeps, or stops with its context.
func TestSleep(t *testing.T) {
	t.Parallel()

	err := throttle.Sleep(t.Context(), time.Millisecond)
	if err != nil {
		t.Error(err)
	}

	ctx, cancel := context.WithCancel(t.Context())
	cancel()

	err = throttle.Sleep(ctx, time.Hour)
	if !errors.Is(err, context.Canceled) {
		t.Errorf("canceled: %v", err)
	}
}

// Retry-After in seconds or as a date, between a second and a day; without
// one, or one that isn't, RateBackoff.
func TestRetryAfter(t *testing.T) {
	t.Parallel()

	now := time.Date(2026, 11, 1, 12, 0, 0, 0, time.UTC)

	for _, tc := range []struct {
		value string
		want  time.Duration
	}{
		{"120", 2 * time.Minute},
		{" 5 ", 5 * time.Second},
		{"0", time.Second},
		{"-5", time.Second},
		{"9300000000", throttle.MaxRetryAfter},
		{"9223372036854775807", throttle.MaxRetryAfter},
		{now.Add(10 * time.Minute).Format(http.TimeFormat), 10 * time.Minute},
		{now.Add(-time.Hour).Format(http.TimeFormat), time.Second},
		{now.Add(1000 * time.Hour).Format(http.TimeFormat), throttle.MaxRetryAfter},
		{"", throttle.RateBackoff},
		{"soon", throttle.RateBackoff},
	} {
		if got := throttle.RetryAfter(tc.value, now); got != tc.want {
			t.Errorf("RetryAfter(%q) = %s, want %s", tc.value, got, tc.want)
		}
	}
}

// A naming is tried again after the back-off, else later, never at once.
func TestRetry(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		backoff, want time.Duration
	}{
		{0, throttle.RetryLater},
		{-time.Second, throttle.RetryLater},
		{time.Second, throttle.MinRetry},
		{time.Hour, time.Hour},
	} {
		if got := throttle.Retry(tc.backoff); got != tc.want {
			t.Errorf("Retry(%s) = %s, want %s", tc.backoff, got, tc.want)
		}
	}
}

// Of two waits the shorter goes, none counting as no wait.
func TestSooner(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		a, b, want time.Duration
	}{
		{0, 0, 0},
		{0, time.Minute, time.Minute},
		{time.Hour, 0, time.Hour},
		{time.Hour, time.Minute, time.Minute},
		{time.Minute, time.Hour, time.Minute},
		{-time.Second, -time.Second, 0},
	} {
		if got := throttle.Sooner(tc.a, tc.b); got != tc.want {
			t.Errorf("Sooner(%s, %s) = %s, want %s", tc.a, tc.b, got, tc.want)
		}
	}
}

// A WaitError says why and how long, and is its error.
func TestWaitError(t *testing.T) {
	t.Parallel()

	var err error = &throttle.WaitError{Err: errTest, Wait: 90*time.Second + time.Millisecond}
	if err.Error() != "status 429; waiting 1m30s" || !errors.Is(err, errTest) {
		t.Errorf("%v", err)
	}
}

package throttle_test

import (
	"context"
	"errors"
	"net/http"
	"os"
	"path/filepath"
	"strings"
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

var (
	errTest = errors.New("status 429")
	errSame = errors.New("status 429")
)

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

	if gate.Err() != nil || gate.Backoff() != 0 {
		t.Errorf("backing off: %v, %s", gate.Err(), gate.Backoff())
	}

	gate.BackOff(time.Hour, errTest)
	clk.add(time.Minute)

	if !errors.Is(gate.Err(), errTest) || gate.Backoff() != 59*time.Minute {
		t.Errorf("not backing off: %v, %s", gate.Err(), gate.Backoff())
	}

	clk.add(time.Hour)

	if gate.Err() != nil || gate.Backoff() != 0 {
		t.Errorf("still backing off: %v, %s", gate.Err(), gate.Backoff())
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

// An error that says the same as one before isn't added again.
func TestAppendNew(t *testing.T) {
	t.Parallel()

	var errs []error
	for _, err := range []error{errTest, errSame, context.Canceled} {
		errs = throttle.AppendNew(errs, err)
	}

	if len(errs) != 2 || !errors.Is(errs[0], errTest) || !errors.Is(errs[1], context.Canceled) {
		t.Errorf("%v", errs)
	}
}

// A text is another than the last only when it differs.
func TestChanges(t *testing.T) {
	t.Parallel()

	var c throttle.Changes

	for _, tc := range []struct {
		text string
		want bool
	}{
		{"", false},
		{"offline", true},
		{"offline", false},
		{"refused", true},
		{"", true},
	} {
		if got := c.Changed(tc.text); got != tc.want {
			t.Errorf("%q: %v", tc.text, got)
		}
	}
}

// Fresh is younger than its time, and not ahead of now.
func TestFresh(t *testing.T) {
	t.Parallel()

	now := time.Date(2026, 11, 1, 12, 0, 0, 0, time.UTC)

	for _, tc := range []struct {
		age  time.Duration
		want bool
	}{
		{0, true},
		{time.Hour, true},
		{24 * time.Hour, false},
		{-time.Second, false},
		{-365 * 24 * time.Hour, false},
	} {
		if got := throttle.Fresh(now.Add(-tc.age), now, 24*time.Hour); got != tc.want {
			t.Errorf("%s old: %v", tc.age, got)
		}
	}
}

// PruneDir deletes the files it is told to keep for less than their age,
// and those it is told to keep for 0, also dated ahead, but not others,
// nor folders, nor files dated ahead, as by a clock that is behind.
func TestPruneDir(t *testing.T) {
	t.Parallel()

	now := time.Now()
	dir := t.TempDir()

	for name, age := range map[string]time.Duration{
		"old.keep":    3 * time.Hour,
		"new.keep":    time.Hour,
		"ahead.keep":  -time.Hour,
		"future.keep": -48 * time.Hour,
		"old.other":   1000 * time.Hour,
		"new.never":   0,
		"ahead.never": -time.Hour,
	} {
		path := filepath.Join(dir, name)

		err := os.WriteFile(path, nil, 0o600)
		if err == nil {
			err = os.Chtimes(path, now.Add(-age), now.Add(-age))
		}

		if err != nil {
			t.Fatal(err)
		}
	}

	err := os.Mkdir(filepath.Join(dir, "old.keep.d"), 0o700)
	if err != nil {
		t.Fatal(err)
	}

	keepFor := func(name string) (time.Duration, bool) {
		if strings.HasSuffix(name, ".never") {
			return 0, true
		}

		return 2 * time.Hour, strings.Contains(name, ".keep")
	}

	if n := throttle.PruneDir(dir, now, keepFor); n != 3 {
		t.Errorf("%d pruned", n)
	}

	for name, wantGone := range map[string]bool{
		"old.keep": true, "new.keep": false, "ahead.keep": false, "future.keep": false,
		"old.other": false, "old.keep.d": false, "new.never": true, "ahead.never": true,
	} {
		_, err := os.Stat(filepath.Join(dir, name))
		if gone := os.IsNotExist(err); gone != wantGone {
			t.Errorf("%s: gone %v", name, gone)
		}
	}

	if throttle.PruneDir("", now, keepFor) != 0 ||
		throttle.PruneDir(filepath.Join(dir, "none"), now, keepFor) != 0 {
		t.Error("pruned without a folder")
	}
}

// A file being written of a kept one is named by it, a number and .tmp,
// as fileio.Write names it.
func TestWriting(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		name string
		want bool
	}{
		{"AT.bin.gz.123.tmp", true},
		{"airports_DE.json.gz.456.tmp", false},
		{"AT.bin.gz", false},
		{"AT.bin.gz.tmp1", false},
		{"notes.tmp", false},
		{"AT.bin.gz.123.tmp.x", false},
	} {
		if got := throttle.Writing(tc.name, ".bin.gz"); got != tc.want {
			t.Errorf("%s: %v", tc.name, got)
		}
	}
}

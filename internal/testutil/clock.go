package testutil

import (
	"context"
	"slices"
	"sync"
	"time"
)

// Clock is a test's time, which sleeping moves on, for the now and sleep
// functions of throttle.NewGate and the clients.
type Clock struct {
	mu    sync.Mutex
	t     time.Time
	slept []time.Duration
	err   error
}

// NewClock is a Clock at t.
func NewClock(t time.Time) *Clock { return &Clock{t: t} }

// Now is the clock's time.
func (c *Clock) Now() time.Time {
	c.mu.Lock()
	defer c.mu.Unlock()

	return c.t
}

// Sleep moves the clock on by d, at once, and notes d, see Slept, unless
// Fail made it fail.
func (c *Clock) Sleep(_ context.Context, d time.Duration) error {
	c.mu.Lock()
	defer c.mu.Unlock()

	if c.err != nil {
		return c.err
	}

	c.slept = append(c.slept, d)
	c.t = c.t.Add(d)

	return nil
}

// Add moves the clock on by d, without a sleep.
func (c *Clock) Add(d time.Duration) {
	c.mu.Lock()
	defer c.mu.Unlock()

	c.t = c.t.Add(d)
}

// Slept are the durations slept so far, in order.
func (c *Clock) Slept() []time.Duration {
	c.mu.Lock()
	defer c.mu.Unlock()

	return slices.Clone(c.slept)
}

// Fail makes each Sleep from now on return err without sleeping.
func (c *Clock) Fail(err error) {
	c.mu.Lock()
	defer c.mu.Unlock()

	c.err = err
}

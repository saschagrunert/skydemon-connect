// Package report logs errors that repeat, such as a send failing 30 times a
// second, once when they start or change and once when they stop.
package report

import (
	"fmt"
	"log"
	"sync"
	"time"
)

// Reporter logs the errors of named activities once per change. The zero
// value is not usable; use New or NewSettled. It is safe for concurrent
// use.
type Reporter struct {
	log    *log.Logger
	keys   map[string]*activity
	settle time.Duration
	// queue holds the lines to log, in the order of their changes, until
	// whoever holds logMu writes them.
	queue []string
	mu    sync.Mutex
	// logMu is held while writing the queue, so that the lines go out in
	// order. It is taken only with a line to write, and never waited for:
	// an outcome with nothing to log, e.g. a target that keeps working,
	// isn't held up by a slow write of another's line.
	logMu sync.Mutex
}

// activity is what a Reporter knows about one activity.
type activity struct {
	// errSince is when the current run of errors began, okSince when the
	// current run of successes did; zero while the other kind runs.
	errSince, okSince time.Time
	// err is the error logged while failing.
	err     string
	failing bool
}

// New returns a Reporter that logs to l and counts an activity as failing
// from its first error until its first success.
func New(l *log.Logger) *Reporter { return NewSettled(l, 0) }

// NewSettled returns a Reporter that logs to l and counts an activity as
// failing only once it failed for settle without a success in between,
// and as working again once it succeeded for settle. An activity that
// flaps between both faster than that, e.g. a send failing every other
// time, neither logs nor fails on every flip: it never counts as failing,
// although up to half of its attempts may be lost.
func NewSettled(l *log.Logger, settle time.Duration) *Reporter {
	return &Reporter{log: l, keys: map[string]*activity{}, settle: settle}
}

// Forget drops the state of what, e.g. when it is no longer tried, or is
// judged afresh. A logged failure it drops is logged as "what: reset", so
// that the log doesn't end with an error that is no longer known.
func (r *Reporter) Forget(what string) {
	r.mu.Lock()
	state := r.keys[what]
	delete(r.keys, what)

	failing := state != nil && state.failing
	if failing {
		r.queue = append(r.queue, what+": reset")
	}
	r.mu.Unlock()

	if failing {
		r.flush()
	}
}

// Failing reports whether what counts as failing.
func (r *Reporter) Failing(what string) bool {
	r.mu.Lock()
	defer r.mu.Unlock()

	k := r.keys[what]

	return k != nil && k.failing
}

// Report records the outcome of the latest attempt at what: err, or nil for
// success. It logs "what: err" when what starts failing or fails with
// another error, and "what: working again" when it stops failing.
func (r *Reporter) Report(what string, err error) {
	r.mu.Lock()

	msg := r.recordLocked(what, err)
	if msg != "" {
		r.queue = append(r.queue, msg)
	}
	r.mu.Unlock()

	if msg != "" {
		r.flush()
	}
}

// flush writes the queued lines, unless another goroutine is writing them:
// it then writes those queued meanwhile too, as it looks again after
// letting go of logMu.
func (r *Reporter) flush() {
	for r.logMu.TryLock() {
		r.mu.Lock()
		lines := r.queue
		r.queue = nil
		r.mu.Unlock()

		for _, l := range lines {
			r.log.Print(l)
		}

		r.logMu.Unlock()

		r.mu.Lock()
		done := len(r.queue) == 0
		r.mu.Unlock()

		if done {
			return
		}
	}
}

// recordLocked records the outcome as Report, and returns what to log, ""
// for nothing.
func (r *Reporter) recordLocked(what string, err error) string {
	state := r.keys[what]
	if state == nil {
		if err == nil {
			return ""
		}

		state = &activity{}
		r.keys[what] = state
	}

	now := time.Now()

	if err == nil {
		recovered, done := state.succeeded(now, r.settle)
		if done {
			delete(r.keys, what)
		}

		if recovered {
			return what + ": working again"
		}

		return ""
	}

	if state.failed(now, r.settle, err) {
		return fmt.Sprintf("%s: %v", what, err)
	}

	return ""
}

// succeeded records a success at now. It reports whether that ends a
// failure, and whether the activity is done with, being neither failing nor
// on its way to.
func (k *activity) succeeded(now time.Time, settle time.Duration) (bool, bool) {
	k.errSince = time.Time{}
	if k.okSince.IsZero() {
		k.okSince = now
	}

	settled := now.Sub(k.okSince) >= settle

	return k.failing && settled, !k.failing || settled
}

// failed records err at now and reports whether it is to be logged: what
// starts failing, or fails with another error.
func (k *activity) failed(now time.Time, settle time.Duration, err error) bool {
	k.okSince = time.Time{}
	if k.errSince.IsZero() {
		k.errSince = now
	}

	if (k.failing && k.err == err.Error()) || (!k.failing && now.Sub(k.errSince) < settle) {
		return false
	}

	k.failing, k.err = true, err.Error()

	return true
}

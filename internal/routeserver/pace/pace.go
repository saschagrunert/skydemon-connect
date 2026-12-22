// Package pace spaces what the route server's requests ask for, as any
// MSFS package can send them: an import, a turn of the cockpit set-up's
// switch, an aircraft, SimBrief for its equipment, the sim's METARs or a
// form, and the lines they log.
package pace

import (
	"errors"
	"slices"
	"sync"
	"time"
)

// ErrTooSoon is why Limiter refuses one asked for within its every of
// the last.
var ErrTooSoon = errors.New("asked a moment ago: try again in a few seconds")

// LogEvery is how often a request refused as invalid is logged at most,
// so that many don't fill the log: see Log.
const LogEvery = time.Minute

// Limiter lets something be asked for once per every and perHour times
// an hour at most: an import, a turn of the cockpit set-up's switch, an
// aircraft, SimBrief for its equipment, the sim's METARs, or a FIS. Its
// zero value is ready to use.
type Limiter struct {
	mu sync.Mutex
	// asked is when the last perHour were asked for.
	asked Hourly
}

// Start notes that it is asked for, at the time it returns: ErrTooSoon
// within every of the last, tooMany after perHour in the last hour.
func (l *Limiter) Start(every time.Duration, perHour int, tooMany error) (time.Time, error) {
	l.mu.Lock()
	defer l.mu.Unlock()

	now := time.Now()
	l.asked.Trim(now)

	switch {
	case len(l.asked) > 0 && now.Sub(l.asked[len(l.asked)-1]) < every:
		return time.Time{}, ErrTooSoon
	case len(l.asked) >= perHour:
		return time.Time{}, tooMany
	}

	l.asked = append(l.asked, now)

	return now, nil
}

// Again is when one refused as tooMany may be asked for again, see
// Start: once the oldest was an hour ago, in UTC, rounded up to the
// minute.
func (l *Limiter) Again() time.Time {
	l.mu.Lock()
	defer l.mu.Unlock()

	again := time.Now()
	if len(l.asked) > 0 {
		again = l.asked[0].Add(time.Hour)
	}

	return again.Add(time.Minute - 1).Truncate(time.Minute).UTC()
}

// Undo takes back Start's at, of one refused after all: it counts for
// neither every nor perHour.
func (l *Limiter) Undo(at time.Time) {
	l.mu.Lock()
	defer l.mu.Unlock()

	l.asked = slices.DeleteFunc(l.asked, at.Equal)
}

// Hourly is when something was done in the last hour, oldest first, to
// count it by the hour: see Limiter, and the forms opened for the EFB.
type Hourly []time.Time

// Trim drops those an hour or more before now.
func (h *Hourly) Trim(now time.Time) {
	for len(*h) > 0 && now.Sub((*h)[0]) >= time.Hour {
		*h = (*h)[1:]
	}
}

// Log lets a line of a kind be logged once per LogEvery at most, under a
// lock of its own. Its zero value is ready to use.
type Log struct {
	mu sync.Mutex
	at time.Time
}

// Take reports whether to log a line at now, and notes it if so.
func (p *Log) Take(now time.Time) bool {
	p.mu.Lock()
	defer p.mu.Unlock()

	if !p.at.IsZero() && now.Sub(p.at) < LogEvery {
		return false
	}

	p.at = now

	return true
}

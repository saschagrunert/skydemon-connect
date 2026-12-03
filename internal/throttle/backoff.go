package throttle

import "time"

// backoffGrows is how many times the wait before is each wait of a
// Backoff's.
const backoffGrows = 2

// Backoff is a wait before trying again something that failed, which
// doubles each time it is taken, from Min up to Max, until Reset: what
// keeps failing, e.g. a broken file, is tried less and less often. Its
// zero value but for Min and Max is ready to use.
type Backoff struct {
	Min, Max time.Duration
	// next is the wait Next takes next, 0 for Min.
	next time.Duration
}

// Next is the wait to take now: Min, then twice the one before, up to
// Max.
func (b *Backoff) Next() time.Duration {
	d := min(max(b.next, b.Min), b.Max)
	b.next = min(backoffGrows*d, b.Max)

	return d
}

// Reset makes the next wait Min again, once what failed worked.
func (b *Backoff) Reset() { b.next = 0 }

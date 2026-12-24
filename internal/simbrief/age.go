package simbrief

import "time"

// StaleAfter is how old a plan is taken for another day's, see Plan.Stale:
// older than a flight planned for the same day. A plan made longer ago, but
// within maxPlannedAhead, whose off-block time is ahead within
// maxPlannedAhead, or passed within departedFor, e.g. planned the evening
// before, isn't.
const (
	StaleAfter      = 12 * time.Hour
	maxPlannedAhead = 36 * time.Hour
	departedFor     = 2 * time.Hour
)

// ClockSkew is how far SimBrief's clock may be off the device's: added to
// how far ahead or back a plan's times count.
const ClockSkew = 5 * time.Minute

// Stale reports whether p was made more than StaleAfter before now and is
// likely not the one flown: not one planned ahead, see plannedAhead, nor
// one that doesn't say when it was made.
func (p *Plan) Stale(now time.Time) bool {
	return !p.Generated.IsZero() && now.Sub(p.Generated) > StaleAfter && !p.plannedAhead(now)
}

// plannedAhead reports whether p, made more than StaleAfter before now, is
// all the same likely the one flown, as planned ahead, e.g. the evening
// before: made within maxPlannedAhead, and its off-block time, see
// departsSoon, still ahead, or passed within departedFor. ClockSkew is
// added to both.
func (p *Plan) plannedAhead(now time.Time) bool {
	return now.Sub(p.Generated) <= maxPlannedAhead+ClockSkew && p.departsSoon(now)
}

// departsSoon reports whether p's off-block time, see Departure, is ahead
// of now within maxPlannedAhead, or passed within departedFor, each and
// ClockSkew: not without one.
func (p *Plan) departsSoon(now time.Time) bool {
	since := now.Sub(p.Departure)

	return !p.Departure.IsZero() && since <= departedFor+ClockSkew &&
		-since <= maxPlannedAhead+ClockSkew
}

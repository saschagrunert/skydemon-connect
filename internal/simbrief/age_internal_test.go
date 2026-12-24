package simbrief

import (
	"testing"
	"time"
)

// A plan more than 12 hours old is planned ahead, made within 36 hours,
// its off-block time ahead within 36 hours, or passed within 2, each 5
// minutes more, as SimBrief's clock may be off the device's. One that
// doesn't say when it was made isn't told of.
func TestStale(t *testing.T) {
	t.Parallel()

	now := time.Date(2026, time.June, 20, 14, 0, 0, 0, time.UTC)

	for _, tc := range []struct {
		made, off time.Duration
		stale     bool
	}{
		{StaleAfter, -9 * time.Hour, false},
		{StaleAfter + time.Second, -9 * time.Hour, true},
		{maxPlannedAhead + ClockSkew - time.Second, time.Hour, false},
		{maxPlannedAhead + ClockSkew + time.Second, time.Hour, true},
		{13 * time.Hour, -departedFor - ClockSkew + time.Second, false},
		{13 * time.Hour, -departedFor - ClockSkew - time.Second, true},
		{13 * time.Hour, maxPlannedAhead + ClockSkew - time.Second, false},
		{13 * time.Hour, maxPlannedAhead + ClockSkew + time.Second, true},
	} {
		p := Plan{Generated: now.Add(-tc.made), Departure: now.Add(tc.off)}
		if got := p.Stale(now); got != tc.stale {
			t.Errorf("made %v ago, off blocks in %v: %v", tc.made, tc.off, got)
		}
	}

	p := Plan{Generated: now.Add(-13 * time.Hour)}
	if !p.Stale(now) {
		t.Error("planned ahead without an off-block time")
	}

	p = Plan{Departure: now.Add(-24 * time.Hour)}
	if p.Stale(now) {
		t.Error("stale without the time it was made")
	}
}

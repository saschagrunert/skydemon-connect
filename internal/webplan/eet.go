package webplan

import (
	"slices"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/flightplan"
	"github.com/saschagrunert/skydemon-connect/internal/forms"
	"github.com/saschagrunert/skydemon-connect/internal/route"
)

// EET is how long r takes from the takeoff on, for VATSIM's form, see
// forms.Plan: counted as the page's flights are, by r's own aircraft and
// altitudes, but between fields at sea level, as their elevations aren't
// known where the form is filled in. At least a minute, and 0 without a
// cruise profile or a leg.
func EET(r *flightplan.Route) time.Duration {
	if r.Performance == nil || len(r.Points) < minPoints {
		return 0
	}

	// startOf wants a speed and a burn at each of the cruise's levels: one
	// without a speed is left out, and the time doesn't depend on the burn.
	perf := r.Performance.Performance
	perf.Entries = slices.DeleteFunc(slices.Clone(perf.Entries),
		func(e route.CruiseEntry) bool { return e.Kt < leastKt })

	for i := range perf.Entries {
		perf.Entries[i].Burn = 1
	}

	own := &planned{Route: r}
	levels, _ := legLevels(&flight{}, own)

	legs := own.legs(levels)

	s, err := startOf(legs, 0, 0, &perf)
	if err != nil {
		return 0
	}

	f := s.fly(legs, nil)

	return max(time.Minute, forms.InHours(f.end().Min/minutesPerHour))
}

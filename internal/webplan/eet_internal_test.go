package webplan

import (
	"slices"
	"testing"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/flightplan"
	"github.com/saschagrunert/skydemon-connect/internal/route"
)

// The time of VATSIM's form has the climb and the descent in it, as far as
// there are figures of them, and needs nothing but a cruise's speed.
func TestEET(t *testing.T) {
	t.Parallel()

	const byStart = false

	two := []leg{{30, 2500, byStart}, {30, 4500, byStart}}

	for _, tc := range []struct {
		name   string
		legs   []leg
		change func(p *route.Performance)
		want   time.Duration
	}{
		{"in cruise", two, withoutChanges, 36 * time.Minute},
		{"with climb and descent", two, func(*route.Performance) {}, 39 * time.Minute},
		{
			"without a burn", two,
			func(p *route.Performance) { p.Entries[0].Burn = 0 },
			39 * time.Minute,
		},
		{
			"without the speed at a level", two,
			func(p *route.Performance) {
				p.Entries = append(p.Entries, route.CruiseEntry{LevelFt: 14000, Kt: 0, Burn: 20})
			},
			39 * time.Minute,
		},
		{
			"without any speed", two,
			func(p *route.Performance) { p.Entries[0].Kt = 0 },
			0,
		},
		{
			"legs without an altitude at the one before",
			[]leg{{30, 0, byStart}, {30, 2500, byStart}, {60, 0, byStart}},
			func(p *route.Performance) {
				withoutChanges(p)

				p.Entries = []route.CruiseEntry{
					{LevelFt: 2500, Kt: 120, Burn: 20}, {LevelFt: 4500, Kt: 60, Burn: 20},
				}
			},
			time.Hour,
		},
		{"no way", []leg{{0, 2500, byStart}}, withoutChanges, time.Minute},
		{
			"slow",
			[]leg{{200, 2500, byStart}},
			func(p *route.Performance) { p.Entries[0].Kt = 1 },
			99*time.Hour + 59*time.Minute,
		},
		{"without a cruise", two, func(p *route.Performance) { p.Entries = nil }, 0},
		{"without a leg", nil, withoutChanges, 0},
	} {
		perf := plainPerf()
		tc.change(perf)

		r := &flightplan.Route{
			LevelFt: 4500, Points: madePoints(tc.legs),
			Performance: &flightplan.Performance{Performance: *perf},
		}
		before := slices.Clone(perf.Entries)

		if got := EET(r); got != tc.want {
			t.Errorf("%s: %v, want %v", tc.name, got, tc.want)
		}

		if !slices.Equal(r.Performance.Entries, before) {
			t.Errorf("%s: the route's cruise is %v", tc.name, r.Performance.Entries)
		}
	}

	if got := EET(&flightplan.Route{Points: madePoints(two)}); got != 0 {
		t.Errorf("without a performance: %v", got)
	}
}

// withoutChanges leaves p no figures of a climb or a descent.
func withoutChanges(p *route.Performance) { p.ClimbFpm, p.DescentFpm = 0, 0 }

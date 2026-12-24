package webplan

import (
	"slices"
	"testing"

	"github.com/saschagrunert/skydemon-connect/internal/flightplan"
)

// A leg without an altitude keeps the one before it, and the first ones have
// the first there is, each in its own unit.
func TestLegLevels(t *testing.T) {
	t.Parallel()

	c := exampleCraft(t, exampleDA40)
	r := madeRoute(c, []leg{{NM: 10}, {NM: 10}, {NM: 10, LevelFt: 6500}, {NM: 10}, {
		NM: 10, LevelFt: 3500,
	}, {NM: 10}}, 60)
	r.Route.Points[3].FlightLevel = true

	f := madeFlight([2]int{197, 384}, []*craft{c}, r)

	levels, units := legLevels(f, r)
	if !slices.Equal(levels, []int{6500, 6500, 6500, 6500, 3500, 3500}) ||
		!slices.Equal(units, []LevelUnit{
			LevelFlightLevel, LevelFlightLevel, LevelFlightLevel, LevelFlightLevel, LevelFeet,
			LevelFeet,
		}) {
		t.Errorf("%v, %v", levels, units)
	}

	// 1,000 ft above the higher field, in half thousands.
	for i := range r.Route.Points {
		r.Route.Points[i] = flightplan.Point{Lat: r.Route.Points[i].Lat, Lon: 8}
	}

	levels, units = legLevels(f, r)
	if slices.Max(levels) != 1500 || slices.Min(levels) != 1500 || units[0] != LevelFeet {
		t.Errorf("without any: %v, %v", levels, units)
	}
}

// The altitudes compared for a plan of several are around the one that half
// of its way is at or below, by the lengths of its legs, not their number.
func TestMiddleLevel(t *testing.T) {
	t.Parallel()

	c := exampleCraft(t, exampleDA40)

	for name, tc := range map[string]struct {
		legs []leg
		want int
	}{
		"one": {[]leg{{NM: 30, LevelFt: 4500}}, 4500},
		"a long one last": {
			[]leg{{NM: 5, LevelFt: 2500}, {NM: 5, LevelFt: 3500}, {NM: 60, LevelFt: 6500}}, 6500,
		},
		"a long one first": {
			[]leg{{NM: 60, LevelFt: 2500}, {NM: 5, LevelFt: 3500}, {NM: 5, LevelFt: 6500}}, 2500,
		},
		"neither": {
			[]leg{{NM: 20, LevelFt: 6500}, {NM: 15, LevelFt: 2500}, {NM: 15, LevelFt: 3500}}, 3500,
		},
	} {
		r := madeRoute(c, tc.legs, 60)

		if got := madeFlight([2]int{197, 384}, []*craft{c}, r).MiddleFt; got != tc.want {
			t.Errorf("%s: %d, want %d", name, got, tc.want)
		}
	}
}

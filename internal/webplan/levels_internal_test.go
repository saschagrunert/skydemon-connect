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

// The altitudes compared are around the one the first route is planned at: of
// several its own where a leg is at it, else the highest, however long the
// legs are.
func TestPlannedLevel(t *testing.T) {
	t.Parallel()

	c := exampleCraft(t, exampleDA40)
	low, middle := leg{NM: 5, LevelFt: 2500}, leg{NM: 5, LevelFt: 3500}
	high := leg{NM: 5, LevelFt: 6500}

	for name, tc := range map[string]struct {
		own  int
		legs []leg
		want int
	}{
		"one":                      {0, []leg{high}, 6500},
		"another than the route's": {4500, []leg{high}, 6500},
		"several":                  {0, []leg{low, high, middle}, 6500},
		"none at the route's":      {4500, []leg{low, high, middle}, 6500},
		"one at the route's":       {3500, []leg{low, high, middle}, 3500},
		"a longer leg":             {0, []leg{{NM: 60, LevelFt: 2500}, high, middle}, 6500},
	} {
		r := madeRoute(c, tc.legs, 60)
		r.Route.LevelFt = tc.own

		if got := madeFlight([2]int{197, 384}, []*craft{c}, r).PlannedFt; got != tc.want {
			t.Errorf("%s: %d, want %d", name, got, tc.want)
		}
	}
}

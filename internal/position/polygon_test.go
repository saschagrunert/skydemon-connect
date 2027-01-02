package position_test

import (
	"math"
	"slices"
	"testing"

	"github.com/saschagrunert/skydemon-connect/internal/position"
)

func TestInPolygon(t *testing.T) {
	t.Parallel()

	// A square of 1° from 47° N 10° E, closed as GeoJSON closes it, and
	// one left open.
	square := position.Ring{{47, 10}, {47, 11}, {48, 11}, {48, 10}, {47, 10}}
	open := position.Ring{{47, 10}, {47, 11}, {48, 11}, {48, 10}}
	hole := position.Ring{{47.4, 10.4}, {47.4, 10.6}, {47.6, 10.6}, {47.6, 10.4}}
	// A U, open to the north: its middle is out, its arms in.
	u := position.Ring{
		{47, 10},
		{47, 13},
		{48, 13},
		{48, 12},
		{47.5, 12},
		{47.5, 11},
		{48, 11},
		{48, 10},
	}
	// A diamond, whose corners lie on the parallels of the positions
	// tried, where a ray passes through a corner.
	diamond := position.Ring{{47, 10.5}, {47.5, 11}, {48, 10.5}, {47.5, 10}}
	// Over the antimeridian, from 179° E to 179° W.
	pacific := position.Ring{{-18, 179}, {-18, -179}, {-17, -179}, {-17, 179}}

	for _, tc := range []struct {
		name     string
		lat, lon float64
		rings    []position.Ring
		want     bool
	}{
		{"inside", 47.5, 10.5, []position.Ring{square}, true},
		{"open ring", 47.5, 10.5, []position.Ring{open}, true},
		{"north of it", 48.5, 10.5, []position.Ring{square}, false},
		{"east of it", 47.5, 11.5, []position.Ring{square}, false},
		{"west of it", 47.5, 9.5, []position.Ring{square}, false},
		{"on its west edge", 47.5, 10, []position.Ring{square}, true},
		{"on its north edge", 48, 10.5, []position.Ring{square}, true},
		{"a hair beyond its edge", 48.00001, 10.5, []position.Ring{square}, false},
		{"on a corner", 48, 11, []position.Ring{square}, true},
		{"in a hole", 47.5, 10.5, []position.Ring{square, hole}, false},
		{"on a hole's edge", 47.4, 10.5, []position.Ring{square, hole}, true},
		{"beside a hole", 47.2, 10.5, []position.Ring{square, hole}, true},
		{"in the U's gap", 47.75, 11.5, []position.Ring{u}, false},
		{"in the U's arm", 47.75, 12.5, []position.Ring{u}, true},
		{"in the U's base", 47.25, 11.5, []position.Ring{u}, true},
		{"level with a corner, inside", 47.5, 10.5, []position.Ring{diamond}, true},
		{"level with a corner, west", 47.5, 9.5, []position.Ring{diamond}, false},
		{"level with the top corner", 48, 10, []position.Ring{diamond}, false},
		{"in a second part", 47.5, 20.5, []position.Ring{
			square, {{47, 20}, {47, 21}, {48, 21}, {48, 20}},
		}, true},
		{"over the antimeridian, east", -17.5, 179.5, []position.Ring{pacific}, true},
		{"over the antimeridian, west", -17.5, -179.5, []position.Ring{pacific}, true},
		{"beside it", -17.5, 178.5, []position.Ring{pacific}, false},
		// Half the world away from one over the antimeridian.
		{"opposite it", 10, 0, []position.Ring{{{5, 179}, {5, -179}, {15, -179}, {15, 179}}}, false},
		{"in it, from the west", 10, -179.5, []position.Ring{{
			{5, 179},
			{5, -179},
			{15, -179},
			{15, 179},
		}}, true},
		{"a ring of two corners", 47.5, 10.5, []position.Ring{{{47, 10}, {48, 11}}}, false},
		{"no ring", 47.5, 10.5, nil, false},
	} {
		if got := position.InPolygon(tc.lat, tc.lon, tc.rings); got != tc.want {
			t.Errorf("%s: InPolygon(%v, %v) = %v, want %v", tc.name, tc.lat, tc.lon, got, tc.want)
		}
	}
}

func TestEdgeM(t *testing.T) {
	t.Parallel()

	const degM = 111195

	square := position.Ring{{47, 10}, {47, 11}, {48, 11}, {48, 10}}
	hole := position.Ring{{47.4, 10.4}, {47.4, 10.6}, {47.6, 10.6}, {47.6, 10.4}}
	pacific := position.Ring{{-1, 179}, {-1, -179}, {1, -179}, {1, 179}}
	cos := math.Cos(47.5 * math.Pi / 180)

	for _, tc := range []struct {
		name     string
		lat, lon float64
		rings    []position.Ring
		want     float64
	}{
		{"nearest its south", 47.1, 10.5, []position.Ring{square}, 0.1 * degM},
		{"nearest its west", 47.5, 10.1, []position.Ring{square}, 0.1 * degM * cos},
		{"nearest a hole", 47.5, 10.35, []position.Ring{square, hole}, 0.05 * degM * cos},
		{"outside", 47.5, 11.2, []position.Ring{square}, 0.2 * degM * cos},
		{"past its closing edge", 47.5, 9.8, []position.Ring{square}, 0.2 * degM * cos},
		{"over the antimeridian", 0, -179.1, []position.Ring{pacific}, 0.1 * degM},
		{"no ring", 47.5, 10.5, []position.Ring{{{47, 10}, {48, 11}}}, math.Inf(1)},
	} {
		got := position.EdgeM(tc.lat, tc.lon, tc.rings)
		if got != tc.want && math.Abs(got-tc.want) > 0.001*degM {
			t.Errorf("%s: %.0f m, want %.0f", tc.name, got, tc.want)
		}
	}
}

func TestAreaKm2(t *testing.T) {
	t.Parallel()

	// 1° by 1° at the equator: about 111 km by 111 km.
	equator := position.Ring{{0, 0}, {0, 1}, {1, 1}, {1, 0}, {0, 0}}
	if got := position.AreaKm2([]position.Ring{equator}); math.Abs(got-12364) > 100 {
		t.Errorf("AreaKm2 at the equator = %.0f, want about 12364", got)
	}

	// At 60° N, half as wide; the corners' order doesn't matter.
	north := position.Ring{{60, 0}, {61, 0}, {61, 1}, {60, 1}}
	if got := position.AreaKm2([]position.Ring{north}); math.Abs(got-6182) > 100 {
		t.Errorf("AreaKm2 at 60° N = %.0f, want about 6182", got)
	}

	// Over the antimeridian as on either side of it.
	pacific := position.Ring{{-18, 179.5}, {-18, -179.5}, {-17, -179.5}, {-17, 179.5}}
	west := position.Ring{{-18, 178.5}, {-18, 179.5}, {-17, 179.5}, {-17, 178.5}}

	got, want := position.AreaKm2([]position.Ring{pacific}), position.AreaKm2([]position.Ring{west})
	if math.Abs(got-want) > 1 {
		t.Errorf("AreaKm2 over the antimeridian = %.0f, want %.0f", got, want)
	}

	if got := position.AreaKm2([]position.Ring{{{0, 0}, {1, 1}}}); got != 0 {
		t.Errorf("AreaKm2 of a ring of two corners = %v, want 0", got)
	}
}

// A round outline keeps its shape with a few corners, also across the
// antimeridian, and none of those gone is far off it.
func TestThinned(t *testing.T) {
	t.Parallel()

	const (
		corners = 720
		withinM = 200
	)

	for _, east := range []float64{7, 180} {
		ring := make(position.Ring, 0, corners+1)
		for i := range corners + 1 {
			sin, cos := math.Sincos(2 * math.Pi * float64(i%corners) / corners)
			ring = append(ring, [2]float64{50 + 0.2*cos, position.Norm180(east + 0.3*sin)})
		}

		// Whether the last repeats the first or not.
		got, open := ring.Thinned(withinM), ring[:corners].Thinned(withinM)
		if !slices.Equal(got, open) {
			t.Errorf("%v: %d corners, %d of one left open", east, len(got), len(open))
		}

		if len(got) < 20 || len(got) > 60 || got[0] != ring[0] || got[len(got)-1] == ring[0] ||
			ring[corners] != ring[0] {
			t.Errorf("%v: %d corners, %v to %v", east, len(got), got[0], got[len(got)-1])
		}

		for _, corner := range ring {
			if m := position.EdgeM(corner[0], corner[1], []position.Ring{got}); m > withinM {
				t.Errorf("%v: %v is %.0f m off", east, corner, m)
			}
		}
	}

	for name, ring := range map[string]position.Ring{
		"none": nil, "a line": {{50, 7}, {50, 8}}, "there and back": {{50, 7}, {50, 7.5}, {50, 8}},
	} {
		if got := ring.Thinned(withinM); len(got) >= position.MinRing {
			t.Errorf("%s: %v", name, got)
		}
	}
}

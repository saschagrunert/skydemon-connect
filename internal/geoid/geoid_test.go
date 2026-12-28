package geoid_test

import (
	"math"
	"testing"

	"github.com/saschagrunert/skydemon-connect/internal/geoid"
)

// The undulations are EGM96's of its 15 minute grid, to 2 m, as for
// nearly all of the world: at both poles, across the date line, where it is
// lowest and about where highest, and between the table's degrees.
func TestUndulationM(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		name           string
		lat, lon, want float64
	}{
		{"north pole", 90, 0, 13.61},
		{"north pole, from the west", 90, -120, 13.61},
		{"south pole", -90, 0, -29.53},
		{"south pole, from the date line", -90, 180, -29.53},
		{"null island", 0, 0, 17.16},
		{"date line on the equator", 0, 180, 21.15},
		{"date line", 65.25, 180, 4.79},
		{"date line, from the west", 65.25, -180, 4.79},
		{"east of the date line", 65.25, -179.5, 4.61},
		{"west of Greenwich", 51.5, -0.25, 46.09},
		{"Alps", 46.5, 8, 50.68},
		{"Iceland", 64, -21.75, 66.33},
		{"Pacific coast", 48.75, -122.25, -20.05},
		{"Australia", -33.75, 151.25, 22.89},
		{"lowest, south of India", 4.75, 78.75, -106.99},
		{"New Guinea, near the highest", -8, 147, 84.23},
	} {
		if got := geoid.UndulationM(tc.lat, tc.lon); math.Abs(got-tc.want) > 2 {
			t.Errorf("%s: %.2f m at %g/%g, want %.2f", tc.name, got, tc.lat, tc.lon, tc.want)
		}
	}
}

// Between the table's degrees it changes evenly, with no step at a degree,
// at the date line, at Greenwich or at a pole.
func TestUndulationMSteady(t *testing.T) {
	t.Parallel()

	const (
		step = 0.01
		// most is what a step changes at most: no two values next to
		// each other in the table are 30 m apart.
		most = 30 * step
	)

	for lat := -90.0; lat <= 90; lat += 7.5 {
		last := geoid.UndulationM(lat, 180)

		for i := range int(360 / step) {
			got := geoid.UndulationM(lat, -180+float64(i)*step)
			if math.Abs(got-last) > most {
				t.Fatalf("from %.2f to %.2f m at %g/%.2f", last, got, lat, -180+float64(i)*step)
			}

			last = got
		}
	}

	for lon := -180.0; lon <= 180; lon += 7.5 {
		last := geoid.UndulationM(-90, lon)

		for i := range int(180/step) + 1 {
			got := geoid.UndulationM(min(-90+float64(i)*step, 90), lon)
			if math.Abs(got-last) > most {
				t.Fatalf("from %.2f to %.2f m at %.2f/%g", last, got, -90+float64(i)*step, lon)
			}

			last = got
		}
	}
}

// What is no position has none, rather than a panic; the last of each kind
// that is one doesn't panic either.
func TestUndulationMNoPosition(t *testing.T) {
	t.Parallel()

	nan, inf := math.NaN(), math.Inf(1)
	for _, pos := range [][2]float64{
		{nan, 0},
		{0, nan},
		{nan, nan},
		{inf, 0},
		{-inf, 0},
		{0, inf},
		{0, -inf},
		{90.001, 0},
		{-90.001, 0},
		{0, 180.001},
		{0, -180.001},
		{1e300, 1e300},
	} {
		if got := geoid.UndulationM(pos[0], pos[1]); got != 0 {
			t.Errorf("%g m at %g/%g, want 0", got, pos[0], pos[1])
		}
	}

	for _, lat := range []float64{-90, math.Nextafter(-90, 0), math.Nextafter(90, 0), 90} {
		for _, lon := range []float64{
			-180, math.Nextafter(-180, 0), -math.SmallestNonzeroFloat64, -1e-15,
			math.Nextafter(180, 0), 180,
		} {
			if got := geoid.UndulationM(lat, lon); got == 0 || math.Abs(got) > 110 {
				t.Errorf("%g m at %g/%g", got, lat, lon)
			}
		}
	}
}

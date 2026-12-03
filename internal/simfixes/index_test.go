package simfixes_test

import (
	"fmt"
	"math/rand/v2"
	"testing"

	"github.com/saschagrunert/skydemon-connect/internal/position"
	"github.com/saschagrunert/skydemon-connect/internal/simfixes"
)

// fix is a made-up fix, failing the test unless it is one.
func fix(tb testing.TB, kind simfixes.Kind, ident string, lat, lon float64) simfixes.Fix {
	tb.Helper()

	f, ok := simfixes.New(kind, ident, "XX", lat, lon)
	if !ok {
		tb.Fatalf("no fix %s %v %v", ident, lat, lon)
	}

	return f
}

// randomFixes are n waypoints all over the globe, more near the poles and
// 180°, where the bands and longitudes wrap, named by their index.
func randomFixes(tb testing.TB, r *rand.Rand, n int) []simfixes.Fix {
	tb.Helper()

	fixes := make([]simfixes.Fix, 0, n)

	for i := range n {
		lat, lon := r.Float64()*180-90, r.Float64()*360-180

		switch i % 4 {
		case 1:
			lat = 89.9 * (1 - r.Float64()*0.01)
		case 2:
			lon = 179.99 + r.Float64()*0.01
			if i%8 == 6 {
				lon = -lon
			}
		case 3:
			lat = 50 + r.Float64()*0.2
		}

		fixes = append(fixes, fix(tb, simfixes.Waypoint, fmt.Sprintf("W%d", i%10000), lat, lon))
	}

	return fixes
}

// The index finds the nearest fix within a radius as looking at each
// does, also across 180° and near the poles.
func TestIndexNearest(t *testing.T) {
	t.Parallel()

	r := rand.New(rand.NewPCG(1, 2)) //nolint:gosec // test positions, not secrets
	fixes := randomFixes(t, r, 20000)
	all := append([]simfixes.Fix(nil), fixes...)
	x := simfixes.NewIndex(fixes)

	if x.Len() != len(all) {
		t.Fatalf("%d fixes, want %d", x.Len(), len(all))
	}

	for i := range 500 {
		lat, lon := r.Float64()*180-90, r.Float64()*360-180

		switch i % 4 {
		case 1:
			lat = 89.95
		case 2:
			lon = -179.995
			if i%8 == 6 {
				lon = -lon
			}
		case 3:
			lat = 50.1
		}

		maxM := []float64{100, 5000, 50000}[i%3]

		want, wantM, wantOK := simfixes.Fix{}, maxM, false

		for _, f := range all {
			if m := position.DistanceM(lat, lon, f.Lat(), f.Lon()); m <= wantM {
				want, wantM, wantOK = f, m, true
			}
		}

		got, gotM, ok := x.Nearest(lat, lon, maxM)
		if ok != wantOK || ok && (got != want || gotM != wantM) {
			t.Fatalf("%v %v within %v: %+v %v %v, want %+v %v %v",
				lat, lon, maxM, got, gotM, ok, want, wantM, wantOK)
		}
	}
}

func TestIndexEmpty(t *testing.T) {
	t.Parallel()

	var nilIndex *simfixes.Index

	if _, _, ok := nilIndex.Nearest(50, 7, 1000); ok || nilIndex.Len() != 0 ||
		nilIndex.All() != nil {
		t.Error("found in nil")
	}

	if _, _, ok := simfixes.NewIndex(nil).Nearest(50, 7, 1000); ok {
		t.Error("found in empty")
	}

	x := simfixes.NewIndex([]simfixes.Fix{fix(t, simfixes.VOR, "TST", 50, 7)})

	// Off the globe, or too far.
	for _, at := range [][3]float64{{95, 7, 1000}, {50, 7.1, 1000}} {
		if f, m, ok := x.Nearest(at[0], at[1], at[2]); ok {
			t.Errorf("%v: %+v %v", at, f, m)
		}
	}

	// At the pole, every longitude.
	pole := simfixes.NewIndex([]simfixes.Fix{fix(t, simfixes.VOR, "TST", 90, 100)})
	if _, m, ok := pole.Nearest(90, -80, 10); !ok || m > 1 {
		t.Errorf("at the pole: %v %v", m, ok)
	}
}

// BenchmarkNearest looks up a point in a million waypoints.
func BenchmarkNearest(b *testing.B) {
	r := rand.New(rand.NewPCG(3, 4)) //nolint:gosec // test positions, not secrets
	x := simfixes.NewIndex(randomFixes(b, r, 1_000_000))

	for b.Loop() {
		x.Nearest(50.1, 7, 5000)
	}
}

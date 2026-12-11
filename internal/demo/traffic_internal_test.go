package demo

import (
	"math"
	"slices"
	"testing"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/position"
)

// distNM is the distance between two positions in NM.
func distNM(lat1, lon1, lat2, lon2 float64) float64 {
	return position.DistanceM(lat1, lon1, lat2, lon2) / position.MetersPerNM
}

func TestTestTraffic(t *testing.T) {
	t.Parallel()

	start := time.Now()
	own := position.Sample{Lat: 51.4, Lon: 12.2, AltM: 762, GSKnots: 100, TrackTrue: 90}
	gen := NewTestTraffic(start)

	for _, d := range []time.Duration{0, 30 * time.Second, time.Minute, 5 * time.Minute} {
		targets := gen.At(own, start.Add(d))
		if len(targets) != 3 {
			t.Fatalf("%v: %d targets", d, len(targets))
		}

		if r := distNM(own.Lat, own.Lon, targets[0].Lat, targets[0].Lon); math.Abs(r-2) > 0.01 {
			t.Errorf("%v: TEST1 %.3f NM away, want 2", d, r)
		}

		if !targets[0].Airborne || !targets[1].Airborne || targets[2].Airborne {
			t.Errorf("%v: airborne flags %v %v %v",
				d, targets[0].Airborne, targets[1].Airborne, targets[2].Airborne)
		}

		// TEST3, standing, has its heading; the others, moving, a track.
		if targets[0].TrackIsHeading || targets[1].TrackIsHeading || !targets[2].TrackIsHeading {
			t.Errorf("%v: heading flags %v %v %v", d, targets[0].TrackIsHeading,
				targets[1].TrackIsHeading, targets[2].TrackIsHeading)
		}

		// A helicopter, a glider and a light aircraft, in GDL90's
		// emitter categories.
		got := []position.Category{targets[0].Category, targets[1].Category, targets[2].Category}
		if want := []position.Category{
			position.CategoryRotorcraft, position.CategoryGlider, position.CategoryLight,
		}; !slices.Equal(got, want) {
			t.Errorf("%v: categories %v, want %v", d, got, want)
		}

		seen := map[uint32]bool{}
		for _, x := range targets {
			seen[x.ICAO] = true
		}

		if len(seen) != 3 {
			t.Errorf("%v: ICAO addresses not unique", d)
		}
	}

	// TEST2 starts 3 NM ahead (east), heading the other way at 80 kt over
	// the ground, and passes abeam 0.3 NM to the right (south) and 300 ft
	// above, once both closed 3 NM: after a minute at 100 kt, sooner at
	// 250 kt; then it starts over.
	for _, tc := range []struct {
		ownKt float64
		abeam time.Duration
	}{{100, time.Minute}, {250, 3 * time.Hour / 330}} {
		own.GSKnots = tc.ownKt
		gen := NewTestTraffic(start)

		start2 := gen.At(own, start)[1]
		if start2.Lon <= own.Lon || math.Abs(start2.TrackTrue-270) > 1e-9 ||
			math.Abs(start2.GSKnots-80) > 1e-9 {
			t.Errorf("%v kt: TEST2 at start: %+v", tc.ownKt, start2)
		}

		abeam := gen.At(own, start.Add(tc.abeam))[1]
		if r := distNM(own.Lat, own.Lon, abeam.Lat, abeam.Lon); math.Abs(r-0.3) > 0.01 ||
			abeam.Lat >= own.Lat {
			t.Errorf("%v kt: TEST2 abeam: %.3f NM, %+v", tc.ownKt, r, abeam)
		}

		if dh := (abeam.AltM - own.AltM) / position.FeetToMeters; math.Abs(dh-300) > 0.01 {
			t.Errorf("%v kt: TEST2 %.1f ft above, want 300", tc.ownKt, dh)
		}

		again := gen.At(own, start.Add(2*tc.abeam+time.Second))[1]
		if again.Lon <= own.Lon {
			t.Errorf("%v kt: TEST2 not ahead again: %+v", tc.ownKt, again)
		}
	}
}

// Each target's track and ground speed are how it moves while the own
// aircraft flies on, also faster than TEST2 closes: an EFB that moves
// targets on between updates puts them where the next update does.
func TestTestTrafficMotion(t *testing.T) {
	t.Parallel()

	// As often as traffic is sent.
	const step = time.Second

	for _, ownKt := range []float64{0, 100, 250} {
		start := time.Now()
		gen := NewTestTraffic(start)
		own := position.Sample{Lat: 51.4, Lon: 12.2, AltM: 762, GSKnots: ownKt, TrackTrue: 40}

		before := gen.At(own, start.Add(20*time.Second))

		own.Lat, own.Lon, _ = offset(own.Lat, own.Lon, own.TrackTrue, ownKt*step.Hours())
		after := gen.At(own, start.Add(20*time.Second+step))

		for i, b := range before {
			a := after[i]
			moved := distNM(b.Lat, b.Lon, a.Lat, a.Lon)

			// Within 2 kt: the circle turns TEST1's velocity by 1° a
			// second.
			if kt := moved / step.Hours(); math.Abs(kt-b.GSKnots) > 2 {
				t.Errorf("own %v kt, %s: moves at %.1f kt, reports %.1f kt",
					ownKt, b.Callsign, kt, b.GSKnots)
			}

			if moved < 1e-4 {
				continue
			}

			dLat := (a.Lat - b.Lat) * nmPerDegree
			dLon := (a.Lon - b.Lon) * nmPerDegree * math.Cos(b.Lat/position.DegPerRad)
			track := position.Norm360(math.Atan2(dLon, dLat) * position.DegPerRad)

			if diff := math.Abs(position.Norm180(track - b.TrackTrue)); diff > 1 {
				t.Errorf("own %v kt, %s: moved towards %.1f°, reports %.1f°",
					ownKt, b.Callsign, track, b.TrackTrue)
			}
		}
	}
}

// TEST3 stays where it was put, and moves along once the own aircraft is
// more than 10 NM away.
func TestTestTrafficAnchor(t *testing.T) {
	t.Parallel()

	start := time.Now()
	gen := NewTestTraffic(start)
	own := position.Sample{Lat: 51.4, Lon: 12.2, AltM: 1000}

	first := gen.At(own, start)[2]

	own.Lat += 5 / nmPerDegree
	own.AltM = 2000

	if got := gen.At(own, start.Add(time.Minute))[2]; got != first {
		t.Errorf("5 NM on: TEST3 %+v, want it to stay at %+v", got, first)
	}

	own.Lat += 10 / nmPerDegree
	if got := gen.At(own, start.Add(2*time.Minute))[2]; got.Lat <= own.Lat || got.GSKnots != 0 {
		t.Errorf("15 NM on: TEST3 %+v, want 1 NM north of %v", got, own.Lat)
	}
}

// Close to a pole, the targets that would pass it are left out, and those
// sent are positions near the own aircraft, also across the antimeridian.
func TestTestTrafficPoles(t *testing.T) {
	t.Parallel()

	start := time.Now()

	for _, tc := range []struct {
		lat float64
		// want is how many targets there are at the start, heading north.
		want int
	}{
		{89.9, 3},   // 6 NM from the pole
		{-89.96, 2}, // 2.4 NM: TEST1, 2 NM out, and TEST3, not TEST2, 3 NM ahead
		{89.99, 0},
		{90, 0},
		{-90, 0},
	} {
		for _, trk := range []float64{0, 90, 180, 270} {
			gen := NewTestTraffic(start)
			own := position.Sample{Lat: tc.lat, Lon: 179.9, AltM: 762, GSKnots: 100, TrackTrue: trk}

			for _, d := range []time.Duration{0, 20 * time.Second, time.Minute, 5 * time.Minute} {
				targets := gen.At(own, start.Add(d))
				if d == 0 && trk == 0 && len(targets) != tc.want {
					t.Errorf("%v°: %d targets, want %d", tc.lat, len(targets), tc.want)
				}

				for _, x := range targets {
					if !position.ValidLatLon(x.Lat, x.Lon) ||
						distNM(own.Lat, own.Lon, x.Lat, x.Lon) > 2*passFromNM {
						t.Errorf("%v°, track %v°, after %v: %+v", tc.lat, trk, d, x)
					}
				}
			}
		}
	}
}

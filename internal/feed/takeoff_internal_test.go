package feed

import (
	"testing"
	"testing/synctest"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/position"
	"github.com/saschagrunert/skydemon-connect/internal/testutil"
)

// field is how high the airfield is that the parts of a flight start from.
const field = 500.0

// part is a part of a flight: for how many seconds, how fast, how high, on the
// ground at field.
type part struct {
	sec    int
	kt     float64
	altM   float64
	paused bool
}

// flyParts flies parts at rate, one position a second, and returns the
// longitude where the aircraft was last on the ground faster than taxiing.
func flyParts(f *Feed, rate float64, parts []part) float64 {
	s := position.Sample{Lat: 51, Lon: 12, SimRate: rate}

	var off float64

	for _, p := range parts {
		f.SetPaused(p.paused)

		s.GSKnots, s.AltM, s.OnGround = p.kt, p.altM, p.altM == field
		for range p.sec {
			time.Sleep(time.Second)

			if !p.paused {
				s.Lon += 0.0005
			}

			if s.OnGround && p.kt > position.TaxiKnots {
				off = s.Lon
			}

			f.Update(s)
		}
	}

	return off
}

// Takeoff tells of the takeoff of the flight in the air: when and where the
// aircraft left the ground, not as it hopped, nor after a start in the air, nor
// one of a flight before.
func TestTakeoff(t *testing.T) {
	t.Parallel()

	const (
		hop  = field + 5
		high = field + 300
	)

	var (
		taxi    = part{sec: 60, kt: 10, altM: field}
		roll    = part{sec: 20, kt: 60, altM: field}
		climb   = part{sec: 300, kt: 90, altM: hop}
		cruise  = part{sec: 600, kt: 110, altM: high}
		touched = part{sec: 5, kt: 50, altM: field}
		stand   = part{sec: 121, kt: 0, altM: field}
	)

	for _, tc := range []struct {
		name     string
		rate     float64
		parts    []part
		ago      int
		landings int
		none     bool
	}{
		{name: "on the ground", parts: []part{taxi, roll}, none: true},
		{name: "in the air", parts: []part{taxi, roll, climb, cruise}, ago: 900},
		{name: "at twice the speed", rate: 2, parts: []part{taxi, roll, climb, cruise}, ago: 1800},
		{
			name: "paused", ago: 900,
			parts: []part{taxi, roll, climb, {sec: 300, altM: hop, paused: true}, cruise},
		},
		{
			name: "after a hop", ago: 900,
			parts: []part{taxi, roll, {sec: 3, kt: 60, altM: hop}, taxi, roll, climb, cruise},
		},
		{
			name: "bounced in the takeoff", ago: 905,
			parts: []part{taxi, roll, {sec: 3, kt: 60, altM: hop}, {sec: 2, kt: 60, altM: field}, climb, cruise},
		},
		{
			name: "after a touch and go", ago: 905 + 600, landings: 1,
			parts: []part{taxi, roll, climb, cruise, touched, cruise},
		},
		{
			name: "the next flight's", ago: 300,
			parts: []part{taxi, roll, climb, cruise, touched, stand, taxi, roll, climb},
		},
		{name: "started in the air", parts: []part{cruise}, none: true},
		{name: "and touched and went", parts: []part{cruise, touched, cruise}, none: true},
		{
			name: "and flew on later", ago: 300,
			parts: []part{cruise, touched, stand, roll, climb},
		},
		{name: "moved into the air", parts: []part{taxi, cruise}, none: true},
		{name: "landed", parts: []part{taxi, roll, climb, cruise, touched}, none: true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()

			synctest.Test(t, func(t *testing.T) {
				f := New(Outputs{}, testutil.Log(t))
				f.SetLive(true)

				off := flyParts(f, tc.rate, tc.parts)

				got, ok := f.Takeoff()
				if ok == tc.none {
					t.Fatalf("takeoff %+v, %v", got, ok)
				}

				if tc.none {
					return
				}

				// Since the first look in the air, a second before.
				ago := time.Duration(tc.ago-max(1, int(tc.rate))) * time.Second
				if got.Ago != ago || got.Landings != tc.landings || got.Lat != 51 {
					t.Errorf("%+v, want %v ago, %d landings", got, ago, tc.landings)
				}

				if tc.landings == 0 && tc.name != "bounced in the takeoff" && got.Lon != off {
					t.Errorf("at %v, want %v", got.Lon, off)
				}

				f.SetLive(false)
				f.SetLive(true)

				if got, ok := f.Takeoff(); ok {
					t.Errorf("of the flight before: %+v", got)
				}
			})
		})
	}
}

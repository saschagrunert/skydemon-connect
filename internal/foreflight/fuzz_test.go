package foreflight_test

import (
	"fmt"
	"math"
	"strconv"
	"strings"
	"testing"

	"github.com/saschagrunert/skydemon-connect/internal/foreflight"
	"github.com/saschagrunert/skydemon-connect/internal/position"
)

// negativeZero reports whether field is 0 with a minus, as "-0.00".
func negativeZero(field string) bool {
	return strings.HasPrefix(field, "-") && strings.Trim(field, "-0.") == ""
}

// Every position the sim may report, any angle, comes out as six fields of
// plain numbers, the track within [0, 360).
func FuzzXGPS(f *testing.F) {
	f.Add(51.4239, 12.2364, 762.0, 100.0, 359.996)
	f.Add(-90.0, -180.0, -400.0, 0.0, -0.001)
	f.Add(0.0, 0.0, 0.0, 0.0, 1e300)

	f.Fuzz(func(t *testing.T, lat, lon, altM, speedKt, track float64) {
		if !(math.Abs(lat) <= 90) || !(math.Abs(lon) <= 180) || !(math.Abs(altM) <= 1e6) ||
			!(speedKt >= 0 && speedKt <= 1e4) || !position.Finite(track) {
			return
		}

		msg := foreflight.XGPS("MSFS", position.Sample{
			Lat: lat, Lon: lon, AltM: altM, GSKnots: speedKt, TrackTrue: track,
		})

		fields := strings.Split(strings.TrimPrefix(msg, "XGPSMSFS,"), ",")
		if len(fields) != 5 {
			t.Fatalf("%q: %d fields", msg, len(fields))
		}

		for _, field := range fields {
			v, err := strconv.ParseFloat(field, 64)
			if err != nil || !position.Finite(v) || negativeZero(field) {
				t.Errorf("%q: field %q", msg, field)
			}
		}

		if v, _ := strconv.ParseFloat(fields[3], 64); v < 0 || v >= 360 {
			t.Errorf("%q: track %v", msg, v)
		}
	})
}

// The messages are byte for byte what fmt's %.*f gives, as before they
// were appended to a buffer, also as AppendXGPS and AppendXATT append to
// what dst holds.
func FuzzAppendLikeSprintf(f *testing.F) {
	f.Add(51.4239, 12.2364, 762.0, 100.0, 359.996, -0.04, -15.05)
	f.Add(-90.0, -180.0, -400.0, 0.0, -0.001, 1e300, -1e-9)
	f.Add(0.0, 0.0, 0.0, 0.0, 1e300, math.Copysign(0, -1), 0.05)

	f.Fuzz(func(t *testing.T, lat, lon, altM, speedKt, track, pitch, roll float64) {
		s := position.Sample{
			Lat: lat, Lon: lon, AltM: altM, GSKnots: speedKt, TrackTrue: track,
			HeadingTrue: track, Pitch: pitch, Roll: roll,
		}
		if !s.IsFinite() {
			return
		}

		mps := speedKt * position.KnotsToMetersPerSecond
		gps := fmt.Sprintf("XGPS%s,%.6f,%.6f,%.1f,%.2f,%.2f", "MSFS",
			position.Round(lon, 6), position.Round(lat, 6), position.Round(altM, 1),
			position.RoundAngle(track, 2), position.Round(mps, 2))
		att := fmt.Sprintf("XATT%s,%.1f,%.1f,%.1f", "MSFS",
			position.RoundAngle(track, 1), position.Round(pitch, 1), position.Round(roll, 1))

		if got := string(foreflight.AppendXGPS([]byte("x"), "MSFS", s)); got != "x"+gps {
			t.Errorf("AppendXGPS = %q, want %q", got, "x"+gps)
		}

		if got := string(foreflight.AppendXATT([]byte("x"), "MSFS", s)); got != "x"+att {
			t.Errorf("AppendXATT = %q, want %q", got, "x"+att)
		}
	})
}

package foreflight_test

import (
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

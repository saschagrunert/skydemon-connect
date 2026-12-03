package foreflight_test

import (
	"math"
	"strings"
	"testing"

	"github.com/saschagrunert/skydemon-connect/internal/foreflight"
	"github.com/saschagrunert/skydemon-connect/internal/position"
)

// xgps is the message of AppendXGPS.
func xgps(name string, s position.Sample) string {
	return string(foreflight.AppendXGPS(nil, name, s))
}

// xatt is the message of AppendXATT.
func xatt(name string, s position.Sample) string {
	return string(foreflight.AppendXATT(nil, name, s))
}

func TestMessages(t *testing.T) {
	t.Parallel()

	s := position.Sample{
		Lat: 51.5, Lon: -0.25, AltM: 1000, GSKnots: 100, TrackTrue: 359.5,
		HeadingTrue: 10, Pitch: 2.5, Roll: -15,
	}

	if got, want := xgps(
		"MSFS",
		s,
	), "XGPSMSFS,-0.250000,51.500000,1000.0,359.50,51.44"; got != want {
		t.Errorf("XGPS = %q, want %q", got, want)
	}

	if got, want := xatt("MSFS", s), "XATTMSFS,10.0,2.5,-15.0"; got != want {
		t.Errorf("XATT = %q, want %q", got, want)
	}
}

func TestAnglesWrapAndHaveNoNegativeZero(t *testing.T) {
	t.Parallel()

	s := position.Sample{
		Lat: 51.5, Lon: 12, TrackTrue: 359.996, HeadingTrue: -0.01, Pitch: -0.04,
		Roll: math.Copysign(0, -1),
	}

	want := "XGPST,12.000000,51.500000,0.0,0.00,0.00"
	if got := xgps("T", s); got != want {
		t.Errorf("XGPS = %q, want %q", got, want)
	}

	if got, want := xatt("T", s), "XATTT,0.0,0.0,0.0"; got != want {
		t.Errorf("XATT = %q, want %q", got, want)
	}
}

// Values that round to zero print as zero, and a speed is never negative.
func TestXGPSNoNegativeZero(t *testing.T) {
	t.Parallel()

	s := position.Sample{Lat: -0.0000001, Lon: 12, AltM: -0.01, GSKnots: -0.001}

	if got, want := xgps("T", s), "XGPST,12.000000,0.000000,0.0,0.00,0.00"; got != want {
		t.Errorf("XGPS = %q, want %q", got, want)
	}
}

func TestXTRAFFIC(t *testing.T) {
	t.Parallel()

	target := position.Traffic{
		ICAO: 168, Lat: 33.85397339, Lon: -118.32486725, AltM: 3749.9 * position.FeetToMeters,
		VSFpm: -213, Airborne: true, TrackTrue: 68.2, GSKnots: 126, Callsign: "KS6",
	}

	got := foreflight.XTRAFFIC("My Sim", target)
	if want := "XTRAFFICMy Sim,168,33.853973,-118.324867,3749.9,-213.0,1,68.20,126.00,KS6"; got != want {
		t.Errorf("XTRAFFIC = %q, want %q", got, want)
	}

	target.Airborne = false
	if got := foreflight.XTRAFFIC("S", target); !strings.Contains(got, ",0,68.20,") {
		t.Errorf("on the ground: %q", got)
	}
}

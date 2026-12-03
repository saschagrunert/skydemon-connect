// Package foreflight encodes the ForeFlight simulator UDP protocol (XGPS,
// XATT and XTRAFFIC messages on port 49002), which SkyDemon reads as
// "X-Plane".
//
// See https://foreflight.com/support/network-gps for the specification.
package foreflight

import (
	"fmt"
	"strconv"

	"github.com/saschagrunert/skydemon-connect/internal/position"
)

// Port is the UDP port EFB apps listen on for simulator data.
const Port = 49002

// Decimals the values are rounded and printed to. Rounding first wraps
// 359.996° to 0 rather than printing 360.00, and avoids "-0.0".
const (
	coordDecimals    = 6
	altDecimals      = 1
	vsDecimals       = 1
	trackDecimals    = 2
	speedDecimals    = 2
	attitudeDecimals = 1
)

// AppendXGPS appends a position message to dst and returns the result:
// XGPS<name>,lon,lat,alt_m,track_true,groundspeed_mps. Sent 30 times a
// second, to each target, it needs no allocation of its own once dst has
// room.
//
// The specification suggests 2-3 decimals for 1 Hz updates; at 30 Hz the
// aircraft moves only a few metres between messages, so more are sent.
func AppendXGPS(dst []byte, name string, s position.Sample) []byte {
	dst = append(dst, "XGPS"...)
	dst = append(dst, name...)
	dst = appendField(dst, position.Round(s.Lon, coordDecimals), coordDecimals)
	dst = appendField(dst, position.Round(s.Lat, coordDecimals), coordDecimals)
	dst = appendField(dst, position.Round(s.AltM, altDecimals), altDecimals)
	dst = appendField(dst, position.RoundAngle(s.TrackTrue, trackDecimals), trackDecimals)

	return appendField(dst,
		position.Round(s.GSKnots*position.KnotsToMetersPerSecond, speedDecimals), speedDecimals)
}

// AppendXATT appends an attitude message to dst and returns the result,
// as AppendXGPS: XATT<name>,heading_true,pitch,roll with pitch up and roll
// right positive.
func AppendXATT(dst []byte, name string, s position.Sample) []byte {
	const d = attitudeDecimals

	dst = append(dst, "XATT"...)
	dst = append(dst, name...)
	dst = appendField(dst, position.RoundAngle(s.HeadingTrue, d), d)
	dst = appendField(dst, position.Round(s.Pitch, d), d)

	return appendField(dst, position.Round(s.Roll, d), d)
}

// appendField appends a comma and v with decimals places, as fmt's %.*f
// prints it.
func appendField(dst []byte, v float64, decimals int) []byte {
	const bits = 64 // a float64

	return strconv.AppendFloat(append(dst, ','), v, 'f', decimals, bits)
}

// XTRAFFIC returns a traffic message:
// XTRAFFIC<name>,icao,lat,lon,alt_ft,vs_fpm,airborne,track_true,speed_kt,callsign.
func XTRAFFIC(name string, t position.Traffic) string {
	airborne := 0
	if t.Airborne {
		airborne = 1
	}

	return fmt.Sprintf(
		"XTRAFFIC%s,%d,%.*f,%.*f,%.*f,%.*f,%d,%.*f,%.*f,%s",
		name,
		t.ICAO,
		coordDecimals,
		position.Round(t.Lat, coordDecimals),
		coordDecimals,
		position.Round(t.Lon, coordDecimals),
		altDecimals,
		position.Round(t.AltM/position.FeetToMeters, altDecimals),
		vsDecimals,
		position.Round(t.VSFpm, vsDecimals),
		airborne,
		trackDecimals,
		position.RoundAngle(t.TrackTrue, trackDecimals),
		speedDecimals,
		position.Round(t.GSKnots, speedDecimals),
		t.Callsign,
	)
}

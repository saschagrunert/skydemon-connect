package demo

import (
	"math"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/gdl90"
	"github.com/saschagrunert/skydemon-connect/internal/position"
)

// Made-up targets around the own aircraft, to see how an EFB shows
// traffic sent this way.
const (
	circleRadiusNM = 2.0
	circleSpeedKt  = 120.0 // relative to the own aircraft

	passSpeedKt   = 80.0 // over the ground, head-on
	passFromNM    = 3.0  // ahead to as far behind
	passNM        = 2 * passFromNM
	passOffsetNM  = 0.3 // to the right of the own track
	passAboveFt   = 300.0
	groundNorthNM = 1.0
	groundBelowFt = 2000.0
	// reanchorNM: TEST3 moves to the own aircraft once it is this far
	// away, e.g. after a flight elsewhere was loaded.
	reanchorNM = 10.0

	halfCircle = 180.0
	maxLat     = 90.0

	// testTargets is how many made-up targets there are.
	testTargets = 3

	// ICAO addresses of the made-up targets.
	icaoTest1 = 0xF00001
	icaoTest2 = 0xF00002
	icaoTest3 = 0xF00003

	// Their GDL90 emitter categories, so that an EFB that reads them
	// shows each with its own symbol.
	categoryLight      = uint8(gdl90.EmitterLight)
	categoryRotorcraft = uint8(gdl90.EmitterRotorcraft)
	categoryGlider     = uint8(gdl90.EmitterGlider)
)

// offset moves lat/lon dist NM towards bearing (degrees true), also less
// than 0, behind. Flat, which is close enough over a few miles, as for
// the own aircraft's circle; position's Ahead moves by a speed and a
// time, forwards only. Within dist of a pole, where a flat step would
// pass the pole or turn a step east into any longitude, it reports false.
func offset(lat, lon, bearing, dist float64) (float64, float64, bool) {
	if maxLat-math.Abs(lat) <= math.Abs(dist)/nmPerDegree {
		return lat, lon, false
	}

	b := bearing / position.DegPerRad
	lat2 := lat + dist/nmPerDegree*math.Cos(b)
	lon2 := position.Norm180(lon + dist/nmPerDegree*math.Sin(b)/math.Cos(lat/position.DegPerRad))

	return lat2, lon2, position.ValidLatLon(lat2, lon2)
}

// withOwn returns the track and ground speed of a target that moves at
// relKt towards relTrack relative to own: what it really makes good, so
// that an EFB that moves targets on between updates moves it right.
func withOwn(own position.Sample, relTrack, relKt float64) (float64, float64) {
	ownRad, relRad := own.TrackTrue/position.DegPerRad, relTrack/position.DegPerRad
	east := own.GSKnots*math.Sin(ownRad) + relKt*math.Sin(relRad)
	north := own.GSKnots*math.Cos(ownRad) + relKt*math.Cos(relRad)

	return position.Norm360(math.Atan2(east, north) * position.DegPerRad), math.Hypot(east, north)
}

// TestTraffic makes three made-up aircraft around the own one:
//
//   - TEST1, a helicopter, circles the own aircraft anticlockwise, 2 NM
//     out at its altitude, at 120 kt relative to it.
//   - TEST2, a glider, passes head-on at 80 kt over the ground, again
//     and again, from 3 NM ahead to 3 NM behind, 0.3 NM to the right and
//     300 ft above: close enough for a traffic warning. It closes at the
//     own ground speed plus its own, e.g. passing every two minutes at
//     100 kt.
//   - TEST3, a light aircraft, stands on the ground, 1 NM north of where
//     the own aircraft was first seen and 2000 ft below, until it is
//     10 NM away.
//
// Close to a pole, those that would pass it are left out.
//
// It is not safe for concurrent use.
type TestTraffic struct {
	start time.Time
	// ahead is how far ahead TEST2 was at last, the last call's time.
	ahead float64
	last  time.Time
	// anchorLat, anchorLon and anchorAltM are where TEST3 stands;
	// anchored is false until then.
	anchorLat, anchorLon, anchorAltM float64
	anchored                         bool
}

// NewTestTraffic returns test traffic that starts at start.
func NewTestTraffic(start time.Time) *TestTraffic {
	return &TestTraffic{start: start, ahead: passFromNM, last: start}
}

// At returns the test traffic around own at now.
func (tt *TestTraffic) At(own position.Sample, now time.Time) []position.Traffic {
	t := now.Sub(tt.start).Seconds()

	omega := circleSpeedKt / circleRadiusNM / secondsPerH // rad/s
	bearing := position.Norm360(-omega * t * position.DegPerRad)
	lat1, lon1, ok1 := offset(own.Lat, own.Lon, bearing, circleRadiusNM)
	track1, gs1 := withOwn(own, bearing-quarterCircle, circleSpeedKt)

	// It closes at both speeds, however fast the own aircraft is; once
	// 3 NM behind, it starts over 3 NM ahead.
	closing := own.GSKnots + passSpeedKt
	tt.ahead -= closing * max(now.Sub(tt.last).Hours(), 0)
	tt.ahead = passFromNM - math.Mod(passFromNM-tt.ahead, passNM)
	tt.last = now

	lat2, lon2, ok2 := offset(own.Lat, own.Lon, own.TrackTrue, tt.ahead)
	lat2, lon2, abeam := offset(lat2, lon2, own.TrackTrue+quarterCircle, passOffsetNM)
	track2, gs2 := withOwn(own, own.TrackTrue+halfCircle, closing)

	away := position.DistanceM(own.Lat, own.Lon, tt.anchorLat, tt.anchorLon) / position.MetersPerNM
	if !tt.anchored || away > reanchorNM {
		lat, lon, ok := offset(own.Lat, own.Lon, 0, groundNorthNM)
		tt.anchorLat, tt.anchorLon, tt.anchored = lat, lon, ok
		tt.anchorAltM = max(own.AltM-groundBelowFt*position.FeetToMeters, 0)
	}

	traffic := make([]position.Traffic, 0, testTargets)

	if ok1 {
		traffic = append(traffic, position.Traffic{
			Callsign: "TEST1", ICAO: icaoTest1, Lat: lat1, Lon: lon1, AltM: own.AltM,
			TrackTrue: track1, GSKnots: gs1, Category: categoryRotorcraft, Airborne: true,
		})
	}

	if ok2 && abeam {
		traffic = append(traffic, position.Traffic{
			Callsign: "TEST2", ICAO: icaoTest2, Lat: lat2, Lon: lon2,
			AltM:      own.AltM + passAboveFt*position.FeetToMeters,
			TrackTrue: track2, GSKnots: gs2, Category: categoryGlider, Airborne: true,
		})
	}

	if tt.anchored {
		traffic = append(traffic, position.Traffic{
			Callsign: "TEST3", ICAO: icaoTest3, Lat: tt.anchorLat, Lon: tt.anchorLon,
			AltM: tt.anchorAltM, Category: categoryLight,
		})
	}

	return traffic
}

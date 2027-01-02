// Package position holds the aircraft state that flows from the simulator to
// the outputs, in the units and sign conventions the outputs use.
package position

import (
	"math"
	"strconv"
	"time"
)

const (
	// MetersPerNM is a nautical mile in metres.
	MetersPerNM = 1852
	// KnotsToMetersPerSecond converts knots to m/s: a knot is a nautical
	// mile an hour.
	KnotsToMetersPerSecond = MetersPerNM / 3600.0
	// FeetToMeters converts feet to metres.
	FeetToMeters = 0.3048
	// MinTrackKnots is the ground speed below which a track is noise: the
	// heading stands in for it.
	MinTrackKnots = 2.0
	// DegPerRad converts radians to degrees.
	DegPerRad = 180 / math.Pi
	// FullCircle is a full circle in degrees.
	FullCircle = 360.0
	// HalfCircle is a half circle in degrees.
	HalfCircle = 180.0

	maxLat = 90.0

	// earthRadius is the mean radius of the earth in metres; over the few
	// metres Ahead moves, or the distances DistanceM tells apart, the
	// earth's flattening doesn't matter.
	earthRadius = 6371008.8
	// minCosLat keeps Ahead away from the poles, where a step east is a
	// division by almost zero.
	minCosLat = 1e-6

	// Positions closer than this to 0°/0° are treated as "no position":
	// SimConnect reports them while the sim loads or sits in its menu.
	nullIslandDegrees = 1e-4
)

// Sample is one snapshot of the user aircraft.
type Sample struct {
	Lat         float64 // degrees, north positive
	Lon         float64 // degrees, east positive
	AltM        float64 // metres MSL
	GSKnots     float64 // ground speed, never negative
	TrackTrue   float64 // ground track, degrees true, [0, 360)
	HeadingTrue float64 // degrees true, [0, 360)
	Pitch       float64 // degrees, nose up positive
	Roll        float64 // degrees, right wing down positive
	VSFpm       float64 // vertical speed, feet per minute, climb positive
	// OnGround is whether the aircraft is on the ground, as the sim's SIM
	// ON GROUND says: which route of several to serve, see routeserver.
	OnGround bool
	// PressureOffsetFt is how far the pressure altitude, as an altimeter
	// set to 29.92 inHg (1013.25 hPa) reads it, is above AltM, in feet:
	// 0 where the sim told none, so that the altitude MSL stands in, see
	// PressureAltitudeFt. A float32, in OnGround's padding: a Sample, and
	// Flight and feed.Status with it, stay small enough to pass by value.
	PressureOffsetFt float32
	// SimRate is how fast the sim runs, as its SIMULATION RATE says: 1 in
	// real time, 0.5 at half the speed. 0 where it doesn't say, as for
	// real time: see SimDuration.
	SimRate float64
}

// PressureAltitudeFt is s's pressure altitude in feet, see
// PressureOffsetFt: its altitude MSL where the sim told none.
func (s *Sample) PressureAltitudeFt() float64 {
	return s.AltM/FeetToMeters + float64(s.PressureOffsetFt)
}

// maxSimRate is the fastest the sim runs, 128 times real time: a rate
// above is none.
const maxSimRate = 128

// SimDuration is how much time of the sim's d of real time is at the
// sample's rate, see SimRate: d itself without a rate.
func (s *Sample) SimDuration(d time.Duration) time.Duration {
	if !(s.SimRate > 0 && s.SimRate <= maxSimRate) {
		return d
	}

	return time.Duration(float64(d) * s.SimRate)
}

// TaxiKnots is the ground speed below which an aircraft on the ground
// taxis or stands, rather than taking off, landing or touching and going,
// and from which one off the ground flies, rather than being set down as
// a flight starts.
const TaxiKnots = 30

// Flight is the user aircraft in the flight the sim runs: its newest
// sample, and when it last flew in that flight, placed and off the
// ground at TaxiKnots or more, zero if not yet.
type Flight struct {
	Sample     Sample
	AirborneAt time.Time
	// Stopped is how much of the sim's time the aircraft has been on the
	// ground below TaxiKnots without a break, since the sim last went
	// live: 0 while it isn't; a pause, also the
	// active one, doesn't count. A landing that ends the flight stays so;
	// a touch and go, or a go-around after touching down, doesn't for
	// long.
	Stopped time.Duration
	// Live is whether Sample is current in the running flight.
	Live bool
	// Placed is whether the sim has placed the aircraft in the flight:
	// it stood on the ground, or flew, off the ground at TaxiKnots or
	// more, moving from one position to the next. While MSFS loads a
	// flight, it reports a position in the air that stands still, of
	// which it isn't known yet whether the aircraft starts on the ground
	// or in the air.
	Placed bool
}

// Takeoff is the takeoff of the flight the user aircraft is in the air of.
type Takeoff struct {
	// Lat and Lon are where it left the ground.
	Lat, Lon float64
	// Ago is how much of the sim's time ago that was, but for its pauses.
	Ago time.Duration
	// Landings is how often it touched down since, once it had climbed away,
	// e.g. a touch and go's.
	Landings int
}

// IsNullIsland reports whether s sits at 0°/0°, which the simulator reports
// when it has no aircraft position.
func (s *Sample) IsNullIsland() bool { return NullIsland(s.Lat, s.Lon) }

// NullIsland reports whether lat/lon is 0°/0°, the position the simulator
// reports for an aircraft without one.
func NullIsland(lat, lon float64) bool {
	return math.Abs(lat) < nullIslandDegrees && math.Abs(lon) < nullIslandDegrees
}

// ValidLatLon reports whether lat and lon are a position: numbers, lat
// within ±90° and lon within ±180°.
func ValidLatLon(lat, lon float64) bool {
	// NaN fails every comparison, so it is caught by asking for what is
	// valid.
	return math.Abs(lat) <= maxLat && math.Abs(lon) <= HalfCircle
}

// Finite reports whether v is a number, neither NaN nor infinite.
func Finite(v float64) bool { return !math.IsNaN(v) && !math.IsInf(v, 0) }

// IsFinite reports whether every field of s is a number, neither NaN nor
// infinite, so that the outputs can format it.
func (s *Sample) IsFinite() bool {
	for _, v := range [...]float64{
		s.Lat, s.Lon, s.AltM, s.GSKnots, s.TrackTrue, s.HeadingTrue, s.Pitch, s.Roll,
	} {
		if !Finite(v) {
			return false
		}
	}

	return true
}

// Ahead returns s moved for d along its track at its ground speed, where a
// GPS fix taken d later would put it. Altitude and attitude stay. A d of
// zero or less, a standing aircraft or one at a pole is not moved.
func (s *Sample) Ahead(d time.Duration) Sample {
	out := *s
	out.Lat, out.Lon = ahead(s.Lat, s.Lon, s.GSKnots, s.TrackTrue, d)

	return out
}

// ahead is lat, lon moved for d along track at gsKnots, as Ahead moves a
// Sample: not at all for a d of zero or less, no speed or at a pole.
func ahead(lat, lon, gsKnots, track float64, d time.Duration) (float64, float64) {
	dist := gsKnots * KnotsToMetersPerSecond * d.Seconds()
	if dist <= 0 {
		return lat, lon
	}

	cosLat := math.Cos(lat / DegPerRad)
	if cosLat < minCosLat {
		return lat, lon
	}

	trk := track / DegPerRad
	toLat := lat + dist*math.Cos(trk)/earthRadius*DegPerRad
	toLon := lon + dist*math.Sin(trk)/(earthRadius*cosLat)*DegPerRad

	// Across the antimeridian; close to a pole, the step can be more
	// than a full circle.
	if math.Abs(toLon) > HalfCircle {
		toLon = Norm180(toLon)
	}

	// Beyond a pole.
	if !ValidLatLon(toLat, toLon) {
		return lat, lon
	}

	return toLat, toLon
}

// Norm360 normalises an angle in degrees to [0, 360), without negative
// zero.
func Norm360(deg float64) float64 {
	deg = math.Mod(deg, FullCircle)
	if deg < 0 {
		deg += FullCircle // a tiny negative angle can round to 360 here
	}

	if deg >= FullCircle || deg == 0 {
		return 0
	}

	return deg
}

// Norm180 normalises an angle in degrees to [-180, 180), e.g. the
// difference of two longitudes, also across the antimeridian.
func Norm180(deg float64) float64 { return Norm360(deg+HalfCircle) - HalfCircle }

// Round rounds v to decimals places, without negative zero, so that
// printing it with as many decimals shows neither "-0.0" nor a value
// different from the rounded one.
func Round(v float64, decimals int) float64 {
	p := math.Pow10(decimals)

	r := math.Round(v*p) / p
	if r == 0 {
		return 0
	}

	return r
}

// RoundAngle rounds an angle in degrees to decimals places and normalises it
// to [0, 360), so that 359.996 printed with two decimals is "0.00", not
// "360.00".
func RoundAngle(deg float64, decimals int) float64 {
	return Norm360(Round(Norm360(deg), decimals))
}

// AppendField appends a comma and v with decimals places, as fmt's %.*f
// prints it: a field of the outputs' sentences, of v rounded by Round or
// RoundAngle first.
func AppendField(dst []byte, v float64, decimals int) []byte {
	const bits = 64 // a float64

	return strconv.AppendFloat(append(dst, ','), v, 'f', decimals, bits)
}

// Units is v, a latitude or longitude in degrees, in whole units of a
// degree, perDegree of them, as round rounds it (math.Round, or
// math.RoundToEven), without its sign, and whether it is negative: south
// or west. One that rounds to zero isn't, so that each format writes it
// with the letter of the north or east, never as S000000.00.
func Units(v, perDegree float64, round func(float64) float64) (int64, bool) {
	units := int64(round(math.Abs(v) * perDegree))

	return units, v < 0 && units != 0
}

// DMS is an angle in degrees, minutes, seconds and hundredths of a
// second, without its sign, and whether it is negative, as Units's.
type DMS struct {
	Deg, Min, Sec, Hundredths int64
	Negative                  bool
}

// DMSOf is v, a latitude or longitude in degrees, as a DMS, rounded to
// the hundredth of a second so that 59.995" carries into the minute, and
// on into the degree: as SkyDemon's routes and the sim's plans write it.
func DMSOf(v float64) DMS {
	const (
		perSecond = 100
		perMinute = 60 * perSecond
		perDegree = 60 * perMinute
	)

	units, negative := Units(v, perDegree, math.Round)

	return DMS{
		Deg:        units / perDegree,
		Min:        units % perDegree / perMinute,
		Sec:        units % perMinute / perSecond,
		Hundredths: units % perSecond,
		Negative:   negative,
	}
}

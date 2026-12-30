package webplan

import (
	"math"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/position"
)

// Sunset and sunrise at a place, by the low precision formulas of Meeus'
// Astronomical Algorithms, which the almanacs' calculators have, too: good to
// a minute or two, but where the sun hardly gets below the horizon.

const (
	// sunRim is how high the middle of the sun is, in degrees, as its upper
	// limb is just at the horizon: half of its width and the usual refraction.
	sunRim = -0.833
	// sunDeep is that as the civil twilight ends in the evening, or begins in
	// the morning: between these it is night by the rules of the air.
	sunDeep = -6
	// degPerHour is how far the sun goes in an hour.
	degPerHour = 15
	solarDay   = 24 * time.Hour
	// daysPerCentury and epochDays are of the formulas: these count centuries
	// from noon of the first day of 2000, so many days after 1970 began.
	daysPerCentury = 36525
	epochDays      = 10957.5
)

// sunAt is where the sun is at a time, in degrees: how far north it stands,
// and how far west of the meridian of Greenwich.
func sunAt(at time.Time) (float64, float64) {
	days := float64(at.UnixMilli()) / float64(solarDay.Milliseconds())
	century := (days - epochDays) / daysPerCentury

	sin := func(deg float64) float64 { return math.Sin(deg / position.DegPerRad) }
	cos := func(deg float64) float64 { return math.Cos(deg / position.DegPerRad) }

	//nolint:mnd // the formulas' own numbers, each once
	var (
		mean    = 280.46646 + century*(36000.76983+century*0.0003032)
		anomaly = 357.52911 + century*(35999.05029-century*0.0001537)
		ellipse = 0.016708634 - century*(0.000042037+century*0.0000001267)
		center  = sin(anomaly)*(1.914602-century*(0.004817+century*0.000014)) +
			sin(2*anomaly)*(0.019993-century*0.000101) + sin(3*anomaly)*0.000289
		node = 125.04 - 1934.136*century
		long = mean + center - 0.00569 - 0.00478*sin(node)
		tilt = 23.439291 - 0.0130042*century + 0.00256*cos(node)

		half = math.Pow(math.Tan(tilt/2/position.DegPerRad), 2)
		// ahead is by how much the sun's own time is ahead of the clock's.
		ahead = position.DegPerRad * (half*sin(2*mean) - 2*ellipse*sin(anomaly) +
			4*ellipse*half*sin(anomaly)*cos(2*mean) - half*half/2*sin(4*mean) -
			1.25*ellipse*ellipse*sin(2*anomaly))
	)

	north := math.Asin(sin(tilt)*sin(long)) * position.DegPerRad

	return north, (days-math.Floor(days)-0.5)*position.FullCircle + ahead //nolint:mnd // noon
}

// isLight reports whether any of the sun is above the horizon of a place.
func isLight(lat, lon float64, at time.Time) bool { return isAbove(sunRim, lat, lon, at) }

// isAbove reports whether the middle of the sun is so many degrees high at a
// place, or higher.
func isAbove(deg, lat, lon float64, at time.Time) bool {
	north, west := sunAt(at)
	sinLat, cosLat := math.Sincos(lat / position.DegPerRad)
	sinSun, cosSun := math.Sincos(north / position.DegPerRad)
	high := sinLat*sinSun + cosLat*cosSun*math.Cos((west+lon)/position.DegPerRad)

	return high >= math.Sin(deg/position.DegPerRad)
}

// night is a time between sunset and sunrise: when these are, to the minute,
// each zero where the sun isn't up at the noon before, or at the one after.
type night struct{ Sunset, Sunrise time.Time }

// nightAt is the night a time is in at a place, not ok by day.
func nightAt(lat, lon float64, when time.Time) (night, bool) {
	var out night

	if isLight(lat, lon, when) {
		return out, false
	}

	_, west := sunAt(when)
	since := position.Norm360(west+lon) / degPerHour * float64(time.Hour)
	noon := when.Add(-time.Duration(since))

	if isLight(lat, lon, noon) {
		out.Sunset = turns(lat, lon, noon, when)
	}

	if next := noon.Add(solarDay); isLight(lat, lon, next) {
		out.Sunrise = turns(lat, lon, next, when)
	}

	return out, true
}

// turns is when it turns between a light time and a dark one, before it or
// after it, to the minute.
func turns(lat, lon float64, light, dark time.Time) time.Time {
	for dark.Sub(light).Abs() > time.Second {
		middle := light.Add(dark.Sub(light) / 2) //nolint:mnd // the half

		if isLight(lat, lon, middle) {
			light = middle
		} else {
			dark = middle
		}
	}

	return light.Round(time.Minute).UTC()
}

package position

import "math"

// Airport is an airport of the sim's world, by its code and position.
type Airport struct {
	// Ident is the ICAO code, e.g. EDDP, or the sim's own for one without.
	Ident string
	Lat   float64 // degrees, north positive
	Lon   float64 // degrees, east positive
}

// MaxIdent is the longest code of an airport the sim gives.
const MaxIdent = 9

// IsIdent reports whether s is an airport's code as the sim gives them: one
// to MaxIdent capital letters and digits.
func IsIdent(s string) bool {
	if s == "" || len(s) > MaxIdent {
		return false
	}

	for _, c := range []byte(s) {
		if (c < 'A' || c > 'Z') && (c < '0' || c > '9') {
			return false
		}
	}

	return true
}

// WholeWorld is the least number of airports a list of the whole world
// has, as the sim gives it: fewer, e.g. while MSFS is in its main menu, is
// only part of it.
const WholeWorld = 1000

const (
	// AerodromeMatchM is how far SkyDemon's aerodrome may be from the
	// sim's: their reference points differ by a few hundred metres.
	AerodromeMatchM = MetersPerNM
	// nearDeg is a latitude difference too large for AerodromeMatchM: a
	// degree is 111 km.
	nearDeg = 0.1
)

// HelipadM is how far an airport whose code takes may be from the
// nearest airport, one whose code doesn't, e.g. a heliport's DE-0123, to
// be SkyDemon's aerodrome there: the heliport is a helipad on the
// airfield, not a hospital's pad near it.
const HelipadM = 500

// NearestAirport is the airport nearest to lat, lon within
// AerodromeMatchM whose code takes: the sim's airport that SkyDemon's
// aerodrome there is. One nearer whose code doesn't, e.g. a heliport's
// DE-0123, leaves the airport its match where it lies within HelipadM of
// it, on the airfield; farther, e.g. a hospital's pad, there is none, as
// the aerodrome is the pad.
func NearestAirport(
	airports []Airport,
	lat, lon float64,
	takes func(ident string) bool,
) (Airport, bool) {
	nearest, ok := nearestWithin(airports, lat, lon, func(string) bool { return true })
	if !ok || takes(nearest.Ident) {
		return nearest, ok
	}

	best, ok := nearestWithin(airports, lat, lon, takes)
	if !ok || DistanceM(nearest.Lat, nearest.Lon, best.Lat, best.Lon) > HelipadM {
		return Airport{Ident: "", Lat: 0, Lon: 0}, false
	}

	return best, true
}

// nearestWithin is the airport nearest to lat, lon within
// AerodromeMatchM whose code takes.
func nearestWithin(
	airports []Airport,
	lat, lon float64,
	takes func(ident string) bool,
) (Airport, bool) {
	best, bestM := Airport{Ident: "", Lat: 0, Lon: 0}, math.Inf(1)

	for _, a := range airports {
		// Far ones go without the trigonometry.
		if math.Abs(a.Lat-lat) > nearDeg || !takes(a.Ident) {
			continue
		}

		if m := DistanceM(lat, lon, a.Lat, a.Lon); m < bestM {
			best, bestM = a, m
		}
	}

	return best, bestM <= AerodromeMatchM
}

// DistanceM is the great circle distance between two positions, in metres.
func DistanceM(lat1, lon1, lat2, lon2 float64) float64 {
	const rad = math.Pi / 180

	const halfRad = rad / 2

	sinLat, sinLon := math.Sin((lat2-lat1)*halfRad), math.Sin((lon2-lon1)*halfRad)
	a := sinLat*sinLat + math.Cos(lat1*rad)*math.Cos(lat2*rad)*sinLon*sinLon

	return 2 * earthRadius * math.Asin(math.Min(1, math.Sqrt(a)))
}

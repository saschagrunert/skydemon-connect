package position

import (
	"fmt"
	"math"
	"strconv"
	"strings"

	"github.com/saschagrunert/skydemon-connect/internal/ident"
)

// Airport is an airport of the sim's world, by its code and position.
type Airport struct {
	// Ident is the ICAO code, e.g. EDDP, or the sim's own for one without.
	Ident string
	Lat   float64 // degrees, north positive
	Lon   float64 // degrees, east positive
}

// MaxIdent is the longest code of an airport the sim gives.
const MaxIdent = 9

// IsIdent reports whether s is an airport's code that a plan takes: one
// to MaxIdent capital letters and digits.
func IsIdent(s string) bool { return ident.ValidUpTo(s, MaxIdent) }

// IsSimIdent reports whether s is an airport's code as the sim gives
// them: one to MaxIdent capital letters, digits and dashes, e.g. EDDP or
// a heliport's DE-0123. Airports are kept with such codes too, so that
// NearestAirport sees a heliport nearer than an airport; whose code takes
// is up to its caller.
func IsSimIdent(s string) bool {
	return s != "" && len(s) <= MaxIdent && strings.IndexFunc(s, func(r rune) bool {
		return r != '-' && (r < 'A' || r > 'Z') && (r < '0' || r > '9')
	}) < 0
}

// WholeWorld is the least number of airports a list of the whole world
// has, as the sim gives it, see IsWholeWorld: fewer, e.g. while MSFS is in its
// main menu, is only part of it.
const WholeWorld = 1000

// IsWholeWorld reports whether airports is the whole world's list: one of at
// least WholeWorld airports, not counting those whose code has a dash,
// e.g. heliports' DE-0123, of which only part of it may have many.
func IsWholeWorld(airports []Airport) bool {
	n := 0

	for _, a := range airports {
		if !strings.Contains(a.Ident, "-") {
			n++
			if n >= WholeWorld {
				return true
			}
		}
	}

	return false
}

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
		return Airport{}, false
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
	best, bestM := Airport{}, math.Inf(1)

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

// LatDistanceM is the distance between two latitudes, in metres, along a
// meridian: DistanceM between any two positions at them is no shorter,
// so a search for the nearest can skip one further off without the
// trigonometry.
func LatDistanceM(lat1, lat2 float64) float64 {
	return math.Abs(lat2-lat1) / DegPerRad * earthRadius
}

// DistanceM is the great circle distance between two positions, in metres.
func DistanceM(lat1, lon1, lat2, lon2 float64) float64 {
	const rad = math.Pi / 180

	const halfRad = rad / 2

	sinLat, sinLon := math.Sin((lat2-lat1)*halfRad), math.Sin((lon2-lon1)*halfRad)
	a := sinLat*sinLat + math.Cos(lat1*rad)*math.Cos(lat2*rad)*sinLon*sinLon

	return 2 * earthRadius * math.Asin(math.Min(1, math.Sqrt(a)))
}

// flatPsi is a change of latitude, in Mercator's units, below which a line
// runs along a parallel.
const flatPsi = 1e-12

// RhumbLine is the length in metres and the true track in degrees, from 0 to
// below 360, of the rhumb line from one position to another, the way of one
// track all along, as SkyDemon's legs are: as rhumbLine of the EFB app's
// geo.js has it.
func RhumbLine(lat1, lon1, lat2, lon2 float64) (float64, float64) {
	phi1, phi2 := lat1/DegPerRad, lat2/DegPerRad
	dPhi := phi2 - phi1
	// The short way round, also across 180° east.
	dLambda := math.Remainder(lon2-lon1, FullCircle) / DegPerRad
	dPsi := math.Log(math.Tan(math.Pi/4+phi2/2) / math.Tan(math.Pi/4+phi1/2))

	q := math.Cos(phi1)
	if math.Abs(dPsi) > flatPsi {
		q = dPhi / dPsi
	}

	return math.Hypot(dPhi, q*dLambda) * earthRadius,
		Norm360(math.Atan2(dLambda, dPsi) * DegPerRad)
}

// DistanceText is a distance of m metres for the log: in metres below a
// kilometre, e.g. "640 m", else in kilometres to a tenth, e.g. "1.2 km"
// or "5 km".
func DistanceText(meters float64) string {
	const metersPerKm, tenths = 1000, 10

	if math.Round(meters) < metersPerKm {
		return fmt.Sprintf("%.0f m", meters)
	}

	return strconv.FormatFloat(math.Round(meters/metersPerKm*tenths)/tenths, 'f', -1, 64) +
		" km"
}

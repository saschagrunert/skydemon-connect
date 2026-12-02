// Package nmea encodes positions as NMEA 0183 sentences (RMC, GGA, GSA), the
// format serial GPS receivers send.
package nmea

import (
	"math"
	"strconv"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/position"
)

const (
	minutesPerDegree = 60
	// Minutes are printed with 5 decimals, and counted in those units so
	// that 59.999996' carries into the degrees instead of printing as 60.
	minuteUnits          = 100_000
	unitsPerDegree       = minutesPerDegree * minuteUnits
	latitudeDegreeWidth  = 2
	longitudeDegreeWidth = 3
	minuteWidth          = 2
	minuteDecimals       = 5
	trackDecimals        = 1
	speedDecimals        = 1
	altDecimals          = 1
)

// gsa is the GSA sentence, the same for every fix, see Sentences.
const gsa = "$GPGSA,A,3,01,02,03,04,05,06,07,08,09,10,,,1.2,0.8,0.9*30\r\n"

// Sentences returns RMC, GGA and GSA sentences for one fix at time t, each
// terminated by CRLF.
//
// A sim has no satellites, but some receivers and EFBs ignore fixes without
// them, so GGA and GSA describe a plausible good 3D fix: GGA fix quality 1
// (GPS), 10 satellites, HDOP 0.8 and a geoid separation of 0 (the altitude
// is MSL already); GSA automatic 3D mode with satellites 01-10 and PDOP 1.2,
// HDOP 0.8, VDOP 0.9.
func Sentences(s position.Sample, t time.Time) string {
	return string(AppendSentences(nil, s, t))
}

// AppendSentences appends the sentences of Sentences to dst and returns
// the result: written 30 times a second, they need no allocation of their
// own once dst has room.
func AppendSentences(dst []byte, s position.Sample, t time.Time) []byte {
	t = t.UTC()

	start := len(dst)
	dst = append(dst, "$GPRMC,"...)
	dst = t.AppendFormat(dst, "150405.00")
	dst = append(dst, ",A,"...)
	dst = appendPosition(dst, s)
	dst = appendField(dst, position.Round(s.GSKnots, speedDecimals), speedDecimals)
	dst = appendField(dst, position.RoundAngle(s.TrackTrue, trackDecimals), trackDecimals)
	dst = t.AppendFormat(append(dst, ','), "020106")
	dst = appendEnd(append(dst, ",,,A"...), start)

	start = len(dst)
	dst = append(dst, "$GPGGA,"...)
	dst = t.AppendFormat(dst, "150405.00")
	dst = appendPosition(append(dst, ','), s)
	dst = append(dst, ",1,10,0.8"...)
	dst = appendField(dst, position.Round(s.AltM, altDecimals), altDecimals)
	dst = appendEnd(append(dst, ",M,0.0,M,,"...), start)

	return append(dst, gsa...)
}

// appendField appends a comma and v with decimals places, as fmt's %.*f
// prints it.
func appendField(dst []byte, v float64, decimals int) []byte {
	const bits = 64 // a float64

	return strconv.AppendFloat(append(dst, ','), v, 'f', decimals, bits)
}

// appendPosition appends the latitude and the longitude of s, see
// appendCoordinate.
func appendPosition(dst []byte, s position.Sample) []byte {
	dst = appendCoordinate(dst, s.Lat, latitudeDegreeWidth, 'N', 'S')

	return appendCoordinate(append(dst, ','), s.Lon, longitudeDegreeWidth, 'E', 'W')
}

// appendEnd ends the sentence that starts at dst[start], with its "$":
// its checksum and CRLF.
func appendEnd(dst []byte, start int) []byte {
	const hex = "0123456789ABCDEF"

	cs := checksum(dst[start+1:])

	return append(dst, '*', hex[cs>>4], hex[cs&0xF], '\r', '\n')
}

// checksum returns the XOR checksum of a sentence body (the text between
// "$" and "*").
func checksum(body []byte) byte {
	var cs byte
	for _, c := range body {
		cs ^= c
	}

	return cs
}

// appendCoordinate appends an angle as NMEA (d)ddmm.mmmmm,H with degWidth
// degree digits and the hemisphere letter pos or neg. A value that rounds
// to zero gets pos, so that there is no "0000.00000,S".
func appendCoordinate(dst []byte, v float64, degWidth int, pos, neg byte) []byte {
	units, negative := position.Units(v, unitsPerDegree, math.Round)

	hemisphere := pos
	if negative {
		hemisphere = neg
	}

	minutes := units % unitsPerDegree

	dst = appendPadded(dst, units/unitsPerDegree, degWidth)
	dst = appendPadded(dst, minutes/minuteUnits, minuteWidth)
	dst = appendPadded(append(dst, '.'), minutes%minuteUnits, minuteDecimals)

	return append(dst, ',', hemisphere)
}

// appendPadded appends n, not negative, with leading zeros to width
// digits, as fmt's %0*d prints it.
func appendPadded(dst []byte, n int64, width int) []byte {
	const base = 10

	for digits, limit := 1, int64(base); digits < width; digits, limit = digits+1, limit*base {
		if n < limit {
			dst = append(dst, '0')
		}
	}

	return strconv.AppendInt(dst, n, base)
}

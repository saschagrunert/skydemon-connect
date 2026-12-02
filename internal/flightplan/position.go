package flightplan

import (
	"fmt"
	"math"
	"strconv"
	"strings"

	"github.com/saschagrunert/skydemon-connect/internal/position"
)

// A position as SkyDemon writes it, "N505157.30 E0070833.90": the
// hemisphere's letter, the degrees, the minutes and the seconds, to the
// hundredth, of latitude and of longitude. Format writes it, Parse reads
// it.

const (
	// hundredths: SkyDemon writes seconds to two decimals.
	hundredths = 100
)

// Position is lat and lon as SkyDemon writes a position, to the
// hundredth of a second, e.g. "N505157.30 E0070833.90".
func Position(lat, lon float64) string {
	return formatAngle(lat, 'N', 'S', latDegDigits) + " " + formatAngle(lon, 'E', 'W', lonDegDigits)
}

// formatAngle is v in degrees, of degDigits digits, minutes and seconds,
// after its hemisphere's letter.
func formatAngle(v float64, pos, neg byte, degDigits int) string {
	const perMinute, perDegree = 60 * hundredths, secondsPerDegree * hundredths

	total, negative := position.Units(v, perDegree, math.Round)

	hemisphere := pos
	if negative {
		hemisphere = neg
	}

	deg, rest := total/perDegree, total%perDegree
	minutes, sec := rest/perMinute, rest%perMinute

	return fmt.Sprintf("%c%0*d%02d%02d.%02d", hemisphere, degDigits, deg, minutes,
		sec/hundredths, sec%hundredths)
}

const (
	// positionParts: latitude and longitude.
	positionParts = 2
	latDegDigits  = 2
	lonDegDigits  = 3
	maxLat        = 90
	maxLon        = 180
)

// parsePosition parses "N452346.00 E0115053.00": degrees, minutes and seconds.
func parsePosition(s string) (float64, float64, error) {
	parts := strings.Fields(s)
	if len(parts) != positionParts {
		return 0, 0, fmt.Errorf("%w %q", errBadPosition, s)
	}

	lat, latErr := angle(parts[0], 'N', 'S', latDegDigits, maxLat)
	lon, lonErr := angle(parts[1], 'E', 'W', lonDegDigits, maxLon)

	if latErr != nil || lonErr != nil {
		return 0, 0, fmt.Errorf("%w %q", errBadPosition, s)
	}

	return lat, lon, nil
}

const (
	minuteDigits     = 2
	minutesPerDegree = 60
	secondsPerDegree = 3600
)

// angle parses one hemisphere letter, then degDigits digits of degrees, two
// of minutes and the seconds, with decimals.
func angle(s string, pos, neg byte, degDigits int, limit float64) (float64, error) {
	if !plain(s, degDigits) {
		return 0, errBadPosition
	}

	sign, err := hemisphere(s[0], pos, neg)
	if err != nil {
		return 0, err
	}

	num := s[1:]

	// plain made sure of the digits: Atoi can't fail, and ParseFloat only
	// on seconds too large, as +Inf, which the check below refuses.
	deg, _ := strconv.Atoi(num[:degDigits])
	minutes, _ := strconv.Atoi(num[degDigits : degDigits+minuteDigits])
	sec, _ := strconv.ParseFloat(num[degDigits+minuteDigits:], 64)

	if minutes >= minutesPerDegree || sec >= minutesPerDegree {
		return 0, errBadPosition
	}

	v := float64(deg) + float64(minutes)/minutesPerDegree + sec/secondsPerDegree
	if v > limit {
		return 0, errBadPosition
	}

	return sign * v, nil
}

// plain reports whether s, after its letter, is degDigits digits, two
// more of minutes, and at least two of seconds, with decimals. Atoi and
// ParseFloat would also take a sign, ParseFloat an exponent: "N-10000.00"
// or "N45000+1.5" is no position.
func plain(s string, degDigits int) bool {
	if len(s) < 1+degDigits+minuteDigits+minuteDigits {
		return false
	}

	whole, frac, _ := strings.Cut(s[1+degDigits+minuteDigits:], ".")

	return len(whole) >= minuteDigits && digits(s[1:1+degDigits+minuteDigits]+whole) && digits(frac)
}

// digits reports whether s is decimal digits only.
func digits(s string) bool {
	for _, c := range []byte(s) {
		if c < '0' || c > '9' {
			return false
		}
	}

	return true
}

// hemisphere is 1 for pos, -1 for neg.
func hemisphere(c, pos, neg byte) (float64, error) {
	switch c {
	case pos:
		return 1, nil
	case neg:
		return -1, nil
	default:
		return 0, errBadPosition
	}
}

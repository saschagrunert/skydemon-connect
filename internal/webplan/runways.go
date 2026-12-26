package webplan

import (
	"fmt"
	"regexp"
	"strconv"
	"strings"

	"github.com/saschagrunert/skydemon-connect/internal/distances"
	"github.com/saschagrunert/skydemon-connect/internal/position"
)

// A runway is flown from either side, which its number tells: ten degrees
// each, so that those of its two ends differ by half of all.
const (
	tenDegrees = 10
	numbers    = 36
	opposite   = numbers / 2
)

// runwayRE matches a runway's number, in a file also without its 0, and what
// tells it from another one: "L", or "G" for the grass one beside it.
var runwayRE = regexp.MustCompile(`^(0?[1-9]|[12]\d|3[0-6])([A-Z]?)$`)

// runwayNumber is the number of a runway's name and what follows it, not ok
// for one without.
func runwayNumber(name string) (int, string, bool) {
	match := runwayRE.FindStringSubmatch(name)
	if match == nil {
		return 0, "", false
	}

	number, err := strconv.Atoi(match[1])

	return number, match[2], err == nil
}

// runwayName is a runway's of a number, e.g. "08L".
func runwayName(number int, side string) string { return fmt.Sprintf("%02d%s", number, side) }

// otherEnd is the number of a runway's other end, and what follows that.
func otherEnd(number int, side string) (int, string) {
	switch side {
	case "L":
		side = "R"
	case "R":
		side = "L"
	}

	return (number+opposite-1)%numbers + 1, side
}

// The parts of a runway in the file, a space between them: the number of the
// end with the lower one, its length in metres, its surface as
// distances.Surface has it, by how many degrees its course, true, is more
// than ten times the number, how many metres the other end is higher, and how
// many the threshold is displaced at the lower and at the other end. One that
// isn't known is empty, and the empty ones at the end are left out, e.g.
// "08 1400 asphalt 4 4  234".
const (
	runwayNameAt = iota
	runwayLengthAt
	runwaySurfaceAt
	runwayCourseAt
	runwayHigherAt
	runwayLowerThresholdAt
	runwayOtherThresholdAt
	runwayParts
)

// runwaysOf are the runways of an airfield as the file has them, each by its
// two ends, or by one without a name where its number isn't known: from which
// side it is flown isn't then either. One that can't be read is left out.
func runwaysOf(text string) []distances.End {
	var out []distances.End

	for one := range strings.SplitSeq(text, ",") {
		parts := strings.Split(one, " ")
		if len(parts) > runwayParts {
			continue
		}

		var values [runwayParts]*float64

		for i, part := range parts {
			v, err := strconv.ParseFloat(part, degreesBits)
			if err == nil {
				values[i] = &v
			}
		}

		if length := values[runwayLengthAt]; length != nil && *length > 0 {
			surface := distances.Unknown
			if len(parts) > runwaySurfaceAt {
				surface = distances.Surface(parts[runwaySurfaceAt])
			}

			out = append(out, endsIn(parts[runwayNameAt], surface, &values)...)
		}
	}

	return out
}

// endsIn are the ends of a runway of the file by its parts.
func endsIn(name string, surface distances.Surface, values *[runwayParts]*float64) []distances.End {
	value := func(i int) float64 {
		if values[i] == nil {
			return 0
		}

		return *values[i]
	}
	lower, other := value(runwayLowerThresholdAt), value(runwayOtherThresholdAt)
	end := distances.End{
		Name: "", Course: nil, LengthM: value(runwayLengthAt), ThresholdM: max(lower, other),
		Surface: surface, UpPercent: nil, Own: false,
	}

	number, side, ok := runwayNumber(name)
	if !ok {
		return []distances.End{end}
	}

	course := position.Norm360(float64(number*tenDegrees) + value(runwayCourseAt))
	back := end

	end.Name, end.Course, end.ThresholdM = runwayName(number, side), &course, lower
	number, side = otherEnd(number, side)
	back.Name, back.ThresholdM = runwayName(number, side), other
	back.Course = new(position.Norm360(course + position.FullCircle/2))

	if higher := values[runwayHigherAt]; higher != nil {
		end.UpPercent = new(*higher / end.LengthM * percents)
		back.UpPercent = new(-*higher / end.LengthM * percents)
	}

	return []distances.End{end, back}
}

package main

import (
	"cmp"
	"fmt"
	"math"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"unicode"

	"github.com/saschagrunert/skydemon-connect/internal/distances"
	"github.com/saschagrunert/skydemon-connect/internal/position"
)

const (
	// leastM is the length of a runway: a shorter one is a helipad.
	leastM = 150
	// A runway's number counts ten degrees, and there are 36 of them, half
	// of which its other end has more.
	tenDegrees = 10
	numbers    = 36
	opposite   = numbers / 2
	// mostOff is how far a course may be off the number, in degrees, as the
	// number is by the magnetic pole: one farther off is another end's, or a
	// slip.
	mostOff = 45
)

// runwayColumns are those of runways.csv that runwayOf reads.
func runwayColumns() []string {
	return []string{
		"airport_ident", "length_ft", "surface", "closed",
		"le_ident", "le_elevation_ft", "le_heading_degT", "le_displaced_threshold_ft",
		"he_ident", "he_elevation_ft", "he_heading_degT", "he_displaced_threshold_ft",
	}
}

// runway is one of an airfield, by OurAirports' ident of that.
type runway struct {
	ident   string
	lengthM int
	// text is it as the file has it, see webplan's runwaysOf.
	text string
}

// runwayOf is the runway of a line of runways.csv: one that isn't of use to
// an aircraft with wheels is left out.
func runwayOf(r row) (runway, bool) {
	surface := surfaceOf(r("surface"))
	feet := number(r("length_ft"))

	if r("closed") == "1" || surface == water || feet == nil ||
		strings.HasPrefix(r("le_ident"), "H") {
		return runway{}, false
	}

	length := int(math.Round(*feet * position.FeetToMeters))
	if length < leastM {
		return runway{}, false
	}

	lower, higher := endOf(r, "le_"), endOf(r, "he_")

	switch {
	case higher.number == 0:
		higher.number, higher.side = other(lower.number), otherSide(lower.side)
	case lower.number == 0:
		lower.number, lower.side = other(higher.number), otherSide(higher.side)
	}

	if lower.number > higher.number {
		lower, higher = higher, lower
	}

	parts := []string{
		"", strconv.Itoa(length), string(surface), "", "",
		metres(lower.displacedFt), metres(higher.displacedFt),
	}

	if lower.number != 0 {
		parts[0] = fmt.Sprintf("%02d%s", lower.number, lower.side)
		parts[3] = courseOff(&lower, &higher)
		parts[4] = higherBy(&lower, &higher)
	}

	return runway{
		ident: r("airport_ident"), lengthM: length,
		text: strings.TrimRight(strings.Join(parts, " "), " "),
	}, true
}

// end is one of a runway's, with a number of 0 where that isn't known, and
// nil for each value that isn't.
type end struct {
	number                           int
	side                             string
	course, elevationFt, displacedFt *float64
}

// numberRE matches a runway's number, some without their 0, and what tells it
// from another one: not the points of the compass that some have.
var numberRE = regexp.MustCompile(`^(0?[1-9]|[12]\d|3[0-6])([A-Z]?)$`)

// endOf is the end of a line whose columns begin with a prefix.
func endOf(r row, prefix string) end {
	out := end{
		number: 0, side: "", course: number(r(prefix + "heading_degT")),
		elevationFt: number(r(prefix + "elevation_ft")),
		displacedFt: number(r(prefix + "displaced_threshold_ft")),
	}

	if match := numberRE.FindStringSubmatch(strings.ToUpper(r(prefix + "ident"))); match != nil {
		out.number, _ = strconv.Atoi(match[1])
		out.side = match[2]
	}

	return out
}

// other is the number of a runway's other end, 0 for that of none.
func other(number int) int {
	if number == 0 {
		return 0
	}

	return (number+opposite-1)%numbers + 1
}

// otherSide is what tells a runway from another at its other end.
func otherSide(side string) string {
	return map[string]string{"L": "R", "R": "L"}[side] + strings.Trim(side, "LR")
}

// courseOff is by how many degrees the course of the lower end is more than
// its number says, by either end's, "" for not known or none to believe.
func courseOff(lower, higher *end) string {
	course := lower.course
	if course == nil && higher.course != nil {
		course = new(*higher.course - opposite*tenDegrees)
	}

	if course == nil {
		return ""
	}

	off := math.Round(math.Remainder(*course-float64(lower.number*tenDegrees),
		position.FullCircle))
	if math.Abs(off) > mostOff {
		return ""
	}

	return strconv.Itoa(int(off))
}

// higherBy is how many metres the higher end, by its number, is above the
// lower one, "" for not known.
func higherBy(lower, higher *end) string {
	from, to := lower.elevationFt, higher.elevationFt
	if from == nil || to == nil {
		return ""
	}

	return strconv.Itoa(int(math.Round((*to - *from) * position.FeetToMeters)))
}

// metres are those of feet, whole, "" for none.
func metres(feet *float64) string {
	if feet == nil || *feet < 1 {
		return ""
	}

	return strconv.Itoa(int(math.Round(*feet * position.FeetToMeters)))
}

// number is a value of a line, nil for none.
func number(s string) *float64 {
	v, err := strconv.ParseFloat(s, 64)
	if err != nil {
		return nil
	}

	return &v
}

// withRunways gives places their runways, the longest first.
func withRunways(places []place, runways []runway) {
	slices.SortStableFunc(
		runways,
		func(a, b runway) int { return cmp.Compare(b.lengthM, a.lengthM) },
	)

	byIdent := map[string][]string{}
	for _, one := range runways {
		byIdent[one.ident] = append(byIdent[one.ident], one.text)
	}

	for i := range places {
		places[i].runways = strings.Join(byIdent[places[i].ident], ",")
	}
}

// water is the surface of a runway for seaplanes.
const water distances.Surface = "water"

// material is a surface with the words for it.
type material struct {
	Of    distances.Surface
	Words []string
}

// surfaces are those told apart, as the lists of each country write them: of
// a runway of two, e.g. "ASPH-TURF", the first of these is it, on which more
// is needed. "G" alone is grass for some and gravel for others, and stands
// for neither.
func surfaces() []material {
	return []material{
		{water, []string{"WATER", "WAT"}},
		{distances.Ice, []string{"ICE"}},
		{distances.Snow, []string{"SNOW", "SNO"}},
		{distances.Grass, []string{"GRASS", "GRS", "GRAS", "GRASSED", "TURF", "SOD"}},
		{distances.Sand, []string{"SAND", "SAN"}},
		{distances.Earth, []string{
			"EARTH", "DIRT", "SOIL", "GROUND", "CLAY", "CLA", "TER", "GRE", "LAT",
			"MUD", "LOAM", "SILT",
		}},
		{distances.Gravel, []string{
			"GRAVEL", "GVL", "GRVL", "GRV", "CRUSHED", "CINDERS", "COR", "CORAL", "PIÇARRA",
		}},
		{distances.Paved, []string{"PAVED", "PEM", "PER", "HARD"}},
		{distances.Asphalt, []string{
			"ASPHALT", "ASPH", "ASP", "ASFALT", "BIT", "BITUMEN", "TAR", "TARMAC",
		}},
		{distances.Concrete, []string{"CONCRETE", "CONC", "CON"}},
	}
}

// surfaceOf is what a runway is made of, unknown where no word says it. One of
// asphalt and concrete is paved.
func surfaceOf(s string) distances.Surface {
	said := strings.FieldsFunc(
		strings.ToUpper(s),
		func(r rune) bool { return !unicode.IsLetter(r) },
	)
	found := distances.Unknown

	for _, one := range surfaces() {
		if !slices.ContainsFunc(one.Words, func(word string) bool {
			return slices.Contains(said, word)
		}) {
			continue
		}

		if found == distances.Asphalt {
			return distances.Paved
		}

		if found == distances.Unknown {
			found = one.Of
		}
	}

	return found
}

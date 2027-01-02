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
		"airport_ident", "length_ft", "surface", "closed", "lighted",
		"le_ident", "le_elevation_ft", "le_heading_degT", "le_displaced_threshold_ft",
		"he_ident", "he_elevation_ft", "he_heading_degT", "he_displaced_threshold_ft",
	}
}

// runway is one of an airfield, by OurAirports' ident of that.
type runway struct {
	ident   string
	lengthM int
	// isLit is whether it has lights, by OurAirports: many that do aren't marked.
	isLit bool
	// parts are it as the file has it, see webplan's runwaysOf.
	parts []string
}

// The parts of a runway that others need: its number, "" where not known, what it
// is made of, by how many degrees its course is more than the number says, see
// courseOff, by how many metres the other end is higher than the lower one, and how
// many its threshold is displaced at the lower and at the other end.
const (
	nameAt    = 0
	surfaceAt = 2
	courseAt  = 3
	slopeAt   = 4
	lowerAt   = 5
	higherAt  = 6
)

// text is r as the file has it, without the empty parts at its end.
func (r *runway) text() string { return strings.TrimRight(strings.Join(r.parts, " "), " ") }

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

	return runway{
		ident:   r("airport_ident"),
		lengthM: length,
		isLit:   r("lighted") == "1",
		parts:   partsOf(length, surface, lower, higher),
	}, true
}

// partsOf are the parts of a runway between two ends, of which one may not be
// known, or both.
func partsOf(length int, surface distances.Surface, lower, higher end) []string {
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
		parts[nameAt] = fmt.Sprintf("%02d%s", lower.number, lower.side)
		parts[courseAt] = courseOff(&lower, &higher)
		parts[slopeAt] = higherBy(&lower, &higher)
	}

	return parts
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

	out.number, out.side = numberOf(strings.ToUpper(r(prefix + "ident")))

	return out
}

// numberOf is the number in the name of a runway's end, 0 without one, and what
// tells it from another one.
func numberOf(name string) (int, string) {
	match := numberRE.FindStringSubmatch(name)
	if match == nil {
		return 0, ""
	}

	number, _ := strconv.Atoi(match[1])

	return number, match[2]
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

// cell is a square of a degree.
type cell struct{ lat, lon int }

// cellOf is that of p.
func cellOf(p *place) cell { return cell{int(math.Floor(p.lat)), int(math.Floor(p.lon))} }

// near are the cells around c, itself too, across 180 degrees as well.
func (c cell) near() []cell {
	const (
		around = 3
		east   = 180
	)

	var out []cell

	for lat := c.lat - around; lat <= c.lat+around; lat++ {
		for lon := c.lon - around; lon <= c.lon+around; lon++ {
			wrapped := (lon+east+position.FullCircle)%position.FullCircle - east
			out = append(out, cell{lat, wrapped})
		}
	}

	return out
}

// withCourses gives each runway of places whose course isn't known, but its
// number, by how much the others there are off theirs, else those of the
// airfields around: a number is magnetic, and the variation, up to 25 degrees
// and more, is about the same for all of them. Without others it stays not
// known. Half of the runways of the list have no course.
func withCourses(places []place, runways []runway) {
	cells := make(map[string]cell, len(places))
	for i := range places {
		cells[places[i].ident] = cellOf(&places[i])
	}

	known := offs{fields: map[string][]int{}, cells: map[cell][]int{}}

	var lacking []*runway

	for i := range runways {
		one := &runways[i]

		where, ok := cells[one.ident]
		if !ok || one.parts[nameAt] == "" {
			continue
		}

		off, err := strconv.Atoi(one.parts[courseAt])
		if err == nil {
			known.fields[one.ident] = append(known.fields[one.ident], off)
			known.cells[where] = append(known.cells[where], off)
		} else {
			lacking = append(lacking, one)
		}
	}

	// The same for all of a cell.
	regions := map[cell]string{}

	for _, one := range lacking {
		where := cells[one.ident]
		if _, ok := regions[where]; !ok {
			regions[where] = known.around(where)
		}

		one.parts[courseAt] = cmp.Or(middle(known.fields[one.ident]), regions[where])
	}
}

// offs are by how many degrees courses are more than their numbers say, by
// OurAirports' ident of the airfield, and by its cell.
type offs struct {
	fields map[string][]int
	cells  map[cell][]int
}

// around is the median of those around c, "" for none.
func (o *offs) around(c cell) string {
	var all []int
	for _, one := range c.near() {
		all = append(all, o.cells[one]...)
	}

	return middle(all)
}

// middle is the median of values, "" for none.
func middle(values []int) string {
	if len(values) == 0 {
		return ""
	}

	slices.Sort(values)

	return strconv.Itoa(values[len(values)/2])
}

// withRunways gives places their runways, the longest first.
func withRunways(places []place, runways []runway) {
	slices.SortStableFunc(
		runways,
		func(a, b runway) int { return cmp.Compare(b.lengthM, a.lengthM) },
	)

	byIdent := map[string][]string{}
	for _, one := range runways {
		byIdent[one.ident] = append(byIdent[one.ident], one.text())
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

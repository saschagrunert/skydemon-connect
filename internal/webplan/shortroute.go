package webplan

import (
	"fmt"
	"regexp"
	"strings"

	"github.com/saschagrunert/skydemon-connect/internal/flightplan"
	"github.com/saschagrunert/skydemon-connect/internal/forms"
	"github.com/saschagrunert/skydemon-connect/internal/position"
)

// A flight's route alone goes on as the text a pilot could type, see paste.go:
// short enough for a code that a phone's camera reads, and without people, weights
// and the aircraft. Another pilot's page reads it, which has none of the files
// opened here, so each point goes by its code only where such a page finds it by
// that, and as a position else. What a pilot called a waypoint of their own stays
// here with that.

// usualKt is the speed beside an altitude, which a flight plan has in one word,
// where none is known: it isn't read.
const usualKt = 100

// oneWordRE is a name that can stand in a route as it is.
var oneWordRE = regexp.MustCompile(`^[A-Za-z]{3,20}$`)

// shortPoint is a point of a route with the words it may go by, the last one its
// position, of which it goes by the first left.
type shortPoint struct {
	*flightplan.Point

	Words   []string
	WithinM float64
}

// shortRoute answers shortRoute.
func (p *Planner) shortRoute(arg GroundArg) (ShortRoute, error) {
	// The same in any air, as in skydemon.
	picked, err := p.pickOf(arg.Flight, arg.Picks, nil)
	if err != nil {
		return ShortRoute{}, err
	}

	r := p.formRoute(picked)
	level, _ := r.PlannedLevel()

	speed, ok := r.Performance.TrueAirspeedAt(level)
	if !ok {
		speed = usualKt
	}

	return ShortRoute{Text: p.shortText(p.shortPoints(r), int(speed))}, nil
}

// shortPoints are the points of r, one where two are at the same place.
func (p *Planner) shortPoints(r *flightplan.Route) []shortPoint {
	out := make([]shortPoint, 0, len(r.Points))

	for i := range r.Points {
		point := &r.Points[i]

		if n := len(out); n > 0 && position.DistanceM(
			out[n-1].Lat, out[n-1].Lon, point.Lat, point.Lon) <= fixWithinM {
			continue
		}

		one := shortPoint{Point: point, Words: nil, WithinM: reportingWithinM}

		name := p.pointOf(point)
		if point.Aerodrome {
			one.WithinM = airfieldWithinM

			field := p.airfield(point)
			name.ID, name.Coded, name.Name = field.ID, field.Coded, field.Name
		}

		// No other page knows the example's.
		if point.Aerodrome || p.places != nil && !p.places.Example {
			if name.Coded {
				one.Words = append(one.Words, name.ID)
			}

			if oneWordRE.MatchString(name.Name) {
				one.Words = append(one.Words, name.Name)
			}
		}

		one.Words = append(one.Words, forms.PreciseCoordinates(point.Lat, point.Lon))
		out = append(out, one)
	}

	return out
}

// shortText is the text of a route that a page without the files opened here
// reads as the same points, "" where there is none.
func (p *Planner) shortText(points []shortPoint, speedKt int) string {
	other := New(p.version)
	other.places = p.places

	// All that the points may go by is looked for at once, as that takes long.
	var all []string
	for i := range points {
		all = append(all, points[i].Words...)
	}

	named := other.named(all)

	for {
		text := routeWords(points, speedKt)
		words := wordsOf(text)

		off := len(points) - 1
		if len(words) >= minPoints {
			read := other.readWords(words, named)
			off = firstOff(&read, points)
		}

		if off < 0 {
			// Again with what is a name only of several words of it.
			if read := other.readText(text); firstOff(&read, points) < 0 {
				return text
			}

			off = 0
		}

		// What isn't read there goes by its next word, or the next that has one.
		for off < len(points) && len(points[off].Words) == 1 {
			off++
		}

		if off == len(points) {
			return ""
		}

		points[off].Words = points[off].Words[1:]
	}
}

// firstOff is the first of points that a text wasn't read as, -1 for none.
func firstOff(read *pastedText, points []shortPoint) int {
	for i := range points {
		if i >= len(read.Points) {
			return i
		}

		is, want := &read.Points[i], points[i]
		if position.DistanceM(is.Lat, is.Lon, want.Lat, want.Lon) > want.WithinM {
			return i
		}
	}

	if len(read.Points) > len(points) || len(read.Unknown) > 0 || !read.Whole {
		return 0
	}

	return -1
}

// routeWords is the route of points as text, each by the first of its words, with
// the altitudes as a flight plan has them: the first behind the departure, and
// another behind the point it changes at.
func routeWords(points []shortPoint, speedKt int) string {
	words, level := make([]string, len(points)), ""

	for i := range points {
		words[i] = points[i].Words[0]

		for j := i + 1; j < len(points); j++ {
			next := levelWord(points[j].Point, speedKt)
			if next != "" && next != level {
				level = next
				words[i] += "/" + next
			}

			// The first legs without one are at the first there is, as the page reads it.
			if level != "" {
				break
			}
		}
	}

	return strings.Join(words, " ")
}

// levelWord is the altitude to a point with the speed, as N0110A045, "" for none.
func levelWord(point *flightplan.Point, speedKt int) string {
	level := (point.LevelFt + feetPerFlightLevel/2) / feetPerFlightLevel
	if level <= 0 {
		return ""
	}

	letter := 'A'
	if point.FlightLevel {
		letter = 'F'
	}

	return fmt.Sprintf("N%04d%c%03d", speedKt, letter, level)
}

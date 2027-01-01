package webplan

import (
	"cmp"
	"math"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"unicode/utf8"

	"github.com/saschagrunert/skydemon-connect/internal/flightplan"
	"github.com/saschagrunert/skydemon-connect/internal/forms"
	"github.com/saschagrunert/skydemon-connect/internal/ident"
	"github.com/saschagrunert/skydemon-connect/internal/position"
)

// The search for a point by what the pilot types: a code, a name or a position.
// It knows the airfields, the radio aids and the reporting points of the file of
// airports, and the names of points of files opened, see knownNames.

const (
	// maxFound is how many points are offered, as many as a phone shows beside
	// its keyboard.
	maxFound = 5
	// farthestNM is how much longer a point may make a route and be offered: one
	// of the same code on another continent isn't meant.
	farthestNM = 500
	// leastCode and leastName are how many letters a code or a name has to begin
	// with to be offered. A whole code is one with a single letter, too, as E.
	leastCode = 2
	leastName = 3
	// sharedWithinNM is how far off a whole code that many points share is still
	// what is typed, see sharesCode: further off it may be the start of another.
	sharedWithinNM = 50
	// sharedLetters is how long the codes are that many radio aids share.
	sharedLetters = 2
)

// match is how well a point is what is typed, the best first.
type match int

const (
	matchCode match = iota
	matchName
	matchCodeStart
	matchNameStart
	matchWordStart
	noMatch
)

// from is m of a point that is nm off, or makes the way so much longer: a code
// that many share is as the start of one there, unless it is near.
func (m match) from(isShared bool, nm float64) match {
	if isShared && nm > sharedWithinNM {
		return max(m, matchCodeStart)
	}

	return m
}

// candidate is a point that may be what is typed.
type candidate struct {
	Point *flightplan.Point
	Kind  PointKind
	// Ident is what it is called where pointOf has nothing for it.
	Ident string
	Match match
	// Small is whether it is an airfield without runways, which comes after the
	// others that match as well.
	Small bool
	// Shared is whether its code is what is typed, and many points have that.
	Shared bool
	// Fields are as in place.
	Fields string
	// At, MoreNM and Here are as in FoundPoint.
	At     int
	MoreNM float64
	Here   bool
}

// find answers find.
func (p *Planner) find(arg FindPointsArg) (FoundPoints, error) {
	if len(arg.Points) < minPoints || len(arg.Points) > maxPoints {
		return FoundPoints{}, problem(ProblemBadCall, strconv.Itoa(len(arg.Points))+" points")
	}

	all := p.candidates(arg.Text)
	for i := range all {
		one := &all[i]
		one.At, one.MoreNM = leastDetour(one.Point, arg.Points)
		one.Match = one.Match.from(one.Shared, one.MoreNM)
		one.Here = isAmong(arg.Points, &RoutePoint{
			Own: nil, Lat: one.Point.Lat, Lon: one.Point.Lon, Kind: one.Kind,
			ID: one.Ident, Coded: true, Name: "",
			LevelFt: 0, FlightLevel: false, LevelAtEnd: false, NM: 0,
		})
	}

	slices.SortStableFunc(all, func(a, b candidate) int {
		return cmp.Or(
			cmp.Compare(a.Match, b.Match), compareBools(a.Small, b.Small),
			compareBools(a.Here, b.Here),
			cmp.Compare(a.MoreNM, b.MoreNM),
		)
	})

	out := FoundPoints{Found: nil}

	for i := range all {
		if len(out.Found) == maxFound {
			break
		}

		one, ok := p.foundPoint(&all[i], arg.Points)
		// A file opened may have a point that the file of airports has as well.
		if !ok || slices.ContainsFunc(out.Found, func(o FoundPoint) bool {
			return o.Point.isSame(&one.Point)
		}) {
			continue
		}

		out.Found = append(out.Found, one)
	}

	return out, nil
}

// compareBools has what isn't so first.
func compareBools(a, b bool) int {
	switch {
	case a == b:
		return 0
	case b:
		return -1
	}

	return 1
}

// pointAt answers pointAt: what a place on a map is that the pilot puts a point
// of a route at, of the points known up to so far from there the nearest, else
// that position. An airfield without runways is none, as a map has dozens, nor
// is a waypoint of instrument flight, which a chart for VFR doesn't show.
func (p *Planner) pointAt(arg PointAtArg) (RoutePoint, error) {
	if !position.ValidLatLon(arg.Lat, arg.Lon) {
		return RoutePoint{}, problem(ProblemBadCall, "no position")
	}

	var best *place

	least := arg.NM * position.MetersPerNM

	p.eachPoint(func(one *place) {
		// Most are far off: without a look at how far.
		if one.Small || one.Fix || position.LatDistanceM(one.Lat, arg.Lat) > least {
			return
		}

		if m := position.DistanceM(one.Lat, one.Lon, arg.Lat, arg.Lon); m <= least {
			// Of two at one place the first, see eachPoint.
			if best == nil || m < least {
				best, least = one, m
			}
		}
	})

	point, called := filePoint(arg.Lat, arg.Lon, PointWaypoint), ""
	if best != nil {
		point, called = filePoint(best.Lat, best.Lon, best.Kind), cmp.Or(best.Code, best.Name)
	}

	name := p.pointOf(point)

	return RoutePoint{
		Own: nil, Lat: point.Lat, Lon: point.Lon, Kind: name.Kind,
		ID:    cmp.Or(name.ID, called, forms.PreciseCoordinates(point.Lat, point.Lon)),
		Coded: name.Coded, Name: name.Name,
		LevelFt: 0, FlightLevel: false, LevelAtEnd: false, NM: 0,
	}, nil
}

// foundPoint is c as the page is told of it, at the altitude of the leg it is
// put into, and whether it is to be offered.
func (p *Planner) foundPoint(c *candidate, points []RoutePoint) (FoundPoint, bool) {
	name := p.pointOf(c.Point)
	if c.MoreNM > farthestNM || c.Small && name.ID != c.Ident {
		// A heliport on an airfield is called by that, see places.at.
		return FoundPoint{}, false
	}

	leg := &points[c.At]
	out := FoundPoint{
		Point: RoutePoint{
			Own: nil, Lat: c.Point.Lat, Lon: c.Point.Lon, Kind: name.Kind,
			ID: cmp.Or(name.ID, c.Ident), Coded: name.Coded, Name: name.Name,
			LevelFt: leg.LevelFt, FlightLevel: leg.FlightLevel, LevelAtEnd: leg.LevelAtEnd,
			NM: 0,
		},
		At: c.At, MoreNM: tenth(c.MoreNM), Here: false,
	}

	out.Here = isAmong(points, &out.Point)

	return out, true
}

// isAmong reports whether one is a point of points already.
func isAmong(points []RoutePoint, one *RoutePoint) bool {
	return slices.ContainsFunc(points, func(o RoutePoint) bool { return o.isSame(one) })
}

// isSame reports whether two points are one: of the same name about there, as
// SkyDemon and the file of airports have each a little elsewhere, or at the same
// place.
func (p *RoutePoint) isSame(other *RoutePoint) bool {
	away := position.DistanceM(p.Lat, p.Lon, other.Lat, other.Lon)

	return away <= atPointM || p.Coded && other.Coded && p.ID == other.ID && p.Kind == other.Kind &&
		away <= airfieldWithinM
}

// leastDetour is before which of points one is put in for the least way more,
// and how much that is, in NM.
func leastDetour(one *flightplan.Point, points []RoutePoint) (int, float64) {
	best, least := 1, math.Inf(1)
	before := position.DistanceM(points[0].Lat, points[0].Lon, one.Lat, one.Lon)

	for i := 1; i < len(points); i++ {
		a, b := &points[i-1], &points[i]
		after := position.DistanceM(one.Lat, one.Lon, b.Lat, b.Lon)

		more := before + after - position.DistanceM(a.Lat, a.Lon, b.Lat, b.Lon)
		if more < least {
			best, least = i, more
		}

		before = after
	}

	return best, max(least, 0) / position.MetersPerNM
}

// candidates are the points that may be what is typed: of a position that alone.
func (p *Planner) candidates(text string) []candidate {
	text = strings.Join(strings.Fields(text), " ")

	lat, lon, ok := positionOf(text)
	if ok {
		return []candidate{{
			Point: filePoint(lat, lon, PointWaypoint), Kind: PointWaypoint,
			Ident: strings.ToUpper(text), Match: matchCode,
		}}
	}

	want := newSought(text)
	if want.Name == "" {
		return nil
	}

	var out []candidate

	p.eachPoint(func(one *place) {
		how := min(want.matches(one.Code, one.Name), want.matchesFields(one))
		if how == noMatch {
			return
		}

		out = append(out, candidate{
			Point: filePoint(one.Lat, one.Lon, one.Kind), Kind: one.Kind,
			Ident: cmp.Or(one.Code, one.Name), Match: how, Small: one.Small,
			Shared: one.sharesCode() && strings.EqualFold(one.Code, want.Code),
		})
	})

	return out
}

// eachPoint gives take all points that have a name or a code, what the pilot's
// own files call one first.
func (p *Planner) eachPoint(take func(one *place)) {
	known := func(lat, lon float64, kind PointKind, code, name string) {
		take(&place{
			Kind:        kind,
			Code:        code,
			Name:        name,
			Lat:         lat,
			Lon:         lon,
			Small:       false,
			Reports:     false,
			Fix:         false,
			ElevationFt: nil,
			Runways:     "",
			Country:     "",
			Fields:      "",
		})
	}

	for i := range p.known.Own {
		one := &p.known.Own[i]
		known(one.Lat, one.Lon, PointUserWaypoint, one.Identifier, one.Name)
	}

	for i := range p.known.Points {
		one := &p.known.Points[i]
		known(one.Lat, one.Lon, cmp.Or(p.kindOf(one), PointWaypoint), one.Ident, one.Name)
	}

	if p.places == nil {
		return
	}

	for i := range p.places.All {
		take(&p.places.All[i])
	}
}

// sought is what is typed, as it is compared: in capitals A-Z and digits, its
// words apart by single spaces.
type sought struct{ Code, Name string }

func newSought(text string) sought {
	return sought{Code: strings.ToUpper(text), Name: ident.Plain(text, ident.MaxName)}
}

// matches is how well a point of the code and the name is what is sought.
func (s *sought) matches(code, name string) match {
	if code != "" && strings.EqualFold(code, s.Code) {
		return matchCode
	}

	byName := s.matchesName(name)
	if byName > matchCodeStart && len(s.Code) >= leastCode && len(code) > len(s.Code) &&
		strings.EqualFold(code[:len(s.Code)], s.Code) {
		return matchCodeStart
	}

	return byName
}

// matchesFields is how well a reporting point is what is sought by the airfields
// it is for: all of EDSB's for that, and its E alone for "EDSB E" or "E EDSB".
func (s *sought) matchesFields(one *place) match {
	if one.Fields == "" {
		return noMatch
	}

	first, second, both := strings.Cut(s.Code, " ")
	if both && !one.isFor(first) {
		first, second = second, first
	}

	switch {
	case !one.isFor(first):
		return noMatch
	case !both:
		return matchName
	case strings.EqualFold(one.Code, second):
		return matchCode
	}

	return noMatch
}

// isFor reports whether a is a reporting point for the airfield of the code.
func (a *place) isFor(code string) bool {
	return slices.Contains(strings.Fields(a.Fields), code)
}

// sharesCode reports whether many others have the code of a point, too: as each
// airfield has its own E, and thousands of radio aids only two letters.
func (a *place) sharesCode() bool {
	return a.Kind == PointReportingPoint ||
		a.Kind == PointRadioAid && len(a.Code) <= sharedLetters
}

// matchesName is how well the name alone is what is sought.
func (s *sought) matchesName(name string) match {
	if len(s.Name) < leastName {
		return noMatch
	}

	switch word, whole := wordAt(name, s.Name); {
	case word < 0:
		return noMatch
	case word > 0:
		return matchWordStart
	case whole:
		return matchName
	}

	return matchNameStart
}

// wordAt is at which of the words of name want begins, -1 for none, and whether
// it goes on to the end of name. It is asked of tens of thousands of names with
// each letter typed, so only one with other letters than A-Z is made plain.
func wordAt(name, want string) (int, bool) {
	for i := range len(name) {
		if name[i] >= utf8.RuneSelf {
			name = ident.Plain(name, len(name))

			break
		}
	}

	word := 0

	for i := range len(name) {
		if !isLetterOrDigit(name[i]) || i > 0 && isLetterOrDigit(name[i-1]) {
			continue
		}

		if n := startsWith(name[i:], want); n >= 0 {
			return word, strings.IndexFunc(name[i+n:], func(r rune) bool {
				return isLetterOrDigit(byte(r)) //nolint:gosec // ASCII, see above
			}) < 0
		}

		word++
	}

	return -1, false
}

// startsWith is how much of text, of ASCII, want takes where that starts with
// it, else -1: a space of want's is whatever parts two words.
func startsWith(text, want string) int {
	n := 0

	for i := range len(want) {
		if want[i] == ' ' {
			before := n
			for n < len(text) && !isLetterOrDigit(text[n]) {
				n++
			}

			if n == before {
				return -1
			}

			continue
		}

		if n >= len(text) || capital(text[n]) != want[i] {
			return -1
		}

		n++
	}

	return n
}

// capital is a letter of ASCII in its capital.
func capital(c byte) byte {
	if c >= 'a' && c <= 'z' {
		return c - 'a' + 'A'
	}

	return c
}

func isLetterOrDigit(c byte) bool {
	c = capital(c)

	return c >= 'A' && c <= 'Z' || c >= '0' && c <= '9'
}

var (
	// icaoRE is a position as flight plans have it, in degrees, with minutes and
	// seconds or without: 503338N0071029E, 5033N00710E or 50N007E.
	icaoRE = regexp.MustCompile(
		`^(\d\d)(\d\d)?(\d\d)?([NS]) ?(\d{3})(\d\d)?(\d\d)?([EW])$`)
	// decimalRE is one in decimal degrees, as most maps copy it: 50.5605, 7.1747.
	decimalRE = regexp.MustCompile(`^(-?\d{1,2}\.\d+)(?:, ?| )(-?\d{1,3}\.\d+)$`)
)

// positionOf is the position that text, of single spaces, is, and whether it is
// one: also as SkyDemon writes it in its files.
func positionOf(text string) (float64, float64, bool) {
	text = strings.ToUpper(text)

	lat, lon, err := flightplan.ParsePosition(text)
	if err == nil {
		return lat, lon, true
	}

	if part := decimalRE.FindStringSubmatch(text); part != nil {
		lat, _ = strconv.ParseFloat(part[1], degreesBits)
		lon, _ = strconv.ParseFloat(part[2], degreesBits)

		return lat, lon, position.ValidLatLon(lat, lon)
	}

	part := icaoRE.FindStringSubmatch(text)
	if part == nil {
		return 0, 0, false
	}

	if (part[2] == "") != (part[6] == "") || (part[3] == "") != (part[7] == "") {
		return 0, 0, false
	}

	// As SkyDemon writes it, which reads it then.
	const none = "00"

	lat, lon, err = flightplan.ParsePosition(
		part[4] + part[1] + cmp.Or(part[2], none) + cmp.Or(part[3], none) + " " +
			part[8] + part[5] + cmp.Or(part[6], none) + cmp.Or(part[7], none))

	return lat, lon, err == nil
}

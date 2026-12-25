package simbrief

import (
	"errors"
	"fmt"
	"math"
	"regexp"
	"slices"
	"strconv"
	"strings"

	"github.com/saschagrunert/skydemon-connect/internal/flightplan"
)

// Step is a change of a plan's altitude on the way: from Points[At] on it
// is LevelFt, in feet, a flight level with FlightLevel. The change begins
// at the point, not before it, as ICAO's item 15 has it.
type Step struct {
	At, LevelFt int
	FlightLevel bool
}

// Errors of changes of altitude that are left out, see stepsOf, as the
// pilot is told them.
var (
	errStepRead   = errors.New("one can't be read")
	errStepPlace  = errors.New("it isn't clear where on the way one is")
	errStepFirst  = errors.New("they begin at another altitude than the plan")
	errStepSource = errors.New("its route and its step climbs have different ones")
	errStepNavlog = errors.New("its navlog is at other altitudes")
)

// mark is a point an OFP names, with the altitude from there on, in feet,
// 0 for none, and ICAO's level of it, "" for none.
type mark struct {
	name    string
	at      place
	levelFt int
	icao    string
}

// place is where a name that is a position says it is, to within so many
// degrees, 0 for a name that is none.
type place struct{ lat, lon, within float64 }

// stepsOf are the changes of altitude of p, whose Points are of navlog, all
// of its fixes, also those of the SID and the STAR. An error is why SimBrief
// has some that are left out: a wrong altitude is worse than none, so p then
// stays at the one it starts with.
//
// The route of ICAO's item 15 comes first, as its points are in order and
// its levels tell an altitude from a flight level; then the step climbs,
// stepclimb_string. Where both have changes they must be the same. Where one
// has none, or can't be read, the other's count unless the navlog is against
// them. The navlog alone gives none: its altitudes are where the aircraft
// is, not what is planned. But where it cruises at others and neither has a
// change, that is an error too, as they may have them in a form not known.
//
// Of the SID's fixes only the last is a point, so changes on it begin
// there, and none on the STAR is taken, as its fixes are no points.
func stepsOf(ofp *apiOFP, p *Plan, navlog []navFix) ([]Step, error) {
	route, routeErr := routeSteps(ofp, p, navlog)
	climbs, climbErr := climbSteps(ofp, p, navlog)

	switch {
	case len(route) > 0 && len(climbs) > 0:
		if !sameSteps(route, climbs) {
			return nil, errStepSource
		}

		return route, nil
	case len(route) == 0 && len(climbs) == 0:
		if routeErr != nil {
			return nil, routeErr
		}

		if climbErr != nil {
			return nil, climbErr
		}
	case len(route) == 0:
		route = climbs
	}

	if !flownAt(p, route, navlog) {
		return nil, errStepNavlog
	}

	return route, nil
}

// sameSteps reports whether a and b change to the same altitudes at the
// same points.
func sameSteps(a, b []Step) bool {
	if len(a) != len(b) {
		return false
	}

	for i := range a {
		if a[i].At != b[i].At || a[i].LevelFt != b[i].LevelFt {
			return false
		}
	}

	return true
}

// routeSteps are the changes of ICAO's item 15, atc.route, see apiOFP.
func routeSteps(ofp *apiOFP, p *Plan, navlog []navFix) ([]Step, error) {
	route := string(ofp.ATC.Route)

	marks, err := routeMarks(route, navlog)
	if err != nil || !changes(marks) {
		return nil, err
	}

	if !startsAt(p, levelFeet(icaoLevel(route), navlog)) {
		return nil, errStepFirst
	}

	return stepsAt(p, marks, navlog, ofp.Origin.TransAlt)
}

// routeMarks are the words of ICAO's item 15, route: its points, but also
// its airways and DCT, which no fix is called. A change of the altitude is a
// point, a slash, the speed and the level, e.g. NVO/N0135F070. One of the
// speed alone has the level before it. Not taken are a cruise climb, C/, a
// change of the rules, e.g. NVO/N0135VFR, and what isn't a change, e.g. a
// runway, EDKB/29.
func routeMarks(route string, navlog []navFix) ([]mark, error) {
	words := strings.Fields(strings.ToUpper(route))
	if len(words) > maxWords {
		return nil, errStepRead
	}

	out := make([]mark, 0, len(words))

	for _, word := range words {
		name, change, _ := strings.Cut(word, "/")
		if name == "C" {
			continue
		}

		level := speedLevel(change)
		if level == "" && isLevel(change) {
			// SimBrief takes one without the speed, UNCONFIRMED that it gives
			// one.
			level = change
		}

		m := mark{name: name, at: placeOf(name), levelFt: levelFeet(level, navlog), icao: level}
		if m.levelFt == 0 && brokenChange(change) {
			return nil, fmt.Errorf("%w (%s)", errStepRead, oneLine(word, maxWord))
		}

		out = append(out, m)
	}

	return out, nil
}

// maxWords bounds the words of a route: a point, and an airway to it, of
// each fix, and more; maxWord one the pilot is told, a position and its
// change at least.
const (
	maxWords = 4 * maxFixes
	maxWord  = 28
)

// levelRE matches what looks like a level, or like a speed and a level, e.g.
// FL070 or N135F070, but no runway, e.g. 26R.
var levelRE = regexp.MustCompile(`^(?:[NKM]?\d+)?(?:FL|[FASM])\d`)

// brokenChange reports whether change, of which no level was read, has one
// that is misspelt, or none an aircraft flies at: something other than the
// rules follows its speed, or it looks like one, see levelRE.
func brokenChange(change string) bool {
	if rest, ok := speedRest(change); ok {
		return rest != "" && rest != "VFR"
	}

	return levelRE.MatchString(change)
}

// climbSteps are the changes of general.stepclimb_string, see apiOFP. One
// that doesn't start with a point and a level has none, e.g. "NONE".
func climbSteps(ofp *apiOFP, p *Plan, navlog []navFix) ([]Step, error) {
	words := strings.FieldsFunc(strings.ToUpper(string(ofp.General.StepClimbs)),
		func(r rune) bool { return r == '/' || r == ' ' })
	if len(words) <= pair || climbFeet(words[1], navlog) == 0 {
		return nil, nil
	}

	if len(words)%pair != 0 || len(words) > maxWords {
		return nil, errStepRead
	}

	if !startsAt(p, climbFeet(words[1], navlog)) {
		return nil, errStepFirst
	}

	// It doesn't tell a flight level from an altitude: as the plan's. But an
	// altitude that isn't above the transition altitude says nothing of one
	// that is.
	icao := icaoLevel(string(ofp.ATC.Route))
	if !p.FlightLevel && !flightLevel(p.LevelFt, "", ofp.Origin.TransAlt) {
		icao = ""
	}

	marks, err := climbMarks(words, icao, navlog)
	if err != nil {
		return nil, err
	}

	return stepsAt(p, marks, navlog, ofp.Origin.TransAlt)
}

// climbMarks are the points of stepclimb_string, words, after the departure,
// with their levels, and icao for each. A level that reads as feet after a
// first one in metres, see climbFeet, may be in metres too: it is taken only
// where navlog cruises at it.
func climbMarks(words []string, icao string, navlog []navFix) ([]mark, error) {
	marks := make([]mark, 0, len(words)/pair)

	for i := pair; i < len(words); i += pair {
		name, levelFt := words[i], climbFeet(words[i+1], navlog)

		switch {
		case levelFt == 0:
			return nil, fmt.Errorf("%w (%s)", errStepRead, oneLine(name, maxWord))
		case inMetres(words[1]) && !inMetres(words[i+1]) && !cruisesAt(navlog, levelFt):
			return nil, errStepNavlog
		}

		marks = append(marks, mark{name: name, at: placeOf(name), levelFt: levelFt, icao: icao})
	}

	return marks, nil
}

// cruisesAt reports whether a fix of navlog is in cruise at ft.
func cruisesAt(navlog []navFix, ft int) bool {
	return slices.ContainsFunc(navlog, func(f navFix) bool {
		return f.cruiseFt > 0 && nearly(f.cruiseFt, ft)
	})
}

// pair is a point and its level.
const pair = 2

// climbFeet is a level of stepclimb_string in feet, 0 for none: in hundreds
// of feet, or, above any of these, in tens of metres, as OFPs others
// published have it, e.g. 1130 for the 11,300 m flown over China. One of
// 6,000 m or below reads as feet, also after others in metres, as a plan
// that leaves China goes on in feet: the navlog tells that, see climbMarks.
func climbFeet(s string, navlog []navFix) int {
	n, err := strconv.Atoi(s)

	switch {
	case err != nil || !digits(s, metresDigits):
		return 0
	case inMetres(s):
		return levelFeet("S"+s, navlog)
	}

	return n * feetPerLevel
}

// inMetres reports whether s, a level of stepclimb_string, is above any in
// hundreds of feet, see climbFeet.
func inMetres(s string) bool {
	const highest = 600

	n, _ := strconv.Atoi(s)

	return n > highest
}

// levelFeet is ICAO's level, see icaoLevel, in feet, 0 for none, or one
// above flightplan.MaxLevelFt. A metric one is as the navlog has it in
// cruise, in whole flight levels, else rounded to those.
func levelFeet(icao string, navlog []navFix) int {
	if icao == "" {
		return 0
	}

	n, _ := strconv.Atoi(icao[1:])
	if icao[0] == 'F' || icao[0] == 'A' {
		return n * feetPerLevel
	}

	const metres, metresPerFoot = 10, 0.3048

	exact := float64(n) * metres / metresPerFoot

	for i := range navlog {
		ft := navlog[i].cruiseFt
		if ft%feetPerLevel == 0 && math.Abs(float64(ft)-exact) < feetPerLevel {
			return ft
		}
	}

	ft := int(math.Round(exact/feetPerLevel)) * feetPerLevel
	if ft > flightplan.MaxLevelFt {
		return 0
	}

	return ft
}

// startsAt reports whether ft, the altitude a source starts at, is p's.
func startsAt(p *Plan, ft int) bool {
	return ft > 0 && nearly(ft, p.LevelFt)
}

// changes reports whether marks have an altitude.
func changes(marks []mark) bool {
	for i := range marks {
		if marks[i].levelFt > 0 {
			return true
		}
	}

	return false
}

// stepsAt are the changes of marks at p's points, those that change nothing
// left out. An error is of one that isn't at one fix of navlog alone, see
// placesOf.
func stepsAt(p *Plan, marks []mark, navlog []navFix, transAlt number) ([]Step, error) {
	places := placesOf(marks, navlog)
	points := pointsFrom(navlog)

	var all []Step

	levelFt := p.LevelFt

	for i := range marks {
		change := &marks[i]
		// One of the speed alone may be anywhere.
		if change.levelFt == 0 || change.levelFt == levelFt {
			continue
		}

		levelFt = change.levelFt

		if places[i] < 0 {
			return nil, fmt.Errorf("%w (%s)", errStepPlace, oneLine(change.name, maxWord))
		}

		point := points[places[i]]
		if point < 0 || point >= len(p.Points)-1 {
			continue
		}

		// The last of several at a point counts, e.g. of those on the SID.
		if n := len(all); n > 0 && all[n-1].At == point {
			all = all[:n-1]
		}

		all = append(all, Step{
			At: point, LevelFt: levelFt, FlightLevel: flightLevel(levelFt, change.icao, transAlt),
		})
	}

	levelFt = p.LevelFt

	return slices.DeleteFunc(all, func(s Step) bool {
		same := s.LevelFt == levelFt
		levelFt = s.LevelFt

		return same
	}), nil
}

// pointsFrom are, for each fix of navlog, the index of the plan's point that
// it or the first fix after it that is one is, -1 without.
func pointsFrom(navlog []navFix) []int {
	out := make([]int, len(navlog))
	next := -1

	for i := len(navlog) - 1; i >= 0; i-- {
		if navlog[i].point >= 0 {
			next = navlog[i].point
		}

		out[i] = next
	}

	return out
}

// placesOf are the fixes of navlog marks are, by their index, both in the
// order flown, -1 for a mark that is none, e.g. an airway, or that may be
// one of several, e.g. an ident there twice: looked for from the start and
// from the end, it is then found at another.
func placesOf(marks []mark, navlog []navFix) []int {
	out := make([]int, len(marks))
	from := 0

	for i := range marks {
		out[i] = -1

		for j := from; j < len(navlog); j++ {
			if marks[i].is(&navlog[j]) {
				out[i], from = j, j+1

				break
			}
		}
	}

	until := len(navlog) - 1

	for i := len(marks) - 1; i >= 0; i-- {
		last := -1

		for j := until; j >= 0; j-- {
			if marks[i].is(&navlog[j]) {
				last, until = j, j-1

				break
			}
		}

		if last < 0 || out[i] < 0 || !oneFix(navlog, out[i], last) {
			out[i] = -1
		}
	}

	return out
}

// oneFix reports whether the fixes of navlog from i to j are one, as it may
// list a fix twice in a row, see appendPoint.
func oneFix(navlog []navFix, i, j int) bool {
	for ; i < j; i++ {
		if !samePosition(navlog[i].Point, navlog[i+1].Point) {
			return false
		}
	}

	return i == j
}

// is reports whether m names f: by its ident, or its position, which the
// navlog names otherwise, CONFIRMED, e.g. 503338N0071029E of the route
// 5033N00710E.
func (m *mark) is(f *navFix) bool {
	return m.name == f.Ident || m.at.within > 0 &&
		math.Abs(m.at.lat-f.Lat) <= m.at.within && math.Abs(m.at.lon-f.Lon) <= m.at.within
}

// positionRE matches a position as ICAO's item 15 has it: whole degrees, or
// with minutes, CONFIRMED also with seconds, e.g. 503338N0071029E.
var positionRE = regexp.MustCompile(
	`^(\d\d)(\d\d)?(\d\d)?([NS])(\d{3})(\d\d)?(\d\d)?([EW])$`)

// placeOf is the place a name says, see positionRE.
func placeOf(name string) place {
	parts := positionRE.FindStringSubmatch(name)
	if parts == nil {
		return place{}
	}

	const perDegree = 60

	// Rounded down or to the nearest, the last of its parts is up to one off.
	within := 1.0 / perDegree
	if parts[3] != "" && parts[7] != "" {
		within /= perDegree
	}

	degrees := func(side []string, below string) float64 {
		d, _ := strconv.ParseFloat(side[0], 64)
		minutes, _ := strconv.ParseFloat("0"+side[1], 64)
		seconds, _ := strconv.ParseFloat("0"+side[2], 64)

		d += (minutes + seconds/perDegree) / perDegree
		if side[3] == below {
			return -d
		}

		return d
	}

	return place{
		lat:    degrees(parts[1:5], "S"),
		lon:    degrees(parts[5:9], "W"),
		within: within + tiny,
	}
}

// tiny is what a position in degrees may be off by adding it up.
const tiny = 1e-6

// flownAt reports whether navlog doesn't speak against steps, none for p's
// altitude all the way: each of its fixes in cruise between two of p's
// changes is at the altitude planned there, see part, and one at a change at
// that before or after it, as it isn't known which of them it has. Any that
// is no point of p's, as on the SID or the STAR, doesn't count.
func flownAt(p *Plan, steps []Step, navlog []navFix) bool {
	// The first fix may still be on the climb. SimBrief itself says that
	// the plan starts at its first altitude, so none need be there.
	now := part{from: 0, end: len(p.Points), before: 0, levelFt: p.LevelFt, sure: true}

	for _, s := range steps {
		now.end = s.At
		if !now.flown(s.LevelFt, navlog) {
			return false
		}

		now = part{
			from: s.At, end: len(p.Points), before: now.levelFt, levelFt: s.LevelFt, sure: false,
		}
	}

	return now.flown(now.levelFt, navlog)
}

// part is a part of a plan at one altitude, levelFt, after another, before:
// between the points of the indices from and end. sure is whether it is so
// without a fix that has it.
type part struct {
	from, end, before, levelFt int
	sure                       bool
}

// flown reports whether navlog's fixes of the part are at its altitude. The
// first may be on the way to it still, where another follows that is there.
// One at its end, where the altitude changes to after, may be on the way
// too, or see atEnd.
func (p part) flown(after int, navlog []navFix) bool {
	there := true

	for i := range navlog {
		f := &navlog[i]
		if !p.has(f) {
			continue
		}

		switch {
		case nearly(f.cruiseFt, p.levelFt):
			there = true
		case p.atEnd(f, after):
			// It says nothing of this part.
		case f.point > p.from+1 || !p.between(f.cruiseFt):
			return false
		default:
			there = there && f.point == p.end
		}
	}

	return there || p.sure
}

// has reports whether f is in cruise after p's start, up to its end.
func (p part) has(f *navFix) bool {
	return f.cruiseFt > 0 && f.point > p.from && f.point <= p.end
}

// atEnd reports whether f is at p's end and at the altitude after it. The
// plan's first point may be at any there, as the changes on the SID end at
// it.
func (p part) atEnd(f *navFix, after int) bool {
	return f.point == p.end && (p.end == 1 || nearly(f.cruiseFt, after))
}

// between reports whether ft is on the way from the altitude before to p's.
func (p part) between(ft int) bool {
	return ft > min(p.before, p.levelFt) && ft < max(p.before, p.levelFt)
}

// nearly reports whether a and b, in feet, are one altitude but for the
// rounding.
func nearly(a, b int) bool { return max(a-b, b-a) < feetPerLevel }

// maxStepsTold bounds how many changes Altitudes names.
const maxStepsTold = 8

// Altitudes are p's altitude and its changes, as the pilot is told them,
// e.g. "FL60, FL70 from ADMUM, FL80 from NVO".
func (p *Plan) Altitudes() string {
	out := levelText(p.LevelFt, p.FlightLevel)

	for i, s := range p.Steps {
		if i == maxStepsTold {
			return out + fmt.Sprintf(" and %d more", len(p.Steps)-i)
		}

		name := p.Points[s.At].Ident
		if name == "" {
			name = "point " + strconv.Itoa(s.At+1)
		}

		out += ", " + levelText(s.LevelFt, s.FlightLevel) + " from " + name
	}

	return out
}

// StepsText is what to tell of p's changes of altitude, a sentence: which
// they are, or why SimBrief's are left out, "" without any.
func (p *Plan) StepsText() string {
	switch {
	case p.StepsErr != nil:
		return "SimBrief's changes of altitude are left out, as " + p.StepsErr.Error() +
			": set them in SkyDemon."
	case len(p.Steps) > 0:
		return "Altitudes: " + p.Altitudes() + "."
	}

	return ""
}

package webplan

import (
	_ "embed"
	"slices"
	"strings"

	"github.com/saschagrunert/skydemon-connect/internal/flightplan"
	"github.com/saschagrunert/skydemon-connect/internal/position"
	"github.com/saschagrunert/skydemon-connect/internal/prose"
)

// countryNames has a line for each country: its ISO 3166-1 alpha-2 code, a
// space, and its name as within a sentence, or "=" and the code of the country
// it belongs to, where a flight between the two crosses no border.
//
//go:embed countries.txt
var countryNames string

// filedAbroad is for a VFR flight across a border, by SERA.4001 and ICAO's
// Annex 2: which countries go without, and with whom, changes, and the AIP of
// each tells it, mostly in ENR 1.10.
const filedAbroad = ": this needs a flight plan, unless the countries' AIPs say otherwise."

// countryAt is the code of the country a point of a route is in, and its name,
// by the airfield there: of the country that one belongs to, see countryNames.
// Both are "" where it isn't known.
func (p *Planner) countryAt(point *flightplan.Point) (string, string) {
	field, named := p.fieldAt(point)
	if field == nil || !field.isSurely(point, named) {
		return "", ""
	}

	code, name := field.Country, countryNamed(field.Country)
	if whole, isPart := strings.CutPrefix(name, "="); isPart {
		code, name = whole, countryNamed(whole)
	}

	if name == "" {
		return "", ""
	}

	return code, name
}

// isSurely reports whether the point is at the airfield a, and not only near
// enough for its name, by what SkyDemon's files have for the point, nil for
// nothing: a strip or a waypoint beside a border may well have the next
// airfield across it. The position of a large airport may be a mile off.
func (a *place) isSurely(point *flightplan.Point, named *NamedPoint) bool {
	return named != nil && named.Ident == a.Code || a.Reports && point.Aerodrome ||
		position.DistanceM(a.Lat, a.Lon, point.Lat, point.Lon) <= pointWithinM
}

// countryNamed is what countryNames has for a code, "" for nothing.
func countryNamed(code string) string {
	for line := range strings.Lines(countryNames) {
		if name, ok := strings.CutPrefix(line, code+" "); ok {
			return strings.TrimSpace(name)
		}
	}

	return ""
}

// borderNote tells of a VFR flight that leaves its country, as far as its
// airfields tell, those on the way among them: where it only flies over another
// country, nobody knows here. Nothing is said of a route that is IFR, if only
// in part, as that needs a flight plan anyway. Without the country of the
// departure nobody knows which of the others is the foreign one.
func (p *Planner) borderNote(r *planned) []told {
	if r.Head.Rules != RulesVFR {
		return nil
	}

	var codes, names []string

	points := r.Route.Points
	home, _ := p.countryAt(&points[0])

	for i := range points {
		if i > 0 && i < len(points)-1 && !points[i].Aerodrome {
			continue
		}

		code, name := p.countryAt(&points[i])
		if code != "" && !slices.Contains(codes, code) {
			codes, names = append(codes, code), append(names, name)
		}
	}

	if len(names) <= 1 {
		return nil
	}

	crosses := "a border"
	if home != "" {
		crosses = "into " + prose.Listed(names[1:])
	}

	return noted("", NoteBorder, "Crosses "+crosses+filedAbroad, false)
}

// Package pln writes a route as a flight plan of MSFS's, a .pln file,
// which MSFS's World Map loads, and with it the avionics that take the
// sim's flight plan.
//
// It writes the format of MSFS 2020, which MSFS 2024 reads too:
//
//	<ATCWaypoint id="EDKB">
//	    <ATCWaypointType>Airport</ATCWaypointType>
//	    <WorldPosition>N50° 46' 7.55",E7° 9' 50.15",+000000.00</WorldPosition>
//	    <ICAO>
//	        <ICAOIdent>EDKB</ICAOIdent>
//	    </ICAO>
//	</ATCWaypoint>
//
// A navaid or an intersection goes by its ident and its ICAO region, which
// neither SkyDemon nor openAIP gives, and MSFS 2024 is strict about the
// region: a facility it can't find fails the plan. So only airports go as
// the sim's facilities, those the sim's own list has, by their codes,
// which need no region, and every other point as a user waypoint at its
// position, named as the G1000 plugin names its own, e.g. VRP01 or the
// ident of its name.
package pln

import (
	"errors"
	"fmt"
	"slices"
	"strconv"
	"strings"

	"github.com/saschagrunert/skydemon-connect/internal/ident"
	"github.com/saschagrunert/skydemon-connect/internal/position"
	"github.com/saschagrunert/skydemon-connect/internal/prose"
	"github.com/saschagrunert/skydemon-connect/internal/route"
)

// Ext is a flight plan's extension.
const Ext = ".pln"

const (
	// minPoints: a departure and a destination.
	minPoints = 2
	// appVersionMajor and appVersionBuild are MSFS 2020's, as Little
	// Navmap writes them for it: add-ons that read plans may want them.
	appVersionMajor = 11
	appVersionBuild = 282174
	// newline is Windows': MSFS's plans are Windows files.
	newline = "\r\n"
	indent  = "    "
	// bom starts the file, as it starts Little Navmap's plans, which MSFS
	// loads.
	bom = "\uFEFF"
)

// Waypoint types of ATCWaypointType.
const (
	typeAirport = "Airport"
	typeUser    = "User"
)

var (
	errTooShort = errors.New("a route needs at least two points")
	errTooMany  = errors.New("too many points to name")
)

// Waypoint is a point of the plan.
type Waypoint struct {
	// ID is the airport's code, or the user waypoint's name.
	ID string
	// Airport is whether it is the sim's airport of ID, else a user
	// waypoint.
	Airport  bool
	Lat, Lon float64
	// AltFt is the altitude of the leg to it, 0 for the departure and the
	// destination: an airport's elevation the sim has of its own, and a
	// user waypoint there is on the ground.
	AltFt int
	// Aerodrome is whether SkyDemon has the point as an aerodrome, also
	// one that is a user waypoint here.
	Aerodrome bool
	// Name is the point's name in full, e.g. openAIP's, "" without.
	Name string
}

// Waypoints are r's points as the plan has them. An aerodrome is the
// sim's airport at it, of airports, within position.AerodromeMatchM, as
// for the GTN: only the sim's list says that the sim has it, not
// openAIP's ICAO code, so that before MSFS gave its airports, an
// aerodrome is a user waypoint too, which never fails the plan. En route
// it keeps the leg's altitude, as Little Navmap's plans for MSFS have it.
// Every other point is a user
// waypoint, named by the ident of its name, see userIdents, else by its
// kind: VRP for a reporting point, AD for an aerodrome, NAV for a radio
// aid, TWN for a town, USR for one of the pilot's own user waypoints and
// WPT for any other, numbered along the route, e.g. VRP01.
func Waypoints(r *route.Route, airports []position.Airport) ([]Waypoint, error) {
	return WaypointsBesides(r, airports, nil)
}

// WaypointsBesides are Waypoints with the IDs in used taken already, e.g.
// by the user waypoints of the other routes of r's file: a user waypoint
// gets another, as for a code of the plan's airports.
func WaypointsBesides(
	r *route.Route,
	airports []position.Airport,
	used []string,
) ([]Waypoint, error) {
	if len(r.Points) < minPoints {
		return nil, errTooShort
	}

	out := make([]Waypoint, len(r.Points))
	prefixes := make([]string, len(r.Points))
	names := make([]string, len(r.Points))
	taken := slices.Clone(used)

	for i, p := range r.Points {
		out[i] = Waypoint{
			Lat: p.Lat, Lon: p.Lon, AltFt: p.LevelFt, Aerodrome: p.Aerodrome, Name: p.Name,
		}
		names[i] = p.Ident

		if id, ok := airportAt(p, airports); ok {
			out[i].ID, out[i].Airport = id, true
			taken = append(taken, id)

			continue
		}

		prefixes[i] = prefixOf(p)
	}

	ids, err := userIdents(prefixes, names, taken)
	if err != nil {
		return nil, err
	}

	out[0].AltFt, out[len(out)-1].AltFt = 0, 0

	for i, id := range ids {
		if id != "" {
			out[i].ID = id
		}
	}

	return out, nil
}

// airportAt is the code of the sim's airport that p is, if p is an
// aerodrome: see Waypoints.
func airportAt(p route.Point, airports []position.Airport) (string, bool) {
	if !p.Aerodrome {
		return "", false
	}

	if a, ok := position.NearestAirport(airports, p.Lat, p.Lon, position.IsIdent); ok {
		return a.Ident, true
	}

	return "", false
}

// prefixOf is the prefix of p's user waypoint, as the G1000 plugin's
// userPrefix has it.
func prefixOf(p route.Point) string {
	if p.Aerodrome {
		return "AD"
	}

	switch {
	case p.Is(route.TypeReporting):
		return "VRP"
	case p.Is(route.TypeRadioAid):
		return "NAV"
	case p.Is(route.TypeTown):
		return "TWN"
	case p.Is(route.TypeUserWaypoint):
		return "USR"
	}

	return "WPT"
}

// maxUser is how many user waypoints of a kind can be numbered: 01 to 99,
// then the 1196 pairs of base 36 digits with a letter, as many as the
// 1295 of two base 36 digits.
const maxUser = 99 + 10*26 + 26*36

// userDigits are the base 36 digits.
const userDigits = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ"

// userNumber is the number of the nth user waypoint of a kind, from 1, as
// the G1000 plugin's: 01 to 99, then 0A to 0Z, 1A to 9Z and A0 to ZZ,
// which no decimal one is; "" after maxUser.
func userNumber(n int) string {
	const (
		decimal  = 99
		letters  = 26
		digits   = len(userDigits)
		withTens = 10 * letters
	)

	switch {
	case n <= decimal:
		return fmt.Sprintf("%02d", n)
	case n > maxUser:
		return ""
	}

	rest := n - decimal - 1
	if rest < withTens {
		return string([]byte{userDigits[rest/letters], userDigits[10+rest%letters]})
	}

	rest -= withTens

	return string([]byte{userDigits[10+rest/digits], userDigits[rest%digits]})
}

// namedIdent is the ident of a user waypoint whose point's name has
// ident, as the G1000 plugin's: ident, unless used already, else it with
// a digit 2 to 9, cut to five characters, e.g. E2; "" for none free or no
// ident. An ident with a digit gets none added: TOW12 would become TOW13,
// which reads as another point, TOWER 13, and AUT2A AUT22.
func namedIdent(id string, used map[string]bool) string {
	if !ident.Valid(id) {
		return ""
	}

	if !used[id] {
		return id
	}

	if strings.ContainsAny(id, "0123456789") {
		return ""
	}

	const maxIdent, lastDigit = 5, 9

	for d := 2; d <= lastDigit; d++ {
		candidate := id[:min(len(id), maxIdent-1)] + string(rune('0'+d))
		if !used[candidate] {
			return candidate
		}
	}

	return ""
}

// namedIdents are the idents of the user waypoints of a route's points
// with a prefix that their names give, see namedIdent, "" for the
// others, each added to used, as the G1000 plugin's namedIdents. Each
// point's own ident goes first, the digits after, so that one added
// never takes another point's own: ECHO, ECHO and ECHO 2 are E, E3 and
// E2, not E, E2 and E22.
func namedIdents(prefixes, names []string, used map[string]bool) []string {
	ids := make([]string, len(prefixes))

	for _, own := range []bool{true, false} {
		for i, prefix := range prefixes {
			if prefix == "" || ids[i] != "" {
				continue
			}

			if id := namedIdent(names[i], used); id != "" && (!own || id == names[i]) {
				ids[i], used[id] = id, true
			}
		}
	}

	return ids
}

// userIdents are the idents of the user waypoints of a route's points,
// "" for a point without a prefix: the ident of its name in names, see
// namedIdents, else its prefix numbered by kind along the route, past
// those taken, as the G1000 plugin's userIdents. Unlike there, the
// plan's airports' codes in taken are taken too: a user waypoint of the
// same ID would stand twice in the plan, while the G1000's user
// waypoints have ICAOs of their own. Both are checked against
// user-idents.json. errTooMany for a kind beyond maxUser.
func userIdents(prefixes, names, taken []string) ([]string, error) {
	used := setOf(taken)
	ids := namedIdents(prefixes, names, used)
	counts := map[string]int{}

	for i, prefix := range prefixes {
		if prefix == "" || ids[i] != "" {
			continue
		}

		n, id := counts[prefix], ""

		for id == "" || used[id] {
			n++

			number := userNumber(n)
			if number == "" {
				return nil, fmt.Errorf("%w: more than %d of %s", errTooMany, maxUser, prefix)
			}

			id = prefix + number
		}

		counts[prefix] = n
		used[id] = true
		ids[i] = id
	}

	return ids, nil
}

// setOf is a set of ids.
func setOf(ids []string) map[string]bool {
	set := make(map[string]bool, len(ids))
	for _, id := range ids {
		set[id] = true
	}

	return set
}

// Write is r as a .pln, at the cruising altitude cruiseFt, the route's
// level, with the waypoints of Waypoints: its first is the departure, its
// last the destination, also as user waypoints. The departure's position
// is left out for an airport, as Little Navmap leaves it, so that the sim
// starts at its own place there; a user waypoint's goes in.
func Write(r *route.Route, cruiseFt int, airports []position.Airport) ([]byte, []Waypoint, error) {
	wps, err := Waypoints(r, airports)
	if err != nil {
		return nil, nil, err
	}

	dep, dest := wps[0], wps[len(wps)-1]

	rules := "IFR"
	if r.VFR {
		rules = "VFR"
	}

	depLLA := ""
	if !dep.Airport {
		depLLA = worldPosition(dep.Lat, dep.Lon, dep.AltFt)
	}

	descr := dep.ID + " to " + dest.ID

	title := oneLine(r.Title())
	if title == "" {
		title = descr
	}

	var w writer

	w.line(`<?xml version="1.0" encoding="UTF-8"?>`)
	w.open("SimBase.Document", `Type="AceXML" version="1,0"`)
	w.element("Descr", "AceXML Document")
	w.open("FlightPlan.FlightPlan", "")
	w.element("Title", title)
	w.element("FPType", rules)
	w.element("CruisingAlt", strconv.Itoa(max(cruiseFt, 0)))
	w.element("DepartureID", dep.ID)
	w.element("DepartureLLA", depLLA)
	w.element("DestinationID", dest.ID)
	w.element("DestinationLLA", worldPosition(dest.Lat, dest.Lon, dest.AltFt))
	w.element("Descr", descr)
	w.element("DepartureName", nameOf(dep))
	w.element("DestinationName", nameOf(dest))
	w.open("AppVersion", "")
	w.element("AppVersionMajor", strconv.Itoa(appVersionMajor))
	w.element("AppVersionBuild", strconv.Itoa(appVersionBuild))
	w.close("AppVersion")

	for _, wp := range wps {
		w.waypoint(&wp)
	}

	w.close("FlightPlan.FlightPlan")
	w.close("SimBase.Document")

	return []byte(bom + w.String()), wps, nil
}

// nameOf is wp's name, else its ID.
func nameOf(wp Waypoint) string {
	if name := oneLine(wp.Name); name != "" {
		return name
	}

	return wp.ID
}

// writer writes the plan's lines, each element indented by the elements
// it is in.
type writer struct {
	strings.Builder

	depth int
}

// line writes s on a line of its own, indented.
func (w *writer) line(s string) {
	_, _ = w.WriteString(strings.Repeat(indent, w.depth) + s + newline)
}

// open starts the element name, with the attributes attrs, if any: the
// lines up to its close are in it.
func (w *writer) open(name, attrs string) {
	if attrs != "" {
		attrs = " " + attrs
	}

	w.line("<" + name + attrs + ">")
	w.depth++
}

// close ends the element name, which open started.
func (w *writer) close(name string) {
	w.depth--
	w.line("</" + name + ">")
}

// element writes the element name with the text text.
func (w *writer) element(name, text string) {
	w.line("<" + name + ">" + escapeText(text) + "</" + name + ">")
}

// waypoint writes p's ATCWaypoint: an airport's ICAO is its ident alone,
// without a region, which MSFS doesn't need for airports; a user
// waypoint's its name, as Little Navmap writes them for MSFS.
func (w *writer) waypoint(p *Waypoint) {
	typ := typeUser
	if p.Airport {
		typ = typeAirport
	}

	w.open("ATCWaypoint", `id="`+escapeAttr(p.ID)+`"`)
	w.element("ATCWaypointType", typ)
	w.element("WorldPosition", worldPosition(p.Lat, p.Lon, p.AltFt))
	w.open("ICAO", "")
	w.element("ICAOIdent", p.ID)
	w.close("ICAO")
	w.close("ATCWaypoint")
}

// worldPosition is a position as a .pln writes it: degrees, minutes and
// seconds to a hundredth, rounded so that 59.995" carries into the
// minute, and on into the degree, then the altitude in feet, e.g.
// N50° 12' 11.00",E12° 54' 54.00",+001991.00.
func worldPosition(lat, lon float64, altFt int) string {
	sign := "+"
	if altFt < 0 {
		sign, altFt = "-", -altFt
	}

	return angle(lat, "N", "S") + "," + angle(lon, "E", "W") + "," +
		fmt.Sprintf("%s%06d.00", sign, altFt)
}

// angle is v as degrees, minutes and seconds to a hundredth, e.g.
// N50° 12' 11.00", the hemisphere pos for 0.
func angle(v float64, pos, neg string) string {
	dms := position.DMSOf(v)

	hemi := pos
	if dms.Negative {
		hemi = neg
	}

	return fmt.Sprintf(`%s%d° %d' %d.%02d"`, hemi, dms.Deg, dms.Min, dms.Sec, dms.Hundredths)
}

// oneLine is s on one line, without control characters, which XML 1.0
// can't hold.
func oneLine(s string) string { return prose.OneLineAll(s) }

// escapeText is s as an element's text: & and < are escaped, and > for
// "]]>"; quotes stay, as in the sim's plans, whose WorldPosition holds
// them.
func escapeText(s string) string {
	return strings.NewReplacer("&", "&amp;", "<", "&lt;", ">", "&gt;").Replace(oneLine(s))
}

// escapeAttr is s as an attribute's value in double quotes.
func escapeAttr(s string) string {
	return strings.ReplaceAll(escapeText(s), `"`, "&quot;")
}

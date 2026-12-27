package webplan

import (
	"cmp"
	"encoding/xml"
	"math"
	"regexp"
	"strconv"
	"strings"

	"github.com/saschagrunert/skydemon-connect/internal/charset"
	"github.com/saschagrunert/skydemon-connect/internal/ident"
	"github.com/saschagrunert/skydemon-connect/internal/userwaypoints"
)

// The files SkyDemon exports of a route beside its .flightplan: that has
// positions only, these have what the pilot sees on the chart there. They
// name points, and make no route here, as they have no aircraft, no fuel and
// no time.
//
// Seen of SkyDemon for iPhone, a route for IFR and one for VFR in each:
//
//   - The .gpx has the route as rte, its points as rtept: an airfield with
//     its name in name and its code in sym, a fix for IFR with an empty name
//     and its ident in sym. The alternates follow the destination and aren't
//     told from it.
//   - The .fpl is Garmin's flight plan, version 1, with the identifier and
//     the type of each point, AIRPORT or INT, the alternates among them.
//   - The .gfp is one line, each point its ident and a position rounded to
//     a tenth of a minute, without the alternates.
//   - A reporting point for VFR and an airfield without a code have their
//     name in the .gpx, without a sym. In the .fpl they are of the type
//     USER WAYPOINT, by an identifier made of the name with a digit after
//     it, e.g. N12 of N1, and in the .gfp a position alone.
//
// NOT SEEN: how a town, a radio aid or a user waypoint stands in them, nor
// what SkyDemon for Windows, for a Mac or on its web page writes. So a text is
// an ident only where it looks like one, a name that isn't empty is what the
// point is called, and what is neither is left out: a number is better than a
// wrong name.
const (
	gpxElement = "gpx"
	fplElement = "flight-plan"
	// gfpStart is what a .gfp starts with, in capitals.
	gfpStart = "FPN/"
)

// gpxRoutes is what a GPX file has of its routes, and whether it has what
// else a GPX may hold. The elements are matched by their local names.
type gpxRoutes struct {
	XMLName   xml.Name   `xml:"gpx"`
	Creator   string     `xml:"creator,attr"`
	Points    []gpxPoint `xml:"rte>rtept"`
	Tracks    []struct{} `xml:"trk"`
	Waypoints []gpxPoint `xml:"wpt"`
}

// gpxPoint is a point of a route of a GPX file, or one of its waypoints.
type gpxPoint struct {
	Lat  string `xml:"lat,attr"`
	Lon  string `xml:"lon,attr"`
	Name string `xml:"name"`
	Sym  string `xml:"sym"`
}

// fplPoints is what Garmin's .fpl has of its points: all there are, those of
// its route among them.
type fplPoints struct {
	XMLName xml.Name   `xml:"flight-plan"`
	Points  []fplPoint `xml:"waypoint-table>waypoint"`
}

// fplPoint is a point of an .fpl. Garmin's types are AIRPORT, VOR, NDB, INT,
// INT-VRP and USER WAYPOINT.
type fplPoint struct {
	Identifier string `xml:"identifier"`
	Type       string `xml:"type"`
	Lat        string `xml:"lat"`
	Lon        string `xml:"lon"`
}

// readNames is what data, one of the files above or one of the pilot's user
// waypoints, names. An error is a problemError.
func readNames(data []byte) (*knownNames, error) {
	out, err := new(knownNames), error(nil)

	switch root, _ := rootOf(data); root {
	case gpxElement:
		err = out.readGPX(data)
	case fplElement:
		err = out.readFPL(data)
	default:
		out.readGFP(charset.DecodeText(data))
	}

	if err != nil {
		return nil, err
	}

	if out.len() == 0 {
		return nil, problem(ProblemNoNames, "points without names")
	}

	return out, nil
}

// readGPX reads a GPX file: the names of its routes' points, and those of
// its waypoints. They are the pilot's user waypoints where SkyDemon wrote them,
// whose file of these has nothing else.
func (k *knownNames) readGPX(data []byte) error {
	var doc gpxRoutes

	err := charset.DecodeXML(data, &doc)
	if err != nil {
		return problem(ProblemDamaged, err.Error())
	}

	if len(doc.Points)+len(doc.Waypoints) == 0 {
		if len(doc.Tracks) > 0 {
			return problem(ProblemNoNames, "a track, but no route")
		}

		return problem(ProblemNoNames, "no route")
	}

	from := NameOther
	if strings.Contains(strings.ToLower(doc.Creator), "skydemon") {
		from = NameGPX
	}

	for _, point := range doc.Points[:min(len(doc.Points), maxPoints)] {
		k.add(point.named(from))
	}

	if from == NameOther {
		k.addOthers(doc.Waypoints)

		return nil
	}

	if len(doc.Waypoints) == 0 {
		return nil
	}

	own, err := userwaypoints.Parse(strings.NewReader(string(data)))
	if err != nil {
		return problem(ProblemDamaged, err.Error())
	}

	k.addOwn(own)

	return nil
}

// addOthers notes the waypoints of another program's GPX, which are its own.
func (k *knownNames) addOthers(points []gpxPoint) {
	for _, point := range points[max(0, len(points)-maxKnown):] {
		out := point.named(NameOther)
		out.Kind = PointUserWaypoint
		k.add(out)
	}
}

// named is p with its name, by whose file it is of: another program's sym is a
// symbol, and so is SkyDemon's where it isn't an ident.
func (p *gpxPoint) named(from NameFrom) NamedPoint {
	out := pointAt(p.Lat, p.Lon, from)
	out.Name = nameIn(p.Name)

	if from == NameGPX {
		out.Ident = identIn(p.Sym)
	}

	// With a name it is another point, e.g. a reporting point for VFR, whose
	// letters SimBrief may take for a fix elsewhere.
	if out.Name == "" && isFix(out.Ident) {
		out.Kind, out.Fix = PointWaypoint, true
	}

	out.Ident = cmp.Or(out.Ident, identIn(out.Name))

	return out
}

// readFPL reads Garmin's .fpl.
func (k *knownNames) readFPL(data []byte) error {
	var doc fplPoints

	err := charset.DecodeXML(data, &doc)
	if err != nil {
		return problem(ProblemDamaged, err.Error())
	}

	if len(doc.Points) == 0 {
		return problem(ProblemNoNames, "no route")
	}

	for _, point := range doc.Points[:min(len(doc.Points), maxPoints)] {
		out := pointAt(point.Lat, point.Lon, NameFPL)
		out.Ident = identIn(point.Identifier)

		switch strings.ToUpper(strings.TrimSpace(point.Type)) {
		case "INT":
			if out.Fix = isFix(out.Ident); out.Fix {
				out.Kind = PointWaypoint
			}
		case "AIRPORT":
			out.Kind = PointAerodrome
		case "VOR", "NDB":
			out.Kind = PointRadioAid
		case "INT-VRP":
			out.Kind = PointReportingPoint
		default:
			// Garmin's user waypoints may be codes made up for its avionics.
			out.Ident = ""
		}

		k.add(out)
	}

	return nil
}

// gfpPoint is a point of a .gfp: its ident and its position in degrees,
// minutes and tenths of these, e.g. "ABAMO,N50324E007444". One without an
// ident is a position alone.
var gfpPoint = regexp.MustCompile(
	`^([A-Z0-9]+),([NS])(\d{2})(\d{3})([EW])(\d{3})(\d{3})(?:$|[^0-9])`,
)

// readGFP reads the text of a .gfp, in which each point follows an F of its
// own. What it doesn't know there it leaves out.
func (k *knownNames) readGFP(text string) {
	const (
		perDegree = 600
		identAt   = 1
		latAt     = 2
		lonAt     = 5
	)

	// degrees is a position's half, of its letter, its degrees and its
	// tenths of a minute.
	degrees := func(half []string, negative string) float64 {
		// Digits only, and few.
		whole, _ := strconv.Atoi(half[1])
		tenths, _ := strconv.Atoi(half[2])

		if tenths >= perDegree {
			return math.NaN()
		}

		deg := float64(whole) + float64(tenths)/perDegree
		if half[0] == negative {
			return -deg
		}

		return deg
	}

	parts := strings.Split(strings.ToUpper(text), ":")
	for i, part := range parts[1:] {
		found := gfpPoint.FindStringSubmatch(part)
		if found == nil || strings.TrimSpace(parts[i]) != "F" {
			continue
		}

		k.add(NamedPoint{
			Lat: rounded(degrees(found[latAt:], "S")), Lon: rounded(degrees(found[lonAt:], "W")),
			Ident: identIn(found[identAt]), Name: "", Kind: "", From: NameGFP, Fix: false,
		})
	}
}

// pointAt is a point at the position of the texts, in degrees, without a
// name yet: not a number where they aren't one, see knownNames.add.
func pointAt(lat, lon string, from NameFrom) NamedPoint {
	degrees := func(text string) float64 {
		deg, err := strconv.ParseFloat(strings.TrimSpace(text), degreesBits)
		if err != nil {
			return math.NaN()
		}

		return rounded(deg)
	}

	return NamedPoint{
		Lat: degrees(lat), Lon: degrees(lon), Ident: "", Name: "", Kind: "", From: from, Fix: false,
	}
}

// rounded is a position's half to a tenth of a metre, as it is kept.
func rounded(deg float64) float64 {
	const perDegree = 1e6

	return math.Round(deg*perDegree) / perDegree
}

var (
	// identText is an ident, of an airfield, a radio aid or a fix.
	identText = regexp.MustCompile(`^[A-Z0-9]{2,5}$`)
	// kindText are words for what a point is in the place of its ident.
	kindText = regexp.MustCompile(`^(VOR|NDB|DME|TACAN|VRP|\d+)$`)
	// fixText is the ident of a fix for IFR.
	fixText = regexp.MustCompile(`^[A-Z]{5}$`)
	// twoLetters are what each name has that isn't a position, but for one
	// as short as an ident.
	twoLetters = regexp.MustCompile(`\p{L}{2}`)
	digits     = regexp.MustCompile(`\d`)
)

// identIn is text where it is an ident, else "".
func identIn(text string) string {
	text = strings.TrimSpace(text)
	if !identText.MatchString(text) || kindText.MatchString(text) || isPosition(text) {
		return ""
	}

	return text
}

// isFix reports whether an ident is one of a fix for IFR: five letters, each
// fix its own in all of the world, or nearly so.
func isFix(id string) bool { return fixText.MatchString(id) }

// nameIn is the name text is, on one line, "" for none, and for a mere
// number or a position, which say less than what the page has without them.
func nameIn(text string) string {
	name := ident.Clean(text)
	if isPosition(name) || strings.Trim(name, "0123456789 .") == "" {
		return ""
	}

	return name
}

// isPosition reports whether a point's name is a position, e.g. 5030N00830E
// or N51123E009365, also H5030, the short form of one over an ocean.
func isPosition(name string) bool {
	const most = 4

	return len(digits.FindAllString(name, most)) == most && !twoLetters.MatchString(name)
}

// Package userwaypoints names the pilot's own user waypoints in a
// SkyDemon route: the route file has their positions only, but SkyDemon
// keeps their names in GPX files in its Waypoints folder, which this
// reads.
package userwaypoints

import (
	"encoding/xml"
	"errors"
	"fmt"
	"io"
	"strconv"
	"strings"
	"unicode/utf8"

	"github.com/saschagrunert/skydemon-connect/internal/charset"
	"github.com/saschagrunert/skydemon-connect/internal/fileio"
	"github.com/saschagrunert/skydemon-connect/internal/ident"
	"github.com/saschagrunert/skydemon-connect/internal/position"
	"github.com/saschagrunert/skydemon-connect/internal/route"
)

const (
	// Ext ends the names of SkyDemon's files of user waypoints, e.g.
	// "NoSync_SkyDemon Waypoints.userwaypoints.gpx".
	Ext = ".userwaypoints.gpx"
	// MatchM is how far a user waypoint of the files may be from the
	// route's point: SkyDemon writes a route's positions to a hundredth
	// of a second of arc, 0.3 m, and the files' to 8 decimals of a
	// degree, so the two are within a metre. 25 m still holds a position
	// rounded to a whole second, at most 22 m off at the equator, should
	// SkyDemon round one so, and is less than any two user waypoints
	// usually are apart; the nearest goes.
	MatchM = 25
	// maxFile is far more than any pilot's user waypoints: some 150 bytes
	// each.
	maxFile = 8 << 20
)

var (
	errTooBig = errors.New("larger than 8 MiB, too large to read")
	errNoGPX  = errors.New("no GPX file")
)

// Waypoint is one of the pilot's user waypoints in SkyDemon: its position,
// its name, and its identifier, a short name SkyDemon may have for it,
// "" without.
type Waypoint struct {
	Lat, Lon   float64
	Name       string
	Identifier string
}

// gpx is what a GPX file holds of its waypoints. The elements are matched
// by their local names, in GPX 1.1's namespace or none.
type gpx struct {
	XMLName   xml.Name `xml:"gpx"`
	Waypoints []wpt    `xml:"wpt"`
}

// wpt is a GPX waypoint as SkyDemon writes one:
// <wpt lat="51.50472000" lon="12.10111000"><name>Test 1</name>
// <extensions><identifier /><category /></extensions></wpt>.
type wpt struct {
	Lat        string `xml:"lat,attr"`
	Lon        string `xml:"lon,attr"`
	Name       string `xml:"name"`
	Identifier string `xml:"extensions>identifier"`
}

// Parse reads the user waypoints of a GPX file from r, at most maxFile
// bytes of it. A waypoint without a valid position is left out, the
// others kept.
func Parse(r io.Reader) ([]Waypoint, error) {
	b, err := fileio.ReadAtMost(r, maxFile)
	if errors.Is(err, fileio.ErrTooBig) {
		return nil, errTooBig
	}

	if err != nil {
		return nil, err
	}

	doc, err := decode(b)
	if err != nil {
		return nil, err
	}

	out := make([]Waypoint, 0, len(doc.Waypoints))

	for _, w := range doc.Waypoints {
		lat, latErr := strconv.ParseFloat(strings.TrimSpace(w.Lat), 64)
		lon, lonErr := strconv.ParseFloat(strings.TrimSpace(w.Lon), 64)

		if latErr != nil || lonErr != nil || !position.ValidLatLon(lat, lon) {
			continue
		}

		out = append(out, Waypoint{
			Lat: lat, Lon: lon, Name: w.Name, Identifier: w.Identifier,
		})
	}

	return out, nil
}

// decode decodes b as a GPX file. A file that isn't UTF-8 and doesn't
// say it is another encoding, but says it is UTF-8, or says nothing, e.g.
// edited by hand, is read as Windows-1252 rather than not at all.
func decode(b []byte) (gpx, error) {
	doc, converted, err := decodeText(string(b))
	if err != nil && !converted && !utf8.Valid(b) {
		doc, _, err = decodeText(charset.Decode1252(b))
	}

	return doc, err
}

// decodeText decodes text as a GPX file, also one declared in
// Windows-1252 or ISO-8859-1, and reports whether it was declared in
// another encoding than UTF-8.
func decodeText(text string) (gpx, bool, error) {
	var (
		doc       gpx
		converted bool
	)

	dec := xml.NewDecoder(strings.NewReader(text))
	dec.CharsetReader = func(label string, input io.Reader) (io.Reader, error) {
		converted = !charset.IsUTF8(label)

		return charset.XMLReader(label, input)
	}

	err := dec.Decode(&doc)
	if err != nil {
		return gpx{}, converted, fmt.Errorf("%w: %w", errNoGPX, err)
	}

	return doc, converted, nil
}

// NameOf is w's name for the avionics: the name in full, made one line of
// at most 40 characters, else the identifier, and as the ident the
// identifier if it is a valid one, e.g. "TST1", else one made short from
// it, else from the name, as openAIP's are; no code, as it is none.
// Empty without a name or an identifier.
func NameOf(w *Waypoint) route.Name {
	name := clean(w.Name)
	if name == "" {
		name = clean(w.Identifier)
	}

	if name == "" {
		return route.Name{}
	}

	id := strings.ToUpper(strings.TrimSpace(w.Identifier))
	if !ident.Valid(id) {
		id = ident.Of(w.Identifier)
	}

	if id == "" {
		id = ident.Of(name)
	}

	return route.Name{Name: name, Ident: id, From: route.FromSkyDemon}
}

// clean is s made one line by ident.Clean, its line breaks and tabs
// spaces: Clean drops them, which would join the words.
func clean(s string) string { return ident.Clean(strings.Join(strings.Fields(s), " ")) }

// IsUserWaypoint reports whether SkyDemon has p as one of the pilot's
// user waypoints: only those are named so. A point of no type, Unknown,
// may be anything, e.g. a position typed in, and keeps its WPT name.
func IsUserWaypoint(p *route.Point) bool { return strings.EqualFold(p.Type, "UserWaypoint") }

// Nearest is the waypoint of list nearest to lat, lon, and how far it is,
// -1 without any. Of those as near, the first goes.
func Nearest(list []Waypoint, lat, lon float64) (int, float64) {
	best, bestM := -1, 0.0

	for i := range list {
		m := position.DistanceM(lat, lon, list[i].Lat, list[i].Lon)
		if best < 0 || m < bestM {
			best, bestM = i, m
		}
	}

	return best, bestM
}

// Command genairports makes the file of airports the planner's page reads,
// see internal/webplan's airports.go, of OurAirports' airports.csv and
// navaids.csv, which are in the public domain, from
// github.com/davidmegginson/ourairports-data:
//
//	genairports <airports.csv> <navaids.csv> <airports.txt>
//
// SkyDemon's files name none of a route's points, only where they are and
// whether one is an airfield or a radio aid. Of each airfield in use it
// keeps the code, the name, the position and the elevation, of each radio
// aid the first three. An airfield without a code is left out, as there is
// nothing to show it by, and so are balloons' and, of the heliports and the
// water aerodromes, those without an ICAO code: there are more hospital
// roofs than airfields. Of two in one place, the bigger one stays. Lines
// left out are counted.
package main

import (
	"bytes"
	"cmp"
	"crypto/sha256"
	"encoding/csv"
	"errors"
	"fmt"
	"io"
	"math"
	"os"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/fileio"
	"github.com/saschagrunert/skydemon-connect/internal/position"
	"github.com/saschagrunert/skydemon-connect/internal/prose"
)

const (
	// args is the program's name, the two lists and the file.
	args      = 4
	exitUsage = 2
	// maxList is far more than either list has: airports.csv is 13 MB.
	maxList = 64 << 20
	// decimals are those of a position in the file, in degrees: to 60 m,
	// as an airfield is looked for miles around.
	decimals = 3
)

var (
	errNoColumn = errors.New("no column")
	errNone     = errors.New("nothing to keep")
)

func main() {
	if len(os.Args) != args {
		_, _ = fmt.Fprintln(os.Stderr,
			"usage: genairports <airports.csv> <navaids.csv> <airports.txt>")

		os.Exit(exitUsage)
	}

	made, err := run(os.Args[1], os.Args[2], os.Args[3], time.Now().UTC())
	if err != nil {
		_, _ = fmt.Fprintln(os.Stderr, "genairports:", err)

		os.Exit(1)
	}

	_, _ = fmt.Fprintln(os.Stdout, made)
}

// run writes out of the two lists, downloaded on the day, whole or not at
// all, and returns what to tell of it.
func run(airports, navaids, out string, day time.Time) (string, error) {
	fields, err := read(airports, airfieldOf)
	if err != nil {
		return "", err
	}

	aids, err := read(navaids, radioAidOf)
	if err != nil {
		return "", err
	}

	kept := slices.Concat(withoutTwins(fields.places), aids.places)
	twins := len(fields.places) + len(aids.places) - len(kept)

	var b bytes.Buffer

	_, _ = fmt.Fprintf(&b, "airports\t%s\n", day.Format(time.DateOnly))

	slices.SortStableFunc(kept, func(a, b place) int {
		return cmp.Or(cmp.Compare(a.lat, b.lat), cmp.Compare(a.lon, b.lon),
			strings.Compare(a.kind+a.code, b.kind+b.code))
	})

	for _, p := range kept {
		_, _ = fmt.Fprintln(&b, p.line())
	}

	err = fileio.Write(out, b.Bytes())
	if err != nil {
		return "", fmt.Errorf("write: %w", err)
	}

	return fmt.Sprintf("genairports: %d airfields and %d radio aids of %s, %d lines left out; "+
		"airports.csv SHA-256 %x, navaids.csv SHA-256 %x", len(kept)-len(aids.places),
		len(aids.places), day.Format(time.DateOnly), fields.skipped+aids.skipped+twins,
		fields.sum, aids.sum), nil
}

// place is a line of the file.
type place struct {
	// kind is as webplan's placeKind reads it: A for an airfield, H for a
	// heliport or water aerodrome, V for a radio aid.
	kind, code, name string
	lat, lon         float64
	// elevation is in feet, "" where not known, or not needed.
	elevation string
	// rank is how much of an airfield it is, see withoutTwins.
	rank int
}

// line is p as the file has it.
func (p *place) line() string {
	degrees := func(v float64) string { return strconv.FormatFloat(v, 'f', decimals, 64) }

	return strings.Join([]string{
		p.kind, p.code, p.name, degrees(p.lat), degrees(p.lon), p.elevation,
	}, "\t")
}

// list is a list as read: the places kept, by their latitude, and how many
// lines were left out.
type list struct {
	places  []place
	skipped int
	sum     [sha256.Size]byte
}

// row is a line of a list: its value of a column.
type row func(column string) string

// read reads the list at path, of which parse makes a place of a line, or
// leaves it out.
func read(path string, parse func(r row) (place, bool)) (*list, error) {
	data, err := fileio.ReadFileAtMost(path, maxList)
	if err != nil {
		return nil, fmt.Errorf("read: %w", err)
	}

	lines := csv.NewReader(bytes.NewReader(data))

	head, err := lines.Read()
	if err != nil {
		return nil, fmt.Errorf("%s: %w", path, err)
	}

	for _, column := range []string{"ident", "name", "type", "latitude_deg", "longitude_deg"} {
		if !slices.Contains(head, column) {
			return nil, fmt.Errorf("%s: %w %s", path, errNoColumn, column)
		}
	}

	out := &list{places: nil, skipped: 0, sum: sha256.Sum256(data)}

	err = out.read(lines, head, parse)
	if err != nil {
		return nil, fmt.Errorf("%s: %w", path, err)
	}

	if len(out.places) == 0 {
		return nil, fmt.Errorf("%s: %w", path, errNone)
	}

	slices.SortStableFunc(out.places, func(a, b place) int { return cmp.Compare(a.lat, b.lat) })

	return out, nil
}

// read adds what parse makes of lines, whose columns are head.
func (l *list) read(lines *csv.Reader, head []string, parse func(r row) (place, bool)) error {
	for {
		line, err := lines.Read()
		if errors.Is(err, io.EOF) {
			return nil
		}

		if err != nil {
			return fmt.Errorf("a line: %w", err)
		}

		p, ok := parse(func(column string) string {
			i := slices.Index(head, column)
			if i < 0 {
				return ""
			}

			return prose.OneLineAll(line[i])
		})
		if ok {
			l.places = append(l.places, p)
		} else {
			l.skipped++
		}
	}
}

// codeRE matches a code to show: letters and digits.
var codeRE = regexp.MustCompile(`^[A-Z0-9]{1,7}$`)

// How big a type of OurAirports' is: 0 for one without runways, and how
// good a code is: ICAO's before one a GPS has it by, and that before its
// country's.
const (
	bigger    = 10
	icaoCode  = 3
	gpsCode   = 2
	localCode = 1
)

// sizes are the types kept, with their size.
func sizes() map[string]int {
	return map[string]int{
		"large_airport": 3, "medium_airport": 2, "small_airport": 1, //nolint:mnd // in order
		"heliport": 0, "seaplane_base": 0,
	}
}

// airfieldOf is the airfield of a line of airports.csv.
func airfieldOf(r row) (place, bool) {
	size, ok := sizes()[r("type")]
	if !ok || strings.Contains(strings.ToLower(r("name")), "duplicate") {
		return place{}, false
	}

	code, good := r("icao_code"), icaoCode

	kind := "A"
	if size == 0 {
		kind = "H"
	} else if code == "" {
		code, good = cmp.Or(r("gps_code"), r("local_code")), gpsCode
		if r("gps_code") == "" {
			good = localCode
		}
	}

	p, ok := placeOf(r, kind, code, shortName(r("name")))
	p.elevation, p.rank = elevation(r("elevation_ft")), size*bigger+good

	return p, ok
}

// radioAidOf is the radio aid of a line of navaids.csv.
func radioAidOf(r row) (place, bool) { return placeOf(r, "V", r("ident"), r("name")) }

// placeOf is a place of a line, not ok without a code or a position.
func placeOf(r row, kind, code, name string) (place, bool) {
	lat, latErr := strconv.ParseFloat(r("latitude_deg"), 64)
	lon, lonErr := strconv.ParseFloat(r("longitude_deg"), 64)

	return place{
		kind: kind, code: code, name: name, lat: lat, lon: lon, elevation: "", rank: 0,
	}, latErr == nil && lonErr == nil && position.ValidLatLon(lat, lon) && codeRE.MatchString(code)
}

// elevation is feet, whole, "" for none.
func elevation(s string) string {
	ft, err := strconv.ParseFloat(s, 64)
	if err != nil {
		return ""
	}

	return strconv.Itoa(int(math.Round(ft)))
}

// nothingNew are the words a name ends in that say only what it is.
var nothingNew = regexp.MustCompile(`(?i) (airport|airfield|aerodrome|airstrip|airpark)$`)

// shortName is a name without "Airport" and the like after it, e.g.
// "Bonn-Hangelar", as the page shows it beside the code.
func shortName(name string) string { return nothingNew.ReplaceAllString(name, "") }

// twinsWithinM is how near two lines are to be one place, e.g. a hospital's
// heliport at an airfield, or an airfield entered twice.
const twinsWithinM = 500

// withoutTwins is places, by their latitude, without those that have one of
// a higher rank within twinsWithinM: the bigger one, or, of the same size,
// the one of the better code.
func withoutTwins(places []place) []place {
	beside := func(a, b *place) bool {
		return position.DistanceM(a.lat, a.lon, b.lat, b.lon) <= twinsWithinM
	}
	twin := make([]bool, len(places))

	for i := range places {
		for j := i + 1; j < len(places) &&
			position.LatDistanceM(places[i].lat, places[j].lat) <= twinsWithinM; j++ {
			a, b := &places[i], &places[j]
			if a.rank == b.rank || !beside(a, b) {
				continue
			}

			if a.rank < b.rank {
				twin[i] = true
			} else {
				twin[j] = true
			}
		}
	}

	out := make([]place, 0, len(places))

	for i := range places {
		if !twin[i] {
			out = append(out, places[i])
		}
	}

	return out
}

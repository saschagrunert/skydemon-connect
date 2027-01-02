// Command genairports makes the file of airports the planner's page reads,
// see internal/webplan's airports.go, of OurAirports' airports.csv,
// navaids.csv and runways.csv, which are in the public domain, from
// github.com/davidmegginson/ourairports-data, of openAIP's reporting points and
// radio aids, in the folder that fetchopenaip fills, and of DFS's waypoints, radio
// aids and runways, in that of fetchdfs, if they did:
//
//	genairports <airports.csv> <navaids.csv> <runways.csv> <openaip> <dfs> <airports.txt>
//
// SkyDemon's files name none of a route's points, only where they are and
// whether one is an airfield or a radio aid. Of each airfield in use it
// keeps the code, the name, the position, the elevation, the runways, see
// runways.go and german.go, and the country, of each radio aid the first three. An airfield without a code is
// left out, as there is nothing to show it by, and so are balloons' and, of
// the heliports and the water aerodromes, those without an ICAO code: there
// are more hospital roofs than airfields. Of two in one place, the bigger one
// stays. Lines left out are counted. A large or medium airport with an ICAO
// code has a kind of its own, as it is likely to have METARs and TAFs: no list
// here says which has. So has a radio aid in service, see aids.go. Of a reporting
// point it keeps the name, the position and the airfields it is for, see
// points.go, and of a waypoint of instrument flight the code and the position, see
// dfs.go. Of a source that has far less than it had it makes nothing, see least.go.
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

	"github.com/saschagrunert/skydemon-connect/internal/enough"
	"github.com/saschagrunert/skydemon-connect/internal/fileio"
	"github.com/saschagrunert/skydemon-connect/internal/places"
	"github.com/saschagrunert/skydemon-connect/internal/position"
	"github.com/saschagrunert/skydemon-connect/internal/prose"
)

const (
	// args is the program's name, the three lists, the two folders and the file.
	args      = 7
	exitUsage = 2
	// maxList is far more than either list has: airports.csv is 13 MB.
	maxList = 64 << 20
	// decimals are those of a position in the file, in degrees: to 60 m,
	// as an airfield is looked for miles around.
	decimals = 3
	// degreesBits are those a position is read with.
	degreesBits = 64
)

var (
	errNoColumn = errors.New("no column")
	errNone     = errors.New("nothing to keep")
)

func main() {
	if len(os.Args) != args {
		_, _ = fmt.Fprintln(os.Stderr,
			"usage: genairports <airports.csv> <navaids.csv> <runways.csv> <openaip> <dfs> "+
				"<airports.txt>")

		os.Exit(exitUsage)
	}

	made, err := run(&lists{
		Airports: os.Args[1], Navaids: os.Args[2], Runways: os.Args[3], Points: os.Args[4],
		DFS: os.Args[5],
	}, os.Args[6], time.Now().UTC(), least())
	if err != nil {
		_, _ = fmt.Fprintln(os.Stderr, "genairports:", err)

		os.Exit(1)
	}

	_, _ = fmt.Fprintln(os.Stdout, made)
}

// lists are the paths of OurAirports', and the folders of openAIP's and of
// DFS's.
type lists struct{ Airports, Navaids, Runways, Points, DFS string }

// run writes out of the lists, downloaded on the day, whole or not at all, and
// returns what to tell of it. It is an error if there are fewer of a kind than
// the least.
func run(from *lists, out string, day time.Time, least map[string]int) (string, error) {
	fields, aids, runways, err := from.ours()
	if err != nil {
		return "", err
	}

	theirs, err := openaipOf(from.Points)
	if err != nil {
		return "", err
	}

	radio, fixes, err := from.withMore(aids.kept, theirs.Aids)
	if err != nil {
		return "", err
	}

	german, err := dfsFields(from.DFS)
	if err != nil {
		return "", err
	}

	paired := withGerman(fields.kept, runways, german)
	single := airfieldsWith(fields.kept, runways.kept)
	heard := withRadio(single, theirs.Airports)
	known := withFacts(single, runways.kept, theirs.Airports, german)
	kept := slices.Concat(single, radio, theirs.Points, fixes)

	err = enough.Check(countsOf(single, radio, fixes, theirs, heard), least)
	if err != nil {
		return "", fmt.Errorf("make: %w", err)
	}

	err = fileio.Write(out, fileOf(kept, theirs.Sectors, day))
	if err != nil {
		return "", fmt.Errorf("write: %w", err)
	}

	return fmt.Sprintf(
		"genairports: %d airfields, %d of them likely to have METARs, and "+
			"%d radio aids, %d of them in service, of %s, %d lines left out; "+
			"%d runways, %d left out, %s; %s; %d IFR waypoints; %s; "+
			"airports.csv SHA-256 %x, navaids.csv SHA-256 %x, runways.csv SHA-256 %x",
		len(single),
		ofKind(kept, "M"),
		len(radio),
		ofKind(kept, kindServed),
		day.Format(time.DateOnly),
		fields.skipped+aids.skipped+len(fields.kept)-len(single),
		len(runways.kept),
		runways.skipped,
		paired.told(),
		theirs.told(heard),
		len(fixes),
		known.told(),
		fields.sum, aids.sum, runways.sum,
	), nil
}

// ours are what is kept of OurAirports' airfields, radio aids and runways.
func (l *lists) ours() (*list[place], *list[place], *list[runway], error) {
	columns := []string{"ident", "name", "type", "latitude_deg", "longitude_deg", "iso_country"}

	fields, err := read(l.Airports, columns, airfieldOf)
	if err != nil {
		return nil, nil, nil, err
	}

	aids, err := read(l.Navaids, columns, radioAidOf)
	if err != nil {
		return nil, nil, nil, err
	}

	runways, err := read(l.Runways, runwayColumns(), runwayOf)

	return fields, aids, runways, err
}

// airfieldsWith are the airfields with their runways, by their latitude, without
// twins.
func airfieldsWith(fields []place, runways []runway) []place {
	withCourses(fields, runways)
	withRunways(fields, runways)
	slices.SortStableFunc(fields, func(a, b place) int { return cmp.Compare(a.lat, b.lat) })

	return withoutTwins(fields)
}

// ofKind is how many of the places are of the kind.
func ofKind(kept []place, kind string) int {
	n := 0

	for i := range kept {
		if kept[i].kind == kind {
			n++
		}
	}

	return n
}

// fileOf is the file of the places, which it puts into its order, and the lines
// of the FIS behind them.
func fileOf(kept []place, sectors []string, day time.Time) []byte {
	var b bytes.Buffer

	_, _ = fmt.Fprintf(&b, "airports\t%s\n", day.Format(time.DateOnly))

	slices.SortStableFunc(kept, func(a, b place) int {
		return cmp.Or(southerly(&a, &b), cmp.Compare(a.lat, b.lat), cmp.Compare(a.lon, b.lon),
			strings.Compare(a.kind+a.code, b.kind+b.code))
	})

	for i := range kept {
		_, _ = fmt.Fprintln(&b, kept[i].line())
	}

	for _, line := range sectors {
		_, _ = fmt.Fprintln(&b, line)
	}

	return b.Bytes()
}

// place is a line of the file.
type place struct {
	// kind is as webplan's placeKind reads it: A for an airfield, M for one
	// likely to have METARs, H for a heliport or water aerodrome, N for a
	// radio aid in service, V for another one, R for a reporting point, I for a
	// waypoint of instrument flight.
	kind, code, name string
	lat, lon         float64
	// elevation is in feet, "" where not known, or not needed.
	elevation string
	// ident is what OurAirports' other lists call an airfield, and runways
	// are its, "" for none: of a reporting point, the codes of its airfields.
	ident, runways string
	// country is the one an airfield is in, as OurAirports has it.
	country string
	// radio are its frequencies, see radioOf, "" for none.
	radio string
	// facts, hours and page are what else is known of it, see factsText, hoursOf
	// and withPages, each "" for none.
	facts, hours, page string
	// rank is how much of an airfield it is, see withoutTwins.
	rank int
	// isVOR is whether OurAirports has it as a VOR.
	isVOR bool
}

// line is p as the file has it.
func (p *place) line() string {
	// Without those at the end that it has none of.
	more := []string{p.runways, p.country, p.radio, p.facts, p.hours, p.page}
	for len(more) > 0 && more[len(more)-1] == "" {
		more = more[:len(more)-1]
	}

	return strings.Join(slices.Concat([]string{
		p.kind, p.code, p.name, p.degrees(p.lat), p.degrees(p.lon), p.elevation,
	}, more), "\t")
}

// degrees is a half of p's position as the file has it.
func (p *place) degrees(v float64) string {
	if p.kind == kindReporting || p.kind == kindFix {
		return strconv.FormatFloat(v, 'f', pointDecimals, 64)
	}

	return strconv.FormatFloat(v, 'f', decimals, 64)
}

// southerly orders places by their latitude as the file has it.
func southerly(a, b *place) int {
	lat := func(p *place) float64 {
		deg, _ := strconv.ParseFloat(p.degrees(p.lat), 64)

		return deg
	}

	return cmp.Compare(lat(a), lat(b))
}

// list is a list as read: what is kept of its lines, and how many were left
// out.
type list[T any] struct {
	kept    []T
	skipped int
	sum     [sha256.Size]byte
}

// row is a line of a list: its value of a column.
type row func(column string) string

// read reads the list at path, which has at least these columns, and of which
// parse makes something of a line, or leaves it out.
func read[T any](path string, columns []string, parse func(r row) (T, bool)) (*list[T], error) {
	data, err := fileio.ReadFileAtMost(path, maxList)
	if err != nil {
		return nil, fmt.Errorf("read: %w", err)
	}

	lines := csv.NewReader(bytes.NewReader(data))

	head, err := lines.Read()
	if err != nil {
		return nil, fmt.Errorf("%s: %w", path, err)
	}

	for _, column := range columns {
		if !slices.Contains(head, column) {
			return nil, fmt.Errorf("%s: %w %s", path, errNoColumn, column)
		}
	}

	out := &list[T]{kept: nil, skipped: 0, sum: sha256.Sum256(data)}

	err = out.read(lines, head, parse)
	if err != nil {
		return nil, fmt.Errorf("%s: %w", path, err)
	}

	if len(out.kept) == 0 {
		return nil, fmt.Errorf("%s: %w", path, errNone)
	}

	return out, nil
}

// read adds what parse makes of lines, whose columns are head.
func (l *list[T]) read(lines *csv.Reader, head []string, parse func(r row) (T, bool)) error {
	for {
		line, err := lines.Read()
		if errors.Is(err, io.EOF) {
			return nil
		}

		if err != nil {
			return fmt.Errorf("a line: %w", err)
		}

		one, ok := parse(func(column string) string {
			i := slices.Index(head, column)
			if i < 0 {
				return ""
			}

			return prose.OneLineAll(line[i])
		})
		if ok {
			l.kept = append(l.kept, one)
		} else {
			l.skipped++
		}
	}
}

// codeRE matches a code to show: letters and digits.
var codeRE = regexp.MustCompile(`^[A-Z0-9]{1,7}$`)

// icaoRE matches a code that METARs may be of.
var icaoRE = regexp.MustCompile(`^[A-Z]{4}$`)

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

	switch {
	case size == 0:
		kind = "H"
	case code == "":
		code, good = cmp.Or(r("gps_code"), r("local_code")), gpsCode
		if r("gps_code") == "" {
			good = localCode
		}
	case size > sizes()["small_airport"] && icaoRE.MatchString(code):
		kind = "M"
	}

	p, ok := placeOf(r, kind, code, shortName(r("name")))
	p.elevation, p.rank = elevation(r("elevation_ft")), size*bigger+good
	p.ident = r("ident")

	if country := r("iso_country"); places.IsCountry(country) {
		p.country = country
	}

	return p, ok
}

// radioAidOf is the radio aid of a line of navaids.csv.
func radioAidOf(r row) (place, bool) {
	p, ok := placeOf(r, kindAid, r("ident"), r("name"))
	p.isVOR = strings.HasPrefix(r("type"), "VOR")

	return p, ok
}

// placeOf is a place of a line, not ok without a code or a position.
func placeOf(r row, kind, code, name string) (place, bool) {
	lat, latErr := strconv.ParseFloat(r("latitude_deg"), 64)
	lon, lonErr := strconv.ParseFloat(r("longitude_deg"), 64)

	return place{
		kind: kind, code: code, name: name, lat: lat, lon: lon, elevation: "", ident: "",
		runways: "", country: "", radio: "", facts: "", hours: "", page: "", rank: 0,
		isVOR: false,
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

// withoutTwins is fields, by their latitude, without those that have one of
// a higher rank within twinsWithinM: the bigger one, or, of the same size,
// the one of the better code.
func withoutTwins(fields []place) []place {
	beside := func(a, b *place) bool {
		return position.DistanceM(a.lat, a.lon, b.lat, b.lon) <= twinsWithinM
	}
	twin := make([]bool, len(fields))

	for i := range fields {
		for j := i + 1; j < len(fields) &&
			position.LatDistanceM(fields[i].lat, fields[j].lat) <= twinsWithinM; j++ {
			a, b := &fields[i], &fields[j]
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

	out := make([]place, 0, len(fields))

	for i := range fields {
		if !twin[i] {
			out = append(out, fields[i])
		}
	}

	return out
}

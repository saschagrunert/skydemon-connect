// Command genairspace makes the planner's files of airspace, see package
// airspace, of all airspaces openAIP has, as its API tells them:
//
//	genairspace <airspaces.json> <folder>
//
// Without such a file, as for a build without a key for openAIP, no file has any
// airspace, and the page says that it doesn't know of it. All tiles are made
// either way, so that the page looks for none that isn't there.
//
// It keeps the classes a flight by VFR needs a clearance for, and what is
// prohibited, restricted, dangerous or reserved, or needs a radio or a
// transponder. All else, e.g. classes E to G, sectors and what is for gliders,
// is left out, as is what begins above all a flight by VFR gets to.
package main

import (
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"math"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/saschagrunert/skydemon-connect/internal/airspace"
	"github.com/saschagrunert/skydemon-connect/internal/fileio"
	"github.com/saschagrunert/skydemon-connect/internal/ident"
	"github.com/saschagrunert/skydemon-connect/internal/position"
	"github.com/saschagrunert/skydemon-connect/internal/terrain"
)

const (
	// args is the program's name, the file and the folder.
	args      = 3
	exitUsage = 2
	// maxFile is far more than openAIP has of the world.
	maxFile = 1 << 30
	// highestFt is the floor from which on an airspace is left out: FL 195,
	// above which there is no flight by VFR.
	highestFt = 19500
	// mostFt is above any limit.
	mostFt = 99900
	// offSec is how far an outline may be off, in seconds of arc: 45 m.
	offSec = 1.5
)

var (
	errNone  = errors.New("no airspace to keep")
	errLimit = errors.New("a limit of an unknown kind")
)

func main() {
	if len(os.Args) != args {
		_, _ = fmt.Fprintln(os.Stderr, "usage: genairspace <airspaces.json> <folder>")

		os.Exit(exitUsage)
	}

	made, err := run(os.Args[1], os.Args[2])
	if err != nil {
		_, _ = fmt.Fprintln(os.Stderr, "genairspace:", err)

		os.Exit(1)
	}

	_, _ = fmt.Fprintln(os.Stdout, made)
}

// run writes all tiles into a folder, and returns what to tell of them.
func run(from, folder string) (string, error) {
	all, told, err := read(from)
	if err != nil {
		return "", err
	}

	size := 0

	for _, corner := range terrain.Corners() {
		data, err := airspace.Encode(corner, airspace.Of(corner, all))
		if err != nil {
			return "", fmt.Errorf("%s: %w", corner.Name(), err)
		}

		err = fileio.WriteMkdir(filepath.Join(folder, corner.Name()), data)
		if err != nil {
			return "", fmt.Errorf("write: %w", err)
		}

		size += len(data)
	}

	return fmt.Sprintf("genairspace: %s, %d KB", told, size/1000), nil //nolint:mnd // bytes
}

// read is the airspace of openAIP's file, none without one, and what to tell of
// it.
func read(path string) ([]airspace.Space, string, error) {
	data, err := fileio.ReadFileAtMost(path, maxFile)
	if errors.Is(err, fs.ErrNotExist) {
		return nil, "no airspace, as there is no " + path, nil
	}

	if err != nil {
		return nil, "", fmt.Errorf("read: %w", err)
	}

	var file struct {
		Fetched string `json:"fetched"`
		Items   []item `json:"items"`
	}

	err = json.Unmarshal(data, &file)
	if err != nil {
		return nil, "", fmt.Errorf("%s: %w", path, err)
	}

	var (
		out     []airspace.Space
		damaged int
	)

	for i := range file.Items {
		one := &file.Items[i]

		kind, ok := one.kind()
		if !ok || one.over(file.Fetched) {
			continue
		}

		space, err := one.space(kind)

		switch {
		case err != nil:
			damaged++
		case space.Lower.Ft < highestFt:
			out = append(out, space)
		}
	}

	// As where openAIP calls a field otherwise: better no new page than one
	// without the airspace that there is.
	if len(out) <= damaged {
		return nil, "", fmt.Errorf("%s: %w: %d of %d are damaged", path, errNone, damaged,
			len(file.Items))
	}

	return out, fmt.Sprintf("%d of openAIP's %d airspaces of %s, %d damaged", len(out),
		len(file.Items), file.Fetched, damaged), nil
}

// item is an airspace as openAIP's API has it, by its specification, see
// https://api.core.openaip.net/api/schemas/response/airspace/airspace-schema.json.
type item struct {
	Name        string `json:"name"`
	Type        int    `json:"type"`
	Class       int    `json:"icaoClass"`
	ByNotam     bool   `json:"byNotam"`
	ActiveUntil string `json:"activeUntil"`
	Lower       limit  `json:"lowerLimit"`
	Upper       limit  `json:"upperLimit"`
	Geometry    struct {
		Coordinates [][][2]float64 `json:"coordinates"`
	} `json:"geometry"`
}

// limit is a limit there.
type limit struct {
	Value float64 `json:"value"`
	Unit  int     `json:"unit"`
	Datum int     `json:"referenceDatum"`
}

// ofType are the kinds of openAIP's types that are kept whatever class they
// have, by its numbers for them.
func ofType() map[int]airspace.Kind {
	const (
		restricted, danger, prohibited = 1, 2, 3
		tmz, rmz                       = 5, 6
		tra, tsa, feeding              = 8, 9, 31
		alert, warning                 = 17, 18
	)

	return map[int]airspace.Kind{
		prohibited: airspace.Prohibited, restricted: airspace.Restricted,
		danger: airspace.Danger, alert: airspace.Danger, warning: airspace.Danger,
		tra: airspace.Reserved, tsa: airspace.Reserved, feeding: airspace.Reserved,
		tmz: airspace.TransZ, rmz: airspace.RadioZ,
	}
}

// kind is what i is, and whether it is kept.
func (i *item) kind() (airspace.Kind, bool) {
	const (
		ctr, mctr = 4, 36
		// A region's class, and that of a sector, is that of no airspace in it.
		fir, uir, acc, vfrSector, fisSector = 10, 11, 27, 32, 33
		unclassified                        = 8
	)

	if kind, ok := ofType()[i.Type]; ok {
		return kind, true
	}

	classes := []airspace.Kind{airspace.ClassA, airspace.ClassB, airspace.ClassC, airspace.ClassD}
	controlled := i.Class >= 0 && i.Class < len(classes)

	switch i.Type {
	case ctr, mctr:
		return airspace.ControlZ, controlled || i.Class == unclassified
	case fir, uir, acc, vfrSector, fisSector:
		return 0, false
	}

	if !controlled {
		return 0, false
	}

	return classes[i.Class], true
}

// over reports whether i was only until before a day.
func (i *item) over(day string) bool {
	until, err := time.Parse(time.RFC3339, i.ActiveUntil)

	return err == nil && until.Format(time.DateOnly) < day
}

// space is i, of a kind.
func (i *item) space(kind airspace.Kind) (airspace.Space, error) {
	lower, errLower := i.Lower.read()
	upper, errUpper := i.Upper.read()

	ring, errRing := joined(i.Geometry.Coordinates)

	if upper.Ft <= 0 {
		// As where there is none.
		errUpper = errLimit
	}

	err := errors.Join(errLower, errUpper, errRing)
	if err != nil {
		return airspace.Space{}, err
	}

	name := nameOf(i.Name, kind)
	if i.ByNotam {
		name += " (by NOTAM)"
	}

	return airspace.Space{
		Kind: kind, Name: strings.TrimSpace(name), Lower: lower, Upper: upper, Ring: ring,
	}, nil
}

// read is l as package airspace has it.
func (l limit) read() (airspace.Limit, error) {
	const (
		metre, foot, level = 0, 1, 6
		ground, sea, std   = 0, 1, 2
		ofLevel            = 100
	)

	value := l.Value

	switch l.Unit {
	case metre:
		value /= position.FeetToMeters
	case foot:
	case level:
		value *= ofLevel
	default:
		return airspace.Limit{}, errLimit
	}

	out := airspace.Limit{Of: airspace.Sea, Ft: int(math.Round(min(max(value, -mostFt), mostFt)))}

	switch {
	case l.Unit == level || l.Datum == std:
		out.Of = airspace.Level
	case l.Datum == ground:
		out.Of = airspace.Ground
	case l.Datum != sea:
		return airspace.Limit{}, errLimit
	}

	return out, nil
}

// nameOf is a name as the page shows it: without the kind before or behind it,
// which it says itself, and with words of capitals in small letters, e.g.
// "Köln-Bonn", but for short ones, which may be codes.
func nameOf(name string, kind airspace.Kind) string {
	words := strings.Fields(ident.Clean(name))
	// The class is what counts of a control area.
	isKind := func(word string) bool {
		word = strings.ToUpper(word)

		return word == kind.String() ||
			kind != airspace.ControlZ && (word == "TMA" || word == "CTA")
	}

	for len(words) > 1 && isKind(words[0]) {
		words = words[1:]
	}

	for len(words) > 1 && isKind(words[len(words)-1]) {
		words = words[:len(words)-1]
	}

	long := regexp.MustCompile(`^[^\p{Ll}\d]*\p{Lu}{5}[^\p{Ll}\d]*$`)
	letters := regexp.MustCompile(`\p{Lu}+`)

	for i, word := range words {
		if long.MatchString(word) {
			words[i] = letters.ReplaceAllStringFunc(word, func(part string) string {
				first, size := utf8.DecodeRuneInString(part)

				return string(first) + strings.ToLower(part[size:])
			})
		}
	}

	return strings.Join(words, " ")
}

// joined is one outline of a polygon and its holes, which hardly any has: there
// and back between them it goes along the same line, so that nothing is between.
func joined(rings [][][2]float64) (airspace.Ring, error) {
	var out airspace.Ring

	for i, corners := range rings {
		ring, err := outlineOf(corners)

		switch {
		case err != nil && i > 0:
			// A hole so small is none.
			continue
		case err != nil:
			return nil, err
		case i == 0:
			out = ring
		default:
			if i == 1 {
				out = append(out, out[0])
			}

			out = slices.Concat(out, ring, airspace.Ring{ring[0], out[0]})
		}
	}

	if len(out) == 0 {
		return nil, errNone
	}

	return out, nil
}

// outlineOf is a ring in seconds of arc, with no more corners than it takes,
// and the last not as the first.
func outlineOf(corners [][2]float64) (airspace.Ring, error) {
	const least = 3

	var out airspace.Ring

	was := 0.0

	for i, c := range corners {
		lon, lat := c[0], c[1]
		if !position.ValidLatLon(lat, lon) {
			return nil, errNone
		}

		// On from the corner before, also across 180°.
		if i > 0 {
			lon = was + position.Norm180(lon-was)
		}

		was = lon
		p := airspace.Point{
			Lat: int(math.Round(lat * airspace.Unit)), Lon: int(math.Round(lon * airspace.Unit)),
		}

		if len(out) == 0 || out[len(out)-1] != p {
			out = append(out, p)
		}
	}

	if last := len(out) - 1; last > 0 && out[0] == out[last] {
		out = out[:last]
	}

	if len(out) < least {
		return nil, errNone
	}

	// By halves, as one line has to have two ends.
	half := len(out) / 2 //nolint:mnd // the half
	out = slices.Concat(
		simplified(out[:half+1])[1:], simplified(append(slices.Clone(out[half:]), out[0]))[1:])

	if len(out) < least {
		return nil, errNone
	}

	return out, nil
}

// simplified is a line without the corners that are nearer than offSec to what
// is left: its ends stay.
func simplified(line []airspace.Point) []airspace.Point {
	keep := make([]bool, len(line))
	keep[0], keep[len(line)-1] = true, true

	for todo := [][2]int{{0, len(line) - 1}}; len(todo) > 0; {
		first, last := todo[len(todo)-1][0], todo[len(todo)-1][1]
		todo = todo[:len(todo)-1]

		farthest, most := 0, offSec

		for i := first + 1; i < last; i++ {
			if off := offLine(line[i], line[first], line[last]); off > most {
				farthest, most = i, off
			}
		}

		if farthest > 0 {
			keep[farthest] = true
			todo = append(todo, [2]int{first, farthest}, [2]int{farthest, last})
		}
	}

	out := make([]airspace.Point, 0, len(line))

	for i, p := range line {
		if keep[i] {
			out = append(out, p)
		}
	}

	return out
}

// offLine is how far p is from the line from a to b, in seconds of latitude.
func offLine(p, a, b airspace.Point) float64 {
	cos := math.Cos(float64(p.Lat) / airspace.Unit / position.DegPerRad)
	bLat, bLon := float64(b.Lat-a.Lat), float64(b.Lon-a.Lon)*cos
	pLat, pLon := float64(p.Lat-a.Lat), float64(p.Lon-a.Lon)*cos

	part := 0.0
	if long := bLat*bLat + bLon*bLon; long > 0 {
		part = min(max((pLat*bLat+pLon*bLon)/long, 0), 1)
	}

	return math.Hypot(pLat-part*bLat, pLon-part*bLon)
}

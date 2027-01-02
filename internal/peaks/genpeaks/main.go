// Command genpeaks makes the files of package peaks, web/peaks, of GeoNames'
// dump of the whole world, https://download.geonames.org/export/dump/:
//
//	go run ./internal/peaks/genpeaks <allCountries.zip> web/peaks
//
// That is some 400 MB to fetch. Mountains keep their names, so there is no need
// to do it again but for another format.
//
// It keeps the passes, and the highest mountain of each cell of package terrain:
// a flight has no room for more names. Hills are left out, as GeoNames has each
// field's that has a name.
package main

import (
	"archive/zip"
	"bufio"
	"cmp"
	"errors"
	"fmt"
	"io"
	"math"
	"os"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"unicode"
	"unicode/utf8"

	"github.com/saschagrunert/skydemon-connect/internal/fileio"
	"github.com/saschagrunert/skydemon-connect/internal/ident"
	"github.com/saschagrunert/skydemon-connect/internal/peaks"
	"github.com/saschagrunert/skydemon-connect/internal/position"
	"github.com/saschagrunert/skydemon-connect/internal/terrain"
)

const (
	// args is the program's name, the dump and the folder.
	args      = 3
	exitUsage = 2
	// text is the dump's file, and maxLine more than any of its lines has.
	text    = "allCountries.txt"
	maxLine = 1 << 20

	// The columns of its lines used, separated by tabs: the other names are so by
	// commas, the height is as somebody has put it in, and the model's that of the
	// ground around it.
	colName    = 1
	colOthers  = 3
	colLat     = 4
	colLon     = 5
	colClass   = 6
	colCode    = 7
	colHeight  = 15
	colModel   = 16
	minColumns = colModel + 1

	// relief is the class of mountains, and pass the code of a pass there.
	relief = "T"
	pass   = "PASS"
	// leastM is the height up to which the ground needs no name, highestM above
	// any, and offM how far somebody's height may be off the model's: another one
	// is mostly in feet, or of another mountain.
	leastM   = 200
	highestM = 9000
	offM     = 300
)

var (
	errNoText = errors.New("no " + text + " in it")
	errNone   = errors.New("no mountains")
)

func main() {
	if len(os.Args) != args {
		_, _ = fmt.Fprintln(os.Stderr, "usage: genpeaks <allCountries.zip> <folder>")

		os.Exit(exitUsage)
	}

	made, err := run(os.Args[1], os.Args[2])
	if err != nil {
		_, _ = fmt.Fprintln(os.Stderr, "genpeaks:", err)

		os.Exit(1)
	}

	_, _ = fmt.Fprintln(os.Stdout, made)
}

// run writes all tiles into a folder, also those without a mountain, so that the
// page looks for none that isn't there, and returns what to tell of them.
func run(from, folder string) (string, error) {
	all, err := read(from)
	if err != nil {
		return "", fmt.Errorf("%s: %w", from, err)
	}

	size := 0
	byTile := map[terrain.Corner][]peaks.Peak{}

	for _, one := range all {
		corner := terrain.CornerOf(one.Lat, one.Lon)
		byTile[corner] = append(byTile[corner], one)
	}

	for _, corner := range terrain.Corners() {
		data, err := peaks.Encode(corner, byTile[corner])
		if err != nil {
			return "", fmt.Errorf("%s: %w", corner.Name(), err)
		}

		err = fileio.WriteMkdir(filepath.Join(folder, corner.Name()), data)
		if err != nil {
			return "", fmt.Errorf("write: %w", err)
		}

		size += len(data)
	}

	return fmt.Sprintf("genpeaks: %d, %d KB", len(all), size/1000), nil //nolint:mnd // bytes
}

// read are the mountains and passes of a dump to keep.
func read(path string) ([]peaks.Peak, error) {
	dump, err := zip.OpenReader(path)
	if err != nil {
		return nil, fmt.Errorf("open: %w", err)
	}

	defer func() { _ = dump.Close() }()

	file, err := dump.Open(text)
	if err != nil {
		return nil, fmt.Errorf("%w: %w", errNoText, err)
	}

	defer func() { _ = file.Close() }()

	return kept(file)
}

// kept are those of GeoNames' lines, from south to north in rows of cells, and in
// each from west to east.
func kept(lines io.Reader) ([]peaks.Peak, error) {
	var out []peaks.Peak

	highest := map[[2]int]peaks.Peak{}

	s := bufio.NewScanner(lines)
	s.Buffer(make([]byte, 0, bufio.MaxScanTokenSize), maxLine)

	for s.Scan() {
		one, ok := peakOf(strings.Split(s.Text(), "\t"))
		if !ok {
			continue
		}

		if one.IsPass {
			out = append(out, one)

			continue
		}

		// Of two as high it is the first by its name, whatever the order.
		cell := cellOf(&one)
		if other, ok := highest[cell]; !ok ||
			cmp.Or(cmp.Compare(other.Ft, one.Ft), cmp.Compare(one.Name, other.Name)) < 0 {
			highest[cell] = one
		}
	}

	err := s.Err()
	if err != nil {
		return nil, fmt.Errorf("read: %w", err)
	}

	for _, one := range highest {
		out = append(out, one)
	}

	if len(out) == 0 {
		return nil, errNone
	}

	slices.SortFunc(out, func(a, b peaks.Peak) int {
		return cmp.Or(
			cmp.Compare(cellOf(&a)[0], cellOf(&b)[0]), cmp.Compare(a.Lon, b.Lon),
			cmp.Compare(a.Lat, b.Lat), cmp.Compare(a.Name, b.Name))
	})

	return out, nil
}

// cellOf is the cell of package terrain that p is in, from the equator and 0°
// east.
func cellOf(p *peaks.Peak) [2]int {
	return [2]int{
		int(math.Floor(p.Lat * terrain.PerDegree)), int(math.Floor(p.Lon * terrain.PerDegree)),
	}
}

// peakOf is what a line's columns have, not ok for all that isn't kept.
func peakOf(cols []string) (peaks.Peak, bool) {
	none := peaks.Peak{Name: "", Lat: 0, Lon: 0, Ft: 0, IsPass: false, Names: 0}

	if len(cols) < minColumns || cols[colClass] != relief ||
		// A pass, a mountain, a peak and a volcano.
		!slices.Contains([]string{pass, "MT", "PK", "VLC"}, cols[colCode]) {
		return none, false
	}

	out := none
	out.Name, out.IsPass = nameOf(ident.Clean(cols[colName])), cols[colCode] == pass

	height, ok := heightOf(cols[colHeight], cols[colModel])
	if out.Name == "" || !ok || height < leastM {
		return none, false
	}

	out.Lat, out.Lon, ok = placeOf(cols[colLat], cols[colLon])
	if !ok {
		return none, false
	}

	if others := cols[colOthers]; others != "" {
		out.Names = min(strings.Count(others, ",")+1, peaks.MostNames)
	}

	out.Ft = int(math.Round(height / position.FeetToMeters))

	return out, true
}

// placeOf is a latitude and a longitude, not ok for none.
func placeOf(latText, lonText string) (float64, float64, bool) {
	lat, errLat := strconv.ParseFloat(latText, 64)
	lon, errLon := strconv.ParseFloat(lonText, 64)

	// 180° east is in the tile of 180° west.
	if lon >= position.FullCircle/2 {
		lon -= position.FullCircle
	}

	return lat, lon, errLat == nil && errLon == nil && position.ValidLatLon(lat, lon)
}

// nameOf is a mountain's name as one says it: some are as in an index, such as
// "Uffiern, Pass d'" or "Gråhøa,nordre", or with a remark such as "(historical)".
func nameOf(name string) string {
	if before, _, ok := strings.Cut(name, "("); ok && strings.HasSuffix(name, ")") {
		name = strings.TrimSpace(before)
	}

	name = strings.NewReplacer(
		" d' ", " d'", " l' ", " l'", "ell' ", "ell'",
		" d’ ", " d’", " l’ ", " l’", "ell’ ", "ell’",
	).Replace(name)

	last, first, ok := strings.Cut(name, ",")
	first = strings.TrimSpace(first)

	// "Mount White, Makarora" says where it is.
	if !ok || first == "" || strings.Contains(first, ",") || strings.HasPrefix(name, "Mount ") {
		return name
	}

	if !strings.HasSuffix(first, "'") && !strings.HasSuffix(first, "’") {
		first += " "
	}

	start, size := utf8.DecodeRuneInString(first)

	return string(unicode.ToUpper(start)) + first[size:] + last
}

// heightOf is how high something is, in m, by what somebody has put in and by the
// model, not ok where neither makes sense.
func heightOf(own, model string) (float64, bool) {
	ownM, errOwn := strconv.ParseFloat(own, 64)
	modelM, errModel := strconv.ParseFloat(model, 64)
	isHeight := func(m float64) bool { return m > 0 && m <= highestM }

	switch {
	case errModel != nil || !isHeight(modelM):
		return ownM, errOwn == nil && isHeight(ownM)
	case errOwn != nil || math.Abs(ownM-modelM) > offM:
		return modelM, true
	}

	return ownM, true
}

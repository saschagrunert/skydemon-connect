// Command gencities makes web/cities.txt, the larger cities that the planner's
// page names on a map, of GeoNames' cities5000.zip, from
// https://download.geonames.org/export/dump/:
//
//	go run ./internal/places/gencities <cities5000.zip> web/cities.txt
//
// Cities keep their names, so there is no need to do it again but for another
// format.
//
// It keeps the two largest of each degree by degree that have 10,000 people or
// more, so that there are some anywhere, and no more than a map has room for. Each
// is a line, the largest first: its name, its latitude and its longitude, in
// hundredths of a degree, separated by tabs.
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
	"slices"
	"strconv"
	"strings"

	"github.com/saschagrunert/skydemon-connect/internal/fileio"
	"github.com/saschagrunert/skydemon-connect/internal/ident"
	"github.com/saschagrunert/skydemon-connect/internal/position"
)

const (
	// args is the program's name, the dump and the file.
	args      = 3
	exitUsage = 2
	// text is the dump's file, and maxLine more than any of its lines has.
	text    = "cities5000.txt"
	maxLine = 1 << 20

	// The columns of its lines used, separated by tabs.
	colName    = 1
	colLat     = 4
	colLon     = 5
	colCode    = 7
	colPeople  = 14
	minColumns = colPeople + 1

	// leastPeople a city has, and most are kept of each degree by degree.
	leastPeople = 10_000
	most        = 2
)

var (
	errNoText = errors.New("no " + text + " in it")
	errNone   = errors.New("no cities")
)

// city is one of GeoNames'.
type city struct {
	Name     string
	Lat, Lon float64
	People   int
}

func main() {
	if len(os.Args) != args {
		_, _ = fmt.Fprintln(os.Stderr, "usage: gencities <cities5000.zip> <cities.txt>")

		os.Exit(exitUsage)
	}

	count, err := run(os.Args[1], os.Args[2])
	if err != nil {
		_, _ = fmt.Fprintln(os.Stderr, "gencities:", err)

		os.Exit(1)
	}

	_, _ = fmt.Fprintf(os.Stdout, "gencities: %d\n", count)
}

// run writes the cities of a dump into a file, and returns how many.
func run(from, file string) (int, error) {
	all, err := read(from)
	if err != nil {
		return 0, fmt.Errorf("%s: %w", from, err)
	}

	var out strings.Builder

	for _, one := range all {
		_, _ = fmt.Fprintf(&out, "%s\t%.2f\t%.2f\n", one.Name, one.Lat, one.Lon)
	}

	err = fileio.Write(file, []byte(out.String()))
	if err != nil {
		return 0, fmt.Errorf("write: %w", err)
	}

	return len(all), nil
}

// read are the cities of a dump to keep.
func read(path string) ([]city, error) {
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

// kept are those of GeoNames' lines, the largest first.
func kept(lines io.Reader) ([]city, error) {
	var all []city

	s := bufio.NewScanner(lines)
	s.Buffer(make([]byte, 0, bufio.MaxScanTokenSize), maxLine)

	for s.Scan() {
		one, ok := cityOf(strings.Split(s.Text(), "\t"))
		if ok {
			all = append(all, one)
		}
	}

	err := s.Err()
	if err != nil {
		return nil, fmt.Errorf("read: %w", err)
	}

	slices.SortFunc(all, func(a, b city) int {
		return cmp.Or(
			cmp.Compare(b.People, a.People), cmp.Compare(a.Name, b.Name),
			cmp.Compare(a.Lat, b.Lat), cmp.Compare(a.Lon, b.Lon))
	})

	count := map[[2]int]int{}
	all = slices.DeleteFunc(all, func(one city) bool {
		cell := [2]int{int(math.Floor(one.Lat)), int(math.Floor(one.Lon))}
		count[cell]++

		return count[cell] > most
	})

	if len(all) == 0 {
		return nil, errNone
	}

	return all, nil
}

// cityOf is what a line's columns have, not ok for all that isn't kept.
func cityOf(cols []string) (city, bool) {
	none := city{Name: "", Lat: 0, Lon: 0, People: 0}

	// A section of a city, and one that is no more, or not by that name.
	if len(cols) < minColumns ||
		slices.Contains([]string{"PPLX", "PPLH", "PPLQ", "PPLW", "PPLCH"}, cols[colCode]) {
		return none, false
	}

	name := ident.Clean(cols[colName])
	people, errPeople := strconv.Atoi(cols[colPeople])
	lat, errLat := strconv.ParseFloat(cols[colLat], 64)
	lon, errLon := strconv.ParseFloat(cols[colLon], 64)

	if name == "" || people < leastPeople || !position.ValidLatLon(lat, lon) ||
		errors.Join(errPeople, errLat, errLon) != nil {
		return none, false
	}

	return city{Name: name, Lat: lat, Lon: lon, People: people}, true
}

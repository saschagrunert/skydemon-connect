// Command genplaces makes the file of places that names SkyDemon's towns,
// see package places, of GeoNames' cities500.zip, from
// download.geonames.org, for the release zip:
//
//	genplaces <cities500.zip> <places.bin.gz>
//
// Of each place it keeps the name, made as openAIP's are kept, and the
// position: GeoNames' name, else its ASCII one where only that makes an
// ident, or one with a letter, e.g. for a name in another script. A line that isn't a place,
// e.g. without a position, is left out, and counted.
package main

import (
	"archive/zip"
	"bufio"
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"time"
	"unicode"

	"github.com/saschagrunert/skydemon-connect/internal/fileio"
	"github.com/saschagrunert/skydemon-connect/internal/openaip"
	"github.com/saschagrunert/skydemon-connect/internal/places"
)

const (
	// args is the program's name, the zip and the file.
	args      = 3
	exitUsage = 2
	// The columns of GeoNames' lines used, of 19, separated by tabs.
	colName      = 1
	colASCII     = 2
	colLat       = 4
	colLon       = 5
	minColumns   = colLon + 1
	maxLine      = 1 << 20
	maxLat       = 90
	maxLon       = 180
	sourcePrefix = "GeoNames "
	// maxText is far more than cities500.txt's 42 MB.
	maxText = 512 << 20
)

var (
	errNoText   = errors.New("no <name>.txt in the zip")
	errNoPlaces = errors.New("no places")
)

func main() {
	if len(os.Args) != args {
		_, _ = fmt.Fprintln(os.Stderr, "usage: genplaces <cities500.zip> <places.bin.gz>")

		os.Exit(exitUsage)
	}

	made, err := run(os.Args[1], os.Args[2])
	if err != nil {
		_, _ = fmt.Fprintln(os.Stderr, "genplaces:", err)

		os.Exit(1)
	}

	_, _ = fmt.Fprintf(
		os.Stdout,
		"genplaces: %d places, %d lines left out, of %s of %s, SHA-256 %s\n",
		made.places,
		made.skipped,
		made.origin.Source,
		made.origin.Date,
		made.origin.SHA256,
	)
}

// made is what run made: of what, how many places, and how many lines
// were left out.
type made struct {
	origin          places.Origin
	places, skipped int
}

// run writes out from the zip at in, whole or not at all.
func run(in, out string) (made, error) {
	text, origin, err := readZip(in)
	if err != nil {
		return made{}, err
	}

	list, skipped, err := parse(bytes.NewReader(text))
	if err != nil {
		return made{}, err
	}

	var b bytes.Buffer

	err = places.Write(&b, origin, list)
	if err != nil {
		return made{}, err
	}

	err = fileio.Write(out, b.Bytes())
	if err != nil {
		return made{}, err
	}

	return made{origin: origin, places: len(list), skipped: skipped}, nil
}

// readZip is the text of <name>.txt in the zip at path, e.g. cities500.txt
// in cities500.zip, and its origin: the source, e.g. "GeoNames
// cities500", the date it was made, by its time in the zip, and the
// zip's SHA-256, which tells the download.
func readZip(path string) ([]byte, places.Origin, error) {
	sum, err := sha256Of(path)
	if err != nil {
		return nil, places.Origin{}, err
	}

	r, err := zip.OpenReader(path)
	if err != nil {
		return nil, places.Origin{}, fmt.Errorf("%s: %w", path, err)
	}

	defer func() { _ = r.Close() }()

	name := strings.TrimSuffix(filepath.Base(path), filepath.Ext(path))

	for _, f := range r.File {
		if f.Name != name+".txt" {
			continue
		}

		entry, err := f.Open()
		if err != nil {
			return nil, places.Origin{}, fmt.Errorf("%s: %w", f.Name, err)
		}

		text, err := fileio.ReadAtMost(entry, maxText)
		_ = entry.Close()

		if err != nil {
			return nil, places.Origin{}, fmt.Errorf("%s: %w", f.Name, err)
		}

		return text, places.Origin{
			Source: sourcePrefix + name, Date: f.Modified.UTC().Format(time.DateOnly), SHA256: sum,
		}, nil
	}

	return nil, places.Origin{}, fmt.Errorf("%s: %w", path, errNoText)
}

// sha256Of is the SHA-256 of the file at path, in hex.
func sha256Of(path string) (string, error) {
	f, err := os.Open(path)
	if err != nil {
		return "", err
	}

	defer func() { _ = f.Close() }()

	h := sha256.New()

	_, err = io.Copy(h, f)
	if err != nil {
		return "", fmt.Errorf("%s: %w", path, err)
	}

	return hex.EncodeToString(h.Sum(nil)), nil
}

// parse is the places of GeoNames' lines in r, and how many lines were
// left out.
func parse(r io.Reader) ([]places.Place, int, error) {
	var (
		list    []places.Place
		skipped int
	)

	s := bufio.NewScanner(r)
	s.Buffer(make([]byte, 0, bufio.MaxScanTokenSize), maxLine)

	for s.Scan() {
		p, ok := placeOf(s.Text())
		if !ok {
			skipped++

			continue
		}

		list = append(list, p)
	}

	err := s.Err()
	if err != nil {
		return nil, 0, fmt.Errorf("read: %w", err)
	}

	if len(list) == 0 {
		return nil, skipped, errNoPlaces
	}

	return list, skipped, nil
}

// placeOf is the place of a line, false for one that isn't.
func placeOf(line string) (places.Place, bool) {
	cols := strings.Split(line, "\t")
	if len(cols) < minColumns {
		return places.Place{}, false
	}

	lat, err := strconv.ParseFloat(cols[colLat], 64)
	if err != nil || !(lat >= -maxLat && lat <= maxLat) {
		return places.Place{}, false
	}

	lon, err := strconv.ParseFloat(cols[colLon], 64)
	if err != nil || !(lon >= -maxLon && lon <= maxLon) {
		return places.Place{}, false
	}

	name := nameOf(cols[colName], cols[colASCII])
	if name == "" {
		return places.Place{}, false
	}

	return places.Place{Name: name, Lat: lat, Lon: lon}, true
}

// nameOf is a place's name, cleaned as openAIP's: its name, else its
// ASCII name where only that makes an ident with a letter, or any ident,
// e.g. NIKO2, not 2, of "Николаевка-2"; where neither does, still its
// name, "" for none.
func nameOf(name, ascii string) string {
	name, ascii = openaip.CleanName(name), openaip.CleanName(ascii)
	if identRank(ascii) > identRank(name) {
		return ascii
	}

	return name
}

// identRank is how well name makes an ident: 2 for one with a letter, 1
// for digits only, 0 for none.
func identRank(name string) int {
	ident := openaip.Ident(name)

	switch {
	case strings.ContainsFunc(ident, unicode.IsLetter):
		return 2 //nolint:mnd // the best
	case ident != "":
		return 1
	default:
		return 0
	}
}

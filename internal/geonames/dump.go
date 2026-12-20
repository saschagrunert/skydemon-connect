// Package geonames names SkyDemon's towns from GeoNames
// (https://www.geonames.org): from the places of 500 people or more
// bundled beside the exe, see internal/places, and from the populated
// places of the towns' countries, which it fetches from GeoNames'
// download server as needed, one country at a time, sending only the
// country's code, and keeps on disk. See docs/names.md.
package geonames

import (
	"archive/zip"
	"bufio"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"strconv"
	"strings"
	"time"
	"unicode"

	"github.com/saschagrunert/skydemon-connect/internal/fileio"
	"github.com/saschagrunert/skydemon-connect/internal/ident"
	"github.com/saschagrunert/skydemon-connect/internal/places"
	"github.com/saschagrunert/skydemon-connect/internal/position"
)

const (
	// The columns of GeoNames' lines used, of 19, separated by tabs.
	colName    = 1
	colASCII   = 2
	colLat     = 4
	colLon     = 5
	colClass   = 6
	colCode    = 7
	colCountry = 8
	minColumns = colCountry + 1
	maxLine    = 1 << 20
	// populated is the feature class of populated places.
	populated = "P"
	// sourcePrefix starts a dump's source, e.g. "GeoNames AT".
	sourcePrefix = "GeoNames "
	// maxText bounds a dump's text, unzipped: far more than the USA's,
	// the largest country's, of a few hundred MB.
	maxText = 2 << 30
)

var (
	// ErrNoText is a zip without the text of its places.
	ErrNoText = errors.New("no text of places in the zip")
	// ErrTooMany is a dump of more places than a file of them holds.
	ErrTooMany = errors.New("too many places")
)

// Dump is the populated places of one of GeoNames' dumps, e.g. AT.zip or
// cities500.zip, what they were made of, e.g. "GeoNames AT" of
// "2026-11-29", and how many lines were left out.
type Dump struct {
	places.Origin

	Places  []places.Place
	Skipped int
}

// ReadZip is the dump of <name>.txt in the zip at path, e.g. AT.txt in
// AT.zip, read line by line, never whole; its date is the text's time in
// the zip, its SHA-256 the zip's, which tells the download. A zip that
// another program has open for a moment, e.g. a virus scanner checking
// the download, is read again for about a second, see
// fileio.WhileInUse, also when that holds it up as it is read. An error
// opening or reading it is a *fs.PathError.
func ReadZip(path, name string) (Dump, error) {
	var dump Dump

	err := fileio.WhileInUse(func() error {
		var err error

		dump, err = readZip(path, name)

		return err
	})

	return dump, err
}

// readZip is ReadZip, read once.
func readZip(path, name string) (Dump, error) {
	f, err := fileio.OpenOnce(path)
	if err != nil {
		return Dump{}, err
	}

	defer func() { _ = f.Close() }()

	h := sha256.New()

	size, err := io.Copy(h, f)
	if err != nil {
		return Dump{}, fmt.Errorf("%s: %w", path, err)
	}

	r, err := zip.NewReader(f, size)
	if err != nil {
		return Dump{}, fmt.Errorf("%s: %w", path, err)
	}

	sum := hex.EncodeToString(h.Sum(nil))

	for _, f := range r.File {
		if f.Name != name+".txt" {
			continue
		}

		if f.UncompressedSize64 > maxText {
			return Dump{}, fmt.Errorf("%s: %w", f.Name, fileio.ErrTooBig)
		}

		entry, err := f.Open()
		if err != nil {
			return Dump{}, fmt.Errorf("%s: %w", f.Name, err)
		}

		list, skipped, err := parse(io.LimitReader(entry, maxText))
		_ = entry.Close()

		if err != nil {
			return Dump{}, fmt.Errorf("%s: %w", f.Name, err)
		}

		return Dump{
			Source: sourcePrefix + name, Date: f.Modified.UTC().Format(time.DateOnly), SHA256: sum,
			Places: list, Skipped: skipped,
		}, nil
	}

	return Dump{}, fmt.Errorf("%s: %w: %s.txt", path, ErrNoText, name)
}

// parse is the populated places of GeoNames' lines in r, and how many
// lines were left out: those of other features, e.g. a mountain, of
// places that are no more, see gone, and lines that aren't places, e.g.
// without a position. More than places.MaxPlaces are ErrTooMany.
func parse(r io.Reader) ([]places.Place, int, error) {
	return parseAtMost(r, places.MaxPlaces)
}

// parseAtMost is parse of no more than most places.
func parseAtMost(r io.Reader, most int) ([]places.Place, int, error) {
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

		if len(list) == most {
			return nil, 0, fmt.Errorf("%w: more than %d", ErrTooMany, most)
		}

		list = append(list, p)
	}

	err := s.Err()
	if err != nil {
		return nil, 0, fmt.Errorf("read: %w", err)
	}

	return list, skipped, nil
}

// placeOf is the place of a line, false for one that isn't a populated
// place.
func placeOf(line string) (places.Place, bool) {
	cols := strings.Split(line, "\t")
	if len(cols) < minColumns || cols[colClass] != populated || gone(cols[colCode]) {
		return places.Place{}, false
	}

	lat, lon, ok := positionOf(cols)
	name := nameOf(cols[colName], cols[colASCII])

	if !ok || name == "" {
		return places.Place{}, false
	}

	country := cols[colCountry]
	if !places.IsCountry(country) {
		country = ""
	}

	return places.Place{
		Name: name, Lat: lat, Lon: lon, Country: country, Kind: kindOf(cols[colCode]),
	}, true
}

// positionOf is the position of a line's columns, false for none.
func positionOf(cols []string) (float64, float64, bool) {
	lat, latErr := strconv.ParseFloat(cols[colLat], 64)
	lon, lonErr := strconv.ParseFloat(cols[colLon], 64)

	if latErr != nil || lonErr != nil || !position.ValidLatLon(lat, lon) {
		return 0, 0, false
	}

	return lat, lon, true
}

// gone reports whether a populated place's feature code is of one that
// is no more: historical (PPLH), abandoned (PPLQ), destroyed (PPLW), or a
// historical capital (PPLCH), see
// https://www.geonames.org/export/codes.html.
func gone(code string) bool {
	switch code {
	case "PPLH", "PPLQ", "PPLW", "PPLCH":
		return true
	default:
		return false
	}
}

// kindOf is the kind of a populated place by its feature code: a
// capital (PPLC), a seat of government (PPLG) or of a first- or
// second-order division (PPLA, PPLA2); a seat of a third- to fifth-order
// one (PPLA3 to PPLA5); a section of a place (PPLX); else, e.g. a village
// (PPL) or a locality (PPLL), any other.
func kindOf(code string) places.Kind {
	switch code {
	case "PPLA", "PPLA2", "PPLC", "PPLG":
		return places.KindSeat
	case "PPLA3", "PPLA4", "PPLA5":
		return places.KindLocalSeat
	case "PPLX":
		return places.KindSection
	default:
		return places.KindPlace
	}
}

// nameOf is a place's name, cleaned by ident.Clean: its name, else its
// ASCII name where only that makes an ident with a letter, or any ident,
// e.g. NIKO2, not 2, of "Николаевка-2", or one as good that makes
// another ident where the name has a letter an ident leaves out and the
// ASCII name none, e.g. GHARD of "Ghardaia", not ARDAI of "Ɣardaia";
// where neither does, still its name, "" for none. A transliteration of
// letters that fold, e.g. Buehl of "Bühl", or of one that makes the same
// ident, e.g. Hawaii of "Hawaiʻi", isn't taken.
func nameOf(name, ascii string) string {
	name, ascii = ident.Clean(name), ident.Clean(ascii)
	asciiRank, nameRank := identRank(ascii), identRank(name)

	if asciiRank > nameRank ||
		asciiRank == nameRank && ident.DropsLetter(name) && !ident.DropsLetter(ascii) &&
			ident.OfPlace(ascii) != ident.OfPlace(name) {
		return ascii
	}

	return name
}

// identRank is how well name makes an ident: 2 for one with a letter, 1
// for digits only, 0 for none.
func identRank(name string) int {
	id := ident.OfPlace(name)

	switch {
	case strings.ContainsFunc(id, unicode.IsLetter):
		return 2 //nolint:mnd // the best
	case id != "":
		return 1
	default:
		return 0
	}
}

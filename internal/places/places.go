// Package places looks up the name of the place nearest to a position,
// from a file of names and positions made at build time from GeoNames'
// cities500 by internal/places/genplaces, which ships beside the exe:
// see docs/routes.md.
//
// The file is gzip of: the magic "SDCPLACE", the version (uint16), the
// source, the date and the SHA-256 of the download it was made of (each a
// byte of length and as many of UTF-8), the number of places n (uint32),
// then n latitudes and n longitudes, each in 1e-5 degrees (int32), and n
// names, each a byte of length, at least 1, and as many of UTF-8. All
// numbers are big-endian.
package places

import (
	"bytes"
	"compress/gzip"
	"encoding/binary"
	"errors"
	"fmt"
	"io"
	"math"
	"os"
	"slices"
	"unicode/utf8"

	"github.com/saschagrunert/skydemon-connect/internal/fileio"
	"github.com/saschagrunert/skydemon-connect/internal/position"
)

const (
	magic   = "SDCPLACE"
	version = 1
	// scale is the positions' unit, 1e-5 degrees, about 1 m: GeoNames
	// gives five decimals.
	scale = 1e5
	// maxPlaces is far more than cities500's 240,000 or so; maxGzip and
	// maxData, the file and what it holds, far more than its 3 and 5 MB.
	maxPlaces = 1_000_000
	maxGzip   = 32 << 20
	maxData   = 64 << 20
	// maxText is the longest name or text of the header in bytes, as its
	// length is a byte.
	maxText = math.MaxUint8
	// minPlace is the fewest bytes of a place: its position and a name of
	// one byte, with its length.
	minPlace = 4 + 4 + 2
	// cellsPerDeg is the grid's cells per degree: a cell is 0.1 degrees,
	// 11 km north to south.
	cellsPerDeg = 10
	latCells    = 180*cellsPerDeg + 1
	lonCells    = 360 * cellsPerDeg
	// maxSearchM is the farthest Nearest looks, which keeps it quick.
	maxSearchM = 50_000
	// earthRadiusM is position's mean radius, less a little, so that a
	// degree is taken as a little shorter than it is, and the cells looked
	// in cover all within the distance.
	earthRadiusM = 6_350_000
	// roundingM is how much farther than asked a place may be, for the
	// rounding of the distance, e.g. of one at the very point or pole
	// with a distance of 0: far less than the positions' 1e-5 degrees.
	roundingM = 0.01
	maxLat    = 90
	maxLon    = 180
)

// errBad is a file that is not one of places, or a broken one.
var errBad = errors.New("not a places file, or a broken one")

// Place is a named position.
type Place struct {
	Name     string
	Lat, Lon float64
}

// Origin is what places were made of: the source, e.g. "GeoNames
// cities500", the date of its data, e.g. "2026-11-29", and the SHA-256 of
// the download, in hex.
type Origin struct {
	Source, Date, SHA256 string
}

// Places are places with a grid by position, from Load.
type Places struct {
	Origin

	lat, lon []int32
	// names are the names, each after a byte of its length, which starts
	// at at[i].
	names []byte
	at    []uint32
	// order are the places by cell, the cells' keys in keys.
	order []uint32
	keys  []uint32
}

// Len is how many places there are.
func (p *Places) Len() int { return len(p.lat) }

// Load reads the places at path and builds their grid: a file that isn't
// one, too large or broken, is an error.
func Load(path string) (*Places, error) {
	f, err := os.Open(path)
	if err != nil {
		return nil, err
	}

	defer func() { _ = f.Close() }()

	b, err := fileio.ReadAtMost(f, maxGzip)
	if err != nil {
		return nil, fmt.Errorf("%s: %w", path, err)
	}

	p, err := decode(b)
	if err != nil {
		return nil, fmt.Errorf("%s: %w", path, err)
	}

	return p, nil
}

// decode is Load of the file's bytes, b.
func decode(b []byte) (*Places, error) {
	z, err := gzip.NewReader(bytes.NewReader(b))
	if err != nil {
		return nil, fmt.Errorf("%w: %w", errBad, err)
	}

	data, err := fileio.ReadAtMost(z, maxData)
	if err != nil {
		return nil, fmt.Errorf("%w: %w", errBad, err)
	}

	p, err := parse(data)
	if err != nil {
		return nil, err
	}

	p.index()

	return p, nil
}

// reader reads the file's fields, the first error stopping it.
type reader struct {
	b   []byte
	err error
}

func (r *reader) take(n int) []byte {
	if r.err != nil || n < 0 || n > len(r.b) {
		if r.err == nil {
			r.err = fmt.Errorf("%w: cut short", errBad)
		}

		return nil
	}

	out := r.b[:n]
	r.b = r.b[n:]

	return out
}

func (r *reader) uint8() int {
	b := r.take(1)
	if b == nil {
		return 0
	}

	return int(b[0])
}

func (r *reader) uint16() int {
	b := r.take(2) //nolint:mnd // its size
	if b == nil {
		return 0
	}

	return int(binary.BigEndian.Uint16(b))
}

func (r *reader) uint32() uint32 {
	b := r.take(4) //nolint:mnd // its size
	if b == nil {
		return 0
	}

	return binary.BigEndian.Uint32(b)
}

// text is a byte of length and as many of UTF-8.
func (r *reader) text() string {
	b := r.take(r.uint8())
	if r.err == nil && !utf8.Valid(b) {
		r.err = fmt.Errorf("%w: not UTF-8", errBad)
	}

	return string(b)
}

// parse is the places of data, ungzipped, without their grid.
func parse(data []byte) (*Places, error) {
	r := &reader{b: data, err: nil}

	p, n, err := header(r)
	if err != nil {
		return nil, err
	}

	p.lat, p.lon = coords(r, n, maxLat), coords(r, n, maxLon)
	// Kept before they are read, and apart from the positions, which
	// are copied: what was read goes.
	p.names = slices.Clone(r.b)
	p.at = names(r, n)

	if r.err != nil {
		return nil, r.err
	}

	if len(r.b) > 0 {
		return nil, fmt.Errorf("%w: %d bytes after the places", errBad, len(r.b))
	}

	return p, nil
}

// header is the places of r's header, without any yet, and how many
// there are: no more than the bytes after it can hold.
func header(r *reader) (*Places, int, error) {
	if string(r.take(len(magic))) != magic {
		return nil, 0, fmt.Errorf("%w: no %s at its start", errBad, magic)
	}

	if v := r.uint16(); r.err == nil && v != version {
		return nil, 0, fmt.Errorf("%w: version %d, not %d", errBad, v, version)
	}

	p := &Places{Source: r.text(), Date: r.text(), SHA256: r.text()}
	n := int(r.uint32())

	if r.err != nil {
		return nil, 0, r.err
	}

	// Checked before anything is made of n.
	if n > maxPlaces || n*minPlace > len(r.b) {
		return nil, 0, fmt.Errorf("%w: %d places in %d bytes", errBad, n, len(r.b))
	}

	return p, n, nil
}

// names are where each of the n names of r starts, from r's start.
func names(r *reader, n int) []uint32 {
	starts := make([]uint32, 0, n)
	all := len(r.b)

	for range n {
		start := all - len(r.b)

		size := r.uint8()
		if r.err == nil && size == 0 {
			r.err = fmt.Errorf("%w: a place without a name", errBad)
		}

		if name := r.take(size); r.err == nil && !utf8.Valid(name) {
			r.err = fmt.Errorf("%w: a name not UTF-8", errBad)
		}

		starts = append(starts, uint32(start)) //nolint:gosec // less than maxData
	}

	return starts
}

// coords are n latitudes or longitudes of r, each within limit degrees.
func coords(r *reader, n int, limit int32) []int32 {
	b := r.take(4 * n) //nolint:mnd // an int32's size
	if b == nil {
		return nil
	}

	out := make([]int32, n)
	for i := range out {
		v := int32(binary.BigEndian.Uint32(b[4*i:])) //nolint:gosec // as written

		if v < -limit*scale || v > limit*scale {
			r.err = fmt.Errorf("%w: a position beyond %d degrees", errBad, limit)

			return nil
		}

		out[i] = v
	}

	return out
}

// cellOf is the grid's cell of a position in 1e-5 degrees: 0.1 degrees of
// latitude by 0.1 of longitude, from 90 S and 180 W.
func cellOf(lat, lon int32) uint32 {
	const per = scale / cellsPerDeg

	y := (lat + maxLat*scale) / per
	x := (lon + maxLon*scale) / per % lonCells

	return uint32(y)*lonCells + uint32(x) //nolint:gosec // both within the grid
}

// Nearest is the place nearest to lat, lon within maxM metres, 0 for one
// right there, and how far it is; false without one. It looks maxSearchM
// far at most.
func (p *Places) Nearest(lat, lon, maxM float64) (Place, float64, bool) {
	if p == nil || !usable(lat, lon, maxM) {
		return Place{}, 0, false
	}

	maxM = min(maxM, maxSearchM)
	area := gridAround(lat, lon, maxM)
	best, bestM := -1, maxM+roundingM

	for row := area.south; row <= area.north; row++ {
		for c := range area.cols {
			col := ((area.west+c)%lonCells + lonCells) % lonCells
			key := uint32(row*lonCells + col) //nolint:gosec // within the grid

			i, _ := slices.BinarySearch(p.keys, key)
			for ; i < len(p.keys) && p.keys[i] == key; i++ {
				if m := p.distanceM(p.order[i], lat, lon); m <= bestM {
					best, bestM = int(p.order[i]), m
				}
			}
		}
	}

	if best < 0 {
		return Place{}, 0, false
	}

	return p.place(uint32(best)), bestM, true
}

// index sorts the places by cell.
func (p *Places) index() {
	p.order = make([]uint32, len(p.lat))
	cells := make([]uint32, len(p.lat))

	for i := range p.order {
		p.order[i] = uint32(i)
		cells[i] = cellOf(p.lat[i], p.lon[i])
	}

	slices.SortStableFunc(p.order, func(a, b uint32) int {
		return int(cells[a]) - int(cells[b])
	})

	p.keys = make([]uint32, len(p.order))
	for i, at := range p.order {
		p.keys[i] = cells[at]
	}
}

// place is place i.
func (p *Places) place(i uint32) Place {
	start := p.at[i]
	name := string(p.names[start+1 : start+1+uint32(p.names[start])])

	return Place{Name: name, Lat: float64(p.lat[i]) / scale, Lon: float64(p.lon[i]) / scale}
}

// distanceM is how far place i is from lat, lon, in metres.
func (p *Places) distanceM(i uint32, lat, lon float64) float64 {
	return position.DistanceM(lat, lon, float64(p.lat[i])/scale, float64(p.lon[i])/scale)
}

// usable reports whether Nearest can look for a place within maxM of
// lat, lon: a position, and a distance.
func usable(lat, lon, maxM float64) bool {
	return position.Finite(lat) && position.Finite(lon) && maxM >= 0 &&
		math.Abs(lat) <= maxLat && math.Abs(lon) <= maxLon
}

// grid is the cells to look in: the rows south to north, and cols of
// columns from west on, round the antimeridian.
type grid struct {
	south, north, west, cols int
}

// gridAround is the cells within maxM of lat, lon, and a cell more each
// way, for a place on a cell's edge, also with maxM 0: north to south,
// and east to west as wide as maxM is at the latitude nearest a pole, all
// the way round in a pole's row or the one next to it.
func gridAround(lat, lon, maxM float64) grid {
	dLat := maxM / earthRadiusM * position.DegPerRad
	area := grid{
		south: cellRow(lat-dLat) - 1, north: cellRow(lat+dLat) + 1, west: 0, cols: lonCells,
	}
	area.south, area.north = max(area.south, 0), min(area.north, latCells-1)

	cosLat := math.Cos(min(maxLat, math.Abs(lat)+dLat) / position.DegPerRad)
	if dLon := dLat / cosLat; area.south > 1 && area.north < latCells-2 && dLon < maxLon {
		area.west = int(math.Floor((lon-dLon+maxLon)*cellsPerDeg)) - 1
		east := int(math.Floor((lon+dLon+maxLon)*cellsPerDeg)) + 1
		area.cols = min(east-area.west+1, lonCells)
	}

	return area
}

// cellRow is the grid's row of a latitude, within the grid.
func cellRow(lat float64) int {
	return min(max(int(math.Floor((lat+maxLat)*cellsPerDeg)), 0), latCells-1)
}

// Write writes places as a file of them, made of origin: each name 1 to
// 255 bytes of UTF-8, as are the origin's texts, at most, each position
// within range, rounded to 1e-5 degrees.
func Write(w io.Writer, origin Origin, list []Place) error {
	err := check(origin, list)
	if err != nil {
		return err
	}

	zipped, err := gzip.NewWriterLevel(w, gzip.BestCompression)
	if err != nil {
		return fmt.Errorf("gzip: %w", err)
	}

	_, err = zipped.Write(encode(origin, list))
	if err == nil {
		err = zipped.Close()
	}

	if err != nil {
		return fmt.Errorf("gzip: %w", err)
	}

	return nil
}

// check is an error unless Write can write origin and list.
func check(origin Origin, list []Place) error {
	if len(list) > maxPlaces {
		return fmt.Errorf("%w: %d places, more than %d", errBad, len(list), maxPlaces)
	}

	if !validText(origin.Source) || !validText(origin.Date) || !validText(origin.SHA256) {
		return fmt.Errorf("%w: origin %+v", errBad, origin)
	}

	for _, p := range list {
		if !(math.Abs(p.Lat) <= maxLat && math.Abs(p.Lon) <= maxLon) {
			return fmt.Errorf("%w: %q at %f, %f", errBad, p.Name, p.Lat, p.Lon)
		}

		if p.Name == "" || !validText(p.Name) {
			return fmt.Errorf("%w: name %q", errBad, p.Name)
		}
	}

	return nil
}

// validText reports whether s can be a text of the file: at most maxText
// bytes of UTF-8.
func validText(s string) bool { return len(s) <= maxText && utf8.ValidString(s) }

// encode is the file of origin and list, checked, before gzip.
func encode(origin Origin, list []Place) []byte {
	b := binary.BigEndian.AppendUint16([]byte(magic), version)

	for _, s := range []string{origin.Source, origin.Date, origin.SHA256} {
		b = append(b, byte(len(s))) //nolint:gosec // checked
		b = append(b, s...)
	}

	b = binary.BigEndian.AppendUint32(b, uint32(len(list))) //nolint:gosec // checked

	for _, p := range list {
		b = binary.BigEndian.AppendUint32(b, fixed(p.Lat))
	}

	for _, p := range list {
		b = binary.BigEndian.AppendUint32(b, fixed(p.Lon))
	}

	for _, p := range list {
		b = append(b, byte(len(p.Name))) //nolint:gosec // checked
		b = append(b, p.Name...)
	}

	return b
}

// fixed is deg in 1e-5 degrees, as the file holds it.
func fixed(deg float64) uint32 {
	return uint32(int32(math.Round(deg * scale))) //nolint:gosec // within 180 degrees
}

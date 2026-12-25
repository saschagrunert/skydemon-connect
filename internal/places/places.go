// Package places looks up the places near a position, and the one a
// town is, from a file of names and positions made at build time from
// GeoNames' cities500 by internal/places/genplaces, which ships beside
// the exe and the planner's page, or of a country's places from GeoNames,
// see internal/geonames: see docs/names.md.
//
// The file is gzip of: the magic "SDCPLACE", the version (uint16), the
// source, the date and the SHA-256 of the download it was made of (each a
// byte of length and as many of UTF-8), the number of places n (uint32),
// then n latitudes and n longitudes, each in 1e-5 degrees (int32), n
// names, each a byte of length, at least 1, and as many of UTF-8, n
// countries, each its ISO 3166-1 alpha-2 code or two zero bytes for none,
// and n kinds, each a byte of a Kind, 0 to 3. All numbers are big-endian.
package places

import (
	"bytes"
	"cmp"
	"compress/gzip"
	"encoding/binary"
	"errors"
	"fmt"
	"math"
	"slices"
	"unicode/utf8"

	"github.com/saschagrunert/skydemon-connect/internal/fileio"
	"github.com/saschagrunert/skydemon-connect/internal/position"
)

const (
	magic = "SDCPLACE"
	// version is the file's format: another is refused. 2 added the
	// countries and kinds.
	version = 2
	// countrySize is a country code's bytes.
	countrySize = 2
	// scale is the positions' unit, 1e-5 degrees, about 1 m: GeoNames
	// gives five decimals.
	scale = 1e5
	// MaxPlaces is the most places a file holds: far more than
	// cities500's 240,000 or so, or a large country's populated places;
	// maxGzip and maxData, the file and what it holds, far more than
	// cities500's 3 and 6 MB.
	MaxPlaces = 2_000_000
	maxGzip   = 64 << 20
	maxData   = 128 << 20
	// maxText is the longest name or text of the header in bytes, as its
	// length is a byte.
	maxText = math.MaxUint8
	// minPlace is the fewest bytes of a place: its position, a name of
	// one byte, with its length, its country and its kind.
	minPlace = 4 + 4 + 2 + countrySize + 1
	// cellsPerDeg is the grid's cells per degree: a cell is 0.1 degrees,
	// 11 km north to south.
	cellsPerDeg = 10
	latCells    = 180*cellsPerDeg + 1
	lonCells    = 360 * cellsPerDeg
	// maxSearchM is the farthest Within looks, which keeps it quick.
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

// Kind is what a place is, by GeoNames' feature code, see
// https://www.geonames.org/export/codes.html.
type Kind uint8

const (
	// KindPlace is any other populated place, e.g. a village (PPL) or a
	// locality (PPLL).
	KindPlace Kind = iota
	// KindSeat is a capital (PPLC), a seat of government (PPLG), or the
	// seat of a first- or second-order division (PPLA, PPLA2), e.g. of a
	// state or a district: a town, never given way, see Best.
	KindSeat
	// KindLocalSeat is the seat of a third- to fifth-order division
	// (PPLA3 to PPLA5), e.g. of a municipality: see Best.
	KindLocalSeat
	// KindSection is a section of a populated place (PPLX), e.g. a city's
	// old town, or a village made part of a municipality: see Best.
	KindSection
	// kinds is how many kinds there are.
	kinds
)

// IsSeat reports whether k is an administrative seat, of any order.
func (k Kind) IsSeat() bool { return k == KindSeat || k == KindLocalSeat }

// Place is a named position, in a country, by its ISO 3166-1 alpha-2
// code, "" for none, of a kind.
type Place struct {
	Name     string
	Lat, Lon float64
	Country  string
	Kind     Kind
}

// Near is a place and how far it is, in metres.
type Near struct {
	Place

	M float64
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
	// countries are two bytes each, zero for none, kinds one.
	countries, kinds []byte
	// order are the places by cell, the cells' keys in keys.
	order []uint32
	keys  []uint32
}

// Len is how many places there are.
func (p *Places) Len() int { return len(p.lat) }

// Load reads the places at path and builds their grid: a file that isn't
// one, too large or broken, is an error. It is tried again for about a
// second while another program has it open, see fileio.ReadFileAtMost,
// e.g. a virus scanner checking it after an update: read once at start,
// it would leave the town names off for the whole run.
func Load(path string) (*Places, error) {
	b, err := fileio.ReadFileAtMost(path, maxGzip)
	if err != nil {
		return nil, err
	}

	p, err := Decode(b)
	if err != nil {
		return nil, fmt.Errorf("%s: %w", path, err)
	}

	return p, nil
}

// Decode is Load of the file's bytes, b.
func Decode(b []byte) (*Places, error) {
	z, err := gzip.NewReader(bytes.NewReader(b))
	if err != nil {
		return nil, fmt.Errorf("%w: %w", errBad, err)
	}

	data, err := fileio.ReadAtMost(z, maxData)
	if err != nil {
		return nil, fmt.Errorf("%w: %w", errBad, err)
	}

	return DecodeUngzipped(data)
}

// DecodeUngzipped is Decode of the bytes once ungzipped, e.g. by a browser,
// which does so quicker than Go in it.
func DecodeUngzipped(data []byte) (*Places, error) {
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
	// Kept apart from the positions, which are copied: what was read
	// goes.
	start := r.b
	p.at = names(r, n)
	p.names = slices.Clone(start[:len(start)-len(r.b)])
	p.countries = countries(r, n)
	p.kinds = kindsOf(r, n)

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
	if n > MaxPlaces || n*minPlace > len(r.b) {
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

// countries are the n countries of r, two bytes each: a code of A to Z,
// or zero for none.
func countries(r *reader, n int) []byte {
	b := slices.Clone(r.take(countrySize * n))

	for i := 0; i < len(b) && r.err == nil; i += countrySize {
		if code := string(b[i : i+countrySize]); code != "\x00\x00" && !IsCountry(code) {
			r.err = fmt.Errorf("%w: country %q", errBad, code)
		}
	}

	return b
}

// kindsOf are the n kinds of r, a byte each, each a Kind.
func kindsOf(r *reader, n int) []byte {
	b := slices.Clone(r.take(n))

	for _, k := range b {
		if Kind(k) >= kinds && r.err == nil {
			r.err = fmt.Errorf("%w: kind %d", errBad, k)
		}
	}

	return b
}

// IsCountry reports whether s is an ISO 3166-1 alpha-2 code, as GeoNames
// gives one, e.g. AT.
func IsCountry(s string) bool {
	return len(s) == countrySize && s[0] >= 'A' && s[0] <= 'Z' && s[1] >= 'A' && s[1] <= 'Z'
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

// Within are the places within maxM metres of lat, lon, 0 for one right
// there, whose countries keep takes, all for a nil keep, nearest first.
// It looks maxSearchM far at most, also for a maxM farther.
func (p *Places) Within(lat, lon, maxM float64, keep func(country string) bool) []Near {
	var near []Near

	maxM = min(maxM, maxSearchM)
	p.each(lat, lon, maxM, func(i uint32, m float64) {
		if m <= maxM+roundingM && (keep == nil || keep(p.country(i))) {
			near = append(near, Near{Place: p.place(i), M: m})
		}
	})

	// Stable, by the order of the cells and places: the same each time.
	slices.SortStableFunc(near, func(a, b Near) int { return cmp.Compare(a.M, b.M) })

	return near
}

// each calls fn with each place, and how far it is, of the cells within
// maxM of lat, lon, which Within bounds to maxSearchM: some may be
// farther.
func (p *Places) each(lat, lon, maxM float64, fn func(i uint32, m float64)) {
	if p == nil || !usable(lat, lon, maxM) {
		return
	}

	area := gridAround(lat, lon, maxM)

	for row := area.south; row <= area.north; row++ {
		for c := range area.cols {
			col := ((area.west+c)%lonCells + lonCells) % lonCells
			key := uint32(row*lonCells + col) //nolint:gosec // within the grid

			i, _ := slices.BinarySearch(p.keys, key)
			for ; i < len(p.keys) && p.keys[i] == key; i++ {
				fn(p.order[i], p.distanceM(p.order[i], lat, lon))
			}
		}
	}
}

const (
	// seatSlackM is how much farther than the nearest place a capital or
	// the like may be to be the town: see Best.
	seatSlackM = 150
	// coincideM is how near to a seat a place is taken as at the seat:
	// GeoNames often has a municipality's seat at the very position of
	// one of its hamlets; others are more than 70 m apart.
	coincideM = 50
)

// Best is the one of near, places within reach of a town's position,
// that the town is, by its index; -1 for none. It is the nearest, of
// those as near the first by kind, see nearestOf, except that a place
// that isn't a seat gives way to the nearest seat
//
//   - at the place, less than coincideM from it, e.g. where GeoNames has
//     a hamlet at a municipality's seat;
//   - of KindSeat, e.g. a capital, at most seatSlackM farther, or
//     anywhere in near where the place is a section of one (PPLX), e.g. a
//     city's old town or district;
//   - of KindLocalSeat at most seatSlackM farther where the place is a
//     section: farther, the section may be a village of its own.
//
// A seat never gives way: GeoNames may have a municipality's seat apart
// from the village a map names, but nothing it has tells those from the
// many seats that are the town.
func Best(near []Near) int {
	best := nearestOf(near, func(Near) bool { return true })
	if best < 0 {
		return -1
	}

	if seat := seatFor(near, near[best]); seat >= 0 {
		return seat
	}

	return best
}

// seatFor is the seat of near that the nearest place gives way to, see
// Best, by its index; -1 for none, also where the nearest is a seat.
func seatFor(near []Near, nearest Near) int {
	if nearest.Kind.IsSeat() {
		return -1
	}

	section := nearest.Kind == KindSection

	return nearestOf(near, func(n Near) bool {
		slack := n.M <= nearest.M+seatSlackM

		return n.Kind.IsSeat() && (apartM(n, nearest) < coincideM ||
			n.Kind == KindSeat && (slack || section) || section && slack)
	})
}

// apartM is how far apart places a and b are, in metres.
func apartM(a, b Near) float64 { return position.DistanceM(a.Lat, a.Lon, b.Lat, b.Lon) }

// nearestOf is the nearest of near that takes, by its index; of those
// as near, e.g. at the same position, the first by kind, a capital or
// the like, a municipality's seat, another place, a section, then by
// name, whatever the order of near; -1 for none.
func nearestOf(near []Near, takes func(Near) bool) int {
	best := -1

	for i := range near {
		if takes(near[i]) && (best < 0 || before(near[i], near[best])) {
			best = i
		}
	}

	return best
}

// before reports whether a goes before b, see nearestOf.
func before(a, b Near) bool {
	if a.M != b.M {
		return a.M < b.M
	}

	if ra, rb := rank(a.Kind), rank(b.Kind); ra != rb {
		return ra > rb
	}

	return a.Name < b.Name
}

// rank is how a kind goes first among places as near, the highest first.
func rank(k Kind) int {
	switch k {
	case KindSeat:
		return 3 //nolint:mnd // the first
	case KindLocalSeat:
		return 2 //nolint:mnd // the next
	case KindPlace:
		return 1
	case KindSection, kinds:
		return 0
	}

	return 0
}

// index sorts the places by cell, those of one in their order: as numbers
// of both, the cell first, which takes a third of the time that sorting
// them by a function does.
func (p *Places) index() {
	const half = 32

	both := make([]uint64, len(p.lat))
	for i := range both {
		both[i] = uint64(cellOf(p.lat[i], p.lon[i]))<<half | uint64(i)
	}

	slices.Sort(both)

	p.order = make([]uint32, len(both))
	p.keys = make([]uint32, len(both))

	for i, one := range both {
		p.order[i], p.keys[i] = uint32(one), uint32(one>>half) //nolint:gosec // its halves
	}
}

// place is place i.
func (p *Places) place(i uint32) Place {
	start := p.at[i]
	name := string(p.names[start+1 : start+1+uint32(p.names[start])])

	return Place{
		Name: name, Lat: float64(p.lat[i]) / scale, Lon: float64(p.lon[i]) / scale,
		Country: p.country(i), Kind: Kind(p.kinds[i]),
	}
}

// country is place i's country, "" for none.
func (p *Places) country(i uint32) string {
	code := p.countries[countrySize*i : countrySize*(i+1)]
	if code[0] == 0 {
		return ""
	}

	return string(code)
}

// distanceM is how far place i is from lat, lon, in metres.
func (p *Places) distanceM(i uint32, lat, lon float64) float64 {
	return position.DistanceM(lat, lon, float64(p.lat[i])/scale, float64(p.lon[i])/scale)
}

// usable reports whether Within can look for places within maxM of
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

// Of is places of list, made of origin, as Encode writes them and Load
// reads them back, without a file: e.g. those just fetched.
func Of(origin Origin, list []Place) (*Places, error) {
	err := check(origin, list)
	if err != nil {
		return nil, err
	}

	return of(encode(origin, list))
}

// Encode is the file of places of list, made of origin, gz, and the
// places Of makes, p, of one check and encoding of list: e.g. a
// country's places just fetched, to keep and to use, of a dump that may
// be large. In the file each name is 1 to 255 bytes of UTF-8, as are the
// origin's texts, at most, each position within range, rounded to 1e-5
// degrees, each country "" or a code, each kind a Kind.
func Encode(origin Origin, list []Place) ([]byte, *Places, error) {
	err := check(origin, list)
	if err != nil {
		return nil, nil, err
	}

	data := encode(origin, list)

	var zipped bytes.Buffer

	gzipper, err := gzip.NewWriterLevel(&zipped, gzip.BestCompression)
	if err == nil {
		_, err = gzipper.Write(data)
	}

	if err == nil {
		err = gzipper.Close()
	}

	if err != nil {
		return nil, nil, fmt.Errorf("gzip: %w", err)
	}

	p, err := of(data)
	if err != nil {
		return nil, nil, err
	}

	return zipped.Bytes(), p, nil
}

// of is Of of data, the file encode made, before gzip.
func of(data []byte) (*Places, error) {
	p, err := parse(data)
	if err != nil {
		return nil, err
	}

	p.index()

	return p, nil
}

// check is an error unless Encode can write origin and list.
func check(origin Origin, list []Place) error {
	if len(list) > MaxPlaces {
		return fmt.Errorf("%w: %d places, more than %d", errBad, len(list), MaxPlaces)
	}

	if !validText(origin.Source) || !validText(origin.Date) || !validText(origin.SHA256) {
		return fmt.Errorf("%w: origin %+v", errBad, origin)
	}

	for _, p := range list {
		err := checkPlace(p)
		if err != nil {
			return err
		}
	}

	return nil
}

// checkPlace is an error unless Encode can write p.
func checkPlace(p Place) error {
	if !(math.Abs(p.Lat) <= maxLat && math.Abs(p.Lon) <= maxLon) {
		return fmt.Errorf("%w: %q at %f, %f", errBad, p.Name, p.Lat, p.Lon)
	}

	if p.Name == "" || !validText(p.Name) {
		return fmt.Errorf("%w: name %q", errBad, p.Name)
	}

	if p.Country != "" && !IsCountry(p.Country) {
		return fmt.Errorf("%w: %q in country %q", errBad, p.Name, p.Country)
	}

	if p.Kind >= kinds {
		return fmt.Errorf("%w: %q of kind %d", errBad, p.Name, p.Kind)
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

	for _, p := range list {
		if p.Country == "" {
			b = append(b, 0, 0)
		} else {
			b = append(b, p.Country...)
		}
	}

	for _, p := range list {
		b = append(b, byte(p.Kind))
	}

	return b
}

// fixed is deg in 1e-5 degrees, as the file holds it.
func fixed(deg float64) uint32 {
	return uint32(int32(math.Round(deg * scale))) //nolint:gosec // within 180 degrees
}

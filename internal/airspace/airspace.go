// Package airspace has the world's airspace by openAIP, for the planner's page
// to tell what a flight leads through: see NOTICE.md for the data. Its files
// aren't in the repository, as it changes: genairspace makes them as the page
// is built, and the page loads those of a route.
//
// The world is cut into the tiles of package terrain. A tile has each airspace
// that is in it at least in part, whole, and where there is any at all: in a
// country without one nobody knows what there is.
package airspace

import (
	"bytes"
	"compress/gzip"
	"encoding/binary"
	"errors"
	"fmt"
	"io"
	"math"
	"slices"

	"github.com/saschagrunert/skydemon-connect/internal/terrain"
)

const (
	// Unit is what the positions of a file are in, by the degree: seconds of
	// arc, some 30 m.
	Unit = 3600

	// magic starts a file, with the version of its format.
	magic = "SDCAIRSPACE\x01"
	// cornerBytes are the tile's corner behind it, as in package terrain.
	cornerBytes = 2
	// mostBytes is more than a file has, and mostList more than any list in it.
	mostBytes = 16 << 20
	mostList  = 1 << 20
)

// Kind is what an airspace is.
type Kind byte

// The kinds, the strictest first: those of a class, in which a VFR flight needs
// a clearance, or can't be at all, those to keep out of, and those to be seen
// or heard in. Danger and Reserved are only to know of.
const (
	Prohibited Kind = 'P'
	Restricted Kind = 'R'
	ClassA     Kind = 'A'
	ClassB     Kind = 'B'
	ClassC     Kind = 'C'
	ControlZ   Kind = 'Z'
	ClassD     Kind = 'D'
	RadioZ     Kind = 'M'
	TransZ     Kind = 'T'
	Danger     Kind = 'Q'
	Reserved   Kind = 'S'
)

// Kinds are all of them, in that order.
func Kinds() []Kind {
	return []Kind{
		Prohibited, Restricted, ClassA, ClassB, ClassC, ControlZ, ClassD, RadioZ, TransZ,
		Danger, Reserved,
	}
}

// Above is what a limit is above.
type Above byte

// The sea, the ground, and the pressure of the standard atmosphere.
const (
	Sea    Above = 'M'
	Ground Above = 'G'
	Level  Above = 'F'
)

// Limit is how high an airspace begins or ends, in ft above something.
type Limit struct {
	Of Above
	Ft int
}

// Point is a corner of an outline, in Unit: its longitude may be beyond 180°,
// for an outline across that.
type Point struct{ Lat, Lon int }

// Ring is an outline, closed from its last corner to its first.
type Ring []Point

// Space is an airspace.
type Space struct {
	Kind         Kind
	Name         string
	Lower, Upper Limit
	Ring         Ring
}

// Tile is what a file has.
type Tile struct {
	// Known is where there is data, a degree each, see cell.
	Known  [cells]bool
	Spaces []Space
}

// cells are a tile's of a degree, in rows from the south.
const cells = terrain.Degrees * terrain.Degrees

// cell is the one of a position in degrees, which is in the tile.
func cell(lat, lon int) int {
	in := func(degrees int) int {
		return ((degrees % terrain.Degrees) + terrain.Degrees) % terrain.Degrees
	}

	return in(lat)*terrain.Degrees + in(lon)
}

// Knows reports whether there is data around a position, in degrees, which is in
// the tile.
func (t *Tile) Knows(lat, lon float64) bool {
	return t.Known[cell(int(math.Floor(lat)), int(math.Floor(lon)))]
}

var (
	errFormat = errors.New("no file of airspace")
	errValue  = errors.New("a value that is none")
)

// Box is what an outline is within.
type Box struct{ South, North, West, East int }

// Box is that of r, which has a corner.
func (r Ring) Box() Box {
	out := Box{South: math.MaxInt, North: math.MinInt, West: math.MaxInt, East: math.MinInt}
	for _, p := range r {
		out.South, out.North = min(out.South, p.Lat), max(out.North, p.Lat)
		out.West, out.East = min(out.West, p.Lon), max(out.East, p.Lon)
	}

	return out
}

// Touches reports whether b and another have a place in common, also where one
// of them is counted from a full circle further east.
func (b Box) Touches(other Box) bool {
	const around = 360 * Unit

	if b.North < other.South || b.South > other.North {
		return false
	}

	for _, by := range []int{-around, 0, around} {
		if b.West+by <= other.East && b.East+by >= other.West {
			return true
		}
	}

	return false
}

// boxOf is a tile's.
func boxOf(c terrain.Corner) Box {
	return Box{
		South: c.Lat * Unit, North: (c.Lat + terrain.Degrees) * Unit,
		West: c.Lon * Unit, East: (c.Lon + terrain.Degrees) * Unit,
	}
}

// Of is the tile c of all airspaces there are.
func Of(c terrain.Corner, all []Space) *Tile {
	out, box := &Tile{Known: [cells]bool{}, Spaces: nil}, boxOf(c)

	for i := range all {
		own := all[i].Ring.Box()
		if own.Touches(box) {
			out.Spaces = append(out.Spaces, all[i])
		}

		// Up to a degree around it, too: next to an airspace that is known the
		// others are.
		if near := own.grown(Unit); near.Touches(box) {
			out.know(c, near)
		}
	}

	return out
}

// know notes that there is data in all cells that a box touches.
func (t *Tile) know(c terrain.Corner, near Box) {
	for lat := c.Lat; lat < c.Lat+terrain.Degrees; lat++ {
		for lon := c.Lon; lon < c.Lon+terrain.Degrees; lon++ {
			one := Box{
				South: lat * Unit,
				North: (lat + 1) * Unit,
				West:  lon * Unit,
				East:  (lon + 1) * Unit,
			}
			if near.Touches(one) {
				t.Known[cell(lat, lon)] = true
			}
		}
	}
}

// grown is b with so much more on each side.
func (b Box) grown(by int) Box {
	return Box{South: b.South - by, North: b.North + by, West: b.West - by, East: b.East + by}
}

// Encode is the file of c's tile.
func Encode(c terrain.Corner, t *Tile) ([]byte, error) {
	raw := append([]byte(magic),
		byte(c.Lat/terrain.Degrees), byte(c.Lon/terrain.Degrees)) //nolint:gosec // -9 to 8

	for _, known := range t.Known {
		is := byte(0)
		if known {
			is = 1
		}

		raw = append(raw, is)
	}

	raw = binary.AppendUvarint(raw, uint64(len(t.Spaces)))

	for i := range t.Spaces {
		one := &t.Spaces[i]
		raw = append(raw, byte(one.Kind), byte(one.Lower.Of), byte(one.Upper.Of))
		raw = binary.AppendVarint(raw, int64(one.Lower.Ft))
		raw = binary.AppendVarint(raw, int64(one.Upper.Ft))
		raw = appendText(raw, one.Name)
		raw = appendRing(raw, one.Ring)
	}

	var out bytes.Buffer

	zipped, err := gzip.NewWriterLevel(&out, gzip.BestCompression)
	if err != nil {
		return nil, fmt.Errorf("gzip: %w", err)
	}

	_, err = zipped.Write(raw)

	err = errors.Join(err, zipped.Close())
	if err != nil {
		return nil, fmt.Errorf("gzip: %w", err)
	}

	return out.Bytes(), nil
}

func appendText(raw []byte, text string) []byte {
	return append(binary.AppendUvarint(raw, uint64(len(text))), text...)
}

// appendRing adds how far each corner is from the one before.
func appendRing(raw []byte, ring Ring) []byte {
	raw = binary.AppendUvarint(raw, uint64(len(ring)))
	at := Point{Lat: 0, Lon: 0}

	for _, p := range ring {
		raw = binary.AppendVarint(raw, int64(p.Lat-at.Lat))
		raw = binary.AppendVarint(raw, int64(p.Lon-at.Lon))
		at = p
	}

	return raw
}

// Decode reads a file, gzipped or not.
func Decode(file []byte) (terrain.Corner, *Tile, error) {
	raw, err := ungzipped(file)
	if err != nil {
		return terrain.Corner{}, nil, err
	}

	rest, ok := bytes.CutPrefix(raw, []byte(magic))
	if !ok || len(rest) < cornerBytes {
		return terrain.Corner{}, nil, errFormat
	}

	corner := terrain.Corner{
		Lat: int(int8(rest[0])) * terrain.Degrees, //nolint:gosec // as Encode has it
		Lon: int(int8(rest[1])) * terrain.Degrees, //nolint:gosec // as Encode has it
	}
	data := &reader{Rest: rest[cornerBytes:], Err: nil}
	out := &Tile{Known: [cells]bool{}, Spaces: nil}

	for i, is := range data.bytes(cells) {
		out.Known[i] = is == 1
	}

	for range data.count() {
		out.Spaces = append(out.Spaces, data.space())
	}

	switch {
	case data.Err != nil:
		return terrain.Corner{}, nil, data.Err
	case len(data.Rest) > 0:
		return terrain.Corner{}, nil, errFormat
	}

	return corner, out, nil
}

// ungzipped is a file as Encode has it before it is gzipped, as is where a
// browser ungzipped it already.
func ungzipped(data []byte) ([]byte, error) {
	if bytes.HasPrefix(data, []byte(magic)) {
		return data, nil
	}

	zipped, err := gzip.NewReader(bytes.NewReader(data))
	if err != nil {
		return nil, fmt.Errorf("gzip: %w", err)
	}

	out, err := io.ReadAll(io.LimitReader(zipped, mostBytes))
	if err != nil {
		return nil, fmt.Errorf("gzip: %w", err)
	}

	return out, nil
}

// reader reads a file from its start on. After an error all it reads is 0.
type reader struct {
	Rest []byte
	Err  error
}

func (r *reader) fail(err error) {
	if r.Err == nil {
		r.Err = err
	}

	r.Rest = nil
}

func (r *reader) number() int {
	v, n := binary.Varint(r.Rest)
	if n <= 0 || v != int64(int32(v)) { //nolint:gosec // that it is one is asked
		r.fail(errFormat)

		return 0
	}

	r.Rest = r.Rest[n:]

	return int(v)
}

// count is how long a list is: no longer than what is left, a byte for each at
// least.
func (r *reader) count() int {
	v, n := binary.Uvarint(r.Rest)
	if n <= 0 || v > uint64(min(len(r.Rest), mostList)) {
		r.fail(errFormat)

		return 0
	}

	r.Rest = r.Rest[n:]

	return int(v) //nolint:gosec // as many as there are bytes at most
}

func (r *reader) bytes(n int) []byte {
	if len(r.Rest) < n {
		r.fail(errFormat)

		return make([]byte, n)
	}

	out := r.Rest[:n]
	r.Rest = r.Rest[n:]

	return out
}

func (r *reader) text() string { return string(r.bytes(r.count())) }

func (r *reader) ring() Ring {
	const (
		mostLat = 90 * Unit
		// An outline across 180° goes on beyond it.
		mostLon = 2 * 180 * Unit
		// least is the fewest corners there are around anything.
		least = 3
	)

	out, last := make(Ring, r.count()), Point{Lat: 0, Lon: 0}
	for i := range out {
		last.Lat += r.number()
		last.Lon += r.number()

		if max(last.Lat, -last.Lat) > mostLat || max(last.Lon, -last.Lon) > mostLon {
			r.fail(errValue)

			return nil
		}

		out[i] = last
	}

	if r.Err == nil && len(out) < least {
		r.fail(errValue)
	}

	return out
}

func (r *reader) space() Space {
	const kinds = 3

	head := r.bytes(kinds)
	out := Space{
		Kind: Kind(head[0]), Name: "",
		Lower: Limit{Of: Above(head[1]), Ft: r.number()},
		Upper: Limit{Of: Above(head[2]), Ft: r.number()},
		Ring:  nil,
	}
	out.Name, out.Ring = r.text(), r.ring()

	if r.Err == nil && (!out.Kind.known() || !out.Lower.Of.known() || !out.Upper.Of.known()) {
		r.fail(errValue)
	}

	return out
}

// Has reports whether a position, in Unit, is within r, by the even-odd rule.
func (r Ring) Has(lat, lon float64) bool {
	inside := false

	for i, b := range r {
		a := r[(i+len(r)-1)%len(r)]

		// As it crosses the parallel of lat east of the position. A corner on
		// it counts for the edge above it only.
		if (float64(a.Lat) > lat) != (float64(b.Lat) > lat) &&
			lon < float64(a.Lon)+(lat-float64(a.Lat))*float64(b.Lon-a.Lon)/float64(b.Lat-a.Lat) {
			inside = !inside
		}
	}

	return inside
}

// String is what the page calls k: a class by its letter, the others as charts
// have them.
func (k Kind) String() string {
	switch k {
	case ControlZ:
		return "CTR"
	case RadioZ:
		return "RMZ"
	case TransZ:
		return "TMZ"
	case Reserved:
		return "TRA"
	case Prohibited, Restricted, ClassA, ClassB, ClassC, ClassD, Danger:
	}

	return string(rune(k))
}

// Asks reports whether a flight by VFR needs a clearance in it, or has to stay
// out of it, at least at times.
func (k Kind) Asks() bool {
	return slices.Contains([]Kind{
		Prohibited, Restricted, ClassA, ClassB, ClassC, ControlZ, ClassD,
	}, k)
}

func (k Kind) known() bool { return slices.Contains(Kinds(), k) }

func (a Above) known() bool { return a == Sea || a == Ground || a == Level }

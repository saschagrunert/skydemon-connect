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
	"encoding/binary"
	"fmt"
	"math"
	"slices"

	"github.com/saschagrunert/skydemon-connect/internal/terrain"
	"github.com/saschagrunert/skydemon-connect/internal/tiles"
)

const (
	// Unit is what the positions of a file are in, by the degree: seconds of
	// arc, some 30 m.
	Unit = 3600

	// magic starts a file, with the version of its format.
	magic = "SDCAIRSPACE\x01"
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
	raw := tiles.Start(magic, c)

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
		raw = tiles.Text(raw, one.Name)
		raw = appendRing(raw, one.Ring)
	}

	file, err := tiles.Zip(raw)
	if err != nil {
		return nil, fmt.Errorf("zip: %w", err)
	}

	return file, nil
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
func Decode(data []byte) (terrain.Corner, *Tile, error) {
	corner, file, err := tiles.Open(magic, data)
	if err != nil {
		return terrain.Corner{}, nil, fmt.Errorf("open: %w", err)
	}

	out := &Tile{Known: [cells]bool{}, Spaces: nil}

	for i, is := range file.Bytes(cells) {
		out.Known[i] = is == 1
	}

	for range file.Count() {
		out.Spaces = append(out.Spaces, spaceIn(file))
	}

	err = file.End()
	if err != nil {
		return terrain.Corner{}, nil, fmt.Errorf("read: %w", err)
	}

	return corner, out, nil
}

// ringIn reads what appendRing has written.
func ringIn(r *tiles.Reader) Ring {
	const (
		mostLat = 90 * Unit
		// An outline across 180° goes on beyond it.
		mostLon = 2 * 180 * Unit
		// least is the fewest corners there are around anything.
		least = 3
	)

	out, last := make(Ring, r.Count()), Point{Lat: 0, Lon: 0}
	for i := range out {
		last.Lat += r.Number()
		last.Lon += r.Number()

		if max(last.Lat, -last.Lat) > mostLat || max(last.Lon, -last.Lon) > mostLon {
			r.Fail(tiles.ErrValue)

			return nil
		}

		out[i] = last
	}

	if !r.Failed() && len(out) < least {
		r.Fail(tiles.ErrValue)
	}

	return out
}

func spaceIn(r *tiles.Reader) Space {
	const kinds = 3

	head := r.Bytes(kinds)
	out := Space{
		Kind: Kind(head[0]), Name: "",
		Lower: Limit{Of: Above(head[1]), Ft: r.Number()},
		Upper: Limit{Of: Above(head[2]), Ft: r.Number()},
		Ring:  nil,
	}
	out.Name, out.Ring = r.Text(), ringIn(r)

	if !r.Failed() && (!out.Kind.known() || !out.Lower.Of.known() || !out.Upper.Of.known()) {
		r.Fail(tiles.ErrValue)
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

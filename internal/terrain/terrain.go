// Package terrain has the highest ground of each part of the world, for
// the planner's page to tell what a route goes over: see NOTICE.md for the
// data, Copernicus DEM GLO-90. Its files are in web/terrain, made by
// genterrain, and aren't in the exe: the page loads those of a route.
//
// The world is cut into cells of a twentieth of a degree, 3 NM from south
// to north and less from west to east. A cell has the highest elevation of
// the surface in it, with its trees and buildings, in hundreds of feet,
// rounded up. A mast or a cable is mostly too thin to be in the data.
package terrain

import (
	"bytes"
	"compress/gzip"
	"encoding/binary"
	"errors"
	"fmt"
	"io"
	"math"

	"github.com/saschagrunert/skydemon-connect/internal/position"
)

const (
	// Degrees is how many a tile, a file, has on each side.
	Degrees = 20
	// PerDegree is how many cells a degree has on each side.
	PerDegree = 20
	// Side is how many cells a tile has on each side.
	Side = Degrees * PerDegree
	// UnitFt is what a cell's value is in.
	UnitFt = 100

	// SouthLat and WestLon are the first tile's corner: not at the pole, so
	// that one tile has all of Central Europe, from 40° to 60° N.
	SouthLat = -100
	// WestLon is the western edge of the western ones.
	WestLon = -180

	northLat = 90
	eastLon  = 180
	// world is how many cells there are around it.
	world = 2 * eastLon * PerDegree
	// firstRow and lastRow are the cells' at the poles, from SouthLat on.
	firstRow = (-northLat - SouthLat) * PerDegree
	lastRow  = (northLat-SouthLat)*PerDegree - 1

	// magic starts a file, with the version of its format.
	magic = "SDCGROUND\x01"
	// mostUnits is more than any mountain has.
	mostUnits = 300
	// cornerBytes are the tile's corner behind it, a byte for its latitude and
	// one for its longitude, in Degrees.
	cornerBytes = 2
	// mostBytes is more than a file has: a value takes two bytes at most, and an
	// obstacle six.
	mostBytes = len(magic) + cornerBytes + 2*Side*Side + 6*(mostObstacles+1)
)

var (
	errFormat = errors.New("no file of the ground")
	errValue  = errors.New("an elevation that is none")
)

// Corner is a tile, by the latitude and longitude of its corner in the
// southwest, in degrees.
type Corner struct{ Lat, Lon int }

// Name is that of c's file, e.g. "N40E000.gz".
func (c Corner) Name() string {
	toPole, around := 'N', 'E'
	lat, lon := c.Lat, c.Lon

	if lat < 0 {
		toPole, lat = 'S', -lat
	}

	if lon < 0 {
		around, lon = 'W', -lon
	}

	return fmt.Sprintf("%c%02d%c%03d.gz", toPole, lat, around, lon)
}

// Corners are all tiles, from the southwest on.
func Corners() []Corner {
	var out []Corner

	for lat := SouthLat; lat < northLat; lat += Degrees {
		for lon := WestLon; lon < eastLon; lon += Degrees {
			out = append(out, Corner{Lat: lat, Lon: lon})
		}
	}

	return out
}

// Tile is the ground of a tile, and what stands on it.
type Tile struct {
	// Cells are in rows from the south, each from the west, in UnitFt: 0 is the
	// sea, or below it.
	Cells [Side * Side]uint16
	// Obstacles are those known, see Put, none for most of the world.
	Obstacles []Obstacle
}

// Encode is the file of c's tile: how much each cell differs from what
// those before it let expect, as most differ little, and after them the
// obstacles, each by how far its cell is from the one before.
func Encode(c Corner, tile *Tile) ([]byte, error) {
	raw := append([]byte(magic), byte(c.Lat/Degrees), byte(c.Lon/Degrees)) //nolint:gosec // -9 to 8

	for i, v := range &tile.Cells {
		raw = binary.AppendVarint(raw, int64(v)-int64(tile.expected(i)))
	}

	raw = appendObstacles(raw, tile.Obstacles)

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

// expected is about what cell i has by those to the west and the south.
func (t *Tile) expected(i int) uint16 {
	row, col := i/Side, i%Side

	switch {
	case row == 0 && col == 0:
		return 0
	case row == 0:
		return t.Cells[i-1]
	case col == 0:
		return t.Cells[i-Side]
	}

	return (t.Cells[i-1] + t.Cells[i-Side]) / 2 //nolint:mnd // their average
}

// Decode reads a file, gzipped or not.
func Decode(data []byte) (Corner, *Tile, error) {
	raw, err := ungzipped(data)
	if err != nil {
		return Corner{}, nil, err
	}

	rest, ok := bytes.CutPrefix(raw, []byte(magic))
	if !ok || len(rest) < cornerBytes {
		return Corner{}, nil, errFormat
	}

	corner := Corner{
		Lat: int(int8(rest[0])) * Degrees, //nolint:gosec // as Encode has it
		Lon: int(int8(rest[1])) * Degrees, //nolint:gosec // as Encode has it
	}
	rest = rest[cornerBytes:]
	tile := new(Tile)

	for i := range tile.Cells {
		more, n := binary.Varint(rest)
		if n <= 0 {
			return Corner{}, nil, errFormat
		}

		v := int64(tile.expected(i)) + more
		if v < 0 || v > mostUnits {
			return Corner{}, nil, errValue
		}

		tile.Cells[i], rest = uint16(v), rest[n:]
	}

	tile.Obstacles, err = obstaclesOf(rest)
	if err != nil {
		return Corner{}, nil, err
	}

	return corner, tile, nil
}

// ungzipped is a file as Encode has it before it is gzipped, up to a size no
// tile has, as is where a browser ungzipped it already.
func ungzipped(data []byte) ([]byte, error) {
	if bytes.HasPrefix(data, []byte(magic)) {
		return data, nil
	}

	zipped, err := gzip.NewReader(bytes.NewReader(data))
	if err != nil {
		return nil, fmt.Errorf("gzip: %w", err)
	}

	out, err := io.ReadAll(io.LimitReader(zipped, int64(mostBytes)))
	if err != nil {
		return nil, fmt.Errorf("gzip: %w", err)
	}

	return out, nil
}

// Ground are the tiles read, by their corners.
type Ground map[Corner]*Tile

// Highest is the highest ground, in ft, of the cells that are at least in
// part within meters of the position, 0 for the sea. missing is called for
// each tile with such a cell that isn't read, maybe more than once, and its
// cells are left out.
func (g Ground) Highest(lat, lon, within float64, missing func(Corner)) int {
	highest := uint16(0)
	reach := within / position.LatDistanceM(0, 1)
	south := max(rowOf(lat-reach), firstRow)
	north := min(rowOf(lat+reach), lastRow)

	for row := south; row <= north; row++ {
		// How far the position's latitude is from the nearest of the row's,
		// and so how far to its west and east the row is within reach.
		from := float64(row)/PerDegree + SouthLat
		near := min(max(lat, from), from+1.0/PerDegree)
		rest := math.Sqrt(max(reach*reach-(lat-near)*(lat-near), 0))
		// Wider towards the pole: the cells' edge nearer to it is the shorter.
		cos := math.Cos(max(math.Abs(from), math.Abs(from+1.0/PerDegree)) / position.DegPerRad)

		west, count := 0, world
		if wide := rest / max(cos, math.SmallestNonzeroFloat64); wide < eastLon {
			west = colOf(lon - wide)
			count = min(colOf(lon+wide)-west+1, world)
		}

		// A tile's cells of the row at once: one that isn't read is looked for
		// once, however many of its cells are within reach.
		for col := 0; col < count; {
			corner, i := cellAt(row, west+col)
			cells := min(Side-i%Side, count-col)
			col += cells

			tile, ok := g[corner]
			if !ok {
				missing(corner)

				continue
			}

			for _, units := range tile.Cells[i : i+cells] {
				highest = max(highest, units)
			}
		}
	}

	return int(highest) * UnitFt
}

// CornerOf is that of the tile a position is in, whose longitude may be beyond
// 180°.
func CornerOf(lat, lon float64) Corner {
	c, _ := cellAt(min(max(rowOf(lat), firstRow), lastRow), colOf(lon))

	return c
}

// rowOf is the row of cells at a latitude, from SouthLat on, and colOf the
// column at a longitude, from WestLon on, neither within the world yet.
func rowOf(lat float64) int { return int(math.Floor((lat - SouthLat) * PerDegree)) }
func colOf(lon float64) int { return int(math.Floor((lon - WestLon) * PerDegree)) }

// cellAt is the tile of a cell, and its place there. A column beyond 180° is
// one on the other side.
func cellAt(row, col int) (Corner, int) {
	col = ((col % world) + world) % world

	return Corner{
		Lat: row/Side*Degrees + SouthLat, Lon: col/Side*Degrees + WestLon,
	}, row%Side*Side + col%Side
}

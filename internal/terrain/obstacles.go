package terrain

import (
	"cmp"
	"encoding/binary"
	"math"
	"slices"

	"github.com/saschagrunert/skydemon-connect/internal/position"
)

const (
	// fine is how many cells of the obstacles a degree has on each side: they
	// are smaller than the ground's, or a mast near an airfield would count for
	// every flight there.
	fine = 100
	// fineSide is how many a tile has on each side.
	fineSide = Degrees * fine
	// mostObstacles is more than a tile has.
	mostObstacles = 200_000
)

// Obstacle is the highest obstacle of a cell.
type Obstacle struct {
	// Cell is the cell's place in the tile, in rows from the south, each from the
	// west.
	Cell int
	// Units is how high its top is above the sea, in UnitFt.
	Units uint16
}

// Put puts an obstacle into t, the tile of c, which has its position, by how
// high its top is above the sea. Only the highest of a cell is kept.
func (t *Tile) Put(c Corner, lat, lon, topFt float64) {
	row := min(int((lat-float64(c.Lat))*fine), fineSide-1)
	col := min(int((lon-float64(c.Lon))*fine), fineSide-1)
	one := Obstacle{
		Cell:  row*fineSide + col,
		Units: uint16(min(math.Ceil(max(topFt, 1)/UnitFt), mostUnits)),
	}

	i, ok := t.find(one.Cell)
	if !ok {
		t.Obstacles = slices.Insert(t.Obstacles, i, one)
	} else if one.Units > t.Obstacles[i].Units {
		t.Obstacles[i] = one
	}
}

// find is where the obstacle of a cell is, or would be.
func (t *Tile) find(cell int) (int, bool) {
	return slices.BinarySearchFunc(t.Obstacles, cell, func(one Obstacle, cell int) int {
		return cmp.Compare(one.Cell, cell)
	})
}

// Obstacle is the highest top, in ft, of the obstacles known whose cells are at
// least in part within meters of the position, 0 for none: of the tiles read.
func (g Ground) Obstacle(lat, lon, within float64) int {
	highest := uint16(0)
	reach := within / position.LatDistanceM(0, 1)
	cos := math.Cos(lat / position.DegPerRad)

	for corner, tile := range g {
		north := (lat - float64(corner.Lat)) * fine
		first := max(int(math.Floor(north-reach*fine)), 0)
		from, _ := tile.find(first * fineSide)

		for _, one := range tile.Obstacles[from:] {
			row, col := float64(one.Cell/fineSide), float64(one.Cell%fineSide)
			if row > north+reach*fine {
				break
			}

			if one.Units <= highest {
				continue
			}

			// To the nearest of the cell, in degrees of latitude.
			const half = 0.5

			up := max(math.Abs(row+half-north)-half, 0) / fine
			east := position.Norm180(float64(corner.Lon) + (col+half)/fine - lon)
			right := max(math.Abs(east)-half/fine, 0) * cos

			if math.Hypot(up, right) <= reach {
				highest = one.Units
			}
		}
	}

	return int(highest) * UnitFt
}

// appendObstacles appends them as a file has them.
func appendObstacles(raw []byte, all []Obstacle) []byte {
	last := -1

	for _, one := range all {
		raw = binary.AppendUvarint(raw, uint64(one.Cell-last)) //nolint:gosec // in order
		raw = binary.AppendUvarint(raw, uint64(one.Units))
		last = one.Cell
	}

	return raw
}

// obstaclesOf reads them.
func obstaclesOf(raw []byte) ([]Obstacle, error) {
	var out []Obstacle

	for last := -1; len(raw) > 0; {
		step, n := binary.Uvarint(raw)
		units, more := binary.Uvarint(raw[max(n, 0):])

		if n <= 0 || more <= 0 || len(out) == mostObstacles {
			return nil, errFormat
		}

		if step == 0 || step >= uint64(fineSide*fineSide-last) || units == 0 || units > mostUnits {
			return nil, errValue
		}

		last += int(step) //nolint:gosec // less than the cells there are
		out = append(out, Obstacle{Cell: last, Units: uint16(units)})
		raw = raw[n+more:]
	}

	return out, nil
}

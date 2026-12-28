// Package geoid tells how far mean sea level is from the WGS-84
// ellipsoid, for heights above the one of altitudes above the other.
package geoid

import (
	_ "embed"

	"github.com/saschagrunert/skydemon-connect/internal/position"
)

// egm96 is EGM96, of the US National Imagery and Mapping Agency and NASA,
// see NOTICE.md: the geoid's undulation in whole metres, an int8 for each
// degree, in rows from 90° N to 90° S, each from 0° east. gengeoid makes
// it. Between its values 99 % of the world is within 2.1 m of EGM96's 15
// minute grid, Europe within 4 m, and all of it within 14 m, the most at
// Hawaii's volcanoes.
//
//go:embed egm96.bin
var egm96 string

// The grid: rows, both poles' among them, of cols each.
const (
	rows = 181
	cols = 360
	// lastRow is the last with another south of it, the pole's.
	lastRow = rows - 2
	// northLat is the first row's latitude.
	northLat = 90
)

// UndulationM is how far the geoid, mean sea level, is above the WGS-84
// ellipsoid at lat/lon, in metres, negative where it is below: a height
// above the ellipsoid is the altitude MSL plus it. 0 where lat/lon is no
// position, see position.ValidLatLon.
func UndulationM(lat, lon float64) float64 {
	if !position.ValidLatLon(lat, lon) {
		return 0
	}

	y, x := northLat-lat, position.Norm360(lon)
	row, col := min(int(y), lastRow), int(x)
	south, east := y-float64(row), x-float64(col)

	return mix(
		mix(at(row, col), at(row, col+1), east),
		mix(at(row+1, col), at(row+1, col+1), east), south)
}

// at is the grid's value in row and col, which goes around the world.
func at(row, col int) float64 {
	return float64(int8(egm96[row*cols+col%cols])) //nolint:gosec // two's complement on purpose
}

// mix is the value part of the way, 0 to 1, from a to b.
func mix(a, b, part float64) float64 { return a + (b-a)*part }

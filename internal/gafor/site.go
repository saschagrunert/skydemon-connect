package gafor

import (
	"errors"
	"fmt"
	"math"

	"github.com/saschagrunert/skydemon-connect/internal/position"
)

const (
	// areaShare is the share of an area that is worse than what counts for it,
	// and routeShare that of a part of a route: that is as small as a valley,
	// and the worst part counts already.
	areaShare, routeShare = 0.25, 0.5
	// partNM is how long a part of a route is, and aroundNM how far from its
	// middle its cells are: the model's are 1.2 NM wide.
	partNM, aroundNM = 1.5, 2.2
	// leastLow is the share of a place that has to be below its reference
	// altitude for the rest, summits that are in clouds more often, not to count.
	leastLow = 0.1
)

var errCells = errors.New("the model has no cell there")

// Grid is where the cells of the model are.
type Grid struct {
	// Lat and Lon are in degrees, Ground is above the sea, in m.
	Lat, Lon, Ground []float32
}

// Site is a place with the model's cells there.
type Site struct {
	*Place

	// parts are the cells of an area, or of each part of a route.
	parts [][]int
	share float64
}

// Site finds the cells of a place.
func (g *Grid) Site(p *Place) (*Site, error) {
	out := &Site{Place: p, share: routeShare}

	if len(p.Ring) > 0 {
		out.share = areaShare
		out.parts = [][]int{g.low(g.within(p.Ring), p.RefFt)}
	}

	for _, middle := range along(p.Line) {
		cells := g.low(g.around(middle), p.RefFt)
		out.parts = append(out.parts, cells)
	}

	for _, cells := range out.parts {
		if len(cells) == 0 {
			return nil, fmt.Errorf("%s: %w", p.ID(), errCells)
		}
	}

	return out, nil
}

// low is the cells whose ground isn't above refFt, or all where there are too
// few of them.
func (g *Grid) low(cells []int, refFt int) []int {
	out := make([]int, 0, len(cells))

	for _, cell := range cells {
		if float64(g.Ground[cell])*ftPerM <= float64(refFt) {
			out = append(out, cell)
		}
	}

	if float64(len(out)) < leastLow*float64(len(cells)) || len(out) == 0 {
		return cells
	}

	return out
}

// within is the cells in an outline.
func (g *Grid) within(ring [][2]float64) []int {
	west, south := ring[0][0], ring[0][1]
	east, north := west, south

	for _, at := range ring {
		west, east = min(west, at[0]), max(east, at[0])
		south, north = min(south, at[1]), max(north, at[1])
	}

	var out []int

	for cell := range g.Lat {
		lon, lat := float64(g.Lon[cell]), float64(g.Lat[cell])
		if lon >= west && lon <= east && lat >= south && lat <= north && isIn(ring, lon, lat) {
			out = append(out, cell)
		}
	}

	return out
}

// isIn tells whether a place is in an outline: a line from there to the east
// crosses it an odd number of times then.
func isIn(ring [][2]float64, lon, lat float64) bool {
	inside := false
	a := ring[len(ring)-1]

	for _, b := range ring {
		if (a[1] > lat) != (b[1] > lat) &&
			lon < a[0]+(lat-a[1])*(b[0]-a[0])/(b[1]-a[1]) {
			inside = !inside
		}

		a = b
	}

	return inside
}

// around is the cells within aroundNM of a place.
func (g *Grid) around(middle [2]float64) []int {
	const perDeg = 60

	var out []int

	wide := math.Cos(middle[1] / position.DegPerRad)

	for cell := range g.Lat {
		up := (float64(g.Lat[cell]) - middle[1]) * perDeg
		if math.Abs(up) > aroundNM {
			continue
		}

		if math.Hypot(up, (float64(g.Lon[cell])-middle[0])*perDeg*wide) <= aroundNM {
			out = append(out, cell)
		}
	}

	return out
}

// along is places on a route, both ends and no further apart than partNM.
func along(line [][2]float64) [][2]float64 {
	const perDeg = 60

	var out [][2]float64

	for i, b := range line {
		if i == 0 {
			out = append(out, b)

			continue
		}

		a := line[i-1]
		nm := math.Hypot(b[1]-a[1], (b[0]-a[0])*math.Cos(a[1]/position.DegPerRad)) * perDeg
		parts := math.Ceil(nm / partNM)

		for n := 1.0; n <= parts; n++ {
			out = append(out, [2]float64{
				a[0] + (b[0]-a[0])*n/parts, a[1] + (b[1]-a[1])*n/parts,
			})
		}
	}

	return out
}

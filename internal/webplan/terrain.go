package webplan

import (
	"math"
	"slices"

	"github.com/saschagrunert/skydemon-connect/internal/position"
	"github.com/saschagrunert/skydemon-connect/internal/terrain"
)

const (
	// terrainWithinNM is how far to each side of the way the ground counts.
	// Nearer to the start and the end than that it is only as far as they
	// are: all flights are below the hills around a field there.
	terrainWithinNM = 5
	// terrainStepNM is how far apart the places of a leg are around which the
	// ground is looked at: so near that what is between two of them, that far
	// to the side, is off by 50 m at most.
	terrainStepNM = 1
	// mostGround is about the most places of the ground for the drawing: more
	// than it has px between on a phone.
	mostGround = 300
	// mostGroundNM is the longest way whose ground is looked at: longer than
	// the rhumb line between any two places, which is up to some 11,400 NM
	// from far north to far south on the other side, more than half around
	// the world. A longer one is of a file made to keep the page busy, and has
	// none.
	mostGroundNM = 12000
)

// lackedTiles are the tiles of the ground that aren't read, each once, in the
// order they were looked for: by their corners, as their names take long to
// write for every cell.
type lackedTiles []terrain.Corner

// add notes a tile.
func (l *lackedTiles) add(c terrain.Corner) {
	if !slices.Contains(*l, c) {
		*l = append(*l, c)
	}
}

// files are the names of their files.
func (l *lackedTiles) files() []string {
	out := make([]string, 0, len(*l))
	for _, c := range *l {
		out = append(out, c.Name())
	}

	return out
}

// below is the highest ground around a place NM from the start, on the leg
// with the index Leg.
type below struct {
	NM  float64
	Ft  int
	Leg int
}

// readTerrain answers terrain.
func (p *Planner) readTerrain(_ None, data []byte) (None, error) {
	corner, tile, err := terrain.Decode(data)
	if err != nil {
		return None{}, problem(ProblemDamaged, err.Error())
	}

	p.ground[corner] = tile

	return None{}, nil
}

// groundOf answers ground.
func (p *Planner) groundOf(arg GroundArg) (Ground, error) {
	f, err := p.flightOf(arg.Flight)
	if err != nil {
		return Ground{}, err
	}

	all, _ := p.groundBelow(f.pick(arg.Picks))

	return drawnGround(all, mostGround), nil
}

// drawnGround is all of it as the drawing has it: of more than most places the
// highest of a few in a row, but the ends of the legs as they are.
func drawnGround(all []below, most int) Ground {
	out := Ground{NM: nil, Ft: nil}
	few := (len(all) + most - 1) / most

	// How many the last one of out is of, 0 for an end, which takes no more.
	held := 0

	for i, one := range all {
		isEnd := i == 0 || i == len(all)-1 || all[i+1].Leg != one.Leg
		if last := len(out.Ft) - 1; !isEnd && held > 0 && held < few {
			if one.Ft > out.Ft[last] {
				out.NM[last], out.Ft[last] = tenth(one.NM), one.Ft
			}

			held++

			continue
		}

		out.NM = append(out.NM, tenth(one.NM))
		out.Ft = append(out.Ft, one.Ft)

		held = 1
		if isEnd {
			held = 0
		}
	}

	return out
}

// terrainOf is the highest ground below s, and where s is the least above it, and
// that of each leg, see legGround.
func (p *Planner) terrainOf(s *sums) (PlanTerrain, []int) {
	out := PlanTerrain{Files: nil, Highest: nil, Tightest: nil}

	ground, files := p.groundBelow(s.Pick)
	if len(files) > 0 {
		out.Files = files

		return out, nil
	}

	top := math.MaxInt
	if s.Flown != nil && !s.Flown.Reached {
		// Rounded down, as it is about as high as that.
		top = int(s.Flown.TopFt) / terrain.UnitFt * terrain.UnitFt
	}

	legs := legGround(ground)
	for leg, ft := range legs {
		if out.Highest == nil || ft > *out.Highest {
			out.Highest = &ft
		}

		above := min(s.Levels[leg], top) - ft
		if out.Tightest == nil || above < out.Tightest.Above {
			out.Tightest = &TerrainLeg{To: leg + 1, Above: above}
		}
	}

	return out, legs
}

// legGround is the highest ground of each leg, nil without any. A point between
// two legs is flown over at the altitudes of both, so what is around it counts
// for both.
func legGround(ground []below) []int {
	if len(ground) == 0 {
		return nil
	}

	out := make([]int, ground[len(ground)-1].Leg+1)
	for i := range out {
		out[i] = math.MinInt
	}

	for i, one := range ground {
		// The place after a leg's last one is the next leg's.
		for _, leg := range []int{one.Leg, ground[min(i+1, len(ground)-1)].Leg} {
			out[leg] = max(out[leg], one.Ft)
		}
	}

	return out
}

// leastAbove is clearFt above the ground, rounded up as that is.
func leastAbove(groundFt int) int {
	return (groundFt + clearFt + terrain.UnitFt - 1) / terrain.UnitFt * terrain.UnitFt
}

// groundBelow is the ground along the way of picked, from its start to its
// end, or the files it lacks for that: a part of the way would be lower than
// all of it. Neither of a way longer than mostGroundNM.
func (p *Planner) groundBelow(picked *pick) ([]below, []string) {
	var (
		out   []below
		lacks lackedTiles
	)

	way := picked.Route.way()
	along, _ := picked.Route.lengths()

	end := along[len(along)-1]
	if end > mostGroundNM {
		return nil, nil
	}

	add := func(leg int, part float64) {
		nm := along[leg] + part*(along[leg+1]-along[leg])
		within := min(terrainWithinNM, nm, end-nm)
		lat, lon := partOf(&way[leg].Point, &way[leg+1].Point, part)
		ft := p.ground.Highest(lat, lon, max(within, 0)*position.MetersPerNM, lacks.add)
		out = append(out, below{NM: nm, Ft: ft, Leg: leg})
	}

	add(0, 0)

	for leg := range way[1:] {
		n := max(math.Ceil((along[leg+1]-along[leg])/terrainStepNM), 1)
		for k := range int(n) {
			add(leg, float64(k+1)/n)
		}
	}

	if len(lacks) > 0 {
		return nil, lacks.files()
	}

	// The fields themselves are known better than by their cells.
	for i, field := range map[int]*Airfield{
		0: &picked.Flight.Head.From, len(out) - 1: &picked.Flight.Head.To,
	} {
		if field.ElevationFt != nil {
			out[i].Ft = field.elevation()
		}
	}

	return out, nil
}

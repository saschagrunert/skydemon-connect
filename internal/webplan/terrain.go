package webplan

import (
	"math"
	"slices"

	"github.com/saschagrunert/skydemon-connect/internal/position"
	"github.com/saschagrunert/skydemon-connect/internal/terrain"
)

const (
	// terrainWithinNM is how far to each side of a leg, and around its ends,
	// the ground counts.
	terrainWithinNM = 5
	// terrainStepNM is how far apart the places of a leg are around which the
	// ground is looked at: so near that what is between two of them, that far
	// to the side, is off by 50 m at most.
	terrainStepNM = 1
	// terrainClearFt is the least above the ground that isn't told as low.
	terrainClearFt = 1000
)

// readTerrain answers terrain.
func (p *Planner) readTerrain(_ None, data []byte) (None, error) {
	corner, tile, err := terrain.Decode(data)
	if err != nil {
		return None{}, problem(ProblemDamaged, err.Error())
	}

	p.ground[corner] = tile

	return None{}, nil
}

// terrainOf is the ground below s, and which of the other altitudes compared
// are low above it.
func (p *Planner) terrainOf(s *sums) PlanTerrain {
	out := PlanTerrain{Files: nil, Highest: nil, Tightest: nil, Low: nil}
	ground := p.groundOf(s.Way, func(c terrain.Corner) {
		if name := c.Name(); !slices.Contains(out.Files, name) {
			out.Files = append(out.Files, name)
		}
	})

	// Not of a part of the route: that would be lower than all of it.
	if len(out.Files) > 0 {
		return out
	}

	levels, units := s.Levels, s.Units
	if s.Flown != nil && !s.Flown.Reached {
		levels, units = slices.Clone(levels), slices.Clone(units)

		for i, top := range levels {
			// Rounded down, as it is about as high as that.
			if most := int(s.Flown.TopFt) / terrain.UnitFt * terrain.UnitFt; top > most {
				levels[i], units[i] = most, LevelFeet
			}
		}
	}

	leg := func(i int) *TerrainLeg {
		return &TerrainLeg{
			To: i + 1, Ft: ground[i], LevelFt: levels[i],
			FlightLevel: units[i] == LevelFlightLevel, Above: levels[i] - ground[i],
		}
	}

	out.Highest = leg(slices.Index(ground, slices.Max(ground)))
	out.Tightest = leg(tightest(levels, ground))
	out.Low = lowLevels(s, ground)

	return out
}

// groundOf is the highest ground of each leg of way, in ft. missing is called
// for each tile it lacks.
func (p *Planner) groundOf(way []wayPoint, missing func(terrain.Corner)) []int {
	out := make([]int, len(way)-1)

	for i := range out {
		from, to := &way[i].Point, &way[i+1].Point
		m, _ := position.RhumbLine(from.Lat, from.Lon, to.Lat, to.Lon)
		n := max(math.Ceil(m/position.MetersPerNM/terrainStepNM), 1)

		for k := range int(n) + 1 {
			lat, lon := partOf(from, to, float64(k)/n)
			out[i] = max(out[i], p.ground.Highest(
				lat, lon, terrainWithinNM*position.MetersPerNM, missing))
		}
	}

	return out
}

// tightest is the leg whose altitude is the least above its ground.
func tightest(levels, ground []int) int {
	least := 0

	for i := range levels {
		if levels[i]-ground[i] < levels[least]-ground[least] {
			least = i
		}
	}

	return least
}

// lowLevels are the names of the altitudes compared, but for the one picked,
// that are less than terrainClearFt above the ground of one of their legs, the
// lowest first.
func lowLevels(s *sums, ground []int) []string {
	var out []string

	for _, id := range altitudeIDs(s.Pick) {
		if id == s.Pick.Taken.Altitude {
			continue
		}

		// The other picks as taken, whose altitudes these are.
		other := *s.Pick
		other.LevelFt, other.ShiftFt = 0, 0
		other.climb(id)

		levels, units := other.levels()
		one := &sums{
			Pick: &other, Levels: eachLeg(s.Way, levels), Units: eachLeg(s.Way, units),
		}

		if least := tightest(one.Levels, ground); one.Levels[least]-ground[least] < terrainClearFt {
			out = append(out, levelsName(one))
		}
	}

	return out
}

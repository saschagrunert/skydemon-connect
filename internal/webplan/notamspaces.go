package webplan

import (
	"math"

	"github.com/saschagrunert/skydemon-connect/internal/airspace"
)

const (
	// fewestCorners is the least an outline has that has something within.
	fewestCorners = 3
	// mostDegrees is the most degrees of a corner that are taken, for an outline
	// across 180° that goes on beyond it, and highestFt the highest limit.
	mostDegrees = 720
	highestFt   = 1e6
)

// The limits of NOTAMs, by their names on the page, as those of an airspace.
//
//nolint:gochecknoglobals // a constant table
var limitsOf = map[LimitOf]airspace.Above{
	LimitSea: airspace.Sea, LimitGround: airspace.Ground, LimitLevel: airspace.Level,
}

// notamSpaces answers notamSpaces: what the page asks for is as the airspace on
// the way is, see spacesOf. One whose ground isn't read is left out as long.
func (p *Planner) notamSpaces(arg NotamSpacesArg) (NotamSpaces, error) {
	picked, err := p.pickOf(arg.Flight, arg.Picks, arg.Air)
	if err != nil {
		return NotamSpaces{}, err
	}

	s, err := sumsOf(picked)
	if err != nil {
		return NotamSpaces{}, err
	}

	out := NotamSpaces{Spaces: nil}

	along, _ := picked.Route.lengths()
	if along[len(along)-1] > mostGroundNM {
		return out, nil
	}

	line, path := picked.Route.straights(), s.heights()

	for i := range arg.Areas {
		space := arg.Areas[i].space()
		if space == nil {
			continue
		}

		for _, at := range line.in(space.Ring, space.Ring.Box()) {
			var lacks lackedTiles

			c := p.crossingOf(space, at, line, lacks.add)
			if len(lacks) > 0 {
				continue
			}

			told := c.told()
			one := NotamSpace{Area: i, NM: told.NM, Low: told.Low, High: told.High, In: nil}

			for _, in := range c.within(path) {
				one.In = append(one.In, in.rounded())
			}

			out.Spaces = append(out.Spaces, one)
		}
	}

	return out, nil
}

// space is a as an airspace, nil for an outline that is none. Without a limit
// it goes from the ground on, or has no end: one too much is better than one
// that is missing.
func (a *NotamArea) space() *airspace.Space {
	out := airspace.Space{
		Kind: airspace.Restricted, Name: "", Ring: nil,
		Lower: airspace.Limit{Of: airspace.Ground, Ft: 0},
		Upper: airspace.Limit{Of: airspace.Sea, Ft: endlessFt},
	}

	if a.Low != nil {
		out.Lower = a.Low.limit(out.Lower)
	}

	if a.High != nil {
		out.Upper = a.High.limit(out.Upper)
	}

	for _, corner := range a.Corners {
		lat, lon := corner[0], corner[1]
		if math.Abs(lat) > mostDegrees || math.Abs(lon) > mostDegrees {
			return nil
		}

		out.Ring = append(out.Ring, airspace.Point{
			Lat: int(math.Round(lat * airspace.Unit)), Lon: int(math.Round(lon * airspace.Unit)),
		})
	}

	if len(out.Ring) < fewestCorners {
		return nil
	}

	return &out
}

// limit is l as an airspace has it, or what it is without one that makes sense.
func (l *NotamLimit) limit(without airspace.Limit) airspace.Limit {
	of, ok := limitsOf[l.Of]
	if !ok || math.Abs(l.Ft) > highestFt {
		return without
	}

	return airspace.Limit{Of: of, Ft: whole(l.Ft)}
}

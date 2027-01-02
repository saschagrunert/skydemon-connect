package webplan

import (
	"cmp"
	"maps"
	"math"
	"slices"

	"github.com/saschagrunert/skydemon-connect/internal/peaks"
	"github.com/saschagrunert/skydemon-connect/internal/position"
	"github.com/saschagrunert/skydemon-connect/internal/terrain"
)

// The names of the high ground along a flight: of the mountains that make it as
// high as it is drawn, and of the passes that the way leads over.

const (
	// overPassNM is how near to a pass a way leads over it.
	overPassNM = 1
	// asHighFt is how far off the ground a mountain may be that makes it: the
	// ground is rounded up, and a summit thinner than its cells.
	asHighFt = 300
	// perNames is the part of a way, in NM, that has one mountain and one pass.
	perNames = 2
)

// readPeaks answers peaks.
func (p *Planner) readPeaks(_ None, data []byte) (None, error) {
	corner, all, err := peaks.Decode(data)
	if err != nil {
		return None{}, problem(ProblemDamaged, err.Error())
	}

	p.peaks[corner] = all

	return None{}, nil
}

// peakNames answers peakNames.
func (p *Planner) peakNames(arg GroundArg) (PeakNames, error) {
	out := PeakNames{Files: nil, Peaks: nil}

	f, err := p.flightOf(arg.Flight)
	if err != nil {
		return out, err
	}

	picked := f.pick(arg.Picks)

	along, _ := picked.Route.lengths()
	if along[len(along)-1] > mostGroundNM {
		return out, nil
	}

	line := picked.Route.straights()

	var lacks lackedTiles

	for _, corner := range line.corners() {
		if _, isRead := p.peaks[corner]; !isRead {
			lacks.add(corner)
		}
	}

	ground, _ := p.groundBelow(picked)
	if out.Files = lacks.files(); len(lacks) > 0 || len(ground) == 0 {
		return out, nil
	}

	best := bestNames{}
	for _, corner := range line.corners() {
		best.addAll(p.peaks[corner], line, ground)
	}

	out.Peaks = slices.SortedFunc(maps.Values(best), func(a, b PeakName) int {
		return cmp.Or(cmp.Compare(a.NM, b.NM), cmp.Compare(a.Ft, b.Ft))
	})

	return out, nil
}

// bestNames are those of each part of the way, by its number, of both kinds one.
type bestNames map[bestKey]PeakName

type bestKey struct {
	Part   int
	IsPass bool
}

// addAll adds those that are on a way, with the ground below it.
func (b bestNames) addAll(all []peaks.Peak, line straightWay, ground []below) {
	for i := range all {
		one := &all[i]

		far, ok := line.passes(one)
		if ok && (one.IsPass || makes(ground, far, one.Ft)) {
			b.add(one, far)
		}
	}
}

// add has a mountain or a pass so far from the start in b, unless b has a better
// one there: of mountains the highest, and of passes the best known.
func (b bestNames) add(one *peaks.Peak, far float64) {
	key := bestKey{Part: int(far / perNames), IsPass: one.IsPass}
	other, isOther := b[key]

	more := cmp.Compare(one.Ft, other.Ft)
	if one.IsPass {
		more = cmp.Or(cmp.Compare(one.Names, other.Names), more)
	}

	if !isOther || more > 0 {
		b[key] = PeakName{
			NM: tenth(far), Ft: one.Ft, Name: one.Name, Pass: one.IsPass, Names: one.Names,
		}
	}
}

// makes reports whether a mountain so high makes the ground at a place of a way
// as high as it is there.
func makes(ground []below, far float64, peakFt int) bool {
	i, _ := slices.BinarySearchFunc(ground, far, func(one below, nm float64) int {
		return cmp.Compare(one.NM, nm)
	})

	for _, one := range ground[max(i-1, 0):min(i+1, len(ground))] {
		if off := one.Hill - peakFt; off <= asHighFt && off >= -asHighFt {
			return true
		}
	}

	return false
}

// passes is where w is nearest to a mountain or a pass, in NM from its start, not
// ok where it isn't near: then it neither makes the ground nor leads over it.
func (w straightWay) passes(one *peaks.Peak) (float64, bool) {
	const perDegree = 60

	// The ground counts by its cells, which reach farther.
	least, nearest := terrainWithinNM+float64(perDegree)/terrain.PerDegree, 0.0
	if one.IsPass {
		least = overPassNM
	}

	isNear := false

	for i := range w {
		part := &w[i]

		south := (part.A.Lat - one.Lat) * perDegree
		north := (part.B.Lat - one.Lat) * perDegree

		if min(south, north) > least || max(south, north) < -least {
			continue
		}

		// On a plane around it: there it is at 0, 0.
		scale := perDegree * math.Cos(one.Lat/position.DegPerRad)
		west := math.Remainder(part.A.Lon-one.Lon, position.FullCircle) * scale
		east := west + (part.B.Lon-part.A.Lon)*scale

		long, share := math.Hypot(east-west, north-south), 0.0
		if long > tinyNM {
			share = -(west*(east-west) + south*(north-south)) / (long * long)
			share = min(max(share, 0), 1)
		}

		if off := math.Hypot(west+share*(east-west), south+share*(north-south)); off < least {
			least, nearest, isNear = off, part.From+share*(part.To-part.From), true
		}
	}

	return nearest, isNear
}

package webplan

import (
	"math"
	"slices"
)

// Flight levels where they really are. One is flown by the standard pressure, so
// with a lower one on the way it is lower than it says, and the ground is nearer.
// Only what is compared with the ground and with airspace is moved, and drawn so:
// the figures of the flight stay those of its levels.

// sunkStepFt is what the heights of flight levels are rounded to: the pressure is
// not known better, as 1 hPa is 27 ft.
const sunkStepFt = 50

// lowestQNH is the lowest pressure at sea level that s, which is flown, passes,
// in whole hPa, rounded down: nil in still air, and where nobody knows it. It is
// one for all of the flight, so that a level stays level.
func (s *sums) lowestQNH() *int {
	if s.Air == nil || s.Flown == nil {
		return nil
	}

	var (
		out     *int
		moments = s.Flown.moments()
		all     = s.Pick.Air.Winds
		start   = float64(s.Pick.Air.Off.Unix())
	)

	for i := range s.Air.Pieces {
		p := &s.Air.Pieces[i]

		air := all.Ground[p.At]
		if air == nil {
			continue
		}

		hour, part := all.hour(start + minuteAt(moments, p.Middle)*secondsPerMinute)
		if qnh := knownAt(air.QNH, hour, part); qnh != nil &&
			(out == nil || *qnh < float64(*out)) {
			out = new(int(math.Floor(*qnh)))
		}
	}

	return out
}

// sink works out where the levels of s are, by what it is flown in: Heights, and
// by how much a flight level is lower than it says, also for one at altitudes, as
// airspace has them, too. Where nobody knows the pressure, they are where they say.
func (s *sums) sink() {
	s.Heights = slices.Clone(s.Levels)

	qnh := s.lowestQNH()
	if qnh == nil {
		return
	}

	s.SunkFt = sunkStepFt * whole(standardFt(*qnh)/sunkStepFt)
	if !slices.Contains(s.Units, LevelFlightLevel) {
		return
	}

	s.QNH = qnh
	for leg := range s.Heights {
		s.Heights[leg] -= s.sunkOn(leg)
	}
}

// sunkOn is by how much the level of a leg is lower than it says.
func (s *sums) sunkOn(leg int) int {
	if s.Units[leg] == LevelFlightLevel {
		return s.SunkFt
	}

	return 0
}

// legLevelAt is the leg whose level a flight is at, so far from its start and so high,
// in NM and ft: where two meet, the one of them that is there, and false where neither is.
func (s *sums) legLevelAt(far, high float64) (int, bool) {
	leg := 0
	for leg < len(s.Levels)-1 && s.NM[leg+1] < far-tinyNM {
		leg++
	}

	for ; ; leg++ {
		switch {
		case math.Abs(high-float64(s.Levels[leg])) < 1:
			return leg, true
		case leg == len(s.Levels)-1 || s.NM[leg+1] > far+tinyNM:
			return leg, false
		}
	}
}

// line is how high each place of s.Flown.Path really is, in ft. A climb or a
// descent goes evenly from where the one level is to where the other is, and
// from and to an airfield, which is where its elevation says.
func (s *sums) line() []float64 {
	path := s.Flown.Path
	out := make([]float64, len(path))

	// How much lower the line is, is known as far as from, which is lower by was.
	from, was := 0, 0.0

	for i := range path {
		sunk, isKnown := s.sunkAt(i)
		if !isKnown {
			continue
		}

		for next := min(from+1, i); next <= i; next++ {
			part := 1.0
			if all := path[i].Ft - path[from].Ft; math.Abs(all) >= 1 {
				part = (path[next].Ft - path[from].Ft) / all
			}

			out[next] = path[next].Ft - was - (sunk-was)*part
		}

		from, was = i, sunk
	}

	return out
}

// sunkAt is by how much the line of s is lower at a place of its path, false in
// the middle of a climb or a descent, where it is between what it is at both ends.
func (s *sums) sunkAt(i int) (float64, bool) {
	path := s.Flown.Path
	p := path[i]
	isFirst, isLast := i == 0, i == len(path)-1

	leg, isThere := s.legLevelAt(p.NM, p.Ft)

	switch {
	case isThere:
	case isFirst, isLast && p.Phase != PhaseCruise:
		// At an airfield.
		return 0, true
	case !isLast && p.Phase == path[i+1].Phase:
		return 0, false
	}

	// It may turn round before it gets there.
	return float64(s.sunkOn(leg)), true
}

// topFt is the highest s really gets.
func (s *sums) topFt() float64 {
	if s.Flown == nil {
		return float64(slices.Max(s.Heights))
	}

	return slices.Max(s.line())
}

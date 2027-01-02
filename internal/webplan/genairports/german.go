package main

import (
	"cmp"
	"fmt"
	"math"
	"slices"
	"strconv"

	"github.com/saschagrunert/skydemon-connect/internal/distances"
)

// OurAirports has many of Germany's runways by a number that the airfield no longer
// uses, as the magnetic pole moves on, and a strip of grass beside a paved runway as
// L or R where the AIP has G. What DFS declares of one would be lost then, as it is
// joined by the name, so they get DFS's.

// alikeM is by how much of its length a runway may be off another one and still be
// that.
const alikeM = 0.1

// fits are how DFS's runways went with OurAirports'.
type fits struct {
	// Named are those of OurAirports' that got another name by DFS, Double those
	// left out as they are another one again, Alone those of DFS's that OurAirports
	// has nothing for though it has others there, and Filled the airfields that have
	// their runways of DFS alone.
	Named, Double, Alone, Filled int
}

// told is what to tell of f.
func (f *fits) told() string {
	return fmt.Sprintf("%d by DFS's number, %d double, %d of DFS's not found, "+
		"%d airfields with DFS's alone", f.Named, f.Double, f.Alone, f.Filled)
}

// withGerman has the runways of Germany's fields as DFS has them: by its names, and
// all of them where the list has none.
func withGerman(fields []place, runways *list[runway], german map[string]*dfsField) fits {
	var out fits

	byIdent := map[string][]*runway{}

	for i := range runways.kept {
		one := &runways.kept[i]
		byIdent[one.ident] = append(byIdent[one.ident], one)
	}

	doubles := map[*runway]bool{}

	var more []runway

	for i := range fields {
		one := &fields[i]

		theirs := german[one.code]
		if one.country != germany || theirs == nil || len(theirs.Runways) == 0 {
			continue
		}

		own := byIdent[one.ident]
		if len(own) > 0 {
			out.fit(own, theirs.Runways, doubles)

			continue
		}

		out.Filled++

		for _, its := range theirs.Runways {
			its.ident = one.ident
			more = append(more, its)
		}
	}

	kept := make([]runway, 0, len(runways.kept)+len(more))

	for i := range runways.kept {
		if !doubles[&runways.kept[i]] {
			kept = append(kept, runways.kept[i])
		}
	}

	kept = append(kept, more...)
	runways.kept = kept

	return out
}

// fit gives each of an airfield's own runways the name of that of DFS's it is, the
// likeliest pairs first. Another one of its own that is the same again, by its name
// or as it is about as long, is noted as a double.
func (f *fits) fit(own []*runway, theirs []runway, doubles map[*runway]bool) {
	pairs := pairsOf(own, theirs)
	// taken has both of each pair.
	taken := map[*runway]bool{}

	for i := range pairs {
		if one := &pairs[i]; !taken[one.Own] && !taken[one.Their] {
			taken[one.Own], taken[one.Their] = true, true

			if one.join() {
				f.Named++
			}
		}
	}

	for i := range pairs {
		one := &pairs[i]
		if !taken[one.Own] && one.isSame() {
			taken[one.Own], doubles[one.Own] = true, true
			f.Double++
		}
	}

	for i := range theirs {
		if !taken[&theirs[i]] {
			f.Alone++
		}
	}
}

// pairsOf are the pairs that may be one runway, the likeliest first.
func pairsOf(own []*runway, theirs []runway) []pair {
	var out []pair

	for _, one := range own {
		for i := range theirs {
			if p, ok := pairOf(one, &theirs[i]); ok {
				out = append(out, p)
			}
		}
	}

	slices.SortStableFunc(out, func(a, b pair) int {
		return cmp.Or(cmp.Compare(a.rank(), b.rank()), cmp.Compare(a.offM(), b.offM()))
	})

	return out
}

// pair is a runway of OurAirports' with one of DFS's that it may be.
type pair struct {
	Own, Their *runway
	// Turned is whether the lower end of the one is at the higher of the other, as
	// of 01/19 and 18/36.
	Turned bool
}

// pairOf is the two as a pair, and whether they may be one: not where the numbers
// are more than one apart, or grass is no grass.
func pairOf(own, their *runway) (pair, bool) {
	out := pair{Own: own, Their: their, Turned: false}

	a, _ := numberOf(own.end())
	b, _ := numberOf(their.end())

	const grass = string(distances.Grass)

	on, theirs := own.parts[surfaceAt], their.parts[surfaceAt]
	if a == 0 || b == 0 || on != "" && theirs != "" && (on == grass) != (theirs == grass) {
		return out, false
	}

	isNear := func(a, b int) bool {
		return math.Abs(math.Remainder(float64(a-b), numbers)) <= 1
	}

	out.Turned = !isNear(a, b)

	return out, !out.Turned || isNear(a, other(b))
}

// end is the name of r's lower end, "" for none.
func (r *runway) end() string { return r.parts[nameAt] }

// offM is by how many metres the two are off in length.
func (p *pair) offM() int { return max(p.Own.lengthM-p.Their.lengthM, p.Their.lengthM-p.Own.lengthM) }

// isAlike reports whether the two are about as long.
func (p *pair) isAlike() bool { return float64(p.offM()) <= alikeM*float64(p.Their.lengthM) }

// hasName reports whether the two have one name.
func (p *pair) hasName() bool { return p.Own.end() == p.Their.end() }

// isSame reports whether nothing but the list says that the two aren't one.
func (p *pair) isSame() bool { return p.hasName() || p.isAlike() }

// rank is how likely the two are one, the least the most: by the name and the
// length, by the length, by the name, or by the number alone.
func (p *pair) rank() int {
	const byLength, byName = 2, 1

	out := byLength + byName
	if p.isAlike() {
		out -= byLength
	}

	if p.hasName() {
		out -= byName
	}

	return out
}

// join gives the own runway the name of the other one, with the course that goes
// with it, and what it is made of where that isn't known. It reports whether the name
// is another one.
func (p *pair) join() bool {
	own, their := p.Own.parts, p.Their.parts
	own[surfaceAt] = cmp.Or(own[surfaceAt], their[surfaceAt])

	if own[nameAt] == their[nameAt] {
		return false
	}

	own[nameAt], own[courseAt] = their[nameAt], their[courseAt]

	if p.Turned {
		own[lowerAt], own[higherAt] = own[higherAt], own[lowerAt]

		up, err := strconv.Atoi(own[slopeAt])
		if err == nil {
			own[slopeAt] = strconv.Itoa(-up)
		}
	}

	return true
}

package webplan

import (
	"cmp"
	"math"
	"slices"
	"strconv"

	"github.com/saschagrunert/skydemon-connect/internal/airspace"
	"github.com/saschagrunert/skydemon-connect/internal/flightplan"
	"github.com/saschagrunert/skydemon-connect/internal/position"
	"github.com/saschagrunert/skydemon-connect/internal/prose"
	"github.com/saschagrunert/skydemon-connect/internal/terrain"
)

// The airspace on the way of a flight: where the way crosses which, which is
// of the route alone, and where the flight is in it, which is of its altitudes,
// too.

const (
	// straightNM is how long a part of a leg is taken as straight between two
	// positions: on a track of one direction that is off by some 10 m at most
	// where there is airspace to tell of.
	straightNM = 5
	// touchedNM is the least of a way that is told as in an airspace: less of it
	// is what the outlines are rounded to.
	touchedNM = 0.05
	// touchedFt is how far beyond a limit an altitude still is at it.
	touchedFt = 1
	// endlessFt is the limit above which an airspace has none.
	endlessFt = 66000
)

// spaceKey is what tells an airspace from others: each tile that it is in
// has it.
type spaceKey struct {
	Kind         airspace.Kind
	Name         string
	Lower, Upper airspace.Limit
	Box          airspace.Box
	Corners      int
}

// skyTile is a tile of airspace as read, with what its outlines are within.
type skyTile struct {
	*airspace.Tile

	Boxes []airspace.Box
}

// span is a part of a way, in NM from its start.
type span struct{ From, To float64 }

// airway are the airspaces on a way, and where nobody knows of any.
type airway struct {
	Spaces []crossing
	Gaps   []span
}

// crossing is where a way goes through an airspace, once: its limits at the
// places NM, in ft above the sea, and between them evenly so.
type crossing struct {
	Space         *airspace.Space
	NM, Low, High []float64
}

// readAirspace answers airspace.
func (p *Planner) readAirspace(_ None, data []byte) (None, error) {
	corner, tile, err := airspace.Decode(data)
	if err != nil {
		return None{}, problem(ProblemDamaged, err.Error())
	}

	out := &skyTile{Tile: tile, Boxes: nil}
	for i := range tile.Spaces {
		out.Boxes = append(out.Boxes, tile.Spaces[i].Ring.Box())
	}

	p.sky[corner] = out

	return None{}, nil
}

// spacesOf answers spaces.
func (p *Planner) spacesOf(arg SpacesArg) (Spaces, error) {
	picked, err := p.pickOf(arg.Flight, arg.Picks, arg.Air)
	if err != nil {
		return Spaces{}, err
	}

	s, err := sumsOf(picked)
	if err != nil {
		return Spaces{}, err
	}

	all, files := p.crossedBy(picked.Route)
	if all == nil {
		return Spaces{Files: files, Known: false, Gaps: nil, Spaces: nil, Worst: nil}, nil
	}

	out := Spaces{Files: nil, Known: true, Gaps: nil, Spaces: nil, Worst: nil}
	for _, gap := range all.Gaps {
		out.Gaps = append(out.Gaps, gap.rounded())
	}

	path := s.heights()

	for i := range all.Spaces {
		c := all.Spaces[i].sunk(s.SunkFt)
		one := c.told()

		for _, in := range c.within(path) {
			one.In = append(one.In, in.rounded())
		}

		// Nobody gets out of a field's own zone without its clearance, at
		// whatever altitude the flight is, and the controller sees to a flight by IFR.
		one.Asks = len(one.In) > 0 && c.Space.Kind.Asks() && !c.home(s) &&
			picked.Route.Head.Rules != RulesIFR
		out.Spaces = append(out.Spaces, one)
	}

	out.Worst = strictestOf(out.Spaces)

	return out, nil
}

// strictestOf is the strictest kind there is to ask for, nil for none.
func strictestOf(all []Space) *SpaceKind {
	for _, kind := range airspace.Kinds() {
		worst := SpaceKind(kind.String())
		if slices.ContainsFunc(all, func(s Space) bool { return s.Asks && s.Kind == worst }) {
			return &worst
		}
	}

	return nil
}

// rounded is s as the page has it.
func (s span) rounded() [2]float64 { return [2]float64{farOf(s.From), farOf(s.To)} }

// farOf is how far along a way a place is, as the page has it: to 18 m.
func farOf(v float64) float64 {
	const parts = 100

	return math.Round(v*parts) / parts
}

// told is c as the page has it, but for where a flight is in it.
func (c *crossing) told() Space {
	out := Space{
		Kind: SpaceKind(c.Space.Kind.String()), Name: c.Space.Name,
		Floor: limitWords(c.Space.Lower), Ceiling: limitWords(c.Space.Upper),
		NM: nil, Low: nil, High: nil, In: nil, Asks: false,
	}

	for i, nm := range c.NM {
		out.NM = append(out.NM, farOf(nm))
		out.Low = append(out.Low, whole(c.Low[i]))
		out.High = append(out.High, whole(c.High[i]))
	}

	return out
}

// sunk is c with its limits that are flight levels so much lower than they say, as
// those of the flight are, see sink: a flight at one of them is still at it, and
// one at an altitude may be above it sooner.
func (c *crossing) sunk(byFt int) *crossing {
	lower := func(of airspace.Limit, heights []float64) []float64 {
		if of.Of != airspace.Level || of.Ft >= endlessFt || byFt == 0 {
			return heights
		}

		out := slices.Clone(heights)
		for i := range out {
			out[i] -= float64(byFt)
		}

		return out
	}

	out := *c
	out.Low, out.High = lower(c.Space.Lower, c.Low), slices.Clone(lower(c.Space.Upper, c.High))

	// A level may be below an altitude that it is above as they say.
	for i := range out.High {
		out.High[i] = max(out.High[i], out.Low[i])
	}

	return &out
}

// limitWords are a limit's, as on a chart.
func limitWords(l airspace.Limit) string {
	const level = 100

	switch {
	case l.Ft >= endlessFt:
		return "unlimited"
	case l.Of == airspace.Level:
		return "FL " + strconv.Itoa(l.Ft/level)
	case l.Of == airspace.Ground && l.Ft <= 0:
		return "GND"
	case l.Of == airspace.Ground:
		return prose.Thousands(l.Ft) + " ft AGL"
	}

	return prose.Thousands(l.Ft) + " ft"
}

// home reports whether c is from the ground on around the airfield that s
// starts from or ends at.
func (c *crossing) home(s *sums) bool {
	from, to := elevations(s.Pick.Flight)
	last := len(c.NM) - 1

	return c.NM[0] <= touchedNM && c.Low[0] <= float64(from)+touchedFt ||
		c.NM[last] >= s.NM[len(s.NM)-1]-touchedNM && c.Low[last] <= float64(to)+touchedFt
}

// heightAt is how high a flight is so far from its start.
type heightAt struct{ NM, Ft float64 }

// heights are those of s all along, as high as it really is, and between two of
// them evenly so: at its legs' altitudes where nobody knows how the aircraft climbs.
func (s *sums) heights() []heightAt {
	var out []heightAt

	if s.Flown != nil {
		line := s.line()
		for i, p := range s.Flown.Path {
			out = append(out, heightAt{NM: p.NM, Ft: line[i]})
		}

		return out
	}

	for i, level := range s.Heights {
		out = append(out,
			heightAt{NM: s.NM[i], Ft: float64(level)}, heightAt{NM: s.NM[i+1], Ft: float64(level)})
	}

	return out
}

// within is where on path c's airspace is flown through: not where the flight
// is just at a limit of it, which belongs to what is beyond.
func (c *crossing) within(path []heightAt) []span {
	var out []span

	for i, end := range path[1:] {
		for j := range c.NM[1:] {
			if one, ok := c.part(j, path[i], end); ok {
				out = joinedSpans(out, one)
			}
		}
	}

	return slices.DeleteFunc(out, func(s span) bool { return s.To-s.From < touchedNM })
}

// part is where a flight is in c from start to end, both of which it changes its
// height evenly between, as far as that is from c's i-th place to the next.
func (c *crossing) part(i int, start, end heightAt) (span, bool) {
	one := span{From: max(start.NM, c.NM[i]), To: min(end.NM, c.NM[i+1])}
	if one.To <= one.From {
		return span{}, false
	}

	// How far the flight is above the floor, and below the ceiling.
	room := func(place float64) (float64, float64) {
		ft := evenly(start.NM, end.NM, start.Ft, end.Ft, place)
		low := evenly(c.NM[i], c.NM[i+1], c.Low[i], c.Low[i+1], place)
		high := evenly(c.NM[i], c.NM[i+1], c.High[i], c.High[i+1], place)

		return ft - low - touchedFt, high - ft - touchedFt
	}

	overA, underA := room(one.From)
	overB, underB := room(one.To)
	over, isOver := one.above0(overA, overB)
	under, isUnder := one.above0(underA, underB)

	both := span{From: max(over.From, under.From), To: min(over.To, under.To)}

	return both, isOver && isUnder && both.To > both.From
}

// evenly is the value at a place between two, of one that changes evenly from
// one to the other.
func evenly(from, to, atFrom, atTo, at float64) float64 {
	if to-from < tinyNM {
		return atTo
	}

	return atFrom + (atTo-atFrom)*(at-from)/(to-from)
}

// above0 is the part of s where a value is above 0 that changes evenly along it,
// and whether there is one.
func (s span) above0(atFrom, atTo float64) (span, bool) {
	if atFrom <= 0 && atTo <= 0 {
		return span{}, false
	}

	zero := s.From + (s.To-s.From)*atFrom/(atFrom-atTo)

	switch {
	case atFrom <= 0:
		s.From = zero
	case atTo <= 0:
		s.To = zero
	}

	return s, s.To > s.From
}

// joinedSpans is all with one behind it, as a part of the last one where that ends
// as it starts.
func joinedSpans(all []span, one span) []span {
	if last := len(all) - 1; last >= 0 && one.From-all[last].To < tinyNM {
		all[last].To = max(all[last].To, one.To)

		return all
	}

	return append(all, one)
}

// crossedBy is the airspace on the way of r, or the files it lacks for that.
// Neither on a way as long as groundBelow has none of, nor as long as the
// ground that a limit is above isn't read.
func (p *Planner) crossedBy(r *planned) (*airway, []string) {
	if r.Airway != nil {
		return r.Airway, nil
	}

	along, _ := r.lengths()
	if along[len(along)-1] > mostGroundNM {
		return nil, nil
	}

	line := r.straights()
	tiles, files := p.skyOf(line)

	if len(files) > 0 {
		return nil, files
	}

	out := &airway{Spaces: nil, Gaps: p.unknownOf(line)}
	seen := map[spaceKey]bool{}

	var lacks lackedTiles

	for _, tile := range tiles {
		for i, box := range tile.Boxes {
			space := &tile.Spaces[i]
			key := spaceKey{
				Kind: space.Kind, Name: space.Name, Lower: space.Lower, Upper: space.Upper,
				Box: box, Corners: len(space.Ring),
			}

			if seen[key] {
				continue
			}

			seen[key] = true

			for _, at := range line.in(space.Ring, box) {
				out.Spaces = append(out.Spaces, p.crossingOf(space, at, line, lacks.add))
			}
		}
	}

	if len(lacks) > 0 {
		return nil, nil
	}

	slices.SortStableFunc(out.Spaces, func(a, b crossing) int {
		return cmp.Or(cmp.Compare(a.NM[0], b.NM[0]), cmp.Compare(a.Low[0], b.Low[0]))
	})

	r.Airway = out

	return out, nil
}

// unknownOf is where on line nobody knows of any airspace, whose tiles are read.
func (p *Planner) unknownOf(line straightWay) []span {
	var out []span

	for i := range line {
		one := &line[i]

		lat, lon := line.at((one.From + one.To) / 2) //nolint:mnd // the middle
		if corner := terrain.CornerOf(lat, lon); !p.sky[corner].Knows(lat, lon) {
			out = joinedSpans(out, one.span)
		}
	}

	return out
}

// crossingOf is where line goes through a space, at a span.
func (p *Planner) crossingOf(
	space *airspace.Space, part span, line straightWay, missing func(terrain.Corner),
) crossing {
	out := crossing{Space: space, NM: []float64{part.From, part.To}, Low: nil, High: nil}

	if space.Lower.Of == airspace.Ground && space.Lower.Ft > 0 ||
		space.Upper.Of == airspace.Ground {
		out.NM = nil

		n := max(math.Ceil((part.To-part.From)/terrainStepNM), 1)
		for k := range int(n) + 1 {
			out.NM = append(out.NM, part.From+(part.To-part.From)*float64(k)/n)
		}
	}

	height := func(l airspace.Limit, place float64) float64 {
		switch {
		case l.Of != airspace.Ground:
			return float64(l.Ft)
		case l.Ft <= 0:
			// From the ground on is from as far down as there is any.
			return lowestFt
		}

		lat, lon := line.at(place)

		return float64(l.Ft + p.ground.Highest(lat, lon, 0, missing))
	}

	for _, nm := range out.NM {
		out.Low = append(out.Low, height(space.Lower, nm))
		out.High = append(out.High, height(space.Upper, nm))
	}

	return out
}

// skyOf are the tiles of airspace that line is in, or the files of those that
// aren't read.
func (p *Planner) skyOf(line straightWay) ([]*skyTile, []string) {
	var (
		lacks lackedTiles
		out   []*skyTile
	)

	for _, corner := range line.corners() {
		if tile := p.sky[corner]; tile != nil {
			out = append(out, tile)
		} else {
			lacks.add(corner)
		}
	}

	return out, lacks.files()
}

// straightWay is a way in such parts.
type straightWay []straight

// corners are the tiles that w is in.
func (w straightWay) corners() lackedTiles {
	var out lackedTiles

	for i := range w {
		// All corners of what is around it: it may cut one of a tile.
		a, b := &w[i].A, &w[i].B
		for _, lat := range []float64{a.Lat, b.Lat} {
			for _, lon := range []float64{a.Lon, b.Lon} {
				out.add(terrain.CornerOf(lat, lon))
			}
		}
	}

	return out
}

// straight is a part of a way from A to B, whose longitude goes on beyond 180°.
type straight struct {
	span

	A, B flightplan.Point
}

// straights are the way of r in parts that are taken as straight.
func (r *planned) straights() straightWay {
	var out straightWay

	way := r.way()
	along, _ := r.lengths()

	for leg := range way[1:] {
		from, next, long := &way[leg].Point, &way[leg+1].Point, along[leg+1]-along[leg]
		n := max(math.Ceil(long/straightNM), 1)

		for i := range int(n) {
			start, end := float64(i)/n, float64(i+1)/n

			one := straight{From: along[leg] + long*start, To: along[leg] + long*end}
			one.A.Lat, one.A.Lon = partOf(from, next, start)
			one.B.Lat, one.B.Lon = partOf(from, next, end)
			out = append(out, one)
		}
	}

	return out
}

// at is the position so far from the start.
func (w straightWay) at(place float64) (float64, float64) {
	i, _ := slices.BinarySearchFunc(w, place, func(one straight, place float64) int {
		return cmp.Compare(one.To, place)
	})
	one := &w[min(i, len(w)-1)]

	return evenly(one.From, one.To, one.A.Lat, one.B.Lat, place),
		evenly(one.From, one.To, one.A.Lon, one.B.Lon, place)
}

// in is where w is within an outline, whose box is box.
func (w straightWay) in(ring airspace.Ring, box airspace.Box) []span {
	var out []span

	for i := range w {
		one := &w[i]
		if one.To-one.From < tinyNM {
			continue
		}

		for _, around := range []float64{-position.FullCircle, 0, position.FullCircle} {
			for _, part := range one.in(ring, box, around) {
				out = joinedSpans(out, part)
			}
		}
	}

	return slices.DeleteFunc(out, func(s span) bool { return s.To-s.From < touchedNM })
}

// in is where s, so many degrees further east, is within an outline.
func (s *straight) in(ring airspace.Ring, box airspace.Box, around float64) []span {
	a := inUnit{Lat: s.A.Lat * airspace.Unit, Lon: (s.A.Lon + around) * airspace.Unit}
	b := inUnit{Lat: s.B.Lat * airspace.Unit, Lon: (s.B.Lon + around) * airspace.Unit}

	if max(a.Lat, b.Lat) < float64(box.South) || min(a.Lat, b.Lat) > float64(box.North) ||
		max(a.Lon, b.Lon) < float64(box.West) || min(a.Lon, b.Lon) > float64(box.East) {
		return nil
	}

	var out []span

	cuts := cutsOf(ring, a, b)
	for i, to := range cuts[1:] {
		middle := (cuts[i] + to) / 2 //nolint:mnd // the half
		if ring.Has(evenly(0, 1, a.Lat, b.Lat, middle), evenly(0, 1, a.Lon, b.Lon, middle)) {
			long := s.To - s.From
			out = joinedSpans(out, span{From: s.From + long*cuts[i], To: s.From + long*to})
		}
	}

	return out
}

// inUnit is a position in the unit of an outline.
type inUnit struct{ Lat, Lon float64 }

// cutsOf are the shares of the line from a to b at which it crosses an edge of an
// outline, sorted, with its ends.
func cutsOf(ring airspace.Ring, a, b inUnit) []float64 {
	cuts := []float64{0, 1}
	dLat, dLon := b.Lat-a.Lat, b.Lon-a.Lon

	for i, q := range ring {
		p := ring[(i+len(ring)-1)%len(ring)]
		eLat, eLon := float64(q.Lat-p.Lat), float64(q.Lon-p.Lon)

		det := dLat*eLon - dLon*eLat
		if det == 0 {
			continue
		}

		pLat, pLon := float64(p.Lat)-a.Lat, float64(p.Lon)-a.Lon
		t, u := (pLat*eLon-pLon*eLat)/det, (pLat*dLon-pLon*dLat)/det

		if t > 0 && t < 1 && u >= 0 && u <= 1 {
			cuts = append(cuts, t)
		}
	}

	slices.Sort(cuts)

	return cuts
}

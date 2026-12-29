package webplan

import (
	"iter"
	"math"
	"slices"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/flightplan"
	"github.com/saschagrunert/skydemon-connect/internal/position"
)

// A flight in a wind. Its airspeed, and what a climb takes of time and fuel,
// stay those of still air: only its way over the ground is another. So a
// climb or a descent keeps the steps of its slope, each as long as the wind
// there makes it, and cruise is added up by the pieces the way is cut into.
const (
	// pieceNM is how long a piece is at most, about a minute, and layerFt
	// how high the layers of it are that a climb or a descent takes one
	// wind in each of.
	pieceNM = 2
	layerFt = 100
	// leastGS is the ground speed, in kt, up to which the wind is too
	// strong, and what is counted with where it is: more altitude always
	// is more way, which finding the top of a climb relies on.
	leastGS = 10
	// A flight is worked out in the wind again and again, each time by when
	// the one before was where, the first time by that in still air: until it
	// takes as long as the time before, to evenMin, but mostPasses times at
	// most. Two or three do, but for hours in a wind that turns fast.
	evenMin    = 0.05
	mostPasses = 5
)

// aloft is what a flight is counted in: a forecast, and when it leaves. nil
// is still air.
type aloft struct {
	Winds *winds
	Off   time.Time
}

// piece is a part of a route's way, never across a point: it ends End NM
// from the start, on the track of Sin and Cos, and its middle is Middle NM
// from there, nearest to the corner At.
type piece struct {
	Middle, End, Sin, Cos float64
	At                    corner
}

// pieces is the way of r in pieces, one or more for each leg, and cut makes
// them.
func (r *planned) pieces() []piece {
	if r.Pieces == nil {
		r.Pieces = r.cut()
	}

	return r.Pieces
}

func (r *planned) cut() []piece {
	along, tracks := r.lengths()
	points := r.way()

	var out []piece

	for i := range points[1:] {
		from, dist := &points[i].Point, along[i+1]-along[i]
		sin, cos := math.Sincos(tracks[i+1] / position.DegPerRad)
		n := max(math.Ceil(dist/pieceNM), 1)

		for k := range int(n) {
			middle := (float64(k) + 0.5) / n //nolint:mnd // the half
			lat, lon := partOf(from, &points[i+1].Point, middle)
			out = append(out, piece{
				Middle: along[i] + dist*middle, End: along[i] + dist*float64(k+1)/n,
				Sin: sin, Cos: cos, At: cornerOf(lat, lon),
			})
		}

		// As the flight has it, whose legs end just there.
		out[len(out)-1].End = along[i+1]
	}

	return out
}

// partOf is the position a part of the way from one point to another, on
// the line of one track.
func partOf(from, next *flightplan.Point, part float64) (float64, float64) {
	lat := from.Lat + part*(next.Lat-from.Lat)

	// On Mercator's map that is a straight one.
	psi := func(lat float64) float64 { return math.Asinh(math.Tan(lat / position.DegPerRad)) }

	if all := psi(next.Lat) - psi(from.Lat); math.Abs(all) > tinyNM {
		part = (psi(lat) - psi(from.Lat)) / all
	}

	return lat, from.Lon + part*math.Remainder(next.Lon-from.Lon, position.FullCircle)
}

// air is the wind on the way of a flight, piece by piece, as it passes them.
type air struct{ Pieces []passed }

// passed is a piece with the winds above its corner by the hour, those of
// the hours before and after the flight passes it, and which Part of the way
// that is from the one to the other.
type passed struct {
	piece

	Hours         []profile
	Before, After *profile
	Part          float64
}

// against is what of a wind is against a flight on its track, and what from
// the side, in kt.
type against struct{ Head, Cross float64 }

// over is the ground speed of a true airspeed, and whether the wind is too
// strong for it: it makes it leastGS or less, or, faster than it from the
// side, blows it off the track, also where it comes a little from behind.
// Then it is leastGS.
func (w against) over(airspeed float64) (float64, bool) {
	if math.Abs(w.Cross) <= airspeed {
		over := math.Sqrt(airspeed*airspeed-w.Cross*w.Cross) - w.Head
		if over > leastGS || over >= airspeed {
			return over, false
		}
	}

	return min(leastGS, airspeed), true
}

// airOf is the wind on the way of r in the forecast of a, which covers it:
// the times are pass's to fill in.
func (a *aloft) airOf(r *planned) *air {
	pieces := r.pieces()
	out := &air{Pieces: make([]passed, len(pieces))}

	for i, p := range pieces {
		out.Pieces[i] = passed{piece: p, Hours: a.Winds.Corners[p.At]}
	}

	return out
}

// fly is the flight f of legs in the wind a, still that in still air.
func (a *aloft) fly(f *flying, legs []leg, wind *air, still *flown) *flown {
	out := still

	for pass := range mostPasses {
		before := out.end().Min
		wind.pass(a.Winds, out, a.Off)

		// As long as in still air says nothing: what it gains in a part may
		// be what it loses in another.
		out = f.fly(legs, wind)
		if pass > 0 && math.Abs(out.end().Min-before) < evenMin {
			break
		}
	}

	return out
}

// pass has a's pieces take the wind of the time they are passed by a flight
// that leaves at off, as before does.
func (a *air) pass(w *winds, before *flown, off time.Time) {
	all, start := before.moments(), float64(off.Unix())

	for i := range a.Pieces {
		p := &a.Pieces[i]
		hour, part := w.hour(start + minuteAt(all, p.Middle)*secondsPerMinute)
		p.Before, p.After, p.Part = &p.Hours[hour], &p.Hours[hour+1], part
	}
}

// moment is when a flight is where, in minutes and NM from its start.
type moment struct{ NM, Min float64 }

// moments are those of f, one after the other: between two of them it goes
// evenly.
func (f *flown) moments() []moment {
	if f.Passed != nil {
		return f.Passed
	}

	out := make([]moment, len(f.Path))
	for i, p := range f.Path {
		out[i] = moment{NM: p.NM, Min: p.Min}
	}

	return out
}

// minuteAt is when a flight of the moments all is at a place, in NM from its
// start.
func minuteAt(all []moment, place float64) float64 {
	i, _ := slices.BinarySearchFunc(all, place, func(m moment, nm float64) int {
		if m.NM < nm {
			return -1
		}

		return 1
	})

	switch i {
	case 0:
		return all[0].Min
	case len(all):
		return all[len(all)-1].Min
	}

	a, b := all[i-1], all[i]

	return a.Min + (b.Min-a.Min)*(place-a.NM)/(b.NM-a.NM)
}

// at is the wind in p at an altitude.
func (p *passed) at(ft float64) wind {
	return p.Before.at(ft).mix(p.After.at(ft), p.Part)
}

// on is w as a flight on p's track has it.
func (p *piece) on(w wind) against {
	return against{Head: w.N*p.Cos + w.E*p.Sin, Cross: w.E*p.Cos - w.N*p.Sin}
}

// pieceAt is which piece a place is in: where two meet the one after it, or
// with back the one before.
func (a *air) pieceAt(place float64, back bool) int {
	if back {
		place -= tinyNM
	} else {
		place += tinyNM
	}

	i, _ := slices.BinarySearchFunc(a.Pieces, place, func(p passed, nm float64) int {
		if p.End < nm {
			return -1
		}

		return 1
	})

	return min(i, len(a.Pieces)-1)
}

// parts are the pieces of the way between two places, with the NM of each.
func (a *air) parts(from, end float64) iter.Seq2[*passed, float64] {
	return func(yield func(*passed, float64) bool) {
		for i := a.pieceAt(from, false); from < end; i++ {
			next := end
			if i < len(a.Pieces)-1 {
				next = min(a.Pieces[i].End, end)
			}

			if !yield(&a.Pieces[i], next-from) {
				return
			}

			from = next
		}
	}
}

// ahead is a climb or a descent, still that in still air, in the wind a: it
// starts at a place, in NM from the start, at the altitude from and goes to
// another. back is one that ends there and has started at the other: it is worked out from
// its end back.
func (a *air) ahead(still *slope, place, from, goal float64) *slope {
	return a.blown(still, place, from, goal, false)
}

func (a *air) back(still *slope, place, from, goal float64) *slope {
	return a.blown(still, place, from, goal, true)
}

// blown is ahead, or back: still itself without a wind.
func (a *air) blown(still *slope, place, from, goal float64, back bool) *slope {
	if a == nil {
		return still
	}

	// The steps that are flown, the first and the last maybe only in part.
	low, high := still.steps(min(from, goal)), still.steps(max(from, goal))

	first, last := int(low), int(math.Ceil(high))
	if first >= last {
		return still
	}

	out := &slope{
		Base: still.Base + stepFt*float64(first), MostFt: still.MostFt,
		Sums: slices.Clone(still.Sums[first : last+1]), Slow: nil,
		Blown: make([]wind, last-first+1),
	}
	here := walker{Air: a, Back: back, NM: place, Index: a.pieceAt(place, back), Layer: math.NaN()}

	for n := first; n < last; n++ {
		i := n
		if goal < from {
			i = first + last - 1 - n
		}

		step := still.Sums[i+1].minus(still.Sums[i])
		middle := float64(i) + 0.5 //nolint:mnd // the step's
		blows, relative := here.wind(still.Base + stepFt*middle)

		over, slow := relative.over(step.NM / step.Min * minutesPerHour)
		step.NM = over * step.Min / minutesPerHour
		out.Sums[i+1-first].NM = step.NM
		out.Blown[i+1-first] = wind{}.plus(blows, step.Min)

		if slow {
			if out.Slow == nil {
				out.Slow = make([]bool, last-first)
			}

			out.Slow[i-first] = true
		}

		here.walk(step.NM * (min(high, float64(i+1)) - max(low, float64(i))))
	}

	out.Sums[0].NM = 0
	for i := range out.Sums[1:] {
		out.Sums[i+1].NM += out.Sums[i].NM
		out.Blown[i+1] = out.Blown[i+1].plus(out.Blown[i], 1)
	}

	return out
}

// walker goes along the way step by step, or with Back towards the start:
// it is NM from there, in the piece Index.
type walker struct {
	Air   *air
	Back  bool
	NM    float64
	Index int
	// Layer is the layer Wind is of, not a number for none yet, and Against
	// what that is on the track there.
	Layer   float64
	Wind    wind
	Against against
}

// wind is the wind at an altitude where w is, looked up once for a layer of
// a piece.
func (w *walker) wind(altitude float64) (wind, against) {
	if layer := math.Round(altitude / layerFt); layer != w.Layer {
		p := &w.Air.Pieces[w.Index]
		w.Layer, w.Wind = layer, p.at(layer*layerFt)
		w.Against = p.on(w.Wind)
	}

	return w.Wind, w.Against
}

// walk goes on by a distance.
func (w *walker) walk(dist float64) {
	pieces, was := w.Air.Pieces, w.Index

	if w.Back {
		w.NM -= dist
		for w.Index > 0 && pieces[w.Index-1].End > w.NM {
			w.Index--
		}
	} else {
		w.NM += dist
		for w.Index < len(pieces)-1 && pieces[w.Index].End < w.NM {
			w.Index++
		}
	}

	if w.Index != was {
		w.Layer = math.NaN()
	}
}

// places are the pieces of the level way from one place of a flight's path to
// the next, at an airspeed, as in ChoiceWind.At.
func (a *air) places(from, next PathPoint, airspeed float64) [][4]float64 {
	var out [][4]float64

	place := from.NM

	for p, dist := range a.parts(from.NM, next.NM) {
		blows := p.at(next.Ft)
		over, _ := p.on(blows).over(airspeed)
		deg, kt := blows.shown()
		middle := place + dist/2 //nolint:mnd // the half
		out = append(out, [4]float64{
			tenth(middle), float64(whole(over - airspeed)), float64(deg), float64(kt),
		})
		place += dist
	}

	return out
}

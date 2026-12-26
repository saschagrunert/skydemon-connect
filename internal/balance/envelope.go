package balance

import (
	"cmp"
	"slices"

	"github.com/saschagrunert/skydemon-connect/internal/flightplan"
)

const (
	// edgeMM and edgeKg are how far beyond a limit still counts as on it.
	// Above the highest and below the lowest mass it is what whole kg
	// leave, as the weights beside the balance are told in them.
	edgeMM = 0.5
	edgeKg = 0.5
	// leastCorners make an envelope, and mostCorners are far more than any
	// aircraft's has: each of its sides is compared with each other.
	leastCorners = 3
	mostCorners  = 200
	// besideKg is just too far from a corner's mass to be on the edge there.
	besideKg = edgeKg + 0.01
	// wayParts is into how many parts the way between two places is cut
	// where an envelope may be left and entered again: a way bends by far
	// less than edgeMM in one.
	wayParts = 16
)

// The sides of an envelope, in the order to tell them in where a flight goes
// beyond several at once: the weight has figures of its own on the page.
const (
	sideForward = iota
	sideAft
	sideHeavy
	sideLight
	sides
)

// balanceLimit is a side as the page has it.
func balanceLimit(side int) Limit {
	return [sides]Limit{TooForward, TooAft, TooHeavy, TooLight}[side]
}

// envelope is a weight and balance envelope a flight can be compared with.
type envelope struct {
	// Corners go round it, each once, none of its sides crossing another.
	Corners []flightplan.Limit
	// LowestKg and HighestKg are its masses, and WidthMM is from its
	// foremost corner to its rearmost one.
	LowestKg, HighestKg, WidthMM float64
	// MostKg is what is too heavy to be above: the highest mass, or the
	// aircraft's maximum weight where that is less.
	MostKg float64
}

// envelopeOf is a's envelope, or nil and what is wrong with it.
func envelopeOf(a *flightplan.Aircraft) (*envelope, MissingWhat) {
	corners := round(a.Limits)

	switch {
	case a.LimitsType == "":
		return nil, MissingEnvelope
	case a.LimitsType != flightplan.LimitsByArm:
		return nil, MissingEnvelopeType
	case len(corners) < leastCorners, len(corners) > mostCorners, flat(corners):
		return nil, MissingCorners
	case crossed(corners):
		return nil, MissingCrossing
	}

	byArm := func(a, b flightplan.Limit) int { return cmp.Compare(a.ArmMM, b.ArmMM) }
	byKg := func(a, b flightplan.Limit) int { return cmp.Compare(a.Kg, b.Kg) }

	out := &envelope{
		Corners:   corners,
		LowestKg:  slices.MinFunc(corners, byKg).Kg,
		HighestKg: slices.MaxFunc(corners, byKg).Kg,
		WidthMM:   slices.MaxFunc(corners, byArm).ArmMM - slices.MinFunc(corners, byArm).ArmMM,
	}

	out.MostKg = out.HighestKg
	if a.MaxKg > 0 {
		out.MostKg = min(out.MostKg, a.MaxKg)
	}

	// As the page draws them, see shownEnvelope: there is nothing between.
	if tenth(out.MostKg) <= tenth(out.LowestKg) {
		return nil, MissingMaximum
	}

	return out, ""
}

// round are the corners of an envelope, each once: SkyDemon's may end with
// the first one again.
func round(corners []flightplan.Limit) []flightplan.Limit {
	out := slices.Compact(slices.Clone(corners))
	for len(out) > 1 && out[0] == out[len(out)-1] {
		out = out[:len(out)-1]
	}

	return out
}

// turn is above 0 where c is on one side of the line from a to b, below 0 on
// the other, and 0 on it.
func turn(a, b, c flightplan.Limit) float64 {
	return (b.ArmMM-a.ArmMM)*(c.Kg-a.Kg) - (b.Kg-a.Kg)*(c.ArmMM-a.ArmMM)
}

// flat reports whether corners are all on one line, with nothing between
// them.
func flat(corners []flightplan.Limit) bool {
	return !slices.ContainsFunc(corners, func(c flightplan.Limit) bool {
		return turn(corners[0], corners[1], c) != 0
	})
}

// crossed reports whether two sides of an envelope meet other than at the
// corner between them: nobody can tell what is inside then.
func crossed(corners []flightplan.Limit) bool {
	n := len(corners)
	corner := func(i int) flightplan.Limit { return corners[i%n] }

	for i := range n {
		next := i + 2 //nolint:mnd // after the two corners of this side
		a, b, c := corner(i), corner(i+1), corner(next)

		// Back on the line it came by.
		if turn(a, b, c) == 0 &&
			(a.ArmMM-b.ArmMM)*(c.ArmMM-b.ArmMM)+(a.Kg-b.Kg)*(c.Kg-b.Kg) > 0 {
			return true
		}

		// The last side ends where the first starts.
		for j := next; j < n && (i > 0 || j < n-1); j++ {
			if meet(a, b, corner(j), corner(j+1)) {
				return true
			}
		}
	}

	return false
}

// meet reports whether the line from a to b and that from c to d have a place
// in common.
func meet(a, b, c, d flightplan.Limit) bool {
	if turn(a, b, c)*turn(a, b, d) < 0 && turn(c, d, a)*turn(c, d, b) < 0 {
		return true
	}

	return touches(a, b, c) || touches(a, b, d) || touches(c, d, a) || touches(c, d, b)
}

// touches reports whether c is on the line from a to b.
func touches(a, b, c flightplan.Limit) bool {
	return turn(a, b, c) == 0 &&
		min(a.ArmMM, b.ArmMM) <= c.ArmMM && c.ArmMM <= max(a.ArmMM, b.ArmMM) &&
		min(a.Kg, b.Kg) <= c.Kg && c.Kg <= max(a.Kg, b.Kg)
}

// shownEnvelope is a's envelope for the page, the maximum weight as fine as
// its corners, so that the page can tell whether it is the highest of them.
func shownEnvelope(a *flightplan.Aircraft) *Envelope {
	out := &Envelope{Corners: nil, MaxKg: nil, Lateral: a.Lateral}
	if a.MaxKg > 0 {
		out.MaxKg = new(tenth(a.MaxKg))
	}

	for _, c := range round(a.Limits) {
		out.Corners = append(out.Corners, spot(c).drawn())
	}

	return out
}

// span is from the foremost to the rearmost arm an envelope has at a mass:
// one with a hollow has several.
type span struct{ Fore, Aft float64 }

// beyond is how far an arm is outside a, below 0 for one within it.
func (a span) beyond(armMM float64) float64 { return max(a.Fore-armMM, armMM-a.Aft) }

// spans are e's at a mass, at least one: above its highest and below its
// lowest mass those there. Where its sides are level, as at a step, they are
// those just above and those just below.
func (e *envelope) spans(massKg float64) []span {
	massKg = min(max(massKg, e.LowestKg), e.HighestKg)

	var above, below []float64

	for i, low := range e.Corners {
		high := e.Corners[(i+1)%len(e.Corners)]
		if low.Kg > high.Kg {
			low, high = high, low
		}

		// Only of a side that isn't level, which neither takes.
		arm := low.ArmMM + (high.ArmMM-low.ArmMM)*(massKg-low.Kg)/(high.Kg-low.Kg)

		if low.Kg <= massKg && massKg < high.Kg {
			above = append(above, arm)
		}

		if low.Kg < massKg && massKg <= high.Kg {
			below = append(below, arm)
		}
	}

	// Into the envelope by one side and out of it by the next.
	var out []span

	for _, arms := range [][]float64{above, below} {
		slices.Sort(arms)

		for pair := range slices.Chunk(arms, 2) { //nolint:mnd // pairs
			out = append(out, span{Fore: pair[0], Aft: pair[1]})
		}
	}

	return out
}

// nearest is the one of e's spans that place is in, or else is nearest to:
// at its mass, or at one within edgeKg of it where that has it inside.
func (e *envelope) nearest(place spot) span {
	closest := func(kg float64) span {
		return slices.MinFunc(e.spans(kg), func(a, b span) int {
			return cmp.Compare(a.beyond(place.ArmMM), b.beyond(place.ArmMM))
		})
	}

	here := closest(place.Kg)
	if here.beyond(place.ArmMM) <= edgeMM {
		return here
	}

	for _, kg := range []float64{place.Kg - edgeKg, place.Kg + edgeKg} {
		if near := closest(kg); near.beyond(place.ArmMM) <= edgeMM {
			return near
		}
	}

	return here
}

// past is how far a place is beyond a side of an envelope, in mm or kg, below
// 0 within it. Shown is that of the numbers as shown, and above 0 only for a
// place outside, not for one on the edge.
type past struct {
	By    float64
	Shown int
}

// standing is how far a place is beyond each side of an envelope.
type standing [sides]past

// stand is how place stands to e.
func (e *envelope) stand(place spot) standing {
	near := e.nearest(place)

	arm := func(by float64, shown int) past {
		if by > edgeMM {
			return past{By: by, Shown: max(shown, 1)}
		}

		return past{By: by, Shown: min(shown, 0)}
	}
	here := place.shown()

	return standing{
		sideForward: arm(near.Fore-place.ArmMM, whole(near.Fore)-here.MM),
		sideAft:     arm(place.ArmMM-near.Aft, here.MM-whole(near.Aft)),
		// As the weights tell it, see Weight.
		sideHeavy: past{By: place.Kg - e.MostKg, Shown: here.Kg - whole(e.MostKg)},
		sideLight: past{By: e.LowestKg - place.Kg, Shown: whole(e.LowestKg) - here.Kg},
	}
}

// along are the amounts of fuel burned to look at from start to end, both
// among them, in their order: near enough to each other for nothing of e to
// be passed unseen, see wayParts, and also where it has a corner, or a tank
// is empty. A corner is looked at from both sides, too, as at its own mass
// the widest that it is there counts, also of a level side.
func (e *envelope) along(l *loading, start, end float64) []float64 {
	stops, sum := []float64{start, end}, -l.TaxiedKg

	for _, c := range e.Corners {
		at := l.Kg - c.Kg
		stops = append(stops, at-besideKg, at, at+besideKg)
	}

	for _, t := range l.Tanks {
		sum += t.Kg
		stops = append(stops, sum)
	}

	stops = slices.DeleteFunc(stops, func(kg float64) bool { return kg < start || kg > end })
	slices.Sort(stops)
	stops = slices.Compact(stops)

	out := []float64{start}

	for i, stop := range stops[1:] {
		for part := 1; part < wayParts; part++ {
			out = append(out, stops[i]+(stop-stops[i])*float64(part)/wayParts)
		}

		out = append(out, stop)
	}

	return out
}

// breach is a limit a way goes beyond: from how many kg of fuel burned on,
// and by how much at most, as shown.
type breach struct {
	Side   int
	FromKg float64
	By     int
	// Tanks is whether it depends on which tank is emptied first, see
	// Breach.
	Tanks bool
}

// broken are the sides of e that a flight goes beyond with its tanks emptied
// in each of orders, each side once, while its fuel is burned from one amount
// to another, and whether it is beyond one in every order.
//
// Then those of the first order, which is shown, are as that has them. Any
// other is told by the order that is the worst for it: from where the first
// goes beyond it, by as much as any does.
func (e *envelope) broken(orders []loading, start, end float64) ([]breach, bool) {
	each := make([][]breach, len(orders))
	for i := range orders {
		each[i] = e.breaches(&orders[i], start, end)
	}

	var out []breach

	always := !slices.ContainsFunc(each, func(one []breach) bool { return len(one) == 0 })
	if always {
		out, each = each[0], each[1:]
	}

	for _, one := range slices.Concat(each...) {
		one.Tanks = true

		switch i := slices.IndexFunc(out, func(b breach) bool { return b.Side == one.Side }); {
		case i < 0:
			out = append(out, one)
		case out[i].Tanks:
			out[i].FromKg, out[i].By = min(out[i].FromKg, one.FromKg), max(out[i].By, one.By)
		}
	}

	return out, always
}

// breaches are the sides of e that l goes beyond while its fuel is burned
// from one amount to another, each from where it passes it, not from where it
// is no longer on the edge.
func (e *envelope) breaches(l *loading, start, end float64) []breach {
	var (
		out    []breach
		within [sides]float64
	)

	for side := range within {
		within[side] = start
	}

	for _, burned := range e.along(l, start, end) {
		for side, one := range e.stand(l.after(burned)) {
			switch i := slices.IndexFunc(out, func(b breach) bool { return b.Side == side }); {
			case one.Shown > 0 && i >= 0:
				out[i].By = max(out[i].By, one.Shown)
			case one.Shown > 0:
				passed := farthest(within[side], burned, func(kg float64) bool {
					return e.stand(l.after(kg))[side].By <= 0
				})
				out = append(out, breach{Side: side, FromKg: passed, By: one.Shown, Tanks: false})
			case one.By <= 0:
				within[side] = burned
			}
		}
	}

	return out
}

// halvings are enough to find a mass to far less than a gram.
const halvings = 40

// farthest is the mass nearest to goal, on the way there, that ok holds for,
// as it holds for all before it: from itself where it holds for no other.
func farthest(from, goal float64, ok func(kg float64) bool) float64 {
	if ok(goal) {
		return goal
	}

	for range halvings {
		middle := (from + goal) / 2 //nolint:mnd // the half
		if ok(middle) {
			from = middle
		} else {
			goal = middle
		}
	}

	return from
}

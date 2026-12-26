package webplan

import (
	"slices"
	"strings"

	"github.com/saschagrunert/skydemon-connect/internal/flightplan"
	"github.com/saschagrunert/skydemon-connect/internal/route"
	"github.com/saschagrunert/skydemon-connect/internal/simbrief"
)

// loadsOf are the people, the baggage and the fuel c has on the route r, a
// load for each place of c, in its order, then those of r c has no place of
// the name for, and whose fuel it is, and which of r's loads another
// aircraft has too few places for. Without an aircraft they are r's.
//
// A route with 0 for all its fuel, or all its people and baggage, plans
// none of it, as SkyDemon saves one whose weight and balance nobody filled
// in: it has what SkyDemon puts into the aircraft for a new route, see
// usualFuel. So does another aircraft than r's have its own fuel, with r's
// people and baggage.
func loadsOf(r *planned, c *craft) ([]route.Load, FuelFrom, crowd) {
	if c == nil {
		return slices.Clone(r.Route.Loads), FuelFromRoute, crowd{}
	}

	a := c.Plane
	own := same(c, r.Craft)

	var (
		out  []route.Load
		over crowd
	)

	if own {
		out = placed(r.Route.Loads, a)
	} else {
		out, over = seated(r.Route.Loads, a)
	}

	if !r.has(false) {
		for i, d := range a.Defaults {
			if !d.Fuel {
				out[i].Amount = d.Amount
			}
		}
	}

	if own && r.has(true) {
		return out, FuelFromRoute, over
	}

	fuel, from := usualFuel(a)

	for i, d := range a.Defaults {
		if d.Fuel {
			out[i].Amount = fuel[i]
		}
	}

	return out, from, over
}

// has reports whether r plans any fuel, or any people or baggage.
func (r *planned) has(fuel bool) bool {
	return slices.ContainsFunc(r.Route.Loads, func(l route.Load) bool {
		return l.Fuel == fuel && l.Amount > 0
	})
}

// isPayload reports whether l is people or baggage, and some.
func isPayload(l route.Load) bool { return !l.Fuel && l.Amount > 0 }

// usualFuel is what is in each place of a for a new route, its tanks'
// default values, else what they hold.
func usualFuel(a *flightplan.Aircraft) ([]float64, FuelFrom) {
	usual := make([]float64, len(a.Defaults))
	total := 0.0

	for i, d := range a.Defaults {
		if d.Fuel {
			usual[i] = d.Amount
			total += d.Amount
		}
	}

	if total > 0 {
		return usual, FuelFromUsual
	}

	return a.Capacities, FuelFromFull
}

// emptied are the places of a, with nothing on them.
func emptied(a *flightplan.Aircraft) []route.Load {
	out := slices.Clone(a.Defaults)
	for i := range out {
		out[i].Amount = 0
	}

	return out
}

// placed are loads of a's own by its places. Two of one name are taken in
// their order.
func placed(loads []route.Load, a *flightplan.Aircraft) []route.Load {
	out := emptied(a)
	taken := make([]bool, len(out))

	for _, l := range loads {
		i := 0
		for i < len(taken) &&
			(taken[i] || a.Defaults[i].Name != l.Name || a.Defaults[i].Fuel != l.Fuel) {
			i++
		}

		if i < len(taken) {
			out[i].Amount, taken[i] = l.Amount, true
		} else {
			out = append(out, l)
		}
	}

	return out
}

// seat is a place of an aircraft for people or baggage: of what kind it is,
// see simbrief.SeatKind, and how many loads are on it.
type seat struct {
	Name, Kind string
	Fuel       bool
	Taken      int
}

// crowd are the loads of a route that another aircraft has no place for, by
// their names, and the place their weight is counted on, none for loads
// that all have one. Guessed are the names of those on a place that may well
// be for something else, see guessed: that does for their weight, but not for
// a balance.
type crowd struct {
	Names   []string
	On      string
	Guessed []string
}

// How well a seat takes a load of another aircraft, the lowest first: a
// person goes to the same seat, one of the kind, any free one, one more in a
// row, and only then to a place that doesn't say what it is for, and baggage
// likewise to places for it.
const (
	fitsName = iota
	fitsKind
	fitsFree
	fitsMore
	fitsPlace
	fitsNot
)

// guessed reports whether a place that takes a load of the kind so well may
// well be for something else: one that doesn't say what it is for, or one of
// another name than a load that doesn't.
func guessed(fit int, kind string) bool {
	return fit == fitsPlace || fit > fitsName && kind == ""
}

// seated are the people and the baggage of loads, another aircraft's, on
// the places of a. Those there are too few places for are on its last seat,
// where the app's import has them too, see simbrief.Loads. In an aircraft
// without any place each keeps it by its name: its weight counts.
func seated(loads []route.Load, a *flightplan.Aircraft) ([]route.Load, crowd) {
	out := emptied(a)
	wants, kinds := simbrief.SeatKinds(loads), simbrief.SeatKinds(out)
	seats := make([]seat, len(out))

	for i, l := range out {
		seats[i] = seat{Name: l.Name, Kind: kinds[i], Fuel: l.Fuel, Taken: 0}
	}

	var (
		left []int
		over crowd
	)

	for i := range loads {
		if isPayload(loads[i]) {
			left = append(left, i)
		}
	}

	for fit := range fitsNot {
		var none []int

		for _, who := range left {
			place := slices.IndexFunc(seats, func(s seat) bool {
				return s.takes(loads[who].Name, wants[who]) <= fit
			})
			if place < 0 {
				none = append(none, who)

				continue
			}

			out[place].Amount += loads[who].Amount
			seats[place].Taken++

			if guessed(fit, wants[who]) {
				over.Guessed = append(over.Guessed, loads[who].Name)
			}
		}

		left = none
	}

	last := lastSeat(seats)

	for _, who := range left {
		if last < 0 {
			out = append(out, loads[who])

			continue
		}

		out[last].Amount += loads[who].Amount
		over.Names, over.On = append(over.Names, loads[who].Name), out[last].Name
	}

	return out, over
}

// takes is how well s takes one more load, of the name and the kind, see
// fitsName.
func (s *seat) takes(name, kind string) int {
	switch free := s.Taken == 0; {
	case s.Fuel, s.hold() != (kind == simbrief.KindBaggage), s.full():
		return fitsNot
	case free && s.Name == name:
		return fitsName
	case s.Kind == "":
		return fitsPlace
	case s.alike(kind) && (free || !s.hold()):
		return fitsKind
	case free:
		return fitsFree
	}

	return fitsMore
}

// hold reports whether s is for baggage, of which it takes any number, and
// full whether everybody it seats is on it.
func (s *seat) hold() bool { return s.Kind == simbrief.KindBaggage }

func (s *seat) full() bool { return !s.hold() && s.Taken >= simbrief.Seats(s.Name) }

// alike reports whether s is of the kind: the pilot's is also the front row,
// and a seat on one side behind also the row there.
func (s *seat) alike(kind string) bool {
	return kind != "" && (strings.HasPrefix(kind, s.Kind) || strings.HasPrefix(s.Kind, kind)) ||
		kind == simbrief.KindPilot && simbrief.SeatRow(s.Name, false) == simbrief.RowFront
}

// lastSeat is the last of seats that is one for people, else the first of
// the places there are, -1 without any.
func lastSeat(seats []seat) int {
	last := -1

	for i := range seats {
		switch s := &seats[i]; {
		case s.Fuel:
		case last < 0, s.Kind != "" && s.Kind != simbrief.KindBaggage:
			last = i
		}
	}

	return last
}

// fuel is what is in the tanks of k's aircraft at the start and what of it
// can be used, in the unit SkyDemon saves its fuel in. What can't be is that
// of all tanks, also of one that is empty, as in the EFB app and as a
// SimBrief plan's fuel is put into them.
func (k *pick) fuel() (float64, float64) {
	tanks := 0.0

	for _, l := range k.Loads {
		if l.Fuel {
			tanks += l.Amount
		}
	}

	tanks -= k.Burned

	return tanks, max(tanks-k.Craft.Plane.FuelUnusable, 0)
}

// goingOn is k without refuelling: with the tanks as first, an earlier flight
// of the same aircraft, had them, of which so much usable fuel is left. Which
// tank holds that is told as for a single flight, see sums.balance: by all
// that was burned of them, not only by k.
func (k *pick) goingOn(first *pick, usable float64) *pick {
	loads := make([]route.Load, 0, len(k.Loads))

	for _, one := range []struct {
		Loads []route.Load
		Fuel  bool
	}{{k.Loads, false}, {first.Loads, true}} {
		for _, l := range one.Loads {
			if l.Fuel == one.Fuel {
				loads = append(loads, l)
			}
		}
	}

	out := *k
	out.Loads, out.Burned = placed(loads, k.Craft.Plane), 0

	_, filled := out.fuel()
	out.Burned = max(filled-usable, 0)

	return &out
}

// taxi is what k's aircraft burns until the takeoff, as fuel has it.
func (k *pick) taxi() float64 { return k.Craft.Plane.Flown.TaxiFuel }

// fueled reports whether it is known what is in the tanks of k's aircraft:
// where the route plans none they are taken as full, which says nothing of
// tanks SkyDemon doesn't know the capacity of.
func (k *pick) fueled() bool {
	tanks, _ := k.fuel()

	return tanks > 0 || k.FuelFrom != FuelFromFull
}

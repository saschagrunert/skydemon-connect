package webplan

import (
	"slices"

	"github.com/saschagrunert/skydemon-connect/internal/flightplan"
	"github.com/saschagrunert/skydemon-connect/internal/route"
)

// maxPowers is how many cruise profiles are compared.
const maxPowers = 6

// cruises reports whether a flight can be planned with c: it has a speed
// and a burn at each of its levels.
func cruises(c *flightplan.CruiseProfile) bool {
	return len(c.Entries) > 0 &&
		!slices.ContainsFunc(c.Entries, func(e route.CruiseEntry) bool {
			return e.Kt < leastKt || e.Burn < leastBurn
		})
}

// flies reports whether a has a cruise to plan with, see Aircraft.Flies.
func flies(a *flightplan.Aircraft) bool { return cruiseOf(a, "") != nil }

// cruiseOf is a's cruise profile of the name, or its first where that is
// none to plan with, nil without any.
func cruiseOf(a *flightplan.Aircraft, name string) *flightplan.CruiseProfile {
	all := profiles(a)

	i := slices.IndexFunc(all, func(c *flightplan.CruiseProfile) bool { return c.Name == name })
	if i >= 0 {
		return all[i]
	}

	if len(all) > 0 {
		return all[0]
	}

	return nil
}

// profiles are a's cruise profiles to plan with, each name once, as they
// are picked by it: so one without a name only where there is no other.
func profiles(a *flightplan.Aircraft) []*flightplan.CruiseProfile {
	var out []*flightplan.CruiseProfile

	for i := range a.Cruise {
		c := &a.Cruise[i]

		if cruises(c) && !slices.ContainsFunc(out, func(o *flightplan.CruiseProfile) bool {
			return o.Name == c.Name
		}) {
			out = append(out, c)
		}
	}

	if len(out) > 1 {
		out = slices.DeleteFunc(out, func(c *flightplan.CruiseProfile) bool { return c.Name == "" })
	}

	return out
}

// powers are the cruise profiles of c to compare for f, in the aircraft's
// order, and which of them is the planned one: the one planned with its
// neighbours, two before and three after it, where there are more than
// maxPowers. None for an aircraft without.
func powers(f *flight, c *craft) ([]*flightplan.CruiseProfile, int) {
	all := profiles(c.Plane)
	if len(all) == 0 {
		return nil, 0
	}

	at := plannedPower(f, c, all)
	from := min(max(at-(maxPowers-1)/2, 0), max(len(all)-maxPowers, 0))

	return all[from:min(from+maxPowers, len(all))], at - from
}

// plannedPower is which of all, the profiles of c, f is planned with: the
// one of the name the route has, else of that taken for it. Another aircraft
// without them has the one at its place, as far from its first as from its
// last, the middle one of three for the middle one of five, and the middle
// one where the flight's own has none to tell a place by.
func plannedPower(f *flight, c *craft, all []*flightplan.CruiseProfile) int {
	named := func(name string) func(*flightplan.CruiseProfile) bool {
		return func(o *flightplan.CruiseProfile) bool { return o.Name == name }
	}

	taken := f.Head.Planned.Power
	for _, name := range []string{f.Routes[0].Route.CruiseProfile, taken} {
		if i := slices.IndexFunc(all, named(name)); i >= 0 {
			return i
		}
	}

	var theirs []*flightplan.CruiseProfile

	if f.Head.Known {
		if same(c, f.Crafts[0]) {
			return 0
		}

		theirs = profiles(f.Crafts[0].Plane)
	}

	last := len(theirs) - 1

	index := max(slices.IndexFunc(theirs, named(taken)), 0)
	if last <= 0 {
		// Its only one is as good as any: the middle one.
		index, last = 1, 2
	}

	// The nearest one, the lower of two as near.
	return (2*index*(len(all)-1) + last - 1) / (2 * last) //nolint:mnd // the half
}

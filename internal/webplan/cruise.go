package webplan

import (
	"slices"
	"strings"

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

// cruiseOf is a's cruise profile of the name, see indexOf, or its first where
// that is none to plan with, nil without any.
func cruiseOf(a *flightplan.Aircraft, name string) *flightplan.CruiseProfile {
	all := profiles(a)
	if len(all) == 0 {
		return nil
	}

	return all[max(indexOf(all, name), 0)]
}

// indexOf is which of all, cruise profiles, the name is of, else its
// percentage, as a pilot may write "75%" in one place and "75 % power" in
// another: -1 for none.
func indexOf(all []*flightplan.CruiseProfile, name string) int {
	i := slices.IndexFunc(all, func(c *flightplan.CruiseProfile) bool { return c.Name == name })

	percent := percentOf(name)
	if i >= 0 || percent == "" {
		return i
	}

	return slices.IndexFunc(all, func(c *flightplan.CruiseProfile) bool {
		return percentOf(c.Name) == percent
	})
}

// percentOf is the percentage in the name of a cruise profile, e.g. "75" of
// "75 % power" and "62.5" of "62.5%", "" without one.
func percentOf(name string) string {
	before, _, ok := strings.Cut(name, "%")
	if !ok {
		return ""
	}

	before = strings.TrimRight(before, " \u00a0")

	return before[len(strings.TrimRight(before, "0123456789.,")):]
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
// one the route names, else that taken for it, see indexOf. Another aircraft
// without them has the one at its place, as far from its first as from its
// last, the middle one of three for the middle one of five, and the middle
// one where the flight's own has none to tell a place by.
func plannedPower(f *flight, c *craft, all []*flightplan.CruiseProfile) int {
	taken := f.Head.Planned.Power
	for _, name := range []string{f.Routes[0].Route.CruiseProfile, taken} {
		if i := indexOf(all, name); i >= 0 {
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

	index := max(indexOf(theirs, taken), 0)
	if last <= 0 {
		// Its only one is as good as any: the middle one.
		index, last = 1, 2
	}

	// The nearest one, the lower of two as near.
	return (2*index*(len(all)-1) + last - 1) / (2 * last) //nolint:mnd // the half
}

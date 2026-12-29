package webplan

import (
	"slices"
	"strings"

	"github.com/saschagrunert/skydemon-connect/internal/distances"
	"github.com/saschagrunert/skydemon-connect/internal/flightplan"
	"github.com/saschagrunert/skydemon-connect/internal/route"
	"github.com/saschagrunert/skydemon-connect/internal/simbrief"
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

// gapped are a's cruise profiles that profiles leaves out, each name once, as
// an altitude of theirs has no speed or no burn.
func gapped(a *flightplan.Aircraft) []*flightplan.CruiseProfile {
	names := map[string]bool{"": true}
	for _, c := range profiles(a) {
		names[c.Name] = true
	}

	var out []*flightplan.CruiseProfile

	for i := range a.Cruise {
		if c := &a.Cruise[i]; !names[c.Name] {
			names[c.Name] = true

			out = append(out, c)
		}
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
	near, from := around(all, at)

	return near, at - from
}

// around are the maxPowers of all, cruise profiles, to look at first where
// the one at the index is flown, and the index of the first of them.
func around(all []*flightplan.CruiseProfile, at int) ([]*flightplan.CruiseProfile, int) {
	from := min(max(at-(maxPowers-1)/2, 0), max(len(all)-maxPowers, 0))

	return all[from:min(from+maxPowers, len(all))], from
}

// plannedPower is which of all, the profiles of c, f is planned with: the
// one the route names, else that taken for it, see indexOf. Another aircraft
// without them has the one at its place, as far from its first as from its
// last, the middle one of three for the middle one of five, and the middle
// one where the flight's own has none to tell a place by, see placeIn.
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

	return placeIn(all, theirs, max(indexOf(theirs, taken), 0))
}

// matching is which of all, an aircraft's cruise profiles, goes with the
// index-th of theirs, another one's: that of its name or its percentage, see
// indexOf, else the one at its place.
func matching(all, theirs []*flightplan.CruiseProfile, index int) int {
	if i := indexOf(all, theirs[index].Name); i >= 0 {
		return i
	}

	return placeIn(all, theirs, index)
}

// placeIn is which of all is at the place of the index-th of theirs, see
// atPlace, from the other end where one has the slowest first and the other
// the fastest: the slowest goes with the slowest.
func placeIn(all, theirs []*flightplan.CruiseProfile, index int) int {
	if slowsDown(all) != slowsDown(theirs) {
		index = len(theirs) - 1 - index
	}

	return atPlace(len(all), len(theirs), index)
}

// slowsDown reports whether all, cruise profiles, have the fastest first:
// SkyDemon has them in the order the pilot put them in. It is told at sea
// level, whatever the altitude shown, as a high power that ends low may be
// the slowest one far above.
func slowsDown(all []*flightplan.CruiseProfile) bool {
	if len(all) == 0 {
		return false
	}

	first, _ := all[0].TrueAirspeedAt(0)
	last, _ := all[len(all)-1].TrueAirspeedAt(0)

	return last < first
}

// atPlace is which of so many cruise profiles is at the place of the index-th
// of theirs, as far from the first as from the last: the middle one where
// they are one or none, as that is as good as any.
func atPlace(count, theirs, index int) int {
	last := theirs - 1
	if last <= 0 {
		index, last = 1, 2
	}

	// The nearest one, the lower of two as near.
	return (2*index*(count-1) + last - 1) / (2 * last) //nolint:mnd // the half
}

// valid reports whether m is a power of an aircraft.
func (m *MyPower) valid() bool { return m.Name+m.Registration != "" && m.Power != "" }

// pickedLast is the cruise profile that powers, the pilot's own, have for a,
// as simbrief.PickCruise takes it: none without.
func pickedLast(powers []MyPower, a *flightplan.Aircraft) simbrief.RouteCruise {
	for _, one := range powers {
		if (distances.OwnOf{Name: one.Name, Registration: one.Registration}).
			Is(a.Name, a.Registration) {
			return simbrief.RouteCruise{Profile: one.Power, File: "", ByHand: true}
		}
	}

	return simbrief.RouteCruise{}
}

// pickCruise notes the cruise profile of a in p, see simbrief.PickCruise, and
// says why: the one the pilot picked last for it counts first. The second is
// whether p's own figures would have led to another one.
func pickCruise(p *simbrief.Plan, a *flightplan.Aircraft, powers []MyPower) (string, bool) {
	plain := *p
	simbrief.PickCruise(&plain, a, simbrief.RouteCruise{})
	text := simbrief.PickCruise(p, a, pickedLast(powers, a))

	return text, p.Cruise.Profile != plain.Cruise.Profile
}

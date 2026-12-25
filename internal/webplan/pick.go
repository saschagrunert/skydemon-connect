package webplan

import (
	"slices"
	"strconv"

	"github.com/saschagrunert/skydemon-connect/internal/flightplan"
	"github.com/saschagrunert/skydemon-connect/internal/route"
)

// pickOf is what want picks of the flight of the ID, each one it doesn't
// have taken as planned: an altitude not among the choices of the route and
// aircraft picked, or a power another aircraft has no profile of the name
// of, which is then the one planned for its place among its profiles. An
// altitude the route has on all its legs is the planned one. Another
// aircraft than the route's gets the route's people and baggage and its own
// usual fuel. A flight whose own aircraft isn't here, or has no cruise, has
// no Cruise until another one is picked. It is in the air air, see aloft.
func (p *Planner) pickOf(id string, want Picks, air *Air) (*pick, error) {
	f, err := p.flightOf(id)
	if err != nil {
		return nil, err
	}

	in, err := p.aloft(f, air)
	if err != nil {
		return nil, err
	}

	return f.pick(want).in(in), nil
}

// in is k in the air a, nil for still air.
func (k *pick) in(a *aloft) *pick {
	k.Air = a

	return k
}

// pick is what want picks of f, see pickOf, in still air.
func (f *flight) pick(want Picks) *pick {
	picked := &pick{
		Flight:   f,
		Taken:    f.Head.Planned,
		Changed:  nil,
		Route:    f.Routes[0],
		Craft:    nil,
		Cruise:   nil,
		LevelFt:  0,
		Loads:    nil,
		FuelFrom: FuelFromRoute,
		Air:      nil,
	}

	for _, r := range f.Routes {
		if r.Head.ID == want.Route {
			picked.Route = r
		}
	}

	picked.Taken.Route = picked.Route.Head.ID
	picked.Craft = picked.Route.Craft

	picked.fly(want)

	picked.Taken.Altitude = AltitudePlanned

	for _, ft := range plainLevels(f, picked.Craft) {
		if id := strconv.Itoa(ft); id == want.Altitude && !evenAt(f, picked.Route, ft) {
			picked.Taken.Altitude, picked.LevelFt = id, ft
		}
	}

	picked.Loads, picked.FuelFrom, picked.Crowd = loadsOf(picked.Route, picked.Craft)

	for _, one := range []struct {
		question       Question
		taken, planned string
	}{
		{QuestionAltitude, picked.Taken.Altitude, AltitudePlanned},
		{QuestionPower, picked.Taken.Power, f.Head.Planned.Power},
		{QuestionRoute, picked.Taken.Route, f.Head.Planned.Route},
		{QuestionAircraft, picked.Taken.Aircraft, f.Head.Planned.Aircraft},
	} {
		if one.taken != one.planned {
			picked.Changed = append(picked.Changed, one.question)
		}
	}

	return picked
}

// fly takes the aircraft and the power want picks: none where the flight's
// own aircraft doesn't fly and want has no other.
func (k *pick) fly(want Picks) {
	all := flyable(k.Flight)
	i := slices.IndexFunc(all, func(c *craft) bool { return c.Head.ID == want.Aircraft })

	switch {
	case i >= 0:
	case k.Flight.Head.Known:
		i = 0
	default:
		return
	}

	k.Craft = all[i]
	list, planned := powers(k.Flight, k.Craft)
	k.Cruise = list[planned]

	for _, c := range list {
		if want.Power != "" && c.Name == want.Power {
			k.Cruise = c
		}
	}

	k.Taken.Aircraft, k.Taken.Power = k.Craft.Head.ID, k.Cruise.Name
}

// flyable are the aircraft to compare for f, the planned one first where
// that flies: those that do and whose fuel can be told in f's unit. One
// measured by mass, of a fuel of no known density, can't be told in litres.
func flyable(f *flight) []*craft {
	var out []*craft

	for i, c := range f.Crafts {
		if i == 0 && f.Head.Known ||
			flies(c.Plane) && unitsPerSaved(c.Plane, f.Head.FuelUnit) > 0 {
			out = append(out, c)
		}
	}

	return out
}

// ownCraft reports whether k flies the aircraft its route is planned with,
// see same, or none.
func (k *pick) ownCraft() bool { return same(k.Craft, k.Route.Craft) }

// otherCraft reports whether k's aircraft isn't the one its route has, so
// that a file made of it needs k's aircraft, with its loads.
func (k *pick) otherCraft() bool {
	return k.Craft != nil && (k.Route.Craft == nil || k.Craft.Head.ID != k.Route.Craft.Head.ID)
}

// levels are the altitudes of the legs as picked, in ft, and what each is
// shown in.
func (k *pick) levels() ([]int, []LevelUnit) {
	if k.LevelFt == 0 {
		return legLevels(k.Flight, k.Route)
	}

	legs := len(k.Route.Route.Points) - 1

	return slices.Repeat([]int{k.LevelFt}, legs),
		slices.Repeat([]LevelUnit{pickedUnit(k.Flight, k.LevelFt)}, legs)
}

// asRoute is the route as picked, as flightplan would read it from the file
// handed over: the picked route with the altitude, the cruise profile, the
// aircraft and its loads, the parts that aren't picked as in the route. The
// alternates are the route's, whose altitudes planned.alternates changes.
func (k *pick) asRoute() *flightplan.Route {
	out := *k.Route.Route
	out.Points = slices.Clone(out.Points)
	out.Loads = slices.Clone(out.Loads)

	if k.LevelFt != 0 {
		k.atLevel(&out)
	}

	if k.otherCraft() {
		k.withCraft(&out)
	}

	if k.Cruise == nil {
		return &out
	}

	// A name the aircraft doesn't have stays, where it is flown by what
	// that is taken as.
	if k.otherCraft() || cruiseOf(k.Craft.Plane, out.CruiseProfile).Name != k.Cruise.Name {
		out.CruiseProfile = k.Cruise.Name
	}

	out.Performance = &flightplan.Performance{
		Performance: k.performance(), CruiseMissing: out.CruiseProfile != k.Cruise.Name,
	}

	return &out
}

// atLevel puts r at k's altitude, all the way, so with no change on it.
func (k *pick) atLevel(r *flightplan.Route) {
	atFlightLevel := pickedUnit(k.Flight, k.LevelFt) == LevelFlightLevel

	r.LevelFt, r.FlightLevel = k.LevelFt, atFlightLevel

	for i := range r.Points[1:] {
		p := &r.Points[i+1]
		p.LevelFt, p.FlightLevel, p.LevelAtEnd = k.LevelFt, atFlightLevel, false
	}
}

// withCraft puts k's aircraft into r, with its loads: what a hand-over is
// made of.
func (k *pick) withCraft(r *flightplan.Route) {
	a := k.Craft.Plane

	r.Aircraft, r.Equipment, r.Loads = a.Aircraft, a.Equipment, slices.Clone(k.Loads)
	r.FuelMass, r.FuelUnitKnown, r.FuelShown = a.FuelMass, a.FuelUnitKnown, a.FuelShown
	r.Profile = &route.Profile{
		EmptyKg: a.EmptyKg, MaxKg: a.MaxKg,
		FuelUnusable: a.FuelUnusable, FuelKgPerL: a.FuelKgPerL,
	}
	r.AircraftReferred, r.AircraftFile, r.AircraftErr = false, "", nil
}

// performance is what k's aircraft does with its cruise profile put in.
func (k *pick) performance() route.Performance {
	out := k.Craft.Plane.Flown
	out.Cruise, out.TrueAirspeed = k.Cruise.Name, k.Cruise.TrueAirspeed
	out.Entries = k.Cruise.Entries

	return out
}

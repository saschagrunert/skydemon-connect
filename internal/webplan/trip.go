package webplan

import "slices"

// trip answers trip: its flights one after the other without refuelling.
// Each aircraft starts its first of them with the fuel that has. They are in
// the wind only where all of them are, as two airs don't add up.
func (p *Planner) trip(arg TripArg) (TripTotals, error) {
	index := slices.IndexFunc(p.trips, func(j journey) bool { return j.Head.ID == arg.Trip })
	if index < 0 {
		return TripTotals{}, problem(ProblemGone, "trip "+arg.Trip)
	}

	stops := p.trips[index].Stops
	all, airs := make([]*sums, 0, len(stops)), p.airsOf(stops, arg.Air)

	for i, one := range stops {
		s, err := sumsOf(one.pick(arg.Picks[one.Flight.Head.ID]).in(airs[i]))
		if err != nil {
			return TripTotals{}, err
		}

		all = append(all, s)
	}

	out := tripOf(arg.Trip, all)
	out.Wind = airs[0] != nil

	if out.Minutes != nil {
		out.Cost = p.costOfAll(all)
	}

	return out, nil
}

// airsOf is the air of each of stops, by its flight's ID: still air for all
// where one has none, or its forecast isn't here any more.
func (p *Planner) airsOf(stops []stop, by map[string]Air) []*aloft {
	out := make([]*aloft, len(stops))

	for i, one := range stops {
		air, ok := by[one.Flight.Head.ID]
		if !ok {
			return make([]*aloft, len(stops))
		}

		in, err := p.aloft(one.Flight, &air)
		if err != nil {
			return make([]*aloft, len(stops))
		}

		out[i] = in
	}

	return out
}

// pick is what want picks of the flight s. What is as the flight is planned
// is as the route is that the trip has it by: a file may fly the same way
// twice, by two routes.
func (s *stop) pick(want Picks) *pick {
	usual := s.Flight.Head.Planned

	for _, one := range []struct {
		want  *string
		usual string
	}{
		{&want.Power, usual.Power},
		{&want.Route, usual.Route},
		{&want.Aircraft, usual.Aircraft},
	} {
		if *one.want == one.usual {
			*one.want = ""
		}
	}

	return s.Flight.by(s.Route).pick(want)
}

// tripOf adds up the flights all of the trip.
func tripOf(id string, all []*sums) TripTotals {
	out := TripTotals{Trip: id}
	if len(all) == 0 {
		return out
	}

	out.Unit, out.RuleMin = all[0].Pick.Flight.Head.FuelUnit, all[len(all)-1].ruleMin()
	minutes, burned, taxied, known := 0, 0.0, 0.0, true

	// What each aircraft has left, by the flight it flew first.
	var tanks []*tripTank

	for _, s := range all {
		one := TripFlight{Flight: s.Pick.Flight.Head.ID, Picks: s.Pick.Taken}
		one.Blown = s.Limit != nil && *s.Limit == LimitWind

		switch tank := tankOf(&tanks, s, out.Unit); {
		case tank == nil:
			known = false
		case s.Flown == nil:
			// E.g. in too strong a wind: nobody knows what it leaves for the
			// next one.
			known, tank.fueled = false, false
		default:
			before, id := tank.shown(), one.Flight
			one.weigh(s.goingOn(tank))
			one.After, tank.flown = tank.flown, &id
			taxi, trip := tank.fly(s)
			one.Minutes, one.Taxi, one.Burned, one.Left = &s.Minutes, &taxi, &trip, tank.shown()

			// Its own file's fuel isn't there any more, so its reserves have to
			// come from what is.
			if s.Needed != nil {
				needed := s.needed(taxi, trip, tank.per, before)
				one.Spare, one.Short = needed.Spare, needed.Short
			}

			minutes += s.Minutes
			taxied += taxi
			burned += trip
		}

		out.Flights = append(out.Flights, one)
	}

	if !known {
		return out
	}

	out.Minutes, out.Taxi, out.Burned = &minutes, new(tenth(taxied)), new(tenth(burned))

	if len(tanks) == 1 {
		out.Left, out.LeftMin = tanks[0].shown(), tanks[0].lasts(all[len(all)-1])
	}

	return out
}

// goingOn is s with what t has left of the filling of its first flight, that
// one as it is: for its weight and its balance, all else is as in s. It is nil
// where nobody knows what is left, as after a flight in too strong a wind, and
// where nothing is, as it doesn't get off the ground then.
func (s *sums) goingOn(t *tripTank) *sums {
	switch {
	case s.Pick == t.first:
		return s
	case !t.fueled || t.left <= 0:
		return nil
	}

	usable := t.left / t.per

	out := *s
	out.Pick = s.Pick.goingOn(t.first, usable)
	out.Fueled, out.Usable, out.Weight = true, tenth(usable*s.PerSaved), nil
	out.weigh()
	out.Balance = out.balance()

	return &out
}

// weigh has f tell the weight and the balance of s, if any.
func (f *TripFlight) weigh(s *sums) {
	if s == nil {
		return
	}

	if s.Weight != nil {
		f.TakeoffKg, f.MaxKg = &s.Weight.TakeoffKg, s.Weight.MaxKg
	}

	if s.Balance != nil {
		f.Balance, f.Outside, f.Room = &s.Balance.State, s.Balance.Outside, s.Balance.Room
	}
}

// tripTank is what an aircraft of a trip has left.
type tripTank struct {
	craft *craft
	// first is its first flight, whose filling it is on.
	first *pick
	// flown is the flight it flew last, nil before its first.
	flown *string
	// fueled is whether it is known what it started with, see pick.fueled,
	// and what all its flights burned, left is in the trip's unit, and per
	// how many of that SkyDemon's is.
	fueled    bool
	left, per float64
}

// fly takes the fuel of s off t, what taxiing takes and what is burned after
// it: each flight taxies.
func (t *tripTank) fly(s *sums) (float64, float64) {
	taxi, trip := tenth(s.Pick.taxi()*t.per), tenth(fine(s.Flown.end().Fuel*t.per))
	t.left = tenth(t.left - taxi - trip)

	return taxi, trip
}

// shown is what t has left, nil where that isn't known, and lasts how many
// minutes it lasts at the burn of s, the last flight.
func (t *tripTank) shown() *float64 {
	if !t.fueled {
		return nil
	}

	return new(t.left)
}

func (t *tripTank) lasts(s *sums) *int {
	if !t.fueled {
		return nil
	}

	return new(lasting(t.left, t.left, s.Burn/s.PerSaved*t.per))
}

// tankOf is the tank of s's aircraft among tanks, one more where it isn't
// there yet, nil for an aircraft not known, or whose fuel can't be told in
// unit.
func tankOf(tanks *[]*tripTank, s *sums, unit string) *tripTank {
	c := s.Pick.Craft
	if c == nil {
		return nil
	}

	for _, t := range *tanks {
		if same(t.craft, c) {
			return t
		}
	}

	per := unitsPerSaved(c.Plane, unit)
	if per <= 0 {
		return nil
	}

	_, usable := s.Pick.fuel()
	t := &tripTank{
		craft: c, first: s.Pick, fueled: s.Fueled, left: tenth(usable * per), per: per,
	}
	*tanks = append(*tanks, t)

	return t
}

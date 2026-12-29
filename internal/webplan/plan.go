package webplan

import "time"

// plan answers plan.
func (p *Planner) plan(arg FlightArg) (Plan, error) {
	picked, err := p.pickOf(arg.Flight, arg.Picks, arg.Air)
	if err != nil {
		return Plan{}, err
	}

	s, err := sumsOf(picked)
	if err != nil {
		return Plan{}, err
	}

	figures := p.figuresOf(picked)
	now := time.UnixMilli(arg.Now)
	fields, asks := p.fieldsOf(s, arg.Fields, arg.GoingOnKg, figures, now)
	s.Fields = fields

	out := Plan{
		Flight:  picked.Flight.Head.ID,
		Picks:   picked.Taken,
		Changed: picked.Changed,
		Flown:   p.choiceOf(s),
		Planned: nil,
		Still:   s.still(),
		Points:  p.planPoints(s),
		Fuel:    nil,
		Weight:  s.Weight,
		Balance: s.Balance,
		Fields:  s.Fields,
		Asks:    asks,
		Known:   figures.Known(),
		Rate:    p.rateOf(picked.Craft),
		Notes:   notesOf(s, now),
	}

	rows := []Choice{out.Flown}
	nameRows(rows, []*sums{s}, QuestionAltitude)

	out.Flown = rows[0]
	out.Flown.ID = picked.Taken.Altitude
	out.Flown.Planned = picked.Taken.Altitude == AltitudePlanned

	if s.Flown == nil {
		return out, nil
	}

	planned, err := sumsOf(picked.Flight.pick(Picks{}).in(picked.Air))
	if err != nil {
		return Plan{}, err
	}

	// There is nothing to compare another aircraft with where the flight's
	// own isn't known.
	if planned.Flown != nil {
		out.Planned = planned.totals()
		out.Planned.Cost = p.costOf(planned)
	}

	out.Fuel = s.fuel()

	return out, nil
}

// planPoints are the points of s, for the table of legs. What is left at
// each is the usable fuel at the takeoff less what is burned, both as shown.
func (p *Planner) planPoints(s *sums) []PlanPoint {
	r := s.Pick.Route
	names := p.pointsOf(r)
	out := make([]PlanPoint, len(names))

	for i, name := range names {
		one := PlanPoint{
			ID: name.ID, Coded: name.Coded, Kind: name.Kind, Name: name.Name, Near: "",
			Nameless: false, Leg: nil, Ft: nil, Min: nil, Left: nil,
		}

		if !name.Coded {
			one.Near = p.near(&r.Route.Points[i])
			one.Nameless = p.nameless(&r.Route.Points[i])
		}

		if i > 0 {
			one.Leg = s.legTo(i)
		}

		if s.Flown != nil {
			over := s.Flown.Over[i]
			one.Ft, one.Min = new(whole(over.Ft)), new(minutes(over))

			if s.Fueled {
				one.Left = new(s.leftAt(over))
			}
		}

		out[i] = one
	}

	return out
}

// legTo is the leg to the point i.
func (s *sums) legTo(i int) *Leg {
	point := &s.Pick.Route.Route.Points[i]

	out := &Leg{
		NM:          tenth(s.NM[i] - s.NM[i-1]),
		Track:       trackOf(s.Tracks[i]),
		LevelFt:     s.Levels[i-1],
		FlightLevel: s.Units[i-1] == LevelFlightLevel,
		// One altitude picked for all legs has no change on the way.
		LevelAtEnd: point.LevelAtEnd && s.Pick.LevelFt == 0,
		Minutes:    nil,
		Wind:       nil,
	}

	if s.Flown != nil {
		out.Minutes = new(minutes(s.Flown.Over[i]) - minutes(s.Flown.Over[i-1]))
		out.Wind = s.legWind(i)
	}

	return out
}

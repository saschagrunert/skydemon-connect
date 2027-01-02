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

	figures, now := p.figuresOf(picked), time.UnixMilli(arg.Now)
	terrain, ground := p.terrainOf(s)
	fields, reporter := p.fieldsOf(s, arg.Fields, arg.GoingOnKg, figures, now)
	s.Fields, s.CrossLimitKt = s.withDays(fields, now), figures.CrossLimitKt

	out := Plan{
		Flight:       picked.Flight.Head.ID,
		Picks:        picked.Taken,
		Changed:      picked.Changed,
		Flown:        p.choiceOf(s),
		Still:        s.still(),
		Points:       p.planPoints(s, ground),
		Procedures:   picked.Route.planProcedures(s.Way),
		Weight:       s.Weight,
		Balance:      s.Balance,
		Loading:      s.loading(),
		Fields:       s.Fields,
		Known:        figures.Known(),
		CrossLimitKt: s.CrossLimitKt,
		Minima:       p.minimaOf(picked.Route.Head.Rules),
		Rate:         p.rateOf(picked.Craft),
		Terrain:      terrain,
		Notes:        notesOf(s, now),
	}

	out.OnWay, out.Asks = p.onWay(s, reporter, &out.Minima)

	rows := []Choice{out.Flown}
	nameRows(rows, []*sums{s}, QuestionAltitude)

	out.Flown = rows[0]
	out.Flown.ID, out.Flown.Planned = out.Picks.Altitude, out.Picks.Altitude == AltitudePlanned

	if s.Flown == nil {
		return out, nil
	}

	out.Planned, err = p.asPlanned(picked)
	if err != nil {
		return Plan{}, err
	}

	out.Nearby, err = p.nearby(s, figures, arg.GoingOnKg, reporter, &out.Minima)
	if err != nil {
		return Plan{}, err
	}

	out.Asks, out.Fuel = reporter.Asks, s.fuel()

	return out, nil
}

// asPlanned are the figures of picked's flight as planned, in the same air: nil
// where its own aircraft isn't known, as there is nothing to compare another one
// with then.
func (p *Planner) asPlanned(picked *pick) (*Totals, error) {
	planned, err := sumsOf(picked.Flight.pick(Picks{}).in(picked.Air))
	if err != nil || planned.Flown == nil {
		return nil, err
	}

	out := planned.totals()
	out.Cost = p.costOf(planned)

	return out, nil
}

// planPoints are the points of s, for the table of legs. What is left at
// each is the usable fuel at the takeoff less what is burned, both as shown;
// ground is the highest of each leg, nil for not loaded.
func (p *Planner) planPoints(s *sums, ground []below) []PlanPoint {
	names := p.pointsOf(s.Pick.Route)
	out := make([]PlanPoint, len(names))
	fis := p.fisOf(s)

	for i, name := range names {
		one := PlanPoint{
			ID: name.ID, Coded: name.Coded, Kind: name.Kind, Name: name.Name, Near: "",
			Nameless: false, Procedure: s.procedureAt(i), Extra: s.Way[i].Extra,
			Leg: nil, FieldFt: nil, Ft: nil, Min: nil, Left: nil,
			Radio: []Radio{},
		}

		if !name.Coded {
			one.Near = p.near(&s.Way[i].Point)
			one.Nameless = p.nameless(&s.Way[i].Point)
		}

		if i > 0 {
			one.Leg = s.legTo(i)
			one.Leg.FIS = append(one.Leg.FIS, fis[i]...)

			if ground != nil {
				one.Leg.LeastFt = new(leastAbove(ground[i-1].Ft))
			}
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

	last := len(out) - 1
	out[0].Radio = p.radioOf(&s.Way[0], &names[0], false)
	out[last].Radio = p.radioOf(&s.Way[last], &names[last], true)

	head := &s.Pick.Flight.Head
	out[0].FieldFt, out[last].FieldFt = head.From.ElevationFt, head.To.ElevationFt

	return out
}

// procedureAt is the SID or the STAR on whose way the leg to the point i is, nil
// for neither.
func (s *sums) procedureAt(i int) *string {
	if s.Way[i].Procedure == "" {
		return nil
	}

	return &s.Way[i].Procedure
}

// legTo is the leg to the point i.
func (s *sums) legTo(i int) *Leg {
	out := &Leg{
		NM:          tenth(s.NM[i] - s.NM[i-1]),
		Track:       trackOf(s.Tracks[i]),
		LevelFt:     s.Levels[i-1],
		FlightLevel: s.Units[i-1] == LevelFlightLevel,
		// One altitude picked for all legs has no change on the way.
		LevelAtEnd: s.Way[i].LevelAtEnd && s.Pick.LevelFt == 0,
		HeightFt:   s.Heights[i-1],
		LeastFt:    nil,
		Minutes:    nil,
		Wind:       nil,
		FIS:        []LegFIS{},
	}

	if s.Flown != nil {
		out.Minutes = new(minutes(s.Flown.Over[i]) - minutes(s.Flown.Over[i-1]))
		out.Wind = s.legWind(i)
	}

	return out
}

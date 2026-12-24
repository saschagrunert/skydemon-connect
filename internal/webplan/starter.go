package webplan

import (
	"cmp"
	"strconv"

	"github.com/saschagrunert/skydemon-connect/internal/aircraft"
	"github.com/saschagrunert/skydemon-connect/internal/flightplan"
	"github.com/saschagrunert/skydemon-connect/internal/simbrief"
)

// starterFuel is a placeholder: SkyDemon has no aircraft without a kind of
// fuel, and it matters little here, as the fuel is in kg.
const starterFuel = "AvGas100LL"

// starter answers starter: an aircraft with what the SimBrief plan tells of
// it, and nothing made up. SimBrief gives its fuel by mass, so SkyDemon
// measures the starter's by mass too, and no density has to be guessed.
func (p *Planner) starter(arg FileArg) (Starter, []byte, error) {
	f, err := p.simbriefFile(arg.File)
	if err != nil {
		return Starter{}, nil, err
	}

	plan := f.SimBrief

	if plan.BurnKg <= 0 || plan.CruiseKt <= 0 {
		return Starter{}, nil, problem(ProblemNoFuelFlow, "no burn or no airspeed in cruise")
	}

	frame := f.airframe()
	// As SkyDemon has it, without S.
	frame.COMNAV = aircraft.COMNAV(frame.COMNAV)

	name := cmp.Or(plan.AircraftType, "Aircraft") + " " + simOnly

	last := ""
	if plan.Registration != "" {
		last = "(" + plan.Registration + ")"
	}

	filled, empty := filledIn(plan, &frame)

	return Starter{
		Name: fileName(name, last, aircraftExt), Filled: filled, Empty: empty,
	}, starterFile(name, plan, &frame), nil
}

// filledIn are what a starter of the plan has, and what the pilot fills in.
func filledIn(plan *simbrief.Plan, frame *simbrief.Airframe) ([]StarterValue, []AircraftWhat) {
	c := compared{
		Plane: &flightplan.Aircraft{}, Plan: plan, Frame: *frame, LevelFt: plan.LevelFt,
	}
	empty := []AircraftWhat{WhatClimb, WhatDescent, WhatSeatArms, WhatTankArms, WhatLimits}

	var filled []StarterValue

	for _, r := range []AircraftRow{
		c.typeRow(), c.registrationRow(), c.emptyRow(), c.maximumRow(), c.fuelRow(),
		c.cruiseRow(nil, 0), c.burnRow(0), c.equipmentRow(),
	} {
		if len(r.SimBrief) > 0 {
			filled = append(filled, StarterValue{What: r.What, Value: r.SimBrief[0]})
		} else {
			empty = append(empty, r.What)
		}
	}

	return filled, append(empty, WhatCeiling, WhatFuelType)
}

// starterFile is a starter's .aircraft of the name, as SkyDemon writes one.
// Its places have no arms, but by their names SimBrief's fuel and payload
// find theirs, see simbrief.Loads.
func starterFile(name string, plan *simbrief.Plan, frame *simbrief.Airframe) []byte {
	empty := 0.0
	if plan.Payload.OEWKnown {
		empty = plan.Payload.OEWKg
	}

	p := aircraft.Profile{
		OfPlan: true, Pounds: plan.Pounds,
		Name: name, Registration: plan.Registration, Type: plan.AircraftType,
		FuelType: starterFuel, EmptyKg: empty, MaxKg: plan.MaxTakeoffKg,
		Tanks:    []aircraft.Tank{{Name: "Fuel", CapacityL: plan.TanksKg}},
		Seats:    starterSeats(plan),
		CruiseKt: plan.CruiseKt, CruiseBurnL: plan.BurnKg, CruiseLevelFt: plan.LevelFt,
		Equipment: &aircraft.Equipment{
			COMNAV: frame.COMNAV, Surveillance: frame.Surveillance,
			PBN: frame.PBN, HexCode: frame.HexCode,
		},
	}

	return p.XML()
}

// starterSeats are the places for people and baggage: a seat for each of the
// plan's, the pilot among them, see simbrief.CrewInEmpty, as far as a light
// aircraft has any, else one place for all passengers.
func starterSeats(plan *simbrief.Plan) []aircraft.Seat {
	const most = 9

	out := []aircraft.Seat{{Name: "Pilot"}}

	if n := plan.Payload.Passengers; plan.Payload.Known && n > 1 && n <= most {
		for i := range n - 1 {
			out = append(out, aircraft.Seat{Name: "Passenger " + strconv.Itoa(i+1)})
		}
	} else {
		out = append(out, aircraft.Seat{Name: "Passengers"})
	}

	return append(out, aircraft.Seat{Name: "Baggage"})
}

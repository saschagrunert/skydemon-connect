package webplan

import (
	"slices"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/flightplan"
	"github.com/saschagrunert/skydemon-connect/internal/route"
)

// The fuel a flight needs, line by line as SkyDemon's page Fuel adds up its
// "Minimum Fuel": the taxi fuel, the trip, the way on to the alternate, the
// holding, the landing, a part of the trip for what isn't foreseen, and the
// final reserve. What SkyDemon isn't known to do is taken here as what needs
// more fuel, each with why.
//
// CONFIRMED in a pilot log of SkyDemon's: it counts all of the way on to the
// alternate as cruise at that altitude. Here that way has its climb and its
// descent, as it is flown, on purpose: so its line and the total mostly are
// above SkyDemon's, as a climb takes more than a descent saves.

// onward is the flight from the destination on to the alternate, worked out:
// one of its own, from the one field to the other, with its climb and its
// descent.
type onward struct {
	NM, Track float64
	LevelFt   int
	Unit      LevelUnit
	Flown     *flown
	// InWind is whether it is in the trip's forecast. That may lack this way,
	// see flight.asks, which is then in still air.
	InWind bool
}

// need fills in what s's flight needs, by its performance: nothing for a
// plan of SimBrief's, which has its own reserves, nor where the wind is too
// strong on the way to the alternate.
func (s *sums) need(perf *route.Performance) error {
	if s.Pick.Route.File.SimBrief != nil {
		return nil
	}

	var err error

	s.Onward, err = s.onward(perf)
	if err != nil {
		return err
	}

	if s.Onward == nil || !s.Onward.Flown.Slow {
		var usable *float64
		if s.Fueled {
			usable = &s.Usable
		}

		s.Needed = s.needed(s.Taxi, s.Trip, s.PerSaved, usable)
	}

	return nil
}

// diversion is the way from r's end to its alternate, a route of its own, nil
// without one. Of several, which SkyDemon hasn't been seen to save, it is the
// first, as on SimBrief's page and in the EFB app: a note tells. The alternate
// has no altitude there where it goes with the route's, see goesAlong.
func (r *planned) diversion() *planned {
	points := r.Route.Points

	if r.Diversion == nil && len(r.Route.Alternates) > 0 {
		alternate := r.Route.Alternates[0]
		if r.goesAlong(0) {
			alternate.LevelFt, alternate.FlightLevel = 0, false
		}

		r.Diversion = &planned{Route: &flightplan.Route{
			Points: []flightplan.Point{points[len(points)-1], alternate},
		}}
	}

	return r.Diversion
}

// onward is the flight on to the alternate of s's route, nil without one. It
// starts on the destination's field, as any flight does, though the trip is
// counted down to 1,000 ft above it only.
func (s *sums) onward(perf *route.Performance) (*onward, error) {
	r := s.Pick.Route

	way := r.diversion()
	if way == nil {
		return nil, nil //nolint:nilnil // no alternate, as said
	}

	return s.onwardTo(way, r.Head.Alternate, perf)
}

// onwardTo is the flight on by way, which leads from the destination to an
// alternate.
func (s *sums) onwardTo(
	way *planned, alternate *Airfield, perf *route.Performance,
) (*onward, error) {
	along, tracks := way.lengths()
	out := &onward{NM: along[1], Track: tracks[1]}
	out.LevelFt, out.Unit = s.onwardLevel(&way.Route.Points[1])

	_, from := elevations(s.Pick.Flight)
	legs := []leg{{NM: out.NM, LevelFt: out.LevelFt, FromStart: true}}

	flight, err := startOf(legs, from, alternate.elevation(), perf)
	if err != nil {
		return nil, err
	}

	out.Flown = flight.fly(legs, nil)

	if in := s.Pick.Air.later(s.Flown.end().Min); in.has(way, out.LevelFt) {
		out.InWind = true
		out.Flown = in.fly(flight, legs, in.airOf(way), out.Flown)
	}

	return out, nil
}

// onwardLevel is the altitude flown to the alternate: its own, else the
// route's as picked, or, without that, the one of the last leg.
func (s *sums) onwardLevel(to *flightplan.Point) (int, LevelUnit) {
	if to.LevelFt > 0 {
		return to.LevelFt, unitOf(to)
	}

	if ft, unit := s.Pick.routeLevel(); ft > 0 {
		return ft, unit
	}

	last := len(s.Levels) - 1

	return s.Levels[last], s.Units[last]
}

// later is a flight in a's forecast that leaves so many minutes later, nil in
// still air.
func (a *aloft) later(minutes float64) *aloft {
	if a == nil {
		return nil
	}

	return &aloft{
		Winds: a.Winds, Off: a.Off.Add(time.Duration(minutes * float64(time.Minute))),
	}
}

// has reports whether a is a forecast, and one for all of the way of r at an
// altitude.
func (a *aloft) has(r *planned, levelFt int) bool {
	return a != nil && a.Winds.covers(r.area(levelFt), a.Off)
}

// reserveBurn is what an hour of holding burns, and one of the final reserve:
// SkyDemon has been seen to count both with the first cruise profile of the
// aircraft while another one was planned. That was the thriftiest one, too,
// and burned the same at all altitudes flown, but more above them, which
// wasn't counted. UNCONFIRMED: that it is the first rather than the
// thriftiest, and at which altitude its burn is read. The first burns as much
// or more, so it is taken, also one without a name, which can't be picked,
// with the most it burns from the ground up to the highest altitude of the
// flight and of the way to the alternate.
func (s *sums) reserveBurn() float64 {
	highest := slices.Max(s.Levels)
	if s.Onward != nil {
		highest = max(highest, s.Onward.LevelFt)
	}

	all := s.Pick.Craft.Plane.Cruise
	for i := range all {
		if cruises(&all[i]) {
			return mostBurn(&all[i], highest)
		}
	}

	return 0
}

// mostBurn is the most c burns an hour up to an altitude.
func mostBurn(c *flightplan.CruiseProfile, levelFt int) float64 {
	there, _ := c.CruiseAt(levelFt)
	out := there.Burn

	for _, entry := range c.Entries {
		if entry.LevelFt < levelFt {
			out = max(out, entry.Burn)
		}
	}

	return out
}

// needed adds up what s's flight needs, with the taxi fuel and the trip as
// shown, of so much usable fuel, nil where nobody knows it: all in a unit of
// which SkyDemon's is per.
//
// UNCONFIRMED: whether SkyDemon compares its total with all of the fuel in the
// tanks, which it shows beside it, or with the usable. Here it is the usable,
// as nobody flies on the rest.
func (s *sums) needed(taxi, trip, per float64, usable *float64) *Needed {
	reserves, burned, onward := s.Pick.Craft.Plane.Reserves, s.Flown.end().Fuel, 0.0

	out := &Needed{
		Taxi: taxi, Trip: trip,
		HoldingMin: whole(reserves.HoldingMinutes), FinalMin: whole(reserves.FinalMinutes),
		ContingencyPercent: tenth(reserves.Contingency * percents),
		Reserve:            reserves.HoldingMinutes+reserves.FinalMinutes > 0,
	}

	if s.Onward != nil {
		onward = s.Onward.Flown.end().Fuel
		out.Alternate = s.Onward.diversion()
	}

	// In SkyDemon's order, after the taxi fuel and the trip.
	lines := []*float64{
		&out.Diversion, &out.Holding, &out.Landing, &out.Contingency, &out.Final,
	}
	parts := []float64{
		onward,
		reserves.HoldingMinutes / minutesPerHour * s.reserveBurn(),
		reserves.Landing,
		reserves.Contingency * burned,
		reserves.FinalMinutes / minutesPerHour * s.reserveBurn(),
	}

	// The total is rounded as a whole, as SkyDemon has it, and the taxi fuel
	// and the trip are as shown elsewhere: so the others make up for what
	// rounding leaves.
	all := s.Pick.taxi() + burned

	for i := range parts {
		all += parts[i]
		parts[i] *= per * tenths
	}

	flown := whole((taxi + trip) * tenths)
	rounded := addUp(parts, whole(all*per*tenths)-flown)

	for i, n := range rounded {
		*lines[i] = float64(n) / tenths
		flown += n
	}

	out.Total = float64(flown) / tenths
	if usable != nil {
		out.Spare = new(tenth(*usable - out.Total))
		out.Short = out.shortOf(*usable)
	}

	return out
}

// shortOf is the first line of n that usable fuel isn't enough for, nil where
// it is for all.
func (n *Needed) shortOf(usable float64) *NeededPart {
	sum := 0.0

	for _, one := range []struct {
		part NeededPart
		fuel float64
	}{
		{NeededTaxi, n.Taxi},
		{NeededTrip, n.Trip},
		{NeededDiversion, n.Diversion},
		{NeededHolding, n.Holding},
		{NeededLanding, n.Landing},
		{NeededContingency, n.Contingency},
		{NeededFinal, n.Final},
	} {
		sum = tenth(sum + one.fuel)
		if sum > usable {
			return new(one.part)
		}
	}

	return nil
}

// diversion is o as the page gets it.
func (o *onward) diversion() *Diversion {
	return &Diversion{
		NM:          tenth(o.NM),
		Track:       trackOf(o.Track),
		LevelFt:     o.LevelFt,
		FlightLevel: o.Unit == LevelFlightLevel,
		Top:         whole(o.Flown.TopFt),
		Minutes:     minutes(o.Flown.end()),
		Wind:        o.InWind,
	}
}

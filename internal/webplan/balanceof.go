package webplan

import (
	"github.com/saschagrunert/skydemon-connect/internal/balance"
	"github.com/saschagrunert/skydemon-connect/internal/flightplan"
	"github.com/saschagrunert/skydemon-connect/internal/simbrief"
)

// BalanceOf is the balance of r for the EFB app, between fields at fromFt and
// destFt, 0 where that isn't known: the one the page has of the same file,
// see Plan, by r's own aircraft, altitudes and loads and in still air. plan
// is the SimBrief plan r was imported of, whose payload says who has a place,
// nil for a route of SkyDemon's own.
//
// Nothing is told of a route without an aircraft that flies, nor of one that
// plans no fuel or nobody: the page counts it with SkyDemon's usual loads and
// says so, but the EFB app loads none for it.
func BalanceOf(r *flightplan.Route, plan *simbrief.Plan, fromFt, destFt int) *balance.Answer {
	s := aloneIn(r, plan, fromFt, destFt)
	if s == nil || s.Balance == nil || !s.Pick.Route.has(true) || !s.Pick.Route.has(false) {
		return &balance.Answer{}
	}

	return balance.Pictured(s.balanced(), s.Minutes, unitWord(s.Pick.Flight.Head.FuelUnit))
}

// aloneIn is r worked out as the only route of a flight, as planned, see
// BalanceOf, nil without an aircraft or where it can't be flown.
func aloneIn(r *flightplan.Route, plan *simbrief.Plan, fromFt, destFt int) *sums {
	if r.Plane == nil || !flies(r.Plane) || len(r.Points) < minPoints {
		return nil
	}

	own := &planned{
		File: &opened{SimBrief: plan}, Route: r,
		Craft: &craft{Head: Aircraft{Flies: true}, Plane: r.Plane},
	}
	of := &flight{Routes: []*planned{own}, Crafts: []*craft{own.Craft}}
	of.Head.From.ElevationFt, of.Head.To.ElevationFt = &fromFt, &destFt
	of.plannedBy(own)

	s, err := sumsOf(of.pick(Picks{}))
	if err != nil {
		return nil
	}

	return s
}

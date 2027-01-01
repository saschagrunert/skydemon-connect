package webplan

import (
	"fmt"
	"slices"

	"github.com/saschagrunert/skydemon-connect/internal/balance"
	"github.com/saschagrunert/skydemon-connect/internal/simbrief"
)

// balance is where the flight is in its aircraft's envelope, from the takeoff
// to the landing and on until no fuel is left, with the masses of weigh, see
// balance.Of.
func (s *sums) balance() *Balance { return balance.Of(s.balanced()) }

// balanced is s as its balance goes by it.
func (s *sums) balanced() *balance.Flight {
	picked := s.Pick
	_, usable := picked.fuel()
	homeless, unplaced := picked.withoutPlace()
	seats := picked.seating()
	perSaved := kgPerSaved(picked.Craft.Plane)

	return &balance.Flight{
		Plane:       picked.Craft.Plane,
		Loads:       picked.Loads,
		KgPerSaved:  perSaved,
		TakeoffKg:   s.TakeoffKg,
		FuelKg:      s.FuelKg,
		BurnedKg:    s.BurnedKg,
		UsableKg:    (usable - picked.taxi()) * perSaved,
		Fueled:      s.Fueled,
		Piloted:     seats.Piloted,
		Placed:      seats.Placed,
		Homeless:    homeless,
		Unplaced:    unplaced,
		MinuteAfter: s.minuteAfter,
		LeftAfter:   s.leftAfter,
	}
}

// burnedFuel is so many kg of fuel in the unit SkyDemon saves it in.
func (s *sums) burnedFuel(kg float64) float64 { return kg / kgPerSaved(s.Pick.Craft.Plane) }

// leftAfter is the usable fuel left once so many kg are burned, as shown, and
// minuteAfter when that is.
func (s *sums) leftAfter(kg float64) float64 {
	return max(s.leftAt(PathPoint{Fuel: s.burnedFuel(kg)}), 0)
}

func (s *sums) minuteAfter(kg float64) int {
	if kg <= 0 {
		return 0
	}

	return minutes(s.Flown.whereBurned(s.burnedFuel(kg)))
}

// withoutPlace are the names of the loads of k's route that its aircraft has
// no place for, or too few places, or none that says it is for them, see
// placed and seated, and whether there are any.
func (k *pick) withoutPlace() ([]string, bool) {
	out := slices.Concat(k.Crowd.Names, k.Crowd.Guessed)

	for _, l := range k.Loads[len(k.Craft.Plane.Defaults):] {
		if l.Amount > 0 {
			out = append(out, l.Name)
		}
	}

	return out, len(out) > 0
}

// seating is what the names of an aircraft's places say of who sits there,
// see pick.piloted and pick.placed.
type seating struct{ Piloted, Placed bool }

// seating is that of k. It takes far longer than all else of a balance, and
// is the same for each altitude and power, so its route keeps it.
func (k *pick) seating() seating {
	who := sitting{Craft: k.Craft, Payload: ""}
	if k.PayloadPicked {
		who.Payload = fmt.Sprint(k.places())
	}

	out, ok := k.Route.Seatings[who]
	if ok {
		return out
	}

	out = seating{Piloted: k.piloted(), Placed: k.placed()}

	// Each weight typed is another one.
	const most = 100
	if k.Route.Seatings == nil || len(k.Route.Seatings) >= most {
		k.Route.Seatings = map[sitting]seating{}
	}

	k.Route.Seatings[who] = out

	return out
}

// placed reports whether what SimBrief planned has places of its own in the
// aircraft its plan was loaded into: true for SkyDemon's own routes. A plan
// that was loaded into none, as its aircraft isn't here, has SkyDemon's usual
// loads instead, which are other people.
func (k *pick) placed() bool {
	plan := k.Route.File.SimBrief

	return plan == nil || !plan.Payload.Known ||
		len(k.Route.Route.Loads) > 0 && simbrief.Placed(plan, k.Route.Craft.Plane)
}

// piloted reports whether somebody sits in k's aircraft, and of a SimBrief
// plan also the pilot: SkyDemon saves 0 for everybody where nobody filled in
// the weights.
func (k *pick) piloted() bool {
	plan, c := k.Route.File.SimBrief, k.Route.Craft
	if plan != nil && c != nil && !simbrief.Piloted(plan, c.Plane) {
		return false
	}

	if n, _ := simbrief.Aboard(k.Loads); n > 0 {
		return true
	}

	// The aircraft may name its seats in words that aren't known here, but
	// not where one is the pilot's by its name.
	kinds := simbrief.SeatKinds(k.Loads)
	if slices.Contains(kinds, simbrief.KindPilot) {
		return false
	}

	for i, l := range k.Loads {
		if isPayload(l) && kinds[i] == "" {
			return true
		}
	}

	return false
}

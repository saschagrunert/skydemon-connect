package webplan

import (
	"math"
	"slices"
	"strings"

	"github.com/saschagrunert/skydemon-connect/internal/flightplan"
	"github.com/saschagrunert/skydemon-connect/internal/prose"
	"github.com/saschagrunert/skydemon-connect/internal/route"
	"github.com/saschagrunert/skydemon-connect/internal/simbrief"
)

// What the pilot loads otherwise than the route: the fuel in all tanks, and
// the people and the baggage on the places of the aircraft.

const (
	// mostKg is the most a place takes, and mostFuel the most in tanks of no
	// known capacity: far more than any, so that no figure gets out of hand.
	mostKg   = 9999
	mostFuel = 99999
)

// changedLoads is Picks.Loads among Plan.Changed: no Question, as there are no
// choices of it.
const changedLoads = "loads"

// load puts aboard k what want has, once k has its own loads, see loadsOf.
// Fuel is that of want's own aircraft only, and people and baggage sit in
// another one as the route's do, see seated. A plan of SimBrief's has SimBrief's.
func (k *pick) load(want *LoadPicks) {
	if want == nil || k.Cruise == nil || k.Route.File.SimBrief != nil {
		return
	}

	head := &k.Craft.Head
	own := head.Name == want.Name && strings.EqualFold(head.Registration, want.Registration)

	taken := LoadPicks{
		Name: want.Name, Registration: want.Registration, Fuel: nil,
		Payload: k.payload(want.Payload, own),
	}

	if want.Fuel != nil && own && k.fillUp(*want.Fuel) {
		tanks, _ := k.fuel()
		taken.Fuel, k.FuelFrom = new(tenth(tanks*k.perSaved())), FuelFromPicked
	}

	if k.PayloadPicked || taken.Fuel != nil {
		k.Taken.Loads = &taken
	}
}

// payload has the people and the baggage of want in k's aircraft, which is the
// one they were entered for or not, and returns what of it is another than the
// route's: all or none.
func (k *pick) payload(want []Load, own bool) []Load {
	if len(want) == 0 {
		return nil
	}

	want = atPlaces(want)

	loads := make([]route.Load, len(want))
	for i, one := range want {
		loads[i] = route.Load{Name: one.Name, Fuel: false, Amount: float64(one.Kg)}
	}

	sits, over := k.sitting(loads, own)
	if k.Route.has(false) && slices.Equal(sits, k.Loads) {
		return nil
	}

	k.Loads, k.Crowd, k.PayloadPicked = sits, over, true
	if own {
		return k.places()
	}

	return want
}

// perSaved is how many of the flight's unit of fuel one SkyDemon saves is.
func (k *pick) perSaved() float64 {
	return unitsPerSaved(k.Craft.Plane, k.Flight.Head.FuelUnit)
}

// atPlaces are loads as they can be.
func atPlaces(loads []Load) []Load {
	out := slices.Clone(loads)
	for i := range out {
		out[i].Kg = min(max(out[i].Kg, 0), mostKg)
	}

	return out
}

// sitting are k's loads with those people and that baggage instead of its own,
// see payload, and what of them has no place for sure.
func (k *pick) sitting(loads []route.Load, own bool) ([]route.Load, crowd) {
	if own {
		return k.named(loads), crowd{}
	}

	out, over := seated(loads, k.Craft.Plane)
	places := len(k.Craft.Plane.Defaults)

	for i := range out[:places] {
		if out[i].Fuel {
			out[i].Amount = k.Loads[i].Amount
		}
	}

	// Fuel that has no tank of its name.
	for _, l := range k.Loads[places:] {
		if l.Fuel {
			out = append(out, l)
		}
	}

	return out, over
}

// named are k's loads with those of the same names instead. One left as it is
// shown keeps all its decimals, and one the aircraft has no place for, e.g. as
// a newer version of it has other ones, counts all the same.
func (k *pick) named(loads []route.Load) []route.Load {
	out := slices.Clone(k.Loads)

	for i := range out {
		like := slices.IndexFunc(loads, func(l route.Load) bool { return l.Name == out[i].Name })
		if out[i].Fuel || like < 0 {
			continue
		}

		if whole(out[i].Amount) != int(loads[like].Amount) {
			out[i].Amount = loads[like].Amount
		}

		loads = slices.Delete(loads, like, like+1)
	}

	return append(out, slices.DeleteFunc(loads, func(l route.Load) bool {
		return !isPayload(l)
	})...)
}

// fillUp has so much in all tanks of k's aircraft, in the flight's unit, and
// reports whether that is another amount than there is, or nobody has said how
// much that is. They are filled as the app's import fills them, see
// simbrief.Fill, no more than they hold.
func (k *pick) fillUp(amount float64) bool {
	a, per := k.Craft.Plane, k.perSaved()
	if per <= 0 || !hasTanks(a) {
		return false
	}

	// As it is shown, or as full as they are, it keeps all its decimals.
	tanks, _ := k.fuel()
	if k.fueled() && tenth(tanks*per) == tenth(amount) {
		return k.FuelFrom != FuelFromRoute
	}

	saved, full := min(max(amount, 0), mostFuel)/per, holding(a)
	if full > 0 && tenth(saved*per) >= tenth(full*per) {
		saved = full
	}

	k.Loads = filled(k.Loads, a, saved)

	return true
}

// filled are loads with so much fuel in the tanks of a, in the unit SkyDemon
// saves it in, as it saves it, and none elsewhere.
func filled(loads []route.Load, a *flightplan.Aircraft, saved float64) []route.Load {
	out := slices.Clone(loads)
	for i := range out {
		if out[i].Fuel {
			out[i].Amount = 0
		}
	}

	simbrief.Fill(out[:len(a.Defaults)], a.Capacities, saved)

	for i := range out {
		// A full one keeps all decimals of its capacity.
		if out[i].Fuel && (i >= len(a.Capacities) || out[i].Amount != a.Capacities[i]) {
			out[i].Amount = hundredth(out[i].Amount)
		}
	}

	return out
}

// hundredth is an amount as SkyDemon saves it.
func hundredth(v float64) float64 {
	const hundredths = 100

	return math.Round(v*hundredths) / hundredths
}

func hasTanks(a *flightplan.Aircraft) bool {
	return slices.ContainsFunc(a.Defaults, func(l route.Load) bool { return l.Fuel })
}

// places are the people and the baggage of k by their places, also those with
// nothing on them.
func (k *pick) places() []Load {
	var out []Load

	for _, l := range k.Loads {
		if !l.Fuel {
			out = append(out, Load{Name: l.Name, Kg: whole(l.Amount)})
		}
	}

	return out
}

// fileLoads are the loads of k's route for its file: with any picked all that
// is counted here, each at the place the file has it, and behind them what it
// has no place for.
func (k *pick) fileLoads() []route.Load {
	was := k.Route.Route.Loads
	if k.Taken.Loads == nil {
		return slices.Clone(was)
	}

	out, left := slices.Clone(was), slices.Clone(k.Loads)

	for i := range out {
		n := slices.IndexFunc(left, func(l route.Load) bool {
			return l.Name == out[i].Name && l.Fuel == out[i].Fuel
		})
		if n >= 0 {
			out[i].Amount = left[n].Amount
			left = slices.Delete(left, n, n+1)
		}
	}

	if len(was) > 0 {
		left = slices.DeleteFunc(left, func(l route.Load) bool { return l.Amount <= 0 })
	}

	return append(out, left...)
}

// loadedText is what k has loaded otherwise, for a file's name.
func (k *pick) loadedText() string {
	var parts []string

	taken := k.Taken.Loads
	if taken == nil {
		return ""
	}

	if taken.Fuel != nil {
		amount := fuelText(*taken.Fuel, k.Flight.Head.FuelUnit)
		parts = append(parts, strings.Replace(amount, ".0 ", " ", 1))
	}

	if k.PayloadPicked {
		sum := 0
		for _, one := range k.places() {
			sum += one.Kg
		}

		parts = append(parts, prose.Thousands(sum)+" kg aboard")
	}

	return strings.Join(parts, ", ")
}

// loading is what the pilot can load into s's aircraft, and how much fuel it
// takes, nil without a known aircraft, and for a plan of SimBrief's.
func (s *sums) loading() *Loading {
	picked := s.Pick
	if picked.Cruise == nil || picked.Route.File.SimBrief != nil {
		return nil
	}

	a, per := picked.Craft.Plane, picked.perSaved()
	out := &Loading{Places: picked.places(), KgPerUnit: max(kgPerSaved(a), 0)}

	if per <= 0 || !hasTanks(a) {
		return out
	}

	out.HasTanks = true
	out.KgPerUnit /= per

	if s.Fueled {
		out.Tanks = new(s.Tanks)
	}

	if full := holding(a); full > 0 {
		out.Full = new(tenth(full * per))
	}

	if s.Needed != nil {
		out.Least = new(s.least(a.FuelUnusable * per))
	}

	out.Most = picked.most(out.KgPerUnit, per)

	return out
}

// most is the fuel in the tanks that k's maximum weight leaves beside the
// people and the baggage, in the flight's unit, of which one weighs so much:
// nil where that isn't known.
func (k *pick) most(kgPerUnit, perSaved float64) *float64 {
	a := k.Craft.Plane
	if a.MaxKg <= 0 || a.EmptyKg <= 0 || kgPerUnit <= 0 {
		return nil
	}

	free := a.MaxKg - a.EmptyKg

	for _, l := range k.Loads {
		if isPayload(l) {
			free -= l.Amount
		}
	}

	// What taxiing takes is gone by the takeoff. Not a hair more.
	return new(math.Floor((free/kgPerUnit+a.Flown.TaxiFuel*perSaved)*tenths) / tenths)
}

// least is the least in the tanks that s's flight needs with its reserves, as
// it is shown: so much can't be used.
func (s *sums) least(unusable float64) float64 {
	out := tenth(s.Needed.Total + unusable)
	for tenth(out-unusable) < s.Needed.Total {
		out = tenth(out + 1/float64(tenths))
	}

	return out
}

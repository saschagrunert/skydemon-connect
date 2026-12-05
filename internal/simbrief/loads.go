package simbrief

import (
	"cmp"
	"fmt"
	"math"
	"regexp"
	"slices"
	"strconv"
	"strings"

	"github.com/saschagrunert/skydemon-connect/internal/flightplan"
	"github.com/saschagrunert/skydemon-connect/internal/route"
)

// kgPerLb converts SimBrief's pounds.
const kgPerLb = 0.45359237

// Bounds of what an OFP's fuel and payload are taken for: more passengers
// than an airliner seats, or more kg than any aircraft lifts, is none.
// Fuel left over of less than unfitted, which AmountText rounds to 0,
// fits.
const (
	maxPassengers = 1000
	maxWeightKg   = 1e6
	unfitted      = 0.05
	// payloadSlackKg, or payloadSlack of it, whichever is more, is how
	// far the OFP's payload may differ from its passengers and cargo:
	// SimBrief rounds each.
	payloadSlackKg = 1
	payloadSlack   = 0.01
	// emptySeatKg is less than anyone weighs: a pilot's seat holding less
	// holds no one.
	emptySeatKg = 1
)

// loadsOf notes the OFP's block fuel and payload in p, in kg: for each,
// only where the OFP gives all of it, in units it names.
func loadsOf(p *Plan, ofp *apiOFP) {
	var perUnit float64

	switch strings.ToLower(strings.TrimSpace(string(ofp.Params.Units))) {
	case "kgs", "kg":
		perUnit = 1
	case "lbs", "lb":
		perUnit = kgPerLb
	default:
		return
	}

	p.FuelKg, p.FuelKnown = inKg(ofp.Fuel.PlanRamp, perUnit)
	p.LandingFuelKg, p.LandingFuelKnown = inKg(ofp.Fuel.PlanLanding, perUnit)

	w := ofp.Weights
	each, eachOK := inKg(w.PaxWeight, perUnit)
	cargo, cargoOK := inKg(w.Cargo, perUnit)

	count, countOK := passengers(w.PaxCount)
	if !eachOK || !cargoOK || !countOK {
		return
	}

	// A payload told that isn't the passengers and cargo is read wrong.
	if total, ok := inKg(w.Payload, perUnit); ok &&
		math.Abs(total-(float64(count)*each+cargo)) > max(payloadSlackKg, total*payloadSlack) {
		p.PayloadOff = true

		return
	}

	p.Passengers, p.PassengerKg, p.CargoKg, p.PayloadKnown = count, each, cargo, true
}

// inKg is a weight of n, of perUnit kg each, and whether it is one: from 0
// to maxWeightKg.
func inKg(n number, perUnit float64) (float64, bool) {
	v := n.v * perUnit

	return v, n.ok && v >= 0 && v <= maxWeightKg
}

// passengers is a count of n, and whether it is one: a whole number from 0
// to maxPassengers.
func passengers(n number) (int, bool) {
	if !n.ok || n.v < 0 || n.v > maxPassengers || n.v != math.Trunc(n.v) {
		return 0, false
	}

	return int(n.v), true
}

// Kinds of tank, by the words of a name as seatWords has it, as the EFB
// app's TANK_KINDS has them, which jstest/testdata/tank-kinds.json, of
// both, keeps them to.
var (
	mainTank     = regexp.MustCompile(`\bmains?\b`)
	centerTank   = regexp.MustCompile(`\b(cent(er|re)s?|ctr)\b`)
	auxTank      = regexp.MustCompile(`\baux\w*\b`)
	tipTank      = regexp.MustCompile(`\b(wing ?)?tips?\b`)
	externalTank = regexp.MustCompile(`\b(ext|externals?|drop)\b`)
)

// The kinds of tank TankKinds tells, in the order fuel goes into them.
const (
	TankMain     = "main"
	TankCenter   = "center"
	TankAux      = "aux"
	TankTip      = "tip"
	TankExternal = "external"
)

// TankKinds are the kinds of tank a tank's name tells, as the EFB app's
// tankKinds does, in the order fuel goes into them, e.g. [main] of "Main
// Tanks" or "L_Main": none of a name of no kind.
func TankKinds(name string) []string {
	n := seatWords(name)

	var out []string

	for _, tank := range []struct {
		kind string
		re   *regexp.Regexp
	}{
		{TankMain, mainTank},
		{TankCenter, centerTank},
		{TankAux, auxTank},
		{TankTip, tipTank},
		{TankExternal, externalTank},
	} {
		if tank.re.MatchString(n) {
			out = append(out, tank.kind)
		}
	}

	return out
}

// tankRank is where a tank of the name comes in the order fuel goes into
// them, by its first kind, see TankKinds: after them all for one of no
// kind.
func tankRank(name string) int {
	order := []string{TankMain, TankCenter, TankAux, TankTip, TankExternal}

	kinds := TankKinds(name)
	if len(kinds) == 0 {
		return len(order)
	}

	return slices.Index(order, kinds[0])
}

// Loads are p's fuel and payload for SkyDemon's aircraft a, as the route's
// weight and balance, each of a's loading points in its order, and what
// to tell of them, sentences. The fuel goes into the tanks, by kind, see
// tankRank, those of a kind by their usable fuel, each filled up to it,
// in litres, or kg by mass, by the fuel's density. Each passenger takes a
// seat, or a place in a row, the front ones first, then in a's order, but
// the pilot's: SimBrief counts the crew in the empty weight; see
// payloadPoints. The cargo goes into the first baggage point. Any other
// loading point, and one SimBrief tells nothing for, keeps SkyDemon's
// default: nothing is made up. What doesn't fit is told, and a pilot's
// seat that holds nothing.
func Loads(p *Plan, a *flightplan.Aircraft) ([]route.Load, []string) {
	out := make([]route.Load, 0, len(a.Points))
	for _, lp := range a.Points {
		out = append(out, route.Load{Name: lp.Name, Fuel: lp.Fuel, Amount: lp.Default})
	}

	told := append([]string{fillTanks(p, a, out)}, placePayload(p, a, out)...)

	return out, told
}

// AlternateLoads are the weight and balance of p's alternate's route, for
// SkyDemon's aircraft a, as Loads makes the route's, but of the fuel left
// on landing at the destination: the tanks as SkyDemon fills them
// without it. The payload is the route's.
func AlternateLoads(p *Plan, a *flightplan.Aircraft) []route.Load {
	landed := *p
	landed.FuelKg, landed.FuelKnown = p.LandingFuelKg, p.LandingFuelKnown

	loads, _ := Loads(&landed, a)

	return loads
}

// passengerKg is SimBrief's own weight of a passenger, 79 kg, as its user
// guide has it: by it Passengers tells how many sit in a row of seats,
// which a route loads as one.
const passengerKg = 79

// Passengers is how many passengers a route's weight and balance, loads,
// seats, besides the pilot, and whether it tells: not without seats, a
// tank and a loading point of no kind being none, see SeatKind. The
// seats are told apart as Loads tells them, the pilot's as it has it,
// each other seat holding emptySeatKg or more one passenger. A row of
// seats, see SeatRow, holds as many as its weight is of passengerKg each,
// one at least, but not more than it seats; the front row the pilot sits
// in the others besides the pilot, the second over 138 kg, see
// pilotRowSlack.
func Passengers(loads []route.Load) (int, bool) {
	points := make([]flightplan.LoadingPoint, 0, len(loads))
	for _, l := range loads {
		lp := flightplan.LoadingPoint{Name: l.Name, Fuel: l.Fuel, Default: l.Amount}
		points = append(points, lp)
	}

	seats, _, pilot, _ := payloadPoints(points)
	if len(seats) == 0 && pilot < 0 {
		return 0, false
	}

	n := 0

	for _, st := range seats {
		n += seated(st, points[st.index].Default)
	}

	return n, true
}

// pilotRowSlack is how much more than a whole passenger's weight the
// front row the pilot sits in counts as one more: a second one only from
// 1.75 passengers' weight, over 138 kg, as a heavy pilot alone, e.g. of
// 120 kg, isn't two.
const pilotRowSlack = 0.25

// seated is how many passengers st, holding weight kg, seats, see
// Passengers.
func seated(st seatSlot, weight float64) int {
	if weight < emptySeatKg {
		return 0
	}

	if st.add {
		// The pilot's row: the pilot is one of them.
		people := int(math.Floor(weight/passengerKg+pilotRowSlack)) - 1

		return min(max(people, 0), st.room)
	}

	return min(max(int(math.Round(weight/passengerKg)), 1), st.room)
}

// fillTanks puts p's fuel into a's tanks of out, and says how much, and
// what didn't fit, or why none went in.
func fillTanks(p *Plan, a *flightplan.Aircraft, out []route.Load) string {
	if !p.FuelKnown {
		return "SimBrief's plan gives no block fuel: the tanks are as SkyDemon fills them."
	}

	unit, amount := "kg", p.FuelKg
	// SimBrief's fuel, and in litres at which density.
	said := AmountText(p.FuelKg) + " kg"

	if !a.FuelMass {
		if a.FuelKgPerL <= 0 {
			return "SimBrief's fuel isn't loaded: the fuel of SkyDemon's aircraft has no " +
				"known density."
		}

		unit, amount = "L", p.FuelKg/a.FuelKgPerL
		said += " as " + AmountText(amount) + " L at " +
			strconv.FormatFloat(a.FuelKgPerL, 'f', -1, 64) + " kg/L"
	}

	if !slices.ContainsFunc(a.Points, func(lp flightplan.LoadingPoint) bool { return lp.Fuel }) {
		return "SimBrief's fuel isn't loaded: SkyDemon's aircraft has no tanks."
	}

	left := pour(a.Points, amount, out)
	if left >= unfitted {
		return fmt.Sprintf("Fuel: SimBrief's %s, of which %s %s don't fit in the tanks.",
			said, AmountText(left), unit)
	}

	return "Fuel: SimBrief's " + said + "."
}

// pour puts amount of fuel into the tanks of points, of out, by kind, see
// tankRank, those of a kind by their usable fuel, each filled up to it,
// and returns what is left.
func pour(points []flightplan.LoadingPoint, amount float64, out []route.Load) float64 {
	var tanks []int

	for i, lp := range points {
		if lp.Fuel {
			tanks = append(tanks, i)
		}
	}

	slices.SortStableFunc(tanks, func(x, y int) int {
		return cmp.Compare(tankRank(points[x].Name), tankRank(points[y].Name))
	})

	left := amount

	for start := 0; start < len(tanks); {
		rank := tankRank(points[tanks[start]].Name)
		end := start

		group := 0.0
		for end < len(tanks) && tankRank(points[tanks[end]].Name) == rank {
			group += usable(points[tanks[end]])
			end++
		}

		share := 1.0
		if group > left {
			share = left / group
		}

		for _, i := range tanks[start:end] {
			out[i].Amount = usable(points[i]) * share
		}

		left -= group * share
		start = end
	}

	return left
}

// placePayload puts p's passengers and cargo onto a's loading points of
// out, and says what didn't fit.
func placePayload(p *Plan, a *flightplan.Aircraft, out []route.Load) []string {
	if p.PayloadOff {
		return []string{"SimBrief's payload doesn't add up to its passengers and cargo: the " +
			"seats and baggage are as SkyDemon has them."}
	}

	if !p.PayloadKnown {
		return []string{"SimBrief's plan gives no payload: the seats and baggage are as " +
			"SkyDemon has them."}
	}

	seats, holds, pilot, told := payloadPoints(a.Points)
	told = append(told, emptyPilot(a.Points, pilot)...)
	left := p.Passengers

	for _, st := range seats {
		n := min(st.room, left)
		left -= n

		out[st.index].Amount = float64(n) * p.PassengerKg
		if st.add {
			out[st.index].Amount += a.Points[st.index].Default
		}
	}

	for _, i := range holds {
		out[i].Amount = 0
	}

	told = append([]string{fmt.Sprintf("Payload: SimBrief's %s, %s kg of cargo.",
		passengersText(p.Passengers, p.PassengerKg), AmountText(p.CargoKg))}, told...)

	if left > 0 {
		told = append(told, passengersText(left, 0)+
			" of them have no seat in SkyDemon's aircraft.")
	}

	switch {
	case len(holds) > 0:
		out[holds[0]].Amount = p.CargoKg
	case p.CargoKg > 0:
		told = append(told, "The cargo has no baggage loading point in SkyDemon's aircraft.")
	}

	return told
}

// emptyPilot is what to tell of the pilot's seat of points, pilot, -1 for
// none: kept as SkyDemon has it, it may hold no one, e.g. of an aircraft
// Create SkyDemon aircraft made of an empty sim.
func emptyPilot(points []flightplan.LoadingPoint, pilot int) []string {
	if pilot < 0 || points[pilot].Default >= emptySeatKg {
		return nil
	}

	return []string{"The pilot's seat, " + points[pilot].Name + ", holds " +
		AmountText(points[pilot].Default) + " kg: set your weight in SkyDemon."}
}

// seatSlot is a loading point passengers go onto: room for as many, and
// whether they add to what it holds, the pilot's, rather than replace it.
type seatSlot struct {
	index int
	room  int
	add   bool
}

// payloadPoints are the seats of points passengers go onto, in the order
// they go, the front ones first, the indices of those for baggage, by
// kind, see SeatKind and SeatRow, and of the pilot's seat, -1 for none,
// and what to tell of them. The
// pilot's seat is none, as SimBrief counts the crew in the empty weight:
// the pilot's own, else the front row's, whose other seats take
// passengers besides the pilot, else the first front seat, else the first
// seat, which is then told. A tank is neither, nor a point of no kind.
func payloadPoints(points []flightplan.LoadingPoint) ([]seatSlot, []int, int, []string) {
	kinds := sortSeats(points)
	pilot := kinds.pilot

	var told []string

	switch {
	case pilot >= 0:
	case len(kinds.rows) > 0:
		// The pilot sits in the front row: the others besides.
		kinds.rows[0].room--
		kinds.rows[0].add = true
		pilot = kinds.rows[0].index
	case len(kinds.fronts)+len(kinds.rest) > 0:
		first := slices.Concat(kinds.fronts, kinds.rest)[0].index
		pilot = first
		other := func(st seatSlot) bool { return st.index == first }
		kinds.fronts = slices.DeleteFunc(kinds.fronts, other)
		kinds.rest = slices.DeleteFunc(kinds.rest, other)

		told = append(told, "SkyDemon's aircraft has no seat named the pilot's: "+
			points[first].Name+" keeps its weight, as the pilot's.")
	}

	return slices.Concat(kinds.fronts, kinds.rows, kinds.rest), kinds.holds, pilot, told
}

// seatKinds are an aircraft's payload loading points by kind: the
// pilot's own seat, -1 for none, the other front seats, the front rows,
// the rest of the seats and rows, and the holds, each in its order.
type seatKinds struct {
	pilot              int
	fronts, rows, rest []seatSlot
	holds              []int
}

// sortSeats are points' payload loading points by kind, see payloadPoints.
func sortSeats(points []flightplan.LoadingPoint) seatKinds {
	var names []string

	for _, point := range points {
		if !point.Fuel {
			names = append(names, point.Name)
		}
	}

	behind := frontApart(names)
	kinds := seatKinds{pilot: -1}

	for i, point := range points {
		if !point.Fuel {
			kinds.add(i, point.Name, behind)
		}
	}

	return kinds
}

// add notes the payload loading point i of the name, of points whose
// first row is behind or not, by its kind.
func (k *seatKinds) add(i int, name string, behind bool) {
	kind, row := SeatKind(name, behind), SeatRow(name, behind)

	switch {
	case kind == KindBaggage:
		k.holds = append(k.holds, i)
	case row == RowFront:
		k.rows = append(k.rows, seatSlot{index: i, room: rowSeats(name)})
	case row == RowRear:
		k.rest = append(k.rest, seatSlot{index: i, room: rowSeats(name)})
	case kind == KindPilot && k.pilot < 0:
		k.pilot = i
	case kind == KindPilot, kind == KindFront:
		k.fronts = append(k.fronts, seatSlot{index: i, room: 1})
	case kind != "":
		k.rest = append(k.rest, seatSlot{index: i, room: 1})
	}
}

// usable is the fuel a tank holds that can be used, as SkyDemon's route
// loads it: its capacity less its unusable fuel.
func usable(lp flightplan.LoadingPoint) float64 { return lp.Capacity - lp.Unusable }

// passengersText is n passengers, of kg each, if more than 0.
func passengersText(n int, each float64) string {
	text := strconv.Itoa(n) + " passengers"
	if n == 1 {
		text = "1 passenger"
	}

	if each > 0 && n > 0 {
		text += " of " + AmountText(each) + " kg"
	}

	return text
}

// tenths are what AmountText rounds to.
const tenths = 10

// AmountText is v to a tenth, without a trailing .0, e.g. 120 or 84.5:
// an amount of fuel or a weight, as the import tells them.
func AmountText(v float64) string {
	return strconv.FormatFloat(math.Round(v*tenths)/tenths, 'f', -1, 64)
}

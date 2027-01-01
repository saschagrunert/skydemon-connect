package simbrief

import (
	"cmp"
	"math"
	"regexp"
	"slices"
	"strconv"
	"strings"

	"github.com/saschagrunert/skydemon-connect/internal/flightplan"
	"github.com/saschagrunert/skydemon-connect/internal/prose"
	"github.com/saschagrunert/skydemon-connect/internal/route"
)

// Fuel is a plan's block fuel, in kg, with Known: TaxiKg of it is for
// taxiing, 0 for none given.
type Fuel struct {
	Kg     float64
	TaxiKg float64
	Known  bool
}

// Payload is a plan's payload, with Known: Passengers, the pilot among
// them or not, see crewInOEW, PassengerKg each, and CargoKg, the bags
// and freight, in kg. Off is whether the OFP's payload isn't their sum,
// which they then aren't taken for. OEWKg is SimBrief's empty weight of
// the aircraft, in kg, with OEWKnown, whatever the payload.
type Payload struct {
	Passengers  int     `json:"passengers"`
	PassengerKg float64 `json:"passengerKg"`
	CargoKg     float64 `json:"cargoKg"`
	OEWKg       float64 `json:"oewKg"`
	Known       bool    `json:"known"`
	Off         bool    `json:"off"`
	OEWKnown    bool    `json:"oewKnown"`
}

// Units SimBrief's fuel and weights are converted from, and those the
// import tells.
const (
	kgPerLb       = 0.45359237
	litresPerUSG  = 3.785411784
	litresPerImpG = 4.54609
)

// Bounds of what an OFP's fuel and payload are taken for: more passengers
// than an airliner seats, or more kg than any aircraft lifts, is none.
// Fuel or baggage left over of less than unfitted, which amountText
// rounds to 0, fits.
const (
	maxPassengers = 1000
	maxWeightKg   = 1e6
	unfitted      = 0.05
	// payloadSlackKg, or payloadSlack of it, whichever is more, is how
	// far the OFP's payload may differ from its passengers and cargo:
	// SimBrief rounds each.
	payloadSlackKg = 1
	payloadSlack   = 0.01
)

// loadsOf notes the OFP's block fuel, its payload, the airframe's maximum
// takeoff weight and tanks and what it burns in p, in kg: for each, only
// where the OFP gives all of it, in units it names, which p notes as
// Pounds or not, or as UnitsUnread where it gives fuel or payload in
// others.
func loadsOf(p *Plan, ofp *apiOFP) {
	w := &ofp.Weights

	perUnit, ok := unitKg(string(ofp.Params.Units))
	if !ok {
		p.UnitsUnread = ofp.Fuel.PlanRamp.ok || w.PaxCount.ok || w.Payload.ok

		return
	}

	p.Pounds = perUnit != 1
	p.Fuel = fuelOf(ofp, perUnit)
	p.Payload = payloadOf(w, perUnit)

	if kg, ok := inKg(w.MaxTOWStruct, perUnit); ok {
		p.MaxTakeoffKg = kg
	}

	if kg, ok := inKg(ofp.Fuel.MaxTanks, perUnit); ok {
		p.TanksKg = kg
	}

	if kg, ok := inKg(ofp.Fuel.EnrouteBurn, perUnit); ok {
		p.EnrouteKg = kg
	}

	if kg, ok := inKg(ofp.Fuel.AlternateBurn, perUnit); ok {
		p.AlternateKg = kg
	}

	p.BurnKg = cruiseBurn(ofp.Navlog.Fixes, p.LevelFt, perUnit)
}

// cruiseStage is a navlog's stage of cruise.
const cruiseStage = "CRZ"

// cruiseBurn is the most an OFP's fixes in cruise at levelFt burn an hour,
// in kg, of perUnit kg each: 0 without.
func cruiseBurn(navlog []apiFix, levelFt int, perUnit float64) float64 {
	burn := 0.0

	for i := range navlog {
		f := &navlog[i]
		if cruiseFt(f) != levelFt {
			continue
		}

		if kg, ok := inKg(f.FuelFlow, perUnit); ok {
			burn = max(burn, kg)
		}
	}

	return burn
}

// payloadOf is the payload of an OFP's weights w, of perUnit kg each,
// see loadsOf.
func payloadOf(w *apiWeights, perUnit float64) Payload {
	var out Payload

	if kg, ok := inKg(w.OEW, perUnit); ok {
		out.OEWKg, out.OEWKnown = kg, true
	}

	each, eachOK := inKg(w.PaxWeight, perUnit)
	cargo, cargoOK := inKg(w.Cargo, perUnit)

	count, countOK := passengers(w.PaxCount)
	if !eachOK || !cargoOK || !countOK {
		return out
	}

	// A payload told that isn't the passengers and cargo is read wrong.
	if total, ok := inKg(w.Payload, perUnit); ok &&
		math.Abs(total-(float64(count)*each+cargo)) > max(payloadSlackKg, total*payloadSlack) {
		out.Off = true

		return out
	}

	out.Passengers, out.PassengerKg, out.CargoKg, out.Known = count, each, cargo, true

	return out
}

// fuelOf is the block fuel of ofp, of perUnit kg each, none unless it is a
// weight, see inKg, nor its taxi fuel.
func fuelOf(ofp *apiOFP, perUnit float64) Fuel {
	kg, ok := inKg(ofp.Fuel.PlanRamp, perUnit)
	if !ok {
		return Fuel{}
	}

	out := Fuel{Kg: kg, Known: true}
	if taxi, ok := inKg(ofp.Fuel.Taxi, perUnit); ok {
		out.TaxiKg = taxi
	}

	return out
}

// unitKg is how many kg an OFP's unit of units is, kgs or lbs, and
// whether it is one.
func unitKg(units string) (float64, bool) {
	switch strings.ToLower(strings.TrimSpace(units)) {
	case "kgs", "kg":
		return 1, true
	case "lbs", "lb":
		return kgPerLb, true
	}

	return 0, false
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

// Loads are the weight and balance of p's route for SkyDemon's aircraft
// a, each of a's loading points in its order, and what to tell of them,
// sentences, each with a space before. SimBrief's block fuel goes into
// the tanks, see fillTanks, and its payload onto the seats and baggage
// points, see placePayload; the part of the two that SimBrief's plan
// doesn't give, or that can't be loaded, stays as SkyDemon's defaults,
// which is told, as is what doesn't fit. Any other loading point keeps
// its default. Of an aircraft without loading points there is nothing
// to load, nor to tell.
func Loads(p *Plan, a *flightplan.Aircraft) ([]route.Load, string) {
	if len(a.Defaults) == 0 {
		return nil, ""
	}

	out := slices.Clone(a.Defaults)
	fuel, payload := fillTanks(p, a, out), placePayload(p, a, out)

	return out, tookText(&fuel, &payload) + notesText(fuel.notes, payload.notes)
}

// LoadsToCheck is what Loads tells but for what was taken as SimBrief
// planned it, "" for nothing: what the pilot has to look at.
func LoadsToCheck(p *Plan, a *flightplan.Aircraft) string {
	if len(a.Defaults) == 0 {
		return ""
	}

	out := slices.Clone(a.Defaults)
	fuel, payload := fillTanks(p, a, out), placePayload(p, a, out)

	var text string

	switch {
	case fuel.took == "" && payload.took == "":
		text = tookText(&fuel, &payload)
	case fuel.took == "":
		text = fuel.sentence("Fuel", "default")
	case payload.took == "":
		text = payload.sentence("Payload", "defaults")
	}

	return text + notesText(fuel.notes, payload.notes)
}

// tookText is what Loads tells of what fuel and payload took of SimBrief's
// plan, or why not.
func tookText(fuel, payload *loaded) string {
	switch {
	case fuel.took != "" && payload.took != "":
		return " Fuel and payload from SimBrief: " + fuel.took + ", " + payload.took + "."
	case fuel.why == unitsText && payload.why == unitsText:
		return " Fuel and payload: SkyDemon's defaults, as SimBrief's plan gives them in " +
			"units that can't be read."
	case fuel.why == noFuelText && payload.why == noPayloadText:
		return " Fuel and payload: SkyDemon's defaults, as SimBrief's plan gives neither."
	}

	return fuel.sentence("Fuel", "default") + payload.sentence("Payload", "defaults")
}

// Placed reports whether SkyDemon's aircraft a has a seat for each of p's
// passengers and a baggage point for its cargo: where it hasn't, Loads has
// their weight on another seat, or leaves it out, so that a balance of it
// says nothing. What stays as SkyDemon's defaults has its place.
func Placed(p *Plan, a *flightplan.Aircraft) bool {
	return len(a.Defaults) == 0 || !placePayload(p, a, slices.Clone(a.Defaults)).unplaced
}

// Piloted reports whether p's payload in SkyDemon's aircraft a has the
// pilot: not where the pilot's seat keeps SkyDemon's weight, as SimBrief's
// empty weight holds the crew or its plan has no one aboard, and that is
// nobody's.
func Piloted(p *Plan, a *flightplan.Aircraft) bool {
	return !placePayload(p, a, slices.Clone(a.Defaults)).pilotless
}

// notesText is the notes of each of lists, sentences, each with a space
// before.
func notesText(lists ...[]string) string {
	notes := slices.Concat(lists...)
	if len(notes) == 0 {
		return ""
	}

	return " " + strings.Join(notes, " ")
}

// PlannedFuelNote is what to tell the log of the planned fuel of a
// route of loads, which flightplan.FormatRoutes writes as its first
// tank's: that it is, where its tanks hold different amounts, as how
// SkyDemon takes a PlannedFuel of only one of them is UNCONFIRMED; ""
// for one tank, or tanks alike.
func PlannedFuelNote(loads []route.Load) string {
	var tanks []float64

	for _, l := range loads {
		if l.Fuel {
			tanks = append(tanks, l.Amount)
		}
	}

	if len(tanks) < 2 || slices.Max(tanks)-slices.Min(tanks) < unfitted {
		return ""
	}

	return "the tanks hold different amounts, so PlannedFuel is the first tank's, " +
		amountText(tanks[0]) + ": how SkyDemon takes that is UNCONFIRMED"
}

// loaded is what Loads tells of SimBrief's fuel, or its payload: what was
// taken of it, e.g. "108 kg (150 L)", else why SkyDemon's defaults
// stay, and notes, sentences, e.g. of what didn't fit.
type loaded struct {
	took, why string
	notes     []string
	// none is whether there is nothing to load it into, rather than
	// SkyDemon's defaults staying, unplaced whether a part of what was
	// taken has no place of its own, see Placed, and pilotless whether the
	// pilot has no weight, see Piloted.
	none, unplaced, pilotless bool
}

// sentence is l as a sentence of its own, of what, e.g. Fuel, with a
// space before: from SimBrief, or SkyDemon's defaults, as the noun has
// them, e.g. "default", and why.
func (l *loaded) sentence(what, defaults string) string {
	if l.took != "" {
		return " " + what + " from SimBrief: " + l.took + "."
	}

	if l.none {
		return " " + what + ": none, as " + l.why + "."
	}

	return " " + what + ": SkyDemon's " + defaults + ", as " + l.why + "."
}

// Why SkyDemon's defaults stay, see loaded: SimBrief's plan doesn't give
// the part, or gives it in units that can't be read.
const (
	noFuelText    = "SimBrief's plan gives no block fuel"
	noPayloadText = "SimBrief's plan gives no payload"
	unitsText     = "SimBrief's plan gives its fuel and weights in units that can't be read"
)

// fillTanks puts p's fuel into a's tanks of out, see Fill, at most what
// they hold, and says how much: in SimBrief's units and, where they
// differ, in those SkyDemon shows the aircraft's fuel in. SimBrief's
// fuel is usable fuel, while SkyDemon's tanks hold their unusable fuel
// too: that of a's tanks goes in on top, so that SkyDemon's endurance is
// SimBrief's, which is told.
func fillTanks(p *Plan, a *flightplan.Aircraft, out []route.Load) loaded {
	switch {
	case !p.Fuel.Known && p.UnitsUnread:
		return loaded{why: unitsText}
	case !p.Fuel.Known:
		return loaded{why: noFuelText}
	case !slices.ContainsFunc(out, func(l route.Load) bool { return l.Fuel }):
		return loaded{why: "SkyDemon's aircraft has no tanks", none: true}
	case !a.FuelMass && a.FuelKgPerL <= 0:
		return loaded{why: "the fuel of SkyDemon's aircraft has no known density"}
	}

	usable := p.Fuel.Kg
	if !a.FuelMass {
		usable /= a.FuelKgPerL
	}

	l := loaded{took: fuelTook(p.Fuel.Kg, usable, p.Pounds, a)}
	amount := usable + a.FuelUnusable

	if left := Fill(out, a.Capacities, amount); left >= unfitted {
		l.notes = append(l.notes, "SimBrief's fuel is more than the tanks hold: they are full, "+
			fuelText(amount-left, a)+".")
	}

	return l
}

// fuelTook is what fillTanks tells of fuel of kg, usable in a's units,
// in pounds or not: e.g. "72 kg (100 L) plus its 10 L unusable".
func fuelTook(kg, usable float64, pounds bool, a *flightplan.Aircraft) string {
	took := weightText(kg, pounds)
	if shown := fuelText(usable, a); !strings.HasSuffix(took, " "+lastWord(shown)) {
		took += " (" + shown + ")"
	}

	if a.FuelUnusable >= unfitted {
		took += " plus its " + fuelText(a.FuelUnusable, a) + " unusable"
	}

	return took
}

// lastWord is the last word of s, a unit of an amount, e.g. L of "150 L".
func lastWord(s string) string { return s[strings.LastIndexByte(s, ' ')+1:] }

// Fill puts amount of fuel into the tanks of out, of capacities, by
// kind, see tankRank, and returns what is left: of each kind, see
// pourKind, until none is left. The fuel of a tank holds its unusable
// fuel, as SkyDemon's own full tanks do.
func Fill(out []route.Load, capacities []float64, amount float64) float64 {
	var tanks []int

	for i, l := range out {
		if l.Fuel {
			tanks = append(tanks, i)
		}
	}

	slices.SortStableFunc(tanks, func(x, y int) int {
		return cmp.Compare(tankRank(out[x].Name), tankRank(out[y].Name))
	})

	left := amount

	for start := 0; start < len(tanks); {
		rank := tankRank(out[tanks[start]].Name)

		end := start
		for end < len(tanks) && tankRank(out[tanks[end]].Name) == rank {
			end++
		}

		left = pourKind(out, capacities, tanks[start:end], left)
		start = end
	}

	return left
}

// pourKind puts left of fuel into the tanks of a kind of out, kind, of
// capacities: those of a capacity by it, each filled up to it, then the
// rest into those of none, alike, which take all of it. It returns what
// is left.
func pourKind(out []route.Load, capacities []float64, kind []int, left float64) float64 {
	var (
		known   float64
		unknown []int
	)

	for _, i := range kind {
		if i < len(capacities) && capacities[i] > 0 {
			known += capacities[i]
		} else {
			unknown = append(unknown, i)
		}
	}

	share := 1.0
	if known > left {
		share = left / known
	}

	for _, i := range kind {
		if i < len(capacities) && capacities[i] > 0 {
			out[i].Amount = capacities[i] * share
		}
	}

	// Rounded, it may end a hair below 0, of which a kind of no known
	// capacity would make NaN.
	left = max(left-known*share, 0)
	if len(unknown) == 0 {
		return left
	}

	for _, i := range unknown {
		out[i].Amount = left / float64(len(unknown))
	}

	return 0
}

// Kinds of tank, by the words of a name as seatWords has it, see
// tankRank.
var (
	mainTank     = regexp.MustCompile(`\bmains?\b`)
	centerTank   = regexp.MustCompile(`\b(cent(er|re)s?|ctr)\b`)
	auxTank      = regexp.MustCompile(`\baux\w*\b`)
	tipTank      = regexp.MustCompile(`\b(wing ?)?tips?\b`)
	externalTank = regexp.MustCompile(`\b(ext|externals?|drop)\b`)
)

// tankRank is where a tank of the name comes in the order fuel goes into
// them: the mains first, e.g. "Main Tanks" or "L_Main", then the center,
// aux, tip and external tanks, then those of no kind, e.g. "Fuel".
func tankRank(name string) int {
	n := seatWords(name)
	kinds := []*regexp.Regexp{mainTank, centerTank, auxTank, tipTank, externalTank}

	for i, re := range kinds {
		if re.MatchString(n) {
			return i
		}
	}

	return len(kinds)
}

// fuelText is amount of fuel of a, in litres, or kg by mass, as SkyDemon
// shows a's fuel, e.g. "47.7 US gal".
func fuelText(amount float64, a *flightplan.Aircraft) string {
	switch {
	case a.FuelMass && a.FuelShown == flightplan.FuelShownLb:
		return amountText(amount/kgPerLb) + " lb"
	case a.FuelMass:
		return amountText(amount) + " kg"
	case a.FuelShown == flightplan.FuelShownUSGallons:
		return amountText(amount/litresPerUSG) + " US gal"
	case a.FuelShown == flightplan.FuelShownImperialGallons:
		return amountText(amount/litresPerImpG) + " imp gal"
	}

	return amountText(amount) + " L"
}

// crewSlackKg is how much more than the empty weight of SkyDemon's
// aircraft SimBrief's empty weight is to hold the crew, see crewInOEW: a
// pilot of 50 kg or more, while the two weights of an aircraft without
// the crew differ by far less, e.g. by rounding.
const crewSlackKg = 50

// crewInOEW reports whether SimBrief's empty weight of the plan's
// payload holds the crew, by SkyDemon's aircraft a's, see CrewInEmpty.
// Its passengers are then besides the pilot, else the pilot is the
// first of them, as SimBrief's GA airframes have it. Without either
// empty weight, the latter, and what to tell of it.
func crewInOEW(planned *Payload, a *flightplan.Aircraft) (bool, string) {
	switch {
	case !planned.OEWKnown:
		return false, "SimBrief's plan gives no empty weight: its first passenger is taken " +
			"as the pilot."
	case a.EmptyKg <= 0:
		return false, "SkyDemon's aircraft has no empty weight: SimBrief's first passenger " +
			"is taken as the pilot."
	}

	return CrewInEmpty(planned.OEWKg, a.EmptyKg), ""
}

// CrewInEmpty reports whether oewKg, SimBrief's empty weight of an
// aircraft, holds the crew, by emptyKg, SkyDemon's: at least crewSlackKg
// more. Without either, 0, it doesn't, as far as is known.
func CrewInEmpty(oewKg, emptyKg float64) bool {
	return oewKg > 0 && emptyKg > 0 && oewKg >= emptyKg+crewSlackKg
}

// placePayload puts p's passengers onto a's seats of out, and its cargo
// onto the baggage points, and says how many and how much, in SimBrief's
// units. Where SimBrief's empty weight holds the crew, see crewInOEW, the
// passengers are besides the pilot, whose seat keeps SkyDemon's weight,
// of a front row the pilot's share of it, see pilotShare;
// else the first of them is the pilot, at SimBrief's weight, so that the
// route's payload is SimBrief's, but of no passengers at all, where the
// pilot's seat keeps SkyDemon's weight, as a flight needs a pilot. See
// payloadPoints for the pilot's seat. The passengers take the seats in
// their order, the front ones first, a row as many as it seats; those
// left over sit on the last seat, the pilot's without another, so that
// the route's mass stays SimBrief's, which is told. The cargo goes onto
// the baggage points in their order, each up to its capacity, if any,
// the rest onto the last, told. Without a seat, or a baggage point, that
// part is left out, told.
func placePayload(p *Plan, a *flightplan.Aircraft, out []route.Load) loaded {
	switch {
	case p.Payload.Off:
		return loaded{why: "SimBrief's payload doesn't add up to its passengers and cargo"}
	case !p.Payload.Known && p.UnitsUnread:
		return loaded{why: unitsText}
	case !p.Payload.Known:
		return loaded{why: noPayloadText}
	}

	planned, pounds := p.Payload, p.Pounds
	crew, why := crewInOEW(&planned, a)
	aboard := !crew && planned.Passengers > 0

	l := loaded{
		took: passengersText(planned.Passengers, planned.PassengerKg, pounds, crew) + ", " +
			baggageText(planned.CargoKg, pounds),
	}

	kinds := sortSeats(out)
	seats, pilot := payloadPoints(out)
	l.notes = append(l.notes, crewNotes(planned.Passengers, crew, why, pilot)...)

	notes, pilotless := pilotNotes(out, kinds.pilot, pilot, seats, !aboard)
	l.notes, l.pilotless = append(l.notes, notes...), pilotless

	left := planned.Passengers
	if aboard {
		seats, left = seatPilot(out, seats, pilot, left, planned.PassengerKg)
	}

	for _, st := range seats {
		n := min(st.room, left)
		left -= n

		out[st.index].Amount = float64(n) * planned.PassengerKg
		if st.add {
			out[st.index].Amount += pilotShare(st, a.Defaults[st.index].Amount)
		}
	}

	l.unplaced = left > 0 || homeless(planned.CargoKg, kinds.holds)
	l.notes = append(l.notes, seatRest(out, seats, pilot, left, planned.PassengerKg)...)
	l.notes = append(l.notes, stow(out, a.Capacities, kinds.holds, planned.CargoKg, pounds)...)

	return l
}

// pilotShare is the pilot's weight of the front row st the pilot sits
// in, holding weight kg by SkyDemon's default: the default less those it
// seats besides the pilot, see seated, of passengerKg each, so that
// passengers added aren't counted twice. It is never below 0: seated
// counts one more only from 1.75 passengers' weight on.
func pilotShare(st seatSlot, weight float64) float64 {
	return weight - float64(seated(st, weight))*passengerKg
}

// crewNotes is what to tell of n passengers, with crew in SimBrief's
// empty weight or not, see crewInOEW, which tells why, and the pilot's
// seat, pilot, -1 for none: why the first is taken as the pilot, or that
// the pilot's seat keeps SkyDemon's weight without any.
func crewNotes(n int, crew bool, why string, pilot int) []string {
	switch {
	case crew:
		return nil
	case n == 0 && pilot >= 0:
		return []string{"SimBrief's plan has no one aboard: the pilot's seat keeps " +
			"SkyDemon's weight."}
	case n > 0 && why != "":
		return []string{why}
	}

	return nil
}

// seatPilot seats the pilot, of left passengers of each kg, the first of
// them, on the pilot's seat of out, pilot, -1 for none, of the seats
// passengers take: of the front row the pilot sits in, as one of its
// own, the row first; else alone, at each kg. It returns the seats, and
// how many passengers are left.
func seatPilot(
	out []route.Load,
	seats []seatSlot,
	pilot, left int,
	each float64,
) ([]seatSlot, int) {
	if pilot < 0 {
		return seats, left
	}

	if i := slices.IndexFunc(seats, func(st seatSlot) bool { return st.index == pilot }); i >= 0 {
		row := seats[i]
		row.room++
		row.add = false

		return append([]seatSlot{row}, slices.Delete(slices.Clone(seats), i, i+1)...), left
	}

	out[pilot].Amount = each

	return seats, left - 1
}

// seatRest seats the left passengers of each kg, if any, on the last of
// seats of out, else on the pilot's, pilot, and says so, or that they are
// left out without either.
func seatRest(out []route.Load, seats []seatSlot, pilot, left int, each float64) []string {
	if left <= 0 {
		return nil
	}

	last := pilot
	if len(seats) > 0 {
		last = seats[len(seats)-1].index
	}

	if last < 0 {
		return []string{"SkyDemon's aircraft has no seats: the passengers are left out."}
	}

	out[last].Amount += float64(left) * each

	return []string{prose.Count(left, "passenger") + " of SimBrief's " + haveNoSeat(left) +
		" in SkyDemon's aircraft: " + theirWeight(left) + " on " + out[last].Name + "."}
}

// pilotNotes is what to tell of the pilot's seat of out, pilot, -1 for
// none, of the seat named the pilot's, named, -1 for none, and the other
// seats: one taken as the pilot's, not named so, nor a front row the
// pilot sits in, and, where it keeps SkyDemon's weight, kept, one that
// holds no one, e.g. of an aircraft Create SkyDemon aircraft made of an
// empty sim; and whether it is the latter.
func pilotNotes(
	out []route.Load,
	named, pilot int,
	seats []seatSlot,
	kept bool,
) ([]string, bool) {
	if pilot < 0 {
		return nil, false
	}

	var notes []string

	row := slices.ContainsFunc(seats, func(st seatSlot) bool { return st.index == pilot })
	if named < 0 && !row {
		notes = append(notes, "SkyDemon's aircraft has no seat named the pilot's: "+
			out[pilot].Name+" is taken as the pilot's.")
	}

	pilotless := kept && out[pilot].Amount < emptySeatKg

	switch {
	case !pilotless:
	case row:
		notes = append(notes, "SkyDemon's default has no pilot in "+out[pilot].Name+
			": set your weight in SkyDemon.")
	default:
		notes = append(notes, "The pilot's seat, "+out[pilot].Name+", holds "+
			amountText(out[pilot].Amount)+" kg: set your weight in SkyDemon.")
	}

	return notes, pilotless
}

// homeless reports whether there is cargo of so many kg, but none of holds,
// the baggage points, to put it on.
func homeless(cargo float64, holds []int) bool { return len(holds) == 0 && cargo >= unfitted }

// stow puts cargo kg onto the baggage points holds of out, of
// capacities, see placePayload, and says what didn't fit, in pounds or
// not.
func stow(
	out []route.Load,
	capacities []float64,
	holds []int,
	cargo float64,
	pounds bool,
) []string {
	switch {
	case homeless(cargo, holds):
		return []string{"SkyDemon's aircraft has no baggage loading point: the baggage is " +
			"left out."}
	case len(holds) == 0:
		return nil
	}

	left := cargo

	for _, i := range holds {
		n := left
		if i < len(capacities) && capacities[i] > 0 {
			n = min(n, capacities[i])
		}

		out[i].Amount = n
		left -= n
	}

	// Also a little, so that the mass stays SimBrief's.
	last := holds[len(holds)-1]
	out[last].Amount += left

	if left < unfitted {
		return nil
	}

	return []string{"SimBrief's baggage is more than the baggage points hold: the rest, " +
		weightText(left, pounds) + ", is on " + out[last].Name + "."}
}

// passengersText is n passengers, of kg each, in pounds or not, besides
// the pilot, with crew, else the pilot among them, see crewInOEW, e.g. "2
// passengers of 80 kg besides the pilot", "1 passenger of 80 kg, the
// pilot" or "3 passengers of 80 kg, the pilot among them".
func passengersText(n int, each float64, pounds, crew bool) string {
	switch {
	case n == 0 && crew:
		return "no passengers besides the pilot"
	case n == 0:
		return "no passengers"
	}

	text := prose.Count(n, "passenger") + " of " + weightText(each, pounds)

	switch {
	case crew:
		return text + " besides the pilot"
	case n == 1:
		return text + ", the pilot"
	}

	return text + ", the pilot among them"
}

// baggageText is kg of baggage, in pounds or not, e.g. "30 kg of
// baggage", "no baggage" for none.
func baggageText(kg float64, lb bool) string {
	if kg < unfitted {
		return "no baggage"
	}

	return weightText(kg, lb) + " of baggage"
}

// haveNoSeat is "has no seat", or "have no seat" of more than one.
func haveNoSeat(n int) string {
	if n == 1 {
		return "has no seat"
	}

	return "have no seat"
}

// theirWeight is "the weight is", of one, else "their weight is".
func theirWeight(n int) string {
	if n == 1 {
		return "the weight is"
	}

	return "their weight is"
}

// weightText is kg in pounds or kg, as SimBrief planned, e.g. "108 kg" or
// "286.6 lb".
func weightText(kg float64, lb bool) string {
	if lb {
		return amountText(kg/kgPerLb) + " lb"
	}

	return amountText(kg) + " kg"
}

// tenths are what amountText rounds to.
const tenths = 10

// amountText is v to a tenth, without a trailing .0, its thousands set
// apart, e.g. 120, 84.5 or 12,345.6: an amount of fuel or a weight, as
// the import tells them.
func amountText(v float64) string {
	s := strconv.FormatFloat(math.Round(v*tenths)/tenths, 'f', -1, 64)
	whole, fraction, _ := strings.Cut(s, ".")

	n, err := strconv.Atoi(whole)
	if err != nil {
		return s
	}

	if fraction != "" {
		return prose.Thousands(n) + "." + fraction
	}

	return prose.Thousands(n)
}

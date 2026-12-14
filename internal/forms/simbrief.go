package forms

import (
	"errors"
	"math"
	"slices"
	"strconv"
	"strings"
)

// SimBriefURL is SimBrief's dispatch page. It takes a plan in its query,
// which the browser sends to SimBrief as it opens the page, and the
// pilot, signed in to their SimBrief (Navigraph) account, checks it and
// presses Generate: nothing is planned before. Navigraph Charts imports
// the plan from there.
//
//	https://dispatch.simbrief.com/options/custom?orig=EDDK&dest=EDDK&type=DA40&route=EDKB+DCT+NVO
const SimBriefURL = "https://dispatch.simbrief.com/options/custom"

// ErrTooLongSimBrief is SimBrief's when its page's URL would be longer
// than maxURL.
var ErrTooLongSimBrief = errors.New("the route has too many points for SimBrief's dispatch page")

// SimBrief is SimBrief's dispatch page filled in with the plan, see
// SimBriefLink, without telling whether it left the weights out.
func (p *Plan) SimBrief() (string, error) {
	u, _, err := p.SimBriefLink()

	return u, err
}

// SimBriefLink is SimBrief's dispatch page filled in with the plan: the
// departure and destination, the type, the registration, the callsign,
// the passengers, the fuel at the start and the baggage, the cruising
// altitude in feet, also of a flight level, the rules, the off-block
// date and time in UTC, and the route with its coordinates to the
// second. What the plan doesn't know, or SimBrief wouldn't take, e.g.
// ZZZZ, is left out, for the pilot to fill in there. Where the URL would
// be longer than maxURL with the fuel and the baggage, they are left out,
// their units with them, so that the page opens with the route, which is
// reported; ErrTooLongSimBrief where it would be without them too.
//
// reg and pax are as SimBrief's Dispatch Redirect Guide on Navigraph's
// forum, for this page, names them, "Aircraft Registration" and
// "Passengers", e.g. N123XX and 100, UNCONFIRMED on the page itself;
// pax=0, which SimBrief's forum has to plan a random load for some, isn't
// verified either. minfob, "Block Fuel", with minfob_units=wgt, a weight,
// is in SimBrief's API documentation only, not in the guide: SimBrief's
// staff confirmed on the forum, thread 17372, that it is the minimum fuel
// on board at the gate, which SimBrief adds fuel up to but keeps a plan of
// more, in thousands of the units, LBS or KGS, e.g. units=KGS&minfob=9.259
// for 9,259 kg. cargo, the guide's "Cargo Weight" and the documentation's
// "Freight Added", e.g. 5.0, is taken so too, very likely but not said
// outright for it: the documentation has, contrary to its other
// parameters, only the weights of acdata in thousands of pounds, the
// staff's answer has only those to keep and "the other ones" to convert,
// and the forum's request it called correct gives units=KGS&cargo=0.698.
// That SimBrief adds the airframe's bags per passenger on top is
// UNCONFIRMED, as "Freight Added" and acdata's bagwgt suggest. That the
// dispatch page takes minfob and cargo is UNCONFIRMED too. units, which
// also sets the OFP's, is given only with them, so that the link is
// otherwise as before: LBS with SimBriefPounds, else KGS.
func (p *Plan) SimBriefLink() (string, bool, error) {
	w := p.simbriefWeights()

	u, err := p.simbriefURL(w)
	if !errors.Is(err, ErrTooLongSimBrief) || w == (simbriefWeights{}) {
		return u, false, err
	}

	u, err = p.simbriefURL(simbriefWeights{})
	if err != nil {
		return "", false, err
	}

	return u, true, nil
}

// simbriefURL is SimBriefLink's URL, with the weights w.
func (p *Plan) simbriefURL(w simbriefWeights) (string, error) {
	rules := "i"
	if p.VFR {
		rules = "v"
	}

	params := [][2]string{
		{"orig", known(p.Departure)},
		{"dest", known(p.Destination)},
		{"type", known(p.Type)},
		{"reg", p.Registration},
		{"callsign", flightCallsign(p.Callsign)},
		{"pax", count(p.Passengers, p.PassengersKnown)},
		{"units", w.units},
		{"minfob", w.fuel},
		{"minfob_units", w.fuelUnits},
		{"cargo", w.cargo},
		{"fl", positive(p.LevelFt)},
		// UNCONFIRMED: no public SimBrief documentation, neither its
		// Dispatch Redirect Guide nor developers.navigraph.com, lists
		// flightrules. Sent all the same, should SimBrief take it;
		// docs/simbrief.md asks the pilot to check the rules there.
		{"flightrules", rules},
		// The date as 30NOV26.
		{"date", strings.ToUpper(clock(p, "02Jan06"))},
		{"deph", clock(p, "15")},
		{"depm", clock(p, "04")},
		// The route is what lies between orig and dest, without item 15's
		// leading DCT; a direct flight's is DCT.
		{"route", or(strings.TrimPrefix(p.PreciseRoute, "DCT "), "DCT")},
	}

	// Only those the plan has: the pilot fills in the others there.
	params = slices.DeleteFunc(params, func(kv [2]string) bool { return kv[1] == "" })

	return pageURL(SimBriefURL, params, ErrTooLongSimBrief)
}

// A pound, in kg, and the most a weight SimBrief is given may be: more
// than any aircraft lifts is read wrong. SimBrief takes weights in
// thousands, to thousandDecimals.
const (
	kgPerLb          = 0.45359237
	maxSimBriefKg    = 1e6
	thousand         = 1000
	thousandDecimals = 3
)

// simbriefWeights are the plan's weights as SimBrief's dispatch page
// takes them: its units, the fuel at the start as minfob, a weight,
// minfob_units=wgt, and the baggage as cargo, in them, see SimBrief and
// inThousands. Each is "" where the plan has none, or none that rounds
// to a whole kg or lb; units too without either.
type simbriefWeights struct {
	units, fuel, fuelUnits, cargo string
}

// simbriefWeights are the plan's simbriefWeights.
func (p *Plan) simbriefWeights() simbriefWeights {
	units, perUnit := "KGS", 1.0
	if p.SimBriefPounds {
		units, perUnit = "LBS", kgPerLb
	}

	w := simbriefWeights{
		units:     units,
		fuel:      inThousands(p.FuelKg, perUnit),
		fuelUnits: "wgt",
		cargo:     inThousands(p.BaggageKg, perUnit),
	}

	if w.fuel == "" {
		w.fuelUnits = ""
	}

	if w.fuel == "" && w.cargo == "" {
		w.units = ""
	}

	return w
}

// inThousands is a weight of kg as SimBrief takes it, in thousands of its
// units of perUnit kg each, to 3 decimals, so to a whole kg or lb, e.g.
// 0.150 of 150 kg: "" for one that rounds to none, or of more than
// maxSimBriefKg.
func inThousands(kg, perUnit float64) string {
	n := math.Round(kg / perUnit)
	if !(n >= 1) || kg > maxSimBriefKg {
		return ""
	}

	return strconv.FormatFloat(n/thousand, 'f', thousandDecimals, 64)
}

// SimBriefAirports are the departure and the destination SimBrief's
// page is given, see SimBrief: ICAO codes, "" for ZZZZ.
func (p *Plan) SimBriefAirports() (string, string) {
	return known(p.Departure), known(p.Destination)
}

// count is n if known, "" otherwise.
func count(n int, known bool) string {
	if !known {
		return ""
	}

	return strconv.Itoa(n)
}

// known is a code of the plan, "" for ZZZZ.
func known(code string) string {
	if code == zzzz {
		return ""
	}

	return code
}

// flightCallsign is a callsign a flight plan takes, "" for one too long.
func flightCallsign(cs string) string {
	if len(cs) > maxCallsign {
		return ""
	}

	return cs
}

// clock is the off-block time in the layout given, e.g. its hour by
// "15", "" without one.
func clock(p *Plan, layout string) string {
	// Draft always gives one, but a plan may be made by hand.
	if p.OffBlock.IsZero() {
		return ""
	}

	return p.OffBlock.UTC().Format(layout)
}

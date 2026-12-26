package forms

import (
	"errors"
	"fmt"
	"math"
	"regexp"
	"slices"
	"strconv"
	"strings"

	"github.com/saschagrunert/skydemon-connect/internal/flightplan"
	"github.com/saschagrunert/skydemon-connect/internal/ident"
	"github.com/saschagrunert/skydemon-connect/internal/simbrief"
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
// SimBriefLink, without telling what it left out.
func (p *Plan) SimBrief() (string, error) {
	u, _, err := p.SimBriefLink()

	return u, err
}

// SimBriefLeftOut is what SimBriefLink left out of a plan that has it: its
// changes of altitude, its fuel and baggage, and its alternate.
type SimBriefLeftOut struct {
	Levels, Weights, Alternate bool
}

// SimBriefLink is SimBrief's dispatch page filled in with the plan: the
// departure, destination and alternate, the aircraft, see
// simbriefAircraft, the callsign, the passengers, the fuel at the start
// and the baggage, the cruising altitude in feet, also of a flight
// level, the rules, the off-block date and time in UTC, and the route
// with its coordinates to the second and its changes of altitude, see
// stepRoute. What the plan doesn't know, or SimBrief wouldn't take,
// e.g. ZZZZ, is left out, for the pilot to fill in there. Where the URL
// would be longer than maxURL, the changes of altitude are left out, the
// altitude then the route's as a whole, then the fuel and the baggage,
// their units with them, then the alternate, so that the page opens with
// the route, which is reported, as are changes of altitude that can't be
// given; ErrTooLongSimBrief where it would be without them too.
//
// altn, "Alternate", an ICAO code, is as SimBrief's API documentation
// names it; without it SimBrief picks the alternate itself. That the
// dispatch page takes it is UNCONFIRMED.
//
// reg and pax are as SimBrief's Dispatch Redirect Guide on Navigraph's
// forum, for this page, names them, "Aircraft Registration" and
// "Passengers", e.g. N123XX and 100. CONFIRMED on the page: reg selects
// the pilot's saved airframe of that registration, whose own options then
// win over the link's, its flight rules, altitude, passengers and fuel;
// without reg, the page keeps the link's pax, minfob, fl and flightrules.
// pax=0, which SimBrief's forum has to plan a random load for some, isn't
// verified. minfob, "Block Fuel", with minfob_units=wgt, a weight, is in
// SimBrief's API documentation only, not in the guide: SimBrief's staff
// confirmed on the forum, thread 17372, that it is the minimum fuel on
// board at the gate, which SimBrief adds fuel up to but keeps a plan of
// more, in thousands of the units, LBS or KGS, e.g. units=KGS&minfob=9.259
// for 9,259 kg. cargo, the guide's "Cargo Weight" and the documentation's
// "Freight Added", e.g. 5.0, is taken so too, very likely but not said
// outright for it: the documentation has, contrary to its other
// parameters, only the weights of acdata in thousands of pounds, the
// staff's answer has only those to keep and "the other ones" to convert,
// and the forum's request it called correct gives units=KGS&cargo=0.698.
// That SimBrief adds the airframe's bags per passenger on top is
// UNCONFIRMED, as "Freight Added" and acdata's bagwgt suggest. That the
// dispatch page takes cargo is UNCONFIRMED too. units, which also sets
// the OFP's, is given only with them, so that the link is otherwise as
// before: LBS with SimBriefPounds, else KGS.
func (p *Plan) SimBriefLink() (string, SimBriefLeftOut, error) {
	plan, w, route := *p, p.simbriefWeights(), or(p.StepRoute, p.PreciseRoute)
	left := SimBriefLeftOut{
		Levels: p.LevelChanges && p.StepRoute == "", Weights: false, Alternate: false,
	}

	for {
		u, err := plan.simbriefURL(w, route)

		switch {
		case err == nil:
			return u, left, nil
		case route != p.PreciseRoute:
			route, left.Levels = p.PreciseRoute, true
		case w != (simbriefWeights{}):
			w, left.Weights = simbriefWeights{}, true
		case known(plan.Alternate) != "":
			plan.Alternate, left.Alternate = "", true
		default:
			return "", SimBriefLeftOut{}, err
		}
	}
}

// changesLevel reports whether the legs to points are at several altitudes,
// one without at that of the one before.
func changesLevel(points []flightplan.Point) bool {
	level := 0

	for i := range points {
		switch ft := points[i].LevelFt; {
		case ft <= 0:
		case level != 0 && ft != level:
			return true
		default:
			level = ft
		}
	}

	return false
}

// stepRoute is route's of points, their codes and preciseCoordinates, with
// each change of the altitude at the point it is at. CONFIRMED by SimBrief's
// staff on Navigraph's forum: the route takes such a change as a point, a
// slash and the flight level, the speed left out, thread 22887, e.g.
// NVO/F070, also at a position to the second, thread 7665, and wants the
// first altitude as its own, fl. It ignores a change in its climb to that,
// thread 12920, or after its top of descent, thread 7665. One SkyDemon plans
// before the point begins there too, as SimBrief knows no other.
//
// "" without a change, where one is to an altitude rather than a flight
// level, which isn't known to be taken, where a leg has none, or where the
// point of one isn't in the route, see routePoints: SimBrief then gets one
// altitude for all of it. So it does where the first leg isn't at LevelFt,
// see Draft.
func stepRoute(points []flightplan.Point, codes []string) string {
	named := routePoints(points, codes, preciseCoordinates)
	steps, written := 0, 0

	for i := 1; i+1 < len(points); i++ {
		leg, next := &points[i], &points[i+1]

		switch {
		case leg.LevelFt <= 0 || next.LevelFt <= 0:
			return ""
		case leg.LevelFt == next.LevelFt:
			continue
		case !next.FlightLevel || next.LevelFt%feetPerLevel != 0:
			return ""
		}

		steps++

		at := slices.IndexFunc(named, func(pt routePoint) bool { return pt.index == i })
		if at >= 0 {
			named[at].name += fmt.Sprintf("/F%03d", levelOf(next.LevelFt))
			written++
		}
	}

	if steps == 0 || written < steps {
		return ""
	}

	return direct(named)
}

// simbriefURL is SimBriefLink's URL, with the weights w and the route:
// ErrTooLongSimBrief is its only error.
func (p *Plan) simbriefURL(w simbriefWeights, route string) (string, error) {
	rules := "i"
	if p.VFR {
		rules = "v"
	}

	typ, reg, _ := p.simbriefAircraft()

	params := [][2]string{
		{"orig", known(p.Departure)},
		{"dest", known(p.Destination)},
		{"altn", known(p.Alternate)},
		{"type", typ},
		{"reg", reg},
		{"callsign", flightCallsign(p.Callsign)},
		{"pax", count(p.simbriefPassengers(), p.PassengersKnown)},
		{"units", w.units},
		{"minfob", w.fuel},
		{"minfob_units", w.fuelUnits},
		{"cargo", w.cargo},
		{"fl", positive(p.LevelFt)},
		// No public SimBrief documentation, neither its Dispatch Redirect
		// Guide nor developers.navigraph.com, lists flightrules, but the
		// page takes it, CONFIRMED, of i, v, y and z, unless reg selects
		// an airframe, whose own rules win.
		{"flightrules", rules},
		// The date as 30NOV26.
		{"date", strings.ToUpper(clock(p, "02Jan06"))},
		{"deph", clock(p, "15")},
		{"depm", clock(p, "04")},
		// The route is what lies between orig and dest, without item 15's
		// leading DCT; a direct flight's is DCT.
		{"route", or(strings.TrimPrefix(route, "DCT "), "DCT")},
	}

	// Only those the plan has: the pilot fills in the others there.
	params = slices.DeleteFunc(params, func(kv [2]string) bool { return kv[1] == "" })

	return pageURL(SimBriefURL, params, ErrTooLongSimBrief)
}

// SimBriefAirframe is how SimBrief knows one of the pilot's aircraft of
// a registration, as their latest SimBrief plan of it had it: the
// Internal ID of the airframe they saved there, see simbrief.AirframeID,
// "" for none, as of one of SimBrief's own airframes, SimBrief's type of
// it, base_type, and the plan's ICAO type, each an ICAO type designator,
// e.g. C182, "" for none; and its empty weight in the plan, 0 for none.
type SimBriefAirframe struct {
	ID, Type, ICAO string
	OEWKg          float64
}

// checked is a as the link may name it: an ID or a type that isn't
// valid is "".
func (a SimBriefAirframe) checked() SimBriefAirframe {
	out := SimBriefAirframe{
		ID: simbrief.AirframeID(a.ID), Type: a.Type, ICAO: a.ICAO, OEWKg: a.OEWKg,
	}
	if !typeRE.MatchString(out.Type) {
		out.Type = ""
	}

	if !typeRE.MatchString(out.ICAO) {
		out.ICAO = ""
	}

	return out
}

// fits reports whether a may be SkyDemon's aircraft of type typ, "" for
// none: of SkyDemon's aircraft of one registration, one for each MSFS
// aircraft of it, only one of SimBrief's type or the plan's ICAO type,
// or of its model, see simbrief.SameModel, e.g. a T182 for a C182, is;
// an aircraft of no type is any.
func (a SimBriefAirframe) fits(typ string) bool {
	return typ == "" || sameModel(typ, a.Type) || sameModel(typ, a.ICAO)
}

// sameModel reports whether the types a and b, "" for none, are of one
// model.
func sameModel(a, b string) bool {
	return b != "" && (a == b || simbrief.SameModel(a, b))
}

// what is a for the log, e.g. "a C208 (ICAO C210)".
func (a SimBriefAirframe) what() string {
	name := or(a.Type, a.ICAO)

	switch {
	case name == "":
		return "one of no type known"
	case a.ICAO != "" && a.ICAO != name:
		return "a " + name + " (ICAO " + a.ICAO + ")"
	default:
		return "a " + name
	}
}

// How SimBrief's page is given the aircraft, see simbriefAircraft.
type simbriefNaming int

const (
	// byRegistration: SkyDemon's type and registration, as type and reg.
	byRegistration simbriefNaming = iota
	// byAirframeID: the airframe's Internal ID as type, no reg.
	byAirframeID
	// bySimBriefType: SimBrief's type as type, and the registration.
	bySimBriefType
	// otherType: as byRegistration, the airframes known being of other
	// types than SkyDemon's aircraft.
	otherType
)

// knownAirframes are the plan's SimBriefAirframes as the link may name
// them, see checked: those of an ID or SimBrief's type, newest first.
func (p *Plan) knownAirframes() []SimBriefAirframe {
	out := make([]SimBriefAirframe, 0, len(p.SimBriefAirframes))

	for _, a := range p.SimBriefAirframes {
		if a = a.checked(); a.ID != "" || a.Type != "" {
			out = append(out, a)
		}
	}

	return out
}

// simbriefAirframe is the SimBrief airframe known that the link names,
// see simbriefAircraft, ok if there is one: the newest of SkyDemon's
// registration that fits SkyDemon's type, see fits.
func (p *Plan) simbriefAirframe() (SimBriefAirframe, bool) {
	if p.Registration == "" {
		return SimBriefAirframe{}, false
	}

	for _, a := range p.knownAirframes() {
		if a.fits(known(p.Type)) {
			return a, true
		}
	}

	return SimBriefAirframe{}, false
}

// simbriefPassengers are the passengers SimBrief's page is given, once
// PassengersKnown: everyone aboard, the pilot too, as SimBrief's GA
// airframes count, but without the pilot where the airframe the link
// names holds the crew in its empty weight, see simbrief.CrewInEmpty, as
// the import then reads them back, which would add one each time else. A
// pilot alone still goes as one: pax=0 isn't verified, see SimBriefLink.
func (p *Plan) simbriefPassengers() int {
	a, ok := p.simbriefAirframe()
	if !ok || !simbrief.CrewInEmpty(a.OEWKg, p.EmptyKg) {
		return p.Passengers
	}

	return max(p.BesidesPilot, min(p.Passengers, 1))
}

// simbriefAircraft is the aircraft as SimBrief's page is given it, type
// and reg, and how. The page, given reg, selects the pilot's saved
// airframe of that registration and loads its options over the link's,
// e.g. IFR and its own altitude, passengers and fuel, CONFIRMED; given
// an airframe's Internal ID as type instead, it selects that airframe
// and keeps the link's values, CONFIRMED. So of the airframes known for
// SkyDemon's registration, the newest that fits SkyDemon's type, see
// simbriefAirframe, goes by its ID, without reg; one of SimBrief's own
// airframes by SimBrief's type, e.g. C182 for SkyDemon's T182, which
// SimBrief doesn't know, with reg, so that the plan has the
// registration, not that of SimBrief's airframe: reg then likely
// selects no airframe of the pilot's, UNCONFIRMED, as their latest plan
// of it was of none. Without one that fits, valid, SkyDemon's type and
// registration go, ZZZZ left out. In both, reg is left out where an
// airframe the pilot saved of the registration, of another model, is
// known, see savedAirframes: reg would select that one and load its
// options, and its type, over the link's. The callsign goes in each.
func (p *Plan) simbriefAircraft() (string, string, simbriefNaming) {
	typ := known(p.Type)

	airframes := p.knownAirframes()
	if p.Registration == "" || len(airframes) == 0 {
		return typ, p.Registration, byRegistration
	}

	reg := p.Registration
	if len(savedAirframes(airframes)) > 0 {
		reg = ""
	}

	switch a, ok := p.simbriefAirframe(); {
	case !ok:
		return typ, reg, otherType
	case a.ID != "":
		return a.ID, "", byAirframeID
	default:
		return a.Type, reg, bySimBriefType
	}
}

// savedAirframes are those of airframes the pilot saved, of an ID.
func savedAirframes(airframes []SimBriefAirframe) []SimBriefAirframe {
	return slices.DeleteFunc(slices.Clone(airframes), func(a SimBriefAirframe) bool {
		return a.ID == ""
	})
}

// SimBriefAircraft tells how SimBrief's page is given the aircraft, see
// simbriefAircraft, for the log, e.g. "your airframe D-EXXX from
// SimBrief, by its ID".
func (p *Plan) SimBriefAircraft() string {
	typ, reg, how := p.simbriefAircraft()

	switch {
	case how == byAirframeID:
		return "your airframe " + p.Registration + " from SimBrief, by its ID"
	case how == bySimBriefType && reg == "":
		return "SimBrief's type " + typ + ", as your latest SimBrief plan of " + p.Registration +
			" was on SimBrief's own airframe, " + p.withoutRegistration()
	case how == bySimBriefType:
		return "SimBrief's type " + typ + " and the registration " + p.Registration +
			", as your latest SimBrief plan of it was on SimBrief's own airframe"
	case how == otherType && reg == "":
		return p.Registration + "'s type " + typ + ", " + p.withoutRegistration()
	case how == otherType:
		return p.otherTypeText(typ)
	default:
		return p.registrationText(typ)
	}
}

// registrationText is SimBriefAircraft's of SkyDemon's type typ and
// registration, nothing known of SimBrief's airframes of it.
func (p *Plan) registrationText(typ string) string {
	switch {
	case p.Registration == "" && typ == "":
		return "no type and no registration"
	case p.Registration == "":
		return "the type " + typ + ", without a registration"
	case typ == "":
		return p.Registration + "'s registration, without a type: " + mayLoad
	default:
		return p.Registration + "'s type " + typ + " and registration: " + mayLoad
	}
}

// mayLoad is what the log adds of SimBrief's page given reg, see
// simbriefAircraft.
const mayLoad = "SimBrief may load your airframe's options over the link's"

// otherTypeText is SimBriefAircraft's of the airframes known, all of
// SimBrief's own, see simbriefAircraft, and of other types than typ,
// SkyDemon's aircraft's, e.g. "D-EXXX's type BE36 and registration, as
// your SimBrief plan of it was on SimBrief's own airframe of another
// type, a C182: …".
func (p *Plan) otherTypeText(typ string) string {
	airframes := p.knownAirframes()

	were := "plan of it was on SimBrief's own airframe of another type, "
	if len(airframes) > 1 {
		were = "plans of it were on SimBrief's own airframes of other types, "
	}

	return p.Registration + "'s type " + typ + " and registration, as your SimBrief " + were +
		whatList(airframes) + ": " + mayLoad
}

// withoutRegistration is SimBriefAircraft's of reg left out for the
// pilot's saved airframes of the registration, see simbriefAircraft,
// e.g. "without the registration, which would select your saved airframe
// of it, a BE36, and load its options over the link's".
func (p *Plan) withoutRegistration() string {
	saved := savedAirframes(p.knownAirframes())

	which := "your saved airframe"
	if len(saved) > 1 {
		which = "one of your saved airframes"
	}

	return "without the registration, which would select " + which + " of it, " +
		whatList(saved) + ", and load its options over the link's"
}

// whatList lists the airframes for the log, e.g. "a C182, a BE36 and a
// DA40", "" for none.
func whatList(airframes []SimBriefAirframe) string {
	whats := make([]string, 0, len(airframes))
	for _, a := range airframes {
		whats = append(whats, a.what())
	}

	last := len(whats) - 1
	if last <= 0 {
		return strings.Join(whats, "")
	}

	return strings.Join(whats[:last], ", ") + " and " + whats[last]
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

// usRegistration matches a registration of the US, plain, see
// ident.PlainRegistration: an N, then a digit but 0.
var usRegistration = regexp.MustCompile(`^N[1-9]`)

// PoundsLikely reports whether the pilot of r's aircraft likely plans in
// pounds, while no SimBrief plan tells: SkyDemon shows its fuel in them,
// or it is registered in the US. US gallons alone don't tell, as many
// European aircraft show them. The units also become those of the plan
// made there.
func PoundsLikely(r *flightplan.Route) bool {
	return r.FuelShown == flightplan.FuelShownLb ||
		usRegistration.MatchString(ident.PlainRegistration(r.Aircraft.Registration))
}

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

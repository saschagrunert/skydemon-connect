// Package forms fills in VATSIM's flight plan form from a SkyDemon route,
// and SimBrief's dispatch page with the same plan: see SimBrief.
//
// VATSIM has no API to file with: its prefile page takes the plan in its
// query instead, as SimBrief's "File on VATSIM" does, and the pilot, logged
// in, checks the form and files it. The page reads an ICAO flight plan
// message from raw. Each of its fields can be given as a parameter of its
// own, which wins over raw: altitude and speed, which raw doesn't fill,
// the route without raw's speed and level, the endurance, and the remarks
// for what the form has no field for:
//
//	https://my.vatsim.net/pilots/flightplan?raw=(FPL-DEXXX-VG...)&route=DCT+5122N01156E...&altitude=2000&speed=108
//
// SkyDemon saves no names of points, no winds and no airport codes: the
// points go as coordinates, or by the official codes openAIP gave, the
// flight's time is in still air, see webplan.EET, and the aerodromes go by
// openAIP's codes, else by the sim's airports at their positions. What a
// route doesn't say, e.g. an aircraft only referred to and not found, is
// left out, for the pilot to fill in.
package forms

import (
	"cmp"
	"errors"
	"fmt"
	"math"
	"net/url"
	"regexp"
	"strconv"
	"strings"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/flightplan"
	"github.com/saschagrunert/skydemon-connect/internal/ident"
	"github.com/saschagrunert/skydemon-connect/internal/position"
	"github.com/saschagrunert/skydemon-connect/internal/simbrief"
)

// FormURL is VATSIM's prefile page.
const FormURL = "https://my.vatsim.net/pilots/flightplan"

const (
	// leadTime is how long after now the flight is planned to start, and
	// roundTo what its time is rounded up to.
	leadTime = 15 * time.Minute
	roundTo  = 5 * time.Minute
	// plannedWithin is how far ahead of now the route's own departure
	// time is taken for the off-block time, at most: one further off is
	// of another day's flight, e.g. a route flown again.
	plannedWithin = 24 * time.Hour
	// Wake turbulence categories by the maximum take-off mass, as ICAO
	// sets them: L up to 7000 kg, H from 136000 kg.
	lightMaxKg   = 7000
	heavyMinKg   = 136000
	feetPerLevel = 100
	minutesPerH  = 60
	// secondsPerDeg are the seconds of arc in a degree.
	secondsPerDeg = 3600
	maxKt         = 9999
	maxLevel      = 999
	latDegWidth   = 2
	lonDegWidth   = 3
	// dateOfFlight is item 18's indicator of the day off blocks.
	dateOfFlight = "DOF/"
	// zzzz is an aerodrome or a type without an ICAO code.
	zzzz = "ZZZZ"
	// minPoints: a departure and a destination.
	minPoints = 2
	// maxCallsign is the longest callsign of item 7.
	maxCallsign = 7
	// maxURL is the longest URL opened: ShellExecute and the URL APIs
	// behind it may take no more than 2083 characters.
	maxURL = 2000
)

// Plan is an ICAO flight plan of a route. Text fields are "" and numbers
// 0 where the route doesn't say.
type Plan struct {
	// Callsign is the registration without its dash, e.g. DEXXX.
	Callsign string
	VFR      bool
	// Type is the ICAO type designator, ZZZZ for another type, with TYP/
	// in Other. Wake is L, M or H.
	Type, Wake string
	// Equipment is item 10a, e.g. SDGLOVY, Transponder item 10b, e.g. S.
	Equipment, Transponder string
	// Departure and Destination are ICAO codes, openAIP's or the sim's,
	// ZZZZ without one, with DEP/ and DEST/ in Other.
	Departure, Destination string
	// Alternate is the route's first alternate's code, as Destination,
	// with ALTN/ in Other, "" without an alternate.
	Alternate string
	// OffBlock is the time planned for off blocks, UTC.
	OffBlock time.Time
	// SpeedKt is the true airspeed at the cruising level.
	SpeedKt int
	// LevelFt is the cruising level, a flight level with FlightLevel. VFR
	// plans give it, too, though item 15 reads VFR.
	LevelFt     int
	FlightLevel bool
	// Route is item 15 without the speed and level: the points between
	// departure and destination by their codes or as coordinates, DCT
	// alone without.
	Route string
	// PreciseRoute is Route with its coordinates to the second, e.g.
	// 503338N0071029E, as SimBrief takes them.
	PreciseRoute string
	// StepRoute is PreciseRoute with the changes of the altitude after
	// LevelFt, for SimBrief, see stepRoute: "" for none, or where they can't
	// be given. LevelChanges is whether there are any.
	StepRoute    string
	LevelChanges bool
	// EET is the total estimated elapsed time, for VATSIM, which New
	// leaves to the caller, see webplan.EET, and Endurance the time the
	// fuel on board lasts at the cruise burn.
	EET, Endurance time.Duration
	// Other is item 18, e.g. DOF/261128 REG/DEXXX.
	Other []string
	// Remarks are what the form has no field for, which it would drop from
	// item 18: DEP/, DEST/, ALTN/ and TYP/, e.g. "DEP 5052N00709E".
	Remarks string
	// Registration is SkyDemon's aircraft's, as it has it, e.g. D-EXXX,
	// "" without one or for one that isn't letters, digits and dashes,
	// for SimBrief.
	Registration string
	// Passengers are those the route's weight and balance seats, the
	// pilot among them, with PassengersKnown, for SimBrief: see
	// simbrief.Aboard.
	Passengers      int
	PassengersKnown bool
	// BesidesPilot are Passengers without the pilot, see
	// simbrief.Passengers, and EmptyKg the empty weight of SkyDemon's
	// aircraft, 0 without: for a SimBrief airframe whose empty weight
	// holds the crew, see simbriefPassengers.
	BesidesPilot int
	EmptyKg      float64
	// FuelKg is the usable fuel the route plans at the start, in kg, 0
	// where it doesn't tell, see usableFuelKg, and BaggageKg what its
	// weight and balance has on the baggage points, in kg, see
	// simbrief.Baggage: for SimBrief. SimBriefPounds is whether SimBrief
	// gets them in pounds, else in kg, which Draft leaves to the caller,
	// see SimBrief.
	FuelKg, BaggageKg float64
	SimBriefPounds    bool
	// SimBriefAirframes are the pilot's SimBrief airframes known for
	// Registration, newest first, which Draft leaves to the caller, see
	// SimBrief: none for none.
	SimBriefAirframes []SimBriefAirframe
}

var (
	errTooShort   = errors.New("a route needs a departure and a destination")
	errNoCallsign = errors.New("SkyDemon's aircraft has no registration for the callsign")
	// errLongCallsign: a flight plan's callsign, item 7, has at most
	// maxCallsign characters.
	errLongCallsign = errors.New("SkyDemon's registration makes a callsign longer than" +
		" the 7 characters of a flight plan")
	// ErrTooLong is URL's when the page's URL would be longer than maxURL.
	ErrTooLong = errors.New("the route has too many points for VATSIM's form")
)

// New is the plan of r, for an off-block time after now, with the
// aerodromes of SkyDemon's route looked up among airports. codes are the
// official codes of r's points, an aerodrome's ICAO code or a navaid's
// identifier, by index, "" for a point without, e.g. from openAIP, and
// after them that of r's first alternate, if any: the route names a point
// by its code instead of its coordinates, and the departure, destination
// and alternate are their aerodromes' codes before the sim's. nil is
// none.
func New(r *flightplan.Route, airports []position.Airport, codes []string,
	now time.Time,
) (Plan, error) {
	p, err := Draft(r, airports, codes, now)

	switch {
	case err != nil:
		return Plan{}, err
	case p.Callsign == "":
		return Plan{}, errNoCallsign
	case len(p.Callsign) > maxCallsign:
		return Plan{}, fmt.Errorf("%w: %s", errLongCallsign, p.Callsign)
	}

	return p, nil
}

// Draft is the plan New makes, also of an aircraft without a callsign
// for a flight plan, which SimBrief doesn't need: the pilot types one in
// there. Callsign is then "", or longer than a flight plan's, which
// SimBrief leaves out.
func Draft(r *flightplan.Route, airports []position.Airport, codes []string,
	now time.Time,
) (Plan, error) {
	if len(r.Points) < minPoints {
		return Plan{}, errTooShort
	}

	// Not always the route's own, as SkyDemon's Level may be MSL with
	// altitudes for the legs, or one that none of them is at.
	level, flightLevel := r.PlannedLevel()

	p := Plan{
		Callsign:     callsign(r.Aircraft.Registration),
		VFR:          r.VFR,
		Type:         "",
		Wake:         wake(r.Equipment.MaxWeightKg),
		Equipment:    "",
		Transponder:  "",
		Departure:    "",
		Destination:  "",
		Alternate:    "",
		OffBlock:     offBlock(now, r.Departure),
		SpeedKt:      tas(r.Performance, level),
		LevelFt:      level,
		FlightLevel:  flightLevel && !r.VFR,
		Route:        "",
		PreciseRoute: "",
		StepRoute:    "",
		LevelChanges: changesLevel(r.Points[1:]),
		Endurance:    endurance(r, level),
		Other:        nil,
		Remarks:      "",
		Registration: registration(r.Aircraft.Registration),
		FuelKg:       usableFuelKg(r),
		BaggageKg:    simbrief.Baggage(r.Loads),
	}

	p.seat(r)

	p.Equipment, p.Transponder = equipment(r.Equipment)

	p.Route = route(r.Points, codes, coordinates)
	p.PreciseRoute = route(r.Points, codes, preciseCoordinates)
	// A lower first leg is mostly part of the climb, in which SimBrief
	// ignores a change: it would plan all of the flight at that leg's.
	if r.Points[1].LevelFt == level {
		p.StepRoute = stepRoute(r.Points, codes)
	}

	p.name(r, airports, codes)

	return p, nil
}

// LeaveAt has p go off blocks at off, UTC, to the minute, also in item 18.
func (p *Plan) LeaveAt(off time.Time) {
	p.OffBlock = off.UTC().Truncate(time.Minute)

	for i, one := range p.Other {
		if strings.HasPrefix(one, dateOfFlight) {
			p.Other[i] = p.dof()
		}
	}
}

// remarks are DEP/, DEST/, ALTN/ and TYP/ for the form's remarks, which
// has no fields for them, e.g. "DEP 5052N00709E".
func remarks(dep, dest, alternate, typ string) string {
	var out []string

	for _, kv := range [][2]string{
		{"DEP", dep}, {"DEST", dest}, {"ALTN", alternate}, {"TYP", typ},
	} {
		if kv[1] != "" {
			out = append(out, kv[0]+" "+kv[1])
		}
	}

	return strings.Join(out, " ")
}

// URL is VATSIM's prefile page filled in with the plan, ErrTooLong when it
// would be longer than maxURL.
//
// The page fills its fields from raw, and from parameters of their own,
// which win. raw doesn't fill the altitude and the speed, and takes its
// item 15 whole into the route, speed and level too. So these go as
// fields of their own, and raw's item 15 is only DCT. What the plan
// doesn't know, e.g. the type of an aircraft not found, goes as an
// empty field, and raw has a placeholder there. The page keeps the values
// it was last opened with for fields the URL leaves out, so the others
// are always given, empty where the plan has none. raw and route come
// last: should anything cut the URL, it cuts them.
func (p *Plan) URL() (string, error) {
	params := [][2]string{
		{"aircraft", p.Type},
		{"wake_category", p.Wake},
		{"equipment", p.Equipment},
		{"transponder", p.Transponder},
		{"altitude", positive(p.LevelFt)},
		{"speed", positive(p.SpeedKt)},
		{"enroute_time", duration(p.EET)},
		{"fuel_time", duration(p.Endurance)},
		{"alternate", p.Alternate},
		{"rmk", p.Remarks},
		{"pbn", p.other("PBN")},
		{"nav", p.other("NAV")},
		{"com", p.other("COM")},
		{"code", p.other("CODE")},
		{"raw", p.message("DCT")},
		{"route", p.Route},
	}

	return pageURL(FormURL, params, ErrTooLong)
}

// pageURL is page with params as its query, name=value in their order,
// for the browser to open: tooLong when it would be longer than maxURL.
func pageURL(page string, params [][2]string, tooLong error) (string, error) {
	parts := make([]string, 0, len(params))
	for _, kv := range params {
		// Spaces as +, which the pages read as spaces.
		parts = append(parts, kv[0]+"="+url.QueryEscape(kv[1]))
	}

	u := page + "?" + strings.Join(parts, "&")
	if len(u) > maxURL {
		return "", tooLong
	}

	return u, nil
}

// Placeholders in raw for what the plan doesn't know, valid in the
// message, which the URL's empty fields of their own clear in the form.
const (
	typeUnknown      = zzzz
	wakeUnknown      = "L"
	equipmentUnknown = "N"
	speedUnknown     = "N0000"
	levelUnknown     = "A000"
	timeUnknown      = "0000"
)

// Message is the plan as an ICAO flight plan message, an item a line, for
// the pilot to paste where a network takes one, e.g. IVAO: with the points
// in item 15, and placeholders for what Missing tells. As ICAO's, it has
// no item 19, so neither Endurance nor Passengers.
func (p *Plan) Message() string { return p.message(p.Route) }

// Missing is what the plan doesn't know and Message has a placeholder for,
// each with that, e.g. "aircraft type (ZZZZ)", for the pilot to correct.
func (p *Plan) Missing() []string {
	var out []string

	for _, item := range []struct {
		missing    bool
		name, with string
	}{
		{p.Type == "", "aircraft type", typeUnknown},
		{p.Wake == "", "wake category", wakeUnknown},
		{p.Equipment == "", "equipment", equipmentUnknown},
		{p.speed() == "", "speed", speedUnknown},
		{p.level() == "", "level", levelUnknown},
		{duration(p.EET) == "", "flight time", timeUnknown},
	} {
		if item.missing {
			out = append(out, item.name+" ("+item.with+")")
		}
	}

	return out
}

// dof is item 18's date of the flight.
func (p *Plan) dof() string { return dateOfFlight + p.OffBlock.Format("060102") }

// message is the plan as an ICAO flight plan message, an item a line,
// with route as item 15's route, and placeholders where the plan doesn't
// know.
func (p *Plan) message(route string) string {
	rules := "I"
	if p.VFR {
		rules = "V"
	}

	other := strings.Join(p.Other, " ")
	// New always gives DOF/, but a plan may be made by hand: ICAO's
	// item 18 is then 0.
	if other == "" {
		other = "0"
	}

	alternate := ""
	if p.Alternate != "" {
		alternate = " " + p.Alternate
	}

	// Items 13 and 16 have a time, also of a plan without one, as ICAO
	// asks.
	return fmt.Sprintf("(FPL-%s-%sG\n-%s/%s-%s/%s\n-%s%s\n-%s%s %s\n-%s%s%s\n-%s)",
		p.Callsign, rules,
		cmp.Or(p.Type, typeUnknown), cmp.Or(p.Wake, wakeUnknown),
		cmp.Or(p.Equipment, equipmentUnknown), cmp.Or(p.Transponder, equipmentUnknown),
		p.Departure, cmp.Or(clock(p, "1504"), timeUnknown),
		cmp.Or(p.speed(), speedUnknown), cmp.Or(p.level(), levelUnknown), route,
		p.Destination, cmp.Or(duration(p.EET), timeUnknown), alternate, other)
}

// name fills in the codes of r's aerodromes, among airports and codes, see
// New, and of its aircraft's type, and Other and Remarks, which have what
// has no code.
func (p *Plan) name(r *flightplan.Route, airports []position.Airport, codes []string) {
	first, last := r.Points[0], r.Points[len(r.Points)-1]
	dep, depPos := aerodrome(first, codeAt(codes, 0), airports)
	dest, destPos := aerodrome(last, codeAt(codes, len(r.Points)-1), airports)
	p.Departure, p.Destination = dep, dest

	alt, altPos := Alternate(r, codeAt(codes, len(r.Points)), airports)
	p.Alternate = alt

	typ, typText := aircraftType(r.Aircraft.Type, r.Aircraft.Name)
	p.Type = typ

	e := r.Equipment

	p.Other = item18(
		"PBN/"+word(e.PBN), "NAV/"+text(e.NAV), "COM/"+text(e.COM),
		"DEP/"+depPos, "DEST/"+destPos, p.dof(),
		"REG/"+p.Callsign, "TYP/"+typText, "CODE/"+ident.HexCode(e.HexCode),
		"ALTN/"+altPos,
	)

	p.Remarks = remarks(depPos, destPos, altPos, typText)
}

// Alternate is the code of r's first alternate, as the forms have it, by
// code, its official one, and airports, see New, and its position for
// ALTN/ with ZZZZ, for one without a code: "" without an alternate.
func Alternate(
	r *flightplan.Route, code string, airports []position.Airport,
) (string, string) {
	alt := r.Alternate()
	if alt == nil {
		return "", ""
	}

	return aerodrome(*alt, code, airports)
}

// offBlock is the route's departure time planned, to the minute, in UTC,
// if it is no sooner than leadTime after now, and within plannedWithin
// of now, e.g. SimBrief's off-block time; else leadTime after now,
// rounded up to roundTo.
func offBlock(now, planned time.Time) time.Time {
	off := now.UTC().Add(leadTime)

	if !planned.IsZero() {
		// Compared as told: a minute cut off may fall short of the lead.
		at := planned.UTC().Truncate(time.Minute)
		if !at.Before(off) && at.Sub(now) <= plannedWithin {
			return at
		}
	}

	if rounded := off.Truncate(roundTo); rounded.Before(off) {
		off = rounded.Add(roundTo)
	}

	return off
}

// positive is n as text, "" for 0.
func positive(n int) string {
	if n <= 0 {
		return ""
	}

	return strconv.Itoa(n)
}

// duration is d as hhmm, "" for 0.
func duration(d time.Duration) string {
	if d <= 0 {
		return ""
	}

	return hhmm(d)
}

// other is the text of an indicator of item 18, e.g. B2 of PBN/B2, ""
// without.
func (p *Plan) other(indicator string) string {
	for _, e := range p.Other {
		if rest, ok := strings.CutPrefix(e, indicator+"/"); ok {
			return rest
		}
	}

	return ""
}

// speed is item 15's cruising speed, e.g. N0108, "" without.
func (p *Plan) speed() string {
	if p.SpeedKt <= 0 {
		return ""
	}

	return fmt.Sprintf("N%04d", min(p.SpeedKt, maxKt))
}

// level is item 15's cruising level: VFR, A020 or F055, "" without.
func (p *Plan) level() string {
	switch {
	case p.VFR:
		return "VFR"
	case p.LevelFt <= 0:
		return ""
	case p.FlightLevel:
		return fmt.Sprintf("F%03d", min(levelOf(p.LevelFt), maxLevel))
	default:
		return fmt.Sprintf("A%03d", min(levelOf(p.LevelFt), maxLevel))
	}
}

// levelOf is ft in hundreds of feet, as item 15 has a level, rounded to
// the nearest: 2450 ft is A025, not A024.
func levelOf(ft int) int { return (ft + feetPerLevel/2) / feetPerLevel }

// callsign is a registration as a callsign: D-EXXX is DEXXX.
func callsign(registration string) string { return word(registration) }

// regRE matches a registration as SimBrief takes it: letters and digits,
// with at most two dashes between them, e.g. D-EXXX or N123AB; how many
// letters and digits, see registration.
var regRE = regexp.MustCompile(`^[A-Z0-9]+(?:-[A-Z0-9]+){0,2}$`)

// registration is SkyDemon's registration in capitals, "" for one regRE
// doesn't match or of more than maxCallsign letters and digits.
func registration(r string) string {
	r = strings.ToUpper(strings.TrimSpace(r))
	if !regRE.MatchString(r) || len(strings.ReplaceAll(r, "-", "")) > maxCallsign {
		return ""
	}

	return r
}

// typeRE matches an ICAO type designator.
var typeRE = regexp.MustCompile(`^[A-Z][A-Z0-9]{1,3}$`)

// aircraftType is the type for item 9, and for TYP/ one that is no ICAO
// designator, e.g. SkyDemon's "DA 40": ZZZZ then. Where the pilot
// entered ZZZZ itself, TYP/ has the aircraft's name. Without a text for TYP/,
// which ICAO asks for beside ZZZZ, no type is known.
func aircraftType(s, name string) (string, string) {
	s = strings.ToUpper(strings.TrimSpace(s))

	switch {
	case s == zzzz:
		s = name
	case typeRE.MatchString(s):
		return s, ""
	}

	s = text(s)
	if s == "" {
		return "", ""
	}

	return zzzz, s
}

// wake is the wake turbulence category of a maximum take-off mass, "" when
// not known.
func wake(maxKg float64) string {
	switch {
	case maxKg <= 0:
		return ""
	case maxKg <= lightMaxKg:
		return "L"
	case maxKg < heavyMinKg:
		return "M"
	default:
		return "H"
	}
}

// equipment is items 10a and 10b. S, VHF radio, VOR and ILS together, is
// added where SkyDemon lists all three, as V, O and L: SkyDemon's aircraft
// setup has no S of its own. Each is "" when SkyDemon has none; 10b is N,
// no transponder, only beside a 10a.
func equipment(aboard flightplan.Equipment) (string, string) {
	comnav, surveillance := word(aboard.COMNAV), word(aboard.Surveillance)

	if comnav != "" && !strings.Contains(comnav, "S") && strings.Contains(comnav, "V") &&
		strings.Contains(comnav, "O") && strings.Contains(comnav, "L") {
		comnav = "S" + comnav
	}

	if surveillance == "" && comnav != "" {
		surveillance = "N"
	}

	return comnav, surveillance
}

// icaoRE matches an ICAO location indicator; the sim's codes of airports
// without one, such as 1N7 or DE-0123, don't.
var icaoRE = regexp.MustCompile(`^[A-Z]{4}$`)

// aerodrome is the ICAO code of an aerodrome of the route: its official
// code, if it is one, else the sim's airport's at it, else ZZZZ and the
// point's position for DEP/, DEST/ or ALTN/.
func aerodrome(p flightplan.Point, code string, airports []position.Airport) (string, string) {
	if p.Aerodrome {
		if icaoRE.MatchString(code) {
			return code, ""
		}

		if a, ok := position.NearestAirport(airports, p.Lat, p.Lon, icaoRE.MatchString); ok {
			return a.Ident, ""
		}
	}

	return zzzz, coordinates(p.Lat, p.Lon)
}

// seat sets who r seats, and the empty weight of its aircraft.
func (p *Plan) seat(r *flightplan.Route) {
	p.Passengers, p.PassengersKnown = simbrief.Aboard(r.Loads)
	p.BesidesPilot, _ = simbrief.Passengers(r.Loads)

	if r.Profile != nil {
		p.EmptyKg = r.Profile.EmptyKg
	}
}

// route is item 15's route: the points between the first and the last,
// each by its code, else as coordinates as coords writes them, joined by
// DCT.
func route(points []flightplan.Point, codes []string,
	coords func(lat, lon float64) string,
) string {
	return direct(routePoints(points, codes, coords))
}

// direct is item 15 of points, each from the one before on DCT.
func direct(points []routePoint) string {
	names := make([]string, len(points))
	for i, pt := range points {
		names[i] = pt.name
	}

	return strings.TrimSpace("DCT " + strings.Join(names, " DCT "))
}

// routePoint is a point as item 15 names it, and which of the route's it
// is, by its index.
type routePoint struct {
	index int
	name  string
}

// routePoints are the points route names, see there.
func routePoints(points []flightplan.Point, codes []string,
	coords func(lat, lon float64) string,
) []routePoint {
	var parts []routePoint

	// A point that rounds to the one before it is left out, as is one of
	// the same code as the one before, or one next to the departure or the
	// destination that rounds to it without a code or has its code in
	// codes, e.g. SkyDemon's aerodrome listed twice: the same point twice
	// is no route. A point of another code, e.g. a VOR on the airfield,
	// stays, and so does the departure or the destination passed over in
	// between; the plan's own, which may be the sim's codes, aren't
	// compared.
	n := len(points) - 1
	written := func(i int) string { return coords(points[i].Lat, points[i].Lon) }
	same := func(i, end int) bool {
		name := pointName(written(i), i, codes)

		return name == written(end) || name == pointName(written(end), end, codes)
	}

	first, last := 1, n-1
	for first <= last && same(first, 0) {
		first++
	}

	for first <= last && same(last, n) {
		last--
	}

	previous, previousName := "", ""

	for i := first; i <= last; i++ {
		c := written(i)

		name := pointName(c, i, codes)
		if c == previous || name == previousName {
			continue
		}

		previous, previousName = c, name
		parts = append(parts, routePoint{index: i, name: name})
	}

	return parts
}

// pointName is the route's name of the point of index i, at coordinates
// c: its code, if it has one item 15 takes, else c.
func pointName(c string, i int, codes []string) string {
	if code := codeAt(codes, i); codeRE.MatchString(code) {
		return code
	}

	return c
}

// codeAt is the code of the point of index i, "" without.
func codeAt(codes []string, i int) string {
	if i < len(codes) {
		return codes[i]
	}

	return ""
}

// codeRE matches a code item 15 takes for a point, 2 to 5 letters and
// digits from a letter: a navaid's designator, or an aerodrome's ICAO
// code, which VATSIM takes too. One that isn't, e.g. with a dash, goes as
// coordinates.
var codeRE = regexp.MustCompile(`^[A-Z][A-Z0-9]{1,4}$`)

// coordinates is a position as ICAO writes significant points, degrees and
// minutes: 5122N01156E.
func coordinates(lat, lon float64) string { return coordinatesIn(lat, lon, minutesPerH) }

// preciseCoordinates is coordinates to the second: 503338N0071029E.
func preciseCoordinates(lat, lon float64) string {
	return coordinatesIn(lat, lon, secondsPerDeg)
}

// coordinatesIn is coordinates in whole units of a degree, perDeg of
// them: minutesPerH for minutes, secondsPerDeg for seconds.
func coordinatesIn(lat, lon float64, perDeg int) string {
	return angle(lat, latDegWidth, perDeg, "N", "S") + angle(lon, lonDegWidth, perDeg, "E", "W")
}

// angle is degrees, then minutes and, for secondsPerDeg units a degree,
// seconds, rounded to the unit, so that 59.5" carries into the minute,
// and on into the degree; then the hemisphere.
func angle(v float64, degWidth, perDeg int, pos, neg string) string {
	rounded, negative := position.Units(v, float64(perDeg), math.Round)
	units := int(rounded)

	hemi := pos
	if negative {
		hemi = neg
	}

	var b strings.Builder

	_, _ = fmt.Fprintf(&b, "%0*d", degWidth, units/perDeg)

	// Each place below the degree, minutes then seconds, is of 60.
	for per := perDeg / minutesPerH; per >= 1; per /= minutesPerH {
		_, _ = fmt.Fprintf(&b, "%02d", units/per%minutesPerH)
	}

	return b.String() + hemi
}

// tas is the cruise profile's true airspeed at a level, in whole knots,
// 0 without the profile. An indicated one is made true by the usual 2 %
// per 1000 ft.
func tas(perf *flightplan.Performance, levelFt int) int {
	kt, _ := perf.TrueAirspeedAt(levelFt)

	return int(math.Round(kt))
}

// maxHHMM is the longest time hhmm shows, 99:59.
const maxHHMM = 99*time.Hour + 59*time.Minute

// InHours is a time of hours to the minute, at most maxHHMM: a speed or
// burn of almost 0 gives one too long for a Duration, even infinite.
func InHours(hours float64) time.Duration {
	return time.Duration(min(hours, maxHHMM.Hours()) * float64(time.Hour)).Round(time.Minute)
}

// usableFuelKg is the fuel r plans at the start, all tanks together, as
// the EFB app's Load loads it, less the unusable fuel of r's aircraft,
// in kg: SimBrief plans usable fuel, which its import tops up with the
// unusable fuel again, see simbrief.Loads. Fuel in litres goes by the
// density of the aircraft's fuel, e.g. 0.84 kg/L for diesel. 0 where r
// doesn't tell: without fuel, for litres only assumed, see
// flightplan.Route.FuelUnitKnown, or a fuel of no known density, as the
// EFB app's takeoff mass has it.
func usableFuelKg(r *flightplan.Route) float64 {
	fuel := r.Fuel()
	if r.Profile != nil {
		fuel -= r.Profile.FuelUnusable
	}

	switch {
	case fuel <= 0:
		return 0
	case r.FuelMass:
		return fuel
	case !r.FuelUnitKnown || r.Profile == nil:
		return 0
	}

	return fuel * r.Profile.FuelKgPerL
}

// endurance is how long the fuel of the weight and balance, less the
// taxi fuel and the aircraft's unusable fuel, which SkyDemon's tanks hold
// too, see usableFuelKg, lasts at the cruise burn at a level, to the
// minute, as the EFB app's pilot log shows it, at most maxHHMM: 0
// without.
func endurance(r *flightplan.Route, levelFt int) time.Duration {
	c, ok := r.Performance.CruiseAt(levelFt)
	if !ok || c.Burn <= 0 {
		return 0
	}

	fuel := r.Fuel() - r.Performance.TaxiFuel
	if r.Profile != nil {
		fuel -= r.Profile.FuelUnusable
	}

	if fuel <= 0 {
		return 0
	}

	return InHours(fuel / c.Burn)
}

// hhmm is a duration as hours and minutes, 0130.
func hhmm(d time.Duration) string {
	m := int(d.Round(time.Minute) / time.Minute)

	return fmt.Sprintf("%02d%02d", m/minutesPerH, m%minutesPerH)
}

// item18 is item 18 of the elements given, each INDICATOR/text, without
// those whose text is empty.
func item18(elements ...string) []string {
	var out []string

	for _, e := range elements {
		if !strings.HasSuffix(e, "/") {
			out = append(out, e)
		}
	}

	return out
}

// unsafeRE matches what may not stand in a field of a flight plan message,
// e.g. a dash or a slash: anything but letters, digits and spaces.
var unsafeRE = regexp.MustCompile(`[^A-Z0-9 ]+`)

// text is s in capitals, without what a field may not hold, with single
// spaces.
func text(s string) string {
	return strings.Join(strings.Fields(unsafeRE.ReplaceAllString(strings.ToUpper(s), "")), " ")
}

// word is text without spaces: D-EXXX is DEXXX.
func word(s string) string { return strings.ReplaceAll(text(s), " ", "") }

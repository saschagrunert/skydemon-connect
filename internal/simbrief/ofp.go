package simbrief

// This file holds all that the package assumes about SimBrief's fetcher
// and its flight plans (OFPs), and what of them goes into SkyDemon's
// route, so that it can be adjusted in one place. What was tried with
// SimBrief, opened in SkyDemon, or is as SkyDemon itself writes it, is
// CONFIRMED; what only SimBrief's documentation and third-party clients
// show is UNCONFIRMED.

import (
	"bytes"
	"cmp"
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"net/url"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/flightplan"
	"github.com/saschagrunert/skydemon-connect/internal/ident"
	"github.com/saschagrunert/skydemon-connect/internal/position"
	"github.com/saschagrunert/skydemon-connect/internal/route"
)

const (
	// defaultBaseURL is SimBrief's fetcher of a pilot's latest OFP, public,
	// without a key, CONFIRMED: it answers an OFP with 200.
	defaultBaseURL = "https://www.simbrief.com/api/xml.fetcher.php"
	// successStatus is fetch.status of an OFP, CONFIRMED.
	successStatus = "Success"
	// errorPrefix starts fetch.status of a refusal, CONFIRMED, e.g.
	// "Error: Unknown UserID".
	errorPrefix = "Error:"
)

// fetchURL is the URL of the latest OFP of u, as JSON, of app, see New:
// userid= for a pilot ID, username= for a name. CONFIRMED: json=1 for
// JSON rather than XML, and userid=. UNCONFIRMED: username=, which
// SimBrief's documentation names. client= names the app, as SimBrief's
// documentation asks of each request.
func fetchURL(base string, u User, app string) string {
	query := url.Values{}
	query.Set("json", "1")
	query.Set("client", app)

	if u.id {
		query.Set("userid", u.value)
	} else {
		query.Set("username", u.value)
	}

	return base + "?" + query.Encode()
}

// LatestURL is where the latest OFP of u is, for app, see fetchURL: for a
// web page, whose browser asks. It names u, so it is for no log.
func LatestURL(u User, app string) string { return fetchURL(defaultBaseURL, u, app) }

// apiStatus is the part of every answer that tells whether it holds an
// OFP. CONFIRMED, also with fetch's userid, static_id and time, unused,
// for an OFP, where static_id is {}, and for a refusal:
//
//	{"fetch":{"userid":"","static_id":"","status":"Error: Unknown UserID","time":"0.0004"}}
//
// UNCONFIRMED whether SimBrief answers a refusal with 200 or 400: either
// is read.
type apiStatus struct {
	Fetch struct {
		Status text `json:"status"`
	} `json:"fetch"`
}

// refusal is what SimBrief says in body instead of an OFP, see
// apiStatus.refusal; "" for an answer that isn't SimBrief's JSON.
func refusal(body []byte) (string, bool) {
	var s apiStatus

	if !decodes(json.Unmarshal(body, &s)) {
		return "", false
	}

	return s.refusal()
}

// refusal is what SimBrief says instead of an OFP, without its "Error:",
// e.g. "Unknown UserID"; "" for an OFP. ok is whether it says anything
// at all.
func (s *apiStatus) refusal() (string, bool) {
	status := strings.TrimSpace(string(s.Fetch.Status))

	switch {
	case status == "":
		return "", false
	case strings.EqualFold(status, successStatus):
		return "", true
	}

	message := strings.TrimSpace(strings.TrimPrefix(status, errorPrefix))
	if message == "" {
		message = "no plan"
	}

	return oneLine(message, maxMessage), true
}

// success reports whether the answer is an OFP.
func (s *apiStatus) success() bool {
	return strings.EqualFold(strings.TrimSpace(string(s.Fetch.Status)), successStatus)
}

// Messages of SimBrief's refusals, after "Error:". CONFIRMED: SimBrief
// says them for a pilot ID it doesn't know, and for one without an OFP,
// e.g. {"fetch":{"userid":"123456","static_id":"","status":"Error: No
// flight plan on file for the specified user","time":"0.0002"}}.
// UNCONFIRMED: an unknown username is said alike, "Unknown User...".
const (
	unknownUserMessage = "Unknown User"
	noPlanMessage      = "No flight plan on file"
)

// refusedError is the error of SimBrief's refusal of the message:
// ErrUnknownUser, ErrNoPlan, else ErrRefused with the message.
func refusedError(message string) error {
	lower := strings.ToLower(message)

	switch {
	case strings.HasPrefix(lower, strings.ToLower(unknownUserMessage)):
		return ErrUnknownUser
	case strings.HasPrefix(lower, strings.ToLower(noPlanMessage)):
		return ErrNoPlan
	}

	return fmt.Errorf("%w: %s", ErrRefused, message)
}

// apiOFP is the part of an OFP that is used, of the many sections, e.g.
// also weather and NOTAMs, which are left alone. CONFIRMED: SimBrief
// makes its JSON from its XML, so numbers come as strings, and an empty
// value as {}: see number and text. Unused, e.g.: general.route and
// aircraft's name. A SID's or STAR's fixes, CONFIRMED wpts, flagged with
// is_sid_star "1" or reached via its name, are left out of an IFR route
// but the SID's last, see procedures, which tells them.
type apiOFP struct {
	apiStatus

	Params struct {
		RequestID text `json:"request_id"`
		// UserID is the pilot ID of the pilot whose OFP it is, e.g.
		// 123456, UNCONFIRMED: as SimBrief's examples have it.
		UserID text `json:"user_id"`
		// Units are the fuel's and the weights', "kgs" or "lbs",
		// CONFIRMED kgs.
		Units text `json:"units"`
		// TimeGenerated is when SimBrief made the OFP, in seconds since
		// 1970 (Unix time), UNCONFIRMED: as SimBrief's examples have it.
		TimeGenerated instant `json:"time_generated"`
	} `json:"params"`
	// Times are the flight's times planned, in Unix time: sched_out off
	// blocks, CONFIRMED as the Departure SimBrief's plan shows, in UTC,
	// and sched_off the takeoff, 20 minutes later in that plan; and
	// est_time_enroute how long it is from the takeoff to the landing,
	// UNCONFIRMED: as OFPs others published have it.
	Times struct {
		SchedOut   instant `json:"sched_out"`
		SchedOff   instant `json:"sched_off"`
		EstEnroute span    `json:"est_time_enroute"`
	} `json:"times"`
	// Fuel's plan_ramp is the block fuel planned, taxi the part of it for
	// taxiing, which SimBrief's takeoff weight is without, enroute_burn
	// what is burned from the takeoff to the landing, alternate_burn what
	// on the way on to the alternate, and max_tanks what the airframe's
	// tanks hold, in Units, all UNCONFIRMED: the last three as OFPs others
	// published have them.
	Fuel struct {
		PlanRamp      number `json:"plan_ramp"`
		Taxi          number `json:"taxi"`
		EnrouteBurn   number `json:"enroute_burn"`
		AlternateBurn number `json:"alternate_burn"`
		MaxTanks      number `json:"max_tanks"`
	} `json:"fuel"`
	Weights     apiWeights `json:"weights"`
	Origin      apiAirport `json:"origin"`
	Destination apiAirport `json:"destination"`
	// Alternate is the destination's alternate, UNCONFIRMED: an airport
	// as the destination is, with cruise_altitude, the cruise altitude
	// to it, in feet; of several, as SimBrief plans up to four, the
	// first.
	Alternate firstOf[apiAlternate] `json:"alternate"`
	General   struct {
		// InitialAltitude is the cruise altitude, in feet, CONFIRMED.
		InitialAltitude number `json:"initial_altitude"`
		// CruiseTAS is the cruise's true airspeed planned, in knots,
		// UNCONFIRMED: as third-party clients read it, not in the OFPs
		// tried here.
		CruiseTAS number `json:"cruise_tas"`
		// StepClimbs are the departure and InitialAltitude, then each
		// point the altitude changes at, also down, and the altitude
		// from there on, in hundreds of feet of four digits, CONFIRMED
		// without changes, e.g. "EDKB/0055"; with them UNCONFIRMED, as
		// OFPs others published have it, "EDKB/0060/NVO/0070", the same
		// ones as atc's route there, see climbSteps.
		StepClimbs text `json:"stepclimb_string"`
		// RouteDistance is the way along the navlog, with the SID's and the
		// STAR's fixes, in NM, CONFIRMED.
		RouteDistance number `json:"route_distance"`
	} `json:"general"`
	ATC struct {
		// FlightRules is ICAO's item 8: I or V, CONFIRMED, Y or Z
		// UNCONFIRMED.
		FlightRules text `json:"flight_rules"`
		// Route is ICAO's item 15, which starts with the cruise speed and
		// level, CONFIRMED, e.g. N0120A035 for 3,500 ft or N0137F055 for
		// FL55: see icaoLevel. A change on the way is at a point of it,
		// e.g. NVO/N0135F070, UNCONFIRMED: as OFPs others published have
		// it, some with the SID's and the STAR's names, see routeMarks.
		// route_ifps, unused, is the same but for those names.
		Route text `json:"route"`
	} `json:"atc"`
	Aircraft struct {
		// Registration is SimBrief's airframe's, CONFIRMED, also its
		// default airframe's own, e.g. N040SB for a DA40; SimBrief keeps
		// a saved airframe's without dashes, CONFIRMED, e.g. DEXXX for
		// D-EXXX, so it is matched whatever its dashes.
		Registration text `json:"reg"`
		// ICAO is its ICAO type designator, e.g. C182: icao_code,
		// CONFIRMED, as apiAirframe reads it; else icaocode, which
		// SimBrief's OFP documents too, UNCONFIRMED without icao_code.
		ICAO     text `json:"icao_code"`
		ICAOCode text `json:"icaocode"`
		// BaseType is SimBrief's type the airframe is of, e.g. C182,
		// CONFIRMED, as the ICAO type may be the pilot's own, see
		// AirframeType.
		BaseType text `json:"base_type"`
		// InternalID is the SimBrief airframe's Internal ID, as its
		// options show it, of the pilot ID, an underscore and a number,
		// e.g. 123456_1582090020, with IsCustom "1" for one the pilot
		// saved, CONFIRMED, see AirframeID.
		InternalID text `json:"internal_id"`
		IsCustom   text `json:"is_custom"`
	} `json:"aircraft"`
	// Navlog's fixes are CONFIRMED an array, the origin not among them,
	// the destination the last; one fix alone, UNCONFIRMED, is taken
	// too.
	Navlog apiNavlog `json:"navlog"`
}

// apiNavlog holds the OFP's fixes: an object with them, as fix, or, in the
// second form of SimBrief's JSON, json=v2, the array of them itself. The
// app never asks for that one, but a pilot may have saved a plan so, as
// OFPs others published show. It has its times as text, see instant and
// span, and its alternates always as an array, see firstOf.
type apiNavlog struct {
	Fixes fixes
}

// UnmarshalJSON reads the fixes of either form; anything else has none.
func (n *apiNavlog) UnmarshalJSON(b []byte) error {
	*n = apiNavlog{}

	if bytes.HasPrefix(bytes.TrimSpace(b), []byte("[")) {
		return n.Fixes.UnmarshalJSON(b)
	}

	var object struct {
		Fixes fixes `json:"fix"`
	}

	err := json.Unmarshal(b, &object)
	if !decodes(err) {
		return fmt.Errorf("navlog: %w", err)
	}

	n.Fixes = object.Fixes

	return nil
}

// apiWeights are the payload planned, in the OFP's units, UNCONFIRMED:
// pax_count passengers, pax_weight each, and cargo, the bags and freight
// together, which payload, if given, is the sum of; oew is the
// aircraft's empty weight, which a GA airframe's plan was seen to give
// without the pilot, its one passenger the pilot, see crewInOEW;
// max_tow_struct is its maximum takeoff weight, while max_tow, unused, may
// be lower for the runway.
type apiWeights struct {
	OEW          number `json:"oew"`
	MaxTOWStruct number `json:"max_tow_struct"`
	PaxCount     number `json:"pax_count"`
	PaxWeight    number `json:"pax_weight"`
	Cargo        number `json:"cargo"`
	Payload      number `json:"payload"`
}

// apiAirport is the origin or the destination. CONFIRMED: their
// positions in decimal degrees, as strings, and plan_rwy, the runway
// planned, e.g. "14L". UNCONFIRMED: trans_alt, the transition altitude in
// feet, which SimBrief's OFP is known to have, but none of the OFPs tried
// here.
type apiAirport struct {
	ICAOCode text   `json:"icao_code"`
	Lat      number `json:"pos_lat"`
	Lon      number `json:"pos_long"`
	TransAlt number `json:"trans_alt"`
	Runway   text   `json:"plan_rwy"`
}

// apiAlternate is the alternate: an airport, the cruise altitude to it, in
// feet, and ete, how long it is there from the destination, UNCONFIRMED: as
// OFPs others published have it.
type apiAlternate struct {
	apiAirport

	CruiseAltitude number `json:"cruise_altitude"`
	ETE            span   `json:"ete"`
}

// firstOf is a value given as itself, or as an array of them, as
// SimBrief's conversion from XML makes of an element given several
// times, of which it is the first, ok without: none for anything else,
// e.g. {} or [].
type firstOf[T any] struct {
	v  T
	ok bool
}

// UnmarshalJSON reads a value, or the first of an array; anything else,
// e.g. {} for an empty value, or one that can't be read, is none, never
// an error: what it holds, e.g. the alternate, is no part of the route.
func (f *firstOf[T]) UnmarshalJSON(b []byte) error {
	*f = firstOf[T]{}

	b, ok := firstElement(bytes.TrimSpace(b))
	if !ok || !hasKeys(b) {
		return nil
	}

	var v T

	if decodes(json.Unmarshal(b, &v)) {
		*f = firstOf[T]{v: v, ok: true}
	}

	return nil
}

// firstElement is the first element of b, an array, or b itself, which
// isn't one: ok is false for an empty array, or one that isn't JSON.
func firstElement(b []byte) ([]byte, bool) {
	if !bytes.HasPrefix(b, []byte("[")) {
		return b, true
	}

	var all []json.RawMessage

	ok := json.Unmarshal(b, &all) == nil && len(all) > 0
	if !ok {
		return nil, false
	}

	return bytes.TrimSpace(all[0]), true
}

// hasKeys reports whether b is an object of at least one key: not {},
// SimBrief's empty value.
func hasKeys(b []byte) bool {
	var keys map[string]json.RawMessage

	return json.Unmarshal(b, &keys) == nil && len(keys) > 0
}

// apiFix is a fix of the navlog, in the order flown. CONFIRMED: ident,
// name, type, the position in decimal degrees and altitude_feet, all as
// strings, an empty icao_region or frequency {}.
type apiFix struct {
	// Ident is e.g. NVO, or 5033N00710E for a position, named
	// 503338N0071029E.
	Ident text `json:"ident"`
	Name  text `json:"name"`
	// Type is e.g. "apt", "vor", "wpt" or "ltlg" (a position, also the
	// top of climb and of descent), CONFIRMED; "ndb" UNCONFIRMED.
	Type         text   `json:"type"`
	Lat          number `json:"pos_lat"`
	Lon          number `json:"pos_long"`
	AltitudeFeet number `json:"altitude_feet"`
	// Stage is CLB, CRZ or DSC, CONFIRMED, and FuelFlow the burn there of
	// all engines, in the OFP's units an hour, UNCONFIRMED: as OFPs others
	// published have it, where it is fuel_leg by time_leg, e.g. 23 kg for a
	// C172 and 2,372 kg for an A320.
	Stage    text   `json:"stage"`
	FuelFlow number `json:"fuel_flow"`
	// SIDStar is "1" for a fix of a SID or a STAR, and Via the airway
	// it is reached by, e.g. DCT or UL984, of a procedure's fix its
	// name, e.g. LAVAA5. CONFIRMED by a plan: the SID's fixes are
	// reached via its name, flagged but its last, where the route goes
	// on; the STAR's are flagged, reached via its name, after the fix it
	// starts at, reached by the airway, not flagged. UNCONFIRMED whether
	// SimBrief flags those two in other plans: procedures takes either.
	SIDStar text `json:"is_sid_star"`
	Via     text `json:"via_airway"`
}

// fixes are the navlog's fixes: an array, or the one fix itself, as
// SimBrief's conversion from XML may make of a single element,
// UNCONFIRMED. Anything else, e.g. {}, is none.
type fixes []apiFix

// UnmarshalJSON reads an array of fixes, or a single fix.
func (f *fixes) UnmarshalJSON(b []byte) error {
	b = bytes.TrimSpace(b)

	switch {
	case bytes.HasPrefix(b, []byte("[")):
		var all []apiFix

		err := json.Unmarshal(b, &all)
		if !decodes(err) {
			return fmt.Errorf("navlog: %w", err)
		}

		*f = all
	case bytes.HasPrefix(b, []byte("{")):
		// An empty value is {}: no fix.
		var keys map[string]json.RawMessage
		if json.Unmarshal(b, &keys) == nil && len(keys) == 0 {
			*f = nil

			return nil
		}

		var one apiFix

		err := json.Unmarshal(b, &one)
		if !decodes(err) {
			return fmt.Errorf("navlog: %w", err)
		}

		*f = fixes{one}
	default:
		*f = nil
	}

	return nil
}

// number is a number given as one or as a string, e.g. "51.4239"; ok is
// false for anything else, e.g. "" or {}.
type number struct {
	v  float64
	ok bool
}

// UnmarshalJSON reads a number, or a string of one; anything else is
// none.
func (n *number) UnmarshalJSON(b []byte) error {
	*n = number{}

	var s string
	if json.Unmarshal(b, &s) != nil {
		s = string(b)
	}

	v, err := strconv.ParseFloat(strings.TrimSpace(s), 64)
	if err == nil && !math.IsNaN(v) && !math.IsInf(v, 0) {
		*n = number{v: v, ok: true}
	}

	return nil
}

// instant is a time as a number, in Unix time, or as the text of json=v2,
// see apiNavlog, e.g. "2026-06-20T14:00:00Z".
type instant struct{ number }

// UnmarshalJSON reads a time of either form; anything else is none.
func (i *instant) UnmarshalJSON(b []byte) error {
	var s string
	if json.Unmarshal(b, &s) == nil {
		at, err := time.Parse(time.RFC3339, strings.TrimSpace(s))
		if err == nil {
			i.number = number{v: float64(at.Unix()), ok: true}

			return nil
		}
	}

	return i.number.UnmarshalJSON(b)
}

// span is how long something takes, in seconds, as a number, or as the
// text of json=v2, see apiNavlog, in hours, minutes and seconds, e.g.
// "00:37:06".
type span struct{ number }

// clockTime matches a span's text.
var clockTime = regexp.MustCompile(`^(\d{1,3}):([0-5]\d):([0-5]\d)$`)

// UnmarshalJSON reads a span of either form; anything else is none.
func (d *span) UnmarshalJSON(b []byte) error {
	var s string
	if json.Unmarshal(b, &s) == nil {
		if m := clockTime.FindStringSubmatch(strings.TrimSpace(s)); m != nil {
			took, err := time.ParseDuration(m[1] + "h" + m[2] + "m" + m[3] + "s")
			if err == nil {
				d.number = number{v: took.Seconds(), ok: true}

				return nil
			}
		}
	}

	return d.number.UnmarshalJSON(b)
}

// text is a string given as one or as a number; anything else, e.g. {}
// for an empty value, is "".
type text string

// UnmarshalJSON reads a string, or a number as written.
func (t *text) UnmarshalJSON(b []byte) error {
	*t = ""

	var s string
	if json.Unmarshal(b, &s) == nil {
		*t = text(s)

		return nil
	}

	var n json.Number
	if json.Unmarshal(b, &n) == nil {
		*t = text(n.String())
	}

	return nil
}

// decodes reports whether err leaves the JSON read: a value of another
// type, e.g. "" where an object was expected, only leaves that out.
func decodes(err error) bool {
	_, typeErr := errors.AsType[*json.UnmarshalTypeError](err)

	return err == nil || typeErr
}

// apiAirframe is the part of an OFP that tells its aircraft. CONFIRMED:
// aircraft's icao_code, reg, equip, e.g. "L-SBDFGRY/S", the wake
// category, item 10a and item 10b, equip_navigation, item 10a alone, and
// equip_transponder, 10b alone. UNCONFIRMED, of an airframe of the
// pilot's own only: api_params.acdata_parsed, a string of JSON with icao,
// reg, hexcode and pbn, e.g. "PBN/B2C2D2O2S1".
type apiAirframe struct {
	apiStatus

	Aircraft struct {
		ICAO         text `json:"icao_code"`
		Registration text `json:"reg"`
		Equip        text `json:"equip"`
		Navigation   text `json:"equip_navigation"`
		Transponder  text `json:"equip_transponder"`
	} `json:"aircraft"`
	Params struct {
		Data acdata `json:"acdata_parsed"`
	} `json:"api_params"`
}

// acdata is SimBrief's airframe's own data: a string of JSON, or, should
// SimBrief send it so, the object itself. Anything else is none.
type acdata struct {
	ICAO         text `json:"icao"`
	Registration text `json:"reg"`
	HexCode      text `json:"hexcode"`
	PBN          text `json:"pbn"`
}

// UnmarshalJSON reads the data of a string of JSON, or of an object.
func (a *acdata) UnmarshalJSON(b []byte) error {
	*a = acdata{}

	var s string
	if json.Unmarshal(b, &s) == nil {
		b = []byte(s)
	}

	type plain acdata

	var p plain

	if json.Unmarshal(b, &p) == nil {
		*a = acdata(p)
	}

	return nil
}

// Errors of an OFP that can't be made a route.
var (
	errAnswer   = errors.New("SimBrief's answer isn't a flight plan")
	errPosition = errors.New("no valid position")
	errLevel    = errors.New("no cruise altitude")
	errTooLong  = fmt.Errorf("a navlog of more than %d fixes", maxFixes)
)

// maxFixes bounds an OFP's navlog: more than a long-haul flight's, and a
// route of far more points than SkyDemon, or the route server, takes.
const maxFixes = 1000

// DecodePlan is the plan of an OFP's JSON, body: an error for a refusal,
// as SimBrief words it, for an answer that isn't an OFP, and for one
// with a position that is missing or out of range.
func DecodePlan(body []byte) (*Plan, error) {
	var ofp apiOFP

	// Read once, its status too: an OFP is some 300 KB.
	err := json.Unmarshal(body, &ofp)
	if message, ok := ofp.refusal(); ok && message != "" {
		return nil, refusedError(message)
	}

	if !decodes(err) {
		return nil, fmt.Errorf("%w: %w", errAnswer, err)
	}

	if !ofp.success() {
		return nil, errAnswer
	}

	return planOf(&ofp)
}

// planOf is the plan of an OFP: from the origin, by its navlog's fixes
// but the pseudo ones, to the destination, at the cruise altitude.
func planOf(ofp *apiOFP) (*Plan, error) {
	origin, err := airport(&ofp.Origin, "origin")
	if err != nil {
		return nil, err
	}

	destination, err := airport(&ofp.Destination, "destination")
	if err != nil {
		return nil, err
	}

	p := &Plan{
		ID:          ident.Code(string(ofp.Params.RequestID), maxID),
		Origin:      origin.Ident,
		Destination: destination.Ident,
		Points:      []Point{origin},
		LevelFt:     0,
		FlightLevel: false,
		VFR:         vfr(string(ofp.ATC.FlightRules)),
	}

	aircraftOf(p, ofp)

	navlog, highest, err := fixesOf(ofp.Navlog.Fixes, origin.Ident, destination.Ident)
	if err != nil {
		return nil, err
	}

	legs := navlog

	// A VFR plan has no procedures: its fixes stay as they are.
	if !p.VFR {
		legs, p.Procedures = procedures(navlog)
		p.SIDFixes, p.STARFixes = procedureFixes(navlog)
		p.Procedures.Runway = ident.Code(string(ofp.Origin.Runway), maxCode)
		p.Procedures.ArrivalRunway = ident.Code(string(ofp.Destination.Runway), maxCode)
	}

	for i := range legs {
		p.Points = appendPoint(p.Points, legs[i].Point)
		// legs are of navlog, which stepsOf looks at.
		legs[i].point = len(p.Points) - 1
	}

	// The route ends at the destination, also one back at the origin: a
	// last fix where it is gives way to it.
	if n := len(p.Points); n > 1 && samePosition(p.Points[n-1], destination) {
		p.Points[n-1] = destination
	} else {
		p.Points = append(p.Points, destination)
	}

	p.LevelFt, err = cruise(ofp.General.InitialAltitude, highest)
	if err != nil {
		return nil, err
	}

	p.FlightLevel = flightLevel(p.LevelFt, icaoLevel(string(ofp.ATC.Route)), ofp.Origin.TransAlt)
	p.Steps, p.StepsErr = stepsOf(ofp, p, navlog)
	figuresOf(p, ofp)
	loadsOf(p, ofp)
	alternateOf(p, ofp, destination)
	p.Read = asRead(ofp, p)

	return p, nil
}

// figuresOf sets p's cruise airspeed, its times and its way.
func figuresOf(p *Plan, ofp *apiOFP) {
	p.CruiseKt = cruiseKt(ofp.General.CruiseTAS)
	p.Generated = generated(ofp.Params.TimeGenerated.number)
	p.Departure = departure(ofp)
	p.Enroute = enroute(ofp.Times.EstEnroute)
	p.WayNM = ofp.General.RouteDistance.v
}

// aircraftOf sets p's aircraft as the OFP has it: its registration, its
// type, the Internal ID of the pilot's airframe, see savedAirframe, and
// SimBrief's type of it, base_type, else the ICAO type.
func aircraftOf(p *Plan, ofp *apiOFP) {
	a := &ofp.Aircraft
	p.Registration = strings.TrimSpace(string(a.Registration))
	p.AircraftType = cmp.Or(
		ident.Code(string(a.ICAO), maxCode),
		ident.Code(string(a.ICAOCode), maxCode),
	)
	p.AirframeID = savedAirframe(
		string(a.InternalID),
		string(a.IsCustom),
		string(ofp.Params.UserID),
	)
	p.AirframeType = cmp.Or(ident.Code(string(a.BaseType), maxCode), p.AircraftType)
}

// maxCruiseKt is far above any aircraft's cruise: a speed above it is no
// real one.
const maxCruiseKt = 2000

// cruiseKt is the cruise's true airspeed of cruise_tas, n, in knots: 0
// for none, or one not above 0 or above maxCruiseKt.
func cruiseKt(n number) float64 {
	if !n.ok || n.v <= 0 || n.v > maxCruiseKt {
		return 0
	}

	return n.v
}

// latestGenerated bounds when an OFP was made, in Unix time: the year
// 5138, far beyond any OFP, and a value in milliseconds.
const latestGenerated = 1e11

// generated is when the OFP was made, of time_generated, t, in Unix time:
// the zero time for none, or one before 1970 or after latestGenerated.
func generated(t number) time.Time {
	if !t.ok || t.v <= 0 || t.v >= latestGenerated {
		return time.Time{}
	}

	return time.Unix(int64(t.v), 0).UTC()
}

// departure is when the flight is planned to leave the blocks, sched_out,
// which SimBrief's plan shows as its Departure, else to take off,
// sched_off, as generated reads them: the zero time without.
func departure(ofp *apiOFP) time.Time {
	if out := generated(ofp.Times.SchedOut.number); !out.IsZero() {
		return out
	}

	return generated(ofp.Times.SchedOff.number)
}

// longest is far longer than any flight.
const longest = 48 * time.Hour

// enroute is how long a flight is, of est_time_enroute or the alternate's
// ete, d: 0 for none, or one longer than any.
func enroute(d span) time.Duration {
	if !d.ok || d.v <= 0 || d.v > longest.Seconds() {
		return 0
	}

	return time.Duration(d.v) * time.Second
}

// errSameAirport is an alternate at the destination itself.
var errSameAirport = errors.New("it is the destination")

// AlternateError is why SimBrief's alternate of the Ident, "" without, is
// none of the route's.
type AlternateError struct {
	Ident string
	Err   error
}

func (e *AlternateError) Error() string { return "alternate " + e.Ident + ": " + e.Err.Error() }

func (e *AlternateError) Unwrap() error { return e.Err }

// alternateOf notes the OFP's alternate in p, whose destination it is
// for: none without one, and why for one without a position, or at the
// destination.
func alternateOf(p *Plan, ofp *apiOFP, destination Point) {
	if !ofp.Alternate.ok {
		return
	}

	alt := &ofp.Alternate.v

	there, err := airport(&alt.apiAirport, "position")

	switch {
	case err != nil:
		err = errPosition
	case samePosition(there, destination):
		err = errSameAirport
	}

	if err != nil {
		p.AlternateErr = &AlternateError{
			Ident: ident.Code(string(alt.ICAOCode), maxCode), Err: err,
		}

		return
	}

	// Without an altitude of its own, the route's.
	levelFt, _ := cruise(alt.CruiseAltitude, 0)

	p.AlternateTime = enroute(alt.ETE)
	p.Alternate = &Alternate{
		Point: there, LevelFt: levelFt,
		// Item 15 is the destination's route: the alternate's level is
		// told by the destination's transition altitude alone.
		FlightLevel: flightLevel(levelFt, "", ofp.Destination.TransAlt),
	}
}

// maxRead bounds asRead's line, and maxChanges each source of its changes of
// altitude.
const (
	maxRead    = 1000
	maxChanges = 120
)

// asRead is what the fuel, payload, procedures, altitudes, age, departure
// and alternate of p were made of, the OFP's fields as read, by their
// names, "-" for one not given, for the log, so that the pilot can
// compare them with SimBrief's plan: on one line, at most maxRead
// characters, without the SimBrief user, which the OFP's fields used
// don't hold.
func asRead(ofp *apiOFP, p *Plan) string {
	proc := p.Procedures
	w := ofp.Weights

	parts := []string{
		"initial_altitude " + numText(ofp.General.InitialAltitude) + " ft, atc level " +
			orNone(icaoLevel(string(ofp.ATC.Route))) + ", trans_alt " +
			numText(ofp.Origin.TransAlt) + " ft, cruise_tas " +
			numText(ofp.General.CruiseTAS) + " kt",
		"atc changes " + orNone(oneLine(changeWords(string(ofp.ATC.Route)), maxChanges)) +
			", stepclimb_string " + orNone(oneLine(string(ofp.General.StepClimbs), maxChanges)) +
			stepsRead(p),
		"time_generated " + madeText(ofp.Params.TimeGenerated.number, p.Generated),
		"sched_out " + numText(ofp.Times.SchedOut.number) + ", sched_off " +
			numText(ofp.Times.SchedOff.number) + departureText(p.Departure),
		"SID " + orNone(proc.SID) + " via " + orNone(proc.SIDVia) + " to " +
			orNone(proc.SIDTo) + " runway " + orNone(proc.Runway) + ", STAR " +
			orNone(proc.STAR) + " via " + orNone(proc.Via) + " to " + orNone(proc.STARTo) +
			" runway " + orNone(proc.ArrivalRunway),
		alternateRead(ofp, p),
		// Last, so that the cap cuts them rather than the alternate's.
		"units " + orNone(oneLine(string(ofp.Params.Units), maxCode)),
		"fuel plan_ramp " + numText(ofp.Fuel.PlanRamp) + ", taxi " + numText(ofp.Fuel.Taxi) +
			" (in units)",
		"weights oew " + numText(w.OEW) + ", max_tow_struct " + numText(w.MaxTOWStruct) +
			", pax_count " + numText(w.PaxCount) + ", pax_weight " + numText(w.PaxWeight) +
			", cargo " + numText(w.Cargo) + ", payload " + numText(w.Payload) + " (in units)",
	}

	return oneLine(strings.Join(parts, "; "), maxRead)
}

// changeWords are the words of ICAO's item 15 that change something
// at a point.
func changeWords(item15 string) string {
	return strings.Join(slices.DeleteFunc(strings.Fields(item15), func(word string) bool {
		return !strings.Contains(word, "/")
	}), " ")
}

// stepsRead is asRead's part of why p's changes of altitude are left out, ""
// where none is.
func stepsRead(p *Plan) string {
	if p.StepsErr == nil {
		return ""
	}

	return ", left out: " + p.StepsErr.Error()
}

// alternateRead is asRead's part of the alternate.
func alternateRead(ofp *apiOFP, p *Plan) string {
	if !ofp.Alternate.ok {
		return "alternate -"
	}

	out := "alternate " + orNone(ident.Code(string(ofp.Alternate.v.ICAOCode), maxCode)) +
		", cruise_altitude " + numText(ofp.Alternate.v.CruiseAltitude) + " ft"

	if p.AlternateErr != nil {
		out += ", left out: " + p.AlternateErr.Error()
	}

	return out
}

// numText is n as read, "-" for none.
func numText(n number) string {
	if !n.ok {
		return "-"
	}

	return strconv.FormatFloat(n.v, 'f', -1, 64)
}

// madeText is when the OFP was made, t of time_generated n, as asRead
// tells it: only its hour, e.g. "2026-11-18 11Z", "-" for one not given,
// and never the number of one that is no time. SimBrief names the plan's
// PDF by that second, with the airports, which the log has too, and
// pilots post this line.
func madeText(n number, t time.Time) string {
	switch {
	case !n.ok:
		return "-"
	case t.IsZero():
		return "not a time"
	}

	return t.Format("2006-01-02 15Z")
}

// departureText is t, when the plan departs, as asRead tells it, e.g.
// " (2026-11-18 11:56Z)": "" for none.
func departureText(t time.Time) string {
	if t.IsZero() {
		return ""
	}

	return " (" + t.Format("2006-01-02 15:04Z") + ")"
}

// orNone is s, "-" for "".
func orNone(s string) string {
	if s == "" {
		return "-"
	}

	return s
}

// navFix is a point of the navlog, with whether it is a SID's or a
// STAR's, the airway, or procedure, it is reached by, its altitude in
// cruise, in feet, 0 for none, and which of the plan's points it is, by its
// index, -1 for one left out.
type navFix struct {
	Point

	sidStar  bool
	via      string
	cruiseFt int
	point    int
}

// fixesOf are the points of the navlog's fixes but the pseudo ones, the
// origin it starts with and the destination it ends with, see endpoint,
// and the highest altitude of them, 0 for none: of at most maxFixes
// fixes. The origin or the destination passed over in between stays.
func fixesOf(navlog []apiFix, origin, destination string) ([]navFix, int, error) {
	if len(navlog) > maxFixes {
		return nil, 0, fmt.Errorf("%w: %w", errAnswer, errTooLong)
	}

	var (
		out     []navFix
		highest int
	)

	for i := range beforeEnd(navlog, destination) {
		f := &navlog[i]
		id := ident.Code(string(f.Ident), maxCode)

		if pseudo(f, id) || len(out) == 0 && endpoint(f, id, origin) {
			continue
		}

		pt, err := fixPoint(f, id)
		if err != nil {
			return nil, 0, fmt.Errorf("fix %d (%s): %w", i+1, id, err)
		}

		if alt := f.AltitudeFeet; alt.ok && alt.v > 0 && alt.v <= flightplan.MaxLevelFt {
			highest = max(highest, int(alt.v))
		}

		out = append(out, navFix{
			Point: pt, sidStar: strings.TrimSpace(string(f.SIDStar)) == "1",
			via: ident.Code(string(f.Via), maxCode), cruiseFt: cruiseFt(f), point: -1,
		})
	}

	return out, highest, nil
}

// cruiseFt is the altitude of f in cruise, in feet, 0 for none, or for a
// fix in the climb or the descent.
func cruiseFt(f *apiFix) int {
	if !strings.EqualFold(strings.TrimSpace(string(f.Stage)), cruiseStage) ||
		!f.AltitudeFeet.ok || f.AltitudeFeet.v < 1 || f.AltitudeFeet.v > flightplan.MaxLevelFt {
		return 0
	}

	return int(math.Round(f.AltitudeFeet.v))
}

// beforeEnd are the fixes of navlog before the destination it ends with,
// see endpoint, and the pseudo ones there.
func beforeEnd(navlog []apiFix, destination string) []apiFix {
	end := len(navlog)
	for ; end > 0; end-- {
		f := &navlog[end-1]
		if id := ident.Code(string(f.Ident), maxCode); !pseudo(f, id) &&
			!endpoint(f, id, destination) {
			break
		}
	}

	return navlog[:end]
}

// procedures are fixes without those of the SID and the STAR, with
// their names and the fix the STAR starts at, Via, if any: the one
// before its fixes, en route or the SID's last. CONFIRMED, see apiFix:
// the SID's fixes are the run the navlog starts with, reached via its
// name, flagged or not, of which only the last stays, where the route
// goes on. The STAR's are the run it ends with, reached via its name,
// none of which stays: the fix before, reached by the airway, flagged
// or not, is where it starts. Either is one only with a fix flagged
// among them, as an airway's aren't, and only of a name: one reached by
// DCT, which the avionics can't load by name, keeps its fixes. One run
// alone, of one name, is a SID. Between which fixes either goes is told as
// passed has it, by which points as wayText.
func procedures(fixes []navFix) ([]navFix, Procedures) {
	var proc Procedures

	start := sidEnd(fixes)
	end := starStart(fixes, start)
	first := 0

	if start > 0 {
		proc.SID = fixes[0].via
		first = start - 1
		proc.SIDVia, proc.SIDTo = passed(fixes[0].Ident, fixes[first].Ident)
		proc.SIDPoints = wayText(fixes[:start])
	}

	if end < len(fixes) {
		proc.STAR = fixes[end].via

		if end > 0 {
			entry := fixes[end-1].Ident
			// Also without its last: the entry alone tells the transition.
			if charted.MatchString(entry) {
				proc.Via = entry
			}

			_, proc.STARTo = passed(entry, fixes[len(fixes)-1].Ident)
			proc.STARPoints = wayText(fixes[end-1:])
		}
	}

	return fixes[first:end], proc
}

// maxWayPoints bounds the points of a SID or a STAR told, more than one has,
// so that maxRecorded files' stay below maxRecordFile.
const maxWayPoints = 24

var (
	// runwayFix matches the ident of a runway in the navlog, e.g. RW10R.
	runwayFix = regexp.MustCompile(`^RW\d{2}[A-Z]?$`)
	// wayIdent matches an ident wayText tells.
	wayIdent = regexp.MustCompile(`^[A-Z0-9]{1,8}$`)
)

// wayText is the way by fixes as the EFB app's page reads it, a point as the
// route plugin tells the avionics' own, e.g.
// ".XX148_50.7600_7.0900~.BBBBB_50.7300_7.2000", see PlannedWay there: without
// runways and a fix at the place of the one before. "" for more than
// maxWayPoints, or an ident the page can't read. Their altitudes in the navlog
// are the climb and the descent planned, no limits of a chart, so not told.
func wayText(fixes []navFix) string {
	points := wayPoints(fixes)
	parts := make([]string, len(points))

	for i := range points {
		parts[i] = fmt.Sprintf(".%s_%.4f_%.4f", points[i].Ident, points[i].Lat, points[i].Lon)
	}

	return strings.Join(parts, "~")
}

// wayPoints are the points wayText tells, nil for "".
func wayPoints(fixes []navFix) []Point {
	var out []Point

	for i := range fixes {
		f := &fixes[i]

		switch {
		case runwayFix.MatchString(f.Ident) || i > 0 && samePosition(fixes[i-1].Point, f.Point):
			continue
		case !wayIdent.MatchString(f.Ident):
			return nil
		}

		out = append(out, f.Point)
	}

	if len(out) > maxWayPoints {
		return nil
	}

	return out
}

// procedureFixes are the points Procedures.SIDPoints and STARPoints tell of
// fixes, see procedures.
func procedureFixes(fixes []navFix) ([]Point, []Point) {
	start := sidEnd(fixes)
	end := starStart(fixes, start)
	sid := wayPoints(fixes[:start])

	// One that starts at no fix isn't told.
	if end == 0 || end == len(fixes) {
		return sid, nil
	}

	return sid, wayPoints(fixes[end-1:])
}

// passed are the idents first and last of the fixes a SID or a STAR starts
// and ends at, by which the pilot picks its transition in the avionics: ""
// each where it isn't on the chart, see charted, and both where the last
// isn't, or where they are one, which tells no way.
func passed(first, last string) (string, string) {
	switch {
	case first == last || !charted.MatchString(last):
		return "", ""
	case !charted.MatchString(first):
		return "", last
	}

	return first, last
}

// charted matches a fix's ident a chart shows: a navaid's or a waypoint's
// letters, e.g. B, SEA or LAVAA, or an RNAV point's two letters and three
// digits, e.g. XX148. Not a runway's, e.g. RW10R, a position's, nor one the
// navigation data makes up of a radial and a distance, e.g. D261H.
var charted = regexp.MustCompile(`^([A-Z]{1,5}|[A-Z]{2}\d{3})$`)

// sidEnd is the index of the first fix after the SID's, 0 without one.
func sidEnd(fixes []navFix) int {
	if len(fixes) == 0 || !named(fixes[0].via) {
		return 0
	}

	end, flagged := 0, false
	for end < len(fixes) && fixes[end].via == fixes[0].via {
		flagged = flagged || fixes[end].sidStar
		end++
	}

	if !flagged {
		return 0
	}

	return end
}

// starStart is the index of the STAR's first fix, of those from start on,
// len(fixes) without one.
func starStart(fixes []navFix, start int) int {
	n := len(fixes)
	if n == start || !named(fixes[n-1].via) {
		return n
	}

	begin, flagged := n, false
	for begin > start && fixes[begin-1].via == fixes[n-1].via {
		begin--
		flagged = flagged || fixes[begin].sidStar
	}

	if !flagged {
		return n
	}

	return begin
}

// named reports whether via, what a fix is reached by, may be a SID's or
// STAR's name: neither none nor DCT, which doesn't tell it.
func named(via string) bool {
	return via != "" && !strings.EqualFold(via, "DCT")
}

// airport is the origin or the destination, what, as a point.
func airport(a *apiAirport, what string) (Point, error) {
	if !validPosition(a.Lat, a.Lon) {
		return Point{}, fmt.Errorf("%s: %w", what, errPosition)
	}

	return Point{
		Ident: ident.Code(string(a.ICAOCode), maxCode), Lat: a.Lat.v, Lon: a.Lon.v,
		Type: route.TypeAerodrome,
	}, nil
}

// fixPoint is f, of the ident id, as a point.
func fixPoint(f *apiFix, id string) (Point, error) {
	if !validPosition(f.Lat, f.Lon) {
		return Point{}, errPosition
	}

	return Point{Ident: id, Lat: f.Lat.v, Lon: f.Lon.v, Type: toType(string(f.Type))}, nil
}

// validPosition reports whether lat and lon are a position.
func validPosition(lat, lon number) bool {
	return lat.ok && lon.ok && position.ValidLatLon(lat.v, lon.v)
}

// appendPoint appends pt to points, unless it is the last one again: the
// navlog may list a fix twice, e.g. where an airway ends and the next
// starts.
func appendPoint(points []Point, pt Point) []Point {
	if n := len(points); n > 0 && samePosition(points[n-1], pt) {
		return points
	}

	return append(points, pt)
}

// samePosition reports whether a and b are at the same position, as
// SkyDemon saves it.
func samePosition(a, b Point) bool {
	return flightplan.Position(a.Lat, a.Lon) == flightplan.Position(b.Lat, b.Lon)
}

// pseudo reports whether f, of the ident id, is no point to fly to: the
// top of climb or of descent, a position (ltlg) of the ident TOC or TOD,
// or of the name TOP OF CLIMB or TOP OF DESCENT, all CONFIRMED. A
// waypoint or navaid of that ident is kept.
func pseudo(f *apiFix, id string) bool {
	if !strings.EqualFold(strings.TrimSpace(string(f.Type)), "ltlg") {
		return false
	}

	switch id {
	case "TOC", "TOD":
		return true
	}

	switch strings.ToUpper(strings.TrimSpace(string(f.Name))) {
	case "TOP OF CLIMB", "TOP OF DESCENT":
		return true
	}

	return false
}

// endpoint reports whether f, of the ident id, is end, the origin's or
// the destination's code, an airport the route starts or ends at: its
// position comes from origin and destination, which may differ a little
// from the navlog's. CONFIRMED: the navlog ends with the destination,
// type apt, without the origin, which is left out too should it come
// first.
func endpoint(f *apiFix, id, end string) bool {
	return id != "" && strings.EqualFold(strings.TrimSpace(string(f.Type)), "apt") && id == end
}

// toType is SkyDemon's type of a fix of SimBrief's type: apt an
// Aerodrome, a VOR, NDB, DME or TACAN, also e.g. vor-dme, a RadioAid,
// the rest, waypoints and positions, Unknown. CONFIRMED: apt, vor, wpt
// and ltlg. UNCONFIRMED: the other names, e.g. ndb.
func toType(t string) string {
	t = strings.ToLower(strings.TrimSpace(t))

	switch {
	case t == "apt":
		return route.TypeAerodrome
	case strings.Contains(t, "vor"), strings.Contains(t, "ndb"), strings.Contains(t, "dme"),
		strings.Contains(t, "tacan"):
		return route.TypeRadioAid
	}

	return route.TypeUnknown
}

// vfr reports whether the OFP is for VFR: flight rules V, CONFIRMED, or
// VFR. Anything else is IFR, also Y and Z, IFR then VFR and the other way
// round, which SkyDemon's route can't say: UNCONFIRMED as SimBrief's.
func vfr(rules string) bool {
	switch strings.ToUpper(strings.TrimSpace(rules)) {
	case "V", "VFR":
		return true
	}

	return false
}

// highestTransitionFt is the highest transition altitude in use, the
// USA's and Canada's 18,000 ft: a cruise at or above it is a flight level
// wherever the plan starts, as FL180 is the lowest there.
const highestTransitionFt = 18000

// flightLevel reports whether a cruise of levelFt is a flight level: not
// if ICAO's level of the plan, icao, see icaoLevel, is an altitude, A or
// M; else one above the transition altitude, the origin's, transAlt, in
// feet, or at or above highestTransitionFt; without transAlt, as icao
// says, F or S, else at or above highestTransitionFt. A cruise at the
// transition altitude itself is an altitude, as ICAO has it, but at
// 18,000 ft, which is FL180. icao's F or S decides only without transAlt,
// e.g. FL100 in Europe, which would be taken as an altitude: SimBrief seems
// to write F for any IFR cruise, UNCONFIRMED, as in OFPs others published,
// e.g. N0111F040 from EDDM, whose transition altitude is 5,000 ft. So it is
// with a change on the way, see stepsAt, for which only the origin's is
// known too.
func flightLevel(levelFt int, icao string, transAlt number) bool {
	if icao != "" && (icao[0] == 'A' || icao[0] == 'M') {
		return false
	}

	if transAlt.ok && transAlt.v >= 1 && transAlt.v <= flightplan.MaxLevelFt {
		return float64(levelFt) > transAlt.v || levelFt >= highestTransitionFt
	}

	if icao != "" {
		return true
	}

	return levelFt >= highestTransitionFt
}

// icaoLevel is the cruise level of ICAO's item 15, item15: that of its
// first word, see speedLevel, e.g. "A035" of "N0120A035 DCT NVO"; of its
// second where the first is the departure with its runway, e.g. EDKB/29, as
// SimBrief shows the route, UNCONFIRMED that an OFP has it so. "" for
// anything else, e.g. a VFR plan's "N0100VFR", or none.
func icaoLevel(item15 string) string {
	words := strings.Fields(strings.ToUpper(item15))
	if len(words) > 1 && strings.Contains(words[0], "/") {
		words = words[1:]
	}

	if len(words) == 0 {
		return ""
	}

	return speedLevel(words[0])
}

// speedLevel is the level of ICAO's speed and level, word: the speed, N or
// K and four digits or M and three, then the level, F and three digits for
// a flight level, A and three for an altitude in hundreds of feet, S and
// four for a metric flight level or M and four for an altitude in tens of
// metres. CONFIRMED: A, as SimBrief's VFR OFP has it, and F of an IFR one;
// UNCONFIRMED that SimBrief writes S or M. "" for anything else.
func speedLevel(word string) string {
	level, _ := speedRest(word)
	if !isLevel(level) {
		return ""
	}

	return level
}

// speedRest is what follows the speed word starts with, ok is false without
// one.
func speedRest(word string) (string, bool) {
	rest, ok := icaoGroup(word, "NK", speedDigits)
	if !ok {
		rest, ok = icaoGroup(word, "M", machDigits)
	}

	return rest, ok
}

// isLevel reports whether s is ICAO's level, see speedLevel.
func isLevel(s string) bool {
	rest, ok := icaoGroup(s, "FA", feetDigits)
	if !ok {
		rest, ok = icaoGroup(s, "SM", metresDigits)
	}

	return ok && rest == ""
}

// The digits of item 15's groups: a speed in knots or km/h, N or K, a
// Mach number, M; a level in hundreds of feet, F or A, and in tens of
// metres, S or M.
const (
	speedDigits  = 4
	machDigits   = 3
	feetDigits   = 3
	metresDigits = 4
)

// icaoGroup is s after its first group, one of letters and n digits; ok
// is false for none.
func icaoGroup(s, letters string, n int) (string, bool) {
	if len(s) <= n || strings.IndexByte(letters, s[0]) < 0 || !digits(s[1:n+1], n) {
		return "", false
	}

	return s[n+1:], true
}

// cruise is the cruise altitude in feet: general.initial_altitude, else
// the highest of the navlog's fixes. CONFIRMED: SkyDemon takes a level
// in feet, e.g. Level="2300"; above the transition altitude it is
// written as a flight level, see flightLevel.
func cruise(initial number, highest int) (int, error) {
	feet := highest
	if initial.ok && initial.v >= 1 && initial.v <= flightplan.MaxLevelFt {
		feet = int(math.Round(initial.v))
	}

	if feet < 1 || feet > flightplan.MaxLevelFt {
		return 0, errLevel
	}

	return feet, nil
}

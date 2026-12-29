// Package simbrief imports a pilot's latest SimBrief flight plan (OFP) as
// a SkyDemon route: it fetches the OFP from SimBrief's public fetcher, by
// the pilot's SimBrief username or pilot ID, without a key, and writes its
// points as a SkyDemon .flightplan. See ofp.go for what it assumes about
// SimBrief's answer.
//
// For a web page, whose browser fetches the OFP itself, the package builds
// without the Client, and so without net/http: LatestURL is where to ask,
// DecodePlan and DecodeAirframe read the answer.
package simbrief

import (
	"cmp"
	"errors"
	"strings"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/ident"
)

const (
	// MaxAnswer bounds an OFP: a short VFR one, with its weather and
	// NOTAMs, is some 300 KB.
	MaxAnswer = 8 << 20
	// maxMessage bounds what SimBrief says, as shown.
	maxMessage = 120
)

var (
	// ErrRefused is SimBrief's answer without an OFP, with what it says,
	// e.g. "SimBrief: Unknown request".
	ErrRefused = errors.New("SimBrief")
	// ErrUnknownUser is SimBrief's refusal of a user it doesn't know.
	ErrUnknownUser = errors.New("SimBrief doesn't know your SimBrief user")
	// ErrNoPlan is SimBrief's refusal of a user without an OFP.
	ErrNoPlan = errors.New("SimBrief has no flight plan for your SimBrief user yet")
)

// Plan is an OFP's route, as SkyDemon gets it.
type Plan struct {
	// ID is SimBrief's ID of the OFP, "" without.
	ID string
	// Origin and Destination are their ICAO codes, letters and digits
	// only, "" without.
	Origin, Destination string
	// Points are the origin, the fixes and the destination, in the order
	// flown.
	Points []Point
	// LevelFt is the first cruise altitude, in feet, a flight level with
	// FlightLevel, e.g. 7500 for FL75: as the plan's ICAO route says,
	// else above the origin's transition altitude, or at or above
	// 18,000 ft.
	LevelFt     int
	FlightLevel bool
	// Steps are the changes of the altitude after that, in the order flown,
	// see stepsOf, none for LevelFt all the way; StepsErr is why SimBrief's
	// are left out, nil for none or all taken.
	Steps    []Step
	StepsErr error
	// CruiseKt is the cruise's true airspeed planned, in knots, 0
	// without; Cruise is the cruise profile of SkyDemon's aircraft
	// picked for it at LevelFt, see PickCruise, none without.
	CruiseKt float64
	Cruise   Cruise
	// VFR is whether it is planned for VFR, else IFR.
	VFR bool
	// Registration is the aircraft's, as SimBrief has it, "" without.
	Registration string
	// AircraftType is its ICAO type designator, e.g. C182, letters and
	// digits only, "" without: of SkyDemon's aircraft of Registration,
	// the one of the type, see Match.
	AircraftType string
	// AirframeID is the Internal ID of the pilot's SimBrief airframe the
	// plan was made for, see AirframeID, "" for SimBrief's own airframe
	// of the type, or none that is valid; AirframeType is SimBrief's
	// type of the airframe, e.g. C182, letters and digits only, "" for
	// none, for SimBrief's page to name it by, not for Match, which
	// takes AircraftType.
	AirframeID, AirframeType string
	// MaxTakeoffKg is the airframe's maximum takeoff weight, in kg, 0
	// without, see Matched.PickWeight.
	MaxTakeoffKg float64
	// TanksKg is the fuel the airframe's tanks hold and BurnKg the burn an
	// hour in cruise at LevelFt, both in kg, each 0 without: the most of
	// the navlog there, as it falls with the weight.
	TanksKg, BurnKg float64
	// Procedures are the SID and the STAR of an IFR plan, which Points
	// leave out but for the SID's last fix, where it ends; the STAR
	// starts at the point before its fixes, Via.
	Procedures Procedures
	// SIDFixes and STARFixes are the points of Procedures.SIDPoints and
	// STARPoints with all of their places: none where these are "". See Way.
	SIDFixes, STARFixes []Point
	// Generated is when SimBrief made the plan, and Departure when it
	// plans off blocks, else the takeoff, UTC, the zero time for none.
	Generated time.Time
	Departure time.Time
	// Enroute is how long SimBrief plans it from the takeoff to the landing,
	// with its winds, and EnrouteKg the fuel burned in that time, in kg, each
	// 0 without.
	Enroute   time.Duration
	EnrouteKg float64
	// WayNM is the way SimBrief plans that for, in NM, the SID's and the
	// STAR's in it, 0 without: see Longer.
	WayNM float64
	// Alternate is the destination's alternate, nil without; AlternateErr
	// is why SimBrief's alternate is none, nil for no alternate or one.
	Alternate    *Alternate
	AlternateErr error
	// AlternateTime is how long SimBrief plans it from the destination on to
	// the alternate, and AlternateKg the fuel burned in that time, in kg, each
	// 0 without.
	AlternateTime time.Duration
	AlternateKg   float64
	// Fuel and Payload are the block fuel, the alternate's in it, and the
	// payload planned, see Loads; Pounds is whether SimBrief planned them
	// in pounds, else in kg, as the import tells them, and UnitsUnread
	// whether it gives them in units that can't be read.
	Fuel        Fuel
	Payload     Payload
	Pounds      bool
	UnitsUnread bool
	// Read is what of the OFP its fuel, payload, procedures, altitudes, age,
	// departure and alternate were made of, by the OFP's names, on one
	// line for the log: never the SimBrief user.
	Read string
}

// Alternate is a plan's alternate: where, by its ICAO code if any, and
// the cruise altitude to it, a flight level or not, 0 for the route's.
type Alternate struct {
	Point

	LevelFt     int
	FlightLevel bool
}

// Name is the plan's name as the tray tells it, its departure and
// destination, e.g. "EDDK-EDLN", as a route's name has them: a code that
// is empty once cleaned is ZZZZ.
func (p *Plan) Name() string {
	return cmp.Or(ident.Code(p.Origin, maxCode), noCode) + "-" +
		cmp.Or(ident.Code(p.Destination, maxCode), noCode)
}

// noCode is ICAO's code for an aerodrome without one.
const noCode = "ZZZZ"

// Procedures are an IFR plan's SID, with the Runway it starts from, its
// first fix, SIDVia, and its last, SIDTo, where the route goes on, and STAR,
// with the fix it is joined at, Via, its last, STARTo, and the ArrivalRunway
// after it: "" for those the plan doesn't tell, or not clearly, see passed.
// SIDPoints are the SID's fixes, to its last, and STARPoints the one the STAR
// is joined at and its fixes, see wayText. The record keeps them all, see
// recorded.
type Procedures struct {
	SID           string `json:"sid,omitempty"`
	SIDVia        string `json:"sidVia,omitempty"`
	SIDTo         string `json:"sidTo,omitempty"`
	SIDPoints     string `json:"sidPoints,omitempty"`
	Runway        string `json:"runway,omitempty"`
	STAR          string `json:"star,omitempty"`
	Via           string `json:"via,omitempty"`
	STARTo        string `json:"starTo,omitempty"`
	STARPoints    string `json:"starPoints,omitempty"`
	ArrivalRunway string `json:"arrivalRunway,omitempty"`
}

// Names are the procedures there are, by their kind: "SID", "STAR".
func (p *Procedures) Names() []string {
	names := []string{}
	if p.SID != "" {
		names = append(names, SID)
	}

	if p.STAR != "" {
		names = append(names, STAR)
	}

	return names
}

// String is the procedures as the tray tells them, e.g. "SID LAVAA5 via
// AAAAA to BBBBB (runway 10R), STAR HELNS5 via SEA to CCCCC": "" for none.
// The runway of the arrival is on the EFB app's page only, see
// Writer.Planned.
func (p *Procedures) String() string {
	var parts []string

	if p.SID != "" {
		sid := "SID " + p.SID + between(p.SIDVia, p.SIDTo)
		if p.Runway != "" {
			sid += " (runway " + p.Runway + ")"
		}

		parts = append(parts, sid)
	}

	if p.STAR != "" {
		parts = append(parts, "STAR "+p.STAR+between(p.Via, p.STARTo))
	}

	return strings.Join(parts, ", ")
}

// between is between which fixes a procedure goes, those of the two there are,
// e.g. " via AAAAA to BBBBB", "" for neither.
func between(first, last string) string {
	out := ""
	if first != "" {
		out = " via " + first
	}

	if last != "" {
		out += " to " + last
	}

	return out
}

// Point is a point of a plan.
type Point struct {
	// Ident is its name, e.g. EDDK or ADMUM, letters and digits only.
	Ident    string
	Lat, Lon float64
	// Type is what SkyDemon has it as: Aerodrome, RadioAid or Unknown.
	Type string
}

const (
	// maxCode bounds an ICAO code or a fix's ident; maxID an OFP's ID.
	maxCode = 12
	maxID   = 20
)

// oneLine is s on one line of printable ASCII, at most n characters:
// SimBrief's own words, as shown in a box and the log. Unlike
// prose.OneLine it keeps ASCII only, as SimBrief's messages are English
// and anything else in them is taken for noise.
func oneLine(s string, n int) string {
	out := strings.Map(func(r rune) rune {
		if r < ' ' || r > '~' {
			return ' '
		}

		return r
	}, s)
	out = strings.Join(strings.Fields(out), " ")

	return out[:min(len(out), n)]
}

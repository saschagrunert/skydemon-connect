// Package flightplan reads the routes of a SkyDemon .flightplan file, the
// format SkyDemon saves routes in, with the aircraft and the weight and
// balance planned, and writes one, as SimBrief's plans are saved.
//
// A saved route holds positions only, no names or airport codes:
//
//	<PrimaryRoute Start="N512526.35 E0121411.00" StartType="Aerodrome" Level="2000" Rules="Vfr">
//	  <RhumbLineRoute To="N513236.00 E0121136.00" ToType="ReportingPoint" Level="MSL" />
//
// so which aerodrome a point is has to be looked up by its position. A
// plan with several landings is several routes in one file, one for each
// flight, in the plan's order, each with its own start, level, rules,
// cruise profile and weight and balance: a PrimaryRoute for the one
// selected in SkyDemon as it saved the file, wherever it stands, and a
// Route for each other. A route's alternate is an Alternate element after
// its last leg, with a leg's attributes, straight from the destination.
//
// It also knows SkyDemon's folders beside its Routes folder: Aircraft and
// Waypoints, see AircraftFolder and WaypointsFolder.
package flightplan

import (
	"encoding/xml"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"slices"
	"strconv"
	"strings"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/charset"
	"github.com/saschagrunert/skydemon-connect/internal/fileio"
	"github.com/saschagrunert/skydemon-connect/internal/route"
)

// Point is one point of a route, as the plugins take it, without the
// names, which the route server adds: one type, so that a field added
// reaches them. LevelFt is the one set for the leg, else the route's
// level, 0 also when neither is given. LevelAtEnd is SkyDemon's
// LevelChange "F" rather than "B": SkyDemon sets it by itself, as its
// profile shows, it seems where airspace above the leg before allows the
// climb only after the leg's start, and SimBrief's import for a change
// planned to begin at a point. Type is UserWaypoint for one of the
// pilot's user waypoints in SkyDemon, which the file has no name of.
type Point = route.Point

// Equipment is what the route's aircraft says for an ICAO flight plan, as
// SkyDemon's aircraft setup has it: empty without.
type Equipment struct {
	// COMNAV is item 10a, e.g. "DGLOVY", Surveillance item 10b, e.g. "S".
	COMNAV, Surveillance string
	// PBN, COM and NAV are item 18's PBN/, COM/ and NAV/.
	PBN, COM, NAV string
	// HexCode is the Mode S address, e.g. "3C6DD4"; SkyDemon saves
	// "000000" without one.
	HexCode string
	// MaxWeightKg is the maximum take-off mass, 0 without.
	MaxWeightKg float64
}

// Performance is what the aircraft does as planned in SkyDemon, see
// route.Performance, which the plugins get of it: one type, so that a
// field added reaches them.
type Performance struct {
	route.Performance

	// CruiseMissing is whether the route's profile, Route.CruiseProfile,
	// is none of the aircraft's, e.g. one deleted since, or the route
	// names none: Cruise then names the aircraft's first, used instead,
	// "" without any.
	CruiseMissing bool
}

// Route is a route of a flight plan, see ParseRoutes.
type Route struct {
	// Number is which of its file's routes it is, from 1, and FileRoutes
	// how many the file holds, also those left out.
	Number, FileRoutes int
	// Selected is whether it is the PrimaryRoute, the one selected in
	// SkyDemon as it saved the file.
	Selected bool
	Points   []Point
	// Alternates are where to go instead of the destination, in the file's
	// order: SkyDemon saves one, if any. Never points of the route.
	// AlternatesLost is how many more go to a position that can't be read.
	Alternates     []Point
	AlternatesLost int
	// LevelFt is the planned level in feet, 0 when not given. Flight
	// levels are given as feet, e.g. FL55 as 5500, with FlightLevel set.
	LevelFt     int
	FlightLevel bool
	// VFR is whether the route is planned for VFR.
	VFR      bool
	Aircraft route.Aircraft
	// Equipment is the aircraft's for a flight plan.
	Equipment Equipment
	// CruiseProfile names the aircraft's cruise profile planned with,
	// e.g. "55 %".
	CruiseProfile string
	// Departure is when the flight is planned to depart, SkyDemon's Time
	// of the route, see toFileTime: the zero time without.
	Departure time.Time
	// Loads are the route's weight and balance, in SkyDemon's order.
	Loads []route.Load
	// FuelMass is whether the aircraft's fuel is measured by mass.
	FuelMass bool
	// FuelUnitKnown is whether the route's aircraft says how its fuel is
	// measured: without, fuel is taken as litres.
	FuelUnitKnown bool
	// FuelShown is the unit SkyDemon shows the aircraft's fuel in, of its
	// FuelMeasurementVolumeType or FuelMeasurementMassType: "L", "USG"
	// or "IG" by volume, "kg" or "lb" by mass; "L" or "kg" for a unit
	// not known, and "L" without FuelUnitKnown. Loads and fuel burns stay in
	// litres or kg, as SkyDemon saves them whichever it shows.
	FuelShown string
	// Performance is nil without the route's aircraft.
	Performance *Performance
	// Profile is the aircraft's masses and fuel capacity, nil without the
	// route's aircraft.
	Profile *route.Profile
	// Plane is the route's aircraft whole, also its arms and its envelope,
	// nil without. The routes of a file share it.
	Plane *Aircraft
	// AircraftReferred is whether the route only refers to its aircraft,
	// by name and registration, instead of holding it; AircraftFile is
	// then the file it was read from, "" when not found, and AircraftErr
	// what failed looking for it, e.g. a file that couldn't be read.
	AircraftReferred bool
	AircraftFile     string
	AircraftErr      error
}

// minPoints: a start and an end.
const minPoints = 2

var (
	errNoRoute     = errors.New("no PrimaryRoute")
	errTooShort    = errors.New("a route needs at least two points")
	errBadPosition = errors.New("bad position")
)

// doc is the part of a .flightplan that matters here.
type doc struct {
	// Aircraft is the aircraft planned with, the routes' aircraft:
	// written into the file, or read from its own file for routes that
	// only refer to it by name, see ParseRoutes.
	Aircraft    *aircraftDoc `xml:"Aircraft"`
	AircraftRef *struct {
		Name         string `xml:"Name,attr"`
		Registration string `xml:"Registration,attr"`
	} `xml:"AircraftReference"`
	// Elements are every other one, the routes among them, see routes.
	Elements []routeDoc `xml:",any"`
}

// The elements of a file's routes, see routeDoc.
const (
	primaryElement = "PrimaryRoute"
	routeElement   = "Route"
)

// routes are d's, in the file's order.
func (d *doc) routes() []*routeDoc {
	var out []*routeDoc

	for i := range d.Elements {
		if r := &d.Elements[i]; r.selected() || r.XMLName.Local == routeElement {
			out = append(out, r)
		}
	}

	return out
}

// routeDoc is a route of a .flightplan, the PrimaryRoute or a Route.
type routeDoc struct {
	XMLName       xml.Name
	Start         string `xml:"Start,attr"`
	StartType     string `xml:"StartType,attr"`
	Level         string `xml:"Level,attr"`
	Rules         string `xml:"Rules,attr"`
	CruiseProfile string `xml:"CruiseProfile,attr"`
	Time          string `xml:"Time,attr"`
	// WeightBalance is what each loading point holds.
	WeightBalance []struct {
		Name   string `xml:"Name,attr"`
		Weight string `xml:"Weight,attr"`
	} `xml:"WeightBalance>LoadingPoint"`
	// Alternates are the alternate, as a leg from the destination: here,
	// as Legs would have it else.
	Alternates []legDoc `xml:"Alternate"`
	// Legs are every other element with a To, whatever the course type:
	// RhumbLineRoute and its siblings.
	Legs []legDoc `xml:",any"`
}

// selected reports whether r is the PrimaryRoute.
func (r *routeDoc) selected() bool { return r.XMLName.Local == primaryElement }

// legDoc is a leg of a route. Its Level is the altitude set for it, "MSL"
// without one: then it is the route's, which changes with it in SkyDemon.
type legDoc struct {
	To     string `xml:"To,attr"`
	ToType string `xml:"ToType,attr"`
	Level  string `xml:"Level,attr"`
	// LevelChange is "B" or "F": see Point.LevelAtEnd.
	LevelChange string `xml:"LevelChange,attr"`
}

// aircraftDoc is an aircraft as SkyDemon saves it: in a route, or in a
// file of its own, an .aircraft.
type aircraftDoc struct {
	// fromFile is whether it was read from its own file.
	fromFile bool

	XMLName             xml.Name
	Name                string `xml:"Name,attr"`
	Registration        string `xml:"Registration,attr"`
	Type                string `xml:"Type,attr"`
	AirframeType        string `xml:"AirframeType,attr"`
	FuelMeasurementType string `xml:"FuelMeasurementType,attr"`
	// FuelMeasurementVolumeType and FuelMeasurementMassType are the units
	// SkyDemon shows its fuel in, by volume or by mass, e.g. USGallons
	// and Kilograms: see fuelShown.
	FuelMeasurementVolumeType string `xml:"FuelMeasurementVolumeType,attr"`
	FuelMeasurementMassType   string `xml:"FuelMeasurementMassType,attr"`
	// FuelType is its fuel, e.g. Avgas, JetA or MoDiesel.
	FuelType            string `xml:"FuelType,attr"`
	Equipment1          string `xml:"Equipment1,attr"`
	Equipment2          string `xml:"Equipment2,attr"`
	PbnEquipment        string `xml:"PbnEquipment,attr"`
	OtherCommsEquipment string `xml:"OtherCommsEquipment,attr"`
	OtherNavEquipment   string `xml:"OtherNavEquipment,attr"`
	HexCode             string `xml:"HexCode,attr"`
	MaximumWeight       string `xml:"MaximumWeight,attr"`
	EmptyWeight         string `xml:"EmptyWeight,attr"`
	// Envelope is the weight and balance envelope's corners, of the
	// EnvelopeType, e.g. DatumDistance: "2400.00,780.000000,2400.00,..."
	// for pairs of a lever arm in mm and a mass in kg.
	EnvelopeType string `xml:"EnvelopeType,attr"`
	Envelope     string `xml:"Envelope,attr"`
	// EmptyArmLon is the empty aircraft's lever arm, and those of Lat are
	// across the aircraft: the empty one's, and how far to either side the
	// whole may be, as of a helicopter.
	EmptyArmLon   string `xml:"EmptyArmLon,attr"`
	EmptyArmLat   string `xml:"EmptyArmLat,attr"`
	MinimumArmLat string `xml:"MinimumArmLat,attr"`
	MaximumArmLat string `xml:"MaximumArmLat,attr"`
	// LoadingPoints are its loading points, in its order: a
	// FuelLoadingPoint for a tank, see tanks, else a LoadingPoint.
	LoadingPoints struct {
		All []*loadingPointDoc `xml:",any"`
	} `xml:"LoadingPoints"`
	TaxiFuel string `xml:"TaxiFuel,attr"`
	// LandingFuel, FuelContingency, HoldingMinutes and FinalReserveMinutes
	// are what a flight needs beside its trip, see Reserves.
	LandingFuel         string `xml:"LandingFuel,attr"`
	FuelContingency     string `xml:"FuelContingency,attr"`
	HoldingMinutes      string `xml:"HoldingMinutes,attr"`
	FinalReserveMinutes string `xml:"FinalReserveMinutes,attr"`
	GlideAirspeed       string `xml:"GlideAirspeed,attr"`
	// HourlyCost is in no currency, and "0" where nobody has entered it.
	HourlyCost             string `xml:"HourlyCost,attr"`
	HourlyCostIncludesFuel string `xml:"HourlyCostIncludesFuel,attr"`
	GlideRatio             string `xml:"GlideRatio,attr"`
	ServiceCeiling         string `xml:"ServiceCeiling,attr"`
	Climb                  struct {
		FpmSL             string `xml:"FpmSL,attr"`
		FpmSC             string `xml:"FpmSC,attr"`
		IndicatedAirspeed string `xml:"IndicatedAirspeed,attr"`
		FuelBurnSL        string `xml:"FuelBurnSL,attr"`
		FuelBurnSC        string `xml:"FuelBurnSC,attr"`
	} `xml:"ClimbProfile"`
	Descent struct {
		Fpm               string `xml:"Fpm,attr"`
		IndicatedAirspeed string `xml:"IndicatedAirspeed,attr"`
		FuelBurn          string `xml:"FuelBurn,attr"`
	} `xml:"DescentProfile"`
	Cruise []cruiseDoc `xml:"CruiseProfiles>CruiseProfile"`
}

// loadingPointDoc is one of an aircraft's loading points: a tank, a
// FuelLoadingPoint, with what it holds and the part of it that can't be
// used, in the fuel's unit, or a place for payload, in kg, with what it
// holds, UNCONFIRMED, see Aircraft.Capacities; DefaultValue is what
// SkyDemon puts there for a new route.
type loadingPointDoc struct {
	XMLName      xml.Name
	Name         string `xml:"Name,attr"`
	Capacity     string `xml:"Capacity,attr"`
	Unusable     string `xml:"Unusable,attr"`
	DefaultValue string `xml:"DefaultValue,attr"`
	LeverArm     string `xml:"LeverArm,attr"`
	LeverArmLat  string `xml:"LeverArmLat,attr"`
}

// fuelPoint is the element of a tank among an aircraft's loading points.
const fuelPoint = "FuelLoadingPoint"

// tanks are a's loading points for fuel, in its order.
func (a *aircraftDoc) tanks() []*loadingPointDoc {
	var out []*loadingPointDoc

	for _, p := range a.LoadingPoints.All {
		if p.XMLName.Local == fuelPoint {
			out = append(out, p)
		}
	}

	return out
}

// fuelUnusable is the fuel a's tanks hold that can't be used, in the
// fuel's unit: each tank's, no more than it holds, where that is known.
func (a *aircraftDoc) fuelUnusable() float64 {
	var out float64

	for _, t := range a.tanks() {
		unusable := number(t.Unusable)
		if capacity := number(t.Capacity); capacity > 0 {
			unusable = min(unusable, capacity)
		}

		out += unusable
	}

	return out
}

// cruiseDoc is one of an aircraft's cruise profiles.
type cruiseDoc struct {
	Name         string `xml:"Name,attr"`
	AirspeedType string `xml:"AirspeedType,attr"`
	Airspeed     string `xml:"Airspeed,attr"`
	FuelBurn     string `xml:"FuelBurn,attr"`
	Entries      []struct {
		Level    string `xml:"Level,attr"`
		Airspeed string `xml:"Airspeed,attr"`
		FuelBurn string `xml:"FuelBurn,attr"`
	} `xml:"Entry"`
}

// ParseRoutes reads every route of a .flightplan, with the aircraft it
// holds, or, for routes that only refer to it, read from aircraftDir,
// SkyDemon's folder of .aircraft files, if there, in the file's order,
// which is the plan's, one for each flight. They share the aircraft. A
// route that can't be read, e.g. one without points yet, as SkyDemon may
// save a plan still being made, is left out, the others still flown:
// skipped says why, naming it, e.g. "route 3: a route needs at least two
// points". Without any other, that is the error, as is a file without a
// PrimaryRoute, or of more than MaxFile bytes.
func ParseRoutes(r io.Reader, aircraftDir fs.FS) ([]Route, []error, error) {
	b, err := fileio.ReadAtMost(r, MaxFile)
	if err != nil {
		return nil, nil, fmt.Errorf("flight plan: %w", err)
	}

	// Also one in Windows-1252 or ISO-8859-1, declared, or in the ANSI
	// code page, not, as a file saved by an older SkyDemon or edited by
	// hand may be.
	var d doc

	err = charset.DecodeXML(b, &d)
	if err != nil {
		return nil, nil, fmt.Errorf("read flight plan: %w", err)
	}

	docs := d.routes()
	if !slices.ContainsFunc(docs, (*routeDoc).selected) {
		return nil, nil, errNoRoute
	}

	referred, file, aircraftErr := referredAircraft(&d, aircraftDir)

	var plane *Aircraft
	if d.Aircraft != nil {
		plane = new(d.Aircraft.asAircraft())
	}

	var (
		out      = make([]Route, 0, len(docs))
		skipped  []error
		firstErr error
	)

	for i, rdoc := range docs {
		one, err := routeOf(&d, rdoc)
		if err != nil {
			skipped = append(skipped, fmt.Errorf("route %d: %w", i+1, err))

			if firstErr == nil {
				firstErr = err
			}

			continue
		}

		one.Number, one.FileRoutes, one.Selected = i+1, len(docs), rdoc.selected()
		one.Plane = plane
		one.AircraftReferred, one.AircraftFile, one.AircraftErr = referred, file, aircraftErr
		out = append(out, one)
	}

	if len(out) == 0 {
		return nil, nil, firstErr
	}

	return out, skipped, nil
}

// Planned is what a route is planned with: its aircraft, by its name and
// registration, held or referred to, and the cruise profile its
// PrimaryRoute names, "" for none.
type Planned struct {
	Name, Registration, CruiseProfile string
}

// MaxFile is the most of a .flightplan ParseRoutes reads, far more than
// any: SkyDemon's are a few KiB.
const MaxFile = 1 << 20

// maxPlanned is how much of a route ReadPlanned reads at most: far more
// than its aircraft, a few KiB, and the routes before its PrimaryRoute,
// of a few KiB each.
// docDepth is the depth of the document's own elements, below its root.
const (
	maxPlanned = 64 << 10
	docDepth   = 2
)

// ReadPlanned reads what the .flightplan r is planned with, see Planned,
// and nothing else of it, e.g. none of its points nor its aircraft's
// file: to tell a pilot's routes of an aircraft cheaply. It reads up to
// the PrimaryRoute's start, which SkyDemon writes after the aircraft and
// the routes before it in the plan, of the first maxPlanned bytes, decoded
// as ParseRoutes does, see charset.ReadXML: e.g. one in UTF-16, or one
// that isn't UTF-8 and says nothing of its encoding in the ANSI code page.
// One without a PrimaryRoute there is an error.
func ReadPlanned(r io.Reader) (Planned, error) {
	b, err := io.ReadAll(io.LimitReader(r, maxPlanned))
	if err != nil {
		return Planned{}, fmt.Errorf("read flight plan: %w", err)
	}

	var out Planned

	err = charset.ReadXML(b, func(dec *xml.Decoder) error {
		var readErr error

		out, readErr = readPlanned(dec)

		return readErr
	})
	if err != nil {
		return Planned{}, err
	}

	return out, nil
}

// readPlanned is ReadPlanned of dec, as read: the attributes of the
// aircraft, Aircraft or AircraftReference, and the PrimaryRoute's
// CruiseProfile, of the elements of the document's own, until the
// PrimaryRoute.
func readPlanned(dec *xml.Decoder) (Planned, error) {
	var out Planned

	for depth := 0; ; {
		tok, err := dec.Token()

		switch {
		case errors.Is(err, io.EOF):
			return Planned{}, errNoRoute
		case err != nil:
			return Planned{}, fmt.Errorf("read flight plan: %w", err)
		}

		switch t := tok.(type) {
		case xml.StartElement:
			depth++
			if depth != docDepth {
				continue
			}

			switch t.Name.Local {
			case "Aircraft", "AircraftReference":
				out.Name, out.Registration = attrOf(t, "Name"), attrOf(t, "Registration")
			case primaryElement:
				out.CruiseProfile = attrOf(t, "CruiseProfile")

				return out, nil
			}
		case xml.EndElement:
			depth--
		}
	}
}

// attrOf is the value of e's attribute of the name, "" without.
func attrOf(e xml.StartElement, name string) string {
	for _, a := range e.Attr {
		if a.Name.Local == name {
			return a.Value
		}
	}

	return ""
}

// routeOf is the route rdoc of d, with d's aircraft, but not where that
// came from: see referredAircraft.
func routeOf(d *doc, rdoc *routeDoc) (Route, error) {
	out := Route{
		Number:           0,
		FileRoutes:       0,
		Selected:         false,
		Points:           nil,
		Alternates:       nil,
		AlternatesLost:   0,
		LevelFt:          level(rdoc.Level),
		FlightLevel:      flightLevel(rdoc.Level),
		VFR:              strings.EqualFold(rdoc.Rules, "Vfr"),
		Aircraft:         aircraft(d),
		Equipment:        equipment(d),
		CruiseProfile:    rdoc.CruiseProfile,
		Departure:        fromFileTime(rdoc.Time),
		Loads:            loads(d, rdoc),
		FuelMass:         fuelMass(d),
		FuelUnitKnown:    fuelUnitKnown(d),
		FuelShown:        fuelShown(d),
		Performance:      performance(d, rdoc),
		Profile:          profile(d),
		Plane:            nil,
		AircraftReferred: false,
		AircraftFile:     "",
		AircraftErr:      nil,
	}

	var err error

	out.Points, err = points(rdoc, out.LevelFt, out.FlightLevel)
	if err != nil {
		return Route{}, err
	}

	out.Alternates, out.AlternatesLost = alternates(rdoc, out.LevelFt, out.FlightLevel)

	return out, nil
}

// alternates are rdoc's, as points has the legs, but for those whose
// position can't be read, and how many these are: the route is flown
// without. One to nowhere is none. One of no ToType, as in a file published,
// is an aerodrome too.
func alternates(rdoc *routeDoc, levelFt int, atFlightLevel bool) ([]Point, int) {
	var out []Point

	lost := 0

	for i := range rdoc.Alternates {
		leg := rdoc.Alternates[i]
		if leg.ToType == "" {
			leg.ToType = route.TypeAerodrome
		}

		p, err := legEnd(&leg, levelFt, atFlightLevel)

		switch {
		case err == nil:
			out = append(out, p)
		case leg.To != "":
			lost++
		}
	}

	return out, lost
}

// legEnd is the point leg goes to, at its level, else at the route's,
// see points.
func legEnd(leg *legDoc, levelFt int, atFlightLevel bool) (Point, error) {
	p, err := point(leg.To, leg.ToType)
	if err != nil {
		return Point{}, err
	}

	p.LevelFt, p.FlightLevel = level(leg.Level), flightLevel(leg.Level)
	if p.LevelFt == 0 {
		p.LevelFt, p.FlightLevel = levelFt, atFlightLevel
	}

	p.LevelAtEnd = strings.EqualFold(leg.LevelChange, "F")

	return p, nil
}

// points are rdoc's, the legs without a level of their own at the route's,
// levelFt, a flight level with atFlightLevel.
func points(rdoc *routeDoc, levelFt int, atFlightLevel bool) ([]Point, error) {
	start, err := point(rdoc.Start, rdoc.StartType)
	if err != nil {
		return nil, fmt.Errorf("start: %w", err)
	}

	out := []Point{start}

	for i := range rdoc.Legs {
		leg := &rdoc.Legs[i]
		if leg.To == "" {
			continue // the weight and balance, airfields and such
		}

		p, err := legEnd(leg, levelFt, atFlightLevel)
		if err != nil {
			// The start is point 0.
			return nil, fmt.Errorf("point %d: %w", len(out), err)
		}

		out = append(out, p)
	}

	if len(out) < minPoints {
		return nil, errTooShort
	}

	return out, nil
}

func point(pos, typ string) (Point, error) {
	lat, lon, err := ParsePosition(pos)
	if err != nil {
		return Point{}, err
	}

	return Point{
		Lat: lat, Lon: lon, LevelFt: 0, FlightLevel: false, LevelAtEnd: false,
		Aerodrome: route.IsType(typ, route.TypeAerodrome),
		Type:      typ,
	}, nil
}

const (
	feetPerFlightLevel = 100
	// MaxLevelFt is FL999, far above any aircraft SkyDemon plans for: a
	// level or ceiling above it is no real one, and would overflow int.
	// It is the highest level SkyDemonConnect reads, also of SimBrief.
	MaxLevelFt = 999 * feetPerFlightLevel
)

// level is a route's level in feet: 2000, or FL55 as 5500. Anything else,
// e.g. "MSL", or above MaxLevelFt, is not given.
func level(s string) int {
	s = strings.TrimSpace(s)
	scale := 1

	if rest, ok := strings.CutPrefix(strings.ToUpper(s), "FL"); ok {
		s, scale = rest, feetPerFlightLevel
	}

	v, err := strconv.Atoi(s)
	if err != nil || v <= 0 || v > MaxLevelFt/scale {
		return 0
	}

	return v * scale
}

// ParseLevel is a route's or a leg's Level in feet, and whether it is a
// flight level: 0 for none of its own, e.g. "MSL", which is a leg's at the
// route's.
func ParseLevel(s string) (int, bool) { return level(s), flightLevel(s) }

// feet is a non-negative altitude of an attribute in whole feet; ok is
// false for anything else: no number, e.g. empty, a number below 0 or
// above MaxLevelFt, also NaN or infinity, which no aircraft has, and one
// too large for a float64, such as 1e999.
func feet(s string) (int, bool) {
	v, err := strconv.ParseFloat(strings.TrimSpace(s), 64)
	if err != nil || !(v >= 0 && v <= MaxLevelFt) {
		return 0, false
	}

	return int(v), true
}

// ceiling is an aircraft's ceiling in feet, 0 when not given or beyond
// any aircraft's.
func ceiling(s string) int {
	ft, _ := feet(s)

	return ft
}

// flightLevel reports whether a level is given as a flight level, FL55.
func flightLevel(s string) bool {
	return level(s) > 0 && strings.HasPrefix(strings.ToUpper(strings.TrimSpace(s)), "FL")
}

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
// flight: the PrimaryRoute, then a Route element for each flight after
// the first, each with its own start, level, rules, cruise profile and
// weight and balance.
//
// It also knows SkyDemon's folders beside its Routes folder: Aircraft and
// Waypoints, see AircraftFolder and WaypointsFolder.
package flightplan

import (
	"bytes"
	"cmp"
	"encoding/xml"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"path"
	"slices"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/saschagrunert/skydemon-connect/internal/charset"
	"github.com/saschagrunert/skydemon-connect/internal/route"
)

// Point is one point of a route, as the plugins take it, without the
// names, which the route server adds: one type, so that a field added
// reaches them. LevelFt is the one set for the leg, else the route's
// level, 0 also when neither is given. LevelAtEnd is SkyDemon's
// LevelChange "F" rather than "B": SkyDemon sets it by itself, as its
// profile shows, it seems where airspace above the leg before allows the
// climb only after the leg's start. Type is UserWaypoint for one of the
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

// Route is a route of a flight plan: its primary route, or one of those
// after it, see ParseRoutes.
type Route struct {
	// Number is which of its file's routes it is, from 1 for the primary
	// one, and FileRoutes how many the file holds, also those left out.
	Number, FileRoutes int
	Points             []Point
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
	// of the route, see fileTime: the zero time without.
	Departure time.Time
	// Loads are the route's weight and balance, in SkyDemon's order.
	Loads []route.Load
	// FuelMass is whether the aircraft's fuel is measured by mass.
	FuelMass bool
	// FuelUnitKnown is whether the route's aircraft says how its fuel is
	// measured: without, fuel is taken as litres.
	FuelUnitKnown bool
	// Performance is nil without the route's aircraft.
	Performance *Performance
	// Profile is the aircraft's masses and fuel capacity, nil without the
	// route's aircraft.
	Profile *route.Profile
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
	// Primary is the first route, Others those after it, of a plan with
	// several landings, in the file's order: SkyDemon saves the primary
	// one first.
	Primary *routeDoc  `xml:"PrimaryRoute"`
	Others  []routeDoc `xml:"Route"`
}

// routeDoc is a route of a .flightplan, the PrimaryRoute or a Route.
type routeDoc struct {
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
	// Legs are every element with a To, whatever the course type:
	// RhumbLineRoute and its siblings.
	// A leg's Level is the altitude set for it, "MSL" without one:
	// then it is the route's, which changes with it in SkyDemon.
	Legs []struct {
		To     string `xml:"To,attr"`
		ToType string `xml:"ToType,attr"`
		Level  string `xml:"Level,attr"`
		// LevelChange is "B" or "F": see Point.LevelAtEnd.
		LevelChange string `xml:"LevelChange,attr"`
	} `xml:",any"`
}

// aircraftDoc is an aircraft as SkyDemon saves it: in a route, or in a
// file of its own, an .aircraft.
type aircraftDoc struct {
	// fromFile is whether it was read from its own file.
	fromFile bool

	Name                string `xml:"Name,attr"`
	Registration        string `xml:"Registration,attr"`
	Type                string `xml:"Type,attr"`
	FuelMeasurementType string `xml:"FuelMeasurementType,attr"`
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
	// LoadingPoints are its loading points, in its order: a
	// FuelLoadingPoint for a tank, see tanks, else a LoadingPoint.
	LoadingPoints struct {
		All []loadingPointDoc `xml:",any"`
	} `xml:"LoadingPoints"`
	TaxiFuel       string `xml:"TaxiFuel,attr"`
	ServiceCeiling string `xml:"ServiceCeiling,attr"`
	Climb          struct {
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
// used, in the fuel's unit, or a place for payload, in kg.
type loadingPointDoc struct {
	XMLName  xml.Name
	Name     string `xml:"Name,attr"`
	Capacity string `xml:"Capacity,attr"`
	Unusable string `xml:"Unusable,attr"`
}

// fuelPoint is the element of a tank among an aircraft's loading points.
const fuelPoint = "FuelLoadingPoint"

// tanks are a's loading points for fuel, in its order.
func (a *aircraftDoc) tanks() []loadingPointDoc {
	var out []loadingPointDoc

	for _, p := range a.LoadingPoints.All {
		if p.XMLName.Local == fuelPoint {
			out = append(out, p)
		}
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
// SkyDemon's folder of .aircraft files, if there, in the file's order:
// the primary route first, then, for a plan with several landings, the
// route of each flight after it. They share the aircraft. A route after
// the primary one that can't be read, e.g. one without points yet, as
// SkyDemon may save a plan still being made, is left out, the others
// still flown: skipped says why, naming it, e.g. "route 3: a route needs
// at least two points". A primary route that can't be read fails them
// all.
func ParseRoutes(r io.Reader, aircraftDir fs.FS) ([]Route, []error, error) {
	b, err := io.ReadAll(r)
	if err != nil {
		return nil, nil, fmt.Errorf("read flight plan: %w", err)
	}

	// Also one in Windows-1252 or ISO-8859-1, declared or not, as a file
	// saved by an older SkyDemon or edited by hand may be.
	var d doc

	err = charset.DecodeXML(b, &d)
	if err != nil {
		return nil, nil, fmt.Errorf("read flight plan: %w", err)
	}

	if d.Primary == nil {
		return nil, nil, errNoRoute
	}

	referred, file, aircraftErr := referredAircraft(&d, aircraftDir)

	docs := make([]*routeDoc, 0, 1+len(d.Others))
	docs = append(docs, d.Primary)

	for i := range d.Others {
		docs = append(docs, &d.Others[i])
	}

	var (
		out     = make([]Route, 0, len(docs))
		skipped []error
	)

	for i, rdoc := range docs {
		one, err := routeOf(&d, rdoc)

		switch {
		case err != nil && i == 0:
			return nil, nil, err
		case err != nil:
			// The primary route is route 1.
			skipped = append(skipped, fmt.Errorf("route %d: %w", i+1, err))

			continue
		}

		one.Number, one.FileRoutes = i+1, len(docs)
		one.AircraftReferred, one.AircraftFile, one.AircraftErr = referred, file, aircraftErr
		out = append(out, one)
	}

	return out, skipped, nil
}

// Planned is what a route is planned with: its aircraft, by its name and
// registration, held or referred to, and the cruise profile its
// PrimaryRoute names, "" for none.
type Planned struct {
	Name, Registration, CruiseProfile string
}

// maxPlanned is how much of a route ReadPlanned reads at most: its
// aircraft and the start of its PrimaryRoute come first, a few KiB.
// docDepth is the depth of the document's own elements, below its root.
const (
	maxPlanned = 64 << 10
	docDepth   = 2
)

// ReadPlanned reads what the .flightplan r is planned with, see Planned,
// and nothing else of it, e.g. none of its points nor its aircraft's
// file: to tell a pilot's routes of an aircraft cheaply. It reads up to
// the PrimaryRoute's start, which SkyDemon writes after the aircraft, of
// the first maxPlanned bytes; one that isn't UTF-8 and says nothing of
// its encoding is read as Windows-1252, as ParseRoutes does. One without
// a PrimaryRoute there is an error.
func ReadPlanned(r io.Reader) (Planned, error) {
	var read bytes.Buffer

	limited := io.LimitReader(r, maxPlanned)

	out, err := readPlanned(io.TeeReader(limited, &read))
	if err == nil {
		return out, nil
	}

	_, copyErr := io.Copy(&read, limited)
	if copyErr != nil || utf8.Valid(read.Bytes()) {
		return Planned{}, errors.Join(err, copyErr)
	}

	return readPlanned(strings.NewReader(charset.Decode1252(read.Bytes())))
}

// readPlanned is ReadPlanned of r, as read: the attributes of the
// aircraft, Aircraft or AircraftReference, and the PrimaryRoute's
// CruiseProfile, of the elements of the document's own, until the
// PrimaryRoute.
func readPlanned(r io.Reader) (Planned, error) {
	var out Planned

	dec := charset.NewXMLDecoder(r)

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
			case "PrimaryRoute":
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
		Points:           nil,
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
		Performance:      performance(d, rdoc),
		Profile:          profile(d),
		AircraftReferred: false,
		AircraftFile:     "",
		AircraftErr:      nil,
	}

	var err error

	out.Points, err = points(rdoc, out.LevelFt, out.FlightLevel)
	if err != nil {
		return Route{}, err
	}

	return out, nil
}

// points are rdoc's, the legs without a level of their own at the route's,
// levelFt, a flight level with atFlightLevel.
func points(rdoc *routeDoc, levelFt int, atFlightLevel bool) ([]Point, error) {
	start, err := point(rdoc.Start, rdoc.StartType)
	if err != nil {
		return nil, fmt.Errorf("start: %w", err)
	}

	out := []Point{start}

	for _, leg := range rdoc.Legs {
		if leg.To == "" {
			continue // the weight and balance, airfields and such
		}

		p, err := point(leg.To, leg.ToType)
		if err != nil {
			// The start is point 0.
			return nil, fmt.Errorf("point %d: %w", len(out), err)
		}

		p.LevelFt, p.FlightLevel = level(leg.Level), flightLevel(leg.Level)
		if p.LevelFt == 0 {
			p.LevelFt, p.FlightLevel = levelFt, atFlightLevel
		}

		p.LevelAtEnd = strings.EqualFold(leg.LevelChange, "F")

		out = append(out, p)
	}

	if len(out) < minPoints {
		return nil, errTooShort
	}

	return out, nil
}

// referredAircraft reports whether d only refers to its aircraft, and then
// reads it into d from its file in dir, if there, with the file's name, or
// why it wasn't read.
func referredAircraft(d *doc, dir fs.FS) (bool, string, error) {
	if d.Aircraft != nil || d.AircraftRef == nil {
		return false, "", nil
	}

	a, file, err := findAircraft(dir, d.AircraftRef.Name, d.AircraftRef.Registration)
	d.Aircraft = a

	return true, file, err
}

// maxAircraftFile is far more than any .aircraft: SkyDemon's are a few
// KiB.
const maxAircraftFile = 1 << 20

// findAircraft is the aircraft of the name and registration in dir, and
// its file's name; nil and "" without, also without dir, with the files
// that couldn't be read. SkyDemon names the files after both, e.g.
// "Diamond DA40D (D-EHYL).aircraft", tried first, as each file read may
// have to come down from OneDrive; another one may hold it, renamed.
func findAircraft(dir fs.FS, name, registration string) (*aircraftDoc, string, error) {
	if dir == nil {
		return nil, "", nil
	}

	guess := name + " (" + registration + ")" + aircraftExt

	a, err := guessAircraft(dir, guess, name, registration)
	if err == nil {
		return a, guess, nil
	}

	// Windows opens the guess in any case: a file named so but for the
	// case was read, or failed, already.
	read := !errors.Is(err, errNoGuessFile)

	if errors.Is(err, errNotGuessed) {
		err = nil
	}

	// Found in another file, the aircraft is no longer missing: what
	// failed of the guess, e.g. a name Windows doesn't allow, is moot.
	a, file, scanErr := scanAircraft(dir, guess, read, name, registration)
	if a != nil {
		return a, file, nil
	}

	return nil, "", errors.Join(err, scanErr)
}

// errNotGuessed: the file SkyDemon would name the aircraft's isn't there,
// errNoGuessFile, or holds another one.
var (
	errNotGuessed  = errors.New("not in the file named after it")
	errNoGuessFile = fmt.Errorf("%w: no such file", errNotGuessed)
)

// guessAircraft is the aircraft of the name and registration in the file
// SkyDemon names after both, guess; errNotGuessed without, errNoGuessFile
// without that file, another error for a file that couldn't be read. A
// guess Windows refuses as a file's name, so that SkyDemon saved the
// aircraft under another, isn't there either: it isn't tried with a
// character Windows refuses, and a folder that refuses it otherwise, with
// fs.ErrInvalid, doesn't hold it.
func guessAircraft(dir fs.FS, guess, name, registration string) (*aircraftDoc, error) {
	if !fs.ValidPath(guess) || strings.ContainsFunc(guess, notInFileName) {
		return nil, errNoGuessFile
	}

	a, err := readAircraft(dir, guess)

	switch {
	case errors.Is(err, fs.ErrNotExist), errors.Is(err, fs.ErrInvalid):
		return nil, errNoGuessFile
	case err != nil:
		return nil, err
	case a.is(name, registration):
		return a, nil
	default:
		return nil, errNotGuessed
	}
}

// notInFileName reports whether r can't be in a file's name on Windows:
// a separator, a control character or one of `:*?"<>|`.
func notInFileName(r rune) bool { return r < ' ' || strings.ContainsRune(`/\:*?"<>|`, r) }

// scanAircraft is the aircraft of the name and registration in any file
// of dir but guess, tried already, and its file's name; nil and ""
// without, with the files that couldn't be read. With the guess read, a
// file named so but for the case is skipped too: Windows opened it for
// the guess, whose error isn't reported twice.
func scanAircraft(
	dir fs.FS,
	guess string,
	read bool,
	name, registration string,
) (*aircraftDoc, string, error) {
	entries, err := fs.ReadDir(dir, ".")
	if err != nil {
		return nil, "", fmt.Errorf("aircraft folder: %w", err)
	}

	var errs []error

	for _, entry := range entries {
		if entry.Name() == guess || read && strings.EqualFold(entry.Name(), guess) ||
			entry.IsDir() ||
			!strings.EqualFold(path.Ext(entry.Name()), aircraftExt) {
			continue
		}

		a, err := readAircraft(dir, entry.Name())

		switch {
		case err != nil:
			errs = append(errs, err)
		case a.is(name, registration):
			return a, entry.Name(), nil
		}
	}

	return nil, "", errors.Join(errs...)
}

// Aircraft is an aircraft of SkyDemon's folder, with its cruise profiles,
// for a route made of a SimBrief plan.
type Aircraft struct {
	route.Aircraft

	// Cruise are its cruise profiles, in its order.
	Cruise []CruiseProfile
}

// CruiseProfile is one of an aircraft's cruise profiles: its airspeeds,
// true or indicated, and burns by level, at least one entry, as SkyDemon
// plans with them.
type CruiseProfile struct {
	// Name is as a route names it, e.g. "75 % (25/2500)".
	Name         string
	TrueAirspeed bool
	// Entries are by level; a profile without, of one airspeed, has one
	// at 0 ft.
	Entries []route.CruiseEntry
}

// AircraftIn are the aircraft in dir, SkyDemon's folder of .aircraft
// files, in the order of their files' names, with the files that
// couldn't be read.
func AircraftIn(dir fs.FS) ([]Aircraft, error) {
	entries, err := fs.ReadDir(dir, ".")
	if err != nil {
		return nil, fmt.Errorf("aircraft folder: %w", err)
	}

	var (
		out  []Aircraft
		errs []error
	)

	for _, entry := range entries {
		if entry.IsDir() || !strings.EqualFold(path.Ext(entry.Name()), aircraftExt) {
			continue
		}

		a, err := readAircraft(dir, entry.Name())
		if err != nil {
			errs = append(errs, err)

			continue
		}

		out = append(out, a.asAircraft())
	}

	return out, errors.Join(errs...)
}

// asAircraft is a as an Aircraft.
func (a *aircraftDoc) asAircraft() Aircraft {
	out := Aircraft{
		Name:         a.Name,
		Registration: a.Registration,
		Type:         a.Type,
		Cruise:       make([]CruiseProfile, 0, len(a.Cruise)),
	}

	for i := range a.Cruise {
		out.Cruise = append(out.Cruise, a.Cruise[i].profile())
	}

	return out
}

// aircraftExt is the extension of SkyDemon's aircraft files.
const aircraftExt = ".aircraft"

// is reports whether a is the aircraft of the name and registration.
func (a *aircraftDoc) is(name, registration string) bool {
	return a.Name == name && a.Registration == registration
}

// readAircraft reads the .aircraft file of the name in dir.
func readAircraft(dir fs.FS, name string) (*aircraftDoc, error) {
	f, err := dir.Open(name)
	if err != nil {
		return nil, fmt.Errorf("open aircraft: %w", err)
	}

	defer func() { _ = f.Close() }()

	b, err := io.ReadAll(io.LimitReader(f, maxAircraftFile))
	if err != nil {
		return nil, fmt.Errorf("read aircraft %s: %w", name, err)
	}

	// Also one in Windows-1252 or ISO-8859-1, declared or not, as a file
	// saved by an older SkyDemon or edited by hand may be.
	var a aircraftDoc

	err = charset.DecodeXML(b, &a)
	if err != nil {
		return nil, fmt.Errorf("read aircraft %s: %w", name, err)
	}

	a.fromFile = true

	return &a, nil
}

// aircraft is the aircraft planned with, the route's aircraft or as it
// refers to it.
func aircraft(d *doc) route.Aircraft {
	switch {
	case d.Aircraft != nil:
		return route.Aircraft{
			Name: d.Aircraft.Name, Registration: d.Aircraft.Registration, Type: d.Aircraft.Type,
		}
	case d.AircraftRef != nil:
		return route.Aircraft{
			Name: d.AircraftRef.Name, Registration: d.AircraftRef.Registration, Type: "",
		}
	default:
		return route.Aircraft{Name: "", Registration: "", Type: ""}
	}
}

// equipment is the aircraft's for a flight plan, empty without the
// route's aircraft.
func equipment(d *doc) Equipment {
	a := d.Aircraft
	if a == nil {
		return Equipment{}
	}

	return Equipment{
		COMNAV:       strings.TrimSpace(a.Equipment1),
		Surveillance: strings.TrimSpace(a.Equipment2),
		PBN:          strings.TrimSpace(a.PbnEquipment),
		COM:          strings.TrimSpace(a.OtherCommsEquipment),
		NAV:          strings.TrimSpace(a.OtherNavEquipment),
		HexCode:      strings.TrimSpace(a.HexCode),
		MaxWeightKg:  number(a.MaximumWeight),
	}
}

// performance is the aircraft's, with the cruise profile rdoc is planned
// with: nil without the route's aircraft. A profile not found is the
// aircraft's first, flagged as CruiseMissing.
func performance(d *doc, rdoc *routeDoc) *Performance {
	a := d.Aircraft
	if a == nil {
		return nil
	}

	out := &Performance{
		Cruise:           rdoc.CruiseProfile,
		TrueAirspeed:     false,
		Entries:          nil,
		ClimbFpm:         number(a.Climb.FpmSL),
		ClimbFpmCeiling:  number(a.Climb.FpmSC),
		ClimbKIAS:        number(a.Climb.IndicatedAirspeed),
		ClimbBurn:        number(a.Climb.FuelBurnSL),
		ClimbBurnCeiling: number(a.Climb.FuelBurnSC),
		DescentFpm:       magnitude(a.Descent.Fpm),
		DescentKIAS:      number(a.Descent.IndicatedAirspeed),
		DescentBurn:      number(a.Descent.FuelBurn),
		CeilingFt:        ceiling(a.ServiceCeiling),
		TaxiFuel:         number(a.TaxiFuel),
	}

	i := slices.IndexFunc(a.Cruise, func(p cruiseDoc) bool {
		return p.Name == rdoc.CruiseProfile
	})
	if i < 0 {
		out.Cruise, out.CruiseMissing = "", true
	}

	if i < 0 && len(a.Cruise) > 0 {
		i = 0
		out.Cruise = a.Cruise[0].Name
	}

	if i >= 0 {
		c := a.Cruise[i].profile()
		out.TrueAirspeed, out.Entries = c.TrueAirspeed, c.Entries
	}

	return out
}

// profile is c as a CruiseProfile, its entries by level, as CruiseAt
// takes them.
func (c *cruiseDoc) profile() CruiseProfile {
	out := CruiseProfile{
		Name:         c.Name,
		TrueAirspeed: strings.EqualFold(c.AirspeedType, "True"),
		Entries:      nil,
	}

	for _, entry := range c.Entries {
		// One beyond any aircraft's levels, or of no level, is no
		// entry, rather than one at 0 ft below the real ones.
		levelFt, ok := feet(entry.Level)
		if !ok {
			continue
		}

		out.Entries = append(out.Entries, route.CruiseEntry{
			LevelFt: levelFt, Kt: number(entry.Airspeed), Burn: number(entry.FuelBurn),
		})
	}

	if len(out.Entries) == 0 {
		out.Entries = []route.CruiseEntry{
			{LevelFt: 0, Kt: number(c.Airspeed), Burn: number(c.FuelBurn)},
		}
	}

	// Once here, for CruiseAt.
	slices.SortStableFunc(out.Entries, func(a, b route.CruiseEntry) int {
		return cmp.Compare(a.LevelFt, b.LevelFt)
	})

	return out
}

// profile is the aircraft's masses and fuel capacity: nil without the
// route's aircraft.
func profile(d *doc) *route.Profile {
	a := d.Aircraft
	if a == nil {
		return nil
	}

	out := &route.Profile{
		EmptyKg:       number(a.EmptyWeight),
		MaxKg:         number(a.MaximumWeight),
		EnvelopeMaxKg: envelopeMax(a.EnvelopeType, a.Envelope),
		FuelCapacity:  0,
		FuelUnusable:  0,
		FuelKgPerL:    fuelDensity(a.FuelType),
	}

	for _, t := range a.tanks() {
		capacity := number(t.Capacity)
		out.FuelCapacity += capacity
		out.FuelUnusable += min(number(t.Unusable), capacity)
	}

	return out
}

// fuelDensity is the usual density of a fuel of SkyDemon's in kg per
// litre, by a word of its name, e.g. MoDiesel, JetA. A given batch may
// differ by a few percent, e.g. mogas at 0.74 to 0.75, Jet A at 0.775 to
// 0.84: the EFB app's check of the fuel capacity, within 2 %, may then
// tell apart tanks that hold the same. 0 for a fuel of no known density.
func fuelDensity(fuel string) float64 {
	f := strings.ToLower(fuel)

	for _, d := range []struct {
		word   string
		kgPerL float64
	}{
		{"diesel", 0.84},
		{"jet", 0.80},
		{"avgas", 0.72},
		{"mogas", 0.72},
	} {
		if strings.Contains(f, d.word) {
			return d.kgPerL
		}
	}

	return 0
}

// envelopeMax is the highest mass of an envelope of the type, 0 without
// one. Only a DatumDistance envelope, pairs of a lever arm and a mass, is
// known to have its masses so: another type's is none.
func envelopeMax(typ, envelope string) float64 {
	if !strings.EqualFold(strings.TrimSpace(typ), "DatumDistance") {
		return 0
	}

	values := strings.Split(envelope, ",")
	if len(values)%2 != 0 {
		return 0
	}

	highest := 0.0
	for i := 1; i < len(values); i += 2 {
		highest = max(highest, number(values[i]))
	}

	return highest
}

// number is a non-negative number of an attribute up to maxNumber, 0 for
// anything else.
func number(s string) float64 {
	v, ok := nonNegative(s)
	if !ok {
		return 0
	}

	return v
}

// maxNumber is above any number of an aircraft or its loads, e.g. the
// heaviest aircraft's 640,000 kg, or any amount of fuel or burn: a larger
// one is no real value, and a few would add up to infinity, e.g. a fuel
// load of 1e308 twice.
const maxNumber = 1e6

// nonNegative parses a non-negative number of an attribute up to
// maxNumber, and reports whether it is one.
func nonNegative(s string) (float64, bool) {
	v, err := strconv.ParseFloat(strings.TrimSpace(s), 64)

	// NaN fails every comparison.
	return v, err == nil && v >= 0 && v <= maxNumber
}

// magnitude is the size of a number of an attribute, whatever its sign, as
// SkyDemon's -700 fpm for a descent: 0 for anything else.
func magnitude(s string) float64 {
	return number(strings.TrimPrefix(strings.TrimSpace(s), "-"))
}

// fuelMass is whether the aircraft's fuel is measured by mass.
func fuelMass(d *doc) bool {
	return d.Aircraft != nil && strings.EqualFold(d.Aircraft.FuelMeasurementType, "Mass")
}

// fuelUnitKnown is whether the aircraft says how its fuel is measured.
func fuelUnitKnown(d *doc) bool {
	if d.Aircraft == nil {
		return false
	}

	t := d.Aircraft.FuelMeasurementType

	return strings.EqualFold(t, "Mass") || strings.EqualFold(t, "Volume")
}

// loads is rdoc's weight and balance. A tank is a loading point the
// aircraft has for fuel, or, without the aircraft's, one named so: see
// fuelName.
func loads(d *doc, rdoc *routeDoc) []route.Load {
	tanks := map[string]bool{}

	if d.Aircraft != nil {
		for _, t := range d.Aircraft.tanks() {
			tanks[t.Name] = true
		}
	}

	out := make([]route.Load, 0, len(rdoc.WeightBalance))

	for _, entry := range rdoc.WeightBalance {
		amount, ok := nonNegative(entry.Weight)
		if !ok {
			continue
		}

		// An aircraft's own file may be newer than the route, its tanks
		// renamed since: an entry of none of them is told by its name.
		fuel := tanks[entry.Name]
		if !fuel && (len(tanks) == 0 || d.Aircraft.fromFile) {
			fuel = fuelName(entry.Name)
		}

		out = append(out, route.Load{Name: entry.Name, Fuel: fuel, Amount: amount})
	}

	return out
}

// fuelName is whether a loading point's name is a tank's. The names are
// the aircraft's in SkyDemon, as its user typed them: "Left Tank" or
// "Kraftstoff" as well as "Main Fuel".
func fuelName(name string) bool {
	n := strings.ToLower(name)

	return slices.ContainsFunc(FuelWords(), func(w string) bool { return strings.Contains(n, w) })
}

// FuelWords are the words, in lower case, of which a loading point's name
// with one is a tank's: see fuelName. The EFB app tells tanks by them too.
func FuelWords() []string {
	return []string{
		"fuel", "tank", "avgas", "mogas", "kraftstoff", "treibstoff", "carburant",
		"combustible", "brandstof",
	}
}

func point(pos, typ string) (Point, error) {
	lat, lon, err := parsePosition(pos)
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

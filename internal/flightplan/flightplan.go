// Package flightplan reads the route of a SkyDemon .flightplan file, the
// format SkyDemon saves routes in, with the aircraft and the weight and
// balance planned.
//
// A saved route holds positions only, no names or airport codes:
//
//	<PrimaryRoute Start="N512526.35 E0121411.00" StartType="Aerodrome" Level="2000" Rules="Vfr">
//	  <RhumbLineRoute To="N513236.00 E0121136.00" ToType="ReportingPoint" Level="MSL" />
//
// so which aerodrome a point is has to be looked up by its position.
package flightplan

import (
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

	"github.com/saschagrunert/skydemon-connect/internal/charset"
)

// Point is one point of a route.
type Point struct {
	Lat, Lon float64
	// LevelFt is the altitude of the leg to the point, in feet: the one
	// set for the leg, else the route's level. 0 for the start, and when
	// neither is given.
	LevelFt int
	// FlightLevel is whether LevelFt was given as a flight level.
	FlightLevel bool
	// LevelAtEnd is whether the leg reaches its level only by its end, at
	// the point, rather than by its start: SkyDemon's LevelChange "F"
	// rather than "B". SkyDemon sets it by itself, as its profile shows,
	// it seems where airspace above the leg before allows the climb only
	// after the leg's start.
	LevelAtEnd bool
	// Aerodrome is whether SkyDemon has the point as an aerodrome.
	Aerodrome bool
	// Type is what SkyDemon has the point as, e.g. Aerodrome, RadioAid,
	// ReportingPoint, Town, for a point picked on a town, UserWaypoint,
	// for one of the pilot's user waypoints in SkyDemon, which the file
	// has no name of, or Unknown.
	Type string
}

// Aircraft is the aircraft a route is planned for, as named in SkyDemon.
type Aircraft struct {
	Name, Registration, Type string
}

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

// Load is what a loading point of the route's weight and balance holds.
type Load struct {
	Name string
	// Fuel is whether it is a fuel tank. Fuel is in litres, or in kg with
	// Route.FuelMass; anything else in kg. SkyDemon saves these units
	// whatever it shows: 74 + 74 for the 39.1 US gal of a pilot log, an
	// empty weight of 824.6 for a DA40.
	Fuel   bool
	Amount float64
}

// CruiseEntry is the airspeed and the fuel burn at one level of a cruise
// profile.
type CruiseEntry struct {
	LevelFt int
	// Kt is the airspeed, true or indicated as the profile says.
	Kt float64
	// Burn is the fuel burned per hour, in the fuel's unit.
	Burn float64
}

// Performance is what the aircraft does as planned in SkyDemon: its
// cruise profile the route is planned with, its climb and its descent.
// Fuel burns are per hour, in the fuel's unit.
type Performance struct {
	// Cruise names the profile, e.g. "55 %".
	Cruise string
	// CruiseMissing is whether the route's profile, Route.CruiseProfile,
	// is none of the aircraft's, e.g. one deleted since, or the route
	// names none: Cruise then names the aircraft's first, used instead,
	// "" without any.
	CruiseMissing bool
	// TrueAirspeed is whether its airspeeds are true, else indicated.
	TrueAirspeed bool
	// Entries are by level, lowest first, whatever their order in the
	// file; the profile's own airspeed and burn alone without any.
	Entries []CruiseEntry
	// ClimbFpm is the rate of climb at sea level and at the ceiling.
	ClimbFpm, ClimbFpmCeiling   float64
	ClimbKIAS                   float64
	ClimbBurn, ClimbBurnCeiling float64
	// DescentFpm is the rate of descent, positive.
	DescentFpm  float64
	DescentKIAS float64
	DescentBurn float64
	CeilingFt   int
	// TaxiFuel is the fuel planned for taxiing, in the fuel's unit.
	TaxiFuel float64
}

// Route is the primary route of a flight plan.
type Route struct {
	Points []Point
	// LevelFt is the planned level in feet, 0 when not given. Flight
	// levels are given as feet, e.g. FL55 as 5500, with FlightLevel set.
	LevelFt     int
	FlightLevel bool
	// VFR is whether the route is planned for VFR.
	VFR      bool
	Aircraft Aircraft
	// Equipment is the aircraft's for a flight plan.
	Equipment Equipment
	// CruiseProfile names the aircraft's cruise profile planned with,
	// e.g. "55 %".
	CruiseProfile string
	// Loads are the route's weight and balance, in SkyDemon's order.
	Loads []Load
	// FuelMass is whether the aircraft's fuel is measured by mass.
	FuelMass bool
	// FuelUnitKnown is whether the route's aircraft says how its fuel is
	// measured: without, fuel is taken as litres.
	FuelUnitKnown bool
	// Performance is nil without the route's aircraft.
	Performance *Performance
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

// named is an element with a Name.
type named struct {
	Name string `xml:"Name,attr"`
}

// doc is the part of a .flightplan that matters here.
type doc struct {
	// Aircraft is the aircraft planned with, the route's aircraft:
	// written into the route, or read from its file for a route that only
	// refers to it by name, see ParseWithAircraft.
	Aircraft    *aircraftDoc `xml:"Aircraft"`
	AircraftRef *struct {
		Name         string `xml:"Name,attr"`
		Registration string `xml:"Registration,attr"`
	} `xml:"AircraftReference"`
	Route *struct {
		Start         string `xml:"Start,attr"`
		StartType     string `xml:"StartType,attr"`
		Level         string `xml:"Level,attr"`
		Rules         string `xml:"Rules,attr"`
		CruiseProfile string `xml:"CruiseProfile,attr"`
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
	} `xml:"PrimaryRoute"`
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
	Equipment1          string `xml:"Equipment1,attr"`
	Equipment2          string `xml:"Equipment2,attr"`
	PbnEquipment        string `xml:"PbnEquipment,attr"`
	OtherCommsEquipment string `xml:"OtherCommsEquipment,attr"`
	OtherNavEquipment   string `xml:"OtherNavEquipment,attr"`
	HexCode             string `xml:"HexCode,attr"`
	MaximumWeight       string `xml:"MaximumWeight,attr"`
	// Tanks are its loading points for fuel.
	Tanks          []named `xml:"LoadingPoints>FuelLoadingPoint"`
	TaxiFuel       string  `xml:"TaxiFuel,attr"`
	ServiceCeiling string  `xml:"ServiceCeiling,attr"`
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

// Parse reads the primary route of a .flightplan, with the aircraft it
// holds.
func Parse(r io.Reader) (Route, error) { return ParseWithAircraft(r, nil) }

// ParseWithAircraft is Parse, with the aircraft of a route that only
// refers to it read from aircraftDir, SkyDemon's folder of .aircraft files.
// One not there leaves the route as Parse reads it.
func ParseWithAircraft(r io.Reader, aircraftDir fs.FS) (Route, error) {
	var d doc

	err := decoder(r).Decode(&d)
	if err != nil {
		return Route{}, fmt.Errorf("read flight plan: %w", err)
	}

	if d.Route == nil {
		return Route{}, errNoRoute
	}

	referred, file, aircraftErr := referredAircraft(&d, aircraftDir)

	out := Route{
		Points:           nil,
		LevelFt:          level(d.Route.Level),
		FlightLevel:      flightLevel(d.Route.Level),
		VFR:              strings.EqualFold(d.Route.Rules, "Vfr"),
		Aircraft:         aircraft(&d),
		Equipment:        equipment(&d),
		CruiseProfile:    d.Route.CruiseProfile,
		Loads:            loads(&d),
		FuelMass:         fuelMass(&d),
		FuelUnitKnown:    fuelUnitKnown(&d),
		Performance:      performance(&d),
		AircraftReferred: referred,
		AircraftFile:     file,
		AircraftErr:      aircraftErr,
	}

	out.Points, err = points(&d, out.LevelFt, out.FlightLevel)
	if err != nil {
		return Route{}, err
	}

	return out, nil
}

// decoder reads SkyDemon's XML from r, also one declared in Windows-1252
// or ISO-8859-1, as a file saved by an older SkyDemon or edited by hand
// may be.
func decoder(r io.Reader) *xml.Decoder {
	dec := xml.NewDecoder(r)
	dec.CharsetReader = charset.XMLReader

	return dec
}

// points are the route's, the legs without a level of their own at the
// route's, levelFt, a flight level with atFlightLevel.
func points(d *doc, levelFt int, atFlightLevel bool) ([]Point, error) {
	start, err := point(d.Route.Start, d.Route.StartType)
	if err != nil {
		return nil, fmt.Errorf("start: %w", err)
	}

	out := []Point{start}

	for _, leg := range d.Route.Legs {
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

		out = append(out, Aircraft{Name: a.Name, Registration: a.Registration, Type: a.Type})
	}

	return out, errors.Join(errs...)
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

	a := aircraftDoc{fromFile: true}

	err = decoder(io.LimitReader(f, maxAircraftFile)).Decode(&a)
	if err != nil {
		return nil, fmt.Errorf("read aircraft %s: %w", name, err)
	}

	return &a, nil
}

// aircraft is the aircraft planned with, the route's aircraft or as it
// refers to it.
func aircraft(d *doc) Aircraft {
	switch {
	case d.Aircraft != nil:
		return Aircraft{
			Name: d.Aircraft.Name, Registration: d.Aircraft.Registration, Type: d.Aircraft.Type,
		}
	case d.AircraftRef != nil:
		return Aircraft{
			Name: d.AircraftRef.Name, Registration: d.AircraftRef.Registration, Type: "",
		}
	default:
		return Aircraft{Name: "", Registration: "", Type: ""}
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

// performance is the aircraft's, with the cruise profile the route is
// planned with: nil without the route's aircraft. A profile not found is
// the aircraft's first, flagged as CruiseMissing.
func performance(d *doc) *Performance {
	a := d.Aircraft
	if a == nil {
		return nil
	}

	out := &Performance{
		Cruise:           d.Route.CruiseProfile,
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
		return p.Name == d.Route.CruiseProfile
	})
	if i < 0 {
		out.Cruise, out.CruiseMissing = "", true
	}

	if i < 0 && len(a.Cruise) > 0 {
		i = 0
		out.Cruise = a.Cruise[0].Name
	}

	if i >= 0 {
		p := a.Cruise[i]
		out.TrueAirspeed = strings.EqualFold(p.AirspeedType, "True")

		for _, entry := range p.Entries {
			// One beyond any aircraft's levels is no entry, rather than
			// one at 0 ft below the real ones.
			levelFt, ok := feet(entry.Level)
			if !ok {
				continue
			}

			out.Entries = append(out.Entries, CruiseEntry{
				LevelFt: levelFt, Kt: number(entry.Airspeed), Burn: number(entry.FuelBurn),
			})
		}

		if len(out.Entries) == 0 {
			out.Entries = []CruiseEntry{
				{LevelFt: 0, Kt: number(p.Airspeed), Burn: number(p.FuelBurn)},
			}
		}

		// Once here, for CruiseAt.
		slices.SortStableFunc(out.Entries, func(a, b CruiseEntry) int {
			return cmp.Compare(a.LevelFt, b.LevelFt)
		})
	}

	return out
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

// loads is the route's weight and balance. A tank is a loading point the
// aircraft has for fuel, or, without the aircraft's, one named so: see
// fuelName.
func loads(d *doc) []Load {
	tanks := map[string]bool{}

	if d.Aircraft != nil {
		for _, t := range d.Aircraft.Tanks {
			tanks[t.Name] = true
		}
	}

	out := make([]Load, 0, len(d.Route.WeightBalance))

	for _, entry := range d.Route.WeightBalance {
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

		out = append(out, Load{Name: entry.Name, Fuel: fuel, Amount: amount})
	}

	return out
}

// fuelName is whether a loading point's name is a tank's. The names are
// the aircraft's in SkyDemon, as its user typed them: "Left Tank" or
// "Kraftstoff" as well as "Main Fuel".
func fuelName(name string) bool {
	n := strings.ToLower(name)

	return slices.ContainsFunc([]string{
		"fuel", "tank", "avgas", "mogas", "kraftstoff", "treibstoff", "carburant",
		"combustible", "brandstof",
	}, func(w string) bool { return strings.Contains(n, w) })
}

func point(pos, typ string) (Point, error) {
	lat, lon, err := position(pos)
	if err != nil {
		return Point{}, err
	}

	return Point{
		Lat: lat, Lon: lon, LevelFt: 0, FlightLevel: false, LevelAtEnd: false,
		Aerodrome: strings.EqualFold(typ, "Aerodrome"),
		Type:      typ,
	}, nil
}

const (
	feetPerFlightLevel = 100
	// maxLevelFt is FL999, far above any aircraft SkyDemon plans for: a
	// level or ceiling above it is no real one, and would overflow int.
	maxLevelFt = 999 * feetPerFlightLevel
)

// level is a route's level in feet: 2000, or FL55 as 5500. Anything else,
// e.g. "MSL", or above maxLevelFt, is not given.
func level(s string) int {
	s = strings.TrimSpace(s)
	scale := 1

	if rest, ok := strings.CutPrefix(strings.ToUpper(s), "FL"); ok {
		s, scale = rest, feetPerFlightLevel
	}

	v, err := strconv.Atoi(s)
	if err != nil || v <= 0 || v > maxLevelFt/scale {
		return 0
	}

	return v * scale
}

// feet is a non-negative altitude of an attribute in whole feet, 0 for
// anything else; ok is false for a number below 0 or above maxLevelFt,
// also NaN or infinity, which no aircraft has, and one too large for a
// float64, such as 1e999, which ParseFloat makes infinity.
func feet(s string) (int, bool) {
	v, err := strconv.ParseFloat(strings.TrimSpace(s), 64)
	if (err == nil || errors.Is(err, strconv.ErrRange)) && !(v >= 0 && v <= maxLevelFt) {
		return 0, false
	}

	return int(number(s)), true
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

const (
	// positionParts: latitude and longitude.
	positionParts = 2
	latDegDigits  = 2
	lonDegDigits  = 3
	maxLat        = 90
	maxLon        = 180
)

// position parses "N452346.00 E0115053.00": degrees, minutes and seconds.
func position(s string) (float64, float64, error) {
	parts := strings.Fields(s)
	if len(parts) != positionParts {
		return 0, 0, fmt.Errorf("%w %q", errBadPosition, s)
	}

	lat, latErr := angle(parts[0], 'N', 'S', latDegDigits, maxLat)
	lon, lonErr := angle(parts[1], 'E', 'W', lonDegDigits, maxLon)

	if latErr != nil || lonErr != nil {
		return 0, 0, fmt.Errorf("%w %q", errBadPosition, s)
	}

	return lat, lon, nil
}

const (
	minuteDigits     = 2
	minutesPerDegree = 60
	secondsPerDegree = 3600
)

// angle parses one hemisphere letter, then degDigits digits of degrees, two
// of minutes and the seconds, with decimals.
func angle(s string, pos, neg byte, degDigits int, limit float64) (float64, error) {
	if !plain(s, degDigits) {
		return 0, errBadPosition
	}

	sign, err := hemisphere(s[0], pos, neg)
	if err != nil {
		return 0, err
	}

	num := s[1:]

	// plain made sure of the digits: Atoi can't fail, and ParseFloat only
	// on seconds too large, as +Inf, which the check below refuses.
	deg, _ := strconv.Atoi(num[:degDigits])
	minutes, _ := strconv.Atoi(num[degDigits : degDigits+minuteDigits])
	sec, _ := strconv.ParseFloat(num[degDigits+minuteDigits:], 64)

	if minutes >= minutesPerDegree || sec >= minutesPerDegree {
		return 0, errBadPosition
	}

	v := float64(deg) + float64(minutes)/minutesPerDegree + sec/secondsPerDegree
	if v > limit {
		return 0, errBadPosition
	}

	return sign * v, nil
}

// plain reports whether s, after its letter, is degDigits digits, two
// more of minutes, and at least two of seconds, with decimals. Atoi and
// ParseFloat would also take a sign, ParseFloat an exponent: "N-10000.00"
// or "N45000+1.5" is no position.
func plain(s string, degDigits int) bool {
	if len(s) < 1+degDigits+minuteDigits+minuteDigits {
		return false
	}

	whole, frac, _ := strings.Cut(s[1+degDigits+minuteDigits:], ".")

	return len(whole) >= minuteDigits && digits(s[1:1+degDigits+minuteDigits]+whole) && digits(frac)
}

// digits reports whether s is decimal digits only.
func digits(s string) bool {
	for _, c := range []byte(s) {
		if c < '0' || c > '9' {
			return false
		}
	}

	return true
}

// hemisphere is 1 for pos, -1 for neg.
func hemisphere(c, pos, neg byte) (float64, error) {
	switch c {
	case pos:
		return 1, nil
	case neg:
		return -1, nil
	default:
		return 0, errBadPosition
	}
}

package flightplan

import (
	"errors"
	"fmt"
	"io"
	"io/fs"
	"path"
	"strings"

	"github.com/saschagrunert/skydemon-connect/internal/charset"
	"github.com/saschagrunert/skydemon-connect/internal/fileio"
	"github.com/saschagrunert/skydemon-connect/internal/route"
)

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
// "Diamond DA40D (D-EXXE).aircraft", tried first, as each file read may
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

// Aircraft is an aircraft in full, of an .aircraft file, as those of
// SkyDemon's folder for a route made of a SimBrief plan.
type Aircraft struct {
	route.Aircraft

	// Cruise are its cruise profiles, in its order.
	Cruise []CruiseProfile
	// Defaults are its loading points, in its order, each with what
	// SkyDemon puts there for a new route, its DefaultValue, in the
	// units SkyDemon saves, see route.Load: a route's weight and balance
	// as SkyDemon loads the aircraft by its defaults.
	Defaults []route.Load
	// Capacities are what each of Defaults holds at most, in its order
	// and units: a tank's Capacity, its unusable fuel among it, and a
	// place for payload's, UNCONFIRMED, as no aircraft SkyDemon saved
	// has one; 0 for none.
	Capacities []float64
	// FuelMass is whether its fuel is measured by mass, in kg, else by
	// volume, in litres, as SkyDemon saves them; FuelKgPerL is its
	// fuel's density, 0 for one of no known density, see fuelDensity;
	// and FuelUnitKnown and FuelShown are as Route's.
	FuelMass      bool
	FuelKgPerL    float64
	FuelUnitKnown bool
	FuelShown     string
	// MaxKg is its maximum takeoff weight and EmptyKg its empty weight,
	// in kg, 0 for none; FuelUnusable is the unusable fuel of its tanks
	// together, in the fuel's units, each tank's no more than its
	// capacity, where it has one, as Route.Profile has it.
	MaxKg        float64
	EmptyKg      float64
	FuelUnusable float64
	// ArmsMM are the lever arms along the aircraft of each of Defaults,
	// in its order, in mm behind its datum, below 0 ahead of it: 0 for
	// none, as SkyDemon saves one nobody filled in. EmptyArmMM is the
	// empty aircraft's, alike.
	ArmsMM     []float64
	EmptyArmMM float64
	// Lateral is whether it has any arm across the aircraft, or limits of
	// one, or isn't an aeroplane to SkyDemon, but e.g. a helicopter.
	Lateral bool
	// Limits are the corners of its weight and balance envelope, empty
	// without one, for one of another kind than DatumDistance, or for one
	// that can't be read whole: LimitsType is its kind as SkyDemon has it,
	// e.g. "DatumDistance" or "Moment", also with Limits empty, and "" only
	// without an envelope.
	Limits     []Limit
	LimitsType string
	// Flown is its climb, descent, ceiling and taxi fuel, without a
	// cruise profile: that is one of Cruise.
	Flown route.Performance
	// Reserves are what SkyDemon has a flight in it need beside the taxi
	// fuel and the trip.
	Reserves Reserves
	// GlideKIAS is its indicated airspeed of the best glide, and GlideRatio
	// how far that goes for its height, 0 for none.
	GlideKIAS, GlideRatio float64
	// HourlyCost is what an hour of it costs, in no known currency, 0 for
	// none, CostWithoutFuel whether the fuel comes on top of that, and Fuel
	// what it burns, "" for one not known.
	HourlyCost      float64
	CostWithoutFuel bool
	Fuel            FuelKind
	// Equipment is the aircraft's for a flight plan.
	Equipment Equipment
}

// Reserves are an aircraft's of SkyDemon, 0 for none: what its "Minimum
// Fuel" of a flight adds to the taxi fuel, the trip and the way to the
// alternate.
type Reserves struct {
	// Landing is the fuel for the landing, in the aircraft's fuel units.
	Landing float64
	// Contingency is the part of the trip fuel added to it, 0.05 for 5 %,
	// up to maxContingency.
	Contingency float64
	// HoldingMinutes and FinalMinutes are times to fly longer.
	HoldingMinutes, FinalMinutes float64
}

// maxContingency is 1,000 %, above any there is: a larger one is no real
// value, as one above maxNumber, and of a long trip it is more fuel than a
// whole number holds.
const maxContingency = 10

// Limit is a corner of a weight and balance envelope: a lever arm in mm
// behind the datum, and a mass in kg.
type Limit struct {
	ArmMM, Kg float64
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

// aircraftElement is the root element of an .aircraft file.
const aircraftElement = "Aircraft"

var errNoAircraft = errors.New("no Aircraft")

// ParseAircraft reads an .aircraft file, as AircraftIn reads those of a
// folder: an error also for one of another root element, as a
// .flightplan, or of more than 1 MiB.
func ParseAircraft(r io.Reader) (*Aircraft, error) {
	a, err := decodeAircraft(r, "aircraft")
	if err != nil {
		return nil, err
	}

	if a.XMLName.Local != aircraftElement {
		return nil, fmt.Errorf("%w, but %s", errNoAircraft, a.XMLName.Local)
	}

	out := a.asAircraft()

	return &out, nil
}

// asAircraft is a as an Aircraft.
func (a *aircraftDoc) asAircraft() Aircraft {
	out := Aircraft{
		Name:          a.Name,
		Registration:  a.Registration,
		Type:          a.Type,
		Cruise:        make([]CruiseProfile, 0, len(a.Cruise)),
		FuelMass:      a.fuelMass(),
		FuelKgPerL:    fuelDensity(a.FuelType),
		FuelUnitKnown: a.fuelUnitKnown(),
		FuelShown:     a.fuelShown(),
		MaxKg:         number(a.MaximumWeight),
		EmptyKg:       number(a.EmptyWeight),
		FuelUnusable:  a.fuelUnusable(),
		EmptyArmMM:    armOf(a.EmptyArmLon),
		Lateral:       a.lateral(),
		Limits:        limits(a.EnvelopeType, a.Envelope),
		LimitsType:    limitsType(a.EnvelopeType, a.Envelope),
		Flown:         a.flown(),
		Reserves: Reserves{
			Landing:        number(a.LandingFuel),
			Contingency:    number(a.FuelContingency),
			HoldingMinutes: number(a.HoldingMinutes),
			FinalMinutes:   number(a.FinalReserveMinutes),
		},
		GlideKIAS:       number(a.GlideAirspeed),
		GlideRatio:      number(a.GlideRatio),
		HourlyCost:      number(a.HourlyCost),
		CostWithoutFuel: strings.EqualFold(strings.TrimSpace(a.HourlyCostIncludesFuel), "False"),
		Fuel:            fuelKind(a.FuelType),
		Equipment:       a.equipment(),
	}

	if out.Reserves.Contingency > maxContingency {
		out.Reserves.Contingency = 0
	}

	for i := range a.Cruise {
		out.Cruise = append(out.Cruise, a.Cruise[i].profile())
	}

	for _, p := range a.LoadingPoints.All {
		fuel := p.XMLName.Local == fuelPoint
		if !fuel && p.XMLName.Local != payloadPoint {
			continue
		}

		out.Defaults = append(out.Defaults, route.Load{
			Name: p.Name, Fuel: fuel, Amount: max(number(p.DefaultValue), 0),
		})

		out.Capacities = append(out.Capacities, number(p.Capacity))
		out.ArmsMM = append(out.ArmsMM, armOf(p.LeverArm))
	}

	return out
}

// payloadPoint is the element of a place for payload among an
// aircraft's loading points.
const payloadPoint = "LoadingPoint"

// aircraftExt is the extension of SkyDemon's aircraft files.
const aircraftExt = ".aircraft"

// is reports whether a is the aircraft of the name and registration.
func (a *aircraftDoc) is(name, registration string) bool {
	return a.Name == name && a.Registration == registration
}

// readAircraft reads the .aircraft file of the name in dir. One another
// program has open, e.g. SkyDemon saving it, is opened again for about a
// second, see fileio.OpenFS.
func readAircraft(dir fs.FS, name string) (*aircraftDoc, error) {
	f, err := fileio.OpenFS(dir, name)
	if err != nil {
		return nil, fmt.Errorf("open aircraft: %w", err)
	}

	defer func() { _ = f.Close() }()

	return decodeAircraft(f, "read aircraft "+name)
}

// decodeAircraft is the aircraft of an .aircraft file's content: what, e.g.
// "read aircraft", starts an error.
func decodeAircraft(r io.Reader, what string) (*aircraftDoc, error) {
	// One larger is ErrTooBig, rather than cut to broken XML.
	b, err := fileio.ReadAtMost(r, maxAircraftFile)
	if err != nil {
		return nil, fmt.Errorf("%s: %w", what, err)
	}

	// Also one in Windows-1252 or ISO-8859-1, declared, or in the ANSI
	// code page, not, as a file saved by an older SkyDemon or edited by
	// hand may be.
	var a aircraftDoc

	err = charset.DecodeXML(b, &a)
	if err != nil {
		return nil, fmt.Errorf("%s: %w", what, err)
	}

	a.fromFile = true

	return &a, nil
}

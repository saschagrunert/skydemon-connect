package flightplan

import (
	"cmp"
	"math"
	"slices"
	"strconv"
	"strings"

	"github.com/saschagrunert/skydemon-connect/internal/route"
)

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
	if d.Aircraft == nil {
		return Equipment{}
	}

	return d.Aircraft.equipment()
}

// equipment is a's for a flight plan.
func (a *aircraftDoc) equipment() Equipment {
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

	out := &Performance{Performance: a.flown(), CruiseMissing: false}
	out.Cruise = rdoc.CruiseProfile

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
		out.Others = a.others(i)
	}

	return out
}

// maxOthers is how many of an aircraft's other cruise profiles the plugins
// get at most: more than any has, as each answer carries them.
const maxOthers = 12

// others are a's cruise profiles but the one planned with, planned, as far as
// a flight can be told to be flown at them: with a burn and a name, not that
// of the one planned.
func (a *aircraftDoc) others(planned int) []route.CruiseProfile {
	var out []route.CruiseProfile

	for i := range a.Cruise {
		c := a.Cruise[i].profile()
		if c.Name == a.Cruise[planned].Name || c.Name == "" || len(out) == maxOthers ||
			!slices.ContainsFunc(c.Entries, func(e route.CruiseEntry) bool { return e.Burn > 0 }) {
			continue
		}

		out = append(out, route.CruiseProfile{
			Cruise: c.Name, TrueAirspeed: c.TrueAirspeed, Entries: c.Entries,
		})
	}

	return out
}

// flown is a's performance without a cruise profile.
func (a *aircraftDoc) flown() route.Performance {
	return route.Performance{
		Cruise:           "",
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
		Others:           nil,
	}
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

// profile is the aircraft's masses, reserves and fuel capacity, 0 where one
// of its tanks has none, as the others' alone isn't all it holds: nil
// without the route's aircraft.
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
		FuelUnusable:  a.fuelUnusable(),
		FuelKgPerL:    fuelDensity(a.FuelType),
		ReserveMin:    number(a.HoldingMinutes) + number(a.FinalReserveMinutes),
	}

	for _, t := range a.tanks() {
		capacity := number(t.Capacity)
		if capacity <= 0 {
			out.FuelCapacity = 0

			break
		}

		out.FuelCapacity += capacity
	}

	return out
}

// FuelKind is a kind of fuel, the word SkyDemon's names of it have, e.g.
// MoDiesel, JetA or AvGas100LL.
type FuelKind string

// The kinds of fuel.
const (
	FuelDiesel FuelKind = "diesel"
	FuelJet    FuelKind = "jet"
	FuelAvgas  FuelKind = "avgas"
	FuelMogas  FuelKind = "mogas"
)

// fuelKind is the kind of a fuel of SkyDemon's, "" for one not known.
func fuelKind(fuel string) FuelKind {
	for _, kind := range []FuelKind{FuelDiesel, FuelJet, FuelAvgas, FuelMogas} {
		if strings.Contains(strings.ToLower(fuel), string(kind)) {
			return kind
		}
	}

	return ""
}

// fuelDensity is the usual density of a fuel of SkyDemon's in kg per
// litre: of avgas the one that SkyDemon's own weight and balance page
// counts by. A given batch may differ by a few percent, e.g. mogas at 0.74
// to 0.75, Jet A at 0.775 to 0.84: the EFB app's check of the fuel
// capacity, within 2 %, may then tell apart tanks that hold the same. 0 for
// a fuel of no known density.
func fuelDensity(fuel string) float64 {
	kind := fuelKind(fuel)

	for _, d := range []struct {
		kind   FuelKind
		kgPerL float64
	}{
		{FuelDiesel, 0.84},
		{FuelJet, 0.80},
		{FuelAvgas, 0.7185},
		{FuelMogas, 0.72},
	} {
		if kind == d.kind {
			return d.kgPerL
		}
	}

	return 0
}

// envelopeMax is the highest mass of an envelope of the type, 0 without
// one, see corners.
func envelopeMax(typ, envelope string) float64 {
	highest := 0.0
	for _, corner := range corners(typ, envelope) {
		highest = max(highest, number(corner[1]))
	}

	return highest
}

// limits are the corners of an envelope of the type, see corners: none
// without one, or where one of them can't be read, as the others alone
// would be other limits.
func limits(typ, envelope string) []Limit {
	all := corners(typ, envelope)
	out := make([]Limit, 0, len(all))

	for _, corner := range all {
		arm, armOK := signed(corner[0])

		kg, kgOK := nonNegative(corner[1])
		if !armOK || !kgOK {
			return nil
		}

		out = append(out, Limit{ArmMM: arm, Kg: kg})
	}

	return out
}

// LimitsByArm is the kind of an envelope whose corners are lever arms and
// masses, see Aircraft.LimitsType.
const LimitsByArm = "DatumDistance"

// corners are an envelope's, each a lever arm and a mass as text. Only one
// of the type DatumDistance is known to have its masses so: another has
// none.
func corners(typ, envelope string) [][]string {
	values := strings.Split(envelope, ",")
	if !strings.EqualFold(strings.TrimSpace(typ), LimitsByArm) || len(values)%2 != 0 {
		return nil
	}

	return slices.Collect(slices.Chunk(values, 2)) //nolint:mnd // pairs
}

// limitsType is the kind of an envelope, see Aircraft.LimitsType: one that
// SkyDemon doesn't tell the kind of is "unknown".
func limitsType(typ, envelope string) string {
	typ = strings.TrimSpace(typ)

	switch {
	case strings.TrimSpace(envelope) == "":
		return ""
	case strings.EqualFold(typ, LimitsByArm):
		return LimitsByArm
	}

	return cmp.Or(typ, "unknown")
}

// aeroplane is SkyDemon's AirframeType of one, the only one seen so far.
const aeroplane = "Aeroplane"

// lateral reports whether a has an arm across the aircraft that isn't 0, or
// isn't an aeroplane, as a helicopter whose arms nobody filled in.
func (a *aircraftDoc) lateral() bool {
	typ := strings.TrimSpace(a.AirframeType)

	return typ != "" && !strings.EqualFold(typ, aeroplane) ||
		armOf(a.EmptyArmLat) != 0 || armOf(a.MinimumArmLat) != 0 ||
		armOf(a.MaximumArmLat) != 0 ||
		slices.ContainsFunc(a.LoadingPoints.All, func(p *loadingPointDoc) bool {
			return armOf(p.LeverArmLat) != 0
		})
}

// armOf is a lever arm of an attribute in mm, 0 for anything else.
func armOf(s string) float64 {
	v, ok := signed(s)
	if !ok {
		return 0
	}

	return v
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
	v, ok := signed(s)

	return v, ok && v >= 0
}

// signed is nonNegative for a number of either sign, as a lever arm's: a
// place ahead of the datum has one below 0.
func signed(s string) (float64, bool) {
	v, err := strconv.ParseFloat(strings.TrimSpace(s), 64)

	// NaN fails every comparison.
	return v, err == nil && math.Abs(v) <= maxNumber
}

// magnitude is the size of a number of an attribute, whatever its sign, as
// SkyDemon's -700 fpm for a descent: 0 for anything else.
func magnitude(s string) float64 {
	return number(strings.TrimPrefix(strings.TrimSpace(s), "-"))
}

// fuelMass is whether the aircraft's fuel is measured by mass.
func fuelMass(d *doc) bool { return d.Aircraft != nil && d.Aircraft.fuelMass() }

// fuelMass is whether a's fuel is measured by mass.
func (a *aircraftDoc) fuelMass() bool { return strings.EqualFold(a.FuelMeasurementType, "Mass") }

// fuelUnitKnown is whether the aircraft says how its fuel is measured.
func fuelUnitKnown(d *doc) bool { return d.Aircraft != nil && d.Aircraft.fuelUnitKnown() }

// fuelUnitKnown is whether a says how its fuel is measured.
func (a *aircraftDoc) fuelUnitKnown() bool {
	t := a.FuelMeasurementType

	return strings.EqualFold(t, "Mass") || strings.EqualFold(t, "Volume")
}

// The units SkyDemon shows fuel in, of Route.FuelShown and
// Aircraft.FuelShown.
const (
	FuelShownLitres          = "L"
	FuelShownUSGallons       = "USG"
	FuelShownImperialGallons = "IG"
	FuelShownKg              = "kg"
	FuelShownLb              = "lb"
)

// fuelShown is the unit SkyDemon shows the aircraft's fuel in, see
// Route.FuelShown and aircraftDoc.fuelShown: litres without the
// aircraft.
func fuelShown(d *doc) string {
	if d.Aircraft == nil {
		return FuelShownLitres
	}

	return d.Aircraft.fuelShown()
}

// fuelShown is the unit SkyDemon shows a's fuel in: by its
// FuelMeasurementMassType where it measures its fuel by mass, else by
// its FuelMeasurementVolumeType; litres where it doesn't say how it
// measures its fuel, as the fuel is then taken as litres, see
// fuelUnitKnown.
func (a *aircraftDoc) fuelShown() string {
	if !a.fuelUnitKnown() {
		return FuelShownLitres
	}

	if a.fuelMass() {
		if strings.EqualFold(a.FuelMeasurementMassType, "Pounds") {
			return FuelShownLb
		}

		return FuelShownKg
	}

	switch t := a.FuelMeasurementVolumeType; {
	case strings.EqualFold(t, "USGallons"):
		return FuelShownUSGallons
	case strings.EqualFold(t, "ImperialGallons"):
		return FuelShownImperialGallons
	default:
		return FuelShownLitres
	}
}

// loads is rdoc's weight and balance. A tank is a loading point the
// aircraft has for fuel, or, without the aircraft's, one named so, see
// fuelName, unless the aircraft has it for payload, e.g. a TKS tank. Of a
// tank and a seat of one name, the route has them in the aircraft's order.
func loads(d *doc, rdoc *routeDoc) []route.Load {
	var kinds map[string][]bool

	byName := true

	if d.Aircraft != nil {
		kinds = d.Aircraft.loadKinds()

		// An aircraft's own file may be newer than the route, its tanks
		// renamed since: an entry of none of its loading points is told by
		// its name.
		byName = d.Aircraft.fromFile || len(d.Aircraft.tanks()) == 0
	}

	out := make([]route.Load, 0, len(rdoc.WeightBalance))

	for _, entry := range rdoc.WeightBalance {
		var fuel bool

		switch left := kinds[entry.Name]; len(left) {
		case 0:
			fuel = byName && fuelName(entry.Name)
		case 1:
			fuel = left[0]
		default:
			fuel, kinds[entry.Name] = left[0], left[1:]
		}

		if amount, ok := nonNegative(entry.Weight); ok {
			out = append(out, route.Load{Name: entry.Name, Fuel: fuel, Amount: amount})
		}
	}

	return out
}

// loadKinds are whether each of a's loading points of a name, in their
// order, is a tank, or else a place for payload.
func (a *aircraftDoc) loadKinds() map[string][]bool {
	out := map[string][]bool{}

	for _, p := range a.LoadingPoints.All {
		if kind := p.XMLName.Local; kind == fuelPoint || kind == payloadPoint {
			out[p.Name] = append(out[p.Name], kind == fuelPoint)
		}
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

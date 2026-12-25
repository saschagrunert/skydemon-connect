package aircraft

import (
	"bytes"
	"fmt"
	"math"
	"strconv"

	"github.com/saschagrunert/skydemon-connect/internal/flightplan"
)

// Profile is a SkyDemon aircraft profile of the sim's aircraft, in
// SkyDemon's units: masses in kg, fuel in litres, also with US gallons
// shown, as SkyDemon stores volumes, speeds in kt, levels in ft. What the
// sim doesn't know is a placeholder or a default, see the constants
// below; the lever arms are all 0 and the envelope empty, so that weight
// and balance shows nothing a pilot could take for the aircraft's.
//
// With OfPlan it is of the aircraft of a SimBrief plan instead, see
// internal/webplan: its fuel is by mass, in kg wherever it is in litres
// here, as SimBrief tells no density, and SkyDemon shows it in pounds with
// Pounds. What the plan doesn't tell is 0, for the pilot to fill in.
type Profile struct {
	OfPlan, Pounds bool

	Name, Registration, Type string
	// FuelType is SkyDemon's, AvGas100LL or JetA, and fuelWhy why.
	FuelType string
	fuelWhy  string
	EmptyKg  float64
	MaxKg    float64
	// Tanks are the fuel's loading points, Seats the others: seats and
	// holds, with their weights now.
	Tanks []Tank
	Seats []Seat
	// ClimbKt and CruiseKt are 0 without the sim's; CruiseBurnL is in
	// litres per hour, 0 without the sim's fuel flow.
	ClimbKt, CruiseKt, CruiseBurnL float64
	// CruiseLevelFt is the level CruiseKt is flown at, CeilingFt the
	// service ceiling, see New.
	CruiseLevelFt, CeilingFt int
	// cruiseAltKnown: the level is the sim's design cruise altitude.
	cruiseAltKnown bool
	// slopes are the climb's and the descent's figures, none with OfPlan.
	slopes slopes
	// measured are the levels of the cruise profile measured in flights,
	// from the lowest up, see SetMeasured: none for the sim's design
	// cruise.
	measured []Level
	// Equipment is SimBrief's, nil without.
	Equipment *Equipment
}

// Tank is a fuel loading point: its capacity and unusable part in litres.
type Tank struct {
	Name                 string
	CapacityL, UnusableL float64
}

// Seat is a loading point of payload, a seat or a hold, with its weight
// in kg.
type Seat struct {
	Name string
	Kg   float64
}

// Conversions and SkyDemon's fuels.
const (
	lbsPerKg     = 2.20462262
	litresPerGal = 3.785411784
	fuelAvgas    = "AvGas100LL"
	fuelJetA     = "JetA"
	// heavyLbsPerGal: a fuel at least this heavy is diesel or jet fuel,
	// some 6.7 lb per gallon, a lighter one avgas, some 6.0 lb.
	heavyLbsPerGal = 6.4
	avgasLbsPerGal = 6.0
	jetLbsPerGal   = 6.7
	// minLbsPerGal and mostLbsPerGal bound a fuel's weight the sim may
	// tell: outside, it is taken as unknown, as the burn divides by it.
	minLbsPerGal  = 5
	mostLbsPerGal = 8
)

// The sim's ENGINE TYPE: 0 piston, 1 jet, 2 none, 3 helicopter turbine,
// 4 unsupported, 5 turboprop, 6 electric in MSFS 2024.
const (
	enginePiston            = 0
	engineJet               = 1
	engineHelicopterTurbine = 3
	engineTurboprop         = 5
	engineElectric          = 6
)

// electricWhy and unknownFuelWhy are fuelType's why of an electric
// engine and of an aircraft whose fuel nothing tells, each a placeholder.
const (
	electricWhy    = "electric engine, which SkyDemon has no fuel for: a placeholder"
	unknownFuelWhy = "no engine type or fuel weight known"
)

// What the profile has where the sim says nothing: SkyDemon's own
// defaults, or small and conservative values, each in the report.
const (
	// taxiGal and landingGal are the taxi and landing fuel.
	taxiGal    = 2
	landingGal = 1
	// holdingMinutes and contingency are SkyDemon's reserve: 45 minutes
	// holding and 5 % of the trip fuel.
	holdingMinutes = 45
	contingency    = 0.05
	// lightFpm, turbopropFpm and jetFpm are the rates of the climb at sea
	// level and of the descent, lightFpmCeiling and so on those of the
	// climb at the ceiling, a turboprop's also a turbine helicopter's, see
	// slopesOf.
	lightFpm            = 500
	turbopropFpm        = 1000
	jetFpm              = 1500
	lightFpmCeiling     = 100
	turbopropFpmCeiling = 500
	jetFpmCeiling       = 1000
	// climbBurnFactor and jetBurnFactor make the climb's burn the
	// cruise's and more, as a climb at full power burns more, a jet's by
	// far, whose cruise burns little high up.
	climbBurnFactor = 1.25
	jetBurnFactor   = 2
	// defaultLevelFt is SkyDemon's default level, and the cruise
	// profile's without the sim's design cruise altitude.
	defaultLevelFt = 2000
	// minCeilingFt is the lowest service ceiling written: the design
	// cruise altitude is often below the ceiling.
	minCeilingFt = 10000
	// cruiseName names the one cruise profile, measuredName one of levels
	// measured, see SetMeasured, and planName that of a SimBrief plan.
	cruiseName   = "MSFS estimate"
	measuredName = "MSFS measured"
	planName     = "SimBrief"
	// levelStepFt is what the cruise profile's level is rounded to.
	levelStepFt = 100
	// minCruiseFt: a design cruise altitude below is taken as none.
	minCruiseFt = 1000
	// noArm is every lever arm: the sim's datum isn't SkyDemon's.
	noArm = "0.00"
	// noHexCode is SkyDemon's HexCode without a Mode S address.
	noHexCode = "000000"
	// centsPerUnit: two decimals, as the tanks are written.
	centsPerUnit = 100
)

// New is the profile of the sim's aircraft s, checked by Parse, with
// SimBrief's equipment, nil for none.
func New(s *Sim, equipment *Equipment) *Profile {
	p := &Profile{
		Name:          s.Title,
		Registration:  s.ATCID,
		Type:          icaoType(s.ATCModel),
		EmptyKg:       s.EmptyLbs / lbsPerKg,
		MaxKg:         s.MaxGrossLbs / lbsPerKg,
		ClimbKt:       s.ClimbKt,
		CruiseKt:      s.CruiseKt,
		CruiseLevelFt: defaultLevelFt,
		Equipment:     equipment,
		slopes:        slopesOf(s.EngineType),
	}

	if p.Name == "" {
		p.Name = "MSFS " + p.Type
		if p.Type == "" {
			p.Name = "MSFS aircraft"
		}
	}

	var lbsPerGal float64

	p.FuelType, p.fuelWhy, lbsPerGal = fuelOf(s)
	p.CruiseBurnL = s.FuelFlowPph / lbsPerGal * litresPerGal

	if level := int(math.Round(s.CruiseAltFt/levelStepFt)) * levelStepFt; level >= minCruiseFt {
		p.CruiseLevelFt, p.cruiseAltKnown = level, true
	}

	p.CeilingFt = max(minCeilingFt, p.CruiseLevelFt)

	capacity := 0.0
	for _, t := range s.Tanks {
		capacity += t.Gal
	}

	for _, t := range s.Tanks {
		p.Tanks = append(p.Tanks, Tank{
			Name:      t.Name,
			CapacityL: t.Gal * litresPerGal,
			UnusableL: s.UnusableGal * t.Gal / capacity * litresPerGal,
		})
	}

	for _, st := range s.Stations {
		p.Seats = append(p.Seats, Seat{Name: st.Name, Kg: st.Lbs / lbsPerKg})
	}

	return p
}

// slopes are what a climb and a descent are made up of: fpm is the rate of
// the climb at sea level and of the descent, fpmCeiling the climb's at the
// ceiling, and burnFactor how many times the cruise's burn the climb's is.
type slopes struct{ fpm, fpmCeiling, burnFactor float64 }

// slopesOf are those of an aircraft of the sim's ENGINE TYPE: at the slow
// and thirsty end of what is told of its kind, as they are meant to give
// the plan too much time and fuel rather than too little. A turboprop's
// are as of a loaded Caravan low down and a loaded King Air 350 high up, a
// jet's slower than a Vision Jet's and about as thirsty as an airliner's.
// A helicopter's turbine has a turboprop's, still slow for it: an H125 or
// an H145 climbs at some 1600 ft/min and more.
func slopesOf(engine int) slopes {
	switch engine {
	case engineTurboprop, engineHelicopterTurbine:
		return slopes{turbopropFpm, turbopropFpmCeiling, climbBurnFactor}
	case engineJet:
		return slopes{jetFpm, jetFpmCeiling, jetBurnFactor}
	}

	return slopes{lightFpm, lightFpmCeiling, climbBurnFactor}
}

// fuelOf is SkyDemon's fuel of s, why, and its weight per gallon: the
// sim's, unless outside minLbsPerGal to mostLbsPerGal, which is taken as
// unknown, as the burn divides by it, else the usual one of the fuel.
func fuelOf(s *Sim) (string, string, float64) {
	lbsPerGal := s.FuelLbsPerGal
	if lbsPerGal < minLbsPerGal || lbsPerGal > mostLbsPerGal {
		lbsPerGal = 0
	}

	fuel, why := fuelType(s.EngineType, lbsPerGal)

	switch {
	case lbsPerGal > 0:
	case fuel == fuelJetA:
		lbsPerGal = jetLbsPerGal
	default:
		lbsPerGal = avgasLbsPerGal
	}

	return fuel, why, lbsPerGal
}

// fuelType is SkyDemon's fuel of an aircraft of the sim's ENGINE TYPE and
// FUEL WEIGHT PER GALLON, lbsPerGal, 0 without, and why: a piston engine
// takes avgas, but at heavyLbsPerGal or more it is a diesel, which takes
// jet fuel, as turbines do; an electric one gets avgas as a placeholder;
// of another type, e.g. none, the fuel's weight tells, else avgas.
func fuelType(engine int, lbsPerGal float64) (string, string) {
	heavy := lbsPerGal >= heavyLbsPerGal
	weight := fmt.Sprintf("%.1f lb/gal", lbsPerGal)

	switch {
	case engine == engineJet || engine == engineHelicopterTurbine || engine == engineTurboprop:
		return fuelJetA, "turbine engine"
	case engine == enginePiston && heavy:
		return fuelJetA, "piston engine at " + weight + ", a diesel"
	case engine == enginePiston:
		return fuelAvgas, "piston engine"
	case engine == engineElectric:
		return fuelAvgas, electricWhy
	case heavy:
		return fuelJetA, "by its weight, " + weight
	case lbsPerGal > 0:
		return fuelAvgas, "by its weight, " + weight
	}

	return fuelAvgas, unknownFuelWhy
}

// declaration starts SkyDemon's files, after a byte order mark.
const declaration = "\uFEFF" + `<?xml version="1.0" encoding="utf-8"?>` + crlf

// crlf ends SkyDemon's lines: it is a Windows program.
const crlf = "\r\n"

// XML is p as SkyDemon's .aircraft: UTF-8 with a byte order mark, the
// attributes in SkyDemon's order, as in its own files, fuel in litres
// with FuelMeasurementVolumeType="USGallons", as SkyDemon stores fuel in
// litres whichever unit it shows, or in kg by mass, see Profile. Lever arms
// are 0, the envelope empty.
func (p *Profile) XML() []byte {
	var b bytes.Buffer

	b.WriteString(declaration + "<Aircraft")

	for _, a := range p.attrs() {
		attr(&b, a[0], a[1])
	}

	b.WriteString(">" + crlf)

	p.writeProfiles(&b)
	p.writeLoadingPoints(&b)

	b.WriteString("</Aircraft>" + crlf)

	return b.Bytes()
}

// attrs are the Aircraft element's attributes, in SkyDemon's order.
func (p *Profile) attrs() [][2]string {
	equipment := p.Equipment
	if equipment == nil {
		equipment = &Equipment{}
	}

	// SkyDemon saves 000000 without a Mode S address.
	hexCode := equipment.HexCode
	if hexCode == "" {
		hexCode = noHexCode
	}

	fuel := p.fuel()

	return [][2]string{
		{"AirframeType", "Aeroplane"},
		{"MinimumRunwayLengthMetres", "0"},
		{"Name", p.Name},
		{"Registration", p.Registration},
		{"HexCode", hexCode},
		{"BRS", "False"},
		{"FuelType", p.FuelType},
		{"AlternateFuelType", "None"},
		{"FuelMeasurementType", fuel.measured},
		{"FuelMeasurementVolumeType", "USGallons"},
		{"FuelMeasurementMassType", fuel.mass},
		{"TaxiFuel", six(fuel.taxi)},
		{"LandingFuel", six(fuel.landing)},
		{"FinalReserveMinutes", "0"},
		{"MaxFuel", six(p.fuelCapacity())},
		{"WeightBalanceType", "Standard"},
		{"EmptyWeight", six(p.EmptyKg)},
		{"MaximumWeight", six(p.MaxKg)},
		{"EmptyArmLon", noArm},
		{"EmptyArmLat", noArm},
		{"MinimumArmLat", noArm},
		{"MaximumArmLat", noArm},
		{"Type", p.Type},
		{"ColourMarkings", ""},
		{"ServiceCeiling", strconv.Itoa(p.CeilingFt)},
		{"Equipment1", equipment.COMNAV},
		{"Equipment2", equipment.Surveillance},
		{"OtherCommsEquipment", ""},
		{"OtherNavEquipment", ""},
		{"PbnEquipment", equipment.PBN},
		{"FuelContingency", strconv.FormatFloat(contingency, 'f', -1, 64)},
		{"HoldingMinutes", strconv.Itoa(holdingMinutes)},
		{"HourlyCost", "0"},
		{"HourlyCostIncludesFuel", "True"},
		{"GlideAirspeed", two(0)},
		{"GlideRatio", two(0)},
		{"DefaultLevel", strconv.Itoa(defaultLevelFt)},
		{"EnvelopeType", "DatumDistance"},
		{"Envelope", ""},
	}
}

// fuelAttrs is how a profile's fuel is measured, by volume or mass, and the
// unit of that, and the fuel for taxiing and after the landing.
type fuelAttrs struct {
	measured, mass string
	taxi, landing  float64
}

// fuel is p's.
func (p *Profile) fuel() fuelAttrs {
	out := fuelAttrs{
		measured: "Volume", mass: "Kilograms",
		taxi: taxiGal * litresPerGal, landing: landingGal * litresPerGal,
	}
	if p.OfPlan {
		out = fuelAttrs{measured: "Mass", mass: out.mass}
	}

	if p.Pounds {
		out.mass = "Pounds"
	}

	return out
}

// writeProfiles writes the climb, descent and cruise profiles.
func (p *Profile) writeProfiles(b *bytes.Buffer) {
	name, levels := measuredName, p.measured
	if len(levels) == 0 {
		name = cruiseName
		if p.OfPlan {
			name = planName
		}

		levels = []Level{{
			AltFt: float64(p.CruiseLevelFt), Kt: p.CruiseKt, GPH: p.CruiseBurnL / litresPerGal,
		}}
	}

	p.writeSlopes(b)

	b.WriteString("  <CruiseProfiles>" + crlf + "    <CruiseProfile")
	attr(b, "Name", name)
	attr(b, "AirspeedType", "True")
	attr(b, "FuelBurn", six(p.CruiseBurnL))
	attr(b, "IndicatedAirspeed", six(p.CruiseKt))
	attr(b, "Airspeed", six(p.CruiseKt))
	b.WriteString(">" + crlf)

	for _, l := range levels {
		b.WriteString("      <Entry")
		attr(b, "Level", strconv.Itoa(int(l.AltFt)))
		attr(b, "Airspeed", six(l.Kt))
		attr(b, "FuelBurn", six(l.GPH*litresPerGal))
		b.WriteString(" />" + crlf)
	}

	b.WriteString("    </CruiseProfile>" + crlf + "  </CruiseProfiles>" + crlf)
}

// writeSlopes writes the climb and descent profiles: see slopesOf, or
// all 0, which SkyDemon counts none of. The cruise's airspeed is true, a
// descent's in SkyDemon indicated: that of the cruise at its level.
func (p *Profile) writeSlopes(b *bytes.Buffer) {
	climb := [...]float64{
		p.slopes.fpm, p.slopes.fpmCeiling, p.ClimbKt, p.CruiseBurnL * p.slopes.burnFactor,
	}
	descent := [...]float64{
		-p.slopes.fpm, p.CruiseKt / (1 + flightplan.TASPerFoot*float64(p.CruiseLevelFt)),
		p.CruiseBurnL,
	}

	if p.OfPlan {
		clear(climb[:])
		clear(descent[:])
	}

	b.WriteString("  <ClimbProfile")
	attr(b, "FpmSL", six(climb[0]))
	attr(b, "FpmSC", six(climb[1]))
	attr(b, "IndicatedAirspeed", six(climb[2]))
	attr(b, "FuelBurnSL", six(climb[3]))
	attr(b, "FuelBurnSC", six(climb[3]))
	b.WriteString(" />" + crlf + "  <DescentProfile")
	attr(b, "Fpm", six(descent[0]))
	attr(b, "IndicatedAirspeed", six(descent[1]))
	attr(b, "FuelBurn", six(descent[2]))
	b.WriteString(" />" + crlf)
}

// writeLoadingPoints writes the tanks, full of usable fuel, or empty with
// OfPlan, and the seats and holds, at their weights now, every lever arm 0.
func (p *Profile) writeLoadingPoints(b *bytes.Buffer) {
	b.WriteString("  <LoadingPoints>" + crlf)

	for _, t := range p.Tanks {
		b.WriteString("    <FuelLoadingPoint")
		attr(b, "Name", t.Name)
		attr(b, "LeverArm", noArm)
		attr(b, "LeverArmLat", noArm)
		// Of the values as written, so that the default isn't 0.01 L
		// above the usable fuel SkyDemon works out of them.
		capacity, unusable := cents(t.CapacityL), cents(t.UnusableL)

		usual := capacity - unusable
		if p.OfPlan {
			usual = 0
		}

		attr(b, "DefaultValue", two(usual))
		attr(b, "Capacity", two(capacity))
		attr(b, "Unusable", two(unusable))
		b.WriteString(" />" + crlf)
	}

	for _, s := range p.Seats {
		b.WriteString("    <LoadingPoint")
		attr(b, "Name", s.Name)
		attr(b, "LeverArm", noArm)
		attr(b, "LeverArmLat", noArm)
		attr(b, "DefaultValue", two(s.Kg))
		b.WriteString(" />" + crlf)
	}

	b.WriteString("  </LoadingPoints>" + crlf)
}

// fuelCapacity is what all tanks hold, in litres.
func (p *Profile) fuelCapacity() float64 {
	total := 0.0
	for _, t := range p.Tanks {
		total += t.CapacityL
	}

	return total
}

// attr writes ` name="value"`, value escaped, see flightplan.Attr.
func attr(b *bytes.Buffer, name, value string) {
	b.WriteString(" " + name + `="` + flightplan.Attr(value) + `"`)
}

// six is v with six decimals, as SkyDemon writes masses, fuel and speeds;
// two with two, as it writes loading points.
func six(v float64) string { return strconv.FormatFloat(v, 'f', 6, 64) }

func two(v float64) string { return strconv.FormatFloat(v, 'f', 2, 64) }

// cents is v rounded to two decimals, as two writes it.
func cents(v float64) float64 { return math.Round(v*centsPerUnit) / centsPerUnit }

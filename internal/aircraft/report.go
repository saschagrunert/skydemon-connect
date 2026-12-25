package aircraft

import (
	"fmt"
	"math"
	"strings"

	"github.com/saschagrunert/skydemon-connect/internal/prose"
)

// Result is what the EFB app shows of a profile made: where it went, and
// what came from where. Its JSON is what the app reads.
type Result struct {
	// File is the file's name, Folder SkyDemonConnect's folder it is
	// in, and SkyDemonFolder SkyDemon's Aircraft folder, which it goes
	// into, "" when not known: each relative to the Documents folder,
	// e.g. Documents\SkyDemonConnect\Aircraft, not a full path, which
	// holds the user's name.
	File           string `json:"file"`
	Folder         string `json:"folder"`
	SkyDemonFolder string `json:"skydemonFolder"`
	// FromSim and FromSimBrief say what came from the sim and SimBrief,
	// Defaults what are defaults, Handbook what the pilot fills in from
	// the handbook, a phrase each.
	FromSim      []string `json:"fromSim"`
	FromSimBrief []string `json:"fromSimBrief"`
	Defaults     []string `json:"defaults"`
	Handbook     []string `json:"handbook"`
	// Measured are the cruise profile's levels measured in flights, a
	// phrase each, none where the sim's design cruise is.
	Measured []string `json:"measured"`
	// SimBrief is why nothing came from SimBrief, "" when it did.
	SimBrief string `json:"simBrief"`
}

// Report is the Result of p, without where it went, and with why nothing
// came from SimBrief, simBrief, "" when something did.
func (p *Profile) Report(simBrief string) *Result {
	r := &Result{SimBrief: simBrief}

	r.FromSim = append(r.FromSim,
		fmt.Sprintf("name %q, registration %s", p.Name, p.Registration),
		fmt.Sprintf("empty weight %s, maximum mass %s", kg(p.EmptyKg), kg(p.MaxKg)),
	)

	fuel := "fuel " + fuelName(p.FuelType) + " (" + p.fuelWhy + ")"

	switch p.fuelWhy {
	case electricWhy:
		r.Defaults = append(r.Defaults, fuel)
		r.Handbook = append(r.Handbook, "the fuel and its weights: the aircraft is electric")
	case unknownFuelWhy:
		r.Defaults = append(r.Defaults, fuel)
		r.Handbook = append(r.Handbook,
			"the fuel: the sim tells neither engine type nor fuel weight")
	default:
		r.FromSim = append(r.FromSim, fuel)
	}

	if p.Type != "" {
		r.FromSim = append(r.FromSim, "ICAO type "+p.Type)
	} else {
		r.Handbook = append(r.Handbook, "the ICAO type: the sim's ATC model names none")
	}

	r.FromSim = append(r.FromSim, p.tanksText(), p.seatsText())
	p.speedsReport(r)

	r.Defaults = append(r.Defaults,
		fmt.Sprintf("taxi fuel %d gal, landing fuel %d gal", taxiGal, landingGal),
		fmt.Sprintf("reserve: %d minutes holding, %.0f %% contingency", holdingMinutes,
			contingency*percent),
		p.slopes.text(),
		fmt.Sprintf("service ceiling %s, default level %s", ft(p.CeilingFt), ft(defaultLevelFt)),
	)

	performance := "the climb, descent and cruise performance, for the placeholders"
	if len(p.measured) > 0 {
		performance = "the climb and descent performance, for the placeholders"
	}

	r.Handbook = append(r.Handbook,
		"every lever arm, all 0, and the envelope, empty: weight and balance means nothing "+
			"until they are in",
		performance,
		"the glide speed and ratio, the minimum runway length and the colour and markings",
	)

	if p.Equipment != nil {
		r.FromSimBrief = equipmentReport(p.Equipment)
	} else {
		r.Handbook = append(r.Handbook, "the equipment, PBN codes and Mode S address")
	}

	return r
}

// speedsReport adds what the profile has of the sim's speeds and fuel
// flow to r, or that it has none, and the cruise measured.
func (p *Profile) speedsReport(r *Result) {
	if len(p.measured) > 0 {
		for i := range p.measured {
			r.Measured = append(r.Measured, p.measured[i].Text())
		}
	} else {
		p.designCruiseReport(r)
	}

	if p.ClimbKt > 0 {
		r.FromSim = append(r.FromSim, "climb speed "+kt(p.ClimbKt))
	} else {
		r.Handbook = append(r.Handbook,
			"the climb speed, without which no climb is counted: the sim gives none")
	}
}

// designCruiseReport adds what the profile has of the sim's design cruise
// to r, or that it has none.
func (p *Profile) designCruiseReport(r *Result) {
	level := ft(p.CruiseLevelFt)
	if p.cruiseAltKnown {
		r.FromSim = append(r.FromSim, "design cruise altitude "+level)
	} else {
		r.Defaults = append(r.Defaults, "the cruise profile at "+level)
	}

	if p.CruiseKt > 0 {
		r.FromSim = append(r.FromSim, fmt.Sprintf("cruise speed %s true, as the profile %q",
			kt(p.CruiseKt), cruiseName))
	} else {
		r.Handbook = append(r.Handbook, "the cruise speed: the sim gives none")
	}

	if p.CruiseBurnL > 0 {
		r.FromSim = append(r.FromSim, fmt.Sprintf("cruise burn %.1f L/h (%.1f gal/h)",
			p.CruiseBurnL, p.CruiseBurnL/litresPerGal))
	} else {
		r.Handbook = append(r.Handbook, "the fuel burn: the sim gives no fuel flow")
	}
}

// text says what s makes of the climb and the descent.
func (s slopes) text() string {
	return fmt.Sprintf("climb at %.0f fpm, %.0f fpm at the ceiling, burning %g times the "+
		"cruise burn; descent at %.0f fpm and the cruise's indicated speed and burn",
		s.fpm, s.fpmCeiling, s.burnFactor, s.fpm)
}

// tanksText says what the tanks hold.
func (p *Profile) tanksText() string {
	if len(p.Tanks) == 0 {
		return "no fuel tanks"
	}

	unusable := 0.0
	for _, t := range p.Tanks {
		unusable += t.UnusableL
	}

	capacity := p.fuelCapacity()

	return fmt.Sprintf("%s holding %.1f L (%.1f gal), %.1f L of it unusable",
		count(len(p.Tanks), "tank"), capacity, capacity/litresPerGal, unusable)
}

// seatsText says what loading points the payload stations became.
func (p *Profile) seatsText() string {
	if len(p.Seats) == 0 {
		return "no payload stations"
	}

	names := make([]string, 0, len(p.Seats))
	for _, s := range p.Seats {
		names = append(names, s.Name)
	}

	return count(len(p.Seats), "seat or hold") + " at their weights now: " +
		strings.Join(names, ", ")
}

// equipmentReport says what came from SimBrief's airframe.
func equipmentReport(equipment *Equipment) []string {
	var out []string

	if equipment.COMNAV != "" || equipment.Surveillance != "" {
		out = append(out, "equipment "+equipment.COMNAV+"/"+equipment.Surveillance)
	}

	if equipment.PBN != "" {
		out = append(out, "PBN "+equipment.PBN)
	}

	if equipment.HexCode != "" {
		out = append(out, "Mode S address "+equipment.HexCode)
	}

	return out
}

// fuelName is SkyDemon's fuel as pilots write it.
func fuelName(fuel string) string {
	if fuel == fuelJetA {
		return "Jet A"
	}

	return "AvGas 100LL"
}

// percent makes a part of 1 a percentage.
const percent = 100

// count is n things, "1 tank" or "2 tanks".
func count(n int, thing string) string {
	if n == 1 {
		return "1 " + thing
	}

	if rest, ok := strings.CutPrefix(thing, "seat or "); ok {
		return fmt.Sprintf("%d seats or %ss", n, rest)
	}

	return fmt.Sprintf("%d %ss", n, thing)
}

// kg, kt and ft are a mass, a speed and an altitude, whole, with their
// units, the mass and the altitude with their thousands set apart, as the
// EFB app shows them, e.g. "1,157 kg" and "14,000 ft".
func kg(v float64) string { return prose.Thousands(int(math.Round(v))) + " kg" }

func kt(v float64) string { return fmt.Sprintf("%.0f kt", math.Round(v)) }

func ft(v int) string { return prose.Thousands(v) + " ft" }

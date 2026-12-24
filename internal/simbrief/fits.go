package simbrief

import (
	"cmp"
	"fmt"
	"math"
	"strings"

	"github.com/saschagrunert/skydemon-connect/internal/flightplan"
	"github.com/saschagrunert/skydemon-connect/internal/prose"
	"github.com/saschagrunert/skydemon-connect/internal/route"
)

// How far SkyDemon's aircraft may be off SimBrief's, as a part of
// SimBrief's value. Within weightFits, its maximum takeoff weight is the
// same aircraft's, e.g. rounded or raised since, while a type's variants
// are further apart: a C172R and a C172S 4 %, a DA40 XLT and an NG 8 %.
// From weightDiffers and cruiseDiffers the pilot is told: more than such
// neighbours differ, or the usual power settings of one aircraft.
const (
	weightFits    = 0.03
	weightDiffers = 0.05
	cruiseDiffers = 0.20
)

// overweightKg is how much more than its maximum takeoff weight SkyDemon's
// aircraft may weigh, besides its unusable and SimBrief's taxi fuel, before
// the pilot is told, see Overweight: a few kg come of rounding, SimBrief's
// of the plan's weights, and the pilot's of the aircraft's.
const overweightKg = 5

// offBy is how far v is off planned, SimBrief's, as a part of it: of none,
// 0, infinitely far.
func offBy(v, planned float64) float64 { return math.Abs(v-planned) / planned }

// differs reports whether v is off planned by limit or more, see offBy:
// not without either, 0.
func differs(v, planned, limit float64) bool {
	return v > 0 && planned > 0 && offBy(v, planned) >= limit
}

// PickWeight keeps of m.Alike those whose maximum takeoff weight fits that
// of p's airframe, see fitting, and picks the first of them: m stays where
// none does, or all. For the log, it returns what it compared, "" for a
// single one.
func (m *Matched) PickWeight(p *Plan) string {
	if len(m.Alike) <= 1 {
		return ""
	}

	weights := make([]string, 0, len(m.Alike))
	for i := range m.Alike {
		weights = append(weights, fmt.Sprintf("%q %s", AircraftName(&m.Alike[i]),
			weightText(m.Alike[i].MaxKg, p.Pounds)))
	}

	planned := weightText(p.MaxTakeoffKg, p.Pounds)

	with := "your SimBrief airframe's " + planned
	if p.AirframeID == "" {
		with = "not compared with SimBrief's " + planned + ", as its airframe isn't one you saved"
	}

	if fit := fitting(m.Alike, p); len(fit) > 0 && len(fit) < len(m.Alike) {
		m.Aircraft, m.Alike, m.ByWeight = fit[0], fit, true
	}

	return fmt.Sprintf("maximum takeoff weight of the %d aircraft that match alike: %s, %s",
		len(weights), strings.Join(weights, ", "), with)
}

// fitting are those of alike whose maximum takeoff weight is within
// weightFits of that of p's airframe: none where another's isn't at least
// as much further off than the nearest, or where one has none, as it may
// be the one; nor for an airframe the pilot didn't save, SimBrief's own or
// another pilot's, whose weights tell nothing of the pilot's aircraft. Not
// by the empty weight, which may hold the crew, see CrewInEmpty: a DA40 XLT
// with its pilot weighs what an NG does empty.
func fitting(alike []flightplan.Aircraft, p *Plan) []flightplan.Aircraft {
	if p.AirframeID == "" {
		return nil
	}

	nearest := math.Inf(1)

	for i := range alike {
		if alike[i].MaxKg <= 0 {
			return nil
		}

		nearest = min(nearest, offBy(alike[i].MaxKg, p.MaxTakeoffKg))
	}

	var fit []flightplan.Aircraft

	for i := range alike {
		switch off := offBy(alike[i].MaxKg, p.MaxTakeoffKg); {
		case off <= weightFits:
			fit = append(fit, alike[i])
		case off < nearest+weightFits:
			return nil
		}
	}

	return fit
}

// OtherType reports whether a, SkyDemon's aircraft taken for p, is neither
// of p's type nor of its model, each of a type.
func OtherType(p *Plan, a *flightplan.Aircraft) bool {
	return p.AircraftType != "" && TypeOf(a) != "" && !ofType(a, p.AircraftType) &&
		!ofModel(a, p.AircraftType)
}

// Compare is what to tell where a, SkyDemon's aircraft taken for p,
// clearly differs from the pilot's SimBrief airframe, a sentence with a
// space before: in its maximum takeoff weight, else in its cruise airspeed,
// of the profile closest to SimBrief's, see closest. "" where it doesn't,
// where either has none, for an airframe the pilot didn't save, as for
// fitting, or for an aircraft of another type, which is told already; nor
// of an airspeed the profile has for higher levels only, e.g. a turboprop's
// design cruise. Second, for the log's line of the import, are the values
// of both, 0 for none, with a space before and a semicolon after.
func Compare(p *Plan, a *flightplan.Aircraft) (string, string) {
	cruise, _ := closest(a.Cruise, p.LevelFt, p.FlightLevel, p.CruiseKt)
	name := shortName(a)
	planned, own := weightText(p.MaxTakeoffKg, p.Pounds), weightText(a.MaxKg, p.Pounds)

	values := fmt.Sprintf(" SimBrief's aircraft and SkyDemon's: maximum takeoff weight %s and "+
		"%s, empty weight %s and %s, cruise airspeed %s and %s;", planned, own,
		weightText(p.Payload.OEWKg, p.Pounds), weightText(a.EmptyKg, p.Pounds),
		ktText(p.CruiseKt), ktText(cruise.Kt))

	switch {
	case p.AirframeID == "" || OtherType(p, a):
	case differs(a.MaxKg, p.MaxTakeoffKg, weightDiffers):
		return fmt.Sprintf(" SimBrief plans with %s maximum takeoff weight, your %s in SkyDemon "+
			"has %s: check the aircraft.", planned, name, own), values
	case !cruise.Below && differs(cruise.Kt, p.CruiseKt, cruiseDiffers):
		return fmt.Sprintf(" SimBrief plans with %s cruise airspeed, the closest of your %s in "+
			"SkyDemon is %s: check the aircraft.", ktText(p.CruiseKt), name,
			ktText(cruise.Kt)), values
	}

	return "", values
}

// shortName is a as a sentence on its weight or airspeed names it, on one
// line: its name, else its registration.
func shortName(a *flightplan.Aircraft) string {
	return prose.OneLineAll(cmp.Or(a.Name, a.Registration, "aircraft"))
}

// Overweight is what to tell where a, SkyDemon's aircraft taken for p, is
// above its maximum takeoff weight with loads, the route's, see Loads: a
// sentence with a space before, in SimBrief's units, to change the load,
// or, guessed, where a or its weights may not be the pilot's, the aircraft.
// "" where it isn't, or where either weight isn't known, see takeoffKg.
//
// So that nothing is told of a plan at the maximum in SimBrief, of an
// aircraft of the same weights, it may be above by overweightKg, by its
// unusable fuel, which Loads puts on top of SimBrief's, but which the empty
// weight of a weighing has already, and by the taxi fuel SimBrief takes off
// beyond a's.
func Overweight(p *Plan, a *flightplan.Aircraft, loads []route.Load, guessed bool) string {
	perUnit := kgPerUnit(a)
	above := overweightKg + a.FuelUnusable*perUnit + max(p.Fuel.TaxiKg-a.Flown.TaxiFuel*perUnit, 0)

	takeoff, ok := takeoffKg(a, loads)
	if !ok || a.MaxKg <= 0 || takeoff <= a.MaxKg+above {
		return ""
	}

	end := "."
	if guessed {
		end = " or the aircraft."
	}

	return fmt.Sprintf(" Takeoff weight %s, your %s may have %s: change the load",
		wholeWeightText(takeoff, p.Pounds), shortName(a), wholeWeightText(a.MaxKg, p.Pounds)) + end
}

// kgPerUnit is what a unit of a's fuel weighs, in kg: by mass 1, else its
// density, 0 for none known.
func kgPerUnit(a *flightplan.Aircraft) float64 {
	if a.FuelMass {
		return 1
	}

	return a.FuelKgPerL
}

// takeoffKg is what a weighs at takeoff with loads, in kg, as the EFB app
// shows the route's takeoff mass, see its takeoffMass: the empty weight,
// the payload and the fuel, by its density, less the taxi fuel. Not ok
// where a part of it isn't known: without an empty weight, with 0 for all
// the payload or for all the fuel of its tanks, which plans none, or with
// fuel of no known density.
func takeoffKg(a *flightplan.Aircraft, loads []route.Load) (float64, bool) {
	var (
		fuel, payload float64
		tanks         bool
	)

	for _, l := range loads {
		if l.Fuel {
			fuel, tanks = fuel+l.Amount, true
		} else {
			payload += l.Amount
		}
	}

	perUnit := kgPerUnit(a)
	if a.EmptyKg <= 0 || payload <= 0 || tanks && (fuel <= 0 || perUnit <= 0) {
		return 0, false
	}

	return a.EmptyKg + payload + max(fuel-a.Flown.TaxiFuel, 0)*perUnit, true
}

// wholeWeightText is weightText of kg to the kg or lb, as nobody weighs an
// aircraft closer.
func wholeWeightText(kg float64, lb bool) string {
	if lb {
		return weightText(math.Round(kg/kgPerLb)*kgPerLb, true)
	}

	return weightText(math.Round(kg), false)
}

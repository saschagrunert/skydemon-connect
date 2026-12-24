package webplan

import (
	"fmt"
	"math"

	"github.com/saschagrunert/skydemon-connect/internal/flightplan"
)

const (
	litresPerUSGallon       = 3.785411784
	litresPerImperialGallon = 4.54609
	kgPerPound              = 0.45359237

	tenths = 10
)

// sizeOf is how many litres a unit of fuel by volume is, and how many kg
// one by mass is, 0 for one of the other kind: see
// flightplan.FuelShownLitres.
func sizeOf(unit string) (float64, float64) {
	switch unit {
	case flightplan.FuelShownUSGallons:
		return litresPerUSGallon, 0
	case flightplan.FuelShownImperialGallons:
		return litresPerImperialGallon, 0
	case flightplan.FuelShownKg:
		return 0, 1
	case flightplan.FuelShownLb:
		return 0, kgPerPound
	}

	return 1, 0
}

// unitWord is a unit of fuel as a sentence has it, as the page writes it.
func unitWord(unit string) string {
	switch unit {
	case flightplan.FuelShownUSGallons:
		return "gal"
	case flightplan.FuelShownImperialGallons:
		return "imp gal"
	}

	return unit
}

// fuelText is fuel in a unit, e.g. "57.3 L" or "15.1 gal".
func fuelText(amount float64, unit string) string {
	return fmt.Sprintf("%.1f %s", amount, unitWord(unit))
}

// otherUnit is the other usual unit beside one.
func otherUnit(unit string) string {
	switch unit {
	case flightplan.FuelShownLitres:
		return flightplan.FuelShownUSGallons
	case flightplan.FuelShownKg:
		return flightplan.FuelShownLb
	case flightplan.FuelShownLb:
		return flightplan.FuelShownKg
	}

	return flightplan.FuelShownLitres
}

// unitsPerSaved is how many of unit a litre of a's fuel is, or a kg where
// it is measured by mass, as SkyDemon saves it: by its density where only
// one of the two is by mass, and 0 where that isn't known. Fuel of an
// aircraft that doesn't say how it is measured goes as litres, as in the
// EFB app, which has no mass of it either.
func unitsPerSaved(a *flightplan.Aircraft, unit string) float64 {
	litres, kilos := sizeOf(unit)

	switch {
	case a.FuelMass && kilos > 0:
		return 1 / kilos
	case !a.FuelMass && litres > 0:
		return 1 / litres
	case a.FuelKgPerL <= 0 || !a.FuelUnitKnown:
		return 0
	case a.FuelMass:
		return 1 / (a.FuelKgPerL * litres)
	}

	return a.FuelKgPerL / kilos
}

// kgPerSaved is the mass of a litre of a's fuel, or a kg where it is
// measured by mass, as SkyDemon saves it: 0 where not known.
func kgPerSaved(a *flightplan.Aircraft) float64 {
	return unitsPerSaved(a, flightplan.FuelShownKg)
}

// kgPerUnit is the mass of a unit of a's fuel, 0 where not known.
func kgPerUnit(a *flightplan.Aircraft, unit string) float64 {
	litres, kg := sizeOf(unit)

	switch {
	case kg > 0:
		return kg
	case !a.FuelUnitKnown:
		return 0
	}

	return litres * a.FuelKgPerL
}

// whole and tenth round as the drawing does, half up: to a whole number and
// to a tenth.
func whole(v float64) int { return int(math.Floor(v + 0.5)) } //nolint:mnd // the half

func tenth(v float64) float64 { return float64(whole(v*tenths)) / tenths }

// shares rounds parts to whole numbers that add up to their rounded sum:
// those cut most go up.
func shares(parts []float64) ([]int, int) {
	out, sum, rounded := make([]int, len(parts)), 0.0, 0

	for i, v := range parts {
		out[i] = int(math.Floor(v))
		rounded += out[i]
		sum += v
	}

	total := whole(sum)

	for ; rounded < total; rounded++ {
		most := 0

		for i, v := range parts {
			if v-float64(out[i]) > parts[most]-float64(out[most]) {
				most = i
			}
		}

		out[most]++
	}

	return out, total
}

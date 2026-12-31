package distances

import "math"

// Rotate is at which airspeeds, indicated, a handbook lifts the nose wheel at
// takeoff: from its slowest to its fastest, the same for a handbook of one.
type Rotate struct {
	// Flaps is whether that is with the flaps set, else with them up.
	Flaps  bool `json:"flaps"`
	FromKt int  `json:"fromKt"`
	ToKt   int  `json:"toKt"`
}

// rotates are a handbook's speeds to rotate at, with the flaps set or up. Of
// one that has the speed at the lift-off for a short field, that is the
// slowest.
type rotates struct {
	Flaps bool `json:"flaps"`
	// Rows are by mass, ascending, in the table's unit.
	Rows []rotatesAt `json:"rows"`
}

// rotatesAt are the slowest and the fastest at a mass.
type rotatesAt struct {
	Mass float64    `json:"mass"`
	Kt   [2]float64 `json:"kt"`
}

// Rotates are the handbook's speeds to rotate at with mass, in kg, 0 for the
// maximum one: linear between its masses, below them the first counts, above
// them there is none, as for the distances. They are the handbook's beside the
// pilot's own distances, too.
func (f *Figures) Rotates(mass float64) []Rotate {
	out := []Rotate{}

	if !givenKg(mass) {
		mass = f.aircraft.MaxKg
	}

	if f.book == nil || !givenKg(mass) {
		return out
	}

	for _, r := range f.book.Rotates {
		masses := make([]float64, 0, len(r.Rows))
		for _, row := range r.Rows {
			masses = append(masses, row.Mass*f.book.kg())
		}

		// The rounding of a mass is no more of it, see table.spot.
		if most := masses[len(masses)-1]; mass > most && mass <= most+halfKg {
			mass = most
		}

		parts, ok := between(masses, mass)
		if !ok {
			continue
		}

		var slow, fast float64
		for _, p := range parts {
			slow += p.share * r.Rows[p.at].Kt[0]
			fast += p.share * r.Rows[p.at].Kt[1]
		}

		out = append(out, Rotate{
			Flaps: r.Flaps, FromKt: int(math.Round(slow)), ToKt: int(math.Round(fast)),
		})
	}

	return out
}

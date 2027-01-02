package distances

import (
	"math"
	"strings"
)

// Rotate is at which airspeeds, indicated, a handbook lifts the nose wheel at
// takeoff: from its slowest to its fastest, the same for a handbook of one.
type Rotate struct {
	// Setting is the flaps', e.g. "flaps T/O", where the handbook's distances
	// are with them, "" where they are with others.
	Setting string `json:"setting"`
	// Flaps is whether that is with the flaps set, else with them up.
	Flaps  bool `json:"flaps"`
	FromKt int  `json:"fromKt"`
	ToKt   int  `json:"toKt"`
}

// Final is at which airspeeds, indicated, a handbook flies to the threshold,
// as Rotate, with the flaps as Setting says, those of its landing distances.
type Final struct {
	Setting string `json:"setting"`
	FromKt  int    `json:"fromKt"`
	ToKt    int    `json:"toKt"`
}

// rotates are a handbook's speeds to rotate at, with the flaps set or up. Of
// one that has the speed at the lift-off for a short field, that is the
// slowest.
type rotates struct {
	Flaps bool `json:"flaps"`
	// Rows are by mass, ascending, in the table's unit.
	Rows []speedsAt `json:"rows"`
}

// speedsAt are the slowest and the fastest at a mass.
type speedsAt struct {
	Mass float64    `json:"mass"`
	Kt   [2]float64 `json:"kt"`
}

// Rotates are the handbook's speeds to rotate at with mass, in kg, 0 for the
// maximum one: linear between its masses, below them the first counts, above
// them there is none, as for the distances. They are the handbook's beside the
// pilot's own distances, too.
func (f *Figures) Rotates(mass float64) []Rotate {
	out := []Rotate{}

	if f.book == nil {
		return out
	}

	setting := flapsOf(f.book.Takeoff)

	for _, r := range f.book.Rotates {
		from, to, ok := f.speeds(r.Rows, mass)
		if !ok {
			continue
		}

		rotate := Rotate{Flaps: r.Flaps, FromKt: from, ToKt: to}
		if r.Flaps == (setting != flapsUp) {
			rotate.Setting = setting
		}

		out = append(out, rotate)
	}

	return out
}

// Final is the handbook's speed on final with mass, as Rotates has those to
// rotate at, nil for none.
func (f *Figures) Final(mass float64) *Final {
	if f.book == nil {
		return nil
	}

	from, to, ok := f.speeds(f.book.Finals, mass)
	if !ok {
		return nil
	}

	return &Final{Setting: flapsOf(f.book.Landing), FromKt: from, ToKt: to}
}

// speeds are the slowest and the fastest of rows, the handbook's, with mass,
// see Rotates, and whether there are any.
func (f *Figures) speeds(rows []speedsAt, mass float64) (int, int, bool) {
	if !givenKg(mass) {
		mass = f.aircraft.MaxKg
	}

	if len(rows) == 0 || !givenKg(mass) {
		return 0, 0, false
	}

	masses := make([]float64, 0, len(rows))
	for _, row := range rows {
		masses = append(masses, row.Mass*f.book.kg())
	}

	// The rounding of a mass is no more of it, see table.spot.
	if most := masses[len(masses)-1]; mass > most && mass <= most+halfKg {
		mass = most
	}

	parts, ok := between(masses, mass)
	if !ok {
		return 0, 0, false
	}

	var slow, fast float64
	for _, p := range parts {
		slow += p.share * rows[p.at].Kt[0]
		fast += p.share * rows[p.at].Kt[1]
	}

	return int(math.Round(slow)), int(math.Round(fast)), true
}

// flapsUp is flapsOf's for none set.
const flapsUp = "flaps up"

// flapsOf is how figures have the flaps, e.g. "flaps T/O", "" for none.
func flapsOf(figures *figures) string {
	if figures == nil {
		return ""
	}

	setting, _, _ := strings.Cut(figures.Setting, ",")

	return setting
}

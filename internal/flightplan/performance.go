package flightplan

import (
	"cmp"
	"slices"
)

// CruiseAt is the cruise profile's airspeed and burn at a level, between
// its entries, as the EFB app's pilot log works it out: the lowest entry's
// below it, the highest one's above. ok is false without entries.
func (p *Performance) CruiseAt(levelFt int) (CruiseEntry, bool) {
	if p == nil || len(p.Entries) == 0 {
		return CruiseEntry{}, false
	}

	entries := slices.SortedFunc(slices.Values(p.Entries), func(a, b CruiseEntry) int {
		return cmp.Compare(a.LevelFt, b.LevelFt)
	})

	if levelFt <= entries[0].LevelFt {
		return entries[0], true
	}

	for i := 1; i < len(entries); i++ {
		if levelFt <= entries[i].LevelFt {
			a, b := entries[i-1], entries[i]
			f := float64(levelFt-a.LevelFt) / float64(b.LevelFt-a.LevelFt)

			return CruiseEntry{
				LevelFt: levelFt,
				Kt:      a.Kt + f*(b.Kt-a.Kt),
				Burn:    a.Burn + f*(b.Burn-a.Burn),
			}, true
		}
	}

	return entries[len(entries)-1], true
}

// PlannedLevelFt is the route's level, else the highest of its legs, as
// the EFB app's pilot log takes it: 0 without either.
func (r *Route) PlannedLevelFt() int {
	ft, _ := r.PlannedLevel()

	return ft
}

// PlannedLevel is PlannedLevelFt and whether that level is a flight level,
// the first leg's of the highest.
func (r *Route) PlannedLevel() (int, bool) {
	if r.LevelFt > 0 {
		return r.LevelFt, r.FlightLevel
	}

	highest, isFL := 0, false

	for _, p := range r.Points {
		if p.LevelFt > highest {
			highest, isFL = p.LevelFt, p.FlightLevel
		}
	}

	return highest, isFL
}

// Fuel is the fuel of the weight and balance, all tanks together, in the
// fuel's unit.
func (r *Route) Fuel() float64 {
	total := 0.0

	for _, l := range r.Loads {
		if l.Fuel {
			total += l.Amount
		}
	}

	return total
}

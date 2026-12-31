package flightplan

import "github.com/saschagrunert/skydemon-connect/internal/route"

// CruiseAt is the cruise profile's airspeed and burn at a level, between
// its entries, as the EFB app's pilot log works it out: the lowest entry's
// below it, the highest one's above. ok is false without entries, which
// must be by level, as ParseRoutes gives them.
func (p *Performance) CruiseAt(levelFt int) (route.CruiseEntry, bool) {
	if p == nil {
		return route.CruiseEntry{}, false
	}

	return cruiseAt(p.Entries, levelFt)
}

// CruiseAt is the profile's airspeed and burn at a level, as
// Performance.CruiseAt works it out.
func (c *CruiseProfile) CruiseAt(levelFt int) (route.CruiseEntry, bool) {
	return cruiseAt(c.Entries, levelFt)
}

// TrueAirspeedAt is the cruise profile's true airspeed at a level, in
// knots, as CruiseProfile.TrueAirspeedAt works it out; ok is false
// without the route's aircraft or an airspeed.
func (p *Performance) TrueAirspeedAt(levelFt int) (float64, bool) {
	if p == nil {
		return 0, false
	}

	c := CruiseProfile{Name: p.Cruise, TrueAirspeed: p.TrueAirspeed, Entries: p.Entries}

	return c.TrueAirspeedAt(levelFt)
}

// TASPerFoot is how much a true airspeed grows over the indicated one per
// foot of altitude: the usual 2 % per 1000 ft, for VATSIM's form, the
// SimBrief import and the aircraft made of the sim's, as the EFB app's
// pilot log has it, see TAS_PER_FOOT.
const TASPerFoot = 0.02 / 1000

// TrueAirspeedAt is the profile's true airspeed at a level, in knots, see
// CruiseAt, an indicated one made true by the usual 2 % per 1000 ft; ok
// is false without one, e.g. of an airspeed of 0.
func (c *CruiseProfile) TrueAirspeedAt(levelFt int) (float64, bool) {
	entry, ok := c.CruiseAt(levelFt)
	if !ok || entry.Kt <= 0 {
		return 0, false
	}

	if c.TrueAirspeed {
		return entry.Kt, true
	}

	return entry.Kt * (1 + TASPerFoot*float64(max(levelFt, 0))), true
}

// cruiseAt is the airspeed and burn of entries, by level, at a level, see
// Performance.CruiseAt.
func cruiseAt(entries []route.CruiseEntry, levelFt int) (route.CruiseEntry, bool) {
	if len(entries) == 0 {
		return route.CruiseEntry{}, false
	}

	if levelFt <= entries[0].LevelFt {
		return entries[0], true
	}

	for i := 1; i < len(entries); i++ {
		if levelFt <= entries[i].LevelFt {
			a, b := entries[i-1], entries[i]
			f := float64(levelFt-a.LevelFt) / float64(b.LevelFt-a.LevelFt)

			return route.CruiseEntry{
				LevelFt: levelFt,
				Kt:      a.Kt + f*(b.Kt-a.Kt),
				Burn:    a.Burn + f*(b.Burn-a.Burn),
			}, true
		}
	}

	return entries[len(entries)-1], true
}

// Alternate is the route's first alternate, the one the forms and the EFB
// app's page have, nil without one: at its own level, else the route's.
func (r *Route) Alternate() *Point {
	if len(r.Alternates) == 0 {
		return nil
	}

	return &r.Alternates[0]
}

// PlannedLevelFt is the route's level where a leg is flown at it, else the
// highest of its legs, as the EFB app's pilot log takes it, see plannedLevel
// in shared/helpers.js: 0 without either.
func (r *Route) PlannedLevelFt() int {
	ft, _ := r.PlannedLevel()

	return ft
}

// PlannedLevel is PlannedLevelFt and whether that level is a flight level,
// the first leg's of the highest. SkyDemon may keep a route's level where the
// pilot changed all its legs, none flown at it any more: it is planned at
// that only where no leg has any. 5500 ft and FL55 are two levels.
func (r *Route) PlannedLevel() (int, bool) {
	highest, isFL := 0, false

	for _, p := range r.Points {
		if p.LevelFt > 0 && p.LevelFt == r.LevelFt && p.FlightLevel == r.FlightLevel {
			return r.LevelFt, r.FlightLevel
		}

		if p.LevelFt > highest {
			highest, isFL = p.LevelFt, p.FlightLevel
		}
	}

	if highest == 0 {
		return r.LevelFt, r.FlightLevel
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

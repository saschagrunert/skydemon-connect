package simbrief

import (
	"math"
	"slices"
	"strconv"

	"github.com/saschagrunert/skydemon-connect/internal/flightplan"
	"github.com/saschagrunert/skydemon-connect/internal/route"
)

// Cruise is the cruise profile of SkyDemon's aircraft a route is planned
// with, see PickCruise: none without a Profile.
type Cruise struct {
	// Profile names it, as SkyDemon's routes do, e.g. "75 % (25/2500)".
	Profile string
	// Kt is its true airspeed at the route's level, LevelFt, a flight
	// level with FlightLevel, in knots.
	Kt          float64
	LevelFt     int
	FlightLevel bool
}

// PickCruise notes in p the cruise profile of SkyDemon's aircraft a whose
// true airspeed at the route's level is closest to SimBrief's planned
// one, p.CruiseKt, of two as close the first, as the route's
// CruiseProfile, see Cruise, and says which, a sentence. p's alternate,
// if any, is flown at the same profile, rather than at the one closest to
// SimBrief's airspeed at its level, as a rule lower, which would be of
// more power and burn; only where that profile has no airspeed at its
// level, at the closest. Without SimBrief's airspeed or a profile of one,
// none is, as before, SkyDemonConnect and the EFB app then taking the
// aircraft's first, as SkyDemon does too, UNCONFIRMED. An indicated
// airspeed is made true by the usual 2 % per 1000 ft, see
// flightplan.CruiseProfile.TrueAirspeedAt. "" says nothing, also without
// SimBrief's airspeed for an aircraft of less than two profiles to pick
// from.
func PickCruise(p *Plan, a *flightplan.Aircraft) string {
	p.Cruise = Cruise{}
	if p.Alternate != nil {
		p.Alternate.Cruise = Cruise{}
	}

	if p.CruiseKt <= 0 {
		if pickable(a.Cruise) < minPickable {
			return ""
		}

		return "SimBrief's plan gives no cruise airspeed, so the route names no cruise " +
			"profile: SkyDemonConnect takes the aircraft's first."
	}

	var ok bool

	p.Cruise, ok = closest(a.Cruise, p.LevelFt, p.FlightLevel, p.CruiseKt)
	if !ok {
		return ""
	}

	if alt := p.Alternate; alt != nil {
		alt.Cruise, ok = sameCruise(a.Cruise, p.Cruise.Profile, alt.LevelFt, alt.FlightLevel)
		if !ok {
			alt.Cruise, _ = closest(a.Cruise, alt.LevelFt, alt.FlightLevel, p.CruiseKt)
		}
	}

	return "Cruise profile: " + p.Cruise.String() + " against SimBrief's " + ktText(p.CruiseKt) +
		"."
}

// minPickable is how many profiles make a pick: of one, there is none to
// tell.
const minPickable = 2

// pickable is how many of profiles closest can pick: those of a name and
// an airspeed, at any level.
func pickable(profiles []flightplan.CruiseProfile) int {
	n := 0

	for i := range profiles {
		if profiles[i].Name != "" && slices.ContainsFunc(profiles[i].Entries,
			func(e route.CruiseEntry) bool { return e.Kt > 0 }) {
			n++
		}
	}

	return n
}

// sameCruise is the first of profiles of the name, as a route names it,
// at levelFt, a flight level or not; ok is false without an airspeed
// there.
func sameCruise(
	profiles []flightplan.CruiseProfile,
	name string,
	levelFt int,
	atFlightLevel bool,
) (Cruise, bool) {
	i := slices.IndexFunc(profiles, func(c flightplan.CruiseProfile) bool { return c.Name == name })
	if i < 0 {
		return Cruise{}, false
	}

	return cruiseAt(&profiles[i], levelFt, atFlightLevel)
}

// cruiseAt is the profile c at levelFt, a flight level or not; ok is false
// without an airspeed there.
func cruiseAt(c *flightplan.CruiseProfile, levelFt int, atFlightLevel bool) (Cruise, bool) {
	tas, ok := c.TrueAirspeedAt(levelFt)
	if !ok {
		return Cruise{}, false
	}

	return Cruise{Profile: c.Name, Kt: tas, LevelFt: levelFt, FlightLevel: atFlightLevel}, true
}

// closest is the one of profiles whose true airspeed at levelFt, a flight
// level or not, is closest to plannedKt, of two as close the first; ok is
// false without one of an airspeed there. One without a name, which no
// route can name, is none, as is one of a name of one before, as a route
// of the name is planned with the first, see flightplan.ParseRoutes.
func closest(
	profiles []flightplan.CruiseProfile,
	levelFt int,
	atFlightLevel bool,
	plannedKt float64,
) (Cruise, bool) {
	var (
		best  Cruise
		off   = math.Inf(1)
		found bool
		seen  = map[string]bool{}
	)

	for i := range profiles {
		name := profiles[i].Name
		if name == "" || seen[name] {
			continue
		}

		seen[name] = true

		c, ok := cruiseAt(&profiles[i], levelFt, atFlightLevel)
		if !ok || math.Abs(c.Kt-plannedKt) >= off {
			continue
		}

		best, off, found = c, math.Abs(c.Kt-plannedKt), true
	}

	return best, found
}

// String is c as the import tells it, e.g. "75 % (25/2500), 183 kt at
// 6,000 ft", or at "FL75": "" for none.
func (c Cruise) String() string {
	if c.Profile == "" {
		return ""
	}

	return c.Profile + ", " + ktText(c.Kt) + " at " + levelText(c.LevelFt, c.FlightLevel)
}

// ktText is an airspeed in whole knots, e.g. "183 kt".
func ktText(kt float64) string {
	return strconv.Itoa(int(math.Round(kt))) + " kt"
}

// feetPerLevel are the feet of a flight level.
const feetPerLevel = 100

// levelText is a level of ft feet as SkyDemon shows it, as the EFB app's
// levelText: "6,000 ft", or with flightLevel "FL75".
func levelText(ft int, flightLevel bool) string {
	if flightLevel {
		return "FL" + strconv.Itoa(int(math.Round(float64(ft)/feetPerLevel)))
	}

	return thousands(ft) + " ft"
}

// thousandsGroup is how many digits thousands groups.
const thousandsGroup = 3

// thousands is n with its thousands set apart, e.g. "6,000" or
// "-1,500".
func thousands(n int) string {
	s, sign := strconv.Itoa(n), ""
	if n < 0 {
		s, sign = s[1:], "-"
	}

	for i := len(s) - thousandsGroup; i > 0; i -= thousandsGroup {
		s = s[:i] + "," + s[i:]
	}

	return sign + s
}

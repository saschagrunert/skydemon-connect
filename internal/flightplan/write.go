package flightplan

import (
	"bytes"
	"encoding/xml"
	"slices"
	"strconv"
	"strings"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/route"
)

// declaration starts SkyDemon's files.
const declaration = `<?xml version="1.0" encoding="utf-8"?>` + "\n"

// What FormatRoutes writes a route with, in the shape of the routes SkyDemon
// saves. CONFIRMED to open in SkyDemon and show the route: a
// great-circle route from an aerodrome, its legs RhumbLineRoute with
// LevelChange="B", ReferencedAirfields at its end, Rules="Ifr", the level
// in feet, no AircraftReference, no CruiseProfile and no weight and
// balance. CONFIRMED as SkyDemon writes them, see testdata: the weight
// and balance, a LoadingPoint of each of the aircraft's, in its order,
// after the legs, the Weight in kg, of a tank in litres, or kg by mass,
// to two decimals, and PlannedFuel on the route, to six, not the fuel of
// all tanks; for a route planned in SkyDemon, as a rule its aircraft's
// DefaultValues; not yet tried in SkyDemon as written here. PlannedFuel
// as the first FuelLoadingPoint's fuel is UNCONFIRMED where the tanks
// hold different amounts: SkyDemon's routes in testdata have tanks of
// the same, only a made-up one differs. CONFIRMED as SkyDemon writes it,
// of a pilot's route of its IFR+VFR rules, which
// keeps its VFR charts: Rules="Mixed" on the PrimaryRoute, which
// ParseRoutes reads as IFR, as any but Vfr; testdata has a made-up one.
// CONFIRMED as
// SkyDemon writes it: an aircraft's AircraftReference, Name then
// Registration, the first element of DivelementsFlightPlanner, before
// PrimaryRoute; not yet tried in SkyDemon with an aircraft found there.
// CONFIRMED as SkyDemon writes them, see testdata: a flight level as
// Level="FL55", and a leg at the route's level as Level="MSL", which
// moves with the route's in SkyDemon; not yet tried in SkyDemon as
// written here. CONFIRMED as SkyDemon writes it, see testdata: the
// cruise profile by its name, CruiseProfile="55 %", after the Level of
// the PrimaryRoute; UNCONFIRMED of a Route after it, as only a fixture
// edited by hand has it; neither yet tried in SkyDemon as written here.
// CONFIRMED as SkyDemon writes it, of a pilot's route: the alternate, an
// Alternate element of a leg's attributes, after the last leg and before
// the WeightBalance; not yet tried in SkyDemon as written here.
// CONFIRMED as SkyDemon writes it, of a pilot's route: the departure
// time, Time, after the CruiseProfile, of the PrimaryRoute alone, see
// toFileTime; not yet tried in SkyDemon as written here.
// CONFIRMED as SkyDemon writes it, see testdata: LevelChange="F" of a leg
// that only starts to change to its level where it begins; not yet tried
// in SkyDemon as written here.
const (
	courseType  = "GreatCircle"
	levelBefore = "B"
	levelAtLeg  = "F"
	levelRoute  = "MSL"
	rulesMixed  = "Mixed"
	rulesVFR    = "Vfr"
)

// FormatRoutes is routes as SkyDemon's .flightplan, as SkyDemon writes
// one. Each goes from its first point at its level, each leg at its
// point's level, IFR+VFR or VFR, with its CruiseProfile and Departure,
// if any, and its Loads as its weight and balance, if any:
//
//	<PrimaryRoute CourseType="GreatCircle" Start="N505157.30 E0070833.90" StartType="Aerodrome"
//	    Level="FL75" Rules="Mixed">
//	  <RhumbLineRoute To="N504921.60 E0063811.50" ToType="RadioAid" Level="MSL" LevelChange="B" />
//	  <RhumbLineRoute To="N503338.00 E0071029.00" ToType="Unknown" Level="4500" LevelChange="B" />
//	  <Alternate To="N505157.30 E0070833.90" ToType="Aerodrome" Level="3000" LevelChange="B" />
//
// Levels are in feet, or flight levels with FlightLevel, reached by
// each leg's start, or with LevelAtEnd, LevelChange="F", only climbed or
// descended to from there; a leg at the route's level, or at none, is at the
// route's, "MSL", and so is one of its Alternates. Nothing else of a
// route is written. The first Selected, else the first, is the
// PrimaryRoute, with a reference to its aircraft if it only refers to
// it, AircraftReferred; each other is a Route, as SkyDemon saves a plan
// of several flights, see the package's doc. Several are CONFIRMED as
// SkyDemon writes them, see testdata; not yet tried in SkyDemon as
// written here. A route without points is left out; ParseRoutes reads
// them back in their order, as IFR for IFR+VFR.
func FormatRoutes(routes ...*Route) []byte {
	var b bytes.Buffer

	b.WriteString(declaration + "<DivelementsFlightPlanner>\n")

	if len(routes) > 0 && routes[0].AircraftReferred {
		a := routes[0].Aircraft
		b.WriteString(`  <AircraftReference Name="` + Attr(a.Name) + `" Registration="` +
			Attr(a.Registration) + `" />` + "\n")
	}

	primary := slices.IndexFunc(routes, func(r *Route) bool {
		return r.Selected && len(r.Points) > 0
	})

	for i, r := range routes {
		if len(r.Points) == 0 {
			continue
		}

		if primary < 0 {
			primary = i
		}

		element := routeElement
		if i == primary {
			element = primaryElement
		}

		writeRoute(&b, element, r)
	}

	b.WriteString("</DivelementsFlightPlanner>\n")

	return b.Bytes()
}

// writeRoute writes r, of at least one point, as the route element, see
// FormatRoutes.
func writeRoute(b *bytes.Buffer, element string, r *Route) {
	rules := rulesMixed
	if r.VFR {
		rules = rulesVFR
	}

	start := r.Points[0]
	b.WriteString(`  <` + element + ` CourseType="` + courseType + `" Start="` +
		Position(start.Lat, start.Lon) + `" StartType="` + Attr(start.Type) + `" Level="` +
		LevelAttr(r.LevelFt, r.FlightLevel) + `"` + cruiseProfile(r.CruiseProfile) +
		departure(r.Departure) + ` Rules="` + rules + `"` + plannedFuel(r.Loads) + ">\n")

	writeLegs(b, "RhumbLineRoute", r, r.Points[1:])
	writeLegs(b, "Alternate", r, r.Alternates)
	writeLoads(b, r.Loads)
	b.WriteString("    <ReferencedAirfields />\n  </" + element + ">\n")
}

// writeLegs writes a leg of r to each of points, as the element.
func writeLegs(b *bytes.Buffer, element string, r *Route, points []Point) {
	for _, pt := range points {
		level := levelRoute
		if pt.LevelFt != 0 && (pt.LevelFt != r.LevelFt || pt.FlightLevel != r.FlightLevel) {
			level = LevelAttr(pt.LevelFt, pt.FlightLevel)
		}

		change := levelBefore
		if pt.LevelAtEnd {
			change = levelAtLeg
		}

		b.WriteString(`    <` + element + ` To="` + Position(pt.Lat, pt.Lon) + `" ToType="` +
			Attr(pt.Type) + `" Level="` + level + `" LevelChange="` + change + `" />` +
			"\n")
	}
}

// plannedFuel is the PlannedFuel attribute of a route of loads, with its
// space before, the first tank's fuel, as SkyDemon writes it, of none
// 0: "" without loads.
func plannedFuel(loads []route.Load) string {
	if len(loads) == 0 {
		return ""
	}

	fuel := 0.0

	for _, l := range loads {
		if l.Fuel {
			fuel = l.Amount

			break
		}
	}

	return ` PlannedFuel="` + strconv.FormatFloat(fuel, 'f', 6, 64) + `"`
}

// writeLoads writes loads, in their order, as a route's WeightBalance:
// nothing without.
func writeLoads(b *bytes.Buffer, loads []route.Load) {
	if len(loads) == 0 {
		return
	}

	b.WriteString("    <WeightBalance>\n")

	for _, l := range loads {
		b.WriteString(`      <LoadingPoint Name="` + Attr(l.Name) + `" Weight="` +
			strconv.FormatFloat(l.Amount, 'f', 2, 64) + `" />` + "\n")
	}

	b.WriteString("    </WeightBalance>\n")
}

// cruiseProfile is the CruiseProfile attribute of a route of the profile,
// with its space before: "" without, ParseRoutes then taking the
// aircraft's first, as SkyDemon does too, UNCONFIRMED.
func cruiseProfile(name string) string {
	if name == "" {
		return ""
	}

	return ` CruiseProfile="` + Attr(name) + `"`
}

// departure is the Time attribute of a route departing at t, with its
// space before: "" for the zero time.
func departure(t time.Time) string {
	if t.IsZero() {
		return ""
	}

	return ` Time="` + TimeAttr(t) + `"`
}

// What SkyDemon's Time counts in: a Windows FILETIME, 100 ns ticks since
// 1601-01-01, CONFIRMED by a route SkyDemon saved, e.g.
// Time="134412156000007213" for 2026-12-08 15:00, its last ticks a
// fraction of a millisecond.
const (
	ticksPerSecond = 10_000_000
	// fileTimeToUnix is the seconds from 1601-01-01 to 1970-01-01, and
	// unixYear10000 those from then to the year 10000.
	fileTimeToUnix = 11_644_473_600
	unixYear10000  = 253_402_300_800
	// maxFileTime is the year 9999's end, far beyond any flight: a Time
	// above it is none.
	maxFileTime = (unixYear10000 + fileTimeToUnix) * ticksPerSecond
)

// fileTimeZone is the time zone of SkyDemon's Time: CONFIRMED as UTC, as
// SkyDemon showed 18:55 of a route's Time of 18:55Z, see
// TestFormatDeparture; toFileTime and fromFileTime take it from here
// alone.
func fileTimeZone() *time.Location { return time.UTC }

// toFileTime is t as SkyDemon's Time, in whole seconds: its wall clock in
// fileTimeZone, counted as SkyDemon counts.
func toFileTime(t time.Time) int64 {
	_, offset := t.In(fileTimeZone()).Zone()

	return (t.Unix() + int64(offset) + fileTimeToUnix) * ticksPerSecond
}

// fromFileTime is the time of SkyDemon's Time, see toFileTime, to the
// second: the zero time for none, or one that isn't a FILETIME after
// 1970, before maxFileTime.
func fromFileTime(attr string) time.Time {
	ticks, err := strconv.ParseInt(strings.TrimSpace(attr), 10, 64)
	if err != nil || ticks <= fileTimeToUnix*ticksPerSecond || ticks > maxFileTime {
		return time.Time{}
	}

	wall := time.Unix(ticks/ticksPerSecond-fileTimeToUnix, 0).UTC()

	return time.Date(wall.Year(), wall.Month(), wall.Day(), wall.Hour(), wall.Minute(),
		wall.Second(), 0, fileTimeZone())
}

// LevelAttr is a level of ft feet as SkyDemon writes it: in feet, e.g.
// 2300, or with flightLevel as one, e.g. FL55 for 5500. One between
// flight levels, e.g. 5550, stays in feet rather than be rounded.
// ParseLevel reads it.
func LevelAttr(ft int, flightLevel bool) string {
	if flightLevel && ft > 0 && ft%feetPerFlightLevel == 0 {
		return "FL" + strconv.Itoa(ft/feetPerFlightLevel)
	}

	return strconv.Itoa(ft)
}

// Attr is s escaped for an attribute's value in double quotes, as
// FormatRoutes writes them, and the aircraft's profiles.
func Attr(s string) string {
	var b strings.Builder

	_ = xml.EscapeText(&b, []byte(s)) // a Builder never fails

	return b.String()
}

// TimeAttr is a departure as SkyDemon's Time has it.
func TimeAttr(t time.Time) string { return strconv.FormatInt(toFileTime(t), 10) }

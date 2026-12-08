package flightplan

import (
	"bytes"
	"encoding/xml"
	"strconv"
	"strings"
	"time"
)

// declaration starts SkyDemon's files.
const declaration = `<?xml version="1.0" encoding="utf-8"?>` + "\n"

// What Format writes a route with, in the shape of the routes SkyDemon
// saves. CONFIRMED to open in SkyDemon and show the route: a
// great-circle route from an aerodrome, its legs RhumbLineRoute with
// LevelChange="B", ReferencedAirfields at its end, Rules="Ifr", the level
// in feet, no AircraftReference, no CruiseProfile and no weight and
// balance, WeightBalance and PlannedFuel, which SkyDemon writes of a
// route planned in it, as a rule its aircraft's DefaultValues; not yet
// tried with an aircraft found there. CONFIRMED as SkyDemon writes it,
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
// CONFIRMED as SkyDemon writes it, of a pilot's route: the departure
// time, Time, after the CruiseProfile, of the PrimaryRoute alone, see
// fileTime; not yet tried in SkyDemon as written here.
const (
	courseType  = "GreatCircle"
	levelChange = "B"
	levelRoute  = "MSL"
	rulesMixed  = "Mixed"
	rulesVFR    = "Vfr"
)

// Format is r as SkyDemon's .flightplan, as SkyDemon writes one: from
// r's first point at r's level, each leg at its point's level, IFR+VFR
// or VFR, with a reference to r's aircraft if r only refers to it,
// AircraftReferred, and r's CruiseProfile and Departure, if any:
//
//	<PrimaryRoute CourseType="GreatCircle" Start="N505157.30 E0070833.90" StartType="Aerodrome"
//	    Level="FL75" Rules="Mixed">
//	  <RhumbLineRoute To="N504921.60 E0063811.50" ToType="RadioAid" Level="MSL" LevelChange="B" />
//	  <RhumbLineRoute To="N503338.00 E0071029.00" ToType="Unknown" Level="4500" LevelChange="B" />
//
// Levels are in feet, or flight levels with FlightLevel, reached by each
// leg's start; a leg at r's level, or at none, is at the route's, "MSL".
// LevelAtEnd isn't written, nor anything else of r, e.g. its Loads:
// SkyDemon then loads the aircraft as for a route planned in it.
// ParseRoutes reads it back, as IFR for IFR+VFR.
func Format(r *Route) []byte { return FormatRoutes(r) }

// FormatRoutes is routes as one .flightplan, as Format writes each: the
// first as the PrimaryRoute, with the reference to its aircraft, each
// after it as a Route, as SkyDemon saves a plan of several flights, see
// the package's doc, each with its own level, rules and cruise profile.
// CONFIRMED as SkyDemon writes them, see testdata; not yet
// tried in SkyDemon as written here. A route without points is left
// out; ParseRoutes reads them back in their order.
func FormatRoutes(routes ...*Route) []byte {
	var b bytes.Buffer

	b.WriteString(declaration + "<DivelementsFlightPlanner>\n")

	if len(routes) > 0 && routes[0].AircraftReferred {
		a := routes[0].Aircraft
		b.WriteString(`  <AircraftReference Name="` + attr(a.Name) + `" Registration="` +
			attr(a.Registration) + `" />` + "\n")
	}

	element := primaryElement

	for _, r := range routes {
		if len(r.Points) == 0 {
			continue
		}

		writeRoute(&b, element, r)
		element = routeElement
	}

	b.WriteString("</DivelementsFlightPlanner>\n")

	return b.Bytes()
}

// The elements of a file's routes: its first, then each after it.
const (
	primaryElement = "PrimaryRoute"
	routeElement   = "Route"
)

// writeRoute writes r, of at least one point, as the route element, see
// Format.
func writeRoute(b *bytes.Buffer, element string, r *Route) {
	rules := rulesMixed
	if r.VFR {
		rules = rulesVFR
	}

	start := r.Points[0]
	b.WriteString(`  <` + element + ` CourseType="` + courseType + `" Start="` +
		Position(start.Lat, start.Lon) + `" StartType="` + attr(start.Type) + `" Level="` +
		levelAttr(r.LevelFt, r.FlightLevel) + `"` + cruiseProfile(r.CruiseProfile) +
		departure(r.Departure) + ` Rules="` + rules + `">` + "\n")

	for _, pt := range r.Points[1:] {
		level := levelRoute
		if pt.LevelFt != 0 && (pt.LevelFt != r.LevelFt || pt.FlightLevel != r.FlightLevel) {
			level = levelAttr(pt.LevelFt, pt.FlightLevel)
		}

		b.WriteString(`    <RhumbLineRoute To="` + Position(pt.Lat, pt.Lon) + `" ToType="` +
			attr(pt.Type) + `" Level="` + level + `" LevelChange="` + levelChange + `" />` +
			"\n")
	}

	b.WriteString("    <ReferencedAirfields />\n  </" + element + ">\n")
}

// cruiseProfile is the CruiseProfile attribute of a route of the profile,
// with its space before: "" without, ParseRoutes then taking the
// aircraft's first, as SkyDemon does too, UNCONFIRMED.
func cruiseProfile(name string) string {
	if name == "" {
		return ""
	}

	return ` CruiseProfile="` + attr(name) + `"`
}

// departure is the Time attribute of a route departing at t, with its
// space before: "" for the zero time.
func departure(t time.Time) string {
	if t.IsZero() {
		return ""
	}

	return ` Time="` + strconv.FormatInt(toFileTime(t), 10) + `"`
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

// levelAttr is a level of ft feet as SkyDemon writes it: in feet, e.g.
// 2300, or with flightLevel as one, e.g. FL55 for 5500. One between
// flight levels, e.g. 5550, stays in feet rather than be rounded.
func levelAttr(ft int, flightLevel bool) string {
	if flightLevel && ft > 0 && ft%feetPerFlightLevel == 0 {
		return "FL" + strconv.Itoa(ft/feetPerFlightLevel)
	}

	return strconv.Itoa(ft)
}

// attr is s escaped for an attribute.
func attr(s string) string {
	var b strings.Builder

	_ = xml.EscapeText(&b, []byte(s)) // a Builder never fails

	return b.String()
}

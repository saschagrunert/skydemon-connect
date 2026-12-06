package flightplan

import (
	"bytes"
	"encoding/xml"
	"strconv"
	"strings"

	"github.com/saschagrunert/skydemon-connect/internal/route"
)

// declaration starts SkyDemon's files.
const declaration = `<?xml version="1.0" encoding="utf-8"?>` + "\n"

// What Format writes a route with, in the shape of the routes SkyDemon
// saves. CONFIRMED to open in SkyDemon and show the route: a
// great-circle route from an aerodrome, its legs RhumbLineRoute with
// LevelChange="B", ReferencedAirfields at its end, Rules="Ifr", the level
// in feet, no AircraftReference and no CruiseProfile. CONFIRMED as
// SkyDemon writes it, of a pilot's route of its IFR+VFR rules, which
// keeps its VFR charts: Rules="Mixed" on the PrimaryRoute, which
// ParseRoutes reads as IFR, as any but Vfr; testdata has a made-up one.
// CONFIRMED as SkyDemon writes them, see testdata: the weight and
// balance, a LoadingPoint of each of the aircraft's, in its order, after
// the legs, the Weight in kg, of a tank in litres, or kg by mass, to two
// decimals, and PlannedFuel on the route, to six, the fuel of the first
// FuelLoadingPoint alone, not of all tanks, as in a pilot's route of
// main tanks and tip tanks, each of a different amount; not yet tried in
// SkyDemon as written here. CONFIRMED as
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
// AircraftReferred, r's CruiseProfile, if any, and r's Loads as its
// weight and balance, if any:
//
//	<PrimaryRoute CourseType="GreatCircle" Start="N505157.30 E0070833.90" StartType="Aerodrome"
//	    Level="FL75" Rules="Mixed">
//	  <RhumbLineRoute To="N504921.60 E0063811.50" ToType="RadioAid" Level="MSL" LevelChange="B" />
//	  <RhumbLineRoute To="N503338.00 E0071029.00" ToType="Unknown" Level="4500" LevelChange="B" />
//
// Levels are in feet, or flight levels with FlightLevel, reached by each
// leg's start; a leg at r's level, or at none, is at the route's, "MSL".
// LevelAtEnd isn't written, nor anything else of r. ParseRoutes reads it
// back, as IFR for IFR+VFR.
func Format(r *Route) []byte { return FormatRoutes(r) }

// FormatRoutes is routes as one .flightplan, as Format writes each: the
// first as the PrimaryRoute, with the reference to its aircraft, each
// after it as a Route, as SkyDemon saves a plan of several flights, see
// the package's doc, each with its own level, rules and weight and
// balance. CONFIRMED as SkyDemon writes them, see testdata; not yet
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
		` Rules="` + rules + `"` +
		plannedFuel(r.Loads) + ">\n")

	for _, pt := range r.Points[1:] {
		level := levelRoute
		if pt.LevelFt != 0 && (pt.LevelFt != r.LevelFt || pt.FlightLevel != r.FlightLevel) {
			level = levelAttr(pt.LevelFt, pt.FlightLevel)
		}

		b.WriteString(`    <RhumbLineRoute To="` + Position(pt.Lat, pt.Lon) + `" ToType="` +
			attr(pt.Type) + `" Level="` + level + `" LevelChange="` + levelChange + `" />` +
			"\n")
	}

	writeLoads(b, r.Loads)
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
		b.WriteString(`      <LoadingPoint Name="` + attr(l.Name) + `" Weight="` +
			strconv.FormatFloat(l.Amount, 'f', 2, 64) + `" />` + "\n")
	}

	b.WriteString("    </WeightBalance>\n")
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

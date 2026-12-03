package flightplan

import (
	"bytes"
	"encoding/xml"
	"strconv"
	"strings"
)

// declaration starts SkyDemon's files.
const declaration = `<?xml version="1.0" encoding="utf-8"?>` + "\n"

// What Format writes a route with, in the shape of the routes SkyDemon
// saves. CONFIRMED to open in SkyDemon and show the route: a
// great-circle route from an aerodrome, its legs RhumbLineRoute with
// LevelChange="B", ReferencedAirfields at its end, Rules="Ifr", the level
// in feet, no AircraftReference and no CruiseProfile. CONFIRMED as
// SkyDemon writes it: an aircraft's AircraftReference, Name then
// Registration, the first element of DivelementsFlightPlanner, before
// PrimaryRoute; not yet tried in SkyDemon with an aircraft found there.
// CONFIRMED as SkyDemon writes them, see testdata: a flight level as
// Level="FL55", and a leg at the route's level as Level="MSL", which
// moves with the route's in SkyDemon; not yet tried in SkyDemon as
// written here.
const (
	courseType  = "GreatCircle"
	levelChange = "B"
	levelRoute  = "MSL"
	rulesIFR    = "Ifr"
	rulesVFR    = "Vfr"
)

// Format is r as SkyDemon's .flightplan, as SkyDemon writes one: from
// r's first point at r's level, each leg at its point's level, IFR or
// VFR, with a reference to r's aircraft if r only refers to it,
// AircraftReferred:
//
//	<PrimaryRoute CourseType="GreatCircle" Start="N505157.30 E0070833.90" StartType="Aerodrome" Level="FL75" Rules="Ifr">
//	  <RhumbLineRoute To="N504921.60 E0063811.50" ToType="RadioAid" Level="MSL" LevelChange="B" />
//	  <RhumbLineRoute To="N503338.00 E0071029.00" ToType="Unknown" Level="4500" LevelChange="B" />
//
// Levels are in feet, or flight levels with FlightLevel, reached by each
// leg's start; a leg at r's level, or at none, is at the route's, "MSL".
// LevelAtEnd isn't written, nor anything else of r. ParseRoutes reads it back.
func Format(r *Route) []byte {
	var b bytes.Buffer

	b.WriteString(declaration + "<DivelementsFlightPlanner>\n")

	if r.AircraftReferred {
		b.WriteString(`  <AircraftReference Name="` + attr(r.Aircraft.Name) + `" Registration="` +
			attr(r.Aircraft.Registration) + `" />` + "\n")
	}

	rules := rulesIFR
	if r.VFR {
		rules = rulesVFR
	}

	if len(r.Points) > 0 {
		start := r.Points[0]
		b.WriteString(`  <PrimaryRoute CourseType="` + courseType + `" Start="` +
			Position(start.Lat, start.Lon) + `" StartType="` + attr(start.Type) + `" Level="` +
			levelAttr(r.LevelFt, r.FlightLevel) + `" Rules="` + rules + `">` + "\n")

		for _, pt := range r.Points[1:] {
			level := levelRoute
			if pt.LevelFt != 0 && (pt.LevelFt != r.LevelFt || pt.FlightLevel != r.FlightLevel) {
				level = levelAttr(pt.LevelFt, pt.FlightLevel)
			}

			b.WriteString(`    <RhumbLineRoute To="` + Position(pt.Lat, pt.Lon) + `" ToType="` +
				attr(pt.Type) + `" Level="` + level + `" LevelChange="` + levelChange + `" />` +
				"\n")
		}

		b.WriteString("    <ReferencedAirfields />\n  </PrimaryRoute>\n")
	}

	b.WriteString("</DivelementsFlightPlanner>\n")

	return b.Bytes()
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

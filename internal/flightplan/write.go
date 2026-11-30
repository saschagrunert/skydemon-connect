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
// UNCONFIRMED: how SkyDemon writes a flight level, so feet are written,
// always, also above the transition altitude.
const (
	courseType  = "GreatCircle"
	levelChange = "B"
	rulesIFR    = "Ifr"
	rulesVFR    = "Vfr"
)

// Format is r as SkyDemon's .flightplan, as SkyDemon writes one: from
// r's first point at r's level, each leg at its point's level, IFR or
// VFR, with a reference to r's aircraft if r only refers to it,
// AircraftReferred:
//
//	<PrimaryRoute CourseType="GreatCircle" Start="N505157.30 E0070833.90" StartType="Aerodrome" Level="2300" Rules="Ifr">
//	  <RhumbLineRoute To="N504921.60 E0063811.50" ToType="RadioAid" Level="2300" LevelChange="B" />
//
// Levels are in feet, reached by each leg's start: FlightLevel and
// LevelAtEnd aren't written, nor anything else of r. Parse reads it back.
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
			strconv.Itoa(r.LevelFt) + `" Rules="` + rules + `">` + "\n")

		for _, pt := range r.Points[1:] {
			b.WriteString(`    <RhumbLineRoute To="` + Position(pt.Lat, pt.Lon) + `" ToType="` +
				attr(pt.Type) + `" Level="` + strconv.Itoa(pt.LevelFt) + `" LevelChange="` +
				levelChange + `" />` + "\n")
		}

		b.WriteString("    <ReferencedAirfields />\n  </PrimaryRoute>\n")
	}

	b.WriteString("</DivelementsFlightPlanner>\n")

	return b.Bytes()
}

// attr is s escaped for an attribute.
func attr(s string) string {
	var b strings.Builder

	_ = xml.EscapeText(&b, []byte(s)) // a Builder never fails

	return b.String()
}

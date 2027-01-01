package forms

import (
	"net/url"
	"strconv"
	"strings"

	"github.com/saschagrunert/skydemon-connect/internal/flightplan"
)

// chartsImport is where Navigraph Charts makes a flight of a route in its
// address, as its changelog has it for v8.29.0, with the parameters its page
// reads: route, rules, VFR or else IFR, cruisingAltitude in feet, and
// alternates, with a comma between them. It is on chartsPage, and by Charts' own
// script also in its app, whose addresses begin with chartsApp: the page itself
// hands a SimBrief plan's address on to that, but not this one.
const (
	chartsImport = "flights/import?route="
	chartsPage   = "https://charts.navigraph.com/"
	chartsApp    = "navigraph-charts://"
)

// ChartsRoute is a route for Navigraph Charts.
type ChartsRoute struct {
	// Text is the route, for a pilot to paste there.
	Text string
	// URL is chartsImport of it on Charts' page, and App in its app. No limit is
	// set to them: a browser opens them, and servers take addresses of 8,000
	// characters, or some 350 positions.
	URL, App string
	// Coded is whether both its ends are named, by a code or an ident.
	Coded bool
}

// Charts is r as the text Navigraph Charts has a flight's route as, its points
// by codes, as Draft takes them, else by their positions:
//
//	EDKB DCT 503338N0071029E DCT NVO DCT EDFE
//
// CONFIRMED by Navigraph's staff on its forum: the text begins with the
// departure's ICAO code and ends with the destination's, and takes a position
// to the second between DCTs, threads 13701 and 14527. CONFIRMED in Charts: it
// takes a radio aid, a fix and an airfield on the way, and a fix as the end. An
// end without a code is its position too, which Charts isn't known to take.
func Charts(r *flightplan.Route, codes []string) (ChartsRoute, error) {
	if len(r.Points) < minPoints {
		return ChartsRoute{}, errTooShort
	}

	last := len(r.Points) - 1
	departure, isFromCode := chartsEnd(&r.Points[0], codeAt(codes, 0))
	destination, isToCode := chartsEnd(&r.Points[last], codeAt(codes, last))

	names := []string{departure}
	for _, pt := range routePoints(r.Points, codes, preciseCoordinates) {
		names = append(names, pt.name)
	}

	text := strings.Join(append(names, destination), " DCT ")

	flight := chartsFlight(r, text, codeAt(codes, len(r.Points)))

	return ChartsRoute{
		Text: text, URL: chartsPage + flight, App: chartsApp + flight,
		Coded: isFromCode && isToCode,
	}, nil
}

// chartsFlight is chartsImport of the route r, whose text is given, and of the code
// of its alternate, "" for none.
func chartsFlight(r *flightplan.Route, text, alternate string) string {
	params := url.Values{"rules": {"IFR"}}
	if r.VFR {
		params.Set("rules", "VFR")
	}

	if ft := r.PlannedLevelFt(); ft > 0 {
		params.Set("cruisingAltitude", strconv.Itoa(ft))
	}

	if icaoRE.MatchString(alternate) {
		params.Set("alternates", alternate)
	}

	// Spaces as Charts' own example has them.
	return chartsImport + url.PathEscape(text) + "&" + params.Encode()
}

// chartsEnd is how Charts names the end p of a route, and whether that is its
// code: of an airfield ICAO's, else its ident. Else it is its position.
func chartsEnd(p *flightplan.Point, code string) (string, bool) {
	known := codeRE
	if p.Aerodrome {
		known = icaoRE
	}

	if known.MatchString(code) {
		return code, true
	}

	return preciseCoordinates(p.Lat, p.Lon), false
}

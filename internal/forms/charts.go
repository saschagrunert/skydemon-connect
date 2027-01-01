package forms

import (
	"strings"

	"github.com/saschagrunert/skydemon-connect/internal/flightplan"
)

// Charts is r as the text Navigraph Charts has a flight's route as, which a
// pilot pastes there, and whether both its ends are named by an ICAO code,
// one of codes, as Draft takes them:
//
//	EDKB DCT 503338N0071029E DCT EDFE
//
// CONFIRMED by Navigraph's staff on its forum: the text begins with the
// departure's ICAO code and ends with the destination's, and takes a position
// to the second between DCTs, threads 13701 and 14527. An end without a code
// is its position too, which Charts isn't known to take.
func Charts(r *flightplan.Route, codes []string) (string, bool, error) {
	if len(r.Points) < minPoints {
		return "", false, errTooShort
	}

	last := len(r.Points) - 1
	departure, isFromCode := chartsEnd(&r.Points[0], codeAt(codes, 0))
	destination, isToCode := chartsEnd(&r.Points[last], codeAt(codes, last))

	names := []string{departure}
	for _, pt := range routePoints(r.Points, codes, preciseCoordinates) {
		names = append(names, pt.name)
	}

	return strings.Join(append(names, destination), " DCT "), isFromCode && isToCode, nil
}

// chartsEnd is how Charts names the end p of a route, and whether that is its
// ICAO code: else it is its position.
func chartsEnd(p *flightplan.Point, code string) (string, bool) {
	if name, _ := aerodrome(*p, code, nil); name != zzzz {
		return name, true
	}

	return preciseCoordinates(p.Lat, p.Lon), false
}

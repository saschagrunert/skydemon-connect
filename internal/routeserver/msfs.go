package routeserver

import (
	"fmt"

	"github.com/saschagrunert/skydemon-connect/internal/pln"
	"github.com/saschagrunert/skydemon-connect/internal/position"
)

// MSFSPlan is a route as a flight plan for MSFS's World Map.
type MSFSPlan struct {
	// Name is the route's, with which of its file's routes it is, see
	// route.Route.Title.
	Name string
	// Data is the .pln, Waypoints its points as it has them.
	Data      []byte
	Waypoints []pln.Waypoint
	// AirportsKnown is whether the sim's whole list of airports was
	// known: without, an aerodrome the list lacks is a user waypoint,
	// though the sim may have its airport.
	AirportsKnown bool
}

// MSFSPlan is the newest route as a flight plan for MSFS's World Map, at
// its planned level, see PlannedLevel, with its aerodromes among Config's
// Airports and the names the namers have kept for it, as the forms get
// them; or why there is none, as for OpenVATSIMRoute.
func (s *Server) MSFSPlan() (*MSFSPlan, error) {
	route, err := s.formRoute(0, "")
	if err != nil {
		return nil, err
	}

	airports := s.airportsNow()

	data, wps, err := pln.Write(&route.Route, route.plan.PlannedLevelFt(), airports)
	if err != nil {
		return nil, fmt.Errorf("%s: %w", route.Title(), err)
	}

	return &MSFSPlan{
		Name: route.Title(), Data: data, Waypoints: wps,
		AirportsKnown: position.IsWholeWorld(airports),
	}, nil
}

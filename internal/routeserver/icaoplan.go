package routeserver

import (
	"fmt"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/forms"
	"github.com/saschagrunert/skydemon-connect/internal/webplan"
)

// ICAOPlan is the plan VATSIM's form is filled in with, for its ICAO
// message, see forms.Plan.Message, of the route of the newest file
// numbered number, 0 for the route handed out, of the save revision names;
// or why there is none, as for OpenVATSIMRoute. No form's limits count: it
// opens nothing, and a message may be longer than a link.
func (s *Server) ICAOPlan(number int, revision string) (*forms.Plan, error) {
	route, err := s.formRouteOf(number, revision)
	if err != nil {
		return nil, err
	}

	p, err := forms.New(route.Plan, s.airportsNow(), route.Codes, time.Now())
	if err != nil {
		return nil, fmt.Errorf("%s: %w", route.Title, err)
	}

	p.EET = webplan.EET(route.Plan)

	return &p, nil
}

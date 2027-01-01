package webplan

import (
	"fmt"

	"github.com/saschagrunert/skydemon-connect/internal/forms"
)

// chartsRoute answers chartsRoute. Its codes are the flight plan's: Charts
// refuses a route for one name it doesn't know, but takes any position.
func (p *Planner) chartsRoute(arg GroundArg) (ChartsRoute, error) {
	// The same in any air, as in skydemon.
	picked, err := p.pickOf(arg.Flight, arg.Picks, nil)
	if err != nil {
		return ChartsRoute{}, err
	}

	r := p.formRoute(picked)

	text, isCoded, err := forms.Charts(r, p.planCodes(picked.Route, r))
	if err != nil {
		return ChartsRoute{}, fmt.Errorf("the route for Navigraph Charts: %w", err)
	}

	return ChartsRoute{Text: text, Coded: isCoded}, nil
}

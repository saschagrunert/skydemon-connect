package webplan

import (
	"fmt"
	"regexp"

	"github.com/saschagrunert/skydemon-connect/internal/flightplan"
	"github.com/saschagrunert/skydemon-connect/internal/forms"
)

// chartsRoute answers chartsRoute.
func (p *Planner) chartsRoute(arg GroundArg) (ChartsRoute, error) {
	// The same in any air, as in skydemon.
	picked, err := p.pickOf(arg.Flight, arg.Picks, nil)
	if err != nil {
		return ChartsRoute{}, err
	}

	r := p.formRoute(picked)

	made, err := forms.Charts(r, p.chartsCodes(picked.Route, r))
	if err != nil {
		return ChartsRoute{}, fmt.Errorf("the route for Navigraph Charts: %w", err)
	}

	return ChartsRoute{Text: made.Text, URL: made.URL, App: made.App, Coded: made.Coded}, nil
}

// chartsCodes are planCodes' of r, which is from a pick of the route from, and
// with them the airfields on the way and the radio aids, which SimBrief's route
// has as positions: the pilot sees what Charts makes of it, and can take the
// point out there.
func (p *Planner) chartsCodes(from *planned, r *flightplan.Route) []string {
	codes := p.planCodes(from, r)
	if from.File.SimBrief != nil {
		return codes
	}

	for i := range r.Points {
		switch point := &from.Route.Points[i]; {
		case codes[i] != "":
		case r.Points[i].Aerodrome:
			codes[i] = p.codeOf(point, true)
		default:
			codes[i] = p.aidOf(point)
		}
	}

	return codes
}

// aidIdent matches a radio aid's ident, but not an NDB's of one letter, of which
// there are many.
var aidIdent = regexp.MustCompile(`^[A-Z]{2,3}$`)

// aidOf is the ident of a radio aid as the page shows it, "" for another point:
// one of SkyDemon's own files, or one the places read have as in service. Charts
// doesn't know a closed one, or knows another by its ident. Those of SimBrief's
// plans are planCodes' already, see fixAt.
func (p *Planner) aidOf(point *flightplan.Point) string {
	shown := p.pointOf(point)
	if shown.Kind != PointRadioAid || !aidIdent.MatchString(shown.ID) {
		return ""
	}

	if one := p.exported(point, pointKind(point)); one != nil && one.Ident == shown.ID {
		return shown.ID
	}

	known := p.places.at(point.Lat, point.Lon, PointRadioAid)
	if known != nil && known.Served && known.Code == shown.ID {
		return shown.ID
	}

	return ""
}

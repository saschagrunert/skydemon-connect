package routeserver

import (
	"fmt"
	"path/filepath"

	"github.com/saschagrunert/skydemon-connect/internal/fileio"
	"github.com/saschagrunert/skydemon-connect/internal/flightplan"
	"github.com/saschagrunert/skydemon-connect/internal/route"
	"github.com/saschagrunert/skydemon-connect/internal/webplan"
)

// PlannerLink is the address that opens the planner's page with the route
// handed out and the other flights of its trip, by its file, with the aircraft
// SkyDemon has beside it where the file only names that, and its title; or why
// there is none, as for OpenVATSIMRoute. The flight is all in the address,
// behind its #, which a browser sends no server.
func (s *Server) PlannerLink() (string, string, error) {
	newest, routes, path, err := s.newestFileRoutes()
	if err != nil {
		return "", "", err
	}

	r := s.withKept(newest)

	// As it is now: a save meanwhile is the pilot's newest.
	data, err := fileio.ReadFileAtMost(path, maxFile)
	if err != nil {
		return "", "", fmt.Errorf("%w: %s: %w", ErrUnreadable, filepath.Base(path), err)
	}

	link, err := webplan.LinkTo(webplan.File{Name: filepath.Base(path), Data: data},
		s.aircraftFileOf(&r.plan), r.RouteNumber, pointNames(s.fileRoutes(r, routes)))
	if err != nil {
		return "", "", fmt.Errorf("%s: %w", r.Title(), err)
	}

	return link, r.Title(), nil
}

// newestFileRoutes is formRoute's route handed out, without the names kept, and
// the routes and the path of its file.
func (s *Server) newestFileRoutes() (*loaded, []*loaded, string, error) {
	s.look()

	s.mu.Lock()
	defer s.mu.Unlock()

	r, err := s.newestLocked(0, "")

	return r, s.src.routes, s.src.read.path, err
}

// aircraftFileOf is SkyDemon's file of the aircraft that plan only names, nil
// for one that holds its own, or where there is none or it can't be read now:
// the planner then asks for it.
func (s *Server) aircraftFileOf(plan *flightplan.Route) *webplan.File {
	if plan.AircraftFile == "" {
		return nil
	}

	data, err := fileio.ReadFileAtMost(filepath.Join(s.aircraftDir, plan.AircraftFile), maxFile)
	if err != nil {
		return nil
	}

	return &webplan.File{Name: plan.AircraftFile, Data: data}
}

// pointNames are the names of the points of routes that the planner can't tell
// by itself: the pilot's user waypoints, and the points that go by the code of a
// fix or a radio aid, as it has the fixes of Germany alone, and looks for no
// radio aid at a point SkyDemon has as Unknown, as the app's import writes them.
// What SkyDemon has as a radio aid it names: told by a name, that would go by it
// to SimBrief too, which doesn't know each, see codeOf there.
func pointNames(routes []*route.Route) []webplan.NamedPoint {
	var out []webplan.NamedPoint

	for _, r := range routes {
		for i := range r.Points {
			p := &r.Points[i]
			one := webplan.NamedPoint{Lat: p.Lat, Lon: p.Lon}

			switch {
			case p.NameFrom == route.FromSkyDemon:
				one.Name, one.Kind, one.From = p.Name, webplan.PointUserWaypoint, webplan.NameOwn
			case p.Aerodrome, p.Is(route.TypeRadioAid), p.Code == "", p.Code != p.Ident:
				// The last is e.g. a reporting point, by its name, beside a fix.
				continue
			default:
				// As a SimBrief plan names its points.
				one.Ident, one.Kind, one.From = p.Code, webplan.PointWaypoint, webplan.NameSimBrief
			}

			out = append(out, one)
		}
	}

	return out
}

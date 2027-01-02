package routeserver

import (
	"fmt"
	"path/filepath"

	"github.com/saschagrunert/skydemon-connect/internal/fileio"
	"github.com/saschagrunert/skydemon-connect/internal/flightplan"
	"github.com/saschagrunert/skydemon-connect/internal/route"
	"github.com/saschagrunert/skydemon-connect/internal/userwaypoints"
	"github.com/saschagrunert/skydemon-connect/internal/webplan"
)

// PlannerLink is the address that opens the planner's page with the route
// handed out and the other flights of its trip, by its file, with the aircraft
// SkyDemon has beside it where the file only names that, and its title; or why
// there is none, as for OpenVATSIMRoute. The flight is all in the address,
// behind its #, which a browser sends no server.
func (s *Server) PlannerLink() (string, string, error) {
	newest, path, err := s.newestWithPath()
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
		s.aircraftFileOf(&r.plan), r.RouteNumber, ownWaypoints(r.Points))
	if err != nil {
		return "", "", fmt.Errorf("%s: %w", r.Title(), err)
	}

	return link, r.Title(), nil
}

// newestWithPath is formRoute's route handed out, without the names kept, and
// its file's path.
func (s *Server) newestWithPath() (*loaded, string, error) {
	s.look()

	s.mu.Lock()
	defer s.mu.Unlock()

	r, err := s.newestLocked(0, "")

	return r, s.src.read.path, err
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

// ownWaypoints are the pilot's user waypoints among points, by their names:
// the planner can't know these, and names the others itself.
func ownWaypoints(points []route.Point) []userwaypoints.Waypoint {
	var out []userwaypoints.Waypoint

	for _, p := range points {
		if p.NameFrom == route.FromSkyDemon {
			out = append(out, userwaypoints.Waypoint{Lat: p.Lat, Lon: p.Lon, Name: p.Name})
		}
	}

	return out
}

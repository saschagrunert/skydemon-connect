package routeserver

import (
	"fmt"
	"slices"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/position"
	"github.com/saschagrunert/skydemon-connect/internal/route"
)

// NoRouteYet is Status while no route was saved on this PC yet.
const NoRouteYet = "No SkyDemon route on this PC yet"

// Status is the tray's line of the route the plugins get, by its name as
// the MFD gives it, see routeLabel, e.g. "Route: EDDP-EDAC (route 2 of
// 3)", followed by what the route plugin that asks did with it, e.g.
// ", loaded", see trayToldLocked, or "Route not served: EDDP-EDAC" while
// Serve doesn't serve, e.g. as another program has its port; NoRouteYet,
// or why there is none, e.g. "No route: SkyDemon's Routes folder not
// found"; "" before the folder was first looked at, and while SkyDemon
// routes are off. It never waits, also not for the airports, see
// Config.KnownAirports: the tray asks as its menu opens, which mustn't
// wait on a slow folder. It tells what was looked up last, and has the
// folder looked at again in the background if that was more than cacheFor
// ago, for the next time.
func (s *Server) Status() string {
	if s.cfg.Off {
		return ""
	}

	s.mu.Lock()
	due := s.src.lookedAt.IsZero() || time.Since(s.src.lookedAt) >= s.cache
	s.mu.Unlock()

	if due && s.statusLook.CompareAndSwap(false, true) {
		go func() {
			defer s.statusLook.Store(false)

			s.look()
		}()
	}

	s.looks.mu.Lock()
	looked := s.looks.looked
	s.looks.mu.Unlock()

	s.mu.Lock()
	got := s.src.shown()
	did := s.trayToldLocked(got.route)
	s.mu.Unlock()

	switch {
	case got.route != nil && !s.serving.Load():
		return "Route not served: " + routeLabel(got.route, got.picked, s.knownAirports())
	case got.route != nil:
		return "Route: " + routeLabel(got.route, got.picked, s.knownAirports()) + did
	case !looked:
		return ""
	case got.reason != "":
		return "No route: " + got.reason
	}

	return NoRouteYet
}

// knownAirports are Config's KnownAirports now, else its Airports.
func (s *Server) knownAirports() []position.Airport {
	if s.cfg.KnownAirports != nil {
		return s.cfg.KnownAirports()
	}

	return s.airportsNow()
}

// airportsAt are the codes of the sim's airports among airports at
// points, found as routeLabel finds them, see route.Route.Airports: nil
// without airports.
func airportsAt(points []route.Point, airports []position.Airport) []string {
	if len(airports) == 0 {
		return nil
	}

	out := make([]string, len(points))

	for i := range points {
		p := &points[i]
		if !p.Aerodrome {
			continue
		}

		if a, ok := position.NearestAirport(airports, p.Lat, p.Lon, position.IsIdent); ok {
			out[i] = a.Ident
		}
	}

	return out
}

// alternatesAt are the codes of the sim's airports, among airports, at
// the aerodromes of points, those of the routes withheld, see
// loaded.alternate, each once, as airportsAt finds them: nil for none.
func alternatesAt(points []route.Point, airports []position.Airport) []string {
	var out []string

	for _, code := range airportsAt(points, airports) {
		if code != "" && !slices.Contains(out, code) {
			out = append(out, code)
		}
	}

	return out
}

// routeLabel is r's name as the MFD and the EFB app give it, DEP-DEST
// by the sim's airports at its first and last point where both are
// aerodromes the sim has, among airports, found as the plugin finds
// them, by a code of letters and digits only, see position.IsIdent, so
// that a heliport's DE-0123 next to an airport leaves the airport its
// match, else its file's name, and
// which of its file's routes it is, where that holds several, e.g.
// "EDDP-EDAC (route 2 of 3)", and that the pilot picked it, if picked,
// e.g. "EDDP-EDAC (route 2 of 3, picked by you)", see PickRoute.
func routeLabel(r *loaded, picked bool, airports []position.Airport) string {
	name := routeName(r, airports)

	pickedBy := ""
	if picked {
		pickedBy = ", picked by you"
	}

	if r.RouteCount > 1 {
		return fmt.Sprintf("%s (route %d of %d%s)", name, r.RouteNumber, r.RouteCount, pickedBy)
	}

	return name
}

// routeName is r's name of routeLabel, without which of its file's routes
// it is, e.g. "EDDP-EDAC", else its file's name.
func routeName(r *loaded, airports []position.Airport) string {
	if name := airportsName(r, airports); name != "" {
		return name
	}

	return r.Name
}

// airportsName is r's name by the sim's airports among airports at its
// first and last point, DEP-DEST, as routeLabel finds them, "" where
// either isn't an aerodrome the sim has.
func airportsName(r *loaded, airports []position.Airport) string {
	last := len(r.Points) - 1
	if last <= 0 || !r.Points[0].Aerodrome || !r.Points[last].Aerodrome {
		return ""
	}

	dep, okDep := position.NearestAirport(airports, r.Points[0].Lat, r.Points[0].Lon,
		position.IsIdent)
	dest, okDest := position.NearestAirport(airports, r.Points[last].Lat, r.Points[last].Lon,
		position.IsIdent)

	if !okDep || !okDest {
		return ""
	}

	return dep.Ident + "-" + dest.Ident
}

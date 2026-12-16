package routeserver

import (
	"github.com/saschagrunert/skydemon-connect/internal/position"
	"github.com/saschagrunert/skydemon-connect/internal/route"
)

// minFormRoutes is how many routes of a file the forms can be filled in
// with it takes for them to be offered, see FormRoutes: of one, it is the
// route handed out.
const minFormRoutes = 2

// FormRoutes are the routes of the newest file the forms can be filled
// in with, see OpenVATSIMRoute, by the sim's airports, for the tray's
// menu: nil for a file of one, besides those never served by themselves,
// SimBrief's alternate as imported, and while no route is served. served
// is the number of the route the plugins get. The revision goes back with
// the number picked, see RevisionParam. It never waits, as Status:
// it tells what was looked up last.
func (s *Server) FormRoutes() ([]route.FormRoute, int, string) {
	if s.cfg.Off {
		return nil, 0, ""
	}

	s.mu.Lock()
	got := s.src.shown()
	s.mu.Unlock()

	if got.route == nil {
		return nil, 0, ""
	}

	return formRoutesOf(got.routes, s.knownAirports()), got.route.RouteNumber, got.revision
}

// formRoutesOf are the routes of routes, a file's, the forms can be
// filled in with, named by the sim's airports among airports at their
// ends, see airportsName: those not withheld, nil for fewer than two.
// Those numbered beyond MaxRoute, which RouteParam can't name, are left
// out: so a file of thousands of routes still answers within MaxProven,
// each name being of two of the sim's codes of position.MaxIdent at most.
func formRoutesOf(routes []*loaded, airports []position.Airport) []route.FormRoute {
	var out []route.FormRoute

	for _, r := range routes {
		if r.RouteNumber > MaxRoute {
			break
		}

		if !r.withheld {
			out = append(
				out,
				route.FormRoute{Number: r.RouteNumber, Name: airportsName(r, airports)},
			)
		}
	}

	if len(out) < minFormRoutes {
		return nil
	}

	return out
}

package routeserver

import (
	"math"
	"net/http"
	"net/url"
	"strconv"

	"github.com/saschagrunert/skydemon-connect/internal/balance"
	"github.com/saschagrunert/skydemon-connect/internal/simbrief"
	"github.com/saschagrunert/skydemon-connect/internal/webplan"
)

// BalancePath is where the EFB app asks, with a GET, for the balance of a
// route as planned: by its ID, RouteParam, and the elevations of its
// departure and its destination in the sim, FromParam and DestParam, in feet,
// 0 without. The answer is balance.Answer's JSON. Only a request of the sim's
// origin is answered, else 403: it tells who is aboard; one whose elevations
// are no numbers is 400, and one of a route that is gone 409, see askedRoute.
const (
	BalancePath = "/balance"
	RouteParam  = "route"
	FromParam   = "from"
	DestParam   = "to"
)

// maxElevationFt is far above any airfield, or below any.
const maxElevationFt = 100000

// seating is who sits where in a route of the import's file, see tellSeated.
type seating struct {
	// plan is the SimBrief plan that says so, nil where the pilot does.
	plan *simbrief.Plan
	// unknown is whether nobody does.
	unknown bool
}

// serveBalance answers a request of BalancePath, see there.
func (s *Server) serveBalance(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")

	if r.Method != http.MethodGet {
		w.Header().Set("Allow", http.MethodGet)
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)

		return
	}

	if !s.allowOrigin(w, r.Header.Get("Origin"), simOnly, proofExposed) {
		http.Error(w, "forbidden", http.StatusForbidden)

		return
	}

	if s.cfg.Off {
		s.refuseOff(w, r)

		return
	}

	query := r.URL.Query()
	from, fromOK := elevationOf(query, FromParam)
	dest, destOK := elevationOf(query, DestParam)

	if !fromOK || !destOK {
		http.Error(w, "no elevation", http.StatusBadRequest)

		return
	}

	asked := s.askedRoute(query.Get(RouteParam))
	if asked == nil {
		http.Error(w, ErrRouteGone.Error(), http.StatusConflict)

		return
	}

	// Of SimBrief's people and baggage without a word on where they are,
	// nothing: those there was no seat for sit on another's.
	answer := &balance.Answer{}
	if !asked.seated.unknown {
		answer = webplan.BalanceOf(&asked.plan, asked.seated.plan, from, dest)
	}

	s.sendJSON(w, http.StatusOK, answer, "balance: send")
}

// elevationOf is the elevation of the name in query, in whole feet, 0
// without, and whether it is one.
func elevationOf(query url.Values, name string) (int, bool) {
	if !query.Has(name) {
		return 0, true
	}

	ft, err := strconv.ParseFloat(query.Get(name), 64)
	if err != nil || !(math.Abs(ft) <= maxElevationFt) {
		return 0, false
	}

	return int(math.Round(ft)), true
}

// tellSeated has routes, those of the import's file at path, tell who sits
// where in them, see Config.SimBriefSeated.
func (s *Server) tellSeated(routes []*loaded, path string) {
	if s.cfg.SimBriefSeated == nil {
		for _, r := range routes {
			r.seated.unknown = true
		}

		return
	}

	seated := s.cfg.SimBriefSeated(path)

	for _, r := range routes {
		plan, ok := seated(&r.plan)
		r.seated = seating{plan: plan, unknown: !ok}
	}
}

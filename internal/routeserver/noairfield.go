package routeserver

import (
	"context"
	"fmt"
	"math"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/position"
	"github.com/saschagrunert/skydemon-connect/internal/route"
)

// savedFor is how long after its save WatchAirfields tells of a route: also
// as the app starts, with MSFS after the planning, but not of another day's,
// nor as MSFS closes after the flight.
const savedFor = time.Hour

// noneM is how far from an end all the sim's airports are for none there:
// twice the distance all else takes its airport for SkyDemon's by. One just
// beyond that distance may be the same airfield, which would be told as
// missing and as the nearest at once.
const noneM = 2 * position.AerodromeMatchM

// end is the start, the destination or an alternate of a route, an
// aerodrome in SkyDemon, with the sim's nearest airport, however far, and,
// where that is no match, the nearest whose code no plan takes, e.g. DE-0123.
type end struct {
	name              string
	at                *route.Point
	airport, dashed   position.Airport
	airportM, dashedM float64
}

// none reports whether the sim has nothing at e, within noneM. A code such
// as DE-0123 there may be a heliport's or a small airfield's, the sim's list
// doesn't tell: that is only logged, see near, better untold than told wrong.
func (e *end) none() bool { return min(e.airportM, e.dashedM) > noneM }

// endsOf are the ends of routes, of a file, each place once: not the points
// between. Nil unless airports are the whole world's: MSFS gives part of
// them in its main menu.
func endsOf(routes []*loaded, airports []position.Airport) []end {
	if !position.IsWholeWorld(airports) {
		return nil
	}

	var ends []end

	add := func(r *loaded, name string, p *route.Point) {
		if !p.Aerodrome || slices.ContainsFunc(ends, func(e end) bool {
			return e.at.Lat == p.Lat && e.at.Lon == p.Lon
		}) {
			return
		}

		if r.RouteCount > 1 {
			name += fmt.Sprintf(" of route %d", r.RouteNumber)
		}

		found := end{name: name, at: p, dashedM: math.Inf(1)}
		found.airport, found.airportM = nearest(airports, p, position.IsIdent)

		if found.airportM > position.AerodromeMatchM {
			found.dashed, found.dashedM = nearest(airports, p,
				func(ident string) bool { return !position.IsIdent(ident) })
		}

		ends = append(ends, found)
	}

	for _, r := range routes {
		add(r, "the start", &r.Points[0])
		add(r, "the destination", &r.Points[len(r.Points)-1])

		for i := range r.plan.Alternates {
			add(r, "an alternate", &r.plan.Alternates[i])
		}
	}

	return ends
}

// nearest is the airport nearest to p whose code takes, and how far it is,
// in metres.
func nearest(
	airports []position.Airport, p *route.Point, takes func(ident string) bool,
) (position.Airport, float64) {
	best, bestM := position.Airport{}, math.Inf(1)

	for _, a := range airports {
		// Far ones go without the trigonometry.
		if position.LatDistanceM(p.Lat, a.Lat) < bestM && takes(a.Ident) {
			if m := position.DistanceM(p.Lat, p.Lon, a.Lat, a.Lon); m < bestM {
				best, bestM = a, m
			}
		}
	}

	return best, bestM
}

// noAirfieldText tells the pilot of those of ends the sim has nothing at,
// see route.Route.NoAirfield, "" for none.
func noAirfieldText(ends []end) string {
	var parts []string

	for i := range ends {
		if ends[i].none() {
			parts = append(parts, fmt.Sprintf("no airfield at %s, the nearest is %s, %s",
				ends[i].name, ends[i].airport.Ident, milesText(ends[i].airportM)))
		}
	}

	if len(parts) == 0 {
		return ""
	}

	return "MSFS has " + strings.Join(parts, "; ")
}

// near is what the sim has near each of ends, for the log.
func near(ends []end) string {
	parts := make([]string, len(ends))

	for i, e := range ends {
		parts[i] = fmt.Sprintf("%s (%.4f, %.4f): %s %s", e.name, e.at.Lat, e.at.Lon,
			e.airport.Ident, position.DistanceText(e.airportM))
		if e.dashed.Ident != "" {
			parts[i] += " and " + e.dashed.Ident + " " + position.DistanceText(e.dashedM)
		}
	}

	return strings.Join(parts, ", ")
}

// untold are the keys of those of ends, of the file at path, the sim has
// nothing at that told lacked: it has them now.
func untold(told *sync.Map, path string, ends []end) []string {
	var keys []string

	for i := range ends {
		if !ends[i].none() {
			continue
		}

		key := fmt.Sprint(path, ends[i].at.Lat, ends[i].at.Lon)
		if _, was := told.LoadOrStore(key, true); !was {
			keys = append(keys, key)
		}
	}

	return keys
}

// milesText is m, in metres, in nautical miles, to a tenth below 10.
func milesText(m float64) string {
	const whole = 9.95

	nm := m / position.MetersPerNM
	if nm < whole {
		return fmt.Sprintf("%.1f NM", nm)
	}

	return fmt.Sprintf("%.0f NM", nm)
}

// WatchAirfields calls tell with where the sim has no airport at an end of
// the routes just saved, see noAirfieldText, once for each place of a file,
// looking every interval until ctx is done, also before MSFS runs, by the
// airports kept. A newer text replaces the one before. Stale, only asked
// while text isn't shown yet, reports whether there is another to tell by
// now, or none: then the places text was the first to name count as not told.
func (s *Server) WatchAirfields(
	ctx context.Context,
	every time.Duration,
	tell func(text string, stale func() bool),
) {
	lookEvery(ctx, every, s.airfieldLooks(tell))
}

// lookEvery calls look now and every interval until ctx is done.
func lookEvery(ctx context.Context, every time.Duration, look func()) {
	tick := time.NewTicker(every)
	defer tick.Stop()

	for {
		look()

		select {
		case <-ctx.Done():
			return
		case <-tick.C:
		}
	}
}

// airfieldLooks is what WatchAirfields looks with. It logs what the sim has
// near each end as that changes: how far its airports are from SkyDemon's
// aerodromes, and the codes no plan takes there.
func (s *Server) airfieldLooks(tell func(text string, stale func() bool)) func() {
	var (
		logged string
		// The ends told of, see untold.
		told sync.Map
	)

	return func() {
		s.look()

		airports := s.knownAirports()
		ends, path, text := s.newestEnds(airports)

		if line := near(ends); line != "" && line != logged {
			logged = line
			s.log.Printf("route: %s: of MSFS's %d airports nearest to %s", filepath.Base(path),
				len(airports), line)
		}

		if text == "" {
			return
		}

		news := untold(&told, path, ends)
		if len(news) == 0 {
			return
		}

		tell(text, func() bool {
			_, _, now := s.newestEnds(s.knownAirports())
			if now == text {
				return false
			}

			for _, key := range news {
				told.Delete(key)
			}

			return true
		})
	}
}

// newestEnds are the ends of the newest file's routes, as read last, the
// file's path, and what to tell of them, see noAirfieldText: nothing of one
// saved too long ago, see savedFor.
func (s *Server) newestEnds(airports []position.Airport) ([]end, string, string) {
	s.mu.Lock()
	routes, path := s.src.routes, s.src.read.path
	s.mu.Unlock()

	if len(routes) == 0 {
		return nil, "", ""
	}

	ends := endsOf(routes, airports)
	if s.now().Sub(time.UnixMilli(routes[0].SavedAt)) >= savedFor {
		return ends, path, ""
	}

	return ends, path, noAirfieldText(ends)
}

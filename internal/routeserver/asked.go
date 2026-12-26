package routeserver

import (
	"errors"
	"slices"
)

// maxAsked is of how many routes asked for the aircraft is kept, see
// askedRoute: the one flown, and those looked at on the ground before.
const maxAsked = 8

// ErrRouteGone is why nothing is answered of a route neither served nor asked
// for before, see askedRoute, e.g. as SkyDemonConnect was started again since,
// or as another was just saved.
var ErrRouteGone = errors.New("another route is served by now")

// askedRoute is the route of id, if it is the one served, or was as it was
// asked for before: the EFB app goes on asking for the one flown once the
// pilot saved the next. nil without.
func (s *Server) askedRoute(id string) *loaded {
	served := s.cachedRoute().route
	same := func(r *loaded) bool { return r.ID == id }

	s.mu.Lock()
	defer s.mu.Unlock()

	if served == nil || !same(served) {
		if i := slices.IndexFunc(s.asked, same); i >= 0 {
			return s.asked[i]
		}

		return nil
	}

	s.asked = append(slices.DeleteFunc(s.asked, same), served)
	if len(s.asked) > maxAsked {
		s.asked = slices.Delete(s.asked, 0, len(s.asked)-maxAsked)
	}

	return served
}

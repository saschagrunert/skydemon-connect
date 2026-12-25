package routeserver

import (
	"context"
	"fmt"
	"path/filepath"
	"strings"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/route"
)

// savedOverText tells the pilot of the route SkyDemon saved over their
// SimBrief plan, by both their names, see route.Route.SavedOver.
const savedOverText = "SkyDemon saved %s over your SimBrief plan %s. Close it in SkyDemon, " +
	"then import again."

// tellOver has routes, those of the import's file at path, tell that they
// are of before the import, see Config.SimBriefOver, by the first's name,
// where nameByEnds knew it.
func (s *Server) tellOver(routes []*loaded, path string) {
	if s.cfg.SimBriefOver == nil || len(routes) == 0 {
		return
	}

	plan := s.cfg.SimBriefOver(path)
	if plan == "" {
		return
	}

	name := routes[0].Name
	if name == strings.TrimSuffix(filepath.Base(path), filepath.Ext(path)) {
		name = "an older route"
	}

	for _, r := range routes {
		r.over, r.SavedOver = plan, fmt.Sprintf(savedOverText, name, plan)
	}
}

// tellPlanned has the first of routes, those of the import's file at path,
// that is the plan's flight tell the SID and the STAR SimBrief planned, see
// Config.SimBriefPlanned: none of a file saved over the plan, see tellOver.
func (s *Server) tellPlanned(routes []*loaded, path string) {
	if s.cfg.SimBriefPlanned == nil {
		return
	}

	planned := s.cfg.SimBriefPlanned(path)

	for _, r := range routes {
		if r.over != "" {
			return
		}

		if p := planned(&r.plan); p.SID != "" || p.STAR != "" {
			procedures := route.Procedures(p)
			r.Procedures = &procedures

			return
		}
	}
}

// WatchSavedOver calls tell once SkyDemon saved a route of before over a
// SimBrief plan imported, see savedOverText, looking every interval until
// ctx is done: once, also while the file can't be read meanwhile, until the
// plan is back or another route is the newest, which stale, only asked while
// text isn't shown yet, reports too. The next run of the app tells it anew,
// if saved just before, see savedFor.
func (s *Server) WatchSavedOver(
	ctx context.Context,
	every time.Duration,
	tell func(text string, stale func() bool),
) {
	lookEvery(ctx, every, s.overLooks(tell))
}

// overLooks is what WatchSavedOver looks with. The log has it too, also of
// a route saved too long ago to tell, see savedFor.
func (s *Server) overLooks(tell func(text string, stale func() bool)) func() {
	// The plans told of and logged last, "" for none since.
	var told, logged string

	return func() {
		s.look()

		r, ok := s.savedOver()

		switch {
		case !ok:
			return
		case r == nil:
			told, logged = "", ""

			return
		}

		plan := r.over
		if plan != logged {
			logged = plan

			s.log.Printf("route: %s", r.SavedOver)
		}

		if plan != told && s.now().Sub(time.UnixMilli(r.SavedAt)) < savedFor {
			told = plan

			tell(r.SavedOver, func() bool {
				now, ok := s.savedOver()

				return ok && (now == nil || now.over != plan)
			})
		}
	}
}

// savedOver is the first route of the newest file, as read last, where it
// is one saved over a SimBrief plan, else nil: ok is false while the file
// can't be read, e.g. as SkyDemon is still writing it, or none is there.
func (s *Server) savedOver() (*loaded, bool) {
	s.mu.Lock()
	defer s.mu.Unlock()

	switch {
	case len(s.src.routes) == 0:
		return nil, false
	case s.src.routes[0].over == "":
		return nil, true
	}

	return s.src.routes[0], true
}

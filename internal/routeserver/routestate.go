package routeserver

import (
	"time"
)

// RouteStateParam is what the route plugin did with the newest route it
// has, one of RouteStates, in its requests for the route, RouteOfParam
// that route's ID, and RouteTextParam what the MFD said of it, without
// what to do, "" for none: at most MaxRouteText bytes are taken, on a
// line. The EFB app's page and the tray show it, see
// route.Route.RouteState and Status, while the plugin asks and for that
// route only, and the log as it changes. RouteChosenParam is "1" where
// the pilot had the plugin load that route, see route.Route.RouteChosen.
// An older plugin sends none.
const (
	RouteStateParam  = "routeState"
	RouteOfParam     = "routeOf"
	RouteTextParam   = "routeText"
	RouteChosenParam = "routeChosen"
	MaxRouteText     = 600
)

// The states of RouteStateParam: loaded; asked, LOAD or KEEP not
// answered yet; busy, not asked yet, as the avionics ask a question of
// their own; unasked, not asked, as the question can't be shown,
// RouteTextParam saying why; kept, answered with KEEP, or the question
// closed where that is KEEP; closed, the question closed without an
// answer, so that a turnaround at its start loads it by itself; old, saved
// before the flight, away from its start, not loaded; none, no route for
// the flight; emptied, loaded, but the avionics emptied their flight plan
// as their power went off, away from its start or flown; tooMany, of too
// many points for the avionics; failed, not loaded, RouteTextParam saying
// why.
const (
	routeLoaded  = "loaded"
	routeAsked   = "asked"
	routeBusy    = "busy"
	routeUnasked = "unasked"
	routeKept    = "kept"
	routeClosed  = "closed"
	routeOld     = "old"
	routeNone    = "none"
	routeEmptied = "emptied"
	routeTooMany = "tooMany"
	routeFailed  = "failed"
)

// RouteStates are the states of RouteStateParam, each as the log says it:
// any other is taken as none sent.
func RouteStates() map[string]string {
	return map[string]string{
		routeLoaded:  "loaded",
		routeAsked:   "asks LOAD or KEEP",
		routeBusy:    "asks once its own question is closed",
		routeUnasked: "not loaded, LOAD or KEEP not asked",
		routeKept:    "not loaded, answered with KEEP or the question closed",
		routeClosed:  "not loaded, the question closed",
		routeOld:     "not loaded, saved before the flight",
		routeNone:    "no route for this flight",
		routeEmptied: "no longer loaded, the avionics emptied their flight plan as their power went off",
		routeTooMany: "not loaded, too many points",
		routeFailed:  "not loaded",
	}
}

// routeTold is what a route plugin did with the route of ID id, see
// RouteStateParam: the zero one for nothing told.
type routeTold struct {
	id, state, text string
	chosen          bool
}

// routeToldOf is what a route plugin's request says, by its RouteOfParam,
// RouteStateParam, RouteTextParam and RouteChosenParam: nothing for a
// state not known, as any MSFS package can send the request.
func routeToldOf(id, state, text, chosen string) routeTold {
	if _, ok := RouteStates()[state]; !ok || id == "" {
		return routeTold{}
	}

	return routeTold{
		id: id, state: state, text: lineOf(text, MaxRouteText), chosen: chosen == "1",
	}
}

// of is what t tells of the route r, nothing for another's or nil.
func (t routeTold) of(r *loaded) routeTold {
	if r == nil || t.id != r.ID {
		return routeTold{}
	}

	return t
}

// tray is what the tray's line of the route says of t after its name: ""
// for nothing to say, as of one failed, which the EFB app may have sent
// since, and one that is none for the flight, which may be the one flown.
func (t routeTold) tray() string {
	switch t.state {
	case routeLoaded:
		return ", loaded"
	case routeAsked:
		return ", asks LOAD or KEEP"
	case routeBusy, routeUnasked, routeKept, routeClosed, routeOld, routeEmptied, routeTooMany:
		return ", not loaded"
	}

	return ""
}

// trayToldLocked is what the tray's line of the route r says after its
// name of what the route plugin did with it, see tray, while that asks,
// for G1000Fresh: "" for one it says it failed to load, see FailedParam,
// also as its avionics can't ask about it, as the EFB app may have sent
// it since. Call it with s.mu held.
func (s *Server) trayToldLocked(r *loaded) string {
	if time.Since(s.avionicsAt) >= G1000Fresh || r != nil && r.ID == s.failed {
		return ""
	}

	return s.toldRoute.of(r).tray()
}

// logRouteToldLocked logs what the route plugin of client did with a
// route, told, as it changes, see logOnce.changed: not one failed or of
// too many points, which failed logs, see avionicsAskedLocked. Call it
// with s.mu held.
func (s *Server) logRouteToldLocked(
	client string,
	told routeTold,
	failed loadFailure,
	now time.Time,
) {
	key := ""
	if told.id != "" && told.id != failed.id && told.id != failed.tooMany {
		key = told.id + "\n" + told.state + "\n" + told.text
	}

	logIt, until := s.once.changed(&s.once.pluginRoute, key, now)
	if logIt {
		text := RouteStates()[told.state]
		if told.text != "" {
			text += ": " + told.text
		}

		s.log.Printf("route: %s on %s", client, s.routeByIDLocked(told.id, text))
	}

	s.logCapped("what "+client+" did with the route", maxSetupStates, until)
}

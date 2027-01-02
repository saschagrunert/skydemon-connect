package main

import (
	"github.com/saschagrunert/skydemon-connect/internal/efbwindow"
	"github.com/saschagrunert/skydemon-connect/internal/prose"
	"github.com/saschagrunert/skydemon-connect/internal/webplan"
)

// Texts of Open in the planner.
const (
	noPlannerText   = "No route for the planner: "
	plannerPortText = "Another program uses the port " + efbwindow.Host + ", which hands the " +
		"route to the planner. Quit that program, wait half a minute and try again."
	plannerBadText    = "The route can't be handed to the planner. See Open log in the tray menu."
	plannerNotYetText = "The planner can't be opened yet; try again in a moment."
	plannerLongText   = noPlannerText + "the file is too large. Open it in the planner yourself: " +
		webplan.PageURL
	plannerNoBrowser = "Couldn't open the planner in the browser. It is at " + webplan.PageURL
)

// maxPlannerLink is the longest address handed to the planner, far beyond a
// trip's few thousand characters: a browser takes an answer's headers of some
// 256 KB at most.
const maxPlannerLink = 128 << 10

// plannerForTray is openPlanner for the tray, in the background, nil when off,
// with -no-route.
func (link *serverLink) plannerForTray(off bool) func(func(string, bool)) {
	if off {
		return nil
	}

	return func(report func(string, bool)) { link.work.Run(link.openPlanner, report) }
}

// openPlanner opens the planner's page with the route handed out, and returns
// what to tell when it didn't, and whether that is an error. The browser gets
// it by an address of this PC, see efbwindow.Window.LeadTo: the whole one is
// longer than Windows hands on.
func (link *serverLink) openPlanner() (string, bool) {
	srv, text, isErr := link.ready(noPlannerText)
	if srv == nil {
		return text, isErr
	}

	address, title, err := srv.PlannerLink()
	if err != nil {
		link.log.Printf("route: %s%v", noPlannerText, err)

		return noPlannerText + prose.FullStop(err), true
	}

	if len(address) > maxPlannerLink {
		link.log.Printf("route: %q not opened in the planner: an address of %d characters",
			title, len(address))

		return plannerLongText, true
	}

	if link.window == nil {
		return plannerBadText, true
	}

	switch link.window.unserved() {
	case "":
	case windowNotYetText:
		return plannerNotYetText, false
	case windowPortText:
		return plannerPortText, true
	default:
		return plannerBadText, true
	}

	err = link.open(link.window.LeadTo(address))
	if err != nil {
		link.log.Printf("route: open the planner: %v", err)

		return plannerNoBrowser, true
	}

	link.log.Printf("route: %q opened in the planner", title)

	return "", false
}

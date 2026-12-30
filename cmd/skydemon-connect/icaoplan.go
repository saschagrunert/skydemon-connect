package main

import (
	"fmt"
	"strings"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/forms"
	"github.com/saschagrunert/skydemon-connect/internal/prose"
)

// Texts of Copy ICAO flight plan.
const (
	noICAOPlanText  = "No ICAO flight plan: "
	icaoCopiedText  = "Copied the ICAO flight plan of %s, %s to %s, off blocks at %s."
	icaoPasteText   = " Paste it on your network's site, check it and file it there."
	icaoMissingText = " SkyDemon doesn't tell the %s: correct what stands in for it there."
	icaoLeftOutText = " It holds neither the persons on board nor the endurance%s: " +
		"type them in there."
	icaoCopyFailedText = "Couldn't copy the ICAO flight plan: "
)

// copyForTray is copyICAOPlan for the tray, nil when off, with -no-route.
func (link *serverLink) copyForTray(off bool) func(int, string, func(string, bool)) {
	if off {
		return nil
	}

	return func(route int, revision string, report func(string, bool)) {
		link.work.Run(func() (string, bool) { return link.copyICAOPlan(route, revision) }, report)
	}
}

// copyICAOPlan copies the ICAO flight plan of the route of the newest file
// numbered route, 0 for the route handed out, to the clipboard, and
// returns what to tell, also once copied, and whether it is an error.
func (link *serverLink) copyICAOPlan(route int, revision string) (string, bool) {
	srv, text, isErr := link.ready(noICAOPlanText)
	if srv == nil {
		return text, isErr
	}

	plan, err := srv.ICAOPlan(route, revision)
	if err != nil {
		link.log.Printf("route: %s%v", noICAOPlanText, err)

		return noICAOPlanText + prose.FullStop(err), true
	}

	// Lines end as Windows' programs paste them.
	err = link.copyText(strings.ReplaceAll(plan.Message(), "\n", "\r\n"))
	if err != nil {
		link.log.Printf("route: %s%v", icaoCopyFailedText, err)

		return icaoCopyFailedText + prose.FullStop(err), true
	}

	link.log.Printf("route: ICAO flight plan copied, %s to %s", plan.Departure, plan.Destination)

	return icaoCopied(plan), false
}

// icaoCopied tells that plan was copied, and what the pilot has to correct
// or add where they paste it.
func icaoCopied(plan *forms.Plan) string {
	text := fmt.Sprintf(icaoCopiedText, plan.Callsign, plan.Departure, plan.Destination,
		plan.OffBlock.Format("15:04Z")) + icaoPasteText

	if missing := plan.Missing(); len(missing) > 0 {
		text += fmt.Sprintf(icaoMissingText, prose.Listed(missing))
	}

	endurance := ""
	if plan.Endurance > 0 {
		// Whole minutes, and more than a day for a tiny burn, see
		// forms.InHours.
		endurance = fmt.Sprintf(" (%02d:%02d)", plan.Endurance/time.Hour,
			plan.Endurance%time.Hour/time.Minute)
	}

	return text + fmt.Sprintf(icaoLeftOutText, endurance)
}

package main

import (
	"fmt"
	"os"
	"path/filepath"
	"slices"
	"strings"

	"github.com/saschagrunert/skydemon-connect/internal/fileio"
	"github.com/saschagrunert/skydemon-connect/internal/pln"
	"github.com/saschagrunert/skydemon-connect/internal/win"
)

// Texts of Save route for MSFS.
const (
	noMSFSPlanText = "No flight plan for MSFS: "
	msfsSavedText  = "Saved %s in %s: load it in MSFS's World Map."
	msfsFailedText = "Couldn't save the flight plan for MSFS: "
	// msfsNoAirportsText follows msfsSavedText while the sim's airports
	// aren't known, and an aerodrome is a user waypoint for it.
	msfsNoAirportsText = " Its aerodromes are user waypoints until MSFS gives its airports: " +
		"start a flight in MSFS once, then click Save route for MSFS again."
)

// msfsPlansDir is where Save route for MSFS saves the flight plans:
// SkyDemonConnect\Flight plans in the Documents folder, of
// SkyDemonConnect's own, rather than among SkyDemon's routes or the
// sim's files, and found at once in the World Map's dialog, which opens
// files anywhere.
func msfsPlansDir() (string, error) {
	docs, err := documentsDir()
	if err != nil {
		return "", err
	}

	return filepath.Join(docs, "SkyDemonConnect", "Flight plans"), nil
}

// planForTray is saveMSFSPlan for the tray, into the folder dir says, nil
// when off, with -no-route: what it tells goes to report, or, once saved,
// to saved, with the folder, which the tray offers to open.
func (link *serverLink) planForTray(
	dir func() (string, error),
	off bool,
) func(func(string, bool), func(string, string)) {
	if off {
		return nil
	}

	return func(report func(string, bool), saved func(string, string)) {
		link.work.run(func() (string, bool) {
			text, folder, isErr := link.saveMSFSPlan(dir)
			if folder != "" {
				saved(text, folder)

				return "", false
			}

			return text, isErr
		}, report)
	}
}

// saveMSFSPlan saves the newest route as a flight plan for MSFS into the
// folder dir says, made if needed, see pln.Save, and returns what to tell,
// also when saved, with the folder then, and whether it is an error:
// saved without the sim's airports, that its aerodromes are user
// waypoints until they came.
func (link *serverLink) saveMSFSPlan(dir func() (string, error)) (string, string, bool) {
	srv, text, isErr := link.ready(noMSFSPlanText)
	if srv == nil {
		return text, "", isErr
	}

	plan, err := srv.MSFSPlan()
	if err != nil {
		link.log.Printf("route: flight plan for MSFS: %v", err)

		return noMSFSPlanText + win.FullStop(err), "", true
	}

	folder, err := dir()
	if err == nil {
		err = os.MkdirAll(folder, fileio.DirMode)
	}

	name := ""
	if err == nil {
		name, err = pln.Save(folder, pln.FileBase(plan.Name), plan.Data)
	}

	if err != nil {
		link.log.Printf("route: flight plan for MSFS: %v", err)

		return msfsFailedText + win.FullStop(err) + blockedText(err, folder, link.docs), "", true
	}

	link.log.Printf("route: %q for MSFS as %s, %s", plan.Name, filepath.Join(folder, name),
		waypointsText(plan.Waypoints))

	text = fmt.Sprintf(msfsSavedText, name, folder)
	if !plan.AirportsKnown && slices.ContainsFunc(plan.Waypoints, func(wp pln.Waypoint) bool {
		return wp.Aerodrome && !wp.Airport
	}) {
		text += msfsNoAirportsText
	}

	return text, folder, false
}

// waypointsText says which of wps are the sim's airports and which user
// waypoints, for the log.
func waypointsText(wps []pln.Waypoint) string {
	var airports, users []string

	for _, wp := range wps {
		if wp.Airport {
			airports = append(airports, wp.ID)
		} else {
			users = append(users, wp.ID)
		}
	}

	return "airports " + listText(airports) + ", user waypoints " + listText(users)
}

// listText is ids joined, "none" for none.
func listText(ids []string) string {
	if len(ids) == 0 {
		return "none"
	}

	return strings.Join(ids, " ")
}

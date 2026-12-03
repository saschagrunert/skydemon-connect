package flightplan_test

import (
	"path/filepath"
	"testing"

	"github.com/saschagrunert/skydemon-connect/internal/flightplan"
)

// SkyDemon's folders of aircraft and user waypoints are beside its Routes
// folder, also for a folder below it, else beside the folder given.
func TestBesideRoutes(t *testing.T) {
	t.Parallel()

	skyDemon := filepath.Join(string(filepath.Separator)+"docs", "SkyDemon")

	for _, tc := range []struct{ dir, aircraft, waypoints string }{
		{
			filepath.Join(skyDemon, "Routes"),
			filepath.Join(skyDemon, "Aircraft"), filepath.Join(skyDemon, "Waypoints"),
		},
		{
			filepath.Join(skyDemon, "routes", "Trips") + string(filepath.Separator),
			filepath.Join(skyDemon, "Aircraft"), filepath.Join(skyDemon, "Waypoints"),
		},
		{
			filepath.Join(skyDemon, "Plans"),
			filepath.Join(skyDemon, "Aircraft"), filepath.Join(skyDemon, "Waypoints"),
		},
	} {
		if got := flightplan.AircraftFolder(tc.dir); got != tc.aircraft {
			t.Errorf("aircraft of %s: %s, want %s", tc.dir, got, tc.aircraft)
		}

		if got := flightplan.WaypointsFolder(tc.dir); got != tc.waypoints {
			t.Errorf("waypoints of %s: %s, want %s", tc.dir, got, tc.waypoints)
		}
	}
}

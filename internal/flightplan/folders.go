package flightplan

import (
	"path/filepath"
	"strings"
)

// AircraftFolder is SkyDemon's folder of aircraft for its routes in dir:
// Aircraft beside Routes, the nearest folder of that name dir is in, else
// beside dir.
func AircraftFolder(dir string) string { return besideRoutes(dir, "Aircraft") }

// WaypointsFolder is SkyDemon's folder of the pilot's user waypoints for
// its routes in dir, as AircraftFolder: Waypoints beside Routes, the
// nearest folder of that name dir is in, else beside dir.
func WaypointsFolder(dir string) string { return besideRoutes(dir, "Waypoints") }

// besideRoutes is SkyDemon's folder name beside its Routes folder, the
// nearest folder of that name dir is in, else beside dir.
func besideRoutes(dir, name string) string {
	for d := filepath.Clean(dir); ; {
		if strings.EqualFold(filepath.Base(d), "Routes") {
			return filepath.Join(filepath.Dir(d), name)
		}

		up := filepath.Dir(d)
		if up == d {
			return filepath.Join(filepath.Dir(filepath.Clean(dir)), name)
		}

		d = up
	}
}

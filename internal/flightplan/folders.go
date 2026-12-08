package flightplan

import (
	"io/fs"
	"os"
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

// RouteExt is the extension of SkyDemon's routes, whatever its case.
const RouteExt = ".flightplan"

// routeDepth is how deep below SkyDemon's Routes folder routes are looked
// for: its route folders, and folders in them.
const routeDepth = 3

// WalkRoutes calls route with the path and the info of each route, a file
// of RouteExt, in dir or the folders below it, routeDepth deep, as
// SkyDemon's Routes folder holds them, and returns the paths below dir
// that couldn't be listed, skipped. dir may be a link, or on Windows a
// junction; links to folders below it aren't followed. A file of a folder
// OneDrive syncs counts, a reparse point, which Go reports as irregular,
// as does a link to one, by its file's info, but not one to a folder.
// Only the folder entries are read, never the files, so that none
// OneDrive keeps in the cloud is downloaded. dir that can't be listed is
// the error.
func WalkRoutes(dir string, route func(path string, info fs.FileInfo)) ([]string, error) {
	var skipped []string

	root := walkRoot(dir)

	// Links to folders below root aren't followed: WalkDir doesn't.
	err := filepath.WalkDir(root, func(path string, entry fs.DirEntry, err error) error {
		if err != nil {
			if path != root {
				skipped = append(skipped, path)
			}

			return walkError(root, path, err)
		}

		switch {
		case entry.IsDir():
			return tooDeep(root, path)
		case !strings.EqualFold(filepath.Ext(path), RouteExt):
			return nil
		}

		info, err := entry.Info()
		if err == nil && info.Mode()&fs.ModeSymlink != 0 {
			// The info of the link's file, not of the link: Stat reads
			// only the file's folder entry.
			info, err = os.Stat(path)
		}

		if err == nil && !info.IsDir() {
			// Else gone since the listing, a broken link or one to a
			// folder.
			route(path, info)
		}

		return nil
	})
	// Not wrapped: the callers say which folder it is.
	return skipped, err //nolint:wrapcheck // the callers wrap it
}

// walkRoot is dir as WalkRoutes walks it, ending in a separator: WalkDir
// takes its root by Lstat, so that a Routes folder that is a link, or on
// Windows a junction, would be no folder, but Lstat follows a path that
// ends in one, on Windows as on POSIX. filepath.EvalSymlinks would follow
// no junction.
func walkRoot(dir string) string {
	if dir == "" || os.IsPathSeparator(dir[len(dir)-1]) {
		return dir
	}

	return dir + string(filepath.Separator)
}

// walkError is err of path in WalkRoutes' walk of dir: dir's, which
// can't be listed, ends it; one below, e.g. of a folder gone since the
// listing, skips that part only.
func walkError(dir, path string, err error) error {
	if path == dir {
		return err
	}

	return nil
}

// tooDeep is filepath.SkipDir for a folder more than routeDepth-1 below
// dir.
func tooDeep(dir, path string) error {
	rel, _ := filepath.Rel(dir, path)
	if rel != "." && strings.Count(rel, string(filepath.Separator)) >= routeDepth-1 {
		return filepath.SkipDir
	}

	return nil
}

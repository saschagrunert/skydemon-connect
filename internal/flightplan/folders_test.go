package flightplan_test

import (
	"io/fs"
	"os"
	"path/filepath"
	"slices"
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

// WalkRoutes gives each route of the Routes folder and the folders below
// it, three deep, whatever the case of its extension, also of a Routes
// folder that is a link, and of a file that isn't a regular one, e.g. a
// link to a file, as OneDrive's reparse points aren't; not another kind
// of file, a link to a folder, nor a folder deeper. A Routes folder that
// isn't there is the error.
func TestWalkRoutes(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()
	routes, other := filepath.Join(dir, "Routes"), filepath.Join(dir, "Other")

	for _, name := range []string{
		filepath.Join(routes, "A.flightplan"),
		filepath.Join(routes, "Trips", "B.FLIGHTPLAN"),
		filepath.Join(routes, "Trips", "Old", "C.flightplan"),
		filepath.Join(routes, "Trips", "Old", "Deeper", "D.flightplan"),
		filepath.Join(routes, "Notes.txt"),
		filepath.Join(other, "E.flightplan"),
	} {
		err := os.MkdirAll(filepath.Dir(name), 0o700)
		if err == nil {
			err = os.WriteFile(name, []byte("x"), 0o600)
		}

		if err != nil {
			t.Fatal(err)
		}
	}

	link := filepath.Join(dir, "Link")

	err := os.Symlink(routes, link)
	if err == nil {
		err = os.Symlink(other, filepath.Join(routes, "Other"))
	}

	if err == nil {
		err = os.Symlink(
			filepath.Join(other, "E.flightplan"),
			filepath.Join(routes, "F.flightplan"),
		)
	}

	// A link to a folder, named as a route, and a broken link: neither.
	if err == nil {
		err = os.Symlink(other, filepath.Join(routes, "G.flightplan"))
	}

	if err == nil {
		err = os.Symlink(filepath.Join(dir, "gone"), filepath.Join(routes, "H.flightplan"))
	}

	if err != nil {
		t.Skip("links can't be made:", err)
	}

	for _, root := range []string{routes, link, link + string(filepath.Separator)} {
		var got []string

		skipped, err := flightplan.WalkRoutes(root, func(path string, info fs.FileInfo) {
			rel, _ := filepath.Rel(root, path)
			got = append(got, filepath.ToSlash(rel))

			// Each, a link too, by its file's info.
			if info.Size() != 1 {
				t.Errorf("%s: size %d, not its file's", rel, info.Size())
			}
		})

		want := []string{
			"A.flightplan",
			"F.flightplan",
			"Trips/B.FLIGHTPLAN",
			"Trips/Old/C.flightplan",
		}
		if err != nil || len(skipped) != 0 || !slices.Equal(got, want) {
			t.Errorf("%s: %q, %v, %v", root, got, skipped, err)
		}
	}

	_, err = flightplan.WalkRoutes(filepath.Join(dir, "gone"), func(string, fs.FileInfo) {})
	if err == nil {
		t.Error("no folder: no error")
	}
}

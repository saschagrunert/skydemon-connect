package main

import (
	"bytes"
	"context"
	"log"
	"math"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/places"
	"github.com/saschagrunert/skydemon-connect/internal/routeserver"
	"github.com/saschagrunert/skydemon-connect/internal/testutil"
)

// metresNorth is m metres north in degrees.
func metresNorth(m float64) float64 { return m / (6371008.8 * math.Pi / 180) }

// writePlaces writes a places file of list in a folder of its own and
// returns its path.
func writePlaces(t *testing.T, list []places.Place) string {
	t.Helper()

	var b bytes.Buffer

	err := places.Write(&b, places.Origin{
		Source: "GeoNames test", Date: "2026-11-29", SHA256: "0123456789abcdef",
	}, list)
	if err != nil {
		t.Fatal(err)
	}

	path := filepath.Join(t.TempDir(), placesFile)

	err = os.WriteFile(path, b.Bytes(), 0o600)
	if err != nil {
		t.Fatal(err)
	}

	return path
}

// Without the file, or with a broken one, towns keep their numbered
// idents, and the log says why once.
func TestTownNamerOff(t *testing.T) {
	t.Parallel()

	broken := filepath.Join(t.TempDir(), placesFile)

	err := os.WriteFile(broken, []byte("not gzip"), 0o600)
	if err != nil {
		t.Fatal(err)
	}

	missing := filepath.Join(t.TempDir(), placesFile)

	for _, tc := range []struct{ path, want string }{
		{missing, "town names from GeoNames off: no " + missing},
		{broken, "town names from GeoNames off: " + broken + ": not a places file"},
		{"", "town names from GeoNames off: the exe's folder isn't known"},
	} {
		l, out := testutil.Logger()
		if townNamer(tc.path, l) != nil || !strings.Contains(out.String(), tc.want) ||
			strings.Count(out.String(), "\n") != 1 {
			t.Errorf("%q: log:\n%s", tc.path, out)
		}
	}

	if !strings.HasSuffix(placesPath(), string(filepath.Separator)+placesFile) {
		t.Errorf("places beside the exe: %s", placesPath())
	}
}

// A town gets the name of the place within 1 km, and an ident made of it
// as openAIP's, without a code; another point at the same place, also
// one of the pilot's own user waypoints, which keeps its USR name, and a
// town farther, get none.
func TestTownNamer(t *testing.T) {
	t.Parallel()

	path := writePlaces(t, []places.Place{
		{Name: "Mühlwiese an der Probe", Lat: 50.5 + metresNorth(190), Lon: 12.7},
		{Name: "Niederprobe", Lat: 50.5 - metresNorth(2000), Lon: 12.7},
		{Name: "Fernwalde", Lat: 50.8 + metresNorth(3600), Lon: 12.8},
	})

	l, out := testutil.Logger()

	names := townNamer(path, l)
	if names == nil || !strings.Contains(out.String(),
		"town names from GeoNames on: 3 places of GeoNames test of 2026-11-29, "+
			"downloaded with SHA-256 0123456789abcdef, from "+path) {
		t.Fatalf("log:\n%s", out)
	}

	points := []routeserver.Point{
		{Lat: 50.5, Lon: 12.7, Type: "Aerodrome"},
		{Lat: 50.5, Lon: 12.7, Type: "Town"},
		{Lat: 50.5, Lon: 12.7, Type: "Unknown"},
		{Lat: 50.8, Lon: 12.8, Type: "town"},
		{Lat: 50.5, Lon: 12.7, Type: "UserWaypoint"},
	}

	got := names(points)
	want := routeserver.Name{
		Name: "Mühlwiese an der Probe", Ident: "MUHLW", Code: "", From: routeserver.FromGeoNames,
	}

	if len(got) != len(points) || got[1] != want || got[0] != (routeserver.Name{}) ||
		got[2] != (routeserver.Name{}) || got[3] != (routeserver.Name{}) ||
		got[4] != (routeserver.Name{}) {
		t.Errorf("names %+v", got)
	}

	logged := out.String()
	if !strings.Contains(
		logged,
		`point 2 (Town) is GeoNames' "Mühlwiese an der Probe", 190 m away`,
	) ||
		!strings.Contains(logged, "names of 1 of 5 points from GeoNames (geonames.org)") {
		t.Errorf("log:\n%s", logged)
	}

	// The same names again aren't logged again.
	_ = names(points)

	if out.String() != logged {
		t.Errorf("logged again:\n%s", out)
	}
}

// runRoutes loads the places before serving, without a namer of openAIP
// too.
func TestRunRoutesTowns(t *testing.T) {
	t.Parallel()

	path := writePlaces(t, []places.Place{{Name: "Testhausen", Lat: 50, Lon: 8}})
	l, out := testutil.Logger()

	ctx, cancel := context.WithTimeout(t.Context(), 200*time.Millisecond)
	defer cancel()

	env := testEnv(nil, notRunning)
	env.towns = func(l *log.Logger) func([]routeserver.Point) []routeserver.Name {
		return townNamer(path, l)
	}

	runRoutesWith(ctx, flags(t, "-routes", t.TempDir()), testLinks(t, nil), l, env)

	if !strings.Contains(out.String(), "route: town names from GeoNames on: 1 places") {
		t.Errorf("log:\n%s", out.String())
	}
}

package main

import (
	"archive/zip"
	"bytes"
	"compress/gzip"
	"context"
	"encoding/binary"
	"encoding/json"
	"fmt"
	"log"
	"math"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"
	"testing/synctest"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/places"
	"github.com/saschagrunert/skydemon-connect/internal/route"
	"github.com/saschagrunert/skydemon-connect/internal/routeserver"
	"github.com/saschagrunert/skydemon-connect/internal/testutil"
)

// noGeoNames is a server of GeoNames' dumps that never answers: no port
// listens there.
const noGeoNames = "http://127.0.0.1:1"

// metresEast is m metres east at lat in degrees.
func metresEast(lat, m float64) float64 {
	return testutil.MetresNorth(m) / math.Cos(lat*math.Pi/180)
}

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

// geoNamesLine is a line of a GeoNames dump, of 19 columns, of a feature
// of class and code at lat, lon in country.
func geoNamesLine(name, class, code, country string, lat, lon float64) string {
	return strings.Join([]string{
		"1", name, name, "", fmt.Sprint(lat), fmt.Sprint(lon), class, code, country,
		"", "02", "", "", "", "300", "", "1000", "Europe/Vienna", "2026-11-01",
	}, "\t")
}

// countryZip is GeoNames' zip of a country's dump of lines.
func countryZip(t *testing.T, country string, lines ...string) []byte {
	t.Helper()

	var b bytes.Buffer

	archive := zip.NewWriter(&b)

	w, err := archive.CreateHeader(&zip.FileHeader{
		Name: country + ".txt", Method: zip.Deflate,
		Modified: time.Date(2026, 11, 29, 4, 36, 0, 0, time.UTC),
	})
	if err == nil {
		_, err = w.Write([]byte(strings.Join(lines, "\n") + "\n"))
	}

	if err == nil {
		err = archive.Close()
	}

	if err != nil {
		t.Fatal(err)
	}

	return b.Bytes()
}

// geoNamesServer serves zips, by their paths, e.g. "/AT.zip", and counts
// the requests and checks their User-Agent. It keeps no connection open
// after an answer: in a synctest bubble, a client's connection waiting
// for the next would never let the bubble's time move on.
func geoNamesServer(t *testing.T, zips map[string][]byte) (*httptest.Server, *atomic.Int32) {
	t.Helper()

	var requests atomic.Int32

	srv := httptest.NewUnstartedServer(
		http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			requests.Add(1)

			if !strings.HasPrefix(r.Header.Get("User-Agent"), "SkyDemonConnect/") {
				t.Errorf("User-Agent %q", r.Header.Get("User-Agent"))
			}

			b, ok := zips[r.URL.Path]
			if !ok {
				http.NotFound(w, r)

				return
			}

			_, _ = w.Write(b)
		}),
	)
	srv.Config.SetKeepAlivesEnabled(false)
	srv.Start()
	t.Cleanup(srv.Close)

	return srv, &requests
}

// Without the file, or with a broken one or one of an older format,
// towns keep their numbered idents, and the log says why once.
func TestTownNamerOff(t *testing.T) {
	t.Parallel()

	broken := filepath.Join(t.TempDir(), placesFile)

	err := os.WriteFile(broken, []byte("not gzip"), 0o600)
	if err != nil {
		t.Fatal(err)
	}

	// Version 1, before the countries, of no places.
	var version1 bytes.Buffer

	z := gzip.NewWriter(&version1)
	_, _ = z.Write(binary.BigEndian.AppendUint32(
		append(binary.BigEndian.AppendUint16([]byte("SDCPLACE"), 1), 1, 's', 1, 'd', 1, 'h'), 0))
	_ = z.Close()

	old := filepath.Join(t.TempDir(), placesFile)

	err = os.WriteFile(old, version1.Bytes(), 0o600)
	if err != nil {
		t.Fatal(err)
	}

	missing := filepath.Join(t.TempDir(), placesFile)

	for _, tc := range []struct{ path, want string }{
		{missing, "town names from GeoNames off: no " + missing},
		{broken, "town names from GeoNames off: " + broken + ": not a places file"},
		{old, "town names from GeoNames off: " + old + ": not a places file, " +
			"or a broken one: version 1, not 2"},
		{"", "town names from GeoNames off: the exe's folder isn't known"},
	} {
		l, out := testutil.Logger()
		if townNamer(tc.path, t.TempDir(), noGeoNames, l) != nil ||
			!strings.Contains(out.String(), tc.want) || strings.Count(out.String(), "\n") != 1 {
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

	north := testutil.MetresNorth

	path := writePlaces(t, []places.Place{
		{Name: "Mühlwiese an der Probe", Lat: 50.5 + north(190), Lon: 12.7, Country: "DE"},
		{Name: "Niederprobe", Lat: 50.5 - north(2000), Lon: 12.7, Country: "DE"},
		{Name: "Fernwalde", Lat: 50.8 + north(3600), Lon: 12.8, Country: "DE"},
	})

	l, out := testutil.Logger()

	towns := townNamer(path, "", noGeoNames, l)
	if towns == nil || !strings.Contains(out.String(),
		"town names from GeoNames on: 3 places of GeoNames test of 2026-11-29, "+
			"downloaded with SHA-256 0123456789abcdef, from "+path) {
		t.Fatalf("log:\n%s", out)
	}

	points := []route.Point{
		{Lat: 50.5, Lon: 12.7, Type: "Aerodrome"},
		{Lat: 50.5, Lon: 12.7, Type: "Town"},
		{Lat: 50.5, Lon: 12.7, Type: "Unknown"},
		{Lat: 50.8, Lon: 12.8, Type: "town"},
		{Lat: 50.5, Lon: 12.7, Type: "UserWaypoint"},
	}

	got := towns.local.Local(points)
	want := route.Name{
		Name: "Mühlwiese an der Probe", Ident: "MUHLW", Code: "", From: route.FromGeoNames,
	}

	if len(got) != len(points) || got[1] != want || got[0] != (route.Name{}) ||
		got[2] != (route.Name{}) || got[3] != (route.Name{}) ||
		got[4] != (route.Name{}) {
		t.Errorf("names %+v", got)
	}

	// Local logs nothing of the points, as it names every route of a
	// file: Kept does, for the route served.
	if strings.Contains(out.String(), "point 2 (Town)") {
		t.Errorf("Local logged:\n%s", out)
	}

	keeper, ok := towns.namer.(route.Keeper)
	if !ok {
		t.Fatal("no keeper")
	}

	_ = keeper.Kept(points)

	logged := out.String()
	if !strings.Contains(
		logged,
		`point 2 (Town) is GeoNames' "Mühlwiese an der Probe", 190 m away, of GeoNames test`,
	) ||
		!strings.Contains(logged, "names of 1 of 5 points from GeoNames (geonames.org)") {
		t.Errorf("log:\n%s", logged)
	}

	// The same names again aren't logged again.
	_ = towns.local.Local(points)
	_ = keeper.Kept(points)

	if out.String() != logged {
		t.Errorf("logged again:\n%s", out)
	}
}

// almdorf is SkyDemon's town Almdorf, made up, as are the places about
// it and talheim: the bundled places have none within 1 km of Almdorf,
// and the municipality's seat Großgemeinde 102 m from Talheim; Austria's
// places have the village Almdorf 496 m away, and Talheim im Tale 60 m
// away, nearer than the seat.
func almdorf() route.Point {
	return route.Point{Lat: 47.31234, Lon: 13.61234, Type: "Town"}
}

// talheim is SkyDemon's town Talheim, see almdorf.
func talheim() route.Point {
	return route.Point{Lat: 47.21234, Lon: 13.72345, Type: "Town"}
}

// bundledAustria is the bundled places about Almdorf and Talheim.
func bundledAustria() []places.Place {
	north := testutil.MetresNorth

	return []places.Place{
		{
			Name:    "Bergau",
			Lat:     almdorf().Lat + north(6600),
			Lon:     almdorf().Lon,
			Country: "AT",
		},
		{
			Name: "Großgemeinde", Lat: talheim().Lat + north(102), Lon: talheim().Lon,
			Country: "AT", Kind: places.KindLocalSeat,
		},
	}
}

// austriaZip is Austria's dump about Almdorf and Talheim, with what
// isn't a town's: a mountain and a place that is no more.
func austriaZip(t *testing.T) []byte {
	t.Helper()

	north := testutil.MetresNorth
	almdorf, talheim := almdorf(), talheim()

	return countryZip(
		t,
		"AT",
		geoNamesLine("Bergau", "P", "PPL", "AT", almdorf.Lat+north(6600), almdorf.Lon),
		geoNamesLine("Almdorf", "P", "PPL", "AT", almdorf.Lat-north(496), almdorf.Lon),
		geoNamesLine("Großgemeinde", "P", "PPLA3", "AT", talheim.Lat+north(102), talheim.Lon),
		geoNamesLine("Talheim im Tale", "P", "PPL", "AT",
			talheim.Lat, talheim.Lon-metresEast(talheim.Lat, 60)),
		geoNamesLine("Hoher Testkogel", "T", "PK", "AT", talheim.Lat, talheim.Lon),
		geoNamesLine("Alttalheim", "P", "PPLH", "AT", talheim.Lat+north(10), talheim.Lon),
	)
}

// The towns get the bundled places' names at once; once Austria's places
// are fetched, from GeoNames, the villages' names, which a later start
// has from the cache without asking again. A route without towns asks
// nothing.
func TestTownNamesLater(t *testing.T) {
	t.Parallel()

	srv, requests := geoNamesServer(t, map[string][]byte{"/AT.zip": austriaZip(t)})
	path, dir := writePlaces(t, bundledAustria()), t.TempDir()
	points := []route.Point{almdorf(), {Lat: 47.3, Lon: 13.7, Type: "Aerodrome"}, talheim()}
	idents := func(names []route.Name) string {
		out := make([]string, 0, len(names))
		for _, n := range names {
			out = append(out, n.Ident)
		}

		return strings.Join(out, " ")
	}

	l, out := testutil.Logger()
	towns := townNamer(path, dir, srv.URL, l)

	if got := idents(towns.local.Local(points)); got != "  GROSS" {
		t.Errorf("local %q", got)
	}

	if got := idents(keptBy(t, towns.namer, points)); got != "  GROSS" || requests.Load() != 0 {
		t.Errorf("kept %q, %d requests", got, requests.Load())
	}

	// No towns, nothing asked.
	if names, wait := towns.namer.Names(
		t.Context(),
		t.Context(),
		points[1:2],
	); names[0].Name != "" ||
		wait != 0 ||
		requests.Load() != 0 {
		t.Errorf("without towns: %+v, %s, %d requests", names, wait, requests.Load())
	}

	names, wait := towns.namer.Names(t.Context(), t.Context(), points)
	if idents(names) != "ALMDO  TALHE" || names[2].Name != "Talheim im Tale" || wait != 0 ||
		requests.Load() != 1 {
		t.Errorf("fetched %+v, %s, %d requests", names, wait, requests.Load())
	}

	for _, want := range []string{
		"places of AT, of 2026-11-29, fetched (2 lines left out)",
		`point 3 (Town) is GeoNames' "Talheim im Tale", 60 m away, of GeoNames AT`,
	} {
		if !strings.Contains(out.String(), want) {
			t.Errorf("log without %q:\n%s", want, out)
		}
	}

	_, err := os.Stat(filepath.Join(dir, geoNamesCache, "AT.bin.gz"))
	if err != nil {
		t.Error(err)
	}

	// A later start reads them from the cache, fresh: nothing is asked.
	again := townNamer(path, dir, srv.URL, testutil.Log(t))
	if got := idents(keptBy(t, again.namer, points)); got != "ALMDO  TALHE" {
		t.Errorf("kept %q", got)
	}

	if _, wait := again.namer.Names(t.Context(), t.Context(), points); wait != 0 ||
		requests.Load() != 1 {
		t.Errorf("again: %s, %d requests", wait, requests.Load())
	}
}

// The route server serves the bundled places' name of a town at once,
// and the village's once its country's places came, under the same ID.
func TestTownNamesRoute(t *testing.T) {
	t.Parallel()

	north := testutil.MetresNorth

	// The Plauen - Zwickau route's first town is at 50.621667, 12.303333.
	lat, lon := 50.621667, 12.303333
	path := writePlaces(t, []places.Place{
		{
			Name:    "Großstadt",
			Lat:     lat + north(100),
			Lon:     lon,
			Country: "DE",
			Kind:    places.KindLocalSeat,
		},
	})
	srv, _ := geoNamesServer(t, map[string][]byte{"/DE.zip": countryZip(
		t,
		"DE",
		geoNamesLine("Großstadt", "P", "PPLA4", "DE", lat+north(100), lon),
		geoNamesLine("Kleindorf", "P", "PPL", "DE", lat-north(40), lon),
	)})

	routes, cache := t.TempDir(), t.TempDir()
	copyRoute(t, "Plauen - Zwickau.flightplan", routes, time.Now())

	const plugin = "0123456789abcdef"

	synctest.Test(t, func(t *testing.T) {
		l := testutil.Log(t)
		towns := townNamer(path, cache, srv.URL, l)
		s := routeserver.New(&routeserver.Config{
			Dir: routes, Plugin: plugin, Log: l,
			Locals: []routeserver.LocalNamer{towns.local}, Namers: []route.Namer{towns.namer},
		})

		ctx, cancel := context.WithCancel(t.Context())
		done := make(chan struct{})

		go func() {
			s.NameRoutes(ctx)
			close(done)
		}()

		defer func() {
			cancel()
			<-done
		}()

		fetch := func() route.Route {
			req := httptest.NewRequestWithContext(t.Context(), http.MethodGet,
				"http://"+routeserver.Addr+"/route?plugin="+plugin, nil)
			req.Host = routeserver.Addr
			req.Header.Set("Origin", "coui://html_ui")

			rec := httptest.NewRecorder()
			s.ServeHTTP(rec, req)

			var r route.Route

			err := json.Unmarshal(rec.Body.Bytes(), &r)
			if err != nil || rec.Code != http.StatusOK {
				t.Fatalf("%d: %v", rec.Code, err)
			}

			return r
		}

		first := fetch()
		if first.Points[1].Name != "Großstadt" || first.Points[1].NameFrom != route.FromGeoNames {
			t.Fatalf("first %+v", first.Points[1])
		}

		// The namer fetched the country's places, and named the route.
		synctest.Wait()

		r := fetch()
		if r.Points[1].Name != "Kleindorf" || r.Points[1].Ident != "KLEIN" || r.ID != first.ID {
			t.Errorf("renamed %+v, ID %s, was %s", r.Points[1], r.ID, first.ID)
		}
	})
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
	env.towns = func(l *log.Logger) *townNames {
		return townNamer(path, t.TempDir(), noGeoNames, l)
	}

	runRoutesWith(ctx, flags(t, "-routes", t.TempDir()), testLinks(t, nil), l, env)

	if !strings.Contains(out.String(), "route: town names from GeoNames on: 1 places") {
		t.Errorf("log:\n%s", out.String())
	}
}

// keptBy is what namer, a route.Keeper, keeps of points.
func keptBy(t *testing.T, namer route.Namer, points []route.Point) []route.Name {
	t.Helper()

	keeper, ok := namer.(route.Keeper)
	if !ok {
		t.Fatalf("%T keeps nothing", namer)
	}

	return keeper.Kept(points)
}

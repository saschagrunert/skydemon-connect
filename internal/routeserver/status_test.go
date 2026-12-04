package routeserver_test

import (
	"path/filepath"
	"testing"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/position"
	"github.com/saschagrunert/skydemon-connect/internal/routeserver"
	"github.com/saschagrunert/skydemon-connect/internal/testutil"
)

// status is s's Status, as it serves, once it tells something: it
// doesn't wait for the look it starts.
func status(t *testing.T, s *routeserver.Server) string {
	t.Helper()

	routeserver.SetServing(s, true)

	got := ""

	if !testutil.WaitFor(5*time.Second, func() bool {
		got = s.Status()

		return got != ""
	}) {
		t.Error("no status")
	}

	return got
}

// The tray's line names the route the plugins get as the MFD does, by
// the sim's airports at its aerodromes, else by its file's name; says
// that none was saved yet, or why there is none; and says nothing while
// SkyDemon routes are off.
func TestStatus(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()
	copyRoute(t, dir, "LeipzigHalle - Karlovy Vary.flightplan", time.Now().Add(-time.Hour))

	unnamed := routeserver.New(&routeserver.Config{Dir: dir, Log: testutil.Log(t)})
	if got := status(t, unnamed); got != "Route: LeipzigHalle - Karlovy Vary" {
		t.Errorf("without airports: %q", got)
	}

	r := served(t, unnamed)
	last := r.Points[len(r.Points)-1]

	named := routeserver.New(&routeserver.Config{
		Dir: dir, Log: testutil.Log(t),
		Airports: func() []position.Airport {
			return append(airports(), position.Airport{Ident: "LKKV", Lat: last.Lat, Lon: last.Lon})
		},
	})
	if got := status(t, named); got != "Route: EDDP-LKKV" {
		t.Errorf("with airports: %q", got)
	}

	// A heliport nearer, on the airfield, of a code with a dash, is no
	// airport's code: the airport is the route's.
	helipad := routeserver.New(&routeserver.Config{
		Dir: dir, Log: testutil.Log(t),
		Airports: func() []position.Airport {
			return append(airports(),
				position.Airport{Ident: "LKKV", Lat: last.Lat + 0.002, Lon: last.Lon},
				position.Airport{Ident: "CZ-0001", Lat: last.Lat, Lon: last.Lon})
		},
	})
	if got := status(t, helipad); got != "Route: EDDP-LKKV" {
		t.Errorf("with a heliport: %q", got)
	}

	empty := t.TempDir()
	none := routeserver.New(&routeserver.Config{Dir: empty, Log: testutil.Log(t)})

	if got := status(t, none); got != routeserver.NoRouteYet {
		t.Errorf("none saved: %q", got)
	}

	missing := filepath.Join(empty, "missing")
	gone := routeserver.New(&routeserver.Config{Dir: missing, Log: testutil.Log(t)})

	if got := status(t, gone); got != "No route: SkyDemon's Routes folder not found" {
		t.Errorf("no folder: %q", got)
	}

	// Not serving, e.g. as another program has the port.
	routeserver.SetServing(unnamed, false)

	if got := unnamed.Status(); got != "Route not served: LeipzigHalle - Karlovy Vary" {
		t.Errorf("not served: %q", got)
	}

	// The airports known now name it, those that would wait don't.
	known := routeserver.New(&routeserver.Config{
		Dir: dir, Log: testutil.Log(t),
		Airports: func() []position.Airport {
			t.Error("Status waited for the airports")

			return nil
		},
		KnownAirports: func() []position.Airport {
			return append(airports(), position.Airport{Ident: "LKKV", Lat: last.Lat, Lon: last.Lon})
		},
	})
	if got := status(t, known); got != "Route: EDDP-LKKV" {
		t.Errorf("with the airports known: %q", got)
	}

	off := routeserver.New(&routeserver.Config{Dir: dir, Log: testutil.Log(t), Off: true})
	if got := off.Status(); got != "" {
		t.Errorf("off: %q", got)
	}
}

// The tray's line is what was looked up last, looked up again in the
// background once that was more than cacheFor ago: a newer route shows
// then.
func TestStatusLooksAgain(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()
	copyRoute(t, dir, "LeipzigHalle - Karlovy Vary.flightplan", time.Now().Add(-time.Hour))

	s := routeserver.New(&routeserver.Config{Dir: dir, Log: testutil.Log(t)})
	routeserver.SetCacheFor(s, 10*time.Millisecond)

	if got := status(t, s); got != "Route: LeipzigHalle - Karlovy Vary" {
		t.Fatalf("first: %q", got)
	}

	copyRoute(t, dir, "Plauen - Zwickau.flightplan", time.Now().Add(-time.Minute))

	if !testutil.WaitFor(5*time.Second, func() bool {
		return s.Status() == "Route: Plauen - Zwickau"
	}) {
		t.Errorf("not looked again: %q", s.Status())
	}
}

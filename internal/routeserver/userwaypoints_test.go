package routeserver_test

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/route"
	"github.com/saschagrunert/skydemon-connect/internal/routeserver"
	"github.com/saschagrunert/skydemon-connect/internal/testutil"
	"github.com/saschagrunert/skydemon-connect/internal/userwaypoints"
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
		if got := routeserver.AircraftFolder(tc.dir); got != tc.aircraft {
			t.Errorf("aircraft of %s: %s, want %s", tc.dir, got, tc.aircraft)
		}

		if got := routeserver.WaypointsFolder(tc.dir); got != tc.waypoints {
			t.Errorf("waypoints of %s: %s, want %s", tc.dir, got, tc.waypoints)
		}
	}
}

// writeWaypoints writes SkyDemon's file of user waypoints in dir, of the
// given <wpt> elements, modified at mod.
func writeWaypoints(t *testing.T, dir string, mod time.Time, wpts ...string) {
	t.Helper()

	path := filepath.Join(dir, "NoSync_SkyDemon Waypoints.userwaypoints.gpx")
	text := `<?xml version="1.0" encoding="utf-8"?>` + "\n" +
		`<gpx version="1.1" creator="SkyDemon" xmlns="http://www.topografix.com/GPX/1/1">` +
		strings.Join(wpts, "") + "</gpx>"

	err := os.WriteFile(path, []byte(text), 0o600)
	if err == nil {
		err = os.Chtimes(path, mod, mod)
	}

	if err != nil {
		t.Fatal(err)
	}
}

// The pilot's user waypoints get their names from SkyDemon's Waypoints
// folder with the route's first answer, without a credit's source, and
// keep its ID; their idents are no codes, so VATSIM's form has their
// positions. A file of user waypoints saved again names them anew.
func TestUserWaypointNames(t *testing.T) {
	t.Parallel()

	skyDemon := t.TempDir()
	dir, wpts := filepath.Join(skyDemon, "Routes"), filepath.Join(skyDemon, "Waypoints")

	for _, d := range []string{dir, wpts} {
		err := os.Mkdir(d, 0o700)
		if err != nil {
			t.Fatal(err)
		}
	}

	now := time.Now()
	copyRoute(t, dir, "Meerane - Altenburg.flightplan", now)

	// The route's user waypoints are at N504928.00 E0122745.00,
	// N505210.00 E0122530.00 and N505530.50 E0122611.00; its reporting
	// point at N505530.00 E0122610.00, 25 m from the third.
	writeWaypoints(t, wpts, now,
		`<wpt lat="50.82444444" lon="12.46250000"><name>Wald &amp; Wiese</name>`+
			`<extensions><identifier /><category /></extensions></wpt>`,
		`<wpt lat="50.86944444" lon="12.42500000"><name>Teich</name>`+
			`<extensions><identifier>tch</identifier><category>Ponds</category></extensions></wpt>`)

	target := "/route?plugin=" + plugin
	plain := decode(t, get(t, routeserver.New(dir, plugin, testutil.Log(t)), routeserver.Addr,
		target, coui))

	s := routeserver.New(dir, plugin, testutil.Log(t))
	n := userwaypoints.NewNamer(routeserver.WaypointsFolder(dir), testutil.Log(t))
	s.SetLocalNamer(routeserver.LocalNamer{Names: n.Names, State: n.State})
	s.SetForms(nil, (&opener{}).open)

	rec := get(t, s, routeserver.Addr, target, coui)

	first := decode(t, rec)
	if first.ID != plain.ID || first.Points[0].Name != "Wald & Wiese" ||
		first.Points[0].Ident != "WALDW" || first.Points[0].NameFrom != route.FromSkyDemon ||
		first.Points[1].Name != "Teich" || first.Points[1].Ident != "TCH" ||
		first.Points[2].Name != "" || first.Points[3].Name != "" {
		t.Errorf("first answer %+v, ID %s, was %s", first.Points, first.ID, plain.ID)
	}

	if body := rec.Body.String(); strings.Count(body, `"nameFrom":"skydemon"`) != 2 {
		t.Errorf("JSON %s", body)
	}

	form, err := s.VATSIM(now)
	if err != nil || strings.Contains(formRoute(t, form), "TCH") ||
		strings.Contains(formRoute(t, form), "WALDW") {
		t.Errorf("VATSIM: %v, %s", err, form)
	}

	// Renamed in SkyDemon, the route's same, the names new.
	writeWaypoints(t, wpts, now.Add(time.Second),
		`<wpt lat="50.82444444" lon="12.46250000"><name>Wiese</name></wpt>`,
		`<wpt lat="50.92513889" lon="12.43638889"><name>Kreuz</name></wpt>`)

	again := decode(t, get(t, s, routeserver.Addr, target, coui))
	if again.ID != plain.ID || again.Points[0].Name != "Wiese" || again.Points[1].Name != "" ||
		again.Points[3].Ident != "KREUZ" || again.Points[2].Name != "" {
		t.Errorf("again %+v", again.Points)
	}
}

// Where two local namers name a point, the first's name goes; a namer
// without names is left out.
func TestLocalNamers(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()
	copyRoute(t, dir, "Plauen - Zwickau.flightplan", time.Now())

	named := func(at int, name string) func([]route.Point) []route.Name {
		return func(points []route.Point) []route.Name {
			names := make([]route.Name, len(points))
			names[at] = route.Name{Name: name, Ident: strings.ToUpper(name)}

			return names
		}
	}

	s := routeserver.New(dir, plugin, testutil.Log(t))
	s.SetLocalNamer(
		routeserver.LocalNamer{Names: named(1, "one")},
		routeserver.LocalNamer{},
		routeserver.LocalNamer{Names: named(1, "two")},
		routeserver.LocalNamer{Names: named(2, "three")},
	)

	got := decode(t, get(t, s, routeserver.Addr, "/route?plugin="+plugin, coui))
	if got.Points[1].Ident != "ONE" || got.Points[2].Ident != "THREE" || got.Points[0].Name != "" {
		t.Errorf("points %+v", got.Points)
	}
}

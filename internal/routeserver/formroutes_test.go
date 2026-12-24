package routeserver_test

import (
	"context"
	"encoding/json"
	"errors"
	"log"
	"math"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"sync"
	"testing"
	"testing/synctest"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/position"
	"github.com/saschagrunert/skydemon-connect/internal/route"
	"github.com/saschagrunert/skydemon-connect/internal/routeserver"
	"github.com/saschagrunert/skydemon-connect/internal/routeserver/formopen"
	"github.com/saschagrunert/skydemon-connect/internal/simbrief"
	"github.com/saschagrunert/skydemon-connect/internal/testutil"
)

// severalAirports are the sim's airports at severalRoutes' starts.
func severalAirports() []position.Airport {
	return []position.Airport{
		{Ident: "EDXK", Lat: kamenzLat, Lon: kamenzLon},
		{Ident: "EDXB", Lat: bautzenLat, Lon: bautzenLon},
		{Ident: "EDXR", Lat: rothenburgLat, Lon: rothenburgLon},
	}
}

// fileTime is t as SkyDemon's Time of a route: 100 ns since 1601.
func fileTime(t time.Time) string {
	const since1601 = 11644473600

	return strconv.FormatInt((t.Unix()+since1601)*10_000_000, 10)
}

// peekNamer names the routes of severalRoutes: Names the first's town
// TWN, Peek the second's reporting point XYZ; each Kept, for a route
// about to be served, is recorded by its first point.
type peekNamer struct {
	mu   sync.Mutex
	kept []route.Point
}

func (*peekNamer) Names(_, _ context.Context, points []route.Point) (
	[]route.Name, time.Duration,
) {
	return coded(points, route.TypeTown, "TWN"), 0
}

func (n *peekNamer) Kept(points []route.Point) []route.Name {
	n.mu.Lock()
	defer n.mu.Unlock()

	n.kept = append(n.kept, points[0])

	return make([]route.Name, len(points))
}

func (*peekNamer) Peek(points []route.Point) []route.Name {
	names := coded(points, route.TypeReporting, "XYZ")

	for i, p := range points {
		// An alternate where the sim has no airport.
		if p.Aerodrome && math.Abs(p.Lat-vorLat) < 1e-4 {
			names[i] = route.Name{Code: "KEPT"}
		}
	}

	return names
}

// keptStarts are the first points of the routes Kept named.
func (n *peekNamer) keptStarts() []route.Point {
	n.mu.Lock()
	defer n.mu.Unlock()

	return slices.Clone(n.kept)
}

// coded names points of SkyDemon's type typ code, the others not.
func coded(points []route.Point, typ, code string) []route.Name {
	names := make([]route.Name, len(points))

	for i, p := range points {
		if p.Is(typ) {
			names[i] = route.Name{Name: code, Ident: code, Code: code}
		}
	}

	return names
}

// formsOfSeveral serves severalRoutes, written with change, opening the
// forms with browser, the aircraft at the first route's start, its
// points named by a peekNamer, which it returns, and SimBrief's page
// told to told.
func formsOfSeveral(
	t *testing.T,
	change func(string) string,
	browser *opener,
) (*routeserver.Server, *testutil.Buffer, *peekNamer) {
	t.Helper()

	b, err := os.ReadFile(filepath.Join("..", "flightplan", "testdata", severalRoutes))
	if err != nil {
		t.Fatal(err)
	}

	dir := t.TempDir()

	err = os.WriteFile(filepath.Join(dir, severalRoutes), []byte(change(string(b))), 0o600)
	if err != nil {
		t.Fatal(err)
	}

	var (
		out    testutil.Buffer
		flight fakeFlight
	)

	flight.moved(kamenzLat, kamenzLon)

	namer := &peekNamer{}

	return routeserver.New(&routeserver.Config{
		Dir: dir, Plugin: plugin, Log: log.New(&out, "", 0), Flight: flight.get,
		Airports: severalAirports, Open: browser.open, Namers: []route.Namer{namer},
	}), &out, namer
}

// formQuery is the query of the form URL u opened, nil for none.
func formQuery(t *testing.T, u string) url.Values {
	t.Helper()

	parsed, err := url.Parse(u)
	if err != nil {
		t.Fatal(err)
	}

	return parsed.Query()
}

// hasQuery reports whether the form URL u has want of its query.
func hasQuery(t *testing.T, u string, want map[string]string) bool {
	t.Helper()

	got := formQuery(t, u)
	for k, v := range want {
		if got.Get(k) != v {
			return false
		}
	}

	return true
}

// postForm is the status of the EFB's POST to path of s.
func postForm(t *testing.T, s *routeserver.Server, path string) int {
	t.Helper()

	return requestTo(t, s, path, http.MethodPost, coui, file()).Code
}

// The EFB's POST for a form names the route of a file of several by its
// number: the form then has that route's airports, rules, passengers,
// baggage, level, departure time and kept codes, and the log says which.
// Without a number, the route handed out, as before.
func TestFormOfRoute(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		browser := &opener{}

		// The second route's departure 3 hours from now, to the minute.
		departs := time.Now().UTC().Add(3 * time.Hour).Truncate(time.Minute)
		s, out, _ := formsOfSeveral(t, func(text string) string {
			return strings.Replace(text, `Level="FL55" CruiseProfile="65 %" Rules="Ifr"`,
				`Level="FL55" CruiseProfile="65 %" Time="`+fileTime(departs)+`" Rules="Ifr"`, 1)
		}, browser)

		if code := postForm(t, s, "/simbrief"); code != http.StatusNoContent ||
			browser.count() != 1 {
			t.Fatalf("the route handed out: %d, opened %d", code, browser.count())
		}

		if !hasQuery(t, browser.opened[0], map[string]string{
			"orig": "EDXK", "dest": "EDXB", "flightrules": "v", "cargo": "0.010", "pax": "2",
		}) {
			t.Errorf("the first route's %s", browser.opened[0])
		}

		if code := postForm(t, s, "/simbrief?route=2"); code != http.StatusNoContent ||
			browser.count() != 2 {
			t.Fatalf("route 2: %d, opened %d", code, browser.count())
		}

		if !hasQuery(t, browser.opened[1], map[string]string{
			"orig": "EDXB", "dest": "EDXR", "flightrules": "i", "cargo": "0.025", "pax": "1",
			"fl": "5500", "deph": departs.Format("15"), "depm": departs.Format("04"),
			"route": "XYZ",
		}) {
			t.Errorf("route 2's %s", browser.opened[1])
		}

		for _, want := range []string{
			"route: SimBrief's dispatch page opened for the EFB, route 1 of 3 (EDXK-EDXB)\n",
			"route: SimBrief's dispatch page opened for the EFB, route 2 of 3 (EDXB-EDXR)\n",
		} {
			if !strings.Contains(out.String(), want) {
				t.Errorf("no %q in the log %s", want, out.String())
			}
		}
	})
}

// Each route of a file of several opens at once after another; the same
// again is just opened. The route handed out, and its names, stay as
// they were, whichever opened.
func TestFormOfRouteAgain(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		browser := &opener{}
		s, out, namer := formsOfSeveral(t, func(text string) string { return text }, browser)
		startNamer(t, s)

		for i, tc := range []struct {
			path string
			code int
		}{
			{"/simbrief?route=2", http.StatusNoContent},
			{"/simbrief?route=2", http.StatusTooManyRequests},
			{"/simbrief?route=3", http.StatusNoContent},
			{"/simbrief?route=1", http.StatusNoContent},
			{"/simbrief", http.StatusTooManyRequests},
			{"/vatsim?route=2", http.StatusNoContent},
		} {
			if code := postForm(t, s, tc.path); code != tc.code {
				t.Errorf("%d: %s: %d, want %d", i, tc.path, code, tc.code)
			}

			// The names the first request started come before the next:
			// those of a route fill its form in, which tells it apart.
			synctest.Wait()
		}

		// VATSIM's form of route 2 has its kept code too.
		if browser.count() != 4 || !strings.Contains(formRoute(t, browser.opened[3]), "XYZ") {
			t.Errorf("opened %v", browser.opened)
		}

		got := served(t, s)
		if got.RouteNumber != 1 ||
			slices.ContainsFunc(got.Points, func(p route.Point) bool { return p.Name == "XYZ" }) {
			t.Errorf("served %+v", got)
		}

		// Only the route served was named as one about to be: Peek named
		// the others.
		for _, p := range namer.keptStarts() {
			if p.Lat != kamenzLat || p.Lon != kamenzLon {
				t.Errorf("kept for a route not served, from %v", p)
			}
		}

		if strings.Contains(out.String(), "as the aircraft is on the ground at its start") {
			t.Errorf("another route chosen: %s", out.String())
		}
	})
}

// The route handed out by its number is the route served, with the names
// the namers kept, or gave it, as without a number.
func TestFormOfRouteServed(t *testing.T) {
	t.Parallel()

	// Before any answer: named as about to be served, by Kept.
	browser := &opener{}
	s, _, namer := formsOfSeveral(t, func(text string) string { return text }, browser)

	if code := postForm(t, s, "/simbrief?route=1"); code != http.StatusNoContent ||
		len(namer.keptStarts()) != 1 {
		t.Errorf("route 1 at first: %d, kept %v", code, namer.keptStarts())
	}

	synctest.Test(t, func(t *testing.T) {
		browser := &opener{}
		s, _, _ := formsOfSeveral(t, func(text string) string { return text }, browser)
		startNamer(t, s)

		served(t, s)
		synctest.Wait()

		if code := postForm(t, s, "/simbrief?route=1"); code != http.StatusNoContent ||
			!hasQuery(t, browser.opened[0], map[string]string{"orig": "EDXK", "route": "TWN"}) {
			t.Errorf("route 1: %d, opened %v", code, browser.opened)
		}
	})
}

// A route number that isn't one is 400, one the file hasn't 404, and none
// of them opens a form.
func TestFormOfRouteRefused(t *testing.T) {
	t.Parallel()

	browser := &opener{}
	s, _, _ := formsOfSeveral(t, func(text string) string { return text }, browser)

	for _, tc := range []struct {
		query string
		code  int
		said  string
	}{
		{"route=4", http.StatusNotFound, "route 4: not in the file saved last, of 3 routes"},
		{"route=999", http.StatusNotFound, "route 999: not in the file saved last, of 3 routes"},
		{"route=", http.StatusBadRequest, "not a route number"},
		{"route=0", http.StatusBadRequest, "not a route number"},
		{"route=02", http.StatusBadRequest, "not a route number"},
		{"route=%2B2", http.StatusBadRequest, "not a route number"},
		{"route=-1", http.StatusBadRequest, "not a route number"},
		{"route=2.0", http.StatusBadRequest, "not a route number"},
		{"route=%202", http.StatusBadRequest, "not a route number"},
		{"route=1000", http.StatusBadRequest, "not a route number"},
		{"route=99999999999999999999", http.StatusBadRequest, "not a route number"},
		{"route=two", http.StatusBadRequest, "not a route number"},
		{"route=%zz", http.StatusBadRequest, "not a route number"},
		{"route=2;", http.StatusBadRequest, "not a route number"},
		{"route=2&route=%zz", http.StatusBadRequest, "not a route number"},
		{"route=2&revision=", http.StatusBadRequest, "not a route number"},
		{"route=2&revision=a&revision=b", http.StatusBadRequest, "not a route number"},
		{"revision=a", http.StatusBadRequest, "not a route number"},
		{"route=2&route=3", http.StatusBadRequest, "not a route number"},
	} {
		for _, path := range []string{"/simbrief", "/vatsim"} {
			rec := requestTo(t, s, path+"?"+tc.query, http.MethodPost, coui, file())
			if rec.Code != tc.code || strings.TrimSpace(rec.Body.String()) != tc.said {
				t.Errorf("%s?%s: %d %q", path, tc.query, rec.Code, rec.Body.String())
			}
		}
	}

	if browser.count() != 0 {
		t.Errorf("opened %v", browser.opened)
	}
}

// A pick refers to the save that supplied the list. Another file can have
// the same save time, route numbers and first flight, but a different second
// flight. Neither the tray nor the EFB may open that one by mistake.
func TestFormRouteRevision(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()
	saved := time.Now().Add(-time.Hour)
	path := copyRoute(t, dir, severalRoutes, saved)
	browser := &opener{}
	s := routeserver.New(&routeserver.Config{
		Dir: dir, Plugin: plugin, Log: testutil.Log(t),
		Airports: severalAirports, Open: browser.open,
	})
	before := served(t, s)
	_, _, revision := s.FormRoutes()

	if revision == "" || revision != before.FormRevision {
		t.Fatalf("tray revision %q, EFB %q", revision, before.FormRevision)
	}

	// At equal timestamps the alphabetically first file wins.
	b, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}

	other := filepath.Join(dir, "Another.flightplan")
	changed := strings.Replace(string(b), "N512148.00 E0145700.00", "N511748.00 E0140742.00", 1)

	err = os.WriteFile(other, []byte(changed), 0o600)
	if err == nil {
		err = os.Chtimes(other, saved, saved)
	}

	if err != nil {
		t.Fatal(err)
	}

	err = s.OpenSimBriefRoute("the tray", 2, revision)
	if !errors.Is(err, formopen.ErrRouteChanged) {
		t.Errorf("stale menu: %v", err)
	}

	for _, form := range []string{"/simbrief", "/vatsim"} {
		if code := postForm(t, s, form+"?route=2&revision="+revision); code != http.StatusConflict {
			t.Errorf("%s: stale pick returned %d", form, code)
		}
	}

	after := served(t, s)
	if after.ID != before.ID || after.SavedAt != before.SavedAt ||
		after.FormRevision == revision || after.FormRevision == "" || browser.count() != 0 {
		t.Fatalf("replacement: %+v, opened %d", after, browser.count())
	}

	if code := postForm(t, s, "/simbrief?route=2&revision="+after.FormRevision); code !=
		http.StatusNoContent || browser.count() != 1 ||
		!hasQuery(t, browser.opened[0], map[string]string{"orig": "EDXB", "dest": "EDXK"}) {
		t.Errorf("fresh pick: %d, opened %v", code, browser.opened)
	}
}

// A landing changes the route handed out. Only a new save invalidates the pick.
func TestFormRevisionAfterLanding(t *testing.T) {
	t.Parallel()

	var flight fakeFlight

	dir := t.TempDir()
	path := copyRoute(t, dir, severalRoutes, time.Now().Add(-time.Hour))
	s := routeserver.New(&routeserver.Config{
		Dir: dir, Plugin: plugin, Log: testutil.Log(t), Flight: flight.get,
		Airports: severalAirports, Open: (&opener{}).open,
	})
	first := served(t, s)

	flight.landed(bautzenLat, bautzenLon)

	second := served(t, s)
	if second.RouteNumber != 2 || second.FormRevision != first.FormRevision {
		t.Fatalf("after landing: %+v", second)
	}

	err := os.Chtimes(path, time.Now(), time.Now())
	if err != nil {
		t.Fatal(err)
	}

	err = s.OpenVATSIMRoute("the tray", 1, first.FormRevision)
	if !errors.Is(err, formopen.ErrRouteChanged) {
		t.Errorf("after saving again: %v", err)
	}
}

// A route of the file that couldn't be read is 404, and not offered; the
// others are, by their numbers.
func TestFormOfRouteSkipped(t *testing.T) {
	t.Parallel()

	browser := &opener{}
	s, _, _ := formsOfSeveral(t, func(text string) string {
		return strings.Replace(text, "</DivelementsFlightPlanner>",
			`<Route Start="N511748.00 E0140742.00" StartType="Aerodrome" />`+
				"</DivelementsFlightPlanner>", 1)
	}, browser)

	rec := requestTo(t, s, "/simbrief?route=4", http.MethodPost, coui, file())
	if rec.Code != http.StatusNotFound ||
		strings.TrimSpace(rec.Body.String()) != "route 4 of 4: can't be read: see the log" ||
		browser.count() != 0 {
		t.Errorf("%d %q, opened %d", rec.Code, rec.Body.String(), browser.count())
	}

	if routes, served, _ := s.FormRoutes(); len(routes) != 3 || served != 1 {
		t.Errorf("routes %+v, served %d", routes, served)
	}

	// The tray's, alike.
	err := s.OpenSimBriefRoute("the tray", 4, "")
	if err == nil || err.Error() != "route 4 of 4: can't be read: see the log" {
		t.Errorf("the tray's: %v", err)
	}
}

// The routes of the file the forms can be filled in with, for the tray
// and in each answer, for the EFB app, are named by the sim's airports,
// the route handed out told apart; none for a file of one.
func TestFormRoutes(t *testing.T) {
	t.Parallel()

	s, _, _ := formsOfSeveral(t, func(text string) string { return text }, &opener{})

	want := []route.FormRoute{
		{Number: 1, Name: "EDXK-EDXB"},
		{Number: 2, Name: "EDXB-EDXR"},
		{Number: 3, Name: "EDXR-EDXK"},
	}

	// Before any look: none yet.
	if routes, served, _ := s.FormRoutes(); routes != nil || served != 0 {
		t.Errorf("before a look: %+v, %d", routes, served)
	}

	if got := served(t, s); !slices.Equal(got.FormRoutes, want) {
		t.Errorf("answered %+v", got.FormRoutes)
	}

	if routes, served, _ := s.FormRoutes(); !slices.Equal(routes, want) || served != 1 {
		t.Errorf("for the tray %+v, served %d", routes, served)
	}

	// Without the sim's airports, by number alone.
	dir := t.TempDir()
	copyRoute(t, dir, severalRoutes, time.Now())

	bare := routeserver.New(&routeserver.Config{
		Dir: dir, Plugin: plugin, Log: log.New(&testutil.Buffer{}, "", 0),
	})
	if got := served(t, bare); len(got.FormRoutes) != 3 || got.FormRoutes[1] !=
		(route.FormRoute{Number: 2}) {
		t.Errorf("without airports %+v", got.FormRoutes)
	}

	// A file of two, e.g. there and back, offers both: the fewest that
	// are offered.
	two, _, _ := formsOfSeveral(t, func(text string) string {
		return regexp.MustCompile(`(?s)(</Route>).*</Route>`).ReplaceAllString(text, "$1")
	}, &opener{})

	if got := served(t, two); !slices.Equal(got.FormRoutes, want[:2]) || got.FormRevision == "" {
		t.Errorf("a file of two: %+v, revision %q", got.FormRoutes, got.FormRevision)
	}

	if routes, served, revision := two.FormRoutes(); !slices.Equal(routes, want[:2]) ||
		served != 1 || revision == "" {
		t.Errorf("a file of two for the tray %+v, served %d, revision %q", routes, served, revision)
	}

	// A file of one has none.
	one := t.TempDir()
	copyRoute(t, one, "LeipzigHalle - Karlovy Vary.flightplan", time.Now())

	alone := routeserver.New(&routeserver.Config{
		Dir: one, Plugin: plugin, Log: log.New(&testutil.Buffer{}, "", 0),
	})
	if got := served(t, alone); got.FormRoutes != nil {
		t.Errorf("a file of one %+v", got.FormRoutes)
	}

	if routes, _, _ := alone.FormRoutes(); routes != nil {
		t.Errorf("a file of one for the tray %+v", routes)
	}

	// Off, none.
	off := routeserver.New(&routeserver.Config{
		Dir: dir, Plugin: plugin, Log: log.New(&testutil.Buffer{}, "", 0), Off: true,
	})
	if routes, served, _ := off.FormRoutes(); routes != nil || served != 0 {
		t.Errorf("off %+v, %d", routes, served)
	}
}

// Of a file of more routes than formopen.RouteParam names, those beyond
// MaxRoute aren't offered: the answer stays within what the plugins read.
func TestFormRoutesCapped(t *testing.T) {
	t.Parallel()

	b, err := os.ReadFile(filepath.Join("..", "flightplan", "testdata", severalRoutes))
	if err != nil {
		t.Fatal(err)
	}

	text := string(b)
	last := regexp.MustCompile(`(?s)<Route [^>]*Start="N512148[^>]*>.*?</Route>`).FindString(text)
	text = strings.Replace(text, last, strings.Repeat(last+"\n", routeserver.MaxRoute+2), 1)

	dir := t.TempDir()

	err = os.WriteFile(filepath.Join(dir, severalRoutes), []byte(text), 0o600)
	if err != nil {
		t.Fatal(err)
	}

	s := routeserver.New(&routeserver.Config{
		Dir: dir, Plugin: plugin, Log: log.New(&testutil.Buffer{}, "", 0),
		Airports: severalAirports,
	})
	// The largest file of all tests: on a busy machine its first read took
	// longer than firstLookFor, and the request got no route.
	routeserver.SetLookTimes(s, 0, time.Hour, 0)

	rec := get(t, s, routeserver.Addr, "/route?plugin="+plugin, coui)
	if rec.Code != http.StatusOK || rec.Body.Len() > routeserver.MaxProven/2 {
		t.Fatalf("%d, %d bytes", rec.Code, rec.Body.Len())
	}

	var got route.Route

	err = json.Unmarshal(rec.Body.Bytes(), &got)
	if err != nil {
		t.Fatal(err)
	}

	if got.RouteCount != routeserver.MaxRoute+4 || len(got.FormRoutes) != routeserver.MaxRoute ||
		got.FormRoutes[routeserver.MaxRoute-1] !=
			(route.FormRoute{Number: routeserver.MaxRoute, Name: "EDXR-EDXK"}) {
		t.Errorf("%d routes, offered %d", got.RouteCount, len(got.FormRoutes))
	}

	if routes, _, _ := s.FormRoutes(); len(routes) != routeserver.MaxRoute {
		t.Errorf("for the tray %d", len(routes))
	}
}

// The forms get the alternate of the route they are filled in with, the
// one served or another of the file: by the code the namers kept, as they
// name only a route's own points, else by the sim's.
func TestFormOfRouteAlternate(t *testing.T) {
	t.Parallel()

	browser := &opener{}
	s, _, _ := formsOfSeveral(t, func(text string) string {
		text = strings.Replace(text, "</PrimaryRoute>",
			alternateXML(rothenburgLat, rothenburgLon)+"</PrimaryRoute>", 1)

		return strings.Replace(text, "</Route>", alternateXML(vorLat, vorLon)+"</Route>", 1)
	}, browser)

	for i, tc := range []struct{ path, name, want string }{
		{"/simbrief", "altn", "EDXR"},
		{"/simbrief?route=2", "altn", "KEPT"},
		{"/simbrief?route=3", "altn", ""},
		{"/vatsim", "alternate", "EDXR"},
		{"/vatsim?route=2", "alternate", "KEPT"},
		{"/vatsim?route=3", "alternate", ""},
	} {
		if code := postForm(t, s, tc.path); code != http.StatusNoContent {
			t.Fatalf("%s: %d", tc.path, code)
		}

		if got := formQuery(t, browser.opened[i]).Get(tc.name); got != tc.want {
			t.Errorf("%s: %s %q, want %q", tc.path, tc.name, got, tc.want)
		}
	}

	if got := served(t, s); got.RouteNumber != 1 || got.RouteCount != 3 ||
		len(got.FormRoutes) != 3 || !slices.Equal(got.Alternates, []string{"EDXR"}) {
		t.Errorf("served %+v", got)
	}
}

// The EFB app's page names the alternate of the route served by the code
// the forms have for it, also one the sim has no airport for, else by the
// sim's own, which the forms don't take: each time by that of the route
// saved last.
func TestAlternateServed(t *testing.T) {
	t.Parallel()

	const ownLat, ownLon = vorLat + 0.5, vorLon

	path := filepath.Join(t.TempDir(), simbrief.FileName)
	s := routeserver.New(&routeserver.Config{
		Dir: filepath.Dir(path), Plugin: plugin, Log: testutil.Log(t),
		Airports: func() []position.Airport {
			return append(severalAirports(),
				position.Airport{Ident: "1N7", Lat: ownLat, Lon: ownLon})
		},
		Namers: []route.Namer{&peekNamer{}},
	})

	for i, want := range []*route.Alternate{
		alternateAt("KEPT", vorLat, vorLon),
		alternateAt("1N7", ownLat, ownLon),
		alternateAt("EDXK", kamenzLat, kamenzLon),
		alternateAt("KEPT", vorLat, vorLon),
		alternateAt("", vorLat+1, vorLon),
	} {
		testutil.WriteFileAt(t, path, strings.Replace(
			string(simbrief.FlightPlan(planToBautzen(), nil)), "</PrimaryRoute>",
			alternateXML(want.Lat, want.Lon)+"</PrimaryRoute>", 1),
			time.Now().Add(time.Duration(i-10)*time.Second))

		for range 2 {
			if got := served(t, s); !sameAlternate(got.Alternate, want) {
				t.Errorf("%+v, want %+v", got.Alternate, want)
			}
		}
	}
}

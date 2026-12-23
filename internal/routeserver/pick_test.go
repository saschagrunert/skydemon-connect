package routeserver_test

import (
	"context"
	"errors"
	"log"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"testing"
	"testing/synctest"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/route"
	"github.com/saschagrunert/skydemon-connect/internal/routeserver"
	"github.com/saschagrunert/skydemon-connect/internal/routeserver/formopen"
	"github.com/saschagrunert/skydemon-connect/internal/routeserver/pace"
	"github.com/saschagrunert/skydemon-connect/internal/testutil"
)

// pickServer serves severalRoutes, saved an hour ago at path, with the
// aircraft at the first route's start, as flight then moves it.
func pickServer(t *testing.T, flight *fakeFlight) (*routeserver.Server, string, *testutil.Buffer) {
	t.Helper()

	dir := t.TempDir()
	path := copyRoute(t, dir, severalRoutes, time.Now().Add(-time.Hour))

	flight.moved(kamenzLat, kamenzLon)

	var out testutil.Buffer

	return routeserver.New(&routeserver.Config{
		Dir: dir, Plugin: plugin, Log: log.New(&out, "", 0), Flight: flight.get,
		Airports: severalAirports,
	}), path, &out
}

// pickPath is the POST that picks route number of the save revision
// names.
func pickPath(number int, revision string) string {
	return routeserver.PickPath + "?" + formopen.RouteParam + "=" + strconv.Itoa(number) +
		"&" + formopen.RevisionParam + "=" + revision
}

// pickNow picks route number of s's newest file for the tray.
func pickNow(t *testing.T, s *routeserver.Server, number int) {
	t.Helper()

	_, _, revision := s.FormRoutes()

	err := s.PickRoute("the tray", number, revision)
	if err != nil {
		t.Fatalf("route %d: %v", number, err)
	}
}

// saveAgain gives the file at path the time of now, as SkyDemon saving it
// again does.
func saveAgain(t *testing.T, path string) {
	t.Helper()

	err := os.Chtimes(path, time.Now(), time.Now())
	if err != nil {
		t.Fatal(err)
	}
}

// The EFB app's pick is the route handed out, though the aircraft is at
// the start of another: to the scripts one saved at the moment of the
// tap, so that they load or offer it as such; the tray and the forms have
// it too. So is one picked again, or as it is handed out already.
func TestPickRoute(t *testing.T) {
	t.Parallel()

	var flight fakeFlight

	s, _, out := pickServer(t, &flight)
	routeserver.SetServing(s, true)

	first := served(t, s)
	if first.Picked {
		t.Fatal("picked by none")
	}

	before := time.Now().UnixMilli()

	rec := requestTo(t, s, pickPath(2, first.FormRevision), http.MethodPost, coui, file())
	if rec.Code != http.StatusNoContent {
		t.Fatalf("%d %s", rec.Code, rec.Body)
	}

	got := served(t, s)
	if got.RouteNumber != 2 || !got.Picked || got.ID == first.ID || got.Follows != "" ||
		got.SavedAt < before || got.SavedAt > time.Now().UnixMilli() ||
		got.FormRevision != first.FormRevision {
		t.Errorf("picked: %+v", got)
	}

	if _, number, _ := s.FormRoutes(); number != 2 {
		t.Errorf("the tray's: route %d", number)
	}

	if text := s.Status(); text != "Route: EDXB-EDXR (route 2 of 3, picked by you)" {
		t.Errorf("status %q", text)
	}

	want := "route: route 2 of 3 of Kamenz - Rothenburg.flightplan, picked in the EFB\n"
	if strings.Count(out.String(), want) != 1 {
		t.Errorf("no %q in the log:\n%s", want, out.String())
	}

	later()
	pickNow(t, s, 2)

	// Another save of it to the scripts, as one they had, or that the
	// pilot declined, would be left alone else.
	again := served(t, s)
	if again.ID != got.ID || again.SavedAt <= got.SavedAt || !again.Picked {
		t.Errorf("picked again: %+v", again)
	}

	later()
	pickNow(t, s, 1)

	if back := served(t, s); back.ID != first.ID || back.SavedAt <= again.SavedAt {
		t.Errorf("the first again: %+v", back)
	}

	// The one handed out, picked: saved anew too, and kept.
	other, _, _ := pickServer(t, &flight)
	was := served(t, other)

	pickNow(t, other, 1)
	flight.moved(bautzenLat, bautzenLon)

	if kept := served(t, other); kept.ID != was.ID || kept.SavedAt <= was.SavedAt || !kept.Picked {
		t.Errorf("the one handed out picked: %+v", kept)
	}
}

// Another route picked follows none, so that the avionics ask before they
// load it over the one flown. The one handed out keeps the one it
// follows; picked just landed at its end, it still counts as flown.
func TestPickFollows(t *testing.T) {
	t.Parallel()

	var flight fakeFlight

	s, _, _ := pickServer(t, &flight)
	first := served(t, s)

	flight.landed(bautzenLat, bautzenLon)

	if got := served(t, s); got.RouteNumber != 2 || got.Follows != first.ID {
		t.Fatalf("the next: %+v", got)
	}

	pickNow(t, s, 2)

	second := served(t, s)
	if second.Follows != first.ID {
		t.Errorf("the next picked follows %q", second.Follows)
	}

	pickNow(t, s, 3)

	if got := served(t, s); got.RouteNumber != 3 || got.Follows != "" {
		t.Errorf("another picked: %+v", got)
	}

	pickNow(t, s, 2)
	flight.touched(rothenburgLat, rothenburgLon, time.Second)
	later()
	pickNow(t, s, 2)
	flight.stopFor(time.Minute)

	if got := served(t, s); got.RouteNumber != 3 || got.Follows != second.ID {
		t.Errorf("flown, picked again just landed: %+v", got)
	}
}

// The flight left right after the landing at the end of the route picked,
// that is over as the next one starts there: the next route is handed
// out. Not after a touch and go there, still in the air.
func TestPickNextFlight(t *testing.T) {
	t.Parallel()

	var flight fakeFlight

	s, _, _ := pickServer(t, &flight)
	served(t, s)
	pickNow(t, s, 1)
	flight.moved(bautzenLat, bautzenLon)

	if got := served(t, s); got.RouteNumber != 1 {
		t.Errorf("not flown yet: route %d", got.RouteNumber)
	}

	flight.touched(bautzenLat, bautzenLon, time.Second)
	served(t, s)
	flight.fly()

	if got := served(t, s); got.RouteNumber != 1 || !got.Picked {
		t.Errorf("touch and go: route %d", got.RouteNumber)
	}

	flight.touched(bautzenLat, bautzenLon, time.Second)
	served(t, s)
	flight.moved(bautzenLat, bautzenLon)

	if got := served(t, s); got.RouteNumber != 2 || got.Picked {
		t.Errorf("the next flight: route %d", got.RouteNumber)
	}
}

// A route picked stays wherever the aircraft is, moved or landed at the
// start of another, and in flight, until it was flown to its end; there
// the next one follows it, as ever, and the position decides again.
func TestPickHolds(t *testing.T) {
	t.Parallel()

	var flight fakeFlight

	s, _, _ := pickServer(t, &flight)
	served(t, s)
	pickNow(t, s, 2)

	picked := served(t, s)

	for _, step := range []struct {
		name string
		move func()
	}{
		{"moved to the third's start", func() { flight.moved(rothenburgLat, rothenburgLon) }},
		{"at its own start", func() { flight.moved(bautzenLat, bautzenLon) }},
		{"in flight", flight.fly},
		{"diverted", func() { flight.landed(kamenzLat, kamenzLon) }},
		{"just landed at its end", func() {
			flight.touched(rothenburgLat, rothenburgLon, time.Second)
		}},
	} {
		step.move()

		if got := served(t, s); got.ID != picked.ID || !got.Picked ||
			got.SavedAt != picked.SavedAt {
			t.Errorf("%s: route %d, picked %v", step.name, got.RouteNumber, got.Picked)
		}
	}

	flight.stopFor(time.Minute)

	next := served(t, s)
	if next.RouteNumber != 3 || next.Picked || next.Follows != picked.ID ||
		next.SavedAt >= picked.SavedAt {
		t.Errorf("flown: %+v", next)
	}

	// The last one flown stays, no longer picked, the same save as ever.
	pickNow(t, s, 1)
	pickNow(t, s, 3)

	last := served(t, s)

	flight.landed(kamenzLat, kamenzLon)

	if got := served(t, s); got.ID != last.ID || got.Picked || got.SavedAt != last.SavedAt {
		t.Errorf("the last flown: %+v", got)
	}

	flight.moved(bautzenLat, bautzenLon)

	if got := served(t, s); got.RouteNumber != 2 || got.SavedAt >= last.SavedAt {
		t.Errorf("afterwards: %+v", got)
	}
}

// Picked in flight, e.g. for a flight on from there, a route counts as
// flown from then on.
func TestPickInFlight(t *testing.T) {
	t.Parallel()

	var flight fakeFlight

	s, _, _ := pickServer(t, &flight)
	served(t, s)
	flight.fly()
	pickNow(t, s, 2)
	flight.landed(rothenburgLat, rothenburgLon)

	if got := served(t, s); got.RouteNumber != 3 || got.Picked {
		t.Errorf("landed at its end: %+v", got)
	}
}

// A pick from a menu still open as the file was saved again is refused,
// also before the new save was asked for.
func TestPickStaleMenu(t *testing.T) {
	t.Parallel()

	var flight fakeFlight

	s, path, _ := pickServer(t, &flight)
	revision := served(t, s).FormRevision

	saveAgain(t, path)

	err := s.PickRoute("the tray", 2, revision)
	if !errors.Is(err, formopen.ErrRouteChanged) {
		t.Errorf("picked of the save before: %v", err)
	}
}

// The file saved again, or another the newest, ends a pick: the position
// decides again.
func TestPickUntilSaved(t *testing.T) {
	t.Parallel()

	var flight fakeFlight

	s, path, _ := pickServer(t, &flight)
	served(t, s)
	pickNow(t, s, 2)
	saveAgain(t, path)

	if got := served(t, s); got.RouteNumber != 1 || got.Picked {
		t.Errorf("saved again: %+v", got)
	}

	// The same route by the position then: the new save, not the pick.
	pickNow(t, s, 2)

	picked := served(t, s)

	flight.moved(bautzenLat, bautzenLon)
	later()
	saveAgain(t, path)

	if got := served(t, s); got.ID != picked.ID || got.Picked || got.SavedAt <= picked.SavedAt {
		t.Errorf("saved again at its start: %+v", got)
	}

	pickNow(t, s, 2)
	copyRoute(t, strings.TrimSuffix(path, severalRoutes), "Padova - TrevisoS.Angelo.flightplan",
		time.Now().Add(time.Second))

	if got := served(t, s); got.RouteCount != 1 || got.Picked {
		t.Errorf("another file: %+v", got)
	}
}

// A route picked keeps the time it was picked as its save's as its file is
// read again unchanged, for its aircraft: else the plugins would take it
// as saved again.
func TestPickReadAgain(t *testing.T) {
	t.Parallel()

	docs := t.TempDir()
	dir, aircraft := filepath.Join(docs, "Routes"), filepath.Join(docs, "Aircraft")

	for _, d := range []string{dir, aircraft} {
		err := os.Mkdir(d, 0o700)
		if err != nil {
			t.Fatal(err)
		}
	}

	then := time.Now().Add(-time.Hour)
	copyRoute(t, dir, severalRoutes, then)

	s := routeserver.New(&routeserver.Config{Dir: dir, Plugin: plugin, Log: testutil.Log(t)})
	served(t, s)
	pickNow(t, s, 2)

	picked := served(t, s)

	copyRoute(t, aircraft, "Diamond DA40D (D-EXXX).aircraft", then)

	got := served(t, s)
	if picked.Performance != nil || got.Performance == nil {
		t.Fatal("not read again")
	}

	if got.ID != picked.ID || !got.Picked || got.SavedAt != picked.SavedAt {
		t.Errorf("read again: %+v, want %+v", got, picked)
	}
}

// A route picked is named as any handed out.
func TestPickNamed(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		dir := t.TempDir()
		copyRoute(t, dir, severalRoutes, time.Now().Add(-time.Hour))

		named := make(chan float64, 10)
		namer := &funcNamer{names: func(
			_, _ context.Context, points []route.Point,
		) ([]route.Name, time.Duration) {
			named <- points[0].Lat

			return echo(len(points)), 0
		}}

		s := routeserver.New(&routeserver.Config{
			Dir: dir, Plugin: plugin, Log: testutil.Log(t), Namers: []route.Namer{namer},
		})

		startNamer(t, s)

		first := served(t, s)

		synctest.Wait()
		pickNow(t, s, 2)
		synctest.Wait()

		second := served(t, s)

		close(named)

		var got []float64
		for lat := range named {
			got = append(got, lat)
		}

		if want := []float64{first.Points[0].Lat, second.Points[0].Lat}; !slices.Equal(got, want) {
			t.Errorf("named the routes from %v, want %v", got, want)
		}
	})
}

// With the server started in flight, the route a plugin holds takes the
// place of none picked, see HoldsParam.
func TestPickNotAdopted(t *testing.T) {
	t.Parallel()

	var flight fakeFlight

	s, _, _ := pickServer(t, &flight)
	flight.inAir(kamenzLat, kamenzLon)

	first := served(t, s)

	pickNow(t, s, 2)

	got := decode(t, get(t, s, routeserver.Addr, "/route?plugin="+plugin+"&"+
		routeserver.HoldsParam+"="+url.QueryEscape(first.ID), coui))
	if got.RouteNumber != 2 {
		t.Errorf("route %d", got.RouteNumber)
	}
}

// The GTN's files get a route picked, also the one they had before, see
// Watch.
func TestPickWatched(t *testing.T) {
	t.Parallel()

	var flight fakeFlight

	s, _, _ := pickServer(t, &flight)

	ctx, cancel := context.WithCancel(t.Context())
	defer cancel()

	got := make(chan int, 10)

	go s.Watch(ctx, time.Millisecond, func() bool { return true },
		func(r *route.Route, _ bool, _ []*route.Route) { got <- r.RouteNumber })

	var numbers []int

	for _, pick := range []int{3, 1, 0} {
		select {
		case n := <-got:
			numbers = append(numbers, n)
		case <-time.After(10 * time.Second):
			t.Fatalf("only routes %v", numbers)
		}

		if pick > 0 {
			pickNow(t, s, pick)
		}
	}

	if !slices.Equal(numbers, []int{1, 3, 1}) {
		t.Errorf("routes %v", numbers)
	}
}

// Only the sim's pages, with the header, pick a route, by a number and
// the save it is of: not one the file hasn't, or of an earlier save; with
// the routes off, none. The route handed out stays.
func TestPickRefused(t *testing.T) {
	t.Parallel()

	var flight fakeFlight

	s, path, _ := pickServer(t, &flight)
	stale := served(t, s).FormRevision

	saveAgain(t, path)

	revision := served(t, s).FormRevision

	cases := []struct {
		name, method, origin, path string
		header                     map[string]string
		code                       int
		said                       string
	}{
		{
			"web page", http.MethodPost, "https://example.com", pickPath(2, revision), file(),
			http.StatusForbidden, "forbidden",
		},
		{
			"without the header", http.MethodPost, coui, pickPath(2, revision), nil,
			http.StatusForbidden, "forbidden",
		},
		{
			"GET", http.MethodGet, coui, pickPath(2, revision), file(),
			http.StatusMethodNotAllowed, "method not allowed",
		},
		{
			"no number", http.MethodPost, coui, routeserver.PickPath, file(),
			http.StatusBadRequest, formopen.ErrBadRoute.Error(),
		},
		{
			"no revision", http.MethodPost, coui,
			routeserver.PickPath + "?" + formopen.RouteParam + "=2", file(),
			http.StatusBadRequest, formopen.ErrBadRoute.Error(),
		},
		{
			"number 0", http.MethodPost, coui, pickPath(0, revision), file(),
			http.StatusBadRequest, formopen.ErrBadRoute.Error(),
		},
		{
			"route 4", http.MethodPost, coui, pickPath(4, revision), file(),
			http.StatusNotFound, "route 4: not in the file saved last, of 3 routes",
		},
		{
			"earlier save", http.MethodPost, coui, pickPath(2, stale), file(),
			http.StatusConflict, formopen.ErrRouteChanged.Error(),
		},
	}

	synctest.Test(t, func(t *testing.T) {
		for _, tc := range cases {
			rec := requestTo(t, s, tc.path, tc.method, tc.origin, tc.header)
			if rec.Code != tc.code || strings.TrimSpace(rec.Body.String()) != tc.said {
				t.Errorf("%s: %d %q, want %d %q", tc.name, rec.Code, rec.Body, tc.code, tc.said)
			}

			// Beyond what is picked at most in a second, see TestPickLimits.
			time.Sleep(time.Second)
		}
	})

	if got := served(t, s); got.RouteNumber != 1 || got.Picked {
		t.Errorf("served %+v", got)
	}

	off := routeserver.New(&routeserver.Config{
		Dir: t.TempDir(), Plugin: plugin, Log: testutil.Log(t), Off: true,
	})

	rec := requestTo(t, off, pickPath(1, revision), http.MethodPost, coui, file())
	if rec.Code != http.StatusServiceUnavailable ||
		!strings.Contains(rec.Body.String(), routeserver.RoutesOffReason) {
		t.Errorf("off: %d %q", rec.Code, rec.Body)
	}
}

// However many requests come, e.g. of another MSFS package, a route is
// picked once a second, and 60 times an hour, at most; the tray's aren't
// counted.
func TestPickLimits(t *testing.T) {
	t.Parallel()

	var flight fakeFlight

	s, _, _ := pickServer(t, &flight)
	revision := served(t, s).FormRevision

	synctest.Test(t, func(t *testing.T) {
		pick := func(number int) (int, string) {
			rec := requestTo(t, s, pickPath(number, revision), http.MethodPost, coui, file())

			return rec.Code, strings.TrimSpace(rec.Body.String())
		}

		if code, said := pick(2); code != http.StatusNoContent {
			t.Fatalf("first: %d %s", code, said)
		}

		if code, said := pick(3); code != http.StatusTooManyRequests ||
			said != pace.ErrTooSoon.Error() {
			t.Errorf("at once: %d %s", code, said)
		}

		done := 1

		for i := range 80 {
			time.Sleep(time.Second)

			if code, said := pick(2 + i%2); code == http.StatusNoContent {
				done++
			} else if said != routeserver.ErrTooManyPicks.Error() {
				t.Errorf("%d: %d %s", i, code, said)
			}
		}

		if done != 60 {
			t.Errorf("in an hour: %d", done)
		}

		err := s.PickRoute("the tray", 1, revision)
		if err != nil {
			t.Errorf("the tray's: %v", err)
		}
	})
}

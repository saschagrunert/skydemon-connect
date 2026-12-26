package routeserver_test

import (
	"context"
	"log"
	"math"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"testing/synctest"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/flightplan"
	"github.com/saschagrunert/skydemon-connect/internal/position"
	"github.com/saschagrunert/skydemon-connect/internal/route"
	"github.com/saschagrunert/skydemon-connect/internal/routeserver"
	"github.com/saschagrunert/skydemon-connect/internal/simbrief"
	"github.com/saschagrunert/skydemon-connect/internal/testutil"
)

// severalRoutes is the testdata's file of three routes: Kamenz to
// Bautzen, Bautzen to Rothenburg, Rothenburg to Kamenz.
const severalRoutes = "Kamenz - Rothenburg.flightplan"

// The starts of severalRoutes' routes.
const (
	kamenzLat, kamenzLon         = 51 + 17.0/60 + 48.0/3600, 14 + 7.0/60 + 42.0/3600
	bautzenLat, bautzenLon       = 51 + 11.0/60 + 36.0/3600, 14 + 31.0/60 + 12.0/3600
	rothenburgLat, rothenburgLon = 51 + 21.0/60 + 48.0/3600, 14 + 57.0/60
	// vorLat and vorLon are a VOR between Bautzen and Rothenburg, where
	// the sim has no airport.
	vorLat, vorLon = 51 + 16.0/60 + 45.5/3600, 14 + 44.0/60 + 17.7/3600
)

// fakeFlight is the sim's aircraft as Config.Flight tells it.
type fakeFlight struct {
	mu     sync.Mutex
	flight position.Flight
	ok     bool
}

func (f *fakeFlight) get() (position.Flight, bool) {
	f.mu.Lock()
	defer f.mu.Unlock()

	return f.flight, f.ok
}

// clockStep is more than a step of the clock, which on Windows moves only
// every 0.5 to 15.6 ms.
const clockStep = 20 * time.Millisecond

// later is a time clockStep after now, by the clock itself: it waits
// until then, so that what happened before it, e.g. a route chosen, is
// before it, also by a coarse clock.
func later() time.Time {
	start := time.Now()

	for time.Since(start) < clockStep {
		time.Sleep(time.Millisecond)
	}

	return time.Now()
}

// landed puts the aircraft on the ground at lat, lon, after a flight,
// since anything before, stopped there for a minute.
func (f *fakeFlight) landed(lat, lon float64) {
	f.touched(lat, lon, time.Minute)
}

// touched puts the aircraft on the ground at lat, lon, after a flight,
// since anything before, stopped there for stopped.
func (f *fakeFlight) touched(lat, lon float64, stopped time.Duration) {
	flew := later()

	f.mu.Lock()
	defer f.mu.Unlock()

	f.flight = position.Flight{
		Sample:     position.Sample{Lat: lat, Lon: lon, GSKnots: 5, OnGround: true},
		AirborneAt: flew,
		Stopped:    stopped,
		Live:       true,
	}
	f.ok = true
}

// stopFor stops the aircraft for stopped.
func (f *fakeFlight) stopFor(stopped time.Duration) {
	f.mu.Lock()
	defer f.mu.Unlock()

	f.flight.Stopped = stopped
}

// moved puts the aircraft on the ground at lat, lon without a flight.
func (f *fakeFlight) moved(lat, lon float64) {
	f.landed(lat, lon)

	f.mu.Lock()
	defer f.mu.Unlock()

	f.flight.AirborneAt = time.Time{}
}

// esc holds the flight in the sim's Esc menu: its last position stays,
// not live.
func (f *fakeFlight) esc() {
	f.mu.Lock()
	defer f.mu.Unlock()

	f.flight.Live = false
}

// fly takes the aircraft off the ground, since anything before.
func (f *fakeFlight) fly() {
	flew := later()

	f.mu.Lock()
	defer f.mu.Unlock()

	f.flight.Sample.OnGround, f.flight.Sample.GSKnots = false, 110
	f.flight.AirborneAt, f.flight.Stopped = flew, 0
}

// inAir puts the aircraft, placed, in the air at lat, lon, as the server
// finds it when started in flight.
func (f *fakeFlight) inAir(lat, lon float64) {
	f.mu.Lock()
	defer f.mu.Unlock()

	f.flight = position.Flight{
		Sample: position.Sample{Lat: lat, Lon: lon, GSKnots: 110}, Live: true, Placed: true,
	}
	f.ok = true
}

// pondFirst is a namer's names of points: the first named Pond.
func pondFirst(_, _ context.Context, points []route.Point) ([]route.Name, time.Duration) {
	names := make([]route.Name, len(points))
	names[0] = route.Name{Name: "Pond"}

	return names, 0
}

// Started in flight, e.g. after a crash, the server serves the route of a
// file of several that a plugin holds, by HoldsParam, rather than the
// first, which would replace the route flown: once, and not on the ground,
// where the position tells, nor after a route was chosen by it, nor one
// not of the file.
func TestHoldsInFlight(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()
	copyRoute(t, dir, severalRoutes, time.Now().Add(-time.Hour))

	start := func(flight *fakeFlight) (*routeserver.Server, *testutil.Buffer) {
		var out testutil.Buffer

		return routeserver.New(&routeserver.Config{
			Dir: dir, Plugin: plugin, Log: log.New(&out, "", 0), Flight: flight.get,
		}), &out
	}

	holding := func(s *routeserver.Server, id string) route.Route {
		t.Helper()

		return decode(t, get(t, s, routeserver.Addr, "/route?plugin="+plugin+"&"+
			routeserver.HoldsParam+"="+url.QueryEscape(id), coui))
	}

	// The IDs of the routes, as served at their starts.
	var atStart fakeFlight

	atStart.moved(bautzenLat, bautzenLon)

	ids, _ := start(&atStart)
	second := served(t, ids)

	atStart.moved(kamenzLat, kamenzLon)

	ids, _ = start(&atStart)
	first := served(t, ids)

	if first.RouteNumber != 1 || second.RouteNumber != 2 {
		t.Fatalf("routes %d and %d", first.RouteNumber, second.RouteNumber)
	}

	var flight fakeFlight

	flight.inAir(bautzenLat+0.1, bautzenLon)

	s, out := start(&flight)

	if got := holding(s, "other"); got.ID != first.ID {
		t.Errorf("another ID: route %d", got.RouteNumber)
	}

	if got := holding(s, second.ID); got.ID != second.ID {
		t.Errorf("held: route %d", got.RouteNumber)
	}

	if got := holding(s, first.ID); got.ID != second.ID {
		t.Errorf("held again: route %d", got.RouteNumber)
	}

	if want := "route: route 2 of 3 of " + severalRoutes + ", as the G1000 holds it, " +
		"started in flight\n"; strings.Count(out.String(), want) != 1 {
		t.Errorf("log:\n%s", out)
	}

	// On the ground the position tells, also once in the air again.
	flight.moved(bautzenLat+0.1, bautzenLon)

	s, _ = start(&flight)

	for _, air := range []bool{false, true} {
		if air {
			flight.inAir(bautzenLat+0.1, bautzenLon)
		}

		if got := holding(s, second.ID); got.ID != first.ID {
			t.Errorf("on the ground, in the air %v: route %d", air, got.RouteNumber)
		}
	}

	// Chosen by the position, at the start of the second route, it stays
	// in the air.
	flight.moved(bautzenLat, bautzenLon)

	s, _ = start(&flight)
	served(t, s)
	flight.inAir(bautzenLat+0.1, bautzenLon)

	if got := holding(s, first.ID); got.ID != second.ID {
		t.Errorf("chosen by the position: route %d", got.RouteNumber)
	}
}

// Restarted on the ground, the server didn't start in flight also where
// only a look saw the aircraft there, e.g. the tray's, and no plugin
// asked before it took off: the route a plugin holds then isn't adopted.
func TestHoldsGroundedByLook(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		dir := t.TempDir()
		copyRoute(t, dir, severalRoutes, time.Now().Add(-time.Hour))

		var atStart fakeFlight

		atStart.moved(bautzenLat, bautzenLon)

		second := served(t, routeserver.New(&routeserver.Config{
			Dir: dir, Plugin: plugin, Log: testutil.Log(t), Flight: atStart.get,
		}))
		if second.RouteNumber != 2 {
			t.Fatalf("route %d at its start", second.RouteNumber)
		}

		var (
			flight fakeFlight
			out    testutil.Buffer
		)

		flight.moved(bautzenLat+0.1, bautzenLon)

		s := routeserver.New(&routeserver.Config{
			Dir: dir, Plugin: plugin, Log: log.New(&out, "", 0), Flight: flight.get,
		})
		s.Status()
		synctest.Wait()

		flight.inAir(bautzenLat+0.1, bautzenLon)

		got := decode(t, get(t, s, routeserver.Addr, "/route?plugin="+plugin+"&"+
			routeserver.HoldsParam+"="+url.QueryEscape(second.ID), coui))
		if got.RouteNumber != 1 || strings.Contains(out.String(), "started in flight") {
			t.Errorf("route %d\n%s", got.RouteNumber, &out)
		}
	})
}

// The route adopted after a restart in flight, see TestHoldsInFlight, gets
// its names, as the route served at its start does: of a file of three
// routes and of one of two.
func TestHoldsInFlightNamed(t *testing.T) {
	t.Parallel()

	for _, routes := range []int{3, 2} {
		synctest.Test(t, func(t *testing.T) {
			dir := t.TempDir()
			path := copyRoute(t, dir, severalRoutes, time.Now().Add(-time.Hour))

			if routes == 2 {
				// Without the last route, Rothenburg to Kamenz.
				before, last, _ := strings.CutLast(testutil.ReadFile(t, path), "<Route ")
				_, after, _ := strings.Cut(last, "</Route>")
				testutil.WriteFileAt(t, path, before+after, time.Now().Add(-time.Hour))
			}

			var atStart fakeFlight

			atStart.moved(bautzenLat, bautzenLon)

			second := served(t, routeserver.New(&routeserver.Config{
				Dir: dir, Plugin: plugin, Log: testutil.Log(t), Flight: atStart.get,
			}))

			var flight fakeFlight

			flight.inAir(bautzenLat+0.2, bautzenLon+0.1)

			s := routeserver.New(&routeserver.Config{
				Dir: dir, Plugin: plugin, Log: testutil.Log(t), Flight: flight.get,
				Namers: []route.Namer{&funcNamer{names: pondFirst}},
			})
			startNamer(t, s)

			holding := func() route.Route {
				return decode(t, get(t, s, routeserver.Addr, "/route?plugin="+plugin+"&"+
					routeserver.HoldsParam+"="+url.QueryEscape(second.ID), coui))
			}

			holding()
			synctest.Wait()

			if got := holding(); second.RouteNumber != 2 || second.RouteCount != routes ||
				got.ID != second.ID || got.Points[0].Name != "Pond" {
				t.Errorf("%d routes: route %d, %q", routes, got.RouteNumber, got.Points[0].Name)
			}
		})
	}
}

// Restarted on the ground at the start of the route the G1000 holds,
// where the route before it starts too, after circuits, the server adopts
// it, also after a request that holds none, e.g. the EFB app's, and names
// it, as in TestHoldsInFlightNamed.
func TestHoldsOnGroundNamed(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		dir, _ := writeRoutes(t, routeXML("PrimaryRoute", kamenzXML, townXML, kamenzXML)+
			routeXML("Route", kamenzXML, bautzenXML))

		// The second route, served after the circuits.
		var flown fakeFlight

		flown.moved(kamenzLat, kamenzLon)

		before := routeserver.New(&routeserver.Config{
			Dir: dir, Plugin: plugin, Log: testutil.Log(t), Flight: flown.get,
		})
		served(t, before)
		flown.landed(kamenzLat, kamenzLon)

		second := served(t, before)
		if second.RouteNumber != 2 {
			t.Fatalf("route %d after the circuits", second.RouteNumber)
		}

		var (
			flight fakeFlight
			out    testutil.Buffer
		)

		flight.moved(kamenzLat, kamenzLon)

		s := routeserver.New(&routeserver.Config{
			Dir: dir, Plugin: plugin, Log: log.New(&out, "", 0), Flight: flight.get,
			Namers: []route.Namer{&funcNamer{names: pondFirst}},
		})
		startNamer(t, s)

		if got := served(t, s); got.RouteNumber != 1 {
			t.Errorf("holding none: route %d", got.RouteNumber)
		}

		holding := func() route.Route {
			return decode(t, get(t, s, routeserver.Addr, "/route?plugin="+plugin+"&"+
				routeserver.HoldsParam+"="+url.QueryEscape(second.ID), coui))
		}

		holding()
		synctest.Wait()

		if got := holding(); got.ID != second.ID || got.Points[0].Name != "Pond" {
			t.Errorf("route %d, %q", got.RouteNumber, got.Points[0].Name)
		}

		if want := "route: route 2 of 2 of " + severalRoutes + ", as the G1000 holds it, " +
			"at its start\n"; strings.Count(out.String(), want) != 1 {
			t.Errorf("log:\n%s", &out)
		}
	})
}

// Restarted on the ground at the end of the route the G1000 holds, back
// at Kamenz on the second route of a plan from there to Bautzen, back and
// on to Rothenburg, before the server went on, it adopts that route, the
// one flown, and names it, as in TestHoldsOnGroundNamed. The next look
// goes on from it to the third, named too: not to the first, which starts
// there as well, and which the G1000 would load over the one flown. The
// third follows none: the server saw no flight of the second.
func TestHoldsAtEndNamed(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		dir, _ := writeRoutes(t, routeXML("PrimaryRoute", kamenzXML, bautzenXML)+
			routeXML("Route", bautzenXML, kamenzXML)+routeXML("Route", kamenzXML, rothenburgXML))

		// The second route, as served at its start.
		var flown fakeFlight

		flown.moved(bautzenLat, bautzenLon)

		second := served(t, routeserver.New(&routeserver.Config{
			Dir: dir, Plugin: plugin, Log: testutil.Log(t), Flight: flown.get,
		}))
		if second.RouteNumber != 2 {
			t.Fatalf("route %d at its start", second.RouteNumber)
		}

		var (
			flight fakeFlight
			out    testutil.Buffer
		)

		flight.moved(kamenzLat, kamenzLon)

		s := routeserver.New(&routeserver.Config{
			Dir: dir, Plugin: plugin, Log: log.New(&out, "", 0), Flight: flight.get,
			Namers: []route.Namer{&funcNamer{names: pondFirst}},
		})
		startNamer(t, s)

		holding := func() route.Route {
			return decode(t, get(t, s, routeserver.Addr, "/route?plugin="+plugin+"&"+
				routeserver.HoldsParam+"="+url.QueryEscape(second.ID), coui))
		}

		if got := holding(); got.ID != second.ID {
			t.Errorf("held at its end: route %d", got.RouteNumber)
		}

		synctest.Wait()

		// Its names, in the sim's Esc menu, where no look goes on.
		flight.esc()

		if got := holding(); got.ID != second.ID || got.Points[0].Name != "Pond" {
			t.Errorf("held at its end, named: route %d, %q", got.RouteNumber, got.Points[0].Name)
		}

		flight.moved(kamenzLat, kamenzLon)
		holding()
		synctest.Wait()

		if got := holding(); got.RouteNumber != 3 || got.Points[0].Name != "Pond" ||
			got.Follows != "" {
			t.Errorf("then: route %d, %q, following %q", got.RouteNumber, got.Points[0].Name,
				got.Follows)
		}

		for _, want := range []string{
			"route: route 2 of 3 of " + severalRoutes + ", as the G1000 holds it, at its end\n",
			"route: route 3 of 3 of " + severalRoutes + ", as the aircraft is on the ground at " +
				"its start\n",
		} {
			if strings.Count(out.String(), want) != 1 {
				t.Errorf("no %q, once, in the log:\n%s", want, &out)
			}
		}
	})
}

// Restarted at Bautzen, flown to twice, at the end of the last route, from
// Kamenz there, on to Rothenburg and back, the server serves the second at
// once, the one that starts there: not first the third, which the G1000
// holds, from which the next look would go back to it, so that the EFB app
// would set up the cockpit twice.
func TestHoldsAtLastEnd(t *testing.T) {
	t.Parallel()

	dir, _ := writeRoutes(t, routeXML("PrimaryRoute", kamenzXML, bautzenXML)+
		routeXML("Route", bautzenXML, rothenburgXML)+
		routeXML("Route", rothenburgXML, bautzenXML))

	// The third route, as served at its start.
	var flown fakeFlight

	flown.moved(rothenburgLat, rothenburgLon)

	third := served(t, routeserver.New(&routeserver.Config{
		Dir: dir, Plugin: plugin, Log: testutil.Log(t), Flight: flown.get,
	}))
	if third.RouteNumber != 3 {
		t.Fatalf("route %d at its start", third.RouteNumber)
	}

	var flight fakeFlight

	flight.moved(bautzenLat, bautzenLon)

	s := routeserver.New(&routeserver.Config{
		Dir: dir, Plugin: plugin, Log: testutil.Log(t), Flight: flight.get,
	})

	for range 3 {
		got := decode(t, get(t, s, routeserver.Addr, "/route?plugin="+plugin+"&"+
			routeserver.HoldsParam+"="+url.QueryEscape(third.ID), coui))
		if got.RouteNumber != 2 || got.Follows != "" {
			t.Errorf("route %d following %q", got.RouteNumber, got.Follows)
		}
	}
}

// Restarted on the ground at Bautzen, a middle stop of a plan from Kamenz
// there, on to Rothenburg, back and to Kamenz, the server adopts the route
// the G1000 holds, the third, flown there, or already the fourth, whether
// the sim's position or the G1000 comes first: not the second, flown
// before, which is the file's first that starts there.
func TestHoldsAtMiddleStop(t *testing.T) {
	t.Parallel()

	dir, _ := writeRoutes(t, routeXML("PrimaryRoute", kamenzXML, bautzenXML)+
		routeXML("Route", bautzenXML, rothenburgXML)+
		routeXML("Route", rothenburgXML, bautzenXML)+routeXML("Route", bautzenXML, kamenzXML))

	var flown fakeFlight

	before := routeserver.New(&routeserver.Config{
		Dir: dir, Plugin: plugin, Log: testutil.Log(t), Flight: flown.get,
	})

	flown.moved(rothenburgLat, rothenburgLon)

	third := served(t, before)

	flown.landed(bautzenLat, bautzenLon)

	fourth := served(t, before)

	for _, tc := range []struct {
		held route.Route
		want []int
	}{{third, []int{3, 4, 4}}, {fourth, []int{4, 4, 4}}} {
		for _, positionFirst := range []bool{true, false} {
			var flight fakeFlight

			s := routeserver.New(&routeserver.Config{
				Dir: dir, Plugin: plugin, Log: testutil.Log(t), Flight: flight.get,
			})

			if positionFirst {
				flight.moved(bautzenLat, bautzenLon)
			}

			got := make([]int, 0, len(tc.want))

			for range tc.want {
				r := decode(t, get(t, s, routeserver.Addr, "/route?plugin="+plugin+"&"+
					routeserver.HoldsParam+"="+url.QueryEscape(tc.held.ID), coui))
				got = append(got, r.RouteNumber)

				flight.moved(bautzenLat, bautzenLon)
			}

			if !slices.Equal(got, tc.want) {
				t.Errorf("route %d held, the position first %v: routes %v, want %v",
					tc.held.RouteNumber, positionFirst, got, tc.want)
			}
		}
	}
}

// A plan of one route saved anew where that route ends, with the next
// flight added, serves the next route at once, also to the G1000, which
// still holds the first: no route held is adopted over it. Flown while
// the server ran, the first is the route flown, which the next follows:
// the server saw the flight, so it didn't start after it. That goes for a
// flight, whose route held ends there, see TestHoldsAtEndNamed, and for a
// circuit, whose route held starts there too, see TestHoldsOnGroundNamed.
// Once a new flight began there in the sim, the one flown is forgotten:
// the position chooses the next route, which follows none.
func TestHoldsOneRouteExtended(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		name     string
		flown    string
		next     string
		lat, lon float64
		// anew: a new flight began in the sim after the landing.
		anew bool
	}{
		{
			"a flight", routeXML("PrimaryRoute", kamenzXML, bautzenXML),
			routeXML("Route", bautzenXML, rothenburgXML), bautzenLat, bautzenLon, false,
		},
		{
			"a circuit", routeXML("PrimaryRoute", kamenzXML, townXML, kamenzXML),
			routeXML("Route", kamenzXML, bautzenXML), kamenzLat, kamenzLon, false,
		},
		{
			"a new flight at its end", routeXML("PrimaryRoute", kamenzXML, bautzenXML),
			routeXML("Route", bautzenXML, rothenburgXML), bautzenLat, bautzenLon, true,
		},
	} {
		dir, path := writeRoutes(t, tc.flown)

		var (
			flight fakeFlight
			out    testutil.Buffer
		)

		s := routeserver.New(&routeserver.Config{
			Dir: dir, Plugin: plugin, Log: log.New(&out, "", 0), Flight: flight.get,
		})

		flight.moved(kamenzLat, kamenzLon)

		first := served(t, s)
		if first.RouteCount != 1 {
			t.Fatalf("%s: %d routes", tc.name, first.RouteCount)
		}

		holding := func() route.Route {
			return decode(t, get(t, s, routeserver.Addr, "/route?plugin="+plugin+"&"+
				routeserver.HoldsParam+"="+url.QueryEscape(first.ID), coui))
		}

		flight.fly()
		holding()
		flight.landed(tc.lat, tc.lon)
		holding()

		follows := first.ID

		if tc.anew {
			flight.moved(tc.lat, tc.lon)
			holding()

			follows = ""
		}

		saveRoutes(t, path, tc.flown+tc.next)

		for range 2 {
			if got := holding(); got.RouteNumber != 2 || got.RouteCount != 2 ||
				got.Follows != follows {
				t.Errorf("%s: route %d of %d following %q, want 2 of 2 following %q",
					tc.name, got.RouteNumber, got.RouteCount, got.Follows, follows)
			}
		}

		if strings.Contains(out.String(), "holds it") {
			t.Errorf("%s: log:\n%s", tc.name, &out)
		}
	}
}

// A plan of one route saved anew as part of a longer plan, on the ground
// where that route ends, not flown while the server ran, starts over by
// the aircraft's position, as any file saved anew there: the server
// serves the first route, where that one starts there and where no route
// does. The route the G1000 held before the save, which ends there, isn't
// adopted over it, as it is after a restart, see TestHoldsAtEndNamed: it
// would lead on to the route after it, or stay, and the first would never
// come.
func TestHoldsNotOnceStartedOver(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		name   string
		saved  string
		routes int
	}{
		// Back to Kamenz first, then the route held, and on to Rothenburg.
		{
			"the first route starts there",
			routeXML("PrimaryRoute", bautzenXML, kamenzXML) +
				routeXML("Route", kamenzXML, bautzenXML) +
				routeXML("Route", bautzenXML, rothenburgXML), 3,
		},
		// Circuits at Kamenz first, then the route held.
		{
			"no route starts there",
			routeXML("PrimaryRoute", kamenzXML, townXML, kamenzXML) +
				routeXML("Route", kamenzXML, bautzenXML), 2,
		},
	} {
		dir, path := writeRoutes(t, routeXML("PrimaryRoute", kamenzXML, bautzenXML))

		var (
			flight fakeFlight
			out    testutil.Buffer
		)

		// At Bautzen, where the route ends, as the server starts.
		flight.moved(bautzenLat, bautzenLon)

		s := routeserver.New(&routeserver.Config{
			Dir: dir, Plugin: plugin, Log: log.New(&out, "", 0), Flight: flight.get,
		})

		held := served(t, s)
		if held.RouteCount != 1 {
			t.Fatalf("%s: %d routes", tc.name, held.RouteCount)
		}

		holding := func() route.Route {
			return decode(t, get(t, s, routeserver.Addr, "/route?plugin="+plugin+"&"+
				routeserver.HoldsParam+"="+url.QueryEscape(held.ID), coui))
		}

		holding()
		saveRoutes(t, path, tc.saved)

		for range 2 {
			if got := holding(); got.RouteNumber != 1 || got.RouteCount != tc.routes {
				t.Errorf("%s: route %d of %d, want 1 of %d", tc.name, got.RouteNumber,
					got.RouteCount, tc.routes)
			}
		}

		if strings.Contains(out.String(), "holds it") {
			t.Errorf("%s: log:\n%s", tc.name, &out)
		}
	}
}

// served is the route served to the G1000.
func served(t *testing.T, s *routeserver.Server) route.Route {
	t.Helper()

	return decode(t, get(t, s, routeserver.Addr, "/route?plugin="+plugin, coui))
}

// cruiseOf is the name of r's cruise profile, "" without its aircraft.
func cruiseOf(r *route.Route) string {
	if r.Performance == nil {
		return ""
	}

	return r.Performance.Cruise
}

// A file of several routes, one for each flight of a plan with several
// landings, serves one route: the first, until the aircraft is on the
// ground at the start of another, e.g. after landing where the next one
// starts; in flight it stays. Each has its own ID, and is said in the log,
// and the forms and the plan for MSFS are of it.
func TestSeveralRoutes(t *testing.T) {
	t.Parallel()

	// SkyDemon's folders, with the aircraft the routes refer to.
	docs := t.TempDir()
	dir, aircraft := filepath.Join(docs, "Routes"), filepath.Join(docs, "Aircraft")

	for _, d := range []string{dir, aircraft} {
		err := os.Mkdir(d, 0o700)
		if err != nil {
			t.Fatal(err)
		}
	}

	copyRoute(t, aircraft, "Diamond DA40D (D-EXXX).aircraft", time.Now().Add(-time.Hour))
	copyRoute(t, dir, severalRoutes, time.Now().Add(-time.Hour))

	var (
		out    testutil.Buffer
		flight fakeFlight
	)

	s := routeserver.New(
		&routeserver.Config{
			Dir:      dir,
			Plugin:   plugin,
			Log:      log.New(&out, "", 0),
			Flight:   flight.get,
			Airports: airports,
			Open:     (&opener{}).open,
		},
	)

	first := served(t, s)
	if first.Name != "Kamenz - Rothenburg" || first.RouteNumber != 1 || first.RouteCount != 3 ||
		first.LevelFt != 2500 || !first.VFR || len(first.Points) != 3 {
		t.Fatalf("first %+v", first)
	}

	flight.landed(bautzenLat, bautzenLon)

	second := served(t, s)
	if second.RouteNumber != 2 || second.RouteCount != 3 || second.ID == first.ID ||
		second.LevelFt != 5500 || !second.FlightLevel || second.VFR ||
		cruiseOf(&second) != "65 %" || second.Loads[0].Amount != 100 {
		t.Fatalf("second %+v", second)
	}

	for _, want := range []string{
		"route: Kamenz - Rothenburg.flightplan: 3 routes, one for each flight",
		"route: route 2 of 3 of Kamenz - Rothenburg.flightplan, as the aircraft is on the " +
			"ground at its start",
		`route: "Kamenz - Rothenburg (route 2 of 3)", 3 points, for the G1000`,
		// Once, as the routes share it.
		"route: Kamenz - Rothenburg.flightplan: aircraft D-EXXX from ",
		// The third's own profile.
		`route: route 3 of 3 of Kamenz - Rothenburg.flightplan: aircraft D-EXXX has no cruise ` +
			`profile "99 %", using "55 %" instead`,
	} {
		if strings.Count(out.String(), want) != 1 {
			t.Errorf("no %q in the log:\n%s", want, out.String())
		}
	}

	// The tray names the route served, by its file's name, without the
	// sim's airports at its aerodromes.
	routeserver.SetServing(s, true)

	if got := s.Status(); got != "Route: Kamenz - Rothenburg (route 2 of 3)" {
		t.Errorf("status %q", got)
	}

	form, err := s.VATSIM(time.Now())
	if err != nil || !strings.Contains(form, "&altitude=5500&") {
		t.Errorf("VATSIM's form %s, %v", form, err)
	}

	plan, err := s.MSFSPlan()
	if err != nil || plan.Name != "Kamenz - Rothenburg (route 2 of 3)" ||
		!strings.Contains(string(plan.Data), "<Title>Kamenz - Rothenburg (route 2 of 3)</Title>") {
		t.Errorf("plan for MSFS %+v, %v", plan, err)
	}

	// In flight, and landed at the first route's start, where no later
	// one starts, the route flown stays.
	flight.fly()

	if got := served(t, s); got.ID != second.ID {
		t.Errorf("in flight: route %d", got.RouteNumber)
	}

	flight.landed(kamenzLat, kamenzLon)

	if got := served(t, s); got.ID != second.ID {
		t.Errorf("landed elsewhere: route %d", got.RouteNumber)
	}

	var there fakeFlight

	// Read again, as by another server, each route keeps its ID.
	again := routeserver.New(
		&routeserver.Config{
			Dir:    dir,
			Plugin: plugin,
			Log:    log.New(&testutil.Buffer{}, "", 0),
			Flight: there.get,
		},
	)

	if got := served(t, again); got.ID != first.ID {
		t.Errorf("first again: %+v", got)
	}

	there.landed(bautzenLat, bautzenLon)

	if got := served(t, again); got.ID != second.ID || got.Follows != first.ID {
		t.Errorf("second again: %+v", got)
	}
}

// After landing at the next route's start the route flown stays until
// the aircraft has stopped there for 20 s, below 30 kt on the ground: a
// touch and go, a bounced landing or a go-around after touching down,
// also one slower than 30 kt for a while, changes nothing, for the
// G1000, the EFB app and the forms alike. Then the next route follows
// the one flown; started there without a flight, it follows none.
func TestSeveralRoutesTouchAndGo(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()
	copyRoute(t, dir, severalRoutes, time.Now().Add(-time.Hour))

	var flight fakeFlight

	s := routeserver.New(
		&routeserver.Config{
			Dir:      dir,
			Plugin:   plugin,
			Log:      log.New(&testutil.Buffer{}, "", 0),
			Flight:   flight.get,
			Airports: airports,
			Open:     (&opener{}).open,
		},
	)

	first := served(t, s)
	if first.Follows != "" {
		t.Errorf("the first follows %q", first.Follows)
	}

	// Slower than 30 kt on the ground for less than 20 s, then off again.
	for _, stopped := range []time.Duration{0, time.Second, 20*time.Second - time.Millisecond} {
		flight.touched(bautzenLat, bautzenLon, stopped)

		if got := served(t, s); got.ID != first.ID || got.Follows != "" {
			t.Errorf("stopped for %v: route %d", stopped, got.RouteNumber)
		}

		if efb := decode(t, get(t, s, routeserver.Addr, "/route", coui)); efb.ID != first.ID {
			t.Errorf("stopped for %v: route %d for the EFB app", stopped, efb.RouteNumber)
		}

		form, err := s.VATSIM(time.Now())
		if err != nil || !strings.Contains(form, "&altitude=2500&") {
			t.Errorf("stopped for %v: VATSIM's form %s, %v", stopped, form, err)
		}

		flight.fly()

		if got := served(t, s); got.ID != first.ID {
			t.Errorf("gone around after %v: route %d", stopped, got.RouteNumber)
		}
	}

	// Landed, and stopped: route 2 after 20 s.
	flight.touched(bautzenLat, bautzenLon, 10*time.Second)

	if got := served(t, s); got.ID != first.ID {
		t.Errorf("stopped for 10 s: route %d", got.RouteNumber)
	}

	flight.stopFor(20 * time.Second)

	second := served(t, s)
	if second.RouteNumber != 2 || second.Follows != first.ID {
		t.Errorf("stopped for 20 s: route %d, following %q", second.RouteNumber, second.Follows)
	}

	if efb := decode(t, get(t, s, routeserver.Addr, "/route", coui)); efb.ID != second.ID {
		t.Errorf("stopped for 20 s: route %d for the EFB app", efb.RouteNumber)
	}

	// Taken off from there: route 2 is flown, and follows the first still.
	flight.fly()

	if got := served(t, s); got.ID != second.ID || got.Follows != first.ID {
		t.Errorf("route 2 flown: route %d, following %q", got.RouteNumber, got.Follows)
	}

	// Moved to route 1's start: route 1, which follows none.
	flight.moved(kamenzLat, kamenzLon)

	if got := served(t, s); got.ID != first.ID || got.Follows != "" {
		t.Errorf("moved to route 1's start: route %d, following %q", got.RouteNumber, got.Follows)
	}

	// Saved anew unchanged at its start, the route served still follows
	// the one before it, as without the save.
	flight.landed(bautzenLat, bautzenLon)

	if got := served(t, s); got.ID != second.ID || got.Follows != first.ID {
		t.Errorf("landed again: route %d, following %q", got.RouteNumber, got.Follows)
	}

	copyRoute(t, dir, severalRoutes, time.Now())

	if got := served(t, s); got.ID != second.ID || got.Follows != first.ID {
		t.Errorf("saved anew: route %d, following %q", got.RouteNumber, got.Follows)
	}

	var there fakeFlight

	// A flight started at route 2's start: it follows none.
	other := routeserver.New(
		&routeserver.Config{
			Dir:    dir,
			Plugin: plugin,
			Log:    log.New(&testutil.Buffer{}, "", 0),
			Flight: there.get,
		},
	)
	there.moved(bautzenLat, bautzenLon)

	if got := served(t, other); got.ID != second.ID || got.Follows != "" {
		t.Errorf("started at route 2's start: route %d, following %q", got.RouteNumber, got.Follows)
	}
}

// A route's ID is its own, by what it holds: the same alone in a file and
// with routes added or removed before it, as with older versions, but
// another for each of identical routes of a file.
func TestSeveralRoutesIDs(t *testing.T) {
	t.Parallel()

	b, err := os.ReadFile(filepath.Join("..", "flightplan", "testdata", severalRoutes))
	if err != nil {
		t.Fatal(err)
	}

	text := string(b)
	others := regexp.MustCompile(`(?s)\s*<Route .*</Route>`)
	primary := regexp.MustCompile(`(?s)<PrimaryRoute .*</PrimaryRoute>`).FindString(text)

	kamenz, bautzen, rothenburg := [2]float64{kamenzLat, kamenzLon},
		[2]float64{bautzenLat, bautzenLon}, [2]float64{rothenburgLat, rothenburgLon}

	// ids are the IDs of the routes of a file of text, served one after
	// the other as the aircraft lands at each of the starts.
	ids := func(text string, starts ...[2]float64) []string {
		t.Helper()

		dir := t.TempDir()

		err := os.WriteFile(filepath.Join(dir, severalRoutes), []byte(text), 0o600)
		if err != nil {
			t.Fatal(err)
		}

		var flight fakeFlight

		s := routeserver.New(
			&routeserver.Config{
				Dir:    dir,
				Plugin: plugin,
				Log:    log.New(&testutil.Buffer{}, "", 0),
				Flight: flight.get,
			},
		)

		out := make([]string, 0, len(starts))

		for i, at := range starts {
			flight.landed(at[0], at[1])

			got := served(t, s)
			if got.RouteNumber != i+1 {
				t.Fatalf("route %d at start %d", got.RouteNumber, i+1)
			}

			out = append(out, got.ID)
		}

		return out
	}

	first := strings.ReplaceAll(primary, "PrimaryRoute", "Route")
	// Circuits at Kamenz, from the first route.
	circuit := strings.ReplaceAll(first, `To="`+bautzenXML+`"`, `To="`+kamenzXML+`"`)

	several := ids(text, kamenz, bautzen, rothenburg)
	alone := ids(others.ReplaceAllString(text, ""), kamenz)
	twice := ids(others.ReplaceAllString(text, "\n"+first), kamenz, kamenz)
	thrice := ids(others.ReplaceAllString(text, "\n"+first+"\n"+first), kamenz, kamenz, kamenz)
	added := ids(strings.Replace(text, "</PrimaryRoute>", "</PrimaryRoute>\n"+circuit, 1),
		kamenz, kamenz, bautzen, rothenburg)

	if several[0] == several[1] || several[1] == several[2] || several[0] == several[2] ||
		alone[0] != several[0] || twice[0] != several[0] || twice[1] == twice[0] ||
		thrice[1] != twice[1] || thrice[2] == thrice[1] || thrice[2] == thrice[0] {
		t.Errorf("IDs %v, alone %v, twice %v, thrice %v", several, alone, twice, thrice)
	}

	if added[0] != several[0] || added[2] != several[1] || added[3] != several[2] ||
		added[1] == added[0] {
		t.Errorf("IDs with a route added %v, without %v", added, several)
	}

	// The first's ID is that of a route alone in a file, as of older
	// versions: its hash of the points, the levels and the rules only.
	if want := "1a2e98198ef5b7cf"; several[0] != want {
		t.Errorf("the first's ID %s, want %s", several[0], want)
	}
}

// The route plugin and the GTN get the route flown: Watch hands on a route
// as another of the file's is served, with the file's routes, in its
// order, the one served among them as handed on.
func TestSeveralRoutesWatch(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()
	copyRoute(t, dir, severalRoutes, time.Now().Add(-time.Hour))

	var flight fakeFlight

	s := routeserver.New(
		&routeserver.Config{Dir: dir, Plugin: plugin, Log: testutil.Log(t), Flight: flight.get},
	)

	got := watch(t, s, func(r *route.Route, file []*route.Route) []int {
		numbers := []int{r.RouteNumber}
		for _, f := range file {
			if f.ID == r.ID && f != r {
				numbers = append(numbers, 0)
			} else {
				numbers = append(numbers, f.RouteNumber)
			}
		}

		return numbers
	})

	for _, want := range []int{1, 2} {
		select {
		case n := <-got:
			if !slices.Equal(n, []int{want, 1, 2, 3}) {
				t.Fatalf("route and file %v, want route %d of 1, 2 and 3", n, want)
			}
		case <-time.After(10 * time.Second):
			t.Fatalf("no route %d", want)
		}

		flight.landed(bautzenLat, bautzenLon)
	}
}

// A file saved anew starts over from its first route, then chosen by
// where the aircraft is, also in the Esc menu by its last position; but
// saved anew in flight, also in the Esc menu, it keeps the route flown,
// found by its points, also with routes added or removed before it, and
// after a load or the folder failed meanwhile.
func TestSeveralRoutesSavedAgain(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()
	saved := time.Now().Add(-time.Hour)
	path := copyRoute(t, dir, severalRoutes, saved)

	b, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}

	text := string(b)
	primary := regexp.MustCompile(`(?s)<PrimaryRoute .*</PrimaryRoute>`).FindString(text)
	// The first route as a later one, and the second as the primary one.
	first := strings.ReplaceAll(primary, "PrimaryRoute", "Route")
	second := regexp.MustCompile(`(?s)<Route .*?</Route>`).FindString(text)

	var flight fakeFlight

	s := routeserver.New(
		&routeserver.Config{Dir: dir, Plugin: plugin, Log: testutil.Log(t), Flight: flight.get},
	)

	flight.landed(bautzenLat, bautzenLon)

	if got := served(t, s); got.RouteNumber != 2 {
		t.Fatalf("route %d", got.RouteNumber)
	}

	// save saves the file anew, as text, else as it is.
	save := func(text string) {
		t.Helper()

		saved = saved.Add(time.Minute)

		err := os.WriteFile(path, []byte(text), 0o600)
		if err == nil {
			err = os.Chtimes(path, saved, saved)
		}

		if err != nil {
			t.Fatal(err)
		}
	}

	// halfSaved saves half the file, as SkyDemon may be read writing it,
	// which fails to load.
	halfSaved := func() {
		save(text[:len(text)/2])

		if rec := get(t, s, routeserver.Addr, "/route?plugin="+plugin, coui); rec.Code != 200 {
			t.Errorf("held: %d", rec.Code)
		}
	}

	// folderGone takes the routes folder away for a request, which gets
	// the route before, held.
	folderGone := func() {
		err := os.Rename(dir, dir+"-gone")
		if err != nil {
			t.Fatal(err)
		}

		if rec := get(t, s, routeserver.Addr, "/route?plugin="+plugin, coui); rec.Code != 200 {
			t.Errorf("without the folder: %d", rec.Code)
		}

		err = os.Rename(dir+"-gone", dir)
		if err != nil {
			t.Fatal(err)
		}
	}

	for _, tc := range []struct {
		name string
		// at: where the aircraft is, before it's saved anew; failed, if
		// set, makes a load fail before.
		at, failed func()
		text       string
		want       int
	}{
		{"in flight", flight.fly, nil, text, 2},
		{"in the Esc menu, in flight", func() { flight.fly(); flight.esc() }, nil, text, 2},
		{
			"with a route added before it, in flight", flight.fly, nil,
			strings.Replace(text, "</PrimaryRoute>", "</PrimaryRoute>\n"+first, 1), 3,
		},
		{
			"with the first removed, in flight", flight.fly, nil,
			strings.Replace(strings.Replace(text, primary, "", 1), second,
				strings.ReplaceAll(second, "Route", "PrimaryRoute"), 1), 1,
		},
		{"as before, in flight", flight.fly, nil, text, 2},
		{"after a load failed, in flight", flight.fly, halfSaved, text, 2},
		{"after the folder failed, in flight", flight.fly, folderGone, text, 2},
		{
			"after a load failed, with a route added, in flight", flight.fly, halfSaved,
			strings.Replace(text, "</PrimaryRoute>", "</PrimaryRoute>\n"+first, 1), 3,
		},
		// The same start, after a flight: the first, as for a new file.
		{"at the first's start", func() { flight.landed(kamenzLat, kamenzLon) }, nil, text, 1},
		{"at the third's start", func() { flight.landed(rothenburgLat, rothenburgLon) }, nil, text, 3},
		{
			"at the third's start, in the Esc menu",
			func() { flight.landed(rothenburgLat, rothenburgLon); flight.esc() }, nil, text, 3,
		},
		{
			"moved to the third's start, in the Esc menu",
			func() { flight.moved(rothenburgLat, rothenburgLon); flight.esc() }, nil, text, 3,
		},
		{"on the ground elsewhere", func() { flight.landed(50, 10) }, nil, text, 1},
		{
			"with a route added, on the ground", func() { flight.landed(bautzenLat, bautzenLon) }, nil,
			strings.Replace(text, "</PrimaryRoute>", "</PrimaryRoute>\n"+first, 1), 3,
		},
		{
			"without a flight", func() {
				flight.mu.Lock()
				flight.ok = false
				flight.mu.Unlock()
			},
			nil, text, 1,
		},
	} {
		// From the second route served, at its start.
		flight.landed(bautzenLat, bautzenLon)
		save(text)

		if got := served(t, s); got.RouteNumber != 2 {
			t.Fatalf("%s: route %d before", tc.name, got.RouteNumber)
		}

		tc.at()

		if tc.failed != nil {
			tc.failed()
		}

		save(tc.text)

		got := served(t, s)
		if got.RouteNumber != tc.want {
			t.Errorf("%s: route %d, want %d", tc.name, got.RouteNumber, tc.want)
		}
	}
}

// A file read again unchanged, as its aircraft changed, keeps the route
// served, also on the ground away from any start.
// The file read again unchanged, as its aircraft changed, the next route
// still follows the one flown.
func TestSeveralRoutesAircraftChangedFollows(t *testing.T) {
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
	file := copyRoute(t, aircraft, "Diamond DA40D (D-EXXX).aircraft", then)
	copyRoute(t, dir, severalRoutes, then)

	var flight fakeFlight

	s := routeserver.New(
		&routeserver.Config{Dir: dir, Plugin: plugin, Log: testutil.Log(t), Flight: flight.get},
	)

	flight.moved(kamenzLat, kamenzLon)

	first := served(t, s)

	flight.fly()
	flight.landed(bautzenLat, bautzenLon)

	if got := served(t, s); got.RouteNumber != 2 || got.Follows != first.ID {
		t.Fatalf("route %d following %q", got.RouteNumber, got.Follows)
	}

	err := os.Chtimes(file, then.Add(time.Minute), then.Add(time.Minute))
	if err != nil {
		t.Fatal(err)
	}

	if got := served(t, s); got.RouteNumber != 2 || got.Follows != first.ID {
		t.Errorf("aircraft changed: route %d following %q, want 2 following %q",
			got.RouteNumber, got.Follows, first.ID)
	}
}

func TestSeveralRoutesAircraftChanged(t *testing.T) {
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
	file := copyRoute(t, aircraft, "Diamond DA40D (D-EXXX).aircraft", then)
	copyRoute(t, dir, severalRoutes, then)

	var (
		out    testutil.Buffer
		flight fakeFlight
	)

	s := routeserver.New(
		&routeserver.Config{
			Dir:    dir,
			Plugin: plugin,
			Log:    log.New(&out, "", 0),
			Flight: flight.get,
		},
	)

	flight.landed(bautzenLat, bautzenLon)

	if got := served(t, s); got.RouteNumber != 2 {
		t.Fatalf("route %d", got.RouteNumber)
	}

	flight.landed(50, 10)

	err := os.Chtimes(file, then.Add(time.Minute), then.Add(time.Minute))
	if err != nil {
		t.Fatal(err)
	}

	if got := served(t, s); got.RouteNumber != 2 ||
		strings.Count(out.String(), "aircraft D-EXXX from") != 2 {
		t.Errorf("route %d, log:\n%s", got.RouteNumber, out.String())
	}
}

// A route SkyDemon saved without points, e.g. while still being planned,
// is left out, as the log says, and the others are served by their
// numbers in the file.
func TestSeveralRoutesOneLeftOut(t *testing.T) {
	t.Parallel()

	b, err := os.ReadFile(filepath.Join("..", "flightplan", "testdata", severalRoutes))
	if err != nil {
		t.Fatal(err)
	}

	dir := t.TempDir()
	text := strings.Replace(string(b), "</DivelementsFlightPlanner>",
		`<Route Start="N511748.00 E0140742.00" StartType="Aerodrome" />`+
			"</DivelementsFlightPlanner>", 1)

	err = os.WriteFile(filepath.Join(dir, severalRoutes), []byte(text), 0o600)
	if err != nil {
		t.Fatal(err)
	}

	var (
		out    testutil.Buffer
		flight fakeFlight
	)

	s := routeserver.New(
		&routeserver.Config{
			Dir:    dir,
			Plugin: plugin,
			Log:    log.New(&out, "", 0),
			Flight: flight.get,
		},
	)

	flight.landed(rothenburgLat, rothenburgLon)

	got := served(t, s)
	if got.RouteNumber != 3 || got.RouteCount != 4 || !strings.Contains(out.String(),
		"route: Kamenz - Rothenburg.flightplan: route 4: a route needs at least two points; "+
			"left out, the others are served") ||
		!strings.Contains(out.String(), "route: Kamenz - Rothenburg.flightplan: 4 routes,") {
		t.Errorf("route %d of %d, log:\n%s", got.RouteNumber, got.RouteCount, out.String())
	}
}

// Of two routes the same, the one flown stays when the file is saved anew
// in flight, not the first like it, and so does the one served at its
// start on the ground, e.g. the flight after circuits changed.
func TestSeveralRoutesSavedAgainSame(t *testing.T) {
	t.Parallel()

	b, err := os.ReadFile(filepath.Join("..", "flightplan", "testdata", severalRoutes))
	if err != nil {
		t.Fatal(err)
	}

	text := string(b)
	primary := regexp.MustCompile(`(?s)<PrimaryRoute .*</PrimaryRoute>`).FindString(text)
	text = regexp.MustCompile(`(?s)\s*<Route .*</Route>`).ReplaceAllString(text,
		"\n"+strings.ReplaceAll(primary, "PrimaryRoute", "Route"))

	dir := t.TempDir()
	path := filepath.Join(dir, severalRoutes)
	saved := time.Now().Add(-time.Hour)

	save := func() {
		t.Helper()

		saved = saved.Add(time.Minute)

		err := os.WriteFile(path, []byte(text), 0o600)
		if err == nil {
			err = os.Chtimes(path, saved, saved)
		}

		if err != nil {
			t.Fatal(err)
		}
	}

	save()

	var flight fakeFlight

	s := routeserver.New(
		&routeserver.Config{Dir: dir, Plugin: plugin, Log: testutil.Log(t), Flight: flight.get},
	)

	flight.landed(kamenzLat, kamenzLon)

	if got := served(t, s); got.RouteNumber != 1 {
		t.Fatalf("route %d at the start", got.RouteNumber)
	}

	flight.fly()
	flight.landed(kamenzLat, kamenzLon)

	if got := served(t, s); got.RouteNumber != 2 {
		t.Fatalf("route %d after the first", got.RouteNumber)
	}

	flight.fly()
	save()

	if got := served(t, s); got.RouteNumber != 2 {
		t.Errorf("saved again in flight: route %d", got.RouteNumber)
	}

	flight.landed(kamenzLat, kamenzLon)
	save()

	if got := served(t, s); got.RouteNumber != 2 {
		t.Errorf("saved again at its start: route %d", got.RouteNumber)
	}
}

// Another file saved in flight is a new one: its first route is served,
// whatever is like the route flown.
func TestSeveralRoutesOtherFileInFlight(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()
	copyRoute(t, dir, severalRoutes, time.Now().Add(-time.Hour))

	var flight fakeFlight

	s := routeserver.New(
		&routeserver.Config{Dir: dir, Plugin: plugin, Log: testutil.Log(t), Flight: flight.get},
	)

	flight.landed(bautzenLat, bautzenLon)

	if got := served(t, s); got.RouteNumber != 2 {
		t.Fatalf("route %d", got.RouteNumber)
	}

	flight.fly()

	b, err := os.ReadFile(filepath.Join(dir, severalRoutes))
	if err == nil {
		err = os.WriteFile(filepath.Join(dir, "Other.flightplan"), b, 0o600)
	}

	if err != nil {
		t.Fatal(err)
	}

	if got := served(t, s); got.Name != "Other" || got.RouteNumber != 1 {
		t.Errorf("%q, route %d", got.Name, got.RouteNumber)
	}
}

// The file renamed, moved or copied unchanged, a copy having its time on
// Windows, keeps the route flown and the pilot's pick, and the next route
// follows it.
func TestSeveralRoutesMovedInFlight(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		name, to string
		copied   bool
		picked   bool
	}{
		{name: "moved", to: filepath.Join("Done", severalRoutes)},
		{name: "renamed, picked", to: "Trip.flightplan", picked: true},
		// Before the original, by name.
		{name: "copied", to: "A copy.flightplan", copied: true},
	} {
		synctest.Test(t, func(t *testing.T) {
			var flight fakeFlight

			s, path, _ := pickServer(t, &flight)
			flight.landed(bautzenLat, bautzenLon)

			if tc.picked {
				pickNow(t, s, 2)
			}

			got := served(t, s)
			if got.RouteNumber != 2 {
				t.Fatalf("%s: route %d at its start", tc.name, got.RouteNumber)
			}

			flight.fly()
			moveRoute(t, path, tc.to, tc.copied)

			// The file gone is held for a while.
			for range 5 {
				if now := served(t, s); now.RouteNumber != 2 || now.SavedAt != got.SavedAt {
					t.Fatalf("%s: route %d in flight, saved at %d, was at %d", tc.name,
						now.RouteNumber, now.SavedAt, got.SavedAt)
				}

				time.Sleep(time.Second)
			}

			name := strings.TrimSuffix(filepath.Base(tc.to), ".flightplan")
			if now := served(t, s); now.Name != name {
				t.Errorf("%s: route of %q", tc.name, now.Name)
			}

			flight.landed(rothenburgLat, rothenburgLon)

			if next := served(t, s); next.RouteNumber != 3 || next.Follows != got.ID {
				t.Errorf("%s: landed, route %d follows %q, want %q", tc.name, next.RouteNumber,
					next.Follows, got.ID)
			}
		})
	}
}

// moveRoute moves the file at path to name, below its folder, or copies
// it there with its time.
func moveRoute(t *testing.T, path, name string, copied bool) {
	t.Helper()

	other := filepath.Join(filepath.Dir(path), name)

	err := os.MkdirAll(filepath.Dir(other), 0o700)
	if err != nil {
		t.Fatal(err)
	}

	if !copied {
		err = os.Rename(path, other)
		if err != nil {
			t.Fatal(err)
		}

		return
	}

	b, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}

	info, err := os.Stat(path)
	if err == nil {
		err = os.WriteFile(other, b, 0o600)
	}

	if err == nil {
		err = os.Chtimes(other, info.ModTime(), info.ModTime())
	}

	if err != nil {
		t.Fatal(err)
	}
}

// A file read again for its aircraft, but holding fewer routes, as it was
// changed without its size and time, starts over: no route served is out
// of its routes.
func TestSeveralRoutesFewerUnseen(t *testing.T) {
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
	file := copyRoute(t, aircraft, "Diamond DA40D (D-EXXX).aircraft", then)
	path := copyRoute(t, dir, severalRoutes, then)

	var flight fakeFlight

	s := routeserver.New(
		&routeserver.Config{Dir: dir, Plugin: plugin, Log: testutil.Log(t), Flight: flight.get},
	)

	flight.landed(rothenburgLat, rothenburgLon)

	if got := served(t, s); got.RouteNumber != 3 {
		t.Fatalf("route %d", got.RouteNumber)
	}

	b, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}

	// The last route as spaces, the size kept.
	text := string(b)
	last := regexp.MustCompile(`(?s)<Route [^>]*Start="N512148[^>]*>.*?</Route>`).FindString(text)
	text = strings.Replace(text, last, strings.Repeat(" ", len(last)), 1)

	err = os.WriteFile(path, []byte(text), 0o600)
	if err == nil {
		err = os.Chtimes(path, then, then)
	}

	if err == nil {
		err = os.Chtimes(file, then.Add(time.Minute), then.Add(time.Minute))
	}

	if err != nil {
		t.Fatal(err)
	}

	flight.landed(50, 10)

	if got := served(t, s); got.RouteNumber != 1 || got.RouteCount != 2 {
		t.Errorf("route %d of %d", got.RouteNumber, got.RouteCount)
	}
}

// writeRoutes writes a file of severalRoutes' name into a new folder,
// the testdata's with its routes as text, and returns the folder and the
// file's path.
func writeRoutes(t *testing.T, routes string) (string, string) {
	t.Helper()

	b, err := os.ReadFile(filepath.Join("..", "flightplan", "testdata", severalRoutes))
	if err != nil {
		t.Fatal(err)
	}

	text := regexp.MustCompile(`(?s)<PrimaryRoute .*</Route>`).ReplaceAllString(string(b), routes)
	dir := t.TempDir()
	path := filepath.Join(dir, severalRoutes)

	err = os.WriteFile(path, []byte(text), 0o600)
	if err == nil {
		then := time.Now().Add(-time.Hour)
		err = os.Chtimes(path, then, then)
	}

	if err != nil {
		t.Fatal(err)
	}

	return dir, path
}

// routeXML is a route of the file as SkyDemon saves it, the primary one
// or a later one, as element says, from start by the points.
func routeXML(element, start string, points ...string) string {
	var b strings.Builder

	b.WriteString(`<` + element + ` Start="` + start + `" StartType="Aerodrome" Level="2000" ` +
		`Rules="Vfr">`)

	for _, p := range points {
		b.WriteString(`<RhumbLineRoute To="` + p + `" ToType="Aerodrome" Level="MSL" />`)
	}

	b.WriteString(`</` + element + `>`)

	return b.String()
}

// The points of routeXML's routes.
const (
	kamenzXML     = "N511748.00 E0140742.00"
	bautzenXML    = "N511136.00 E0143112.00"
	rothenburgXML = "N512148.00 E0145700.00"
	townXML       = "N511500.00 E0141900.00"
)

// saveRoutes saves the file at path anew with routes in place of its
// own, one or more, a minute later than now.
func saveRoutes(t *testing.T, path, routes string) {
	t.Helper()

	b, err := os.ReadFile(path)
	if err == nil {
		text := regexp.MustCompile(`(?s)<PrimaryRoute .*</(?:Primary)?Route>`).
			ReplaceAllString(string(b), routes)
		err = os.WriteFile(path, []byte(text), 0o600)
	}

	later := time.Now().Add(time.Minute)
	if err == nil {
		err = os.Chtimes(path, later, later)
	}

	if err != nil {
		t.Fatal(err)
	}
}

// Saved anew where the route flown ends, the next route there follows it
// only unchanged, whether the aircraft had stopped there for 20 s by then
// or does so after: the avionics have it as it was. The one after that
// follows the next as ever.
func TestSeveralRoutesSavedAtTheEndFollows(t *testing.T) {
	t.Parallel()

	next := routeXML("Route", bautzenXML, rothenburgXML) +
		routeXML("Route", rothenburgXML, kamenzXML)
	flown := routeXML("PrimaryRoute", kamenzXML, townXML, bautzenXML) + next
	changed := routeXML("PrimaryRoute", kamenzXML, rothenburgXML, bautzenXML) + next

	for _, tc := range []struct {
		name             string
		routes           string
		stoppedBefore    bool
		followsUnchanged bool
	}{
		{"unchanged, stopped before", flown, true, true},
		{"unchanged, stopped after", flown, false, true},
		{"changed, stopped before", changed, true, false},
		{"changed, stopped after", changed, false, false},
	} {
		dir, path := writeRoutes(t, flown)

		var flight fakeFlight

		s := routeserver.New(
			&routeserver.Config{Dir: dir, Plugin: plugin, Log: testutil.Log(t), Flight: flight.get},
		)

		flight.moved(kamenzLat, kamenzLon)

		first := served(t, s)

		flight.fly()

		stopped := 5 * time.Second
		if tc.stoppedBefore {
			stopped = time.Minute
		}

		flight.touched(bautzenLat, bautzenLon, stopped)
		saveRoutes(t, path, tc.routes)

		if !tc.stoppedBefore {
			if got := served(t, s); got.RouteNumber != 1 {
				t.Errorf("%s: route %d before the 20 s", tc.name, got.RouteNumber)
			}

			flight.stopFor(20 * time.Second)
		}

		want := ""
		if tc.followsUnchanged {
			want = first.ID
		}

		second := served(t, s)
		if second.RouteNumber != 2 || second.Follows != want {
			t.Errorf("%s: route %d following %q, want 2 following %q",
				tc.name, second.RouteNumber, second.Follows, want)
		}

		flight.fly()
		flight.landed(rothenburgLat, rothenburgLon)

		if got := served(t, s); got.RouteNumber != 3 || got.Follows != second.ID {
			t.Errorf("%s: then route %d following %q, want 3 following %q",
				tc.name, got.RouteNumber, got.Follows, second.ID)
		}
	}
}

// Saved anew at the start of the next route served, which follows the
// route flown, it still follows that one while it is unchanged before it,
// also with the next one changed; with the route flown changed, it
// follows none.
func TestSeveralRoutesSavedAtTheNextStartFollows(t *testing.T) {
	t.Parallel()

	last := routeXML("Route", rothenburgXML, kamenzXML)
	flownXML := routeXML("PrimaryRoute", kamenzXML, townXML, bautzenXML)
	flown := flownXML + routeXML("Route", bautzenXML, rothenburgXML) + last

	for _, tc := range []struct {
		name    string
		routes  string
		follows bool
	}{
		{"unchanged", flown, true},
		{"next changed", flownXML + routeXML("Route", bautzenXML, townXML, rothenburgXML) + last, true},
		{
			"flown changed",
			routeXML("PrimaryRoute", kamenzXML, rothenburgXML, bautzenXML) +
				routeXML("Route", bautzenXML, rothenburgXML) + last,
			false,
		},
	} {
		dir, path := writeRoutes(t, flown)

		var flight fakeFlight

		s := routeserver.New(
			&routeserver.Config{Dir: dir, Plugin: plugin, Log: testutil.Log(t), Flight: flight.get},
		)

		flight.moved(kamenzLat, kamenzLon)

		first := served(t, s)

		flight.fly()
		flight.touched(bautzenLat, bautzenLon, time.Minute)

		if got := served(t, s); got.RouteNumber != 2 || got.Follows != first.ID {
			t.Fatalf("%s: route %d following %q before the save", tc.name, got.RouteNumber,
				got.Follows)
		}

		saveRoutes(t, path, tc.routes)

		want := ""
		if tc.follows {
			want = first.ID
		}

		if got := served(t, s); got.RouteNumber != 2 || got.Follows != want {
			t.Errorf("%s: route %d following %q, want 2 following %q",
				tc.name, got.RouteNumber, got.Follows, want)
		}
	}
}

// Saved changed where the route flown ends, then anew with that route
// starting elsewhere, the file starts over: the route after the one
// chosen then follows it as ever.
func TestSeveralRoutesChangedThenStartedOver(t *testing.T) {
	t.Parallel()

	next := routeXML("Route", bautzenXML, rothenburgXML) +
		routeXML("Route", rothenburgXML, kamenzXML)
	dir, path := writeRoutes(t, routeXML("PrimaryRoute", kamenzXML, townXML, bautzenXML)+next)

	var flight fakeFlight

	s := routeserver.New(
		&routeserver.Config{Dir: dir, Plugin: plugin, Log: testutil.Log(t), Flight: flight.get},
	)

	flight.moved(kamenzLat, kamenzLon)
	served(t, s)
	flight.fly()
	flight.touched(bautzenLat, bautzenLon, 5*time.Second)
	saveRoutes(t, path, routeXML("PrimaryRoute", kamenzXML, rothenburgXML, bautzenXML)+next)

	if got := served(t, s); got.RouteNumber != 1 {
		t.Fatalf("changed: route %d", got.RouteNumber)
	}

	saveRoutes(t, path, routeXML("PrimaryRoute", townXML, bautzenXML)+next)

	second := served(t, s)
	if second.RouteNumber != 2 || second.Follows != "" {
		t.Fatalf("started over: route %d following %q", second.RouteNumber, second.Follows)
	}

	flight.fly()
	flight.landed(rothenburgLat, rothenburgLon)

	if got := served(t, s); got.RouteNumber != 3 || got.Follows != second.ID {
		t.Errorf("then route %d following %q, want 3 following %q",
			got.RouteNumber, got.Follows, second.ID)
	}
}

// Two circuits at Kamenz, then a flight to Bautzen: each circuit is
// served until it was flown, the flight after the second.
func TestSeveralRoutesCircuits(t *testing.T) {
	t.Parallel()

	circuit := []string{townXML, kamenzXML}
	dir, _ := writeRoutes(t, routeXML("PrimaryRoute", kamenzXML, circuit...)+
		routeXML("Route", kamenzXML, circuit...)+routeXML("Route", kamenzXML, bautzenXML))

	var flight fakeFlight

	s := routeserver.New(
		&routeserver.Config{Dir: dir, Plugin: plugin, Log: testutil.Log(t), Flight: flight.get},
	)

	flight.landed(kamenzLat, kamenzLon)

	for i, want := range []int{1, 1, 2, 2, 3, 3} {
		// A circuit flown between every second look.
		if i > 0 && i%2 == 0 {
			flight.fly()
			flight.landed(kamenzLat, kamenzLon)
		}

		if got := served(t, s); got.RouteNumber != want {
			t.Errorf("look %d: route %d, want %d", i+1, got.RouteNumber, want)
		}
	}
}

// Saved anew on the ground at the end of the route flown, where no later
// route starts, the route stays, as it would without the save, e.g. back
// at Kamenz after a round trip, also saved again; not flown since it was
// served, the file starts over, at the first route's start.
func TestSeveralRoutesSavedAgainAtTheEnd(t *testing.T) {
	t.Parallel()

	roundTrip := routeXML("PrimaryRoute", kamenzXML, bautzenXML) +
		routeXML("Route", bautzenXML, kamenzXML)

	for _, flown := range []bool{true, false} {
		routes := roundTrip
		if !flown {
			// A flight from Kamenz after it: the file starts over with the
			// first route, not with that, the next one at Kamenz.
			routes += routeXML("Route", kamenzXML, rothenburgXML)
		}

		dir, path := writeRoutes(t, routes)

		var flight fakeFlight

		s := routeserver.New(
			&routeserver.Config{Dir: dir, Plugin: plugin, Log: testutil.Log(t), Flight: flight.get},
		)

		flight.landed(bautzenLat, bautzenLon)

		if got := served(t, s); got.RouteNumber != 2 {
			t.Fatalf("route %d at Bautzen", got.RouteNumber)
		}

		want := 1

		if flown {
			flight.fly()

			want = 2
		}

		flight.landed(kamenzLat, kamenzLon)

		if !flown {
			// Moved there on the ground, without a flight, and held in
			// the Esc menu, where no route is chosen by the position.
			flight.moved(kamenzLat, kamenzLon)
			flight.esc()
		}

		if got := served(t, s); got.RouteNumber != 2 {
			t.Fatalf("flown %v: route %d back at Kamenz", flown, got.RouteNumber)
		}

		later := time.Now().Add(time.Minute)

		err := os.Chtimes(path, later, later)
		if err != nil {
			t.Fatal(err)
		}

		if got := served(t, s); got.RouteNumber != want {
			t.Errorf("flown %v: saved again at the end: route %d, want %d",
				flown, got.RouteNumber, want)
		}

		// Saved anew once more, it stays.
		later = later.Add(time.Minute)

		err = os.Chtimes(path, later, later)
		if err != nil {
			t.Fatal(err)
		}

		if got := served(t, s); got.RouteNumber != want {
			t.Errorf("flown %v: saved again twice: route %d, want %d",
				flown, got.RouteNumber, want)
		}
	}
}

// A circuit flown and saved anew before the server looked again is
// flown: the next circuit is served, as without the save, not the one
// flown again, though the aircraft is at its start as well.
func TestSeveralRoutesCircuitSavedAgain(t *testing.T) {
	t.Parallel()

	circuit := []string{townXML, kamenzXML}
	dir, path := writeRoutes(t, routeXML("PrimaryRoute", kamenzXML, circuit...)+
		routeXML("Route", kamenzXML, circuit...))

	var flight fakeFlight

	s := routeserver.New(
		&routeserver.Config{Dir: dir, Plugin: plugin, Log: testutil.Log(t), Flight: flight.get},
	)

	flight.landed(kamenzLat, kamenzLon)

	first := served(t, s)
	if first.RouteNumber != 1 {
		t.Fatalf("route %d at the start", first.RouteNumber)
	}

	flight.fly()
	flight.landed(kamenzLat, kamenzLon)

	later := time.Now().Add(time.Minute)

	err := os.Chtimes(path, later, later)
	if err != nil {
		t.Fatal(err)
	}

	// The next one, after the circuit flown.
	if got := served(t, s); got.RouteNumber != 2 || got.Follows != first.ID {
		t.Errorf("circuit flown, saved again: route %d following %q, want 2 following %q",
			got.RouteNumber, got.Follows, first.ID)
	}
}

// SimBrief's alternate, as imported, is the route's, no route of its own:
// the route answered has it, the first of several, and the sim's airports
// at them all, for the EFB app's weather. So has one the pilot sets in SkyDemon instead, also in flight,
// the route the same, so that no plugin takes it for another, and
// several, each once. Extended in SkyDemon by a route from the
// destination, the file is as any of several: that one follows there.
func TestSimBriefAlternate(t *testing.T) {
	t.Parallel()

	dir, record := t.TempDir(), filepath.Join(t.TempDir(), "simbrief-written.json")
	path := filepath.Join(dir, simbrief.FileName)
	plan := planToBautzen()
	plan.Alternate = &simbrief.Alternate{
		Ident: "EDXR", Lat: rothenburgLat, Lon: rothenburgLon, Type: route.TypeAerodrome,
	}

	var writer simbrief.Writer

	err := writer.Save(dir, plan, nil, record, testutil.Log(t))
	if err != nil {
		t.Fatal(err)
	}

	var (
		flight   fakeFlight
		noSimYet atomic.Bool
	)

	flight.moved(kamenzLat, kamenzLon)
	noSimYet.Store(true)

	s := routeserver.New(&routeserver.Config{
		Dir: dir, Plugin: plugin, Log: testutil.Log(t), Flight: flight.get,
		SimBriefRecord: record, Airports: func() []position.Airport {
			if noSimYet.Load() {
				return nil
			}

			return severalAirports()
		},
	})

	first := served(t, s)
	if first.RouteNumber != 1 || first.RouteCount != 1 || len(first.Points) != 2 ||
		first.Name != "EDXK-EDXB" || first.Alternates != nil {
		t.Fatalf("as imported, without the sim's airports %+v", first)
	}

	noSimYet.Store(false)

	imported := alternateXML(rothenburgLat, rothenburgLon)
	kamenz := strings.Replace(alternateXML(kamenzLat, kamenzLon), ` ToType="Aerodrome"`, "", 1)

	flight.fly()

	for i, tc := range []struct {
		name, alternates string
		first            *route.Alternate
		want             []string
	}{
		{"as imported", imported, alternateAt("EDXR", rothenburgLat, rothenburgLon), []string{"EDXR"}},
		{
			"another, without its type", kamenz,
			alternateAt("EDXK", kamenzLat, kamenzLon),
			[]string{"EDXK"},
		},
		{
			"several", kamenz + imported + kamenz,
			alternateAt("EDXK", kamenzLat, kamenzLon),
			[]string{"EDXK", "EDXR"},
		},
		{
			"a broken one", `<Alternate To="?" />` + imported,
			alternateAt("EDXR", rothenburgLat, rothenburgLon),
			[]string{"EDXR"},
		},
		{
			"at a flight level", strings.Replace(imported, `"2500"`, `"FL95"`, 1),
			atFL95(alternateAt("EDXR", rothenburgLat, rothenburgLon)),
			[]string{"EDXR"},
		},
		{"where no airport is", alternateXML(vorLat, vorLon), alternateAt("", vorLat, vorLon), nil},
		{"none", "", nil, nil},
	} {
		text := string(simbrief.FlightPlan(planToBautzen(), nil))
		text = strings.Replace(text, "</PrimaryRoute>", tc.alternates+"</PrimaryRoute>", 1)
		testutil.WriteFileAt(t, path, text, time.Now().Add(time.Duration(i+1)*time.Second))

		if got := served(t, s); got.ID != first.ID || len(got.Points) != 2 ||
			got.RouteCount != 1 || !slices.Equal(got.Alternates, tc.want) ||
			!sameAlternate(got.Alternate, tc.first) {
			t.Errorf("%s: %+v, first %+v, want %q, first %+v", tc.name, got, got.Alternate,
				tc.want, tc.first)
		}
	}

	rewrite(t, path, time.Minute, func(text string) string {
		return strings.Replace(text, "</PrimaryRoute>", imported+"</PrimaryRoute>\n"+
			onToRothenburg(), 1)
	})

	if got := served(t, s); got.ID != first.ID || got.RouteCount != 2 {
		t.Errorf("extended in flight %+v", got)
	}

	flight.landed(bautzenLat, bautzenLon)

	if got := served(t, s); got.RouteNumber != 2 || got.LevelFt != 3000 || got.Alternates != nil ||
		got.Alternate != nil {
		t.Errorf("after landing %+v", got)
	}
}

// alternateXML is a route's alternate at lat, lon, as SkyDemon saves it.
func alternateXML(lat, lon float64) string {
	return `<Alternate To="` + flightplan.Position(lat, lon) +
		`" ToType="Aerodrome" Level="2500" LevelChange="B" />`
}

// alternateAt is alternateXML's, served with code.
func alternateAt(code string, lat, lon float64) *route.Alternate {
	return &route.Alternate{Code: code, Lat: lat, Lon: lon, LevelFt: 2500}
}

// atFL95 is a at FL95 instead.
func atFL95(a *route.Alternate) *route.Alternate {
	a.LevelFt, a.FlightLevel = 9500, true

	return a
}

// sameAlternate reports whether got is want, as SkyDemon rounds where it is.
func sameAlternate(got, want *route.Alternate) bool {
	if got == nil || want == nil {
		return got == want
	}

	return got.Code == want.Code && got.LevelFt == want.LevelFt &&
		got.FlightLevel == want.FlightLevel &&
		math.Abs(got.Lat-want.Lat) < 1e-5 && math.Abs(got.Lon-want.Lon) < 1e-5
}

// onToRothenburg is a route from Bautzen to Rothenburg, as SkyDemon saves
// one after a file's first.
func onToRothenburg() string {
	return `<Route Start="` + flightplan.Position(bautzenLat, bautzenLon) +
		`" StartType="Aerodrome" Level="3000" Rules="Vfr"><RhumbLineRoute To="` +
		flightplan.Position(rothenburgLat, rothenburgLon) +
		`" ToType="Aerodrome" Level="MSL" LevelChange="B" /></Route>` + "\n"
}

// rewrite changes the file at path as change does, dated by ahead after
// now.
func rewrite(t *testing.T, path string, ahead time.Duration, change func(string) string) {
	t.Helper()

	b, err := os.ReadFile(path)
	if err == nil && change(string(b)) == string(b) {
		t.Fatal("unchanged")
	}

	if err == nil {
		err = os.WriteFile(path, []byte(change(string(b))), 0o600)
	}

	if err == nil {
		err = os.Chtimes(path, time.Now().Add(ahead), time.Now().Add(ahead))
	}

	if err != nil {
		t.Fatal(err)
	}
}

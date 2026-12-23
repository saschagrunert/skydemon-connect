package routeserver_test

import (
	"net/url"
	"regexp"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/route"
	"github.com/saschagrunert/skydemon-connect/internal/routeserver"
	"github.com/saschagrunert/skydemon-connect/internal/testutil"
)

// tourXML is a plan from Kamenz to Bautzen, back, and on to Rothenburg,
// in this order, saved with its route of number selected in SkyDemon.
func tourXML(selected int) string {
	return planXML(selected, [][2]string{
		{kamenzXML, bautzenXML}, {bautzenXML, kamenzXML}, {kamenzXML, rothenburgXML},
	})
}

// planXML is a plan of routes, each from a point to another, in this order,
// saved with its route of number selected in SkyDemon.
func planXML(selected int, routes [][2]string) string {
	var b strings.Builder

	for i, points := range routes {
		element := "Route"
		if i+1 == selected {
			element = "PrimaryRoute"
		}

		b.WriteString(routeXML(element, points[0], points[1]))
	}

	return b.String()
}

// selectAnew saves the tour at path anew, a minute later by minutes, with
// its route of number selected.
func selectAnew(t *testing.T, path string, selected, minutes int) {
	t.Helper()

	routes := regexp.MustCompile(`(?s)<(?:Primary)?Route .*</(?:Primary)?Route>`)
	text := routes.ReplaceAllString(testutil.ReadFile(t, path), tourXML(selected))

	testutil.WriteFileAt(t, path, text, time.Now().Add(time.Duration(minutes)*time.Minute))
}

// The routes keep the plan's order, whichever is selected in SkyDemon:
// that one is handed out while no route starts where the aircraft is, and
// the first that does once one does. Then they go on in their order.
func TestSelectedRoute(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		name string
		// at puts the aircraft somewhere, nil without the sim.
		at             func(f *fakeFlight)
		selected, want int
	}{
		{"without the sim, the first", nil, 1, 1},
		{"without the sim, the second", nil, 2, 2},
		{"without the sim, the third", nil, 3, 3},
		{"away from each start", func(f *fakeFlight) { f.moved(50, 10) }, 3, 3},
		{"in the air", func(f *fakeFlight) { f.inAir(kamenzLat, kamenzLon) }, 2, 2},
		{"at the first's start", func(f *fakeFlight) { f.moved(kamenzLat, kamenzLon) }, 2, 1},
		{
			"at the first's start and its own",
			func(f *fakeFlight) { f.moved(kamenzLat, kamenzLon) }, 3, 1,
		},
		{"at the second's start", func(f *fakeFlight) { f.moved(bautzenLat, bautzenLon) }, 3, 2},
	} {
		var flight fakeFlight

		dir, _ := writeRoutes(t, tourXML(tc.selected))
		s := routeserver.New(&routeserver.Config{
			Dir: dir, Plugin: plugin, Log: testutil.Log(t), Flight: flight.get,
			Airports: severalAirports,
		})

		if tc.at != nil {
			tc.at(&flight)
		}

		// Looked for again, the same.
		for range 2 {
			if got := served(t, s); got.RouteNumber != tc.want || got.RouteCount != 3 ||
				got.Follows != "" {
				t.Errorf("%s: route %d, want %d", tc.name, got.RouteNumber, tc.want)
			}
		}

		names, number, _ := s.FormRoutes()
		if number != tc.want || !slices.Equal(names, []route.FormRoute{
			{Number: 1, Name: "EDXK-EDXB"},
			{Number: 2, Name: "EDXB-EDXK"},
			{Number: 3, Name: "EDXK-EDXR"},
		}) {
			t.Errorf("%s: route %d of %+v in the forms", tc.name, number, names)
		}
	}
}

// Handed out as the one selected, a route gives way once the aircraft
// gets to a start, and then the routes go on in the plan's order, each
// following the one before, as with the first selected.
func TestSelectedRouteThenFlown(t *testing.T) {
	t.Parallel()

	var flight fakeFlight

	dir, path := writeRoutes(t, tourXML(3))
	s := routeserver.New(&routeserver.Config{
		Dir: dir, Plugin: plugin, Log: testutil.Log(t), Flight: flight.get,
	})

	if got := served(t, s); got.RouteNumber != 3 {
		t.Fatalf("without the sim: route %d", got.RouteNumber)
	}

	flight.moved(kamenzLat, kamenzLon)

	first := served(t, s)
	if first.RouteNumber != 1 || first.Follows != "" {
		t.Fatalf("at Kamenz: route %d following %q", first.RouteNumber, first.Follows)
	}

	// Selecting another in SkyDemon, parked or in flight, changes nothing.
	selectAnew(t, path, 2, 1)

	if got := served(t, s); got.ID != first.ID {
		t.Errorf("the second selected at the start: route %d", got.RouteNumber)
	}

	flight.fly()
	selectAnew(t, path, 3, 2)

	if got := served(t, s); got.ID != first.ID {
		t.Errorf("the third selected in flight: route %d", got.RouteNumber)
	}

	followed := first.ID

	for i, land := range []func(){
		func() { flight.landed(bautzenLat, bautzenLon) },
		func() { flight.landed(kamenzLat, kamenzLon) },
	} {
		land()

		got := served(t, s)
		if got.RouteNumber != i+2 || got.Follows != followed {
			t.Errorf("after landing %d: route %d following %q", i+1, got.RouteNumber, got.Follows)
		}

		followed = got.ID

		flight.fly()
	}
}

// Another selected in SkyDemon is handed out as the file is saved anew
// where no route starts, in the sim or without it.
func TestSelectedRouteSavedAnew(t *testing.T) {
	t.Parallel()

	for _, sim := range []bool{false, true} {
		var flight fakeFlight

		if sim {
			flight.moved(50, 10)
		}

		dir, path := writeRoutes(t, tourXML(1))
		s := routeserver.New(&routeserver.Config{
			Dir: dir, Plugin: plugin, Log: testutil.Log(t), Flight: flight.get,
		})

		for i, selected := range []int{1, 3, 2} {
			selectAnew(t, path, selected, i+1)

			if got := served(t, s); got.RouteNumber != selected {
				t.Errorf("sim %v, route %d selected: route %d", sim, selected, got.RouteNumber)
			}
		}
	}
}

// Started again, in flight or at the start of the route the G1000 holds,
// the server hands that one out, whichever is selected in SkyDemon.
func TestSelectedRouteHeld(t *testing.T) {
	t.Parallel()

	for name, place := range map[string]func(f *fakeFlight){
		"in flight": func(f *fakeFlight) { f.inAir(50, 10) },
		"parked":    func(f *fakeFlight) { f.moved(kamenzLat, kamenzLon) },
	} {
		for held := 1; held <= 3; held += 2 {
			var flight fakeFlight

			dir, path := writeRoutes(t, tourXML(held))
			before := served(t, routeserver.New(&routeserver.Config{
				Dir: dir, Plugin: plugin, Log: testutil.Log(t), Flight: flight.get,
			}))

			selectAnew(t, path, 2, 1)
			place(&flight)

			s := routeserver.New(&routeserver.Config{
				Dir: dir, Plugin: plugin, Log: testutil.Log(t), Flight: flight.get,
			})

			got := decode(t, get(t, s, routeserver.Addr, "/route?plugin="+plugin+"&"+
				routeserver.HoldsParam+"="+url.QueryEscape(before.ID), coui))
			if got.RouteNumber != held {
				t.Errorf("%s, route %d held: route %d", name, held, got.RouteNumber)
			}
		}
	}
}

// Picked by the pilot, a route stays though the one selected was handed
// out before and the aircraft then gets to another's start.
func TestSelectedRoutePicked(t *testing.T) {
	t.Parallel()

	var flight fakeFlight

	dir, _ := writeRoutes(t, tourXML(3))
	s := routeserver.New(&routeserver.Config{
		Dir: dir, Plugin: plugin, Log: testutil.Log(t), Flight: flight.get,
	})

	served(t, s)
	pickNow(t, s, 2)
	flight.moved(kamenzLat, kamenzLon)

	if got := served(t, s); got.RouteNumber != 2 || !got.Picked {
		t.Errorf("picked: route %d, %v", got.RouteNumber, got.Picked)
	}
}

// Once the aircraft's position or a plugin chose the second route, the
// one selected as the file was saved no longer tells which is next: moved
// to Kamenz, the aircraft gets the route after it that starts there, as
// with the first selected.
func TestSelectedRouteDecided(t *testing.T) {
	t.Parallel()

	// second is the second route as another server hands it out.
	var there fakeFlight

	there.moved(bautzenLat, bautzenLon)

	dir, _ := writeRoutes(t, tourXML(1))
	second := served(t, routeserver.New(&routeserver.Config{
		Dir: dir, Plugin: plugin, Log: testutil.Log(t), Flight: there.get,
	}))

	atBautzen := func(_ *routeserver.Server, _ string, f *fakeFlight) {
		f.moved(bautzenLat, bautzenLon)
	}

	for name, tc := range map[string]struct {
		selected int
		decide   func(s *routeserver.Server, path string, f *fakeFlight)
	}{
		"the first by the position":        {1, atBautzen},
		"by the position":                  {3, atBautzen},
		"by the position, selected itself": {2, atBautzen},
		"held in flight": {3, func(s *routeserver.Server, _ string, f *fakeFlight) {
			f.inAir(50, 10)

			got := decode(t, get(t, s, routeserver.Addr, "/route?plugin="+plugin+"&"+
				routeserver.HoldsParam+"="+url.QueryEscape(second.ID), coui))
			if got.ID != second.ID {
				t.Fatalf("held: route %d", got.RouteNumber)
			}
		}},
		"saved again in flight": {3, func(s *routeserver.Server, path string, f *fakeFlight) {
			f.moved(bautzenLat, bautzenLon)
			served(t, s)
			f.fly()
			selectAnew(t, path, 1, 1)
		}},
	} {
		var flight fakeFlight

		dir, path := writeRoutes(t, tourXML(tc.selected))
		s := routeserver.New(&routeserver.Config{
			Dir: dir, Plugin: plugin, Log: testutil.Log(t), Flight: flight.get,
		})

		if got := served(t, s); got.RouteNumber != tc.selected && name != "held in flight" {
			t.Errorf("%s: at first route %d", name, got.RouteNumber)
		}

		tc.decide(s, path, &flight)

		if got := served(t, s); got.RouteNumber != 2 {
			t.Errorf("%s: route %d", name, got.RouteNumber)
		}

		flight.moved(kamenzLat, kamenzLon)

		if got := served(t, s); got.RouteNumber != 3 {
			t.Errorf("%s, then at Kamenz: route %d", name, got.RouteNumber)
		}
	}
}

// Landed from a flight the server saw no start of, e.g. as the plan was
// saved in another flight, the first route that starts there is handed
// out once the aircraft stopped, whichever is selected, and follows none;
// at the end of the one selected, that one counts as flown.
func TestSelectedRouteLanded(t *testing.T) {
	t.Parallel()

	atKamenz := func(f *fakeFlight) { f.landed(kamenzLat, kamenzLon) }
	atBautzen := func(f *fakeFlight) { f.landed(bautzenLat, bautzenLon) }

	for _, tc := range []struct {
		name           string
		selected       int
		land           func(f *fakeFlight)
		want           int
		followSelected bool
	}{
		{"at the second's start", 3, atBautzen, 2, false},
		{"at its own start and the first's", 3, atKamenz, 1, false},
		{"at its end and the third's start", 2, atKamenz, 3, true},
		{"at its end and the second's start", 1, atBautzen, 2, true},
		{"at its own start and the third's", 1, atKamenz, 1, false},
		{"where none starts", 3, func(f *fakeFlight) { f.landed(50, 10) }, 3, false},
		{
			"at the second's start, not stopped", 3,
			func(f *fakeFlight) { f.touched(bautzenLat, bautzenLon, time.Second) }, 3, false,
		},
	} {
		var flight fakeFlight

		dir, _ := writeRoutes(t, tourXML(tc.selected))
		s := routeserver.New(&routeserver.Config{
			Dir: dir, Plugin: plugin, Log: testutil.Log(t), Flight: flight.get,
		})

		follows := served(t, s).ID
		if !tc.followSelected {
			follows = ""
		}

		tc.land(&flight)

		for range 2 {
			if got := served(t, s); got.RouteNumber != tc.want || got.Follows != follows {
				t.Errorf("%s: route %d following %q, want %d following %q", tc.name,
					got.RouteNumber, got.Follows, tc.want, follows)
			}
		}
	}
}

// Another plan saved over the one handed out, at the start of its first
// route, gives that one, not the one selected, which starts there too, also
// in MSFS's Esc menu.
func TestSelectedRouteOfOtherPlan(t *testing.T) {
	t.Parallel()

	var flight fakeFlight

	flight.moved(kamenzLat, kamenzLon)

	dir, path := writeRoutes(t, routeXML("PrimaryRoute", rothenburgXML, bautzenXML))
	s := routeserver.New(&routeserver.Config{
		Dir: dir, Plugin: plugin, Log: testutil.Log(t), Flight: flight.get,
	})

	served(t, s)
	flight.esc()
	selectAnew(t, path, 3, 1)

	if got := served(t, s); got.RouteNumber != 1 || got.RouteCount != 3 {
		t.Errorf("route %d of %d", got.RouteNumber, got.RouteCount)
	}
}

// Saved again before anything chose a route, in flight or in MSFS's Esc
// menu, the one handed out as the one selected still gives way to the
// first that starts where the aircraft is.
func TestSelectedRouteSavedTwice(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		name string
		// at is where the aircraft is as the file is saved, and then goes on
		// from there.
		at, then       func(f *fakeFlight)
		selected, want int
	}{
		{
			"in flight, landed at the second's start",
			func(f *fakeFlight) { f.inAir(50, 10) },
			func(f *fakeFlight) { f.landed(bautzenLat, bautzenLon) }, 3, 2,
		},
		{
			"in flight, landed at its own start and the first's",
			func(f *fakeFlight) { f.inAir(50, 10) },
			func(f *fakeFlight) { f.landed(kamenzLat, kamenzLon) }, 3, 1,
		},
		{
			"in the Esc menu at its own start and the first's",
			func(f *fakeFlight) { f.moved(kamenzLat, kamenzLon); f.esc() },
			func(f *fakeFlight) { f.moved(kamenzLat, kamenzLon) }, 3, 1,
		},
	} {
		for saves := range 3 {
			var flight fakeFlight

			tc.at(&flight)

			dir, path := writeRoutes(t, tourXML(tc.selected))
			s := routeserver.New(&routeserver.Config{
				Dir: dir, Plugin: plugin, Log: testutil.Log(t), Flight: flight.get,
			})

			served(t, s)

			for i := range saves {
				selectAnew(t, path, tc.selected, i+1)

				if got := served(t, s); got.RouteNumber != tc.selected {
					t.Errorf("%s, saved again: route %d", tc.name, got.RouteNumber)
				}
			}

			tc.then(&flight)

			if got := served(t, s); got.RouteNumber != tc.want || got.Follows != "" {
				t.Errorf("%s, saved again %d times: route %d following %q, want %d",
					tc.name, saves, got.RouteNumber, got.Follows, tc.want)
			}
		}
	}
}

// Flown to the start of the first route from elsewhere, which is the end
// of the one selected, the way back, that one wasn't flown: the first is
// handed out, also with the file saved again on the way or there.
func TestSelectedRouteFlownTo(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		name         string
		onTheWay, at bool
	}{
		{"saved once", false, false},
		{"saved again on the way", true, false},
		{"saved again there", false, true},
	} {
		var flight fakeFlight

		flight.moved(50, 10)

		dir, path := writeRoutes(t, tourXML(2))
		s := routeserver.New(&routeserver.Config{
			Dir: dir, Plugin: plugin, Log: testutil.Log(t), Flight: flight.get,
		})

		if got := served(t, s); got.RouteNumber != 2 {
			t.Fatalf("%s: route %d before the flight", tc.name, got.RouteNumber)
		}

		flight.fly()

		if tc.onTheWay {
			selectAnew(t, path, 2, 1)
			served(t, s)
		}

		flight.landed(kamenzLat, kamenzLon)

		if tc.at {
			selectAnew(t, path, 2, 2)
		}

		first := served(t, s)
		if first.RouteNumber != 1 || first.Follows != "" {
			t.Errorf("%s: route %d following %q", tc.name, first.RouteNumber, first.Follows)
		}

		// Then the way back, flown: saved there, the third follows it.
		flight.landed(bautzenLat, bautzenLon)

		back := served(t, s)

		flight.landed(kamenzLat, kamenzLon)
		selectAnew(t, path, 2, 3)

		if got := served(t, s); back.RouteNumber != 2 || back.Follows != first.ID ||
			got.RouteNumber != 3 || got.Follows != back.ID {
			t.Errorf("%s, then: route %d following %q, route %d following %q", tc.name,
				back.RouteNumber, back.Follows, got.RouteNumber, got.Follows)
		}
	}
}

// A file's only route isn't one selected among several: flights added to
// its plan before it, the aircraft at its start, leave it handed out.
func TestSelectedRouteOnly(t *testing.T) {
	t.Parallel()

	var flight fakeFlight

	flight.moved(kamenzLat, kamenzLon)

	dir, path := writeRoutes(t, routeXML("PrimaryRoute", kamenzXML, rothenburgXML))
	s := routeserver.New(&routeserver.Config{
		Dir: dir, Plugin: plugin, Log: testutil.Log(t), Flight: flight.get,
	})

	served(t, s)
	selectAnew(t, path, 3, 1)

	for range 2 {
		if got := served(t, s); got.RouteNumber != 3 || got.RouteCount != 3 {
			t.Errorf("route %d of %d", got.RouteNumber, got.RouteCount)
		}
	}
}

// holding asks s as client, holding the route of ID holds, "" for none.
func holding(t *testing.T, s *routeserver.Server, client, holds string) route.Route {
	t.Helper()

	return decode(t, get(t, s, routeserver.Addr, "/route?plugin="+plugin+"&"+
		routeserver.ClientParam+"="+client+"&"+
		routeserver.HoldsParam+"="+url.QueryEscape(holds), coui))
}

// Flown to its end from where no route starts, the one selected counts as
// flown where no earlier one starts there: the next one follows it, so
// that the avionics load that by themselves, also saved again there.
func TestSelectedRouteFlownAway(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		selected int
		lat, lon float64
	}{
		{1, bautzenLat, bautzenLon},
		{2, rothenburgLat, rothenburgLon},
	} {
		for _, again := range []bool{false, true} {
			var flight fakeFlight

			flight.moved(50, 10)

			// On to Rothenburg instead of back, and from there to Kamenz.
			dir, path := writeRoutes(t, planXML(tc.selected, [][2]string{
				{kamenzXML, bautzenXML}, {bautzenXML, rothenburgXML}, {rothenburgXML, kamenzXML},
			}))
			s := routeserver.New(&routeserver.Config{
				Dir: dir, Plugin: plugin, Log: testutil.Log(t), Flight: flight.get,
			})

			flown := served(t, s)

			flight.fly()
			flight.landed(tc.lat, tc.lon)

			if again {
				testutil.WriteFileAt(t, path, testutil.ReadFile(t, path),
					time.Now().Add(time.Minute))
			}

			got := served(t, s)
			if flown.RouteNumber != tc.selected || got.RouteNumber != tc.selected+1 ||
				got.Follows != flown.ID {
				t.Errorf("saved again %v: route %d flown, then route %d following %q", again,
					flown.RouteNumber, got.RouteNumber, got.Follows)
			}
		}
	}
}

// Held in the avionics as the server is started again in flight, the
// route selected in SkyDemon is decided as any other held: landed, the
// routes go on from it, also after a stop where none starts.
func TestSelectedRouteHeldItself(t *testing.T) {
	t.Parallel()

	for held := 2; held <= 3; held++ {
		for selected := 1; selected <= 3; selected++ {
			for _, stop := range []bool{false, true} {
				var flight fakeFlight

				dir, path := writeRoutes(t, tourXML(held))
				id := served(t, routeserver.New(&routeserver.Config{
					Dir: dir, Plugin: plugin, Log: testutil.Log(t), Flight: flight.get,
				})).ID

				selectAnew(t, path, selected, 1)
				flight.inAir(50, 10)

				s := routeserver.New(&routeserver.Config{
					Dir: dir, Plugin: plugin, Log: testutil.Log(t), Flight: flight.get,
				})

				// The EFB app, which got the one selected and asked about it,
				// doesn't decide before the G1000 does.
				efb := holding(t, s, routeserver.ClientEFB, "")
				holding(t, s, routeserver.ClientEFB, efb.ID)

				if got := holding(t, s, "", id); got.RouteNumber != held {
					t.Errorf("route %d selected, %d held: route %d",
						selected, held, got.RouteNumber)
				}

				if stop {
					flight.landed(50, 10)
					holding(t, s, "", id)
					flight.fly()
				}

				// The second ends there, the third starts there.
				flight.landed(kamenzLat, kamenzLon)

				if got := holding(t, s, "", id); got.RouteNumber != 3 {
					t.Errorf("route %d selected, %d held, stop %v, at Kamenz: route %d",
						selected, held, stop, got.RouteNumber)
				}
			}
		}
	}
}

// Asked about only as this server handed it out in flight, the route
// selected in SkyDemon isn't decided by the plugin that then holds it: the
// aircraft's position still chooses after the landing.
func TestSelectedRouteAskedAbout(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		lat, lon float64
		want     int
	}{
		{bautzenLat, bautzenLon, 2},
		{kamenzLat, kamenzLon, 1},
	} {
		var flight fakeFlight

		flight.inAir(50, 10)

		dir, _ := writeRoutes(t, tourXML(3))
		s := routeserver.New(&routeserver.Config{
			Dir: dir, Plugin: plugin, Log: testutil.Log(t), Flight: flight.get,
		})

		asked := holding(t, s, "", "")
		if got := holding(t, s, "", asked.ID); got.RouteNumber != 3 {
			t.Errorf("in flight: route %d", got.RouteNumber)
		}

		flight.landed(tc.lat, tc.lon)

		if got := holding(t, s, "", asked.ID); got.RouteNumber != tc.want {
			t.Errorf("landed: route %d, want %d", got.RouteNumber, tc.want)
		}
	}
}

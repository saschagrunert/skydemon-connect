package routeserver

import (
	"cmp"
	"slices"
	"testing"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/position"
	"github.com/saschagrunert/skydemon-connect/internal/route"
)

// routesVia are a file's routes, one from each point to the next.
func routesVia(points ...route.Point) []*loaded {
	out := make([]*loaded, 0, len(points)-1)
	for i := 1; i < len(points); i++ {
		r := route.Route{Points: []route.Point{points[i-1], points[i]}}
		out = append(out, &loaded{Route: r})
	}

	return out
}

// withheld is r, withheld: see Config.SimBriefRecord.
func withheld(r *loaded) *loaded {
	r.withheld = true

	return r
}

// north is p moved nm north.
func north(p route.Point, nm float64) route.Point {
	p.Lat += nm / 60

	return p
}

// The route flown is chosen on the ground at a route's start only, taxiing:
// the next one after a landing, also of a round trip or after circuits,
// once stopped there for stopFor, the one served while it wasn't flown
// yet, and none other at the end of the last.
func TestChoose(t *testing.T) {
	t.Parallel()

	// About 30 NM apart.
	airportA, airportB := route.Point{Lat: 51, Lon: 12}, route.Point{Lat: 51.5, Lon: 12}
	airportC, airportD := route.Point{Lat: 52, Lon: 12}, route.Point{Lat: 52.5, Lon: 12}
	since := time.Unix(1000, 0)
	roundTrip := routesVia(airportA, airportB, airportA)
	// SimBrief's plan from A to B, its alternate C withheld, then a route
	// from D back to A.
	alternate := routesVia(airportA, airportB, airportC)
	alternate[1].withheld = true
	alternate = append(alternate, routesVia(airportD, airportA)...)

	for _, tc := range []struct {
		name    string
		routes  []*loaded
		current int
		at      route.Point
		// flown: airborne since the current route was chosen; esc: the
		// sim's Esc menu holds the flight; going: not stopped, else for
		// stopped, stopFor if 0. next: the next route after current.
		flown, air, noFlight, esc, going, next bool
		knots                                  float64
		stopped                                time.Duration
		want                                   int
	}{
		{name: "no flight", routes: roundTrip, at: airportB, flown: true, noFlight: true, want: 0},
		{name: "Esc menu", routes: roundTrip, at: airportB, flown: true, esc: true, want: 0},
		{name: "at 30 kt", routes: roundTrip, at: airportB, flown: true, knots: 30, want: 0},
		{name: "below 30 kt", routes: roundTrip, at: airportB, flown: true, knots: 29.99, want: 1, next: true},
		{name: "in flight", routes: roundTrip, at: airportB, flown: true, air: true, want: 0},
		{name: "landing run", routes: roundTrip, at: airportB, flown: true, knots: 45, want: 0},
		{name: "elsewhere", routes: roundTrip, at: airportC, flown: true, want: 0},
		{name: "taxiing out", routes: roundTrip, at: airportA, knots: 15, want: 0},
		{name: "landed", routes: roundTrip, at: airportB, flown: true, knots: 15, want: 1, next: true},
		{name: "landed, taxied in", routes: roundTrip, at: airportB, flown: true, want: 1, next: true},
		{name: "touch and go", routes: roundTrip, at: airportB, flown: true, knots: 25, going: true, want: 0},
		{
			name: "a stop and go", routes: roundTrip, at: airportB, flown: true,
			stopped: stopFor - 10*time.Millisecond, want: 0,
		},
		{name: "stopped long enough", routes: roundTrip, at: airportB, flown: true, stopped: stopFor, want: 1, next: true},
		{name: "started at the next", routes: roundTrip, at: airportB, going: true, want: 1},
		{name: "back where it began", routes: roundTrip, current: 1, at: airportA, flown: true, want: 1},
		{name: "a new flight there", routes: roundTrip, current: 1, at: airportA, want: 0},
		{name: "the next flight's", routes: roundTrip, current: 1, at: airportB, want: 1},
		{name: "after the last", routes: roundTrip, current: 1, at: airportB, flown: true, want: 1},
		{
			name: "circuits flown", routes: routesVia(airportA, airportA, airportB), at: airportA,
			flown: true, want: 1, next: true,
		},
		{
			name: "circuits, touch and go", routes: routesVia(airportA, airportA, airportB), at: airportA,
			flown: true, knots: 20, stopped: 5 * time.Second, want: 0,
		},
		{
			name: "before the circuits", routes: routesVia(airportA, airportA, airportB), at: airportA,
			want: 0,
		},
		{
			// The route handed out stays for a flight started again at
			// its start, also where the first route starts too.
			name:   "a new flight at a start shared with the first route",
			routes: routesVia(airportA, airportA, airportB), current: 1, at: airportA, want: 1,
		},
		{
			name: "one left out", routes: routesVia(airportA, airportB, airportC, airportD), at: airportC,
			flown: true, want: 2,
		},
		{
			name: "one before", routes: routesVia(airportA, airportB, airportC, airportD), current: 2,
			at: airportB, want: 1,
		},
		{
			name: "one before, flown", routes: routesVia(airportA, airportB, airportC, airportD),
			current: 2, at: airportB, flown: true, want: 2,
		},
		{name: "within 5 NM", routes: roundTrip, at: north(airportB, 4.9), flown: true, want: 1, next: true},
		{name: "beyond 5 NM", routes: roundTrip, at: north(airportB, 5.1), flown: true, want: 0},
		{name: "landed, withheld", routes: alternate, at: airportB, flown: true, want: 0},
		{name: "started at a withheld", routes: alternate, at: airportB, want: 0},
		{name: "past a withheld", routes: alternate, at: airportD, want: 2},
	} {
		f := position.Flight{
			Sample: position.Sample{
				Lat: tc.at.Lat, Lon: tc.at.Lon, GSKnots: tc.knots, OnGround: !tc.air,
			},
			AirborneAt: since.Add(-time.Minute),
			Stopped:    cmp.Or(tc.stopped, stopFor),
			Live:       !tc.esc,
		}
		if tc.flown {
			f.AirborneAt = since.Add(time.Minute)
		}

		if tc.going {
			f.Stopped = 0
		}

		got, next := choose(tc.routes, tc.current, since, f, !tc.noFlight)
		if got != tc.want || next != tc.next {
			t.Errorf("%s: route %d, next %v, want %d, %v", tc.name, got+1, next, tc.want+1, tc.next)
		}
	}
}

// A route's start is within 5 NM of it, the edge too.
func TestNearStart(t *testing.T) {
	t.Parallel()

	for m, want := range map[float64]bool{0: true, 9259.9: true, 9260: true, 9260.1: false} {
		if got := nearStart(m); got != want {
			t.Errorf("%v m: %v, want %v", m, got, want)
		}
	}
}

// Of a file saved anew in flight, the route most like the one flown is
// served: the same points, else the same start and end, else the same
// start, the nearest to where it was of as like ones; none of another
// start.
func TestLike(t *testing.T) {
	t.Parallel()

	a, b := route.Point{Lat: 51, Lon: 12}, route.Point{Lat: 51.5, Lon: 12}
	c, d := route.Point{Lat: 52, Lon: 12}, route.Point{Lat: 52.5, Lon: 12}
	via := route.Point{Lat: 51.2, Lon: 12.1}
	routeOf := func(points ...route.Point) *loaded {
		var r loaded

		r.Points = points

		return &r
	}

	for _, tc := range []struct {
		name   string
		routes []*loaded
		flown  *loaded
		index  int
		want   int
		ok     bool
	}{
		{"the same", []*loaded{routeOf(a, b), routeOf(b, a)}, routeOf(b, a), 1, 1, true},
		{"a stop added before", []*loaded{routeOf(c, a), routeOf(a, b), routeOf(b, a)}, routeOf(b, a), 1, 2, true},
		{"a stop added in it", []*loaded{routeOf(a, c), routeOf(c, b), routeOf(b, a)}, routeOf(a, b), 0, 0, true},
		{"a point added", []*loaded{routeOf(a, b), routeOf(b, via, a)}, routeOf(b, a), 1, 1, true},
		{
			"the same points before a new end",
			[]*loaded{routeOf(a, via, d), routeOf(a, via, b)},
			routeOf(a, via, b), 0, 1, true,
		},
		{"the same end before", []*loaded{routeOf(a, c), routeOf(a, b)}, routeOf(a, via, b), 0, 1, true},
		{"identical, nearer", []*loaded{routeOf(a, a), routeOf(a, a), routeOf(a, b)}, routeOf(a, a), 1, 1, true},
		{"identical, as near", []*loaded{routeOf(a, a), routeOf(a, b), routeOf(a, a)}, routeOf(a, a), 1, 0, true},
		{"another start", []*loaded{routeOf(c, a), routeOf(a, b)}, routeOf(b, a), 1, 0, false},
		{"withheld", []*loaded{routeOf(a, b), withheld(routeOf(b, c))}, routeOf(b, c), 1, 0, false},
	} {
		got, ok := like(tc.routes, tc.flown, tc.index)
		if got != tc.want || ok != tc.ok {
			t.Errorf("%s: %d, %v, want %d, %v", tc.name, got, ok, tc.want, tc.ok)
		}
	}
}

// Started in flight, the server serves the route of the file a plugin
// holds, once, the first that holds one deciding: also before the sim sent
// a position, placed the aircraft, as MSFS loads the flight or pauses it
// in the air, or with its Esc menu up. Not one withheld nor of another
// file; not on the ground, where the position tells, nor after a route was
// chosen by it, nor in the air once a plugin asked on the ground; and not
// of a file read after the first, nor of one saved anew after a route was
// chosen.
func TestAdopt(t *testing.T) {
	t.Parallel()

	airportA, airportB := route.Point{Lat: 51, Lon: 12}, route.Point{Lat: 51.5, Lon: 12}
	airportC := route.Point{Lat: 52, Lon: 12}
	inAir := position.Flight{
		Sample: position.Sample{Lat: 51.2, Lon: 12, GSKnots: 110}, Live: true, Placed: true,
	}
	paused := inAir
	paused.Placed = false
	esc := inAir
	esc.Live = false
	onGround := position.Flight{
		Sample: position.Sample{Lat: 51.2, Lon: 12, OnGround: true}, Live: true, Placed: true,
	}
	escOnGround := onGround
	escOnGround.Live = false

	fresh := func() *source {
		routes := routesVia(airportA, airportB, airportC, airportA, airportB)
		for i, r := range routes {
			r.ID = string(rune('1' + i))
		}

		routes[2].withheld = true

		return &source{routes: routes, route: routes[0], fresh: true}
	}

	type held struct {
		id string
		f  position.Flight
		ok bool
	}

	for _, tc := range []struct {
		name  string
		holds []held
		want  int
		fresh bool
	}{
		{name: "in flight", holds: []held{{"2", inAir, true}}, want: 1},
		{name: "not placed", holds: []held{{"2", paused, true}}, want: 1},
		{name: "not placed, then placed", holds: []held{{"2", paused, true}, {"2", inAir, true}}, want: 1},
		{name: "no position yet", holds: []held{{"2", position.Flight{}, false}}, want: 1},
		{name: "Esc menu", holds: []held{{"2", esc, true}}, want: 1},
		{name: "the first held decides", holds: []held{{"2", paused, true}, {"4", inAir, true}}, want: 1},
		{name: "the first route held", holds: []held{{"1", paused, true}, {"2", inAir, true}}, want: 0},
		{name: "none held", holds: []held{{"", inAir, true}}, want: 0, fresh: true},
		{name: "another file's", holds: []held{{"other", inAir, true}}, want: 0, fresh: true},
		{name: "withheld", holds: []held{{"3", inAir, true}}, want: 0, fresh: true},
		{name: "withheld, then another", holds: []held{{"3", paused, true}, {"4", inAir, true}}, want: 3},
		{name: "on the ground", holds: []held{{"2", onGround, true}, {"2", inAir, true}}, want: 0},
		// Seen on the ground, the server didn't start in flight.
		{name: "none held on the ground", holds: []held{{"", onGround, true}, {"2", inAir, true}}, want: 0},
		{
			name:  "the route served held on the ground",
			holds: []held{{"1", onGround, true}, {"2", inAir, true}}, want: 0,
		},
		{
			name:  "none held on the ground, then in the Esc menu",
			holds: []held{{"", onGround, true}, {"2", escOnGround, true}}, want: 0, fresh: true,
		},
	} {
		src := fresh()
		for _, h := range tc.holds {
			src.adopt(h.id, h.f, h.ok)
		}

		if src.chosen != tc.want || src.route != src.routes[tc.want] || src.fresh != tc.fresh {
			t.Errorf("%s: route %d, fresh %v, want %d, %v",
				tc.name, src.chosen+1, src.fresh, tc.want+1, tc.fresh)
		}
	}

	// The route served, held by a plugin, is no other to adopt.
	src := fresh()
	if src.adopt("1", inAir, true) || src.fresh {
		t.Errorf("the route served adopted as another: fresh %v", src.fresh)
	}

	// A route chosen by the position stays in the air.
	src = fresh()
	if !src.choose(position.Flight{Sample: position.Sample{
		Lat: airportB.Lat, Lon: airportB.Lon, OnGround: true,
	}, Live: true, Placed: true}, true) {
		t.Fatal("not chosen at the second route's start")
	}

	if src.adopt("1", inAir, true) || src.chosen != 1 {
		t.Errorf("chosen by the position: route %d", src.chosen+1)
	}

	// A file read after the first, e.g. saved anew, is not fresh.
	src = fresh()
	src.read.path = "first"
	src.first(nil)

	if !src.fresh {
		t.Error("the first file read not fresh")
	}

	src.good, src.read.path = src.read, "second"
	src.first(nil)

	if src.fresh || src.adopt("2", inAir, true) {
		t.Errorf("a file read after the first: fresh %v, route %d", src.fresh, src.chosen+1)
	}

	// Saved anew after the position chose a route: not fresh.
	src = fresh()
	src.read.path = "first"
	src.first(nil)
	src.good, src.goodRoutes = src.read, src.routes

	if !src.choose(position.Flight{Sample: position.Sample{
		Lat: airportB.Lat, Lon: airportB.Lon, OnGround: true,
	}, Live: true, Placed: true}, true) {
		t.Fatal("not chosen at the second route's start")
	}

	src.read.mod = time.Unix(1, 0)
	src.first(nil)

	if src.fresh || src.adopt("2", inAir, true) || src.chosen != 0 {
		t.Errorf("saved anew after a route was chosen: fresh %v, route %d", src.fresh,
			src.chosen+1)
	}

	// The first file saved anew in the air, e.g. right after a restart in
	// flight, before a plugin held a route: still fresh.
	src = fresh()
	src.read.path = "first"
	src.first(nil)
	src.good, src.goodRoutes = src.read, src.routes
	src.read.mod = time.Unix(1, 0)
	src.first(func() (position.Flight, bool) { return inAir, true })

	if !src.fresh || !src.adopt("2", inAir, true) || src.chosen != 1 {
		t.Errorf("the first file saved anew: fresh %v, route %d", src.fresh, src.chosen+1)
	}
}

// The log tells where the aircraft was as a route held was adopted: in
// flight, or on the ground at the route's start, else at its end. A
// circuit, which ends where it starts, is adopted at its start.
func TestAdoptedWhere(t *testing.T) {
	t.Parallel()

	airportA, airportB := route.Point{Lat: 51, Lon: 12}, route.Point{Lat: 51.5, Lon: 12}
	flight, circuit := routesVia(airportA, airportB)[0], routesVia(airportA, airportA)[0]
	flightAt := func(p route.Point, onGround bool) position.Flight {
		return position.Flight{
			Sample: position.Sample{Lat: p.Lat, Lon: p.Lon, OnGround: onGround}, Live: true,
		}
	}

	for _, tc := range []struct {
		name string
		r    *loaded
		f    position.Flight
		ok   bool
		want string
	}{
		{"in flight", flight, flightAt(airportA, false), true, "started in flight"},
		{"no position yet", flight, position.Flight{}, false, "started in flight"},
		{"at its start", flight, flightAt(airportA, true), true, "at its start"},
		{"at its end", flight, flightAt(airportB, true), true, "at its end"},
		{"a circuit", circuit, flightAt(airportA, true), true, "at its start"},
	} {
		if got := adoptedWhere(tc.r, tc.f, tc.ok); got != tc.want {
			t.Errorf("%s: %q, want %q", tc.name, got, tc.want)
		}
	}
}

// Restarted on the ground where the route a plugin holds starts, the
// server adopts it, where an earlier route starts there too: circuits at
// A then a flight from A, or a round trip and then on. It follows the
// route before where the aircraft is at that one's end, but for one
// withheld. Where the route held ends there, it adopts it as the one
// flown, from which the position goes on to the next route that starts
// there, not back to an earlier one. A plugin asking first that holds
// none, the route served, one of another file or one withheld decides
// nothing. Elsewhere, or faster than taxiing, the position decides, see
// choose.
func TestAdoptOnGround(t *testing.T) {
	t.Parallel()

	airportA, airportB := route.Point{Lat: 51, Lon: 12}, route.Point{Lat: 51.5, Lon: 12}
	airportC := route.Point{Lat: 52, Lon: 12}
	onGroundAt := func(p route.Point, gs float64) position.Flight {
		return position.Flight{
			Sample: position.Sample{Lat: p.Lat, Lon: p.Lon, GSKnots: gs, OnGround: true},
			Live:   true, Placed: true,
		}
	}

	for _, tc := range []struct {
		name string
		via  []route.Point
		// before are the IDs held by the plugins that ask first.
		before  []string
		holds   string
		f       position.Flight
		want    int
		follows string
		// onto is the route the position chooses at the next look, 0 for
		// none: the one adopted stays.
		onto int
		// withheld: the second route.
		withheld bool
	}{
		{
			name: "circuits, then on", via: []route.Point{airportA, airportA, airportB},
			holds: "2", f: onGroundAt(airportA, 0), want: 1, follows: "1",
		},
		// The EFB app, holding none, or the route served, asks first.
		{
			name: "circuits, then on, asked first", via: []route.Point{airportA, airportA, airportB},
			before: []string{"", "1", "other"}, holds: "2", f: onGroundAt(airportA, 0), want: 1,
			follows: "1",
		},
		// No route follows one withheld, SimBrief's alternate, nor is that
		// one adopted at its end.
		{
			name: "after a withheld", via: []route.Point{airportA, airportB, airportA, airportC},
			before: []string{"2"}, holds: "3", f: onGroundAt(airportA, 0), want: 2, withheld: true,
		},
		{
			name: "round trip, then on", via: []route.Point{airportA, airportB, airportA, airportC},
			holds: "3", f: onGroundAt(airportA, 0), want: 2, follows: "2",
		},
		// Back at A on the second route, before the server went on: the
		// one flown, then the third, not the first, which starts there too.
		{
			name: "at its end, then on", via: []route.Point{airportA, airportB, airportA, airportC},
			holds: "2", f: onGroundAt(airportA, 0), want: 1, onto: 2,
		},
		{
			name: "at its end, asked first", via: []route.Point{airportA, airportB, airportA, airportC},
			before: []string{"", "1", "other"}, holds: "2", f: onGroundAt(airportA, 0), want: 1,
			onto: 2,
		},
		// At the end of the last route, where none starts: it stays.
		{
			name: "at its end", via: []route.Point{airportA, airportB, airportC},
			holds: "2", f: onGroundAt(airportC, 0), want: 1,
		},
		{
			name: "neither at its start nor at its end", via: []route.Point{airportA, airportB, airportC},
			holds: "2", f: onGroundAt(airportA, 0),
		},
		{
			name: "too fast", via: []route.Point{airportA, airportA, airportB},
			holds: "2", f: onGroundAt(airportA, position.TaxiKnots),
		},
		{
			name: "too fast at its end", via: []route.Point{airportA, airportB, airportA, airportC},
			holds: "2", f: onGroundAt(airportA, position.TaxiKnots),
		},
		// Two routes from A, the first not back at A.
		{name: "not after the one before", holds: "2", f: onGroundAt(airportA, 0), want: 1},
	} {
		routes := slices.Concat(routesVia(airportA, airportB), routesVia(airportA, airportC))
		if tc.via != nil {
			routes = routesVia(tc.via...)
		}

		for i, r := range routes {
			r.ID = string(rune('1' + i))
		}

		routes[1].withheld = tc.withheld

		src := &source{routes: routes, route: routes[0], fresh: true}

		// The position first, see Server.current: route 1 stays.
		src.choose(tc.f, true)

		for _, id := range tc.before {
			if src.adopt(id, tc.f, true) || !src.fresh {
				t.Errorf("%s: %q adopted, fresh %v", tc.name, id, src.fresh)
			}
		}

		adopted := src.adopt(tc.holds, tc.f, true)
		if adopted != (tc.want != 0) || src.chosen != tc.want || src.route != routes[tc.want] ||
			src.follows != tc.follows || src.fresh {
			t.Errorf("%s: route %d, follows %q, fresh %v", tc.name, src.chosen+1, src.follows,
				src.fresh)
		}

		// Kept by the position, as chosen now, but for the one flown where
		// a later route starts.
		if src.choose(tc.f, true) != (tc.onto != 0) || src.chosen != cmp.Or(tc.onto, tc.want) {
			t.Errorf("%s: route %d chosen next", tc.name, src.chosen+1)
		}
	}
}

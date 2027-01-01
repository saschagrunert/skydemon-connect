package webplan

import (
	"slices"
	"testing"

	"github.com/saschagrunert/skydemon-connect/internal/flightplan"
)

// notamWayTested is where to ask for NOTAMs for p's first flight.
func notamWayTested(tb testing.TB, p *Planner, picks Picks) NotamWay {
	tb.Helper()

	flight := p.flights[0].Head.ID

	out, err := p.notamWay(GroundArg{Flight: flight, Picks: picks})
	if err != nil {
		tb.Fatalf("%s with %+v: %v", flight, picks, err)
	}

	return out
}

// Each route is asked for along all of its points, from its start to its end.
func TestNotamWay(t *testing.T) {
	t.Parallel()

	p := examplePlanner(t)

	for _, r := range p.flights[0].Routes {
		got := notamWayTested(t, p, Picks{Route: r.Head.ID})
		if len(got.Ways) != 1 || len(got.Ways[0]) != len(r.way()) || got.Alternate != nil {
			t.Fatalf("%s: %+v, want its %d points", r.Head.ID, got, len(r.way()))
		}

		way := r.way()
		for i := range way {
			if got.Ways[0][i] != notamPoint(&way[i].Point) {
				t.Errorf("%s: point %d at %v", r.Head.ID, i, got.Ways[0][i])
			}
		}
	}

	_, err := p.notamWay(GroundArg{Flight: "t9"})
	if got := problemOf(err); err == nil || got.Code != ProblemGone {
		t.Errorf("error %v, want it gone", err)
	}
}

// The alternate isn't on the way there, so it is asked for by itself.
func TestNotamWayOfAlternate(t *testing.T) {
	t.Parallel()

	p := examplePlanner(t)
	r := p.flights[0].Routes[0]
	r.Route.Alternates = []flightplan.Point{{Lat: 49.47312, Lon: 8.51433}}
	r.Diversion = nil

	got := notamWayTested(t, p, Picks{})
	if got.Alternate == nil || *got.Alternate != (NotamPoint{Lat: 49.4731, Lon: 8.5143}) {
		t.Errorf("alternate %v", got.Alternate)
	}
}

// A route of more points than can be asked for at once is in parts without a
// gap, and a place twice in a row is there once.
func TestNotamWays(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		points int
		want   []int
	}{
		{1, []int{1}},
		{2, []int{2}},
		{mostNotamPoints, []int{25}},
		{mostNotamPoints + 1, []int{25, 2}},
		{2*mostNotamPoints - 1, []int{25, 25}},
		{2 * mostNotamPoints, []int{25, 25, 2}},
	} {
		points := make([]NotamPoint, tc.points)
		for i := range points {
			points[i].Lat = float64(i)
		}

		ways := waysOf(points)
		sizes, all := []int{}, points[:1:1]

		for _, way := range ways {
			sizes = append(sizes, len(way))

			if way[0] != all[len(all)-1] {
				t.Errorf("%d points: a part from %v, after %v", tc.points, way[0], all[len(all)-1])
			}

			all = append(all, way[1:]...)
		}

		if !slices.Equal(sizes, tc.want) || !slices.Equal(all, points) {
			t.Errorf("%d points: parts of %v, want %v", tc.points, sizes, tc.want)
		}
	}
}

func TestNotamWayAtOnePlace(t *testing.T) {
	t.Parallel()

	p := examplePlanner(t)
	r := p.flights[0].Routes[0]
	from := r.Route.Points[0]
	r.Route.Points, r.Way = []flightplan.Point{from, from}, nil

	if got := notamWayTested(t, p, Picks{}); len(got.Ways) != 1 || len(got.Ways[0]) != 1 {
		t.Errorf("ways %v, want a single point", got.Ways)
	}
}

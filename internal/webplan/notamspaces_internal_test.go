package webplan

import (
	"fmt"
	"strings"
	"testing"
)

// areaOver is an area of a NOTAM between two longitudes, see stripe.
func areaOver(west, east float64, low, high *NotamLimit) NotamArea {
	return NotamArea{
		Corners: [][2]float64{{49, west}, {49, east}, {52, east}, {52, west}},
		Low:     low, High: high,
	}
}

// notamSpaceText is what is told of these on the way of p's first flight, one
// each: its number, its limits where the way enters it, and how often the flight
// is in it.
func notamSpaceText(tb testing.TB, p *Planner, picks Picks, areas ...NotamArea) string {
	tb.Helper()

	got, err := p.notamSpaces(NotamSpacesArg{
		Flight: p.flights[0].Head.ID, Picks: picks, Air: nil, Areas: areas,
	})
	if err != nil {
		tb.Fatal(err)
	}

	out := make([]string, 0, len(got.Spaces))
	for _, one := range got.Spaces {
		out = append(out,
			fmt.Sprintf("%d: %d-%d in %d", one.Area, one.Low[0], one.High[0], len(one.In)))
	}

	for _, area := range got.Lacks {
		out = append(out, fmt.Sprintf("%d lacks", area))
	}

	return strings.Join(out, ", ")
}

// Each is between its limits, and the flight in it where it is between them,
// too: without one it goes as far as there is any sky.
func TestNotamSpaces(t *testing.T) {
	t.Parallel()

	for name, tc := range map[string]struct {
		picks Picks
		areas []NotamArea
		want  string
	}{
		"through it": {
			areas: []NotamArea{areaOver(7.6, 7.9, &NotamLimit{LimitSea, 2500}, &NotamLimit{LimitLevel, 6500})},
			want:  "0: 2500-6500 in 1",
		},
		"above the flight": {
			areas: []NotamArea{areaOver(7.6, 7.9, &NotamLimit{LimitLevel, 6500}, &NotamLimit{LimitLevel, 9500})},
			want:  "0: 6500-9500 in 0",
		},
		"picked into it": {
			picks: Picks{Altitude: "7500"},
			areas: []NotamArea{areaOver(7.6, 7.9, &NotamLimit{LimitLevel, 6500}, &NotamLimit{LimitLevel, 9500})},
			want:  "0: 6500-9500 in 1",
		},
		"without limits": {
			areas: []NotamArea{areaOver(7.6, 7.9, nil, nil)},
			want:  "0: -2000-66000 in 1",
		},
		"limits that are none": {
			areas: []NotamArea{areaOver(7.6, 7.9, &NotamLimit{"moon", 1}, &NotamLimit{LimitSea, 1e300})},
			want:  "0: -2000-66000 in 1",
		},
		"only the second on the way": {
			areas: []NotamArea{areaOver(5, 6, nil, nil), areaOver(7.6, 7.9, nil, nil)},
			want:  "1: -2000-66000 in 1",
		},
		"outlines that are none": {
			areas: []NotamArea{
				{Corners: [][2]float64{{49, 7}, {52, 8}}},
				{Corners: [][2]float64{{49, 7}, {52, 8}, {1e300, 9}}},
			},
		},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			p := steppedPlanner(t, evenLevels)
			if got := notamSpaceText(t, p, tc.picks, tc.areas...); got != tc.want {
				t.Errorf("%q, want %q", got, tc.want)
			}
		})
	}
}

// One with a limit above the ground is there once the ground is read, the
// others before it.
func TestNotamSpacesOverGround(t *testing.T) {
	t.Parallel()

	p := steppedPlanner(t, evenLevels)
	areas := []NotamArea{
		areaOver(7.4, 7.5, nil, &NotamLimit{LimitGround, 1500}),
		areaOver(7.6, 7.9, nil, nil),
	}

	if got := notamSpaceText(t, p, Picks{}, areas...); got != "1: -2000-66000 in 1, 0 lacks" {
		t.Error(got)
	}

	_, err := p.readTerrain(None{}, testTerrain(t))
	if err != nil {
		t.Fatal(err)
	}

	if got := notamSpaceText(t, p, Picks{}, areas...); !strings.HasPrefix(got, "0: -2000-") ||
		!strings.HasSuffix(got, " in 0, 1: -2000-66000 in 1") {
		t.Error(got)
	}
}

// The page gets when the flight is there, by its time to each place.
func TestNotamSpacesWhen(t *testing.T) {
	t.Parallel()

	p := steppedPlanner(t, evenLevels)

	got, err := p.notamSpaces(NotamSpacesArg{
		Flight: p.flights[0].Head.ID,
		Areas:  []NotamArea{areaOver(0, 20, nil, nil), areaOver(7.6, 7.9, nil, nil)},
	})
	if err != nil {
		t.Fatal(err)
	}

	all, part := got.Spaces[0].Min, got.Spaces[1].Min
	if all == nil || part == nil || all[0] != 0 || part[0] <= 0 || part[1] <= part[0] ||
		all[1] <= part[1] {
		t.Errorf("%v of %v", part, all)
	}
}

// A flight that isn't open any more has none.
func TestNotamSpacesGone(t *testing.T) {
	t.Parallel()

	_, err := examplePlanner(t).notamSpaces(NotamSpacesArg{Flight: "t9"})
	if got := problemOf(err); err == nil || got.Code != ProblemGone {
		t.Errorf("error %v, want it gone", err)
	}
}

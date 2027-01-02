package webplan

import (
	"math"
	"slices"
	"strconv"
	"testing"

	"github.com/saschagrunert/skydemon-connect/internal/airspace"
)

const levelSixtyFive = "FL65/FL65/FL65/FL65/FL65"

// pressedAir is the air of p's first flight with one pressure everywhere.
func pressedAir(tb testing.TB, p *Planner, hPa any) *Air {
	tb.Helper()

	return skyIn(tb, p, exampleAt(14, 0), allValues(groundQNH, hPa))
}

// A flight level is as much lower as the pressure is, and an altitude is where
// it says, while the figures are the same.
func TestTrueHeights(t *testing.T) {
	t.Parallel()

	for name, tc := range map[string]struct {
		levels  string
		hPa     any
		heights []int
		qnh     *int
	}{
		"low":      {levelSixtyFive, 990.9, slices.Repeat([]int{5850}, 4), new(990)},
		"standard": {levelSixtyFive, 1013.25, slices.Repeat([]int{6500}, 4), new(1013)},
		"high":     {levelSixtyFive, 1030, slices.Repeat([]int{6950}, 4), new(1030)},
		"unknown":  {levelSixtyFive, nil, slices.Repeat([]int{6500}, 4), nil},
		"altitudes": {
			"6500/6500/6500/6500/6500", 990, slices.Repeat([]int{6500}, 4), nil,
		},
		"both": {
			"4500/4500/FL65/FL65/4500", 990, []int{4500, 5850, 5850, 4500}, new(990),
		},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			p := steppedPlanner(t, tc.levels)
			usual := planIn(t, p, pressedAir(t, p, nil)).Flown
			got := planIn(t, p, pressedAir(t, p, tc.hPa)).Flown

			if !slices.Equal(got.Heights, tc.heights) ||
				hPaText(got.QNH) != hPaText(tc.qnh) {
				t.Errorf("%v by %s", got.Heights, hPaText(got.QNH))
			}

			if got.Top != slices.Max(tc.heights) || !got.Reached {
				t.Errorf("top %d", got.Top)
			}

			if *got.Trip != *usual.Trip || *got.Minutes != *usual.Minutes ||
				!slices.Equal(got.Levels, usual.Levels) {
				t.Errorf("%v L in %d min, as it says %v L in %d min", *got.Trip, *got.Minutes,
					*usual.Trip, *usual.Minutes)
			}

			checkLine(t, &got, &usual)
		})
	}
}

// hPaText is a number that may be missing.
func hPaText(v *int) string {
	if v == nil {
		return "none"
	}

	return strconv.Itoa(*v)
}

// checkLine holds a line against the one of the levels as they say: at both
// ends it is the same, in cruise as high as its leg is, and it never climbs
// where that descends.
func checkLine(t *testing.T, got, usual *Choice) {
	t.Helper()

	last := len(got.Path) - 1
	if last != len(usual.Path)-1 || got.Path[0].Ft != usual.Path[0].Ft ||
		got.Path[last].Ft != usual.Path[last].Ft {
		t.Fatalf("from %v to %v", got.Path[0], got.Path[last])
	}

	for i, one := range got.Path[1:] {
		before, was := got.Path[i].Ft, usual.Path[i].Ft
		if (one.Ft-before)*(usual.Path[i+1].Ft-was) < 0 {
			t.Errorf("from %.0f to %.0f ft at %.1f NM", before, one.Ft, one.NM)
		}

		if one.Phase == PhaseCruise &&
			(one.Ft != before || !slices.Contains(got.Heights, int(one.Ft))) {
			t.Errorf("cruise from %.0f to %.0f ft at %.1f NM", before, one.Ft, one.NM)
		}
	}
}

// A climb to an altitude that only a point ends, and on to a flight level, is as
// high there as it says.
func TestTrueHeightsOnClimb(t *testing.T) {
	t.Parallel()

	s := &sums{
		NM: []float64{0, 10, 30}, Levels: []int{4000, 7000}, SunkFt: 600,
		Units: []LevelUnit{LevelFeet, LevelFlightLevel},
		Flown: &flown{Path: []PathPoint{
			{NM: 0, Ft: 1000, Phase: PhaseClimb},
			{NM: 5, Ft: 2500, Phase: PhaseClimb},
			{NM: 10, Ft: 4000, Phase: PhaseClimb},
			{NM: 15, Ft: 5500, Phase: PhaseClimb},
			{NM: 20, Ft: 7000, Phase: PhaseClimb},
			{NM: 22, Ft: 7000, Phase: PhaseCruise},
			{NM: 25, Ft: 4000, Phase: PhaseDescent},
			{NM: 30, Ft: 2000, Phase: PhaseDescent},
		}},
	}

	want := []float64{1000, 2500, 4000, 5200, 6400, 6400, 3760, 2000}
	for i, ft := range s.line() {
		if math.Abs(ft-want[i]) > 0.5 {
			t.Errorf("place %d at %.0f ft, want %.0f", i, ft, want[i])
		}
	}

	// It turns round before it gets there, where it is as much lower.
	s.Levels = []int{9000, 9000}
	s.Units[0] = LevelFlightLevel
	s.Flown.Path[5] = s.Flown.Path[4]

	if got := s.line()[4]; got != 6400 {
		t.Errorf("the top at %.0f ft", got)
	}

	// Without a climb it starts there.
	s.Flown.Path = []PathPoint{
		{NM: 0, Ft: 9000, Phase: PhaseClimb}, {NM: 30, Ft: 9000, Phase: PhaseCruise},
	}
	if got := s.line(); got[0] != 8400 || got[1] != 8400 {
		t.Errorf("without a climb %v", got)
	}
}

// The ground is that much nearer, and so are airspace and NOTAMs, but at a limit
// that is a flight level a flight at it stays.
func TestTrueHeightsAround(t *testing.T) {
	t.Parallel()

	p := steppedPlanner(t, levelSixtyFive)
	testSky(t, p,
		stripe(airspace.ClassC, 7.6, 7.7, atLevel(6500), atLevel(10000)),
		stripe(airspace.ClassD, 7.8, 7.9, overSea(2500), overSea(6000)),
		stripe(airspace.ClassA, 8, 8.1, atLevel(6000), overSea(70000)))

	_, err := p.readTerrain(None{}, testTerrain(t, onSecond(5000)))
	if err != nil {
		t.Fatal(err)
	}

	air := pressedAir(t, p, 990)
	terrain := planIn(t, p, air).Terrain

	if text := terrainText(terrain); text != "5000 ft, 850 above to 2" {
		t.Errorf("the ground: %s", text)
	}

	got, err := p.spacesOf(SpacesArg{Flight: p.flights[0].Head.ID, Picks: Picks{}, Air: air})
	if err != nil {
		t.Fatal(err)
	}

	if text := spaceText(got); text != "C FL 65-FL 100 in 0, D 2,500 ft-6,000 ft in 1 asks, "+
		"A FL 60-unlimited in 1 asks, worst A" {
		t.Errorf("the airspace: %s", text)
	}

	if c, a := got.Spaces[0], got.Spaces[2]; c.Low[0] != 5850 || c.High[0] != 9350 ||
		a.Low[0] != 5350 || a.High[0] != 70000 {
		t.Errorf("limits %+v, %+v", c, a)
	}

	areas := []NotamArea{
		areaOver(7.6, 7.9, &NotamLimit{LimitSea, 6000}, &NotamLimit{LimitLevel, 6500}),
	}

	notams, err := p.notamSpaces(
		NotamSpacesArg{Flight: p.flights[0].Head.ID, Picks: Picks{}, Air: air, Areas: areas})
	if err != nil {
		t.Fatal(err)
	}

	// Its ceiling is below its floor then: it has nothing in between.
	if one := notams.Spaces[0]; one.Low[0] != 6000 || one.High[0] != 6000 || len(one.In) > 0 {
		t.Errorf("a NOTAM's %+v", one)
	}
}

// An altitude below a flight level as it says may be above where it really is.
func TestSunkAirspaceOverAltitude(t *testing.T) {
	t.Parallel()

	p := steppedPlanner(t, "6000/6000/6000/6000/6000")
	testSky(t, p, stripe(airspace.ClassC, 7.6, 7.7, atLevel(6500), atLevel(10000)))

	for hPa, want := range map[float64]int{990: 1, 1013.25: 0} {
		got, err := p.spacesOf(SpacesArg{
			Flight: p.flights[0].Head.ID, Picks: Picks{}, Air: pressedAir(t, p, hPa),
		})
		if err != nil {
			t.Fatal(err)
		}

		if len(got.Spaces[0].In) != want {
			t.Errorf("at %v hPa in %v", hPa, got.Spaces[0].In)
		}
	}
}

package webplan

import (
	"fmt"
	"math"
	"reflect"
	"slices"
	"testing"

	"github.com/saschagrunert/skydemon-connect/internal/terrain"
)

// hill is made-up ground around a position.
type hill struct {
	Lat, Lon float64
	Ft       int
}

// onSecond and onThird are hills beside the middle of the second and of the
// third leg of steppedFile, 2 NM off it, and farOff one 9 NM off the second.
func onSecond(ft int) hill { return hill{Lat: 50.6, Lon: 7.58, Ft: ft} }
func onThird(ft int) hill  { return hill{Lat: 50.28, Lon: 8.2, Ft: ft} }
func farOff(ft int) hill   { return hill{Lat: 50.7, Lon: 7.72, Ft: ft} }

// atTurn is a hill within 5 NM of the end of the second leg, but of no place
// on the third.
func atTurn(ft int) hill { return hill{Lat: 50.52, Lon: 7.67, Ft: ft} }

// testTerrain is a file of the ground of Central Europe with the hills.
func testTerrain(tb testing.TB, hills ...hill) []byte {
	tb.Helper()

	corner, tile := terrain.Corner{Lat: 40, Lon: 0}, new(terrain.Tile)

	for _, h := range hills {
		row := int((h.Lat - float64(corner.Lat)) * terrain.PerDegree)
		col := int((h.Lon - float64(corner.Lon)) * terrain.PerDegree)
		tile[row*terrain.Side+col] = uint16(h.Ft / terrain.UnitFt)
	}

	data, err := terrain.Encode(corner, tile)
	if err != nil {
		tb.Fatal(err)
	}

	return data
}

// terrainText is what a plan tells of the ground.
func terrainText(got PlanTerrain) string {
	if got.Highest == nil || got.Tightest == nil {
		return "-"
	}

	return fmt.Sprintf("%d ft, %d above to %d", *got.Highest, got.Tightest.Above, got.Tightest.To)
}

func TestTerrain(t *testing.T) {
	t.Parallel()

	const (
		even  = "4500/4500/4500/4500/4500"
		steps = "3500/3500/5500/3500/3500"
	)

	for name, tc := range map[string]struct {
		levels string
		picks  Picks
		hills  []hill
		want   string
	}{
		"one altitude": {
			levels: even, hills: []hill{onSecond(2900), onThird(2600), farOff(4000)},
			want: "2900 ft, 1600 above to 2",
		},
		"just enough": {
			levels: even, hills: []hill{onSecond(2500)},
			want: "2500 ft, 2000 above to 2",
		},
		"a lower one picked": {
			levels: even, picks: Picks{Altitude: "2500"}, hills: []hill{onSecond(2900)},
			want: "2900 ft, -400 above to 2",
		},
		"the lower leg over the lower ground": {
			levels: steps, hills: []hill{onSecond(3300), onThird(2600)},
			want: "3300 ft, 900 above to 3",
		},
		"a descent begun before the ground is behind": {
			levels: steps, hills: []hill{atTurn(3000)},
			want: "3000 ft, 500 above to 3",
		},
		"moved": {
			levels: steps, picks: Picks{Altitude: "4500"}, hills: []hill{onThird(2600)},
			want: "2600 ft, 1900 above to 3",
		},
		"flight levels": {
			levels: "FL65/FL65/FL65/FL65/FL65", hills: []hill{onSecond(3900)},
			want: "3900 ft, 2600 above to 2",
		},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			p := steppedPlanner(t, tc.levels)

			got := planOf(t, p, 0, tc.picks).Terrain
			if want := []string{"N40E000.gz"}; !slices.Equal(got.Files, want) ||
				terrainText(got) != "-" {
				t.Errorf("before: %q, %s", got.Files, terrainText(got))
			}

			_, err := p.readTerrain(None{}, testTerrain(t, tc.hills...))
			if err != nil {
				t.Fatal(err)
			}

			got = planOf(t, p, 0, tc.picks).Terrain
			if len(got.Files) > 0 || terrainText(got) != tc.want {
				t.Errorf("%q, %s\nwant %s", got.Files, terrainText(got), tc.want)
			}
		})
	}
}

// A flight that doesn't get to its altitude is that much nearer to the ground.
func TestTerrainNotReached(t *testing.T) {
	t.Parallel()

	p := steppedPlanner(t, "17500/17500/17500/17500/17500")

	_, err := p.readTerrain(None{}, testTerrain(t, onSecond(2900)))
	if err != nil {
		t.Fatal(err)
	}

	plan := planOf(t, p, 0, Picks{})
	// To 100 ft below.
	top := plan.Terrain.Tightest.Above + 2900
	if plan.Flown.Reached || top%100 != 0 || top > plan.Flown.Top || plan.Flown.Top-top > 100 {
		t.Errorf("%+v with the top at %d ft", plan.Terrain.Tightest, plan.Flown.Top)
	}
}

// Ground that isn't there to read is no ground at the sea's level.
func TestTerrainDamaged(t *testing.T) {
	t.Parallel()

	p := steppedPlanner(t, "4500/4500/4500/4500/4500")

	for _, data := range [][]byte{nil, []byte("<html>"), testTerrain(t)[:99]} {
		_, err := p.readTerrain(None{}, data)
		if code := problemOf(err).Code; code != ProblemDamaged {
			t.Errorf("%.9q: %s", data, code)
		}
	}

	if got := planOf(t, p, 0, Picks{}).Terrain; len(got.Files) != 1 || got.Highest != nil {
		t.Errorf("%+v", got)
	}
}

// The ground for the drawing goes from field to field, each at its elevation,
// and is that of the route picked, whatever else is.
func TestTerrainDrawn(t *testing.T) {
	t.Parallel()

	p := steppedPlanner(t, "4500/4500/4500/4500/4500")
	flight := p.listing().Flights[0]

	ask := func() Ground {
		t.Helper()

		got, err := p.groundOf(GroundArg{Flight: flight.ID, Picks: Picks{Altitude: "2500"}})
		if err != nil {
			t.Fatal(err)
		}

		return got
	}

	if got := ask(); len(got.NM)+len(got.Ft) != 0 {
		t.Errorf("before: %+v", got)
	}

	_, err := p.readTerrain(None{}, testTerrain(t, onSecond(2900)))
	if err != nil {
		t.Fatal(err)
	}

	got := ask()
	plan := planOf(t, p, 0, Picks{})
	last := len(got.NM) - 1

	if len(got.Ft) != len(got.NM) || !slices.IsSorted(got.NM) || got.NM[0] != 0 ||
		math.Abs(got.NM[last]-plan.Flown.Dist) > 0.1 {
		t.Errorf("%+v along %.1f NM", got, plan.Flown.Dist)
	}

	if slices.Max(got.Ft) != 2900 || got.Ft[0] != *flight.From.ElevationFt ||
		got.Ft[last] != *flight.To.ElevationFt {
		t.Errorf("%v", got.Ft)
	}
	// Only what is near to its one hill, whose cell is 3 NM high.
	from := got.NM[slices.Index(got.Ft, 2900)]
	for i, ft := range got.Ft[1:last] {
		if ft == 2900 && got.NM[i+1]-from > 2*terrainWithinNM+3 {
			t.Errorf("%d ft from %.1f to %.1f NM", ft, from, got.NM[i+1])
		}
	}

	_, err = p.groundOf(GroundArg{Flight: "t9", Picks: Picks{}})
	if code := problemOf(err).Code; code != ProblemGone {
		t.Errorf("%s", code)
	}
}

func TestTerrainDrawnFewer(t *testing.T) {
	t.Parallel()

	all := make([]below, 0, 12)
	for i, ft := range []int{100, 200, 700, 300, 400, 500, 900, 600, 0, 0, 800, 150} {
		// The first leg ends after 4 NM.
		all = append(all, below{NM: float64(i), Ft: ft, Leg: min(i/5, 1)})
	}

	for most, want := range map[int]Ground{
		12: {
			NM: []float64{0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11},
			Ft: []int{100, 200, 700, 300, 400, 500, 900, 600, 0, 0, 800, 150},
		},
		4: {
			NM: []float64{0, 2, 4, 6, 10, 11},
			Ft: []int{100, 700, 400, 900, 800, 150},
		},
		6: {
			NM: []float64{0, 2, 3, 4, 6, 7, 10, 11},
			Ft: []int{100, 700, 300, 400, 900, 600, 800, 150},
		},
	} {
		if got := drawnGround(all, most); !reflect.DeepEqual(got, want) {
			t.Errorf("%d: %+v", most, got)
		}
	}
}

package webplan

import (
	"fmt"
	"slices"
	"strings"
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
	leg := func(l *TerrainLeg) string {
		if l == nil {
			return "-"
		}

		return fmt.Sprintf("%d ft to %d, %d below %s", l.Ft, l.To, l.Above,
			levelText(l.LevelFt, levelUnit(l.FlightLevel)))
	}

	return leg(got.Highest) + "; " + leg(got.Tightest) + "; " + strings.Join(got.Low, " ")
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
			want: "2900 ft to 2, 1600 below 4,500 ft; 2900 ft to 2, 1600 below 4,500 ft; " +
				"2,500 ft 3,500 ft",
		},
		"just enough": {
			levels: even, hills: []hill{onSecond(2500)},
			want: "2500 ft to 2, 2000 below 4,500 ft; 2500 ft to 2, 2000 below 4,500 ft; 2,500 ft",
		},
		"a lower one picked": {
			levels: even, picks: Picks{Altitude: "2500"}, hills: []hill{onSecond(2900)},
			want: "2900 ft to 2, -400 below 2,500 ft; 2900 ft to 2, -400 below 2,500 ft; 3,500 ft",
		},
		"the lower leg over the lower ground": {
			levels: steps, hills: []hill{onSecond(3300), onThird(2600)},
			want: "3300 ft to 2, 2200 below 5,500 ft; 2600 ft to 3, 900 below 3,500 ft; " +
				"−2,000 ft −1,000 ft",
		},
		"moved": {
			levels: steps, picks: Picks{Altitude: "4500"}, hills: []hill{onThird(2600)},
			want: "2600 ft to 3, 1900 below 4,500 ft; 2600 ft to 3, 1900 below 4,500 ft; " +
				"−2,000 ft −1,000 ft Steps",
		},
		"flight levels": {
			levels: "FL65/FL65/FL65/FL65/FL65", hills: []hill{onSecond(3900)},
			want: "3900 ft to 2, 2600 below FL65; 3900 ft to 2, 2600 below FL65; 2,500 ft 4,500 ft",
		},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			p := steppedPlanner(t, tc.levels)

			got := planOf(t, p, 0, tc.picks).Terrain
			if want := []string{"N40E000.gz"}; !slices.Equal(got.Files, want) ||
				terrainText(got) != "-; -; " {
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
	if got := plan.Terrain.Highest; plan.Flown.Reached || got.FlightLevel ||
		got.LevelFt%100 != 0 || got.LevelFt > plan.Flown.Top || plan.Flown.Top-got.LevelFt > 100 {
		t.Errorf("%+v with the top at %d ft", got, plan.Flown.Top)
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

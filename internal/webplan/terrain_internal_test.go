package webplan

import (
	"fmt"
	"math"
	"os"
	"reflect"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/flightplan"
	"github.com/saschagrunert/skydemon-connect/internal/terrain"
)

// hill is made-up ground around a position, or an obstacle there.
type hill struct {
	Lat, Lon float64
	Ft       int
	Mast     bool
}

// mast is an obstacle where the hill is.
func mast(h hill) hill {
	h.Mast = true

	return h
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
		if h.Mast {
			tile.Put(corner, h.Lat, h.Lon, float64(h.Ft))

			continue
		}

		row := int((h.Lat - float64(corner.Lat)) * terrain.PerDegree)
		col := int((h.Lon - float64(corner.Lon)) * terrain.PerDegree)
		tile.Cells[row*terrain.Side+col] = uint16(h.Ft / terrain.UnitFt)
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

	mark := func(isObstacle bool) string { return map[bool]string{true: " mast"}[isObstacle] }

	return fmt.Sprintf("%d ft%s, %d above%s to %d", *got.Highest, mark(got.Obstacle),
		got.Tightest.Above, mark(got.Tightest.Obstacle), got.Tightest.To)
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
		"a mast higher than the hills": {
			levels: even, hills: []hill{onSecond(2900), mast(onThird(3250))},
			want: "3300 ft mast, 1200 above mast to 3",
		},
		"a mast as high as a hill": {
			levels: even, hills: []hill{mast(onSecond(2900)), onThird(2900)},
			want: "2900 ft, 1600 above mast to 2",
		},
		"a mast and a hill as high on a leg": {
			levels: even, hills: []hill{mast(onSecond(2900)), onSecond(2900)},
			want: "2900 ft, 1600 above to 2",
		},
		"a hill higher than the mast nearest to the altitude": {
			levels: steps, hills: []hill{mast(onSecond(3800)), onThird(2400)},
			want: "3800 ft mast, 1100 above to 3",
		},
		"a mast too far off": {
			levels: even, hills: []hill{onSecond(2500), mast(farOff(4000))},
			want: "2500 ft, 2000 above to 2",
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

// Each leg tells the altitude that its own ground asks for, and a hill beside a
// point counts for both of its legs.
func TestTerrainLegs(t *testing.T) {
	t.Parallel()

	p := steppedPlanner(t, "4500/4500/4500/4500/4500")

	leasts := func() []int {
		t.Helper()

		var out []int

		for _, point := range planOf(t, p, 0, Picks{}).Points[1:] {
			if point.Leg.LeastFt != nil {
				out = append(out, *point.Leg.LeastFt)
			}
		}

		return out
	}

	if got := leasts(); len(got) > 0 {
		t.Errorf("before: %v", got)
	}

	_, err := p.readTerrain(None{}, testTerrain(t, atTurn(3000)))
	if err != nil {
		t.Fatal(err)
	}

	// At the ends it is the airfields', of 197 and 384 ft.
	if got := leasts(); !slices.Equal(got, []int{1200, 4000, 4000, 1400}) {
		t.Errorf("%v", got)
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

	if got.Hills != nil {
		t.Errorf("hills of their own: %v", got.Hills)
	}

	// Only what is near to its one hill, whose cell is 3 NM high.
	from := got.NM[slices.Index(got.Ft, 2900)]
	for i, ft := range got.Ft[1:last] {
		if ft == 2900 && got.NM[i+1]-from > 2*terrainWithinNM+3 {
			t.Errorf("%d ft from %.1f to %.1f NM", ft, from, got.NM[i+1])
		}
	}

	_, err = p.readTerrain(None{}, testTerrain(t, onSecond(2900), mast(onThird(3800))))
	if err != nil {
		t.Fatal(err)
	}

	got = ask()
	if len(got.Hills) != len(got.NM) || slices.Max(got.Ft) != 3800 ||
		slices.Max(got.Hills) != 2900 {
		t.Errorf("with a mast: %+v", got)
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
		all = append(all, below{NM: float64(i), Ft: ft, Hill: ft, Leg: min(i/5, 1)})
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

// wideFile is the example's route with so many points, each far from the one
// before: round the world many times, as a file made to keep the page busy.
func wideFile(tb testing.TB, points int) []byte {
	tb.Helper()

	data, err := os.ReadFile(exampleDir + exampleFile)
	if err != nil {
		tb.Fatal(err)
	}

	before, rest, _ := strings.Cut(string(data), "<RhumbLineRoute")
	_, after, _ := strings.Cut(rest, "<ReferencedAirfields")

	var legs strings.Builder

	for i := 1; i < points; i++ {
		at := flightplan.Position(float64(i*37%160-80), float64(i*91%340-170))
		legs.WriteString(`<RhumbLineRoute To="` + at + `" ToType="ReportingPoint" Level="MSL" />`)
	}

	return []byte(before + legs.String() + "<ReferencedAirfields" + after)
}

// A way longer than any flight has no ground, and asks for none, nor for a
// forecast, and its night is only that of a week: the page would stand still
// for minutes while it looks at each mile and minute of it.
func TestWayRoundTheWorld(t *testing.T) {
	t.Parallel()

	// Far more than it takes, also on a machine that is busy: it was minutes.
	const patience = 20 * time.Second

	p := New("test")
	testOpen(t, p, "wide.flightplan", wideFile(t, maxPoints))

	id := p.flights[0].Head.ID
	began := time.Now()
	plan := planOf(t, p, 0, Picks{})

	ground, err := p.groundOf(GroundArg{Flight: id, Picks: Picks{}})
	if err != nil {
		t.Fatal(err)
	}

	drawn, err := p.mapOf(MapArg{Flight: id, Aspect: 1, Times: 1})
	if err != nil {
		t.Fatal(err)
	}

	asked, err := p.windsRequest(WindsRequestArg{
		Flight: id, Departures: map[string]int64{}, Now: exampleNow().UnixMilli(),
	})
	if err != nil {
		t.Fatal(err)
	}

	// Its way isn't cut for a forecast that nobody asks for.
	isCut := p.flights[0].Routes[0].Pieces != nil

	air := drawnAirOf(t, p, Picks{}, nil, 0)

	if took := time.Since(began); took > patience {
		t.Errorf("took %s", took)
	}

	if got := plan.Terrain; len(got.Files) > 0 || got.Highest != nil || len(ground.Ft) > 0 ||
		drawn.Ground != nil || len(drawn.Files) > 0 {
		t.Errorf("%+v, %d places, map %v", got, len(ground.Ft), drawn.Files)
	}

	if asked.URL != nil || asked.Why == nil || *asked.Why != WindsFar || isCut {
		t.Errorf("%+v, cut for it: %v", asked, isCut)
	}

	if last := air.Dark[len(air.Dark)-1]; plan.Flown.Minutes == nil ||
		*plan.Flown.Minutes <= longestDark || last.To > longestDark {
		t.Errorf("night until %d min", last.To)
	}
}

// A flight across an ocean still has its ground, and asks for its files in the
// order of its way.
func TestTerrainOfLongWay(t *testing.T) {
	t.Parallel()

	const text = `<DivelementsFlightPlanner><PrimaryRoute Start="N500200.00 E0083400.00" Level="FL350">` +
		`<RhumbLineRoute To="N520000.00 W0200000.00" /><RhumbLineRoute To="N403800.00 W0734700.00" />` +
		`</PrimaryRoute></DivelementsFlightPlanner>`

	p := New("test")
	testOpen(t, p, "ocean.flightplan", []byte(text))

	want := []string{"N40E000.gz", "N40W020.gz", "N40W040.gz", "N40W060.gz", "N40W080.gz"}
	if got := planOf(t, p, 0, Picks{}).Terrain; !slices.Equal(got.Files, want) {
		t.Fatalf("%q, want %q", got.Files, want)
	}

	for _, corner := range terrain.Corners() {
		data, err := terrain.Encode(corner, new(terrain.Tile))
		if err != nil {
			t.Fatal(err)
		}

		_, err = p.readTerrain(None{}, data)
		if err != nil {
			t.Fatal(err)
		}
	}

	got := planOf(t, p, 0, Picks{}).Terrain
	if len(got.Files) > 0 || got.Highest == nil || *got.Highest != 0 {
		t.Errorf("%+v", got)
	}
}

// The longest flights there are still have their ground, and a quick one its
// level above it: also to the other side of the world, which is farther by the
// line of one track than half around it.
func TestTerrainOfFarthestWay(t *testing.T) {
	t.Parallel()

	// Hills everywhere, higher than any airfield here.
	const hillsFt = 9000

	for _, tc := range []struct {
		from, to        string
		leastNM, mostNM float64
	}{
		{"EDDF", "YSSY", 7000, 10000},
		{"LEMD", "NZWN", 180 * 60, mostGroundNM},
	} {
		p := openedPlanner(t, opening{Name: "Diamond DA40D (D-EXXX).aircraft"})

		_, err := p.airports(None{}, []byte("airports\t2026-06-20\n"+
			"A\tNZWN\tWellington\t-41.327\t174.805\t41\t\n"+
			"A\tYSSY\tSydney\t-33.946\t151.177\t21\t\n"+
			"A\tLEMD\tMadrid\t40.472\t-3.561\t1998\t\n"+
			"A\tEDDF\tFrankfurt\t50.033\t8.570\t364\t\n"))
		if err != nil {
			t.Fatal(err)
		}

		hills := new(terrain.Tile)
		for i := range hills.Cells {
			hills.Cells[i] = hillsFt / terrain.UnitFt
		}

		for _, corner := range terrain.Corners() {
			p.ground[corner] = hills
		}

		made, data, err := p.paste(PasteArg{
			Text: tc.from + " " + tc.to, Aircraft: p.listing().Aircraft[0].ID,
		})
		if err != nil {
			t.Fatal(err)
		}

		f := testOpen(t, p, made.Name, data)
		plan := planOf(t, p, 0, Picks{})

		// To the east, 1,000 ft above the hills.
		if nm := p.flights[0].Head.Routes[0].NM; nm < tc.leastNM || nm > tc.mostNM ||
			len(made.Terrain) > 0 || f.Parsed[0].LevelFt != 11500 ||
			plan.Terrain.Highest == nil || *plan.Terrain.Highest != hillsFt {
			t.Errorf("%s-%s: %.0f NM at %d ft, %+v", tc.from, tc.to, nm, f.Parsed[0].LevelFt,
				plan.Terrain)
		}
	}
}

// BenchmarkGround is the ground of a flight as each draw asks for it: the
// example's with its file and without, a flight across an ocean, and a way of
// a hundred points round the world.
func BenchmarkGround(b *testing.B) {
	for _, tc := range []struct {
		why  string
		open func(p *Planner)
	}{
		{"read", func(p *Planner) {
			_, err := p.readTerrain(None{}, testTerrain(b, onSecond(2900)))
			if err != nil {
				b.Fatal(err)
			}
		}},
		{"lacking", func(*Planner) {}},
		{"across an ocean", func(p *Planner) { testOpen(b, p, "ocean.flightplan", wideFile(b, 2)) }},
		{"round the world", func(p *Planner) { testOpen(b, p, "wide.flightplan", wideFile(b, 100)) }},
	} {
		b.Run(tc.why, func(b *testing.B) {
			p := openedPlanner(b, opening{Name: exampleFile})
			tc.open(p)

			picked := p.flights[len(p.flights)-1].pick(Picks{})

			for b.Loop() {
				p.groundBelow(picked)
			}
		})
	}
}

package webplan

import (
	"fmt"
	"math"
	"slices"
	"strings"
	"testing"

	"github.com/saschagrunert/skydemon-connect/internal/flightplan"
	"github.com/saschagrunert/skydemon-connect/internal/position"
	"github.com/saschagrunert/skydemon-connect/internal/terrain"
)

// mapTested is the map of p's first flight.
func mapTested(tb testing.TB, p *Planner, aspect float64) RouteMap {
	tb.Helper()

	out, err := p.mapOf(MapArg{Flight: p.flights[0].Head.ID, Aspect: aspect, Times: 1})
	if err != nil {
		tb.Fatal(err)
	}

	return out
}

func fieldIDs(fields []MapField) []string {
	out := make([]string, 0, len(fields))
	for _, one := range fields {
		out = append(out, one.ID)
	}

	return out
}

// All routes are on the map, whatever its shape, and as long there as they are.
func TestMap(t *testing.T) {
	t.Parallel()

	p := examplePlanner(t)

	for _, aspect := range []float64{0, 0.7, 1.8, 3.5} {
		got := mapTested(t, p, aspect)
		if len(got.Routes) != len(p.flights[0].Routes) || len(got.Routes) < 3 {
			t.Fatalf("%d routes", len(got.Routes))
		}

		if ids := fieldIDs(got.Fields); !slices.Equal(ids, []string{"EDKB", "EDFE"}) {
			t.Errorf("fields %q", ids)
		}

		high := got.NM / max(aspect, leastAspect)

		for i, r := range got.Routes {
			way := p.flights[0].Routes[i].way()

			for next, one := range r.Points {
				if min(one.X, one.Y) < mapEdge/2 || max(one.X, one.Y) > 1-mapEdge/2 {
					t.Errorf("aspect %v: %s at %v, %v", aspect, one.ID, one.X, one.Y)
				}

				if next == 0 {
					continue
				}

				last := r.Points[next-1]
				long := math.Hypot((one.X-last.X)*got.NM, (one.Y-last.Y)*high)

				from, to := &way[next-1], &way[next]

				want, _ := position.RhumbLine(from.Lat, from.Lon, to.Lat, to.Lon)
				if want /= position.MetersPerNM; math.Abs(long-want) > 0.02*want+0.1 {
					t.Errorf("aspect %v: %.2f NM to %s, want %.2f", aspect, long, one.ID, want)
				}
			}
		}
	}

	_, err := p.mapOf(MapArg{Flight: "t9", Aspect: 1, Times: 1})
	if code := problemOf(err).Code; code != ProblemGone {
		t.Errorf("%s", code)
	}
}

// The alternate of a route is on the map, too, once.
func TestMapAlternate(t *testing.T) {
	t.Parallel()

	p := examplePlanner(t)
	for _, r := range p.flights[0].Routes {
		// Mannheim City, further south than all else.
		r.Route.Alternates = []flightplan.Point{{Lat: 49.4731, Lon: 8.5143}}
		r.Diversion = nil
	}

	got := mapTested(t, p, 2)
	if len(got.Fields) != 3 {
		t.Fatalf("%+v", got.Fields)
	}

	if last := got.Fields[2]; last.Y > 1 || last.Y < got.Fields[1].Y {
		t.Errorf("%+v", last)
	}
}

func TestMapFrame(t *testing.T) {
	t.Parallel()

	type point = flightplan.Point

	for name, tc := range map[string]struct {
		way  []point
		west float64
		east float64
	}{
		"around a field": {[]point{{Lat: 0, Lon: 7}, {Lat: 0, Lon: 7}}, 7 - 1.0/3, 7 + 1.0/3},
		"to the east over 180°": {
			[]point{{Lat: 0, Lon: 179}, {Lat: 0, Lon: -179}},
			180 - 1/(1-2*mapEdge), 180 + 1/(1-2*mapEdge),
		},
		"to the west over 180°": {
			[]point{{Lat: 0, Lon: -179}, {Lat: 0, Lon: 179}},
			-180 - 1/(1-2*mapEdge), -180 + 1/(1-2*mapEdge),
		},
		"around the world": {
			[]point{{Lat: 0, Lon: 0}, {Lat: 0, Lon: 170}, {Lat: 0, Lon: -20}}, -10, 350,
		},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			got := frameOf([][]point{tc.way}, 2)
			if math.Abs(got.West-tc.west) > 0.01 || math.Abs(got.West+got.Across-tc.east) > 0.01 ||
				math.Abs(got.Across-2*got.Up) > 1e-9 {
				t.Errorf("%+v", got)
			}

			for _, one := range tc.way {
				if x, y := got.spot(one.Lat, one.Lon); x < 0 || x > 1 || y != 0.5 {
					t.Errorf("%v at %v, %v", one, x, y)
				}
			}
		})
	}

	// It ends before the poles, where Mercator's map has no end.
	got := frameOf([][]point{{{Lat: 90, Lon: 0}, {Lat: -90, Lon: 0}}}, 1)
	if x, y := got.spot(90, 0); math.IsNaN(got.Up) || x != 0.5 || y < 0 || y > 0.5 {
		t.Errorf("%+v: %v, %v", got, x, y)
	}
}

// The ground is where the hill is, and in no more places than that.
func TestMapGround(t *testing.T) {
	t.Parallel()

	p := steppedPlanner(t, "4500/4500/4500/4500/4500")

	before := mapTested(t, p, 1.8)
	if before.Ground != nil || !slices.Equal(before.Files, []string{"N40E000.gz"}) {
		t.Fatalf("before: %q", before.Files)
	}

	top := onSecond(2900)

	_, err := p.readTerrain(None{}, testTerrain(t, top))
	if err != nil {
		t.Fatal(err)
	}

	got := mapTested(t, p, 1.8)
	if len(got.Files) > 0 || got.Ground == nil || len(got.Ground.Ft)%got.Ground.Across != 0 {
		t.Fatalf("%q, %v", got.Files, got.Ground)
	}

	down := len(got.Ground.Ft) / got.Ground.Across
	shown := frameOf([][]flightplan.Point{p.flights[0].Routes[0].Route.Points}, 1.8)
	x, y := shown.spot(top.Lat, top.Lon)

	row, col := int(y*float64(down)), int(x*float64(got.Ground.Across))
	if ft := got.Ground.Ft[row*got.Ground.Across+col]; ft != 2900 {
		t.Errorf("%d ft on the hill", ft)
	}

	hills := 0

	for _, ft := range got.Ground.Ft {
		if ft > 0 {
			hills++
		}
	}
	// A cell is 3 NM high there and 1.9 NM wide, and loses its corners.
	all := float64(len(got.Ground.Ft))
	if share := float64(hills) / all * got.NM * got.NM / 1.8; share < 2.5 || share > 5.7 {
		t.Errorf("%.1f square miles of land", share)
	}
}

// An ocean's ground would be too much to load.
func TestMapGroundTooLarge(t *testing.T) {
	t.Parallel()

	p := examplePlanner(t)

	ground, files := p.mapGround(&frame{West: -100, South: -30, Across: 200, Up: 100})
	if ground != nil || len(files) != 0 {
		t.Errorf("%q", files)
	}
}

func TestMapHeight(t *testing.T) {
	t.Parallel()

	p := New("test")
	corner, tile := terrain.Corner{Lat: 40, Lon: 0}, new(terrain.Tile)

	for i := range tile.Cells {
		if col := i % terrain.Side; col >= 100 {
			// Land from 5° east on, higher and higher.
			tile.Cells[i] = uint16(min(10*(col-99), 100))
		}
	}

	p.ground[corner] = tile

	none := func(c terrain.Corner) { t.Errorf("%s asked for", c.Name()) }

	for lon, want := range map[float64]int{
		3: 0, 4.99: 0, 5.01: 1000, 5.025: 1000, 5.05: 1500, 5.075: 2000, 9: 10000,
	} {
		if got := p.heightAt(50.3, lon, none); got != want {
			t.Errorf("%v° east: %d ft, want %d", lon, got, want)
		}
	}
}

// Of airfields too near to each other the one with reports is shown.
func TestMapOthers(t *testing.T) {
	t.Parallel()

	p := New("test")

	var err error

	p.places, err = readPlaces([]byte("airports\t2026-12-24\n" +
		"A\tFAR\tOff the map\t48\t8\t\t09 900\n" +
		"A\tEAST\tOff it to the east\t49.95\t12\t\t09 900\n" +
		"A\tSHORT\tShort\t50\t8.5\t\t09 600\n" +
		"A\tLONG\tLong\t50.01\t8.5\t\t09 3000\n" +
		"M\tBIG\tBig\t50.2\t8\t\t09 2000 asphalt 0,18 900 grass 2,09R 900\n" +
		"A\tNEAR\tBeside it\t50.21\t8\t\t09 4000\n" +
		"H\tHELI\tHelipad\t50.3\t8.3\t\n" +
		"V\tVOR\tRadio aid\t50.31\t8.3\t\n" +
		"A\tOWN\tThe flight's\t50.4\t8.4\t\t09 900\n"))
	if err != nil {
		t.Fatal(err)
	}

	shown := frameOf([][]flightplan.Point{{{Lat: 49.9, Lon: 7.8}, {Lat: 50.5, Lon: 8.7}}}, 1.5)
	x, y := shown.spot(50.4, 8.4)
	got := p.mapOthers(shown, []MapField{{X: x, Y: y, ID: "OWN"}})

	if ids := fieldIDs(got); !slices.Equal(ids, []string{"BIG", "LONG"}) {
		t.Fatalf("%q", ids)
	}

	if !got[0].Coded || got[1].Coded || !slices.Equal(got[0].Courses, []int{90, 2}) {
		t.Errorf("%+v", got)
	}
}

// A map has no more other airfields than it has room for.
func TestMapOthersMost(t *testing.T) {
	t.Parallel()

	const rows, cols, apart = 6, 8, 0.15

	var lines strings.Builder

	for row := range rows {
		for col := range cols {
			fmt.Fprintf(&lines, "A\tF%d%d\tField\t%.2f\t%.2f\t\t09 900\n",
				row, col, 0.1+apart*float64(row), 7.2+apart*float64(col))
		}
	}

	p := New("test")

	var err error

	p.places, err = readPlaces([]byte("airports\t2026-12-24\n" + lines.String()))
	if err != nil {
		t.Fatal(err)
	}

	shown := frameOf([][]flightplan.Point{{{Lat: 0, Lon: 7}, {Lat: 1, Lon: 8.5}}}, 1.5)
	if all := p.otherFields(shown); len(all) != rows*cols {
		t.Fatalf("%d of %d on the map", len(all), rows*cols)
	}

	if got := p.mapOthers(shown, nil); len(got) != mostOthers {
		t.Errorf("%d airfields, want %d", len(got), mostOthers)
	}
}

// A wider map has the same middle, and is the world at most.
func TestFrameTimes(t *testing.T) {
	t.Parallel()

	f := frame{West: 10, South: 40, Across: 8, Up: 4}
	for n, want := range map[float64]frame{
		0:   f,
		1:   f,
		3:   {West: 2, South: 36, Across: 24, Up: 12},
		100: {West: -166, South: -48, Across: 360, Up: 180},
	} {
		if got := *f.times(n); got != want {
			t.Errorf("%v: %+v", n, got)
		}
	}
}

package webplan

import (
	"fmt"
	"math"
	"reflect"
	"slices"
	"strings"
	"testing"

	"github.com/saschagrunert/skydemon-connect/internal/airspace"
	"github.com/saschagrunert/skydemon-connect/internal/flightplan"
	"github.com/saschagrunert/skydemon-connect/internal/terrain"
)

// Limits at ft above the sea, above the ground, and of the standard pressure.
func overSea(ft int) airspace.Limit    { return airspace.Limit{Of: airspace.Sea, Ft: ft} }
func overGround(ft int) airspace.Limit { return airspace.Limit{Of: airspace.Ground, Ft: ft} }
func atLevel(ft int) airspace.Limit    { return airspace.Limit{Of: airspace.Level, Ft: ft} }

// boxOf is an outline between latitudes and longitudes in degrees.
func boxOf(south, north, west, east float64) airspace.Ring {
	corner := func(lat, lon float64) airspace.Point {
		return airspace.Point{
			Lat: int(math.Round(lat * airspace.Unit)), Lon: int(math.Round(lon * airspace.Unit)),
		}
	}

	return airspace.Ring{
		corner(south, west), corner(south, east), corner(north, east), corner(north, west),
	}
}

// stripe is an airspace between two longitudes, all the way from north of
// steppedFile's way to south of it: it starts at 7.16 and ends at 8.64.
func stripe(kind airspace.Kind, west, east float64, lower, upper airspace.Limit) airspace.Space {
	return airspace.Space{
		Kind: kind, Name: "", Lower: lower, Upper: upper, Ring: boxOf(49, 52, west, east),
	}
}

// testSky reads the file of Central Europe of some airspaces.
func testSky(tb testing.TB, p *Planner, spaces ...airspace.Space) {
	tb.Helper()

	corner := terrain.Corner{Lat: 40, Lon: 0}

	data, err := airspace.Encode(corner, airspace.Of(corner, spaces))
	if err != nil {
		tb.Fatal(err)
	}

	_, err = p.readAirspace(None{}, data)
	if err != nil {
		tb.Fatal(err)
	}
}

// skyFor are the spaces of p's first flight.
func skyFor(tb testing.TB, p *Planner, picks Picks) Spaces {
	tb.Helper()

	got, err := p.spacesOf(SpacesArg{Flight: p.flights[0].Head.ID, Picks: picks, Air: nil})
	if err != nil {
		tb.Fatal(err)
	}

	return got
}

// spaceText is what is told of the airspaces on a way, one a line: kind,
// limits, how often the flight is in it, and whether it has to ask.
func spaceText(all Spaces) string {
	var out []string

	for i := range all.Spaces {
		one := &all.Spaces[i]
		text := fmt.Sprintf("%s %s-%s in %d", one.Kind, one.Floor, one.Ceiling, len(one.In))

		if one.Asks {
			text += " asks"
		}

		out = append(out, text)
	}

	if all.Worst != nil {
		out = append(out, "worst "+string(*all.Worst))
	}

	return strings.Join(out, ", ")
}

const evenLevels = "4500/4500/4500/4500/4500"

func TestSpaces(t *testing.T) {
	t.Parallel()

	for name, tc := range map[string]struct {
		levels string
		picks  Picks
		with   []string
		spaces []airspace.Space
		want   string
	}{
		"through it": {
			spaces: []airspace.Space{stripe(airspace.ClassD, 7.6, 7.9, overSea(2500), atLevel(6500))},
			want:   "D 2,500 ft-FL 65 in 1 asks, worst D",
		},
		"below it": {
			spaces: []airspace.Space{stripe(airspace.ClassC, 7.6, 7.9, atLevel(6500), overSea(70000))},
			want:   "C FL 65-unlimited in 0",
		},
		"just at its floor": {
			spaces: []airspace.Space{stripe(airspace.ClassC, 7.6, 7.9, overSea(4500), atLevel(10000))},
			want:   "C 4,500 ft-FL 100 in 0",
		},
		"picked into it": {
			picks:  Picks{Altitude: "5500"},
			spaces: []airspace.Space{stripe(airspace.ClassC, 7.6, 7.9, overSea(4500), atLevel(10000))},
			want:   "C 4,500 ft-FL 100 in 1 asks, worst C",
		},
		"the strictest": {
			spaces: []airspace.Space{
				stripe(airspace.ClassD, 7.5, 7.7, overSea(2500), atLevel(6500)),
				stripe(airspace.Restricted, 7.8, 7.9, overGround(0), atLevel(6500)),
				stripe(airspace.ClassC, 8, 8.1, overSea(2500), atLevel(6500)),
			},
			want: "D 2,500 ft-FL 65 in 1 asks, R GND-FL 65 in 1 asks, " +
				"C 2,500 ft-FL 65 in 1 asks, worst R",
		},
		"nothing to ask for": {
			spaces: []airspace.Space{
				stripe(airspace.RadioZ, 7.5, 7.6, overSea(2500), atLevel(6500)),
				stripe(airspace.Danger, 7.7, 7.8, overSea(2500), atLevel(6500)),
			},
			want: "RMZ 2,500 ft-FL 65 in 1, Q 2,500 ft-FL 65 in 1",
		},
		"the zones of its own airfields": {
			spaces: []airspace.Space{
				stripe(airspace.ControlZ, 7, 7.3, overGround(0), atLevel(6500)),
				stripe(airspace.ControlZ, 7.5, 7.6, overGround(0), atLevel(6500)),
				stripe(airspace.ControlZ, 8.5, 9, overGround(0), atLevel(6500)),
			},
			want: "CTR GND-FL 65 in 1, CTR GND-FL 65 in 1 asks, CTR GND-FL 65 in 1, worst CTR",
		},
		"not on the way": {
			spaces: []airspace.Space{stripe(airspace.ClassC, 5, 7, overGround(0), atLevel(6500))},
		},
		"by IFR": {
			with:   []string{`Rules="Vfr"`, `Rules="Ifr"`},
			spaces: []airspace.Space{stripe(airspace.ClassC, 7.6, 7.9, overSea(2500), atLevel(6500))},
			want:   "C 2,500 ft-FL 65 in 1",
		},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			p := steppedPlanner(t, evenLevels, tc.with...)
			testSky(t, p, tc.spaces...)

			got := skyFor(t, p, tc.picks)
			if text := spaceText(got); text != tc.want || !got.Known || got.Files != nil {
				t.Errorf("%q, want %q: %+v", text, tc.want, got)
			}
		})
	}
}

// A flight is in an airspace from where it is above its floor until it is
// below, and the page gets the places.
func TestSpacesIn(t *testing.T) {
	t.Parallel()

	p := steppedPlanner(t, evenLevels)
	testSky(t, p, stripe(airspace.ClassC, 7, 9, overSea(3000), atLevel(6500)))

	got := skyFor(t, p, Picks{}).Spaces
	if len(got) != 1 || len(got[0].In) != 1 {
		t.Fatalf("%+v", got)
	}

	one, in := got[0], got[0].In[0]
	if in[0] <= one.NM[0] || in[1] >= one.NM[1] || in[1]-in[0] < 30 {
		t.Errorf("in it at %v of %v", in, one.NM)
	}

	if !slices.Equal(one.Low, []int{3000, 3000}) || !slices.Equal(one.High, []int{6500, 6500}) {
		t.Errorf("between %v and %v", one.Low, one.High)
	}
}

// A way that leaves an airspace and comes back has it twice.
func TestSpacesTwice(t *testing.T) {
	t.Parallel()

	p := steppedPlanner(t, evenLevels)
	// Two stripes, joined far north of the way: an outline like an upside-down U.
	west, east := boxOf(49, 53, 7.5, 7.6), boxOf(49, 52, 7.8, 7.9)
	far := boxOf(52, 53, 7.6, 7.9)
	ring := airspace.Ring{west[0], west[3], far[2], east[1], east[0], east[3], far[0], west[1]}

	testSky(t, p, airspace.Space{
		Kind:  airspace.ClassD,
		Name:  "Twice",
		Lower: overSea(2000),
		Upper: atLevel(6500),
		Ring:  ring,
	})

	if got := spaceText(skyFor(t, p, Picks{})); got !=
		"D 2,000 ft-FL 65 in 1 asks, D 2,000 ft-FL 65 in 1 asks, worst D" {
		t.Error(got)
	}
}

// Limits above the ground follow it, and wait for its file.
func TestSpacesOverGround(t *testing.T) {
	t.Parallel()

	p := steppedPlanner(t, evenLevels)
	testSky(t, p, stripe(airspace.Restricted, 7.4, 7.8, overGround(1000), overGround(3000)))

	if got := skyFor(t, p, Picks{}); got.Known || got.Files != nil {
		t.Errorf("known without the ground: %+v", got)
	}

	_, err := p.readTerrain(None{}, testTerrain(t))
	if err != nil {
		t.Fatal(err)
	}

	got := skyFor(t, p, Picks{})
	if text := spaceText(got); text != "R 1,000 ft AGL-3,000 ft AGL in 0" {
		t.Error(text)
	}

	one := got.Spaces[0]
	if len(one.NM) < 10 || len(one.NM) != len(one.Low) || len(one.NM) != len(one.High) ||
		slices.Max(one.Low) != 1000 || slices.Min(one.High) != 3000 {
		t.Errorf("%+v", one)
	}
}

// Without the files of a way the page gets their names, and of a file without
// any airspace around, where the way is unknown.
func TestSpacesUnknown(t *testing.T) {
	t.Parallel()

	p := steppedPlanner(t, evenLevels)

	if got := skyFor(t, p, Picks{}); got.Known || !slices.Equal(got.Files, []string{"N40E000.gz"}) {
		t.Errorf("%+v", got)
	}

	testSky(t, p)

	got := skyFor(t, p, Picks{})
	if !got.Known || len(got.Gaps) != 1 || got.Gaps[0][0] != 0 || got.Gaps[0][1] < 60 {
		t.Errorf("%+v", got)
	}

	// Known up to a degree east of 6.5, so to 8.
	p = steppedPlanner(t, evenLevels)
	testSky(t, p, stripe(airspace.ClassC, 6, 6.5, overSea(2000), atLevel(6500)))

	got = skyFor(t, p, Picks{})
	if len(got.Gaps) != 1 || got.Gaps[0][0] < 20 {
		t.Errorf("%+v", got.Gaps)
	}
}

func TestReadAirspaceDamaged(t *testing.T) {
	t.Parallel()

	p := steppedPlanner(t, evenLevels)

	_, err := p.readAirspace(None{}, []byte("nothing"))
	if err == nil {
		t.Error("read")
	}

	_, err = p.spacesOf(SpacesArg{Flight: "nobody's", Picks: Picks{}, Air: nil})
	if err == nil {
		t.Error("no such flight, but airspace")
	}
}

// Where a line is within an outline is where its places one by one are, also on
// the other side of 180°.
func TestStraightIn(t *testing.T) {
	t.Parallel()

	rnd := seeded(3, 4)

	for range 2000 {
		lon := []float64{0, 179, -179}[rnd.IntN(3)]

		ring := make(airspace.Ring, 3+rnd.IntN(8))
		for i := range ring {
			ring[i] = airspace.Point{
				Lat: rnd.IntN(
					2 * airspace.Unit,
				),
				Lon: int(lon*airspace.Unit) + rnd.IntN(2*airspace.Unit),
			}
		}

		// The same place, by another name of its longitude.
		shift := []float64{0, 360, -360}[rnd.IntN(3)]
		one := straight{
			From: 0, To: 100,
			A: flightplan.Point{Lat: 2 * rnd.Float64(), Lon: lon + shift + 2*rnd.Float64()},
			B: flightplan.Point{Lat: 2 * rnd.Float64(), Lon: lon + shift + 2*rnd.Float64()},
		}
		got := straightWay{one}.in(ring, ring.Box())

		for k := range 200 {
			nm := 0.25 + float64(k)/2
			lat := evenly(0, 100, one.A.Lat, one.B.Lat, nm) * airspace.Unit
			east := (evenly(0, 100, one.A.Lon, one.B.Lon, nm) - shift) * airspace.Unit

			if isIn(got, nm) != ring.Has(lat, east) && !isNearEnd(got, nm) {
				t.Fatalf("at %v of %+v: %v in %v", nm, one, got, ring)
			}
		}
	}
}

func isIn(all []span, nm float64) bool {
	return slices.ContainsFunc(all, func(s span) bool { return s.From < nm && nm < s.To })
}

// isNearEnd reports whether a place is where rounding, or a part too short to
// tell of, may put it on the other side: where its neighbours are in and out.
func isNearEnd(all []span, nm float64) bool {
	for _, s := range all {
		if math.Abs(s.From-nm) < 2*touchedNM || math.Abs(s.To-nm) < 2*touchedNM {
			return true
		}
	}

	return false
}

func TestWithin(t *testing.T) {
	t.Parallel()

	// From 1,000 to 3,000 ft at first, up to between 2,000 and 4,000 ft.
	c := crossing{
		Space: nil, NM: []float64{10, 20, 30},
		Low: []float64{1000, 1000, 2000}, High: []float64{3000, 3000, 4000},
	}

	for name, tc := range map[string]struct {
		path []heightAt
		want []span
	}{
		"all through": {[]heightAt{{0, 2500}, {40, 2500}}, []span{{10, 30}}},
		"above":       {[]heightAt{{0, 4500}, {40, 4500}}, nil},
		"at the top":  {[]heightAt{{0, 3000}, {18, 3000}}, nil},
		"up into it":  {[]heightAt{{10, 0}, {20, 2000}, {20, 2000}, {28, 2000}}, []span{{15, 28}}},
		"out of it at a place where it is higher": {
			[]heightAt{{0, 3501}, {40, 3501}}, []span{{25.02, 30}},
		},
		"before it":    {[]heightAt{{0, 2000}, {10, 2000}}, nil},
		"a touch only": {[]heightAt{{9, 2000}, {10.02, 2000}}, nil},
	} {
		got := c.within(tc.path)
		for i := range got {
			got[i] = span{math.Round(got[i].From*50) / 50, math.Round(got[i].To*50) / 50}
		}

		if !reflect.DeepEqual(got, tc.want) && len(got)+len(tc.want) > 0 {
			t.Errorf("%s: %v, want %v", name, got, tc.want)
		}
	}
}

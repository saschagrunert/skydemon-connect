package gtn

import (
	"math"
	"math/rand/v2"
	"strconv"
	"strings"
	"testing"

	"github.com/saschagrunert/skydemon-connect/internal/route"
)

// A user waypoint's position, read back and written as GFP, is the GFP
// point's, and the tenth of a minute GFP has to within its decimals: on
// the globe, at its ends, and at the midpoints of the tenths, which round
// to even.
func TestDegreesAsGFP(t *testing.T) {
	t.Parallel()

	rng := rand.New(rand.NewPCG(1, 2)) //nolint:gosec // test positions, not secrets

	check := func(v float64) {
		deg := degreesOf(v)

		back, err := strconv.ParseFloat(deg, 64)
		if err != nil {
			t.Fatalf("%v: %q, %v", v, deg, err)
		}

		tenths, negative := tenthsOf(v)

		want := float64(tenths) / tenthsPerDegree
		if negative {
			want = -want
		}

		if coord(back, lonDegWidth, "E", "W") != coord(v, lonDegWidth, "E", "W") ||
			math.Abs(back-want) > 0.5e-7 || strings.HasPrefix(deg, "-0.0000000") {
			t.Fatalf("%v: %q is %s, GFP %s", v, deg, coord(back, lonDegWidth, "E", "W"),
				coord(v, lonDegWidth, "E", "W"))
		}
	}

	for _, v := range []float64{
		0, -0.0000001, 0.00008333, -0.00008334, 90, -90, 180, -180, 46.24, 7.45,
		46.241667, 7.441667, 46.2833333, 7.7083333, 51.423985, 12.236389, 179.99999,
	} {
		check(v)
	}

	for k := range 6000 {
		// The midpoints of the tenths, and next to them.
		mid := (float64(k) + 0.5) / tenthsPerDegree
		for _, v := range []float64{mid, -mid, mid + 1e-7, mid - 1e-7} {
			check(v)
		}
	}

	for range 100000 {
		check(rng.Float64()*360 - 180)
	}

	if got := degreesOf(46.2400) + "," + degreesOf(7.45); got != "46.2400000,7.4500000" ||
		gfpPosition(46.24, 7.45) != "N46144E007270" {
		t.Errorf("the GTN's test: %s", got)
	}
}

// Only a file of lines FileWaypoints writes, each ending in CRLF, or a
// blank one, which holds nothing to lose, is ours,
// also of the comments of at most 16 characters without / of before.
func TestOurs(t *testing.T) {
	t.Parallel()

	line := "E,SDC ECHO EDXY,51.5000000,12.2000000"

	for _, tc := range []struct {
		file string
		want bool
	}{
		{line + "\r\n", true},
		{line + "\r\n" + "AD01,SDC,-1.0000000,-120.5000000\r\n", true},
		{"ABCDEF,SDC 0123456789AB,90.0000000,180.0000000\r\n", true},
		{"ABCDEF,SDC 0123456789ABCDEFGHIJK,90.0000000,180.0000000\r\n", true},
		{"ABCDEF,SDC 0123456789ABCDEFGHIJKL,90.0000000,180.0000000\r\n", false},
		{"E,SDC MIKE 1 LOWI/ARR RWY26,47.2000000,11.3000000\r\n", true},
		{"E,SDC A/B /C/ /,47.2000000,11.3000000\r\n", true},
		{"E,SDC A\\B,47.2000000,11.3000000\r\n", false},
		{"E,SDC A-B,47.2000000,11.3000000\r\n", false},
		{"E,SDC/A,47.2000000,11.3000000\r\n", false},
		{"", true},
		{" \t\r\n", true},
		{"\xEF\xBB\xBF", false},
		{"\r\n", true},
		{line, false},
		{line + "\n", false},
		{line + "\r\n\r\n", false},
		{line + "\r\nMINE,MY HOME,46.0000000,7.0000000\r\n", false},
		{"e,SDC ECHO,51.5000000,12.2000000\r\n", false},
		{"ABCDEFG,SDC ECHO,51.5000000,12.2000000\r\n", false},
		{",SDC ECHO,51.5000000,12.2000000\r\n", false},
		{"E,SDCECHO,51.5000000,12.2000000\r\n", false},
		{"E,ECHO,51.5000000,12.2000000\r\n", false},
		{"E,SDC echo,51.5000000,12.2000000\r\n", false},
		{"E,SDC  ECHO,51.5000000,12.2000000\r\n", false},
		{"E,SDC ECHO ,51.5000000,12.2000000\r\n", false},
		{"E,SDC ECHO,51.500000,12.2000000\r\n", false},
		{"E,SDC ECHO,51.5000000,12.2\r\n", false},
		{"E,SDC ECHO,151.5000000,12.2000000\r\n", false},
		{"E,SDC ECHO,51.5000000,1212.2000000\r\n", false},
		{"E,SDC ECHO,51.5000000,12.2000000,X\r\n", false},
		{"E,SDC ECHO,51.5000000,12.200000\r\n", false},
		{"E,SDC ECHO,90.0000001,12.2000000\r\n", false},
		{"E,SDC ECHO,-91.0000000,12.2000000\r\n", false},
		{"E,SDC ECHO,51.5000000,180.0000001\r\n", false},
		{"E,SDC ECHO,51.5000000,-181.0000000\r\n", false},
		{"E,SDC ECHO,51.5000000,200.0000000\r\n", false},
		{"E,SDC ECHO,05.5000000,12.2000000\r\n", false},
		{"E,SDC ECHO,-90.0000000,-179.9999999\r\nF,SDC,0.0000000,9.0000000\r\n", true},
	} {
		if got := ours([]byte(tc.file)); got != tc.want {
			t.Errorf("%q: %v, want %v", tc.file, got, tc.want)
		}
	}
}

// A blank file of user waypoints, which ours takes, holds no point, nor
// does it make keeps fail, also for a route without points of its own:
// it keeps data "" alone, while a short list of airports waits.
func TestKeepsBlank(t *testing.T) {
	t.Parallel()

	for _, file := range []string{"", "\r\n", "  ", "\n", " \t\r\n"} {
		if got := pointsOf(file); len(got) != 0 {
			t.Errorf("points of %q: %v", file, got)
		}

		if !keeps(file, "", []*route.Route{{}}) {
			t.Errorf("%q doesn't keep none", file)
		}

		if keeps(file, "E,SDC ECHO,51.5000000,12.2000000\r\n", []*route.Route{{}}) {
			t.Errorf("%q keeps a point", file)
		}
	}

	if got := positionOf("SDC ECHO"); got != "" {
		t.Errorf("position of a point without one: %q", got)
	}

	// A short list of airports wrote none: the aerodrome a whole one
	// wrote, and a blank line, are kept.
	r := &route.Route{Points: []route.Point{{Lat: 50.8659, Lon: 7.1427, Aerodrome: true}}}
	if !keeps("A,EDDK,50.8659000,7.1427000\r\n\r\n", "", []*route.Route{{}, r}) {
		t.Error("the aerodrome of a whole list not kept")
	}
}

package routeserver_test

import (
	"bytes"
	"log"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/position"
	"github.com/saschagrunert/skydemon-connect/internal/routeserver"
	"github.com/saschagrunert/skydemon-connect/internal/testutil"
)

// world is a whole list of the sim's airports: near, and others far away.
func world(near ...position.Airport) []position.Airport {
	return append(slices.Repeat([]position.Airport{{Ident: "NZSP", Lat: -89}},
		position.WholeWorld), near...)
}

// north is an airport of code, nm north of lat, lon.
func north(code string, lat, lon, nm float64) position.Airport {
	return position.Airport{Ident: code, Lat: lat + nm/60, Lon: lon}
}

// The answer tells where the sim has no airport within 2 NM of the start,
// the destination or an alternate of the route served, and the nearest;
// nothing without the whole list, where it has a dashed code, a heliport's
// or a small airfield's, of points that aren't aerodromes, and of those
// between.
func TestNoAirfield(t *testing.T) {
	t.Parallel()

	kamenz := north("EDXK", kamenzLat, kamenzLon, 0.2)
	bautzen := north("EDXB", bautzenLat, bautzenLon, 0)
	there := routeXML("PrimaryRoute", kamenzXML, townXML, bautzenXML)
	alternate := strings.Replace(there, "</P", alternateXML(rothenburgLat, rothenburgLon)+"</P", 1)

	for _, tc := range []struct {
		name, routes string
		airports     []position.Airport
		want         string // after "MSFS has "
	}{
		{"no list", there, nil, ""},
		{"a part of the list", there, []position.Airport{kamenz}, ""},
		{"all but between", there, world(kamenz, bautzen), ""},
		{
			"at the start", there, world(bautzen),
			"no airfield at the start, the nearest is EDXB, 16 NM",
		},
		{
			"near enough", there, world(kamenz, north("EDXB", bautzenLat, bautzenLon, 1.99)), "",
		},
		{
			"too far", there, world(kamenz, north("EDXB", bautzenLat, bautzenLon, 2.1)),
			"no airfield at the destination, the nearest is EDXB, 2.1 NM",
		},
		{
			"a dashed code there", there,
			world(kamenz, north("DE-0123", bautzenLat, bautzenLon, 1.99)), "",
		},
		{
			"a dashed code too far", there,
			world(kamenz, north("DE-0123", bautzenLat, bautzenLon, 2.1)),
			"no airfield at the destination, the nearest is EDXK, 16 NM",
		},
		{
			"no aerodrome", strings.Replace(there, bautzenXML+`" ToType="Aerodrome"`,
				bautzenXML+`"`, 1), world(kamenz), "",
		},
		{
			"back at the start", routeXML("PrimaryRoute", kamenzXML, bautzenXML, kamenzXML),
			world(bautzen), "no airfield at the start, the nearest is EDXB, 16 NM",
		},
		{
			"at an alternate", alternate, world(kamenz, bautzen),
			"no airfield at an alternate, the nearest is EDXB, 19 NM",
		},
		{
			"of the route served", there + routeXML("Route", bautzenXML, rothenburgXML),
			world(kamenz), "no airfield at the destination of route 1, the nearest is EDXK, 16 NM",
		},
	} {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()

			dir, _ := writeRoutes(t, tc.routes)
			got := served(t, routeserver.New(&routeserver.Config{
				Dir: dir, Plugin: plugin, Log: testutil.Log(t),
				KnownAirports: func() []position.Airport { return tc.airports },
			}))

			if strings.TrimPrefix(got.NoAirfield, "MSFS has ") != tc.want {
				t.Errorf("%q, want %q", got.NoAirfield, tc.want)
			}
		})
	}
}

// Routes just saved are told of once, all of their file, saved again
// changed or not too, unless with another place; those saved long ago
// never are. It is over once the sim has the airport after all, or another
// file is the newest, or its text changed: then what of it still holds is
// told anew. The log has what the sim has near each end, once.
func TestWatchAirfields(t *testing.T) {
	t.Parallel()

	const (
		start  = "MSFS has no airfield at the start, the nearest is EDXB, 16 NM"
		both   = start + "; no airfield at the destination, the nearest is EDXB, 19 NM"
		route2 = "MSFS has no airfield at the destination of route 2, the nearest is EDXB, 19 NM"
	)

	var (
		told   []string
		over   func() bool
		logged bytes.Buffer
	)

	out := routeXML("PrimaryRoute", kamenzXML, bautzenXML)
	home := routeXML("PrimaryRoute", kamenzXML, rothenburgXML)
	tour := out + routeXML("Route", bautzenXML, rothenburgXML)
	kamenz := north("EDXK", kamenzLat, kamenzLon, 0.2)
	bautzen := north("EDXB", bautzenLat, bautzenLon, 0)
	rothenburg := north("EDXR", rothenburgLat, rothenburgLon, 0)
	airports := world(kamenz, bautzen)

	_, path := writeRoutes(t, "@")

	file, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}

	dir := t.TempDir()
	look := routeserver.AirfieldLooks(routeserver.New(&routeserver.Config{
		Dir: dir, Log: log.New(&logged, "", 0),
		KnownAirports: func() []position.Airport { return airports },
	}), func(text string, stale func() bool) { told, over = append(told, text), stale })

	for _, tc := range []struct {
		name, file, routes string
		ago                time.Duration
		airports           []position.Airport
		want               string
		over               bool
	}{
		{"saved long ago", "A", tour, 2 * time.Hour, airports, "", false},
		{"just saved", "A", tour, 19 * time.Minute, airports, route2, false},
		{"again", "A", tour, 18 * time.Minute, airports, "", false},
		{
			"again, changed", "A", strings.Replace(tour, "2000", "3000", 1), 17 * time.Minute,
			airports, "", false,
		},
		{"there after all", "A", tour, 16 * time.Minute, append(airports, rothenburg), "", true},
		{"two places", "F", home, 13 * time.Minute, world(bautzen), both, false},
		{"one there after all", "F", home, 12 * time.Minute, world(bautzen, rothenburg), start, false},
		{"another file", "B", out, 5 * time.Minute, world(bautzen), start, false},
		{"another place", "B", home, 4 * time.Minute, world(bautzen), both, false},
		{"without it again", "B", out, 200 * time.Second, world(bautzen), "", true},
		{"nor told anew", "B", out, 190 * time.Second, world(bautzen), "", true},
		{"all there", "C", out, 3 * time.Minute, airports, "", true},
		{
			"a dashed code there", "D", out, 2 * time.Minute,
			world(bautzen, north("EDXK", kamenzLat, kamenzLon, 1.5),
				north("DE-0123", kamenzLat, kamenzLon, 0.5)), "", true,
		},
		{"without a list", "E", out, time.Minute, nil, "", true},
	} {
		testutil.WriteFileAt(t, filepath.Join(dir, tc.file+".flightplan"),
			strings.Replace(string(file), "@", tc.routes, 1), time.Now().Add(-tc.ago))

		told, airports = nil, tc.airports

		// Asked also between the looks, as the tray does.
		if over != nil {
			_ = over()
		}

		look()
		look()

		if strings.Join(told, "|") != tc.want || over != nil && over() != tc.over {
			t.Errorf("%s: told %q, over %t, want %q", tc.name, told, !tc.over, tc.want)
		}
	}

	for _, want := range []string{
		"route: A.flightplan: of MSFS's 1002 airports nearest to the start of route 1 " +
			"(51.2967, 14.1283): EDXK 371 m, the destination of route 1 (51.1933, 14.5200): " +
			"EDXB 0 m, the destination of route 2 (51.3633, 14.9500): EDXB 35.4 km\n",
		"route: D.flightplan: of MSFS's 1003 airports nearest to the start (51.2967, 14.1283): " +
			"EDXK 2.8 km and DE-0123 927 m, the destination (51.1933, 14.5200): EDXB 0 m\n",
	} {
		if n := strings.Count(logged.String(), want); n != 1 {
			t.Errorf("%d times in the log, want once: %q:\n%s", n, want, &logged)
		}
	}

	if strings.Contains(logged.String(), "nearest to \n") {
		t.Errorf("logged without a list:\n%s", &logged)
	}
}

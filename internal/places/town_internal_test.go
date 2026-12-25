package places

import "testing"

// SkyDemon's town is the best of the places within a kilometre of it, of
// all sources, each only of the countries it is asked for.
func TestTown(t *testing.T) {
	t.Parallel()

	const lat, lon = 48.2, 16.4

	placeIn := func(country string, p Place) Place {
		p.Country = country

		return p
	}

	bundled := loaded(t, []Place{
		placeIn("AT", northOf("Mühlwiese", lat, lon, 400)),
		placeIn("SK", northOf("Hora", lat, lon, 200)),
	})
	country := loaded(t, []Place{placeIn("AT", northOf("Mühlwiese Dorf", lat, lon, 300))})

	austria := func(c string) bool { return c == "AT" }
	none := func(string) bool { return false }

	for _, tc := range []struct {
		why     string
		sources []Source
		name    string
		of      int
	}{
		{"no sources", nil, "", -1},
		{"one that isn't there", []Source{{}}, "", -1},
		{"the nearest", []Source{{Places: bundled}}, "Hora", 0},
		{"of a country", []Source{{Places: bundled, Keep: austria}}, "Mühlwiese", 0},
		{"of no country", []Source{{Places: bundled, Keep: none}}, "", -1},
		{"of the second", []Source{{Places: bundled, Keep: austria}, {Places: country}}, "Mühlwiese Dorf", 1},
		{"of the first", []Source{{Places: bundled}, {Places: country}}, "Hora", 0},
	} {
		if got, of := Town(lat, lon, tc.sources...); got.Name != tc.name || of != tc.of {
			t.Errorf("%s: %s of %d, want %s of %d", tc.why, got.Name, of, tc.name, tc.of)
		}
	}

	// The next village is farther than a town's centre may be.
	for dist, want := range map[float64]string{995: "Au", 1005: ""} {
		p := loaded(t, []Place{northOf("Au", lat, lon, dist)})
		if got, _ := Town(lat, lon, Source{Places: p, Keep: nil}); got.Name != want {
			t.Errorf("%g m: %q, want %q", dist, got.Name, want)
		}
	}
}

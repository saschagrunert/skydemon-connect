package places

import (
	"bytes"
	"encoding/binary"
	"errors"
	"io/fs"
	"math"
	"os"
	"path/filepath"
	"reflect"
	"slices"
	"testing"

	"github.com/saschagrunert/skydemon-connect/internal/position"
	"github.com/saschagrunert/skydemon-connect/internal/testutil"
)

// northOf and eastOf are a place of name dist metres north or east of
// lat, lon.
func northOf(name string, lat, lon, dist float64) Place {
	return place(name, lat+testutil.MetresNorth(dist), lon)
}

func eastOf(name string, lat, lon, dist float64) Place {
	return place(name, lat, lon+testutil.MetresNorth(dist)/math.Cos(lat*math.Pi/180))
}

// northM is dist metres north in degrees.
func northM(dist float64) float64 { return northOf("", 0, 0, dist).Lat }

// place is a Place at lat, lon.
func place(name string, lat, lon float64) Place { return Place{Name: name, Lat: lat, Lon: lon} }

// testOrigin is the made-up places' origin.
func testOrigin() Origin {
	return Origin{Source: "GeoNames test", Date: "2026-11-29", SHA256: "0123456789abcdef"}
}

// written is the file of list, or the test fails.
func written(tb testing.TB, list []Place) []byte {
	tb.Helper()

	gz, _, err := Encode(testOrigin(), list)
	if err != nil {
		tb.Fatal(err)
	}

	return gz
}

// loaded is the places of list, written and read back.
func loaded(t *testing.T, list []Place) *Places {
	t.Helper()

	p, err := Decode(written(t, list))
	if err != nil {
		t.Fatal(err)
	}

	return p
}

// Places written are read back as they were, names and all, the
// positions to 1e-5 degrees.
func TestRoundTrip(t *testing.T) {
	t.Parallel()

	list := []Place{
		place("Testhausen", 50.12345, 8.54321),
		{Name: "Mühlwiese an der Probe", Lat: -33.9, Lon: 151.2, Country: "AU", Kind: KindPlace},
		{Name: "Ελληνικό", Lat: 37.9, Lon: 23.7, Country: "GR", Kind: KindSeat},
		place("X", 90, -180),
	}

	p := loaded(t, list)
	if p.Origin != testOrigin() || p.Len() != len(list) {
		t.Fatalf("%+v, %d places", p.Origin, p.Len())
	}

	for _, want := range list {
		got, m, ok := nearest(p, want.Lat, want.Lon, 10)
		if !ok || got.Name != want.Name || got.Country != want.Country ||
			got.Kind != want.Kind || m > 0.01 {
			t.Errorf("%q: %+v, %.2f m, %v", want.Name, got, m, ok)
		}
	}

	// The same places give the same bytes, as for the release zip.
	if !bytes.Equal(written(t, list), written(t, list)) {
		t.Error("two writes differ")
	}
}

// Places that couldn't be read back aren't encoded.
func TestEncodeRefuses(t *testing.T) {
	t.Parallel()

	long := string(bytes.Repeat([]byte("a"), maxText+1))

	for _, list := range [][]Place{
		{place("", 50, 8)},
		{place(long, 50, 8)},
		{place("\xff", 50, 8)},
		{place("North", 90.1, 8)},
		{place("East", 50, 180.1)},
		{place("Nowhere", math.NaN(), 8)},
		{{Name: "Kleinland", Lat: 50, Lon: 8, Country: "at", Kind: KindPlace}},
		{{Name: "Dreiland", Lat: 50, Lon: 8, Country: "ATX", Kind: KindPlace}},
		{{Name: "Andersort", Lat: 50, Lon: 8, Country: "AT", Kind: kinds}},
	} {
		_, _, err := Encode(testOrigin(), list)
		if !errors.Is(err, errBad) {
			t.Errorf("%+v: %v", list, err)
		}
	}

	for _, origin := range []Origin{
		{Source: long, Date: "d", SHA256: "s"},
		{Source: "s", Date: "\xff", SHA256: "s"},
		{Source: "s", Date: "d", SHA256: long},
	} {
		_, _, err := Encode(origin, nil)
		if !errors.Is(err, errBad) {
			t.Errorf("origin %q: %v", origin, err)
		}
	}
}

// file is a places file's content, before gzip: n places of name at
// lat, lon, in 1e-5 degrees, in Austria, the second, if any, a
// municipality's seat.
func file(magicText string, ver uint16, n uint32, lat, lon int32, name string) []byte {
	return fileOf(magicText, ver, n, lat, lon, name, "AT", byte(KindLocalSeat))
}

// fileOf is file with each place in country, the second of kind.
func fileOf(
	magicText string, ver uint16, n uint32, lat, lon int32, name, country string, kind byte,
) []byte {
	b := []byte(magicText)
	b = binary.BigEndian.AppendUint16(b, ver)
	b = append(b, 3, 's', 'r', 'c', 1, 'd', 2, 'a', 'b')
	b = binary.BigEndian.AppendUint32(b, n)

	for range n {
		b = binary.BigEndian.AppendUint32(b, uint32(lat))
	}

	for range n {
		b = binary.BigEndian.AppendUint32(b, uint32(lon))
	}

	for range n {
		b = append(b, byte(len(name)))
		b = append(b, name...)
	}

	for range n {
		b = append(b, country...)
	}

	for i := range n {
		k := byte(KindPlace)
		if i == 1 {
			k = kind
		}

		b = append(b, k)
	}

	return b
}

// A broken file, or one that isn't of places, is an error, never a
// panic, also cut short anywhere.
func TestDecodeBad(t *testing.T) {
	t.Parallel()

	good := file(magic, version, 2, 5_000_000, 800_000, "Ort")

	_, err := Decode(testutil.Gzip(t, good))
	if err != nil {
		t.Fatalf("good: %v", err)
	}

	for name, b := range map[string][]byte{
		"magic":   file("SDCPLAC_", version, 2, 0, 0, "Ort"),
		"version": file(magic, version+1, 2, 0, 0, "Ort"),
		// Version 1, before the countries and kinds, as it was written.
		"version 1":        file(magic, 1, 2, 0, 0, "Ort")[:len(file(magic, 1, 2, 0, 0, "Ort"))-6],
		"country":          fileOf(magic, version, 2, 0, 0, "Ort", "at", 0),
		"kind":             fileOf(magic, version, 2, 0, 0, "Ort", "AT", byte(kinds)),
		"latitude":         file(magic, version, 2, 9_000_001, 0, "Ort"),
		"longitude":        file(magic, version, 2, 0, -18_000_001, "Ort"),
		"no name":          file(magic, version, 2, 0, 0, ""),
		"not UTF-8":        file(magic, version, 2, 0, 0, "\xc3("),
		"source not UTF-8": bytes.Replace(slicesClone(good), []byte("src"), []byte("s\xffc"), 1),
		"after":            append(slicesClone(good), 0),
		"huge count": binary.BigEndian.AppendUint32(file(magic, version, 0, 0, 0, "")[:len(magic)+2+9],
			math.MaxUint32),
		"too many": file(magic, version, MaxPlaces+1, 0, 0, "O"),
		"empty":    nil,
	} {
		_, err := Decode(testutil.Gzip(t, b))
		if !errors.Is(err, errBad) {
			t.Errorf("%s: %v", name, err)
		}
	}

	for n := range good {
		_, err := Decode(testutil.Gzip(t, good[:n]))
		if !errors.Is(err, errBad) {
			t.Errorf("cut to %d bytes: %v", n, err)
		}
	}

	// A file ungzipped before is one for DecodeUngzipped alone.
	p, err := DecodeUngzipped(good)
	if err != nil || p.Len() != 2 || len(p.Within(50, 8, 1, nil)) != 2 {
		t.Errorf("ungzipped: %v", err)
	}

	_, err = DecodeUngzipped(testutil.Gzip(t, good))
	if !errors.Is(err, errBad) {
		t.Errorf("gzipped, taken as not: %v", err)
	}

	// Not gzip at all, or broken gzip.
	z := testutil.Gzip(t, good)
	for name, b := range map[string][]byte{"plain": good, "cut": z[:len(z)-4]} {
		_, err := Decode(b)
		if !errors.Is(err, errBad) {
			t.Errorf("%s: %v", name, err)
		}
	}
}

func slicesClone(b []byte) []byte { return append([]byte(nil), b...) }

// A file that isn't there is fs.ErrNotExist; one that is, its places.
func TestLoad(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()

	_, err := Load(filepath.Join(dir, "places.bin.gz"))
	if !errors.Is(err, fs.ErrNotExist) {
		t.Errorf("missing: %v", err)
	}

	path := filepath.Join(dir, "places.bin.gz")

	err = os.WriteFile(path, written(t, []Place{place("Testhausen", 50, 8)}), 0o600)
	if err != nil {
		t.Fatal(err)
	}

	p, err := Load(path)
	if err != nil || p.Len() != 1 {
		t.Fatalf("%v, %+v", err, p)
	}

	err = os.WriteFile(path, []byte("not gzip"), 0o600)
	if err != nil {
		t.Fatal(err)
	}

	_, err = Load(path)
	if !errors.Is(err, errBad) {
		t.Errorf("broken: %v", err)
	}
}

// nearest is the first of Within, of all countries, and how far it is;
// false for none.
func nearest(p *Places, lat, lon, maxM float64) (Place, float64, bool) {
	near := p.Within(lat, lon, maxM, nil)
	if len(near) == 0 {
		return Place{}, 0, false
	}

	return near[0].Place, near[0].M, true
}

// Within finds the nearest place within the distance first, also across
// a cell's edge, the antimeridian and a pole.
func TestWithinNearest(t *testing.T) {
	t.Parallel()

	// Made-up places and points: a town 31 m from its place, the next
	// 3.1 km away; one 190 m from its place, the next 2.0 km away; and a
	// point whose nearest place is 3.6 km away.
	lat1, lon1 := 48.31234, 9.41234
	lat2, lon2 := 48.46543, 9.40567
	lat3, lon3 := 48.55678, 9.43456

	p := loaded(t, []Place{
		northOf("Schwarzdorf", lat1, lon1, 31), eastOf("Beiwalde", lat1, lon1, 3100),
		eastOf("Stollheim", lat2, lon2, -190), northOf("Niederau", lat2, lon2, -2000),
		northOf("Fernwalde", lat3, lon3, 3600),
		place("Ostrand", -16.8, 179.999), place("Nordpol", 89.999, 10),
		place("Ecke", 50.1, 8.1),
		// On a cell's south or west edge, which floor can put in the cell
		// before; and one a hair west of an edge, which near a pole is
		// within 0 m of the edge.
		place("Südkante", -64.4, 20.05), place("Westkante", 10.05, -179.8),
		place("Polkante", 89.65, 9.99999),
	})

	for _, tc := range []struct {
		name     string
		lat, lon float64
		maxM     float64
		want     string
		wantM    float64
	}{
		{"31 m", lat1, lon1, 1000, "Schwarzdorf", 31},
		{"190 m, not 2.0 km", lat2, lon2, 1000, "Stollheim", 190},
		{"3.6 km", lat3, lon3, 1000, "", 0},
		{"3.6 km, looked for farther", lat3, lon3, 5000, "Fernwalde", 3600},
		{"across the antimeridian", -16.8, -179.999, 1000, "Ostrand", 213},
		{"across the pole", 89.999, -170, 1000, "Nordpol", 222},
		{"at the pole", 90, 0, 1000, "Nordpol", 111},
		{"across a cell's corner", 50.0999, 8.0999, 1000, "Ecke", 13},
		{"none within 0 m", 50.1001, 8.1, 0, "", 0},
		{"right at it, within 0 m", 50.1, 8.1, 0, "Ecke", 0},
		{"on a cell's edge, within 0 m", -16.8, 179.999, 0, "Ostrand", 0},
		{"on a cell's south edge, within 0 m", -64.4, 20.05, 0, "Südkante", 0},
		{"on a cell's west edge, within 0 m", 10.05, -179.8, 0, "Westkante", 0},
		{"east of a cell's edge, within 0 m", 89.65, 10, 0, "Polkante", 0},
		{"not a position", math.NaN(), 8, 1000, "", 0},
		{"beyond the pole", 91, 8, 1000, "", 0},
		{"no distance", 50.1, 8.1, math.NaN(), "", 0},
		{"a negative distance", 50.1, 8.1, -1, "", 0},
		{"capped", 0, 0, math.Inf(1), "", 0},
	} {
		got, m, ok := nearest(p, tc.lat, tc.lon, tc.maxM)
		if got.Name != tc.want || ok != (tc.want != "") || math.Abs(m-tc.wantM) > 2 {
			t.Errorf("%s: %q, %.1f m, %v", tc.name, got.Name, m, ok)
		}
	}

	// Right at the pole, any longitude is the place's.
	pole := loaded(t, []Place{place("Pol", 90, 45)})
	if got, m, ok := nearest(pole, 90, -135, 0); !ok || got.Name != "Pol" || m > roundingM {
		t.Errorf("at the pole: %q, %.1f m, %v", got.Name, m, ok)
	}

	var none *Places
	if _, _, ok := nearest(none, 50, 8, 1000); ok {
		t.Error("nil places found one")
	}
}

// Within finds the nearest place a look at every place finds, wherever
// the places are.
func TestWithinNearestAll(t *testing.T) {
	t.Parallel()

	list := make([]Place, 0, 2000)

	for i := range 2000 {
		f := float64(i)
		list = append(list, place("P", math.Mod(f*7.31, 180)-90, math.Mod(f*13.7, 360)-180))
	}

	p := loaded(t, list)
	found := 0

	for i := range 500 {
		// Near a place, within about 50 km either way.
		f, near := float64(i), list[(i*7)%len(list)]
		lat := max(-90, min(90, near.Lat+math.Mod(f*0.0137, 0.9)-0.45))
		lon := math.Mod(near.Lon+math.Mod(f*0.0291, 0.9)-0.45+540, 360) - 180

		wantM := math.Inf(1)
		for _, pl := range list {
			wantM = min(wantM, position.DistanceM(lat, lon, pl.Lat, pl.Lon))
		}

		_, dist, ok := nearest(p, lat, lon, maxSearchM)
		if ok {
			found++
		}

		if ok != (wantM <= maxSearchM) || ok && math.Abs(dist-wantM) > 2 {
			t.Errorf("%f, %f: %.0f m, %v; nearest %.0f m", lat, lon, dist, ok, wantM)
		}
	}

	if found < 100 || found == 500 {
		t.Errorf("%d of 500 found: too few near and far to tell", found)
	}
}

// Of gives the places as Load of their file would, or the error Encode
// would.
func TestOf(t *testing.T) {
	t.Parallel()

	p, err := Of(Origin{Source: "GeoNames AT", Date: "2026-11-29", SHA256: "ab"}, []Place{
		{Name: "Moosbichl", Lat: 47.23456, Lon: 13.34567, Country: "AT", Kind: KindSection},
	})
	if err != nil || p.Source != "GeoNames AT" || p.Len() != 1 {
		t.Fatalf("%v, %+v", err, p)
	}

	if got, _, ok := nearest(p, 47.23456, 13.34567, 1); !ok || got.Name != "Moosbichl" ||
		got.Country != "AT" || got.Kind != KindSection {
		t.Errorf("%+v, %v", got, ok)
	}

	_, err = Of(testOrigin(), []Place{place("", 50, 8)})
	if !errors.Is(err, errBad) {
		t.Errorf("no name: %v", err)
	}
}

// Encode gives the same file each time, byte for byte, and the places Of
// gives, which the file reads back as, or the error both would.
func TestEncode(t *testing.T) {
	t.Parallel()

	list := []Place{
		{Name: "Moosbichl", Lat: 47.23456, Lon: 13.34567, Country: "AT", Kind: KindSection},
		place("Ohneland", -12.5, 130.25),
	}

	zipped, p, err := Encode(testOrigin(), list)
	if err != nil {
		t.Fatal(err)
	}

	if !bytes.Equal(zipped, written(t, list)) {
		t.Error("not the same file again")
	}

	want, err := Of(testOrigin(), list)
	if err != nil || !reflect.DeepEqual(p, want) {
		t.Errorf("%+v, want %+v, %v", p, want, err)
	}

	read, err := Decode(zipped)
	if err != nil || !reflect.DeepEqual(read, want) {
		t.Errorf("read back %+v, want %+v, %v", read, want, err)
	}

	_, _, err = Encode(testOrigin(), []Place{place("", 50, 8)})
	if !errors.Is(err, errBad) {
		t.Errorf("no name: %v", err)
	}
}

// Within are the places within the distance, of the countries asked for,
// nearest first.
func TestWithin(t *testing.T) {
	t.Parallel()

	lat, lon := 47.5, 13.0
	inCountry := func(pl Place, country string) Place {
		pl.Country = country

		return pl
	}

	p := loaded(t, []Place{
		inCountry(northOf("Drüben", lat, lon, 900), "DE"),
		inCountry(northOf("Hüben", lat, lon, 300), "AT"),
		inCountry(eastOf("Mitte", lat, lon, 10), "AT"),
		inCountry(eastOf("Weit", lat, lon, 1500), "AT"),
	})

	names := func(near []Near) []string {
		out := make([]string, 0, len(near))
		for _, n := range near {
			out = append(out, n.Name)
		}

		return out
	}

	if got := names(p.Within(lat, lon, 1000, nil)); !slices.Equal(got,
		[]string{"Mitte", "Hüben", "Drüben"}) {
		t.Errorf("all: %v", got)
	}

	austria := func(c string) bool { return c == "AT" }
	if got := p.Within(lat, lon, 1000, austria); len(got) != 2 || got[1].Name != "Hüben" ||
		math.Abs(got[1].M-300) > 1 {
		t.Errorf("Austria's: %+v", got)
	}

	if got := p.Within(lat, lon, math.Inf(1), nil); len(got) != 4 {
		t.Errorf("capped: %+v", got)
	}

	for _, none := range [][]Near{
		p.Within(math.NaN(), lon, 1000, nil),
		p.Within(lat, lon, -1, nil),
		(*Places)(nil).Within(lat, lon, 1000, nil),
	} {
		if len(none) != 0 {
			t.Errorf("none: %+v", none)
		}
	}
}

// Best is the nearest place, unless a seat is at it, a capital or the
// like is a little farther, or it is a section of a place, with a
// capital or the like near, or a municipality's seat a little farther; a
// seat never gives way. All made up, and at the distances of real cases:
// a capital 80 m beyond its old town; hamlets at their municipalities'
// seats; and a town 102 m from its municipality's seat and 206 m from
// the village, 110 m from the seat, which a map names.
func TestBest(t *testing.T) {
	t.Parallel()

	lat, lon := 47.12345, 13.54321
	kindOf := func(pl Place, kind Kind) Place {
		pl.Kind = kind

		return pl
	}

	for _, tc := range []struct {
		name   string
		places []Place
		want   string
	}{
		{"none", nil, ""},
		{"alone", []Place{northOf("Schwarzdorf", lat, lon, 31)}, "Schwarzdorf"},
		{"a seat alone", []Place{kindOf(northOf("Amtsdorf", lat, lon, 31), KindLocalSeat)}, "Amtsdorf"},
		{
			"a capital, not its old town 80 m away",
			[]Place{
				kindOf(eastOf("Hauptstadt", lat, lon, 40), KindSeat),
				kindOf(eastOf("Altstadt", lat, lon, 120), KindSection),
			},
			"Hauptstadt",
		},
		{
			"a capital, though its old town is nearer",
			[]Place{
				kindOf(eastOf("Hauptstadt", lat, lon, 400), KindSeat),
				kindOf(eastOf("Altstadt", lat, lon, 50), KindSection),
				eastOf("Vorort", lat, lon, 700),
			},
			"Hauptstadt",
		},
		{
			"a capital, though a village is a little nearer",
			[]Place{
				kindOf(eastOf("Hauptstadt", lat, lon, 160), KindSeat),
				eastOf("Gasse", lat, lon, 30),
			},
			"Hauptstadt",
		},
		{
			"a village much nearer than a capital",
			[]Place{kindOf(eastOf("Hauptstadt", lat, lon, 400), KindSeat), eastOf("Gasse", lat, lon, 30)},
			"Gasse",
		},
		{
			"a municipality's seat, not a capital a little farther",
			[]Place{
				kindOf(eastOf("Amtsdorf", lat, lon, 30), KindLocalSeat),
				kindOf(eastOf("Hauptstadt", lat, lon, 100), KindSeat),
			},
			"Amtsdorf",
		},
		{
			"a village, not a municipality's seat a little farther",
			[]Place{eastOf("Gasse", lat, lon, 30), kindOf(eastOf("Amtsdorf", lat, lon, 100), KindLocalSeat)},
			"Gasse",
		},
		{
			"a municipality's seat, not the hamlet at it",
			[]Place{
				northOf("Weiler", lat, lon, 20), kindOf(northOf("Amtsdorf", lat, lon, 20), KindLocalSeat),
				northOf("Fernweiler", lat, lon, 20+160),
			},
			"Amtsdorf",
		},
		{
			"a municipality's seat, not the hamlet a little nearer, nor a village beyond",
			[]Place{
				northOf("Weiler", lat, lon, 0), kindOf(northOf("Amtsdorf", lat, lon, 30), KindLocalSeat),
				northOf("Anderdorf", lat, lon, 150),
			},
			"Amtsdorf",
		},
		{
			"a municipality's seat, not the village a map names",
			[]Place{
				kindOf(eastOf("Großgemeinde", lat, lon, 102), KindLocalSeat),
				// 206 m from the town, 110 m from the seat.
				eastOf("Talheim im Tale", lat+northM(51), lon, 200), eastOf("Weiter", lat, lon, 340),
			},
			"Großgemeinde",
		},
		{
			"a municipality's seat, not its section a little nearer",
			[]Place{
				kindOf(eastOf("Marktort", lat, lon, 130), KindLocalSeat),
				kindOf(eastOf("Marktort-Süd", lat, lon, 30), KindSection),
			},
			"Marktort",
		},
		{
			"a village made part of a municipality, not its seat farther",
			[]Place{
				kindOf(eastOf("Marktort", lat, lon, 400), KindLocalSeat),
				kindOf(eastOf("Eingemeindet", lat, lon, 30), KindSection),
			},
			"Eingemeindet",
		},
		{
			"a village nearer than the seat",
			[]Place{kindOf(eastOf("Großgemeinde", lat, lon, 200), KindLocalSeat), eastOf("Talheim", lat, lon, 90)},
			"Talheim",
		},
		{
			"seats only",
			[]Place{
				kindOf(eastOf("Amt", lat, lon, 200), KindLocalSeat),
				kindOf(eastOf("Gemeinde", lat, lon, 100), KindLocalSeat),
			},
			"Gemeinde",
		},
	} {
		// In either order: the same.
		for _, list := range [][]Place{tc.places, reversed(tc.places)} {
			near := []Near(nil)
			if len(list) > 0 {
				near = loaded(t, list).Within(lat, lon, 1000, nil)
			}

			got := ""
			if i := Best(near); i >= 0 {
				got = near[i].Name
			}

			if got != tc.want {
				t.Errorf("%s: %q", tc.name, got)
			}
		}
	}
}

// reversed is a copy of list in reverse order.
func reversed[T any](list []T) []T {
	out := slices.Clone(list)
	slices.Reverse(out)

	return out
}

// Best's distances hold to the metre: a seat 50 m from the nearest place
// isn't at it, a capital or a municipality's seat by a section 150 m
// farther is the town; places as near go by kind, then by name, in any
// order.
func TestBestEdges(t *testing.T) {
	t.Parallel()

	// latFifty is exactly 50 m north of the equator, as DistanceM has it.
	const latFifty = 0.00044966018186226901

	if m := position.DistanceM(0, 13, latFifty, 13); m != coincideM {
		t.Fatalf("%v m, not %v", m, coincideM)
	}

	near := func(name string, kind Kind, m, lat float64) Near {
		return Near{Name: name, Lat: lat, Lon: 13, Country: "AT", Kind: kind, M: m}
	}

	for _, tc := range []struct {
		name string
		near []Near
		want string
	}{
		{
			"a seat 50 m from the place",
			[]Near{near("Gasse", KindPlace, 10, 0), near("Amt", KindLocalSeat, 60, latFifty)},
			"Gasse",
		},
		{
			"a seat a little less than 50 m from it",
			[]Near{near("Gasse", KindPlace, 10, 0), near("Amt", KindLocalSeat, 59, latFifty*0.99)},
			"Amt",
		},
		{
			"a capital 150 m farther",
			[]Near{near("Gasse", KindPlace, 10, 0), near("Hauptstadt", KindSeat, 160, 1)},
			"Hauptstadt",
		},
		{
			"a capital a little more than 150 m farther",
			[]Near{near("Gasse", KindPlace, 10, 0), near("Hauptstadt", KindSeat, 160.001, 1)},
			"Gasse",
		},
		{
			"a municipality's seat 150 m beyond a section",
			[]Near{near("Viertel", KindSection, 10, 0), near("Amt", KindLocalSeat, 160, 1)},
			"Amt",
		},
		{
			"a municipality's seat a little more than 150 m beyond a section",
			[]Near{near("Viertel", KindSection, 10, 0), near("Amt", KindLocalSeat, 160.001, 1)},
			"Viertel",
		},
		{
			"as near: by name",
			[]Near{near("Bdorf", KindPlace, 10, 0), near("Adorf", KindPlace, 10, 0)},
			"Adorf",
		},
		{
			"as near: a village before a section",
			[]Near{near("Aviertel", KindSection, 10, 0), near("Bdorf", KindPlace, 10, 0)},
			"Bdorf",
		},
		{
			"as near: a capital before a municipality's seat",
			[]Near{near("Amt", KindLocalSeat, 10, 0), near("Hauptstadt", KindSeat, 10, 0)},
			"Hauptstadt",
		},
	} {
		for _, list := range [][]Near{tc.near, reversed(tc.near)} {
			got := ""
			if i := Best(list); i >= 0 {
				got = list[i].Name
			}

			if got != tc.want {
				t.Errorf("%s: %q", tc.name, got)
			}
		}
	}
}

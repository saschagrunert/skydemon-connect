package places

import (
	"bytes"
	"compress/gzip"
	"encoding/binary"
	"errors"
	"io/fs"
	"math"
	"os"
	"path/filepath"
	"testing"

	"github.com/saschagrunert/skydemon-connect/internal/position"
)

// northOf and eastOf are a place of name dist metres north or east of
// lat, lon.
func northOf(name string, lat, lon, dist float64) Place {
	return place(name, lat+dist/(6371008.8*math.Pi/180), lon)
}

func eastOf(name string, lat, lon, dist float64) Place {
	return place(name, lat, lon+dist/(6371008.8*math.Pi/180*math.Cos(lat*math.Pi/180)))
}

// place is a Place at lat, lon.
func place(name string, lat, lon float64) Place { return Place{Name: name, Lat: lat, Lon: lon} }

// testOrigin is the made-up places' origin.
func testOrigin() Origin {
	return Origin{Source: "GeoNames test", Date: "2026-11-29", SHA256: "0123456789abcdef"}
}

// written is the file of list, or the test fails.
func written(tb testing.TB, list []Place) []byte {
	tb.Helper()

	var b bytes.Buffer

	err := Write(&b, testOrigin(), list)
	if err != nil {
		tb.Fatal(err)
	}

	return b.Bytes()
}

// loaded is the places of list, written and read back.
func loaded(t *testing.T, list []Place) *Places {
	t.Helper()

	p, err := decode(written(t, list))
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
		place("Mühlwiese an der Probe", -33.9, 151.2),
		place("Ελληνικό", 37.9, 23.7),
		place("X", 90, -180),
	}

	p := loaded(t, list)
	if p.Origin != testOrigin() || p.Len() != len(list) {
		t.Fatalf("%+v, %d places", p.Origin, p.Len())
	}

	for _, want := range list {
		got, m, ok := p.Nearest(want.Lat, want.Lon, 10)
		if !ok || got.Name != want.Name || m > 0.01 {
			t.Errorf("%q: %+v, %.2f m, %v", want.Name, got, m, ok)
		}
	}

	// The same places give the same bytes, as for the release zip.
	if !bytes.Equal(written(t, list), written(t, list)) {
		t.Error("two writes differ")
	}
}

// Places that couldn't be read back aren't written.
func TestWriteRefuses(t *testing.T) {
	t.Parallel()

	long := string(bytes.Repeat([]byte("a"), maxText+1))

	for _, list := range [][]Place{
		{place("", 50, 8)},
		{place(long, 50, 8)},
		{place("\xff", 50, 8)},
		{place("North", 90.1, 8)},
		{place("East", 50, 180.1)},
		{place("Nowhere", math.NaN(), 8)},
	} {
		err := Write(&bytes.Buffer{}, testOrigin(), list)
		if !errors.Is(err, errBad) {
			t.Errorf("%+v: %v", list, err)
		}
	}

	for _, origin := range []Origin{
		{Source: long, Date: "d", SHA256: "s"},
		{Source: "s", Date: "\xff", SHA256: "s"},
		{Source: "s", Date: "d", SHA256: long},
	} {
		err := Write(&bytes.Buffer{}, origin, nil)
		if !errors.Is(err, errBad) {
			t.Errorf("origin %q: %v", origin, err)
		}
	}
}

// file is a places file's content, before gzip: n places of name at
// lat, lon, in 1e-5 degrees.
func file(magicText string, ver uint16, n uint32, lat, lon int32, name string) []byte {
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

	return b
}

func gzipped(t *testing.T, b []byte) []byte {
	t.Helper()

	var out bytes.Buffer

	z := gzip.NewWriter(&out)

	_, err := z.Write(b)
	if err == nil {
		err = z.Close()
	}

	if err != nil {
		t.Fatal(err)
	}

	return out.Bytes()
}

// A broken file, or one that isn't of places, is an error, never a
// panic, also cut short anywhere.
func TestDecodeBad(t *testing.T) {
	t.Parallel()

	good := file(magic, version, 2, 5_000_000, 800_000, "Ort")

	_, err := decode(gzipped(t, good))
	if err != nil {
		t.Fatalf("good: %v", err)
	}

	for name, b := range map[string][]byte{
		"magic":            file("SDCPLAC_", version, 2, 0, 0, "Ort"),
		"version":          file(magic, version+1, 2, 0, 0, "Ort"),
		"latitude":         file(magic, version, 2, 9_000_001, 0, "Ort"),
		"longitude":        file(magic, version, 2, 0, -18_000_001, "Ort"),
		"no name":          file(magic, version, 2, 0, 0, ""),
		"not UTF-8":        file(magic, version, 2, 0, 0, "\xc3("),
		"source not UTF-8": bytes.Replace(slicesClone(good), []byte("src"), []byte("s\xffc"), 1),
		"after":            append(slicesClone(good), 0),
		"huge count": binary.BigEndian.AppendUint32(file(magic, version, 0, 0, 0, "")[:len(magic)+2+9],
			math.MaxUint32),
		"too many": file(magic, version, maxPlaces+1, 0, 0, "O"),
		"empty":    nil,
	} {
		_, err := decode(gzipped(t, b))
		if !errors.Is(err, errBad) {
			t.Errorf("%s: %v", name, err)
		}
	}

	for n := range good {
		_, err := decode(gzipped(t, good[:n]))
		if !errors.Is(err, errBad) {
			t.Errorf("cut to %d bytes: %v", n, err)
		}
	}

	// Not gzip at all, or broken gzip.
	z := gzipped(t, good)
	for name, b := range map[string][]byte{"plain": good, "cut": z[:len(z)-4]} {
		_, err := decode(b)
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

// Nearest finds the nearest place within the distance, also across a
// cell's edge, the antimeridian and a pole.
func TestNearest(t *testing.T) {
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
		got, m, ok := p.Nearest(tc.lat, tc.lon, tc.maxM)
		if got.Name != tc.want || ok != (tc.want != "") || math.Abs(m-tc.wantM) > 2 {
			t.Errorf("%s: %q, %.1f m, %v", tc.name, got.Name, m, ok)
		}
	}

	// Right at the pole, any longitude is the place's.
	pole := loaded(t, []Place{place("Pol", 90, 45)})
	if got, m, ok := pole.Nearest(90, -135, 0); !ok || got.Name != "Pol" || m > roundingM {
		t.Errorf("at the pole: %q, %.1f m, %v", got.Name, m, ok)
	}

	var none *Places
	if _, _, ok := none.Nearest(50, 8, 1000); ok {
		t.Error("nil places found one")
	}
}

// Nearest finds what a look at every place finds, wherever the places
// are.
func TestNearestAll(t *testing.T) {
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

		_, dist, ok := p.Nearest(lat, lon, maxSearchM)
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

package airspace_test

import (
	"bytes"
	"compress/gzip"
	"io"
	"reflect"
	"strings"
	"testing"

	"github.com/saschagrunert/skydemon-connect/internal/airspace"
	"github.com/saschagrunert/skydemon-connect/internal/terrain"
)

// box is an outline between two latitudes and two longitudes, in degrees.
func box(south, north, west, east float64) airspace.Ring {
	at := func(lat, lon float64) airspace.Point {
		return airspace.Point{Lat: int(lat * airspace.Unit), Lon: int(lon * airspace.Unit)}
	}

	return airspace.Ring{at(south, west), at(south, east), at(north, east), at(north, west)}
}

// named is an airspace of an outline.
func named(name string, ring airspace.Ring) airspace.Space {
	return airspace.Space{
		Kind: airspace.ClassD, Name: name,
		Lower: airspace.Limit{Of: airspace.Ground, Ft: 1000},
		Upper: airspace.Limit{Of: airspace.Level, Ft: 10000},
		Ring:  ring,
	}
}

// names are those of all in a tile.
func names(t *airspace.Tile) string {
	out := make([]string, len(t.Spaces))
	for i := range t.Spaces {
		out[i] = t.Spaces[i].Name
	}

	return strings.Join(out, "")
}

func central() terrain.Corner { return terrain.Corner{Lat: 40, Lon: 0} }

// plain is a file ungzipped.
func plain(tb testing.TB, data []byte) []byte {
	tb.Helper()

	zipped, err := gzip.NewReader(bytes.NewReader(data))
	if err != nil {
		tb.Fatal(err)
	}

	out, err := io.ReadAll(zipped)
	if err != nil {
		tb.Fatal(err)
	}

	return out
}

// file is that of a tile with an airspace.
func file(tb testing.TB) []byte {
	tb.Helper()

	data, err := airspace.Encode(central(), airspace.Of(central(), []airspace.Space{
		named("Köln", box(50, 51, 7, 8)),
	}))
	if err != nil {
		tb.Fatal(err)
	}

	return data
}

// An airspace is in all tiles it touches, across 180°, too, and a tile knows of
// what is a degree around it.
func TestOf(t *testing.T) {
	t.Parallel()

	all := []airspace.Space{
		named("A", box(50, 51, 7, 8)),
		named("B", box(58, 62, 18, 22)),
		named("C", box(-10, -5, 178, 184)),
		named("D", box(1, 5, -182, -178)),
	}

	for corner, want := range map[terrain.Corner]string{
		{Lat: 40, Lon: 0}:      "AB",
		{Lat: 60, Lon: 20}:     "B",
		{Lat: 60, Lon: 0}:      "B",
		{Lat: 40, Lon: 20}:     "B",
		{Lat: -20, Lon: 160}:   "C",
		{Lat: -20, Lon: -180}:  "C",
		{Lat: 0, Lon: 160}:     "D",
		{Lat: 0, Lon: -180}:    "D",
		{Lat: 20, Lon: 0}:      "",
		{Lat: -100, Lon: -180}: "",
	} {
		if got := names(airspace.Of(corner, all)); got != want {
			t.Errorf("%s has %q, want %q", corner.Name(), got, want)
		}
	}

	tile := airspace.Of(central(), all[:1])

	for _, tc := range []struct {
		lat, lon float64
		want     bool
	}{
		{50.5, 7.5, true},
		{49.5, 6.5, true},
		{52.5, 7.5, true},
		{47.5, 7.5, false},
		{50.5, 4.5, false},
		{50.5, 10.5, false},
	} {
		if got := tile.Knows(tc.lat, tc.lon); got != tc.want {
			t.Errorf("%v, %v: %v", tc.lat, tc.lon, got)
		}
	}

	if !airspace.Of(terrain.Corner{Lat: -20, Lon: -180}, all).Knows(-7.5, -176.5) {
		t.Error("nothing known on the other side of 180°")
	}
}

// A file has the tile it was made of, also as the browser ungzipped it.
func TestEncode(t *testing.T) {
	t.Parallel()

	all := make([]airspace.Space, 0, len(airspace.Kinds()))

	for i, kind := range airspace.Kinds() {
		one := named("Näme "+kind.String(), box(50, 51, float64(i), float64(i)+1.5))
		one.Kind, one.Lower.Ft = kind, -100*i
		all = append(all, one)
	}

	want := airspace.Of(central(), all)

	data, err := airspace.Encode(central(), want)
	if err != nil {
		t.Fatal(err)
	}

	for name, data := range map[string][]byte{"gzipped": data, "ungzipped": plain(t, data)} {
		corner, got, err := airspace.Decode(data)
		if err != nil || corner != central() || !reflect.DeepEqual(got, want) {
			t.Errorf("%s: %v, %v, %v", name, corner, got, err)
		}
	}
}

func TestDecodeDamaged(t *testing.T) {
	t.Parallel()

	data := file(t)
	raw := plain(t, data)
	// with is raw with another byte where old is.
	with := func(old, other string) []byte {
		if !bytes.Contains(raw, []byte(old)) {
			t.Fatalf("no %q", old)
		}

		return bytes.Replace(raw, []byte(old), []byte(other), 1)
	}

	for name, data := range map[string][]byte{
		"nothing":      nil,
		"text":         []byte("nothing"),
		"cut":          data[:len(data)/2],
		"cut inside":   raw[:len(raw)-1],
		"no corner":    raw[:13],
		"longer":       append(bytes.Clone(raw), 0),
		"another kind": with("DGF", "XGF"),
		"above what":   with("DGF", "DXF"),
		"endless name": with("\x05Köln", "\xff\xff\xff\xff\x0fKöln"),
		"no corners":   append(bytes.Clone(raw[:bytes.Index(raw, []byte("ln"))+2]), 0),
		"off the world": append(
			bytes.Clone(raw[:bytes.Index(raw, []byte("ln"))+2]),
			3, 0xfe, 0xff, 0x7f, 0, 0, 0, 0, 0),
	} {
		_, _, err := airspace.Decode(data)
		if err == nil {
			t.Errorf("%s: read", name)
		}
	}
}

func FuzzDecode(f *testing.F) {
	f.Add(plain(f, file(f)))
	f.Add(file(f))

	f.Fuzz(func(t *testing.T, data []byte) {
		corner, tile, err := airspace.Decode(data)
		if err != nil || tile == nil {
			return
		}

		// What is read can be written and read again.
		again, err := airspace.Encode(corner, tile)
		if err != nil {
			t.Fatal(err)
		}

		_, got, err := airspace.Decode(again)
		if err != nil || !reflect.DeepEqual(got, tile) {
			t.Errorf("%v: %v, want %v", err, got, tile)
		}
	})
}

// A hole is where an outline is twice, and a notch is outside.
func TestHas(t *testing.T) {
	t.Parallel()

	notched := airspace.Ring{
		{
			Lat: 0,
			Lon: 0,
		},
		{Lat: 0, Lon: 10},
		{Lat: 10, Lon: 10},
		{Lat: 5, Lon: 5},
		{Lat: 10, Lon: 0},
	}

	for _, tc := range []struct {
		lat, lon float64
		want     bool
	}{
		{1, 5, true},
		{5, 1, true},
		{9, 9.5, true},
		{9, 5, false},
		{5, 11, false},
		{5, -1, false},
		{11, 5, false},
		{-1, 5, false},
	} {
		if got := notched.Has(tc.lat, tc.lon); got != tc.want {
			t.Errorf("%v, %v: %v", tc.lat, tc.lon, got)
		}
	}
}

// Each of a VFR flight's clearances, and no more, is asked for.
func TestAsks(t *testing.T) {
	t.Parallel()

	var all []string

	for _, kind := range airspace.Kinds() {
		if kind.Asks() {
			all = append(all, kind.String())
		}
	}

	if got, want := strings.Join(all, " "), "P R A B C CTR D"; got != want {
		t.Errorf("%q, want %q", got, want)
	}
}

package terrain_test

import (
	"bytes"
	"compress/gzip"
	"io"
	"math"
	"math/rand/v2"
	"os"
	"path/filepath"
	"reflect"
	"slices"
	"testing"

	"github.com/saschagrunert/skydemon-connect/internal/position"
	"github.com/saschagrunert/skydemon-connect/internal/terrain"
)

// folder is where the page's files are.
const folder = "../../web/terrain"

// fiveNM is how far from a route the page looks.
const fiveNM = 5 * position.MetersPerNM

// plain is a file ungzipped.
func plain(t *testing.T, data []byte) []byte {
	t.Helper()

	zipped, err := gzip.NewReader(bytes.NewReader(data))
	if err != nil {
		t.Fatal(err)
	}

	out, err := io.ReadAll(zipped)
	if err != nil {
		t.Fatal(err)
	}

	return out
}

// A file has the tile it was made of, also as the browser ungzipped it.
func TestEncode(t *testing.T) {
	t.Parallel()

	random := rand.New(rand.NewPCG(1, 2)) //nolint:gosec // no secret
	want := new(terrain.Tile)

	for i := range want.Cells {
		want.Cells[i] = uint16(random.IntN(291))
	}

	corner := terrain.Corner{Lat: -100, Lon: 160}

	// The first cell, the last one, and two in one, of which the higher stays.
	want.Put(corner, -81, 170, 1401)
	want.Put(corner, -100, 160, 20)
	want.Put(corner, -80.001, 179.999, 99999)
	want.Put(corner, -81, 170, 1300)
	want.Put(corner, -81, 170, 1499)

	if obstacles := []terrain.Obstacle{
		{Cell: 0, Units: 1}, {Cell: 1900*2000 + 1000, Units: 15}, {Cell: 2000*2000 - 1, Units: 300},
	}; !slices.Equal(want.Obstacles, obstacles) {
		t.Errorf("%v", want.Obstacles)
	}

	data, err := terrain.Encode(corner, want)
	if err != nil {
		t.Fatal(err)
	}

	for name, data := range map[string][]byte{"gzipped": data, "ungzipped": plain(t, data)} {
		got, tile, err := terrain.Decode(data)
		if err != nil || got != corner || !reflect.DeepEqual(tile, want) {
			t.Errorf("%s: %v, %v", name, got, err)
		}
	}
}

func TestDecodeDamaged(t *testing.T) {
	t.Parallel()

	data, err := terrain.Encode(terrain.Corner{Lat: 40, Lon: 0}, new(terrain.Tile))
	if err != nil {
		t.Fatal(err)
	}

	raw := plain(t, data)

	for name, data := range map[string][]byte{
		"nothing":     nil,
		"text":        []byte("nothing"),
		"cut":         data[:len(data)/2],
		"cut inside":  raw[:len(raw)-1],
		"no corner":   raw[:11],
		"longer":      append(bytes.Clone(raw), 0),
		"no height":   append(bytes.Clone(raw), 1, 0),
		"no step":     append(bytes.Clone(raw), 0, 1),
		"too high":    append(bytes.Clone(raw), 1, 0xff, 0x7f),
		"outside":     append(bytes.Clone(raw), 0x81, 0x92, 0xf4, 1, 1),
		"below 0":     append(bytes.Clone(raw[:len(raw)-1]), 1),
		"other magic": append([]byte("X"), raw...),
	} {
		_, _, err := terrain.Decode(data)
		if err == nil {
			t.Errorf("%s: read", name)
		}
	}
}

func TestName(t *testing.T) {
	t.Parallel()

	for want, corner := range map[string]terrain.Corner{
		"N40E000.gz":  {Lat: 40, Lon: 0},
		"N00W020.gz":  {Lat: 0, Lon: -20},
		"S100W180.gz": {Lat: -100, Lon: -180},
	} {
		if got := corner.Name(); got != want {
			t.Errorf("%s, want %s", got, want)
		}
	}
}

// A position beyond 180° is where it is on the other side, and a pole is in
// the tiles around it.
func TestCornerOf(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		lat, lon float64
		want     terrain.Corner
	}{
		{50.9, 7.1, terrain.Corner{Lat: 40, Lon: 0}},
		{40, 20, terrain.Corner{Lat: 40, Lon: 20}},
		{-0.1, -0.1, terrain.Corner{Lat: -20, Lon: -20}},
		{5, 180.5, terrain.Corner{Lat: 0, Lon: -180}},
		{5, -180.5, terrain.Corner{Lat: 0, Lon: 160}},
		{90, 0, terrain.Corner{Lat: 80, Lon: 0}},
		{-90, 0, terrain.Corner{Lat: -100, Lon: 0}},
	} {
		if got := terrain.CornerOf(tc.lat, tc.lon); got != tc.want {
			t.Errorf("%v, %v: %v, want %v", tc.lat, tc.lon, got, tc.want)
		}
	}
}

// numbered are the tiles of the world, each cell another height than those
// around it.
func numbered() terrain.Ground {
	out := terrain.Ground{}

	for n, corner := range terrain.Corners() {
		tile := new(terrain.Tile)
		for i := range tile.Cells {
			tile.Cells[i] = uint16((i*7919 + n*31) % 290)
		}

		out[corner] = tile
	}

	return out
}

// around is the highest of the ground at places all around a position within
// the distance, found one by one.
func around(ground terrain.Ground, lat, lon, within float64) int {
	highest := 0

	for part := range 60 {
		for bearing := range 180 {
			away := within * float64(part) / 60
			sin, cos := math.Sincos(float64(bearing) * 2 / position.DegPerRad)
			north := lat + away*cos/position.LatDistanceM(0, 1)

			if math.Abs(north) > 89.99 {
				continue
			}

			east := away * sin / position.LatDistanceM(0, 1) /
				math.Cos(max(math.Abs(north), math.Abs(lat))/position.DegPerRad)
			highest = max(highest, ground.Highest(north, position.Norm180(lon+east), 0, nil))
		}
	}

	return highest
}

// No ground within the distance is left out, wherever in the world.
func TestHighest(t *testing.T) {
	t.Parallel()

	ground := numbered()

	for _, place := range [][2]float64{
		{50.77, 7.16},
		{59.99, 19.99},
		{40, 0},
		{0, 0},
		{-0.01, -0.01},
		{-33.9, 151.2},
		{17, 179.99},
		{17, -180},
		{17, 180},
		{80.1, -60},
		{78.2, 15.5},
		{-77.8, 166.7},
	} {
		missing := func(c terrain.Corner) { t.Errorf("%v: %v is missing", place, c) }

		got := ground.Highest(place[0], place[1], fiveNM, missing)
		if least := around(ground, place[0], place[1], fiveNM*0.99); got < least {
			t.Errorf("%v: %d ft, want %d or more", place, got, least)
		}

		// Nor is anything taken from farther away than a cell's diagonal.
		if most := around(ground, place[0], place[1], fiveNM+8000); got > most {
			t.Errorf("%v: %d ft, want %d at most", place, got, most)
		}
	}

	for _, lat := range []float64{90, -90} {
		if got := ground.Highest(lat, 0, fiveNM, nil); got < 28000 {
			t.Errorf("%v: %d ft", lat, got)
		}
	}
}

// An obstacle counts within the distance and not beyond it, also in the tile
// beside that of the position, and around the world.
func TestObstacle(t *testing.T) {
	t.Parallel()

	ground := terrain.Ground{}

	for _, one := range [][3]float64{
		{50.005, 7.005, 1234}, {50.305, 7.005, 2000}, {60.005, 10.005, 900}, {10.005, -179.995, 700},
	} {
		corner := terrain.CornerOf(one[0], one[1])
		if ground[corner] == nil {
			ground[corner] = new(terrain.Tile)
		}

		ground[corner].Put(corner, one[0], one[1], one[2])
	}

	for _, tc := range []struct {
		name     string
		lat, lon float64
		nm       float64
		want     int
	}{
		{"at it", 50.005, 7.005, 0, 1300},
		{"in its cell", 50.0099, 7.0099, 0, 1300},
		{"beside its cell", 50.011, 7.005, 0, 0},
		{"south", 49.918, 7.005, 5, 1300},
		{"too far south", 49.915, 7.005, 5, 0},
		{"east", 50.005, 7.139, 5, 1300},
		{"too far east", 50.005, 7.143, 5, 0},
		{"the highest of two", 50.15, 7.005, 10, 2000},
		{"from the tile in the south", 59.95, 10.005, 5, 900},
		{"across 180°", 10.005, 179.95, 5, 700},
	} {
		got := ground.Obstacle(tc.lat, tc.lon, tc.nm*position.MetersPerNM)
		if got != tc.want {
			t.Errorf("%s: %d ft, want %d", tc.name, got, tc.want)
		}
	}
}

func TestHighestMissing(t *testing.T) {
	t.Parallel()

	missing := map[terrain.Corner]bool{}
	note := func(c terrain.Corner) { missing[c] = true }

	if got := (terrain.Ground{}).Highest(39.99, -179.99, fiveNM, note); got != 0 {
		t.Errorf("%d ft", got)
	}

	for _, want := range []terrain.Corner{
		{Lat: 20, Lon: -180}, {Lat: 40, Lon: -180}, {Lat: 20, Lon: 160}, {Lat: 40, Lon: 160},
	} {
		if !missing[want] {
			t.Errorf("%v isn't missing", want)
		}

		delete(missing, want)
	}

	if len(missing) > 0 {
		t.Errorf("also missing: %v", missing)
	}
}

// The page has each tile there may be, and what is highest in it is.
func TestFiles(t *testing.T) {
	t.Parallel()

	ground, size := terrain.Ground{}, 0

	for _, corner := range terrain.Corners() {
		data, err := os.ReadFile(filepath.Join(folder, corner.Name()))
		if err != nil {
			t.Fatal(err)
		}

		got, tile, err := terrain.Decode(data)
		if err != nil || got != corner {
			t.Fatalf("%s: %v, %v", corner.Name(), got, err)
		}

		ground[corner] = tile
		size = max(size, len(data))
	}

	entries, err := os.ReadDir(folder)
	if err != nil || len(entries) != len(ground) {
		t.Errorf("%d files, want %d: %v", len(entries), len(ground), err)
	}

	if size > 100_000 {
		t.Errorf("a file of %d bytes: a flight is to load little", size)
	}

	// Elevations of the summits, in ft: the data's are of cells of 90 m, so a
	// sharp one may be lower there.
	for _, one := range []struct {
		name     string
		lat, lon float64
		ft       int
		lower    int
	}{
		{"Zugspitze", 47.4211, 10.9853, 9718, 300},
		{"Mont Blanc", 45.8326, 6.8652, 15774, 300},
		{"Feldberg", 47.8739, 8.0045, 4898, 100},
		{"Wasserkuppe", 50.4981, 9.9378, 3117, 100},
		{"Ben Nevis", 56.7969, -5.0036, 4413, 200},
		{"Teide", 28.2723, -16.6424, 12188, 300},
		{"Mount Everest", 27.9881, 86.9250, 29032, 500},
		{"Denali", 63.0692, -151.0070, 20310, 400},
		{"Aconcagua", -32.6532, -70.0109, 22838, 400},
		{"Aoraki", -43.5950, 170.1418, 12218, 500},
		{"Vinson", -78.5254, -85.6171, 16050, 500},
		{"the North Sea", 56, 3, 0, 0},
		{"the Dead Sea", 31.5, 35.48, 0, 0},
	} {
		got := ground.Highest(one.lat, one.lon, 0, nil)
		if got < one.ft-one.lower || got > one.ft+200 {
			t.Errorf("%s: %d ft, want about %d", one.name, got, one.ft)
		}
	}
}

func FuzzDecode(f *testing.F) {
	data, err := terrain.Encode(terrain.Corner{Lat: 40, Lon: 0}, new(terrain.Tile))
	if err != nil {
		f.Fatal(err)
	}

	f.Add(data)
	f.Add([]byte("SDCGROUND\x01\x02\x00"))
	f.Fuzz(func(_ *testing.T, data []byte) { _, _, _ = terrain.Decode(data) })
}

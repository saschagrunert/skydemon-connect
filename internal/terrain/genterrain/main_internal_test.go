package main

import (
	"bytes"
	"compress/zlib"
	"encoding/binary"
	"errors"
	"math"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"

	"github.com/saschagrunert/skydemon-connect/internal/terrain"
)

// testSide is how many values a test's degree has on each side: three to a
// cell, less than its tile, as the data's narrower ones.
const testSide = 3 * terrain.PerDegree

// testTIFF is a degree as the data has it, of the height of each value by its
// row from the north and its column.
func testTIFF(t *testing.T, height func(row, col int) float32) []byte {
	t.Helper()

	const across = 2 * testSide

	var packed bytes.Buffer

	zipped := zlib.NewWriter(&packed)

	for row := range across {
		line := make([]byte, across*valueBytes)

		for col := range across {
			v := float32(math.NaN())
			if row < testSide && col < testSide {
				v = height(row, col)
			}

			for i, b := range binary.BigEndian.AppendUint32(nil, math.Float32bits(v)) {
				line[i*across+col] = b
			}
		}

		for i := len(line) - 1; i > 0; i-- {
			line[i] -= line[i-1]
		}

		_, _ = zipped.Write(line)
	}

	_ = zipped.Close()

	tags := [][2]int{
		{tagWidth, testSide},
		{tagHeight, testSide},
		{tagCompression, deflate},
		{tagPredictor, floats},
		{tagTileWidth, across},
		{tagTileHeight, across},
		{tagTileOffset, headerBytes},
		{tagTileLength, packed.Len()},
	}

	out := append([]byte("II*\x00"), 0, 0, 0, 0)
	binary.LittleEndian.PutUint32(out[4:], uint32(headerBytes+packed.Len()))
	out = append(out, packed.Bytes()...)
	out = binary.LittleEndian.AppendUint16(out, uint16(len(tags)))

	for _, one := range tags {
		out = binary.LittleEndian.AppendUint16(out, uint16(one[0]))
		out = binary.LittleEndian.AppendUint16(out, typeLong)
		out = binary.LittleEndian.AppendUint32(out, 1)
		out = binary.LittleEndian.AppendUint32(out, uint32(one[1]))
	}

	return append(out, 0, 0, 0, 0)
}

// serve answers with files by their paths, and gives the address.
func serve(t *testing.T, files map[string][]byte) string {
	t.Helper()

	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		data, ok := files[r.URL.Path]
		if !ok {
			http.NotFound(w, r)

			return
		}

		_, _ = w.Write(data)
	}))
	t.Cleanup(server.Close)

	return server.URL + "/"
}

// Each cell has the highest of its values, at its place in the world.
func TestRun(t *testing.T) {
	t.Parallel()

	const (
		north = "Copernicus_DSM_COG_30_N50_00_E007_00_DEM"
		south = "Copernicus_DSM_COG_30_S01_00_W001_00_DEM"
	)

	address := serve(t, map[string][]byte{
		"/" + list: []byte(north + "\n" + south + "\n"),
		"/" + north + "/" + north + ".tif": testTIFF(t, func(row, col int) float32 {
			switch {
			case row == 0 && col == 0: // the edge, of the cell south of it
				return 1000
			case row == testSide-1 && col == testSide-1:
				return 30.49 // 100.03 ft
			}

			return -3
		}),
		"/" + south + "/" + south + ".tif": testTIFF(t, func(int, int) float32 { return 30.4 }),
	})
	out := t.TempDir()

	err := run(t.Context(), address, out)
	if err != nil {
		t.Fatal(err)
	}

	ground := terrain.Ground{}

	for _, corner := range terrain.Corners() {
		data, err := os.ReadFile(filepath.Join(out, corner.Name()))
		if err != nil {
			t.Fatal(err)
		}

		_, ground[corner], err = terrain.Decode(data)
		if err != nil {
			t.Fatal(err)
		}
	}

	for _, one := range []struct {
		lat, lon float64
		want     int
	}{
		{50.99, 7.01, 3300},
		{50.01, 7.99, 200},
		{50.5, 7.5, 0},
		{51.01, 7.01, 0},
		{-0.01, -0.01, 100},
		{-0.99, -0.99, 100},
		{0.01, 0.01, 0},
		{-1.01, -0.5, 0},
	} {
		if got := ground.Highest(one.lat, one.lon, 0, nil); got != one.want {
			t.Errorf("%v %v: %d ft, want %d", one.lat, one.lon, got, one.want)
		}
	}
}

// What isn't as the data is no ground, not even the sea.
func TestRunFails(t *testing.T) {
	t.Parallel()

	const name = "Copernicus_DSM_COG_30_N50_00_E007_00_DEM"

	for text, one := range map[string]struct {
		list string
		tiff []byte
		want error
	}{
		"nothing":   {list: "", tiff: nil, want: errNone},
		"no name":   {list: "N50E007", tiff: nil, want: errName},
		"no number": {name, testTIFF(t, func(int, int) float32 { return float32(math.NaN()) }), errHeight},
		"too high":  {name, testTIFF(t, func(int, int) float32 { return 9999 }), errHeight},
		"no TIFF":   {name, []byte("<html></html>"), errTIFF},
		"no tags":   {name, []byte("II*\x00\xff\x00\x00\x00"), errTIFF},
	} {
		address := serve(t, map[string][]byte{
			"/" + list: []byte(one.list), "/" + name + "/" + name + ".tif": one.tiff,
		})

		err := run(t.Context(), address, t.TempDir())
		if !errors.Is(err, one.want) {
			t.Errorf("%s: %v, want %v", text, err, one.want)
		}
	}
}

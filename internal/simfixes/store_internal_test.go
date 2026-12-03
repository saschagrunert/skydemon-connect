package simfixes

import (
	"bytes"
	"fmt"
	"path/filepath"
	"slices"
	"testing"

	"github.com/saschagrunert/skydemon-connect/internal/testutil"
)

// testVORs are n VORs in a row.
func testVORs(t *testing.T, n int) []Fix {
	t.Helper()

	out := make([]Fix, n)

	for i := range out {
		f, ok := New(VOR, fmt.Sprintf("V%d", i), "XX", 50, 7+0.001*float64(i))
		if !ok {
			t.Fatal("no fix")
		}

		out[i] = f
	}

	return out
}

// A whole list of the sim's that came while the files were read stays,
// also where the file kept a longer one.
func TestReadFilesKeepsSimsList(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()

	err := writeFixes(filepath.Join(dir, fileName(VOR)), testVORs(t, 1001))
	if err != nil {
		t.Fatal(err)
	}

	s := NewStore(dir, testutil.Log(t))
	s.indexes[VOR], s.whole[VOR] = NewIndex(testVORs(t, 1000)), true

	s.readFiles()

	if s.indexes[VOR].Len() != 1000 {
		t.Errorf("%d VORs, want the sim's", s.indexes[VOR].Len())
	}
}

// Near the poles, and for a radius that wraps, every longitude is looked
// in; elsewhere one range, or two across 180°.
func TestLonRanges(t *testing.T) {
	t.Parallel()

	all := [][2]float64{{-halfCircle, halfCircle}}

	for _, tc := range []struct {
		lat, lon, dLat float64
		want           [][2]float64
	}{
		{90, 0, 0.01, all},
		{89.999, 100, 0.01, all},
		{60, 10, 1, [][2]float64{{8, 12}}},
		{60, 179, 1, [][2]float64{{177, 180}, {-180, -179}}},
		{60, -179, 1, [][2]float64{{-180, -177}, {179, 180}}},
	} {
		got := lonRanges(tc.lat, tc.lon, tc.dLat)
		near := len(got) == len(tc.want) && !slices.ContainsFunc(got, func(r [2]float64) bool {
			i := slices.Index(got, r)

			return abs(r[0]-tc.want[i][0]) > 0.1 || abs(r[1]-tc.want[i][1]) > 0.1
		})

		if !near {
			t.Errorf("%v %v %v: %v, want %v", tc.lat, tc.lon, tc.dLat, got, tc.want)
		}
	}
}

// abs is |v|.
func abs(v float64) float64 { return max(v, -v) }

// A file is written and read up to the limit, so is a store's.
func TestLimit(t *testing.T) {
	t.Parallel()

	var b bytes.Buffer

	err := write(&b, testVORs(t, 3), 2)
	if err != nil {
		t.Fatal(err)
	}

	got, err := Read(bytes.NewReader(b.Bytes()), VOR)
	if err != nil || len(got) != 2 {
		t.Errorf("written: %d, %v", len(got), err)
	}

	b.Reset()

	err = Write(&b, testVORs(t, 3))
	if err != nil {
		t.Fatal(err)
	}

	got, err = read(bytes.NewReader(b.Bytes()), VOR, 2)
	if err != nil || len(got) != 2 {
		t.Errorf("read: %d, %v", len(got), err)
	}

	dir := t.TempDir()

	err = writeFixes(filepath.Join(dir, fileName(VOR)), testVORs(t, 3))
	if err != nil {
		t.Fatal(err)
	}

	s := NewStore(dir, testutil.Log(t))
	s.limit = 2

	lists, _, _ := s.Lists()
	if lists[VOR].Len() != 2 {
		t.Errorf("kept: %d", lists[VOR].Len())
	}
}

package peaks_test

import (
	"os"
	"path/filepath"
	"reflect"
	"slices"
	"strings"
	"testing"

	"github.com/saschagrunert/skydemon-connect/internal/peaks"
	"github.com/saschagrunert/skydemon-connect/internal/terrain"
)

func central() terrain.Corner { return terrain.Corner{Lat: 40, Lon: 0} }

func TestThereAndBack(t *testing.T) {
	t.Parallel()

	all := []peaks.Peak{
		{Name: "Made-up Peak", Lat: 46.5, Lon: 10.25, Ft: 10866, IsPass: false, Names: 1},
		{Name: "Erfundener Pass", Lat: 46.25, Lon: 10, Ft: 7000, IsPass: true, Names: 20},
	}

	data, err := peaks.Encode(central(), all)
	if err != nil {
		t.Fatal(err)
	}

	corner, got, err := peaks.Decode(data)
	if err != nil || corner != central() || !reflect.DeepEqual(got, all) {
		t.Errorf("%v: %+v, %v", corner, got, err)
	}

	_, _, err = peaks.Decode(data[:len(data)/2])
	if err == nil {
		t.Error("read half a file")
	}
}

// What can't be in a file is refused, not drawn.
func TestDecodeValues(t *testing.T) {
	t.Parallel()

	for name, one := range map[string]peaks.Peak{
		"south of it":    {Name: "A", Lat: 39.9, Lon: 10, Ft: 1000, IsPass: false, Names: 0},
		"east of it":     {Name: "A", Lat: 50, Lon: 20.1, Ft: 1000, IsPass: false, Names: 0},
		"below all":      {Name: "A", Lat: 50, Lon: 10, Ft: -1, IsPass: false, Names: 0},
		"above Everest":  {Name: "A", Lat: 50, Lon: 10, Ft: 30001, IsPass: true, Names: 0},
		"names too many": {Name: "A", Lat: 50, Lon: 10, Ft: 1000, IsPass: true, Names: 21},
	} {
		data, err := peaks.Encode(central(), []peaks.Peak{one})
		if err != nil {
			t.Fatal(err)
		}

		_, _, err = peaks.Decode(data)
		if err == nil {
			t.Errorf("%s: read", name)
		}
	}
}

// The page's files are all there, and can be read.
func TestFiles(t *testing.T) {
	t.Parallel()

	for _, corner := range terrain.Corners() {
		data, err := os.ReadFile(filepath.Join("..", "..", "web", "peaks", corner.Name()))
		if err != nil {
			t.Fatal(err)
		}

		got, all, err := peaks.Decode(data)
		if err != nil || got != corner {
			t.Errorf("%s: of %s, %v", corner.Name(), got.Name(), err)
		}

		if slices.ContainsFunc(all, func(one peaks.Peak) bool {
			return strings.TrimSpace(one.Name) == ""
		}) {
			t.Errorf("%s has one without a name", corner.Name())
		}

		if corner == central() && !slices.ContainsFunc(all, func(one peaks.Peak) bool {
			return one.Name == "Vermunt Pass" && one.IsPass && one.Ft == 9173 && one.Names == 2
		}) {
			t.Errorf("no Vermunt Pass among %d", len(all))
		}
	}
}

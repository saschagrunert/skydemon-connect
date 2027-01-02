package main

import (
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/saschagrunert/skydemon-connect/internal/airspace"
	"github.com/saschagrunert/skydemon-connect/internal/enough"
	"github.com/saschagrunert/skydemon-connect/internal/terrain"
)

// Limits as openAIP has them: 1,500 ft above the sea, flight level 100, 300 m
// above the ground, and the ground.
const (
	sea1500 = `{"value": 1500, "unit": 1, "referenceDatum": 1}`
	fl100   = `{"value": 100, "unit": 6, "referenceDatum": 2}`
	up300m  = `{"value": 300, "unit": 0, "referenceDatum": 0}`
	ground  = `{"value": 0, "unit": 1, "referenceDatum": 0}`
	square  = `[[[7,50],[8,50],[8,51],[7,51],[7,50]]]`
)

// made is an airspace as openAIP has it.
func made(name string, kind, class int, lower, upper, outline string) string {
	return fmt.Sprintf(`{"name": %q, "type": %d, "icaoClass": %d, "lowerLimit": %s,
		"upperLimit": %s, "country": ["DE"],
		"geometry": {"type": "Polygon", "coordinates": %s}}`,
		name, kind, class, lower, upper, outline)
}

// generated is what run writes for the tile of Central Europe of items, and
// what it tells.
func generated(t *testing.T, items ...string) (*airspace.Tile, string) {
	t.Helper()

	dir := t.TempDir()
	from, out := filepath.Join(dir, "airspaces.json"), filepath.Join(dir, "out")

	if len(items) > 0 {
		err := os.WriteFile(from, []byte(
			`{"fetched": "2027-01-01", "items": [`+strings.Join(items, ",")+`]}`), 0o600)
		if err != nil {
			t.Fatal(err)
		}
	}

	told, err := run(from, out, nil)
	if err != nil {
		t.Fatal(err)
	}

	for _, corner := range terrain.Corners() {
		_, err = os.Stat(filepath.Join(out, corner.Name()))
		if err != nil {
			t.Error(err)
		}
	}

	data, err := os.ReadFile(filepath.Join(out, "N40E000.gz"))
	if err != nil {
		t.Fatal(err)
	}

	_, tile, err := airspace.Decode(data)
	if err != nil {
		t.Fatal(err)
	}

	return tile, told
}

func TestRun(t *testing.T) {
	t.Parallel()

	tile, told := generated(t,
		made("CTR GEILENKIRCHEN", 4, 3, ground, sea1500, square),
		made("TMA DÜSSELDORF/KÖLN-BONN E", 7, 2, sea1500, fl100, square),
		made("ED-R 116", 1, 8, up300m, fl100, square),
		made("EBBR TMZ", 5, 8, ground, fl100, square),
		made("RMZ", 6, 8, ground, fl100, square),
		made("PARA EAST", 2, 8, ground, fl100, square),
		made("TRA 1", 8, 8, ground, fl100, square),
		made("KEEP OUT", 3, 8, ground, fl100, square),
		// Not what a flight by VFR asks for, or so high.
		made("LANGEN", 10, 2, ground, fl100, square),
		made("TMA E", 7, 4, ground, fl100, square),
		made("GLIDERS", 21, 8, ground, fl100, square),
		made("US CTR", 4, 4, ground, fl100, square),
		made("UPPER", 26, 2, `{"value": 245, "unit": 6, "referenceDatum": 2}`,
			`{"value": 660, "unit": 6, "referenceDatum": 2}`, square),
		strings.Replace(made("OVER", 1, 8, ground, fl100, square), "{",
			`{"activeUntil": "2026-12-30T10:00:00Z",`, 1),
		strings.Replace(made("ED-R 9", 1, 8, ground, fl100, square), "{", `{"byNotam": true,`, 1),
		// Damaged.
		made("NO SIDES", 1, 8, ground, fl100, `[[[7,50],[8,50],[7,50]]]`),
		made("NOWHERE", 1, 8, ground, fl100, `[]`),
		made("TOO FAR NORTH", 1, 8, ground, fl100, `[[[7,50],[8,50],[8,91],[7,50]]]`),
		made("IN MILES", 1, 8, ground, `{"value": 1, "unit": 3, "referenceDatum": 1}`, square),
		made("NO TOP", 1, 8, ground, `null`, square),
	)

	var all strings.Builder

	for i := range tile.Spaces {
		one := &tile.Spaces[i]
		fmt.Fprintf(&all, "%s %q %c%d-%c%d\n",
			one.Kind, one.Name, one.Lower.Of, one.Lower.Ft, one.Upper.Of, one.Upper.Ft)
	}

	want := `CTR "Geilenkirchen" G0-M1500
C "Düsseldorf/Köln-Bonn E" M1500-F10000
R "ED-R 116" G984-F10000
TMZ "EBBR" G0-F10000
RMZ "RMZ" G0-F10000
Q "PARA EAST" G0-F10000
TRA "1" G0-F10000
P "KEEP OUT" G0-F10000
R "ED-R 9 (by NOTAM)" G0-F10000
`
	if got := all.String(); got != want {
		t.Errorf("got\n%s\nwant\n%s", got, want)
	}

	if want := "9 of openAIP's 20 airspaces of 2027-01-01, 5 damaged"; !strings.Contains(
		told,
		want,
	) {
		t.Errorf("%q, want %q", told, want)
	}
}

// Without openAIP's file all tiles are there, and know of nothing.
func TestRunWithout(t *testing.T) {
	t.Parallel()

	tile, told := generated(t)
	if len(tile.Spaces) > 0 || tile.Knows(50, 8) || !strings.Contains(told, "no airspace") {
		t.Errorf("%v, %q", tile, told)
	}
}

// One of which hardly any is as it was is none to publish.
func TestRunDamaged(t *testing.T) {
	t.Parallel()

	for name, text := range map[string]string{
		"no JSON":         "nothing",
		"none":            `{"fetched": "2027-01-01", "items": []}`,
		"another name":    `{"fetched": "2027-01-01", "items": [{"kind": 1}]}`,
		"no limits there": `{"fetched": "2027-01-01", "items": [{"type": 1, "icaoClass": 8}]}`,
	} {
		from := filepath.Join(t.TempDir(), "airspaces.json")

		err := os.WriteFile(from, []byte(text), 0o600)
		if err != nil {
			t.Fatal(err)
		}

		_, err = run(from, t.TempDir(), nil)
		if err == nil {
			t.Errorf("%s: made", name)
		}
	}
}

// Far fewer of a kind than there were are as good as damaged: each kind has a least,
// and without a file none is asked for.
func TestRunTooFew(t *testing.T) {
	t.Parallel()

	from, out := filepath.Join(t.TempDir(), "airspaces.json"), filepath.Join(t.TempDir(), "out")

	_, err := run(from, out, least())
	if err != nil {
		t.Error(err)
	}

	err = os.WriteFile(from, []byte(`{"fetched": "2027-01-01", "items": [`+
		made("ED-R 1", 1, 8, ground, fl100, square)+`]}`), 0o600)
	if err != nil {
		t.Fatal(err)
	}

	_, err = run(from, out, map[string]int{"R": 1, named: 1})
	if err != nil {
		t.Error(err)
	}

	_, err = run(from, out, map[string]int{"R": 1, named: 1, "CTR": 2})
	if !errors.Is(err, enough.ErrTooFew) || !strings.Contains(err.Error(), ": 0 CTR, not 2") {
		t.Errorf("%v", err)
	}

	for kind := range countsOf(nil) {
		if least()[kind] < 1 {
			t.Errorf("no least for %s", kind)
		}
	}
}

// A hole is outside, and what is between two isn't.
func TestJoined(t *testing.T) {
	t.Parallel()

	box := func(south, north, west, east float64) [][2]float64 {
		return [][2]float64{
			{west, south},
			{east, south},
			{east, north},
			{west, north},
			{west, south},
		}
	}

	ring, err := joined([][][2]float64{
		box(50, 54, 7, 11), box(51, 52, 8, 9), box(52.5, 53, 8, 9), {{8, 53}, {8, 53}},
	})
	if err != nil {
		t.Fatal(err)
	}

	for _, tc := range []struct {
		lat, lon float64
		want     bool
	}{
		{50.5, 7.4, true},
		{50.5, 8.5, true},
		{51.5, 8.5, false},
		{52.2, 8.5, true},
		{52.7, 8.5, false},
		{53.5, 8.5, true},
		{51.5, 10, true},
		{51.5, 12, false},
	} {
		if got := ring.Has(tc.lat*airspace.Unit, tc.lon*airspace.Unit); got != tc.want {
			t.Errorf("%v, %v: %v", tc.lat, tc.lon, got)
		}
	}
}

// An outline keeps its corners, loses what is between them, and goes on beyond
// 180°.
func TestOutlineOf(t *testing.T) {
	t.Parallel()

	got, err := outlineOf([][2]float64{
		{179, 0},
		{179.5, 0.0001},
		{-179, 0},
		{-179, 1},
		{-179, 1},
		{179, 1},
		{179, 0},
	})
	if err != nil {
		t.Fatal(err)
	}

	corners := map[airspace.Point]bool{}
	for _, p := range got {
		corners[airspace.Point{Lat: p.Lat / airspace.Unit, Lon: p.Lon / airspace.Unit}] = true
	}

	for _, want := range []airspace.Point{{Lat: 0, Lon: 179}, {Lat: 0, Lon: 181}, {Lat: 1, Lon: 181}, {Lat: 1, Lon: 179}} {
		if !corners[want] {
			t.Errorf("no %v in %v", want, got)
		}
	}

	if len(got) != 4 {
		t.Errorf("%d corners: %v", len(got), got)
	}
}

package main

import (
	"bytes"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/saschagrunert/skydemon-connect/internal/terrain"
)

const web = "../../../web/terrain"

// set is a data set as the DFS's, with the parts after enough others on an
// island in the North Sea.
func set(parts ...string) string {
	var out strings.Builder

	out.WriteString(`<?xml version="1.0" encoding="UTF-8"?>
<message:AIXMBasicMessage xmlns:aixm="http://www.aixm.aero/schema/5.1.1"
	xmlns:gml="http://www.opengis.net/gml/3.2" xmlns:message="http://www.aixm.aero/schema/5.1.1/message">`)

	for i := range fewest {
		parts = append(parts, part(fmt.Sprintf("54.18 %f", 7.8+float64(i)/1000), "FT", "400.5"))
	}

	for _, one := range parts {
		out.WriteString(one)
	}

	out.WriteString(`</message:AIXMBasicMessage>`)

	return out.String()
}

// part is an obstacle of it.
func part(pos, unit, top string) string {
	return fmt.Sprintf(`<aixm:VerticalStructurePart>
	<aixm:verticalExtent uom="FT">328.1</aixm:verticalExtent>
	<aixm:horizontalProjection_location>
		<aixm:ElevatedPoint srsName="urn:ogc:def:crs:EPSG::4326">
			<gml:pos>%s</gml:pos>
			<aixm:elevation uom="%s">%s</aixm:elevation>
		</aixm:ElevatedPoint>
	</aixm:horizontalProjection_location>
</aixm:VerticalStructurePart>`, pos, unit, top)
}

// written is a file with the text.
func written(t *testing.T, text string) string {
	t.Helper()

	name := filepath.Join(t.TempDir(), "obstacles.xml")

	err := os.WriteFile(name, []byte(text), 0o600)
	if err != nil {
		t.Fatal(err)
	}

	return name
}

func TestRun(t *testing.T) {
	t.Parallel()

	out := t.TempDir()
	from := written(t, set(part("50.505 7.205", "FT", "1629.0"), part("50.605 7.205", "M", "1000")))

	said, err := run(web, out, []string{from})
	if err != nil || !strings.Contains(said, " 102 obstacles ") {
		t.Fatalf("%s, %v", said, err)
	}

	ground := terrain.Ground{}

	for _, corner := range terrain.Corners() {
		was, errWas := os.ReadFile(filepath.Join(web, corner.Name()))
		got, errGot := os.ReadFile(filepath.Join(out, corner.Name()))

		err = errors.Join(errWas, errGot)
		if err != nil {
			t.Fatal(err)
		}

		if (corner == terrain.Corner{Lat: 40, Lon: 0}) {
			_, ground[corner], err = terrain.Decode(got)
			if err != nil {
				t.Fatal(err)
			}
		} else if !bytes.Equal(was, got) {
			t.Errorf("%s has changed", corner.Name())
		}
	}

	for want, place := range map[int][2]float64{
		1700: {50.505, 7.205}, 3300: {50.605, 7.205}, 500: {54.18, 7.85}, 0: {50.555, 7.205},
	} {
		if got := ground.Obstacle(place[0], place[1], 0); got != want {
			t.Errorf("%v: %d ft, want %d", place, got, want)
		}
	}
}

// Without the data, as where nobody fetched it, the ground stays as it is.
func TestRunWithout(t *testing.T) {
	t.Parallel()

	out := t.TempDir()

	_, err := run(web, out, nil)
	if err != nil {
		t.Fatal(err)
	}

	for _, corner := range terrain.Corners() {
		was, errWas := os.ReadFile(filepath.Join(web, corner.Name()))
		got, errGot := os.ReadFile(filepath.Join(out, corner.Name()))

		err = errors.Join(errWas, errGot)
		if err != nil || !bytes.Equal(was, got) {
			t.Errorf("%s has changed: %v", corner.Name(), err)
		}
	}
}

func TestReadSetWrong(t *testing.T) {
	t.Parallel()

	for name, tc := range map[string]struct {
		text string
		want error
	}{
		"few":           {"<a></a>", errFew},
		"no position":   {set(part("", "FT", "100")), errPlace},
		"half of one":   {set(part("50.5", "FT", "100")), errPlace},
		"swapped ones":  {set(part("107.2 50.5", "FT", "100")), errPlace},
		"no elevation":  {set(part("50.5 7.2", "FT", "")), errTop},
		"no number":     {set(part("50.5 7.2", "FT", "NaN")), errTop},
		"too high":      {set(part("50.5 7.2", "M", "29000")), errTop},
		"another unit":  {set(part("50.5 7.2", "FL", "100")), errTop},
		"not yet whole": {set()[:4000], nil},
	} {
		_, err := readSet(written(t, tc.text))
		if err == nil || tc.want != nil && !errors.Is(err, tc.want) {
			t.Errorf("%s: %v, want %v", name, err, tc.want)
		}
	}
}

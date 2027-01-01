package main

import (
	"errors"
	"io/fs"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
)

// testPoint is one of openAIP's reporting points, for the airports of the IDs.
func testPoint(name, position string, airports ...string) string {
	ids := ""
	if len(airports) > 0 {
		ids = `"` + strings.Join(airports, `","`) + `"`
	}

	return `{"_id":"` + name + position + `","name":"` + name + `","airports":[` + ids + `],` +
		`"geometry":{"type":"Point","coordinates":[` + position + `]}}`
}

// testAirports are openAIP's, as made up as all here.
const testAirports = `{"_id":"a","name":"Field","icaoCode":"EDXA"},` +
	`{"_id":"b","name":"Other","icaoCode":"EDXB"},` +
	`{"_id":"l","name":"Local","altIdentifier":"X1"},{"_id":"n","name":"No Code"}`

// openaipFolder is a folder as fetchopenaip fills it, of the items, those of the
// FIS with a comma between them.
func openaipFolder(t *testing.T, points, airports string, sectors ...string) string {
	t.Helper()

	return testFolder(t, `{"fetched":"2026-06-20","items":[`, `]}`,
		map[string]string{
			"reporting-points.json": points, "airports.json": airports,
			"fis.json": strings.Join(sectors, ","),
		})
}

// testFolder is a folder with the files, each between before and behind.
func testFolder(t *testing.T, before, behind string, files map[string]string) string {
	t.Helper()

	dir := t.TempDir()

	for name, text := range files {
		err := os.WriteFile(filepath.Join(dir, name), []byte(before+text+behind), 0o600)
		if err != nil {
			t.Fatal(err)
		}
	}

	return dir
}

// The name, as charts have it, the position and the airfields of a point.
func TestPointsOf(t *testing.T) {
	t.Parallel()

	for name, tc := range map[string]struct{ points, want string }{
		"spelled":            {testPoint("NOVEMBER 1", "7,50", "a"), "N1 EDXA"},
		"a letter":           {testPoint("E", "7,50", "a"), "E EDXA"},
		"in brackets":        {testPoint("ECHO (EDXB)", "7,50"), "E EDXB"},
		"both":               {testPoint("ECHO (EDXB)", "7,50", "a"), "E EDXA"},
		"a place":            {testPoint(" Made\\tUp  Town ", "7,50", "b", "a", "a"), "Made Up Town EDXA EDXB"},
		"a code and a place": {testPoint("XYN1 MADE UP TOWN", "7,50", "a"), "XYN1 EDXA, MADE UP TOWN"},
		"no code but a road": {testPoint("M6 JUNCTION 3", "7,50", "a"), "M6 JUNCTION 3 EDXA"},
		"a local code":       {testPoint("WHISKEY", "7,50", "l"), "W X1"},
		"of no code":         {testPoint("WHISKEY", "7,50", "n", "gone"), "W"},
		"a bracket not one":  {testPoint("LAKE (NORTH)", "7,50", "a"), "LAKE (NORTH) EDXA"},
		"nor of letters":     {testPoint("ECHO (NORTH)", "7,50"), "ECHO (NORTH)"},
		"two beside another": {
			testPoint("SIERRA", "7,50", "b") + "," + testPoint("S", "7.001,50.001", "a", "b"),
			"S EDXA EDXB",
		},
		"two of one name": {
			testPoint("SIERRA", "7,50", "b") + "," + testPoint("S", "7.01,50", "a"),
			"S EDXB,S EDXA",
		},
	} {
		theirs, err := openaipOf(openaipFolder(t, tc.points, testAirports))
		if err != nil {
			t.Errorf("%s: %v", name, err)

			continue
		}

		got, left := theirs.Points, theirs.Left

		said := make([]string, 0, len(got))
		for i := range got {
			said = append(said, strings.Trim(
				got[i].code+" "+got[i].runways+", "+got[i].name, ", "))
		}

		if strings.Join(said, ",") != tc.want || got[0].lat != 50 || got[0].lon != 7 ||
			left != strings.Count(tc.points, "_id")-len(got) {
			t.Errorf("%s: %q, %d left out, want %q", name, said, left, tc.want)
		}
	}
}

// Without the folder there are no points, but half of it, or nothing that can
// be kept, is an error.
func TestPointsOfErrors(t *testing.T) {
	t.Parallel()

	got, err := openaipOf(filepath.Join(t.TempDir(), "none"))
	if err != nil || len(got.Points) != 0 || got.Left != 0 {
		t.Errorf("without a folder: %v, %v", got, err)
	}

	without := func(name string) string {
		half := openaipFolder(t, testPoint("ECHO", "7,50"), testAirports)

		err := os.Remove(filepath.Join(half, name))
		if err != nil {
			t.Fatal(err)
		}

		return half
	}

	for name, tc := range map[string]struct {
		folder string
		want   error
	}{
		"no airports": {without("airports.json"), fs.ErrNotExist},
		"no FIS":      {without("fis.json"), fs.ErrNotExist},
		"nothing": {openaipFolder(t, strings.Join(slices.Concat([]string{
			testPoint("", "7,50"), testPoint("3", "7,50"), testPoint("ECHO", "7"), testPoint("ECHO", "7,95"),
		}), ","), testAirports), errNone},
		"cut": {openaipFolder(t, `{"_id":`, testAirports), nil},
	} {
		_, err := openaipOf(tc.folder)
		if err == nil || tc.want != nil && !errors.Is(err, tc.want) {
			t.Errorf("%s: %v, want %v", name, err, tc.want)
		}
	}
}

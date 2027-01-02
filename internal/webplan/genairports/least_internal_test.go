package main

import (
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/enough"
)

// A source that calls a field otherwise, or has nothing in it any more, is told by
// what there is too little of, and leaves no file.
func TestLeast(t *testing.T) {
	t.Parallel()

	const frequency = `{"value":"118.6","type":14,"publicUse":true}`

	airports := airportsHead + testLine("large_airport", "Field", "50,7", "EDXA", "", "") +
		testLine("small_airport", "Other", "51,7", "", "EDXG", "")
	known := strings.TrimSuffix(testRadio("EDXA", "7,50", frequency), "}") +
		`,"services":{"fuelTypes":[1]},"runways":[{"designator":"18",` +
		`"dimension":{"length":{"value":610}},"declaredDistance":{"tora":{"value":500}}}]}`
	airfields := known + "," + testAirports
	sectors := testSector("PROBE INFORMATION", `{"value":"123.45","primary":true}`)

	for name, tc := range map[string]struct {
		airports, airfields, sectors string
		want                         string
	}{
		"as it was": {airports, airfields, sectors, ""},
		"no ICAO codes": {
			strings.Replace(airports, "icao_code", "code", 1), airfields, sectors,
			"0 airports likely to have METARs, not 1",
		},
		"no large airports": {
			strings.Replace(airports, "large_airport", "small_airport", 1), airfields, sectors,
			"0 airports likely to have METARs, not 1",
		},
		"no elevations": {
			strings.Replace(airports, "elevation_ft", "elevation", 1), airfields, sectors,
			"0 airfields with an elevation, not 1",
		},
		"no codes of openAIP's": {
			airports, strings.ReplaceAll(airfields, "icaoCode", "icao"), sectors,
			"0 airfields with frequencies, not 1; 0 airfields with fuel, not 1; " +
				"0 airfields with less runway declared, not 1; " +
				"0 reporting points with an airfield, not 1",
		},
		"no fuel": {
			airports, strings.Replace(airfields, "fuelTypes", "fuels", 1), sectors,
			"0 airfields with fuel, not 1",
		},
		"nothing declared": {
			airports, strings.Replace(airfields, "declaredDistance", "declared", 1), sectors,
			"0 airfields with less runway declared, not 1",
		},
		"no frequencies": {
			airports,
			strings.Replace(airfields, `"value":"118`, `"mhz":"118`, 1),
			strings.ReplaceAll(sectors, `"value":"123`, `"mhz":"123`),
			"0 airfields with frequencies, not 1; 0 sectors of the FIS, not 1",
		},
	} {
		dir := t.TempDir()
		from := &lists{
			Airports: filepath.Join(dir, "a"), Navaids: filepath.Join(dir, "n"),
			Runways: filepath.Join(dir, "r"), DFS: filepath.Join(dir, "none"),
			Points: putAids(t, openaipFolder(t, testPoint("ECHO", "7,50.1", "a"), tc.airfields,
				tc.sectors), testAid("XYZ", "7.2,50.45", lastVOR)),
		}
		out := filepath.Join(dir, "o")

		err := errors.Join(
			os.WriteFile(from.Airports, []byte(tc.airports), 0o600),
			os.WriteFile(from.Navaids,
				[]byte(navaidsHead+"1,a,XYZ,Test,VOR,113900,50.4,7.2,100,XX\n"), 0o600),
			os.WriteFile(
				from.Runways,
				[]byte(
					runwaysHead+testRunway("EDXA", "2000", "GRS", "0", "18,,,", "36,,,"),
				),
				0o600,
			),
		)
		if err != nil {
			t.Fatal(err)
		}

		ones := map[string]int{}
		for kind := range least() {
			ones[kind] = 1
		}

		_, err = run(from, out, time.Now(), ones)
		if tc.want == "" && err != nil || tc.want != "" &&
			(!errors.Is(err, enough.ErrTooFew) || !strings.Contains(err.Error(), tc.want)) {
			t.Errorf("%s: %v, want %q", name, err, tc.want)
		}

		_, err = os.Stat(out)
		if (err == nil) != (tc.want == "") {
			t.Errorf("%s: a file: %v", name, err)
		}
	}
}

// Each kind counted has a least, and none of it is asked of a source that isn't
// there.
func TestCountsOf(t *testing.T) {
	t.Parallel()

	fixes := []place{{kind: kindFix, code: "QQQQQ"}}

	all := countsOf(nil, nil, fixes, &openaip{Points: []place{{kind: kindReporting}}}, 0)
	for kind, n := range least() {
		if _, has := all[kind]; !has || n < 1 {
			t.Errorf("%s: %d, counted %t", kind, n, has)
		}
	}

	if len(all) != len(least()) {
		t.Errorf("%d counted, %d with a least", len(all), len(least()))
	}

	some := countsOf(nil, nil, nil, &openaip{}, 0)
	for _, kind := range []string{ofPoints, ofVORs, ofRadios, ofSectors, ofFixes, ofHours} {
		if _, has := some[kind]; has {
			t.Errorf("%s counted", kind)
		}
	}
}

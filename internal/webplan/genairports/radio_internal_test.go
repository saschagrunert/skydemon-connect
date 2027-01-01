package main

import (
	"encoding/json/jsontext"
	"encoding/json/v2"
	"math"
	"strings"
	"testing"
)

// testRadio is one of openAIP's airports, of the frequencies.
func testRadio(code, position, frequencies string) string {
	return `{"_id":"r","icaoCode":"` + code + `","frequencies":[` + frequencies + `],` +
		`"geometry":{"type":"Point","coordinates":[` + position + `]}}`
}

// testSector is one of openAIP's sectors of a FIS, a degree wide.
func testSector(name, frequencies string) string {
	return `{"_id":"s","name":"` + name + `","frequencies":[` + frequencies + `],` +
		`"lowerLimit":{"value":0,"unit":1},"upperLimit":{"value":100,"unit":6},` +
		`"geometry":{"type":"Polygon","coordinates":[[[7,50],[7,50.5],[7,51],[8,51],[8,50],[7,50]]]}}`
}

// An airfield's frequencies, each by what it is for, and one to call it on.
func TestRadioOf(t *testing.T) {
	t.Parallel()

	for name, tc := range map[string]struct{ frequencies, want string }{
		"none": {"", ""},
		"a large one": {
			"14 119.055 first, 9 118.605, 15 126.130, 5 121.9, 0 125.05, 9 121.855, 9 121.655",
			"A126.130 G118.605 G121.855 T119.055",
		},
		"its first":               {"14 118.3, 14 119.4 first", "T119.400"},
		"a tower":                 {"16 122.5, 22 118.4, 14 118.3", "T118.300"},
		"the first is a tower's":  {"0 124.5 first, 14 118.3", "T118.300"},
		"a radio":                 {"8 123.5 first, 16 124.03", "R124.030"},
		"an AFIS":                 {"22 118.405 first", "I118.405"},
		"each other":              {"12 122.8, 4 122.9", "C122.900"},
		"its weather":             {"19 118.025, 12 122.8", "W118.025 U122.800"},
		"its weather in the ATIS": {"19 118.025, 15 128.1", "A128.100"},
		"twice the same":          {"15 128.1, 15 128.10, 14 118.3", "A128.100 T118.300"},
		"not of an airfield":      {"8 123.5, 17 121.5, 1 121.8", ""},
		"of the military":         {"14 257.8 first, 14 118.3, 9 118.5 secret", "T118.300"},
		"no channel":              {"14 118.02 first, 14 118.345, 14 118.3, 9 118.341", "T118.300"},
		"not in MHz":              {"14 118300, 14 999.99", ""},
	} {
		var all []frequency

		for one := range strings.SplitSeq(tc.frequencies, ", ") {
			fields := strings.Fields(one)
			if len(fields) == 0 {
				continue
			}

			got := frequenciesOf([]jsontext.Value{
				jsontext.Value(`{"type":` + fields[0] + `,"value":"` + fields[1] + `"}`),
			})[0]
			got.Primary = strings.HasSuffix(one, "first")
			got.Public = !strings.HasSuffix(one, "secret")
			all = append(all, got)
		}

		if got := radioOf(all); got != tc.want {
			t.Errorf("%s: %q, want %q", name, got, tc.want)
		}
	}
}

// Who answers in a sector, on what, between which limits.
func TestSectorLine(t *testing.T) {
	t.Parallel()

	for name, tc := range map[string]struct{ raw, want string }{
		"its first": {
			testSector("FIS PROBE", `{"value":"123.4","name":"OTHER"},`+
				`{"value":"125.1","name":"PROBE  INFORMATION","primary":true}`),
			"Probe Information	125.100	0	10000",
		},
		"two": {
			testSector("MUSTER", `{"value":"124.15","name":"ÉTÉ-OST INFO NW"},`+
				`{"value":"126.425","name":"ÉTÉ-OST INFO SE"}`),
			"ÉTÉ-OST Info	124.150 126.425	0	10000",
		},
		"only its own name": {
			testSector("FIS PROBE", `"5f1e","secret",{"value":"124.15"}`),
			"FIS Probe	124.150	0	10000",
		},
		"only an ID": {testSector("FIS PROBE", `"5f1e"`), ""},
		"not its":    {testSector("FIS PROBE", `{"value":"324.15","primary":true}`), ""},
		"nowhere":    {`{"name":"FIS PROBE","frequencies":[{"value":"124.15"}]}`, ""},
		"no area": {
			`{"name":"FIS PROBE","frequencies":[{"value":"124.15"}],` +
				`"geometry":{"coordinates":[[[7,50],[7,51],[7,50]]]}}`, "",
		},
		"off the globe": {
			strings.Replace(testSector("FIS PROBE", `{"value":"124.15"}`), "[8,51]", "[8,95]", 1), "",
		},
		"no lower limit": {
			strings.Replace(testSector("FIS PROBE", `{"value":"124.15"}`), "lowerLimit", "lower", 1), "",
		},
		"in an odd unit": {
			strings.Replace(testSector("FIS PROBE", `{"value":"124.15"}`), `"unit":6`, `"unit":9`, 1), "",
		},
		"no channel": {
			testSector("FIS PROBE", `{"value":"135.02","primary":true},{"value":"119.355"}`),
			"FIS Probe	119.355	0	10000",
		},
		"no name":  {testSector("", `{"value":"124.15"}`), ""},
		"a number": {testSector("FIS PROBE", `{"value":124.15}`), "FIS Probe	124.150	0	10000"},
		"with altitudes": {
			strings.Replace(testSector("FIS PROBE", `{"value":"124.15"}`), "[8,51]", "[8,51,0]", 1),
			"FIS Probe	124.150	0	10000",
		},
		"in metres": {
			strings.Replace(testSector("FIS PROBE", `{"value":"124.15"}`), `"value":0,"unit":1`,
				`"value":1000,"unit":0`, 1), "FIS Probe	124.150	3281	10000",
		},
	} {
		var one sector

		err := json.Unmarshal([]byte(tc.raw), &one)
		if err != nil {
			t.Errorf("%s: %v", name, err)

			continue
		}

		got, ok := one.line()
		if ok != (tc.want != "") {
			t.Errorf("%s: %q", name, got)
		}

		const around = "	50.000 7.000,51.000 7.000,51.000 8.000,50.000 8.000"
		if ok && got != "S	"+tc.want+around {
			t.Errorf("%s: %q, want %q", name, got, tc.want)
		}
	}
}

// The holes of a sector go along, and all parts of one of many.
func TestSectorRings(t *testing.T) {
	t.Parallel()

	const (
		outline = `[[7,50],[7,51],[8,51],[7,50]]`
		hole    = `[[7.1,50.6],[7.1,50.8],[7.3,50.8],[7.1,50.6]]`
		text    = "50.000 7.000,51.000 7.000,51.000 8.000"
		inside  = "50.600 7.100,50.800 7.100,50.800 7.300"
	)

	for raw, want := range map[string]string{
		`{"type":"Polygon","coordinates":[` + outline + `,` + hole + `]}`: text + ";" + inside,
		`{"type":"MultiPolygon","coordinates":[[` + outline + `],[` + hole + `]]}`: text + ";" +
			inside,
		`{"type":"MultiPolygon","coordinates":[[[[7,50]],` + hole + `],[` + outline + `]]}`: text,
		`{"type":"Point","coordinates":[7,50]}`:                                             "",
	} {
		var one sector

		err := json.Unmarshal([]byte(`{"geometry":`+raw+`}`), &one)
		if got := strings.Join(one.rings(), ";"); err != nil || got != want {
			t.Errorf("%s: %q, want %q: %v", raw, got, want, err)
		}
	}
}

// Of some airfields of one code the one there has the frequencies.
func TestWithRadio(t *testing.T) {
	t.Parallel()

	airports := make([]openaipItem, 4)

	for i, raw := range []string{
		testRadio("X1", "7.01,50", `{"value":"123.5","type":16,"publicUse":true}`),
		testRadio("X1", "7.001,50", `{"value":"118.3","type":14,"publicUse":true}`),
		testRadio("X1", "7,50", `{"value":"257.8","type":14,"publicUse":true}`),
		testRadio("X1", "107,50", `{"value":"122.8","type":12,"publicUse":true}`),
	} {
		err := json.Unmarshal([]byte(raw), &airports[i])
		if err != nil {
			t.Fatal(err)
		}
	}

	fields := []place{{code: "X1", lat: 50, lon: 7}, {code: "X1", lat: 20, lon: 7}, {code: "X2"}}
	if n := withRadio(fields, airports); n != 1 || fields[0].radio != "T118.300" ||
		fields[1].radio != "" {
		t.Errorf("%d: %+v", n, fields)
	}
}

// A round outline keeps its shape with a few corners, and none is far off it.
func TestThinned(t *testing.T) {
	t.Parallel()

	const corners = 720

	ring := make([][2]float64, 0, corners+1)
	for i := range corners + 1 {
		sin, cos := math.Sincos(2 * math.Pi * float64(i%corners) / corners)
		ring = append(ring, [2]float64{7 + 0.3*sin, 50 + 0.2*cos})
	}

	got := thinned(ring)
	if len(got) < 20 || len(got) > 60 || got[0] != ring[0] || got[len(got)-1] == ring[0] {
		t.Errorf("%d corners, %v to %v", len(got), got[0], got[len(got)-1])
	}

	for _, corner := range ring {
		nearest := math.Inf(1)
		for i := range got {
			nearest = min(nearest, offLineM(corner, got[i], got[(i+1)%len(got)]))
		}

		if nearest > fisAcrossM {
			t.Errorf("%v is %.0f m off", corner, nearest)
		}
	}
}

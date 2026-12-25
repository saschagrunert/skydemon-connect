package simbrief

import (
	"bytes"
	"encoding/json"
	"math"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/saschagrunert/skydemon-connect/internal/flightplan"
	"github.com/saschagrunert/skydemon-connect/internal/position"
	"github.com/saschagrunert/skydemon-connect/internal/route"
)

// isCode reports whether s is of capitals and digits only, at most n.
func isCode(s string, n int) bool {
	return len(s) <= n && strings.Trim(s, "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789") == ""
}

// DecodePlan never panics, and a plan it gives is a route: from the origin
// to the destination, every point on the globe, at a cruise altitude up
// to FL999, its codes, the aircraft's type too, of capitals and digits
// only.
func FuzzDecodeOFP(f *testing.F) {
	files, err := filepath.Glob("testdata/*.json")
	if err != nil {
		f.Fatal(err)
	}

	for _, name := range files {
		b, err := os.ReadFile(name)
		if err != nil {
			f.Fatal(err)
		}

		f.Add(b)
	}

	f.Add(ofpWith(`{"ident":"NVO","type":"vor-dme","pos_lat":"50.82","pos_long":"6.63"}`,
		testDestination, testGeneral, testATC))
	f.Add(ofpWith(`[]`, testDestination, `{"initial_altitude":{}}`, `{"flight_rules":7}`))
	f.Add([]byte(`{"fetch":{"status":"Error: Unknown UserID"}}`))
	f.Add(stepsOFP("6000", "5000", "N0135F060 AAAAA DCT BBBBB/N0135F070 DCT AAAAA/N0135A045",
		"EDKB/0060/BBBBB/0070/AAAAA/0045", "AAAAA T1 0", "BBBBB T1 0", "AAAAA T2 0", "CCCCC T2 0"))
	f.Add([]byte(`[]`))
	f.Add(ofpAlternate(`[` + testAlternate + `]`))

	f.Fuzz(func(t *testing.T, b []byte) {
		p, err := DecodePlan(b)
		if err != nil {
			return
		}

		if len(p.Points) < 2 || p.LevelFt < 1 || p.LevelFt > flightplan.MaxLevelFt ||
			!isCode(p.Origin, maxCode) || !isCode(p.Destination, maxCode) || !isCode(p.ID, maxID) ||
			!isCode(p.AircraftType, maxCode) {
			t.Fatalf("plan %+v", p)
		}

		checkPoints(t, "point", p.Points)

		if a := p.Alternate; a != nil {
			if a.LevelFt < 0 || a.LevelFt > flightplan.MaxLevelFt || p.AlternateErr != nil {
				t.Fatalf("alternate %+v, %v", a, p.AlternateErr)
			}

			checkPoints(t, "alternate", []Point{a.Point})
		}

		checkSteps(t, p)

		if len(p.Read) > maxRead {
			t.Errorf("read %q", p.Read)
		}
	})
}

// checkSteps checks that p's changes of altitude are each to another level
// that there is, from a point after the one before on the way.
func checkSteps(t *testing.T, p *Plan) {
	t.Helper()

	point, levelFt := 0, p.LevelFt

	for _, s := range p.Steps {
		if s.At <= point || s.At >= len(p.Points)-1 || s.LevelFt == levelFt || s.LevelFt < 1 ||
			s.LevelFt > flightplan.MaxLevelFt {
			t.Fatalf("steps %+v of %d points from %d ft", p.Steps, len(p.Points), p.LevelFt)
		}

		point, levelFt = s.At, s.LevelFt
	}

	if p.StepsErr != nil && len(p.Steps) > 0 {
		t.Errorf("steps %+v and %v", p.Steps, p.StepsErr)
	}

	routes, _, err := flightplan.ParseRoutes(bytes.NewReader(FlightPlan(p, nil)), nil)
	if err != nil || len(routes) != 1 {
		t.Errorf("file: %d routes, %v", len(routes), err)
	}
}

// checkPoints checks that points, what, are on the globe, of a code of
// capitals and digits only and a known type.
func checkPoints(t *testing.T, what string, points []Point) {
	t.Helper()

	for i, pt := range points {
		known := pt.Type == route.TypeAerodrome || pt.Type == route.TypeRadioAid ||
			pt.Type == route.TypeUnknown
		if !position.ValidLatLon(pt.Lat, pt.Lon) ||
			!isCode(pt.Ident, maxCode) || !known {
			t.Errorf("%s %d: %+v", what, i, pt)
		}
	}
}

// The values SimBrief gives as numbers or strings, or {} for none, never
// fail the JSON: a number is finite, and the fixes an array, one fix, or
// none.
func FuzzUnmarshalJSON(f *testing.F) {
	for _, seed := range []string{
		`"51.4239"`, `51.4239`, `{}`, `""`, `null`, `"NaN"`, `"1e999"`, `"EDDK"`, `true`,
		`[{"ident":"NVO","pos_lat":"50.82","pos_long":"6.63"}]`,
		`{"ident":"NVO","pos_lat":"50.82","pos_long":"6.63"}`,
		`[{"ident":{}}]`,
	} {
		f.Add([]byte(seed))
	}

	f.Fuzz(func(t *testing.T, b []byte) {
		if !json.Valid(b) {
			return
		}

		var n number

		err := n.UnmarshalJSON(b)
		if err != nil || n.ok && (math.IsNaN(n.v) || math.IsInf(n.v, 0)) {
			t.Errorf("number %+v, %v", n, err)
		}

		var s text

		err = s.UnmarshalJSON(b)
		if err != nil {
			t.Errorf("text: %v", err)
		}

		var fx fixes

		err = fx.UnmarshalJSON(b)
		if err == nil {
			return
		}

		// Only an array or a fix that isn't JSON's of a fix fails.
		if c := strings.TrimSpace(string(b)); c == "" || c[0] != '[' && c[0] != '{' {
			t.Errorf("fixes of %q: %v", b, err)
		}
	})
}

// A user of any line is of ASCII letters, digits, dots, dashes and
// underscores, at most maxUser of them, a pilot ID of digits only, and
// reads again as itself, or the line is an error.
func FuzzParseUser(f *testing.F) {
	for _, seed := range []string{
		"123456", " pilot_1 ", "a.b-c", "", "Zürich", "1 2", strings.Repeat("9", maxUser+1),
	} {
		f.Add(seed)
	}

	f.Fuzz(func(t *testing.T, line string) {
		u, err := ParseUser(line)
		if err != nil {
			return
		}

		again, err := ParseUser(u.value)
		if err != nil || again != u || u.value == "" || len(u.value) > maxUser ||
			strings.ContainsFunc(u.value, notInUser) ||
			u.id != (strings.Trim(u.value, "0123456789") == "") {
			t.Errorf("%q: %+v, again %+v %v", line, u, again, err)
		}
	})
}

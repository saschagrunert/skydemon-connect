package simbrief

import (
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

// readFixture reads a synthetic answer of testdata.
func readFixture(t *testing.T, name string) []byte {
	t.Helper()

	b, err := os.ReadFile(filepath.Join("testdata", name))
	if err != nil {
		t.Fatal(err)
	}

	return b
}

// identsOf are the points' idents and types, e.g. "EDKB:Aerodrome".
func identsOf(points []Point) string {
	out := make([]string, 0, len(points))
	for _, p := range points {
		out = append(out, p.Ident+":"+p.Type)
	}

	return strings.Join(out, " > ")
}

// The OFP's route runs from the origin by the navlog's fixes to the
// destination, the last fix: the top of climb and of descent and a fix
// twice in a row left out, numbers as strings, empty values {}.
func TestDecodeOFP(t *testing.T) {
	t.Parallel()

	p, err := decodeOFP(readFixture(t, "ofp.json"))
	if err != nil {
		t.Fatal(err)
	}

	want := "EDDK:Aerodrome > 5033N00710E:Unknown > NVO:RadioAid > EDLN:Aerodrome"
	if got := identsOf(p.Points); got != want {
		t.Errorf("points %s, want %s", got, want)
	}

	if p.ID != "100001" || p.Origin != "EDDK" || p.Destination != "EDLN" || p.LevelFt != 3500 ||
		!p.VFR || p.Registration != "D-EXXX" {
		t.Errorf("plan %+v", p)
	}

	if last := p.Points[len(p.Points)-1]; last.Lat != 51.230361 || last.Lon != 6.5045 {
		t.Errorf("destination %+v", last)
	}
}

// ofpWith is a small OFP of the fixes, the destination, the general and
// the atc sections given as JSON.
func ofpWith(fixes, destination, general, atc string) []byte {
	return []byte(`{"fetch":{"status":"Success"},"params":{"request_id":"1"},` +
		`"origin":{"icao_code":"EDKB","pos_lat":50.8659,"pos_long":7.1427},` +
		`"destination":` + destination + `,"general":` + general + `,"atc":` + atc +
		`,"aircraft":{"reg":{}},"navlog":{"fix":` + fixes + `}}`)
}

const (
	testDestination = `{"icao_code":"EDLN","pos_lat":"51.2304","pos_long":"6.5045"}`
	testGeneral     = `{"initial_altitude":"5000"}`
	testATC         = `{"flight_rules":"I"}`
)

// A fix of a SID or STAR is one marked "1", also with spaces: one not
// marked, as in an OFP without is_sid_star, or marked otherwise, is en
// route.
func TestDecodeOFPSIDStarMarks(t *testing.T) {
	t.Parallel()

	fix := func(ident, lat, mark string) string {
		return `{"ident":"` + ident + `","type":"wpt","pos_lat":"` + lat +
			`","pos_long":"7.0","via_airway":"PROC1"` + mark + `}`
	}

	p, err := decodeOFP(ofpWith(`[`+fix("AAAAA", "50.9", "")+`,`+
		fix("BBBBB", "51.0", `,"is_sid_star":"0"`)+`,`+fix("CCCCC", "51.1", `,"is_sid_star":{}`)+
		`,`+fix("DDDDD", "51.15", `,"is_sid_star":" 1 "`)+`,`+
		fix("EEEEE", "51.2", `,"is_sid_star":"1"`)+`]`, testDestination, testGeneral, testATC))
	if err != nil {
		t.Fatal(err)
	}

	want := "EDKB:Aerodrome > AAAAA:Unknown > BBBBB:Unknown > CCCCC:Unknown > " +
		"DDDDD:Unknown > EDLN:Aerodrome"
	if got := identsOf(p.Points); got != want ||
		p.Procedures != (Procedures{STAR: "PROC1", Via: "CCCCC"}) {
		t.Errorf("%s, %+v", got, p.Procedures)
	}
}

func TestDecodeOFPCases(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		name                      string
		fixes, dest, general, atc string
		points                    string
		levelFt                   int
		vfr                       bool
		err                       error
	}{
		// SimBrief's JSON of one element is the element itself.
		{
			"one fix", `{"ident":"NVO","type":"vor-dme","pos_lat":"50.82","pos_long":"6.63"}`,
			testDestination, testGeneral, testATC,
			"EDKB:Aerodrome > NVO:RadioAid > EDLN:Aerodrome", 5000, false, nil,
		},
		{
			"no fixes", `[]`, testDestination, testGeneral, testATC,
			"EDKB:Aerodrome > EDLN:Aerodrome", 5000, false, nil,
		},
		// An empty value is {}.
		{
			"empty navlog", `{}`, testDestination, testGeneral, testATC,
			"EDKB:Aerodrome > EDLN:Aerodrome", 5000, false, nil,
		},
		{
			"numbers", `[{"ident":"X1","type":"ndb","pos_lat":50.9,"pos_long":6.9}]`,
			`{"icao_code":"EDLN","pos_lat":51.2304,"pos_long":6.5045}`,
			`{"initial_altitude":12000}`, testATC,
			"EDKB:Aerodrome > X1:RadioAid > EDLN:Aerodrome", 12000, false, nil,
		},
		// Named only by its name, a position.
		{
			"top of climb by name",
			`[{"ident":"","name":"TOP OF CLIMB","type":"ltlg","pos_lat":"50.9","pos_long":"6.9"},` +
				`{"ident":"N50E006","type":"ltlg","pos_lat":"50.5","pos_long":"6.5"}]`,
			testDestination, testGeneral, testATC,
			"EDKB:Aerodrome > N50E006:Unknown > EDLN:Aerodrome", 5000, false, nil,
		},
		// A SID's fix is a point like any other.
		{
			"SID", `[{"ident":"DK130","type":"wpt","via_airway":"PODI9F","is_sid_star":"1",` +
				`"sid_star_altitude":"+1500","pos_lat":"50.9","pos_long":"7.0"}]`,
			testDestination, testGeneral, testATC,
			"EDKB:Aerodrome > DK130:Unknown > EDLN:Aerodrome", 5000, false, nil,
		},
		// Only a position is the top of climb.
		{
			"waypoint TOC", `[{"ident":"TOC","type":"wpt","pos_lat":"50.9","pos_long":"6.9"}]`,
			testDestination, testGeneral, testATC,
			"EDKB:Aerodrome > TOC:Unknown > EDLN:Aerodrome", 5000, false, nil,
		},
		{
			"VFR", `[]`, testDestination, `{"initial_altitude":"2300"}`,
			`{"flight_rules":"VFR"}`, "EDKB:Aerodrome > EDLN:Aerodrome", 2300, true, nil,
		},
		{
			"no rules", `[]`, testDestination, testGeneral, `{"flight_rules":{}}`,
			"EDKB:Aerodrome > EDLN:Aerodrome", 5000, false, nil,
		},
		// The origin isn't a fix, but is left out should it come.
		{
			"origin a fix", `[{"ident":"EDKB","type":"apt","pos_lat":"50.86","pos_long":"7.14"}]`,
			testDestination, testGeneral, testATC, "EDKB:Aerodrome > EDLN:Aerodrome", 5000, false, nil,
		},
		{
			"VFR by atc", `[]`, testDestination, testGeneral, `{"flight_rules":"V"}`,
			"EDKB:Aerodrome > EDLN:Aerodrome", 5000, true, nil,
		},
		// IFR, then VFR.
		{
			"Y", `[]`, testDestination, testGeneral, `{"flight_rules":"Y"}`,
			"EDKB:Aerodrome > EDLN:Aerodrome", 5000, false, nil,
		},
		{
			"altitude from the fixes",
			`[{"ident":"A","type":"wpt","pos_lat":"50.9","pos_long":"6.9","altitude_feet":"7000"}]`,
			testDestination, `{"initial_altitude":{}}`, testATC,
			"EDKB:Aerodrome > A:Unknown > EDLN:Aerodrome", 7000, false, nil,
		},
		// Back at the origin, also by a fix there.
		{
			"round trip", `[]`, `{"icao_code":"EDKB","pos_lat":50.8659,"pos_long":7.1427}`,
			testGeneral, testATC, "EDKB:Aerodrome > EDKB:Aerodrome", 5000, false, nil,
		},
		{
			"fix at the destination", `[{"ident":"EDLN1","type":"wpt","pos_lat":"51.2304","pos_long":"6.5045"}]`,
			testDestination, testGeneral, testATC, "EDKB:Aerodrome > EDLN:Aerodrome", 5000, false, nil,
		},
		{"no altitude", `[]`, testDestination, `{}`, testATC, "", 0, false, errLevel},
		{
			"altitude too high", `[]`, testDestination, `{"initial_altitude":"100000"}`,
			testATC, "", 0, false, errLevel,
		},
		{
			"latitude out of range", `[{"ident":"A","type":"wpt","pos_lat":"91","pos_long":"6.9"}]`,
			testDestination, testGeneral, testATC, "", 0, false, errPosition,
		},
		{
			"longitude not a number", `[{"ident":"A","type":"wpt","pos_lat":"50","pos_long":"east"}]`,
			testDestination, testGeneral, testATC, "", 0, false, errPosition,
		},
		{
			"position missing", `[{"ident":"A","type":"wpt"}]`,
			testDestination, testGeneral, testATC, "", 0, false, errPosition,
		},
		{
			"NaN", `[{"ident":"A","type":"wpt","pos_lat":"NaN","pos_long":"6"}]`,
			testDestination, testGeneral, testATC, "", 0, false, errPosition,
		},
		{
			"no destination", `[]`, `{"icao_code":"EDLN"}`, testGeneral, testATC,
			"", 0, false, errPosition,
		},
	} {
		p, err := decodeOFP(ofpWith(tc.fixes, tc.dest, tc.general, tc.atc))

		switch {
		case tc.err != nil:
			if !errors.Is(err, tc.err) {
				t.Errorf("%s: %v, want %v", tc.name, err, tc.err)
			}
		case err != nil:
			t.Errorf("%s: %v", tc.name, err)
		case identsOf(p.Points) != tc.points || p.LevelFt != tc.levelFt || p.VFR != tc.vfr:
			t.Errorf("%s: %s at %d ft, VFR %v", tc.name, identsOf(p.Points), p.LevelFt, p.VFR)
		}
	}
}

// A cruise at or above the origin's transition altitude is a flight
// level; without one, a cruise at 18,000 ft or above is.
func TestDecodeOFPFlightLevel(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		transAlt, cruise string
		want             bool
	}{
		{`"5000"`, "5500", true},
		{`"5000"`, "5000", true},
		{`5000`, "4500", false},
		{`{}`, "17000", false},
		{`{}`, "18000", true},
		{`"18000"`, "17000", false},
		{`"18000"`, "18000", true},
		{`"0"`, "35000", true},
	} {
		body := strings.Replace(
			string(ofpWith(`[]`, testDestination, `{"initial_altitude":"`+tc.cruise+`"}`, testATC)),
			`"pos_long":7.1427}`, `"pos_long":7.1427,"trans_alt":`+tc.transAlt+`}`, 1)

		p, err := decodeOFP([]byte(body))
		if err != nil || p.FlightLevel != tc.want {
			t.Errorf("%s ft, transition altitude %s: flight level %v, %v", tc.cruise, tc.transAlt,
				p != nil && p.FlightLevel, err)
		}
	}
}

// SimBrief's refusals, CONFIRMED as these, are told in plain words; any
// other in SimBrief's own, on one line. An answer that isn't an OFP is
// an error too.
func TestDecodeRefusals(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		name string
		body []byte
		err  error
		text string
	}{
		{"unknown user", readFixture(t, "unknown-user.json"), ErrUnknownUser, ""},
		{"no plan", readFixture(t, "no-plan.json"), ErrNoPlan, ""},
		{
			"other", []byte(`{"fetch":{"status":"Error: Something\nelse"}}`), ErrRefused,
			"SimBrief: Something else",
		},
		{"no words", []byte(`{"fetch":{"status":"Error:"}}`), ErrRefused, "SimBrief: no plan"},
		{"not JSON", []byte(`<html>`), errAnswer, ""},
		{"no status", []byte(`{"params":{}}`), errAnswer, ""},
	} {
		_, err := decodeOFP(tc.body)
		if !errors.Is(err, tc.err) || tc.text != "" && err.Error() != tc.text {
			t.Errorf("%s: %v, want %v %q", tc.name, err, tc.err, tc.text)
		}
	}
}

// A navlog of more fixes than a flight has isn't one: no route of
// thousands of points is saved.
func TestDecodeOFPTooLong(t *testing.T) {
	t.Parallel()

	fix := `{"ident":"X1","type":"wpt","pos_lat":"50.9","pos_long":"6.9"},`
	fixes := "[" + strings.TrimSuffix(strings.Repeat(fix, maxFixes+1), ",") + "]"

	_, err := decodeOFP(ofpWith(fixes, testDestination, testGeneral, testATC))
	if !errors.Is(err, errTooLong) || !errors.Is(err, errAnswer) {
		t.Errorf("%d fixes: %v", maxFixes+1, err)
	}

	fixes = "[" + strings.TrimSuffix(strings.Repeat(fix, maxFixes), ",") + "]"

	_, err = decodeOFP(ofpWith(fixes, testDestination, testGeneral, testATC))
	if err != nil {
		t.Errorf("%d fixes: %v", maxFixes, err)
	}
}

func TestToType(t *testing.T) {
	t.Parallel()

	for typ, want := range map[string]string{
		"apt": "Aerodrome", "APT": "Aerodrome", "vor": "RadioAid", "vor-dme": "RadioAid",
		"vordme": "RadioAid", "ndb": "RadioAid", "dme": "RadioAid", "tacan": "RadioAid",
		"wpt": "Unknown", "ltlg": "Unknown", "": "Unknown",
	} {
		if got := toType(typ); got != want {
			t.Errorf("%q: %s, want %s", typ, got, want)
		}
	}
}

func TestNumberAndText(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		in  string
		num number
		txt text
	}{
		{`"51.5"`, number{v: 51.5, ok: true}, "51.5"},
		{`51.5`, number{v: 51.5, ok: true}, "51.5"},
		{`" 7 "`, number{v: 7, ok: true}, " 7 "},
		{`{}`, number{}, ""},
		{`""`, number{}, ""},
		{`null`, number{}, ""},
		{`"Inf"`, number{}, "Inf"},
		{`[1]`, number{}, ""},
	} {
		var (
			n number
			s text
		)

		if n.UnmarshalJSON([]byte(tc.in)) != nil || s.UnmarshalJSON([]byte(tc.in)) != nil ||
			n != tc.num || s != tc.txt {
			t.Errorf("%s: %+v %q, want %+v %q", tc.in, n, s, tc.num, tc.txt)
		}
	}
}

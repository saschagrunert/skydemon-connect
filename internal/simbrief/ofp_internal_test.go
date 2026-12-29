package simbrief

import (
	"bytes"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"
	"time"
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

	p, err := DecodePlan(readFixture(t, "ofp.json"))
	if err != nil {
		t.Fatal(err)
	}

	want := "EDDK:Aerodrome > 5033N00710E:Unknown > NVO:RadioAid > EDLN:Aerodrome"
	if got := identsOf(p.Points); got != want {
		t.Errorf("points %s, want %s", got, want)
	}

	if p.ID != "100001" || p.Origin != "EDDK" || p.Destination != "EDLN" || p.LevelFt != 3500 ||
		!p.VFR || p.Registration != "D-EXXX" || p.AircraftType != "DA40" {
		t.Errorf("plan %+v", p)
	}

	if last := p.Points[len(p.Points)-1]; last.Lat != 51.230361 || last.Lon != 6.5045 {
		t.Errorf("destination %+v", last)
	}
}

// The aircraft's type is icao_code, else icaocode, in capitals, of
// letters and digits only; "" without.
func TestDecodeOFPAircraftType(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct{ aircraft, want string }{
		{`{"icao_code":"C182","icaocode":"BE36"}`, "C182"},
		{`{"icao_code":"c182 "}`, "C182"},
		{`{"icaocode":"BE36"}`, "BE36"},
		{`{"icao_code":{},"icaocode":"BE36"}`, "BE36"},
		{`{"icao_code":"<C-182>"}`, "C182"},
		{`{"reg":"D-EXXA"}`, ""},
		{`{}`, ""},
	} {
		body := bytes.Replace(ofpWith(`[]`, testDestination, testGeneral, testATC),
			[]byte(`"aircraft":{"reg":{}}`), []byte(`"aircraft":`+tc.aircraft), 1)

		p, err := DecodePlan(body)
		if err != nil || p.AircraftType != tc.want {
			t.Errorf("%s: %+v, %v, want %q", tc.aircraft, p, err, tc.want)
		}
	}
}

// A plan made for an airframe the pilot saved in SimBrief has its
// Internal ID, with SimBrief's type and its registration, as SimBrief
// keeps it, without the dash; one of SimBrief's own airframes, one not
// said to be saved, is_custom "1", or of an ID that isn't valid, has
// none.
func TestDecodeOFPAirframeID(t *testing.T) {
	t.Parallel()

	p, err := DecodePlan(readFixture(t, "ofp-airframe.json"))
	if err != nil {
		t.Fatal(err)
	}

	if p.AirframeID != "123456_1582090020" || p.AircraftType != "C182" ||
		p.AirframeType != "C182" || p.Registration != "DEXXX" || p.Pounds {
		t.Errorf("plan %+v", p)
	}

	// SimBrief's type is base_type, else the ICAO type; the ICAO type
	// stays the one for Match.
	for _, tc := range []struct{ aircraft, icao, simbrief string }{
		{`{"icao_code":"C82T","base_type":"C182"}`, "C82T", "C182"},
		{`{"icao_code":"C182","base_type":{}}`, "C182", "C182"},
		{`{"icaocode":"BE36"}`, "BE36", "BE36"},
		{`{"base_type":"c 182"}`, "", "C182"},
		{`{}`, "", ""},
	} {
		body := bytes.Replace(ofpWith(`[]`, testDestination, testGeneral, testATC),
			[]byte(`"aircraft":{"reg":{}}`), []byte(`"aircraft":`+tc.aircraft), 1)

		p, err := DecodePlan(body)
		if err != nil || p.AircraftType != tc.icao || p.AirframeType != tc.simbrief {
			t.Errorf("%s: %+v, %v", tc.aircraft, p, err)
		}
	}

	for _, tc := range []struct{ aircraft, want string }{
		{`{"internal_id":"123456_1582090020","is_custom":"1"}`, "123456_1582090020"},
		{`{"internal_id":" 123456_1582090020 ","is_custom":" 1 "}`, "123456_1582090020"},
		{`{"internal_id":"123456_1582090020"}`, ""},
		{`{"internal_id":"123456_1582090020","is_custom":"true"}`, ""},
		{`{"internal_id":"123456_1582090020","is_custom":"0"}`, ""},
		{`{"internal_id":"1582090020","is_custom":"1"}`, ""},
		{`{"internal_id":"C182","is_custom":"0"}`, ""},
		{`{"internal_id":"123456_15820&type=B738","is_custom":"1"}`, ""},
		{`{"internal_id":{},"is_custom":"1"}`, ""},
		{`{"icao_code":"C182"}`, ""},
	} {
		body := bytes.Replace(ofpWith(`[]`, testDestination, testGeneral, testATC),
			[]byte(`"aircraft":{"reg":{}}`), []byte(`"aircraft":`+tc.aircraft), 1)

		p, err := DecodePlan(body)
		if err != nil || p.AirframeID != tc.want {
			t.Errorf("%s: %+v, %v, want %q", tc.aircraft, p, err, tc.want)
		}
	}

	// Of the OFP's pilot, user_id, where it is digits: another pilot's,
	// e.g. one shared, is none.
	for _, tc := range []struct{ userID, want string }{
		{`"123456"`, "123456_1582090020"},
		{`" 123456 "`, "123456_1582090020"},
		{`"654321"`, ""},
		{`"pilot"`, "123456_1582090020"},
		{`""`, "123456_1582090020"},
		{`{}`, "123456_1582090020"},
	} {
		body := bytes.Replace(ofpWith(`[]`, testDestination, testGeneral, testATC),
			[]byte(`"aircraft":{"reg":{}}`),
			[]byte(`"aircraft":{"internal_id":"123456_1582090020","is_custom":"1"}`), 1)
		body = bytes.Replace(body, []byte(`"params":{"request_id":"1"}`),
			[]byte(`"params":{"request_id":"1","user_id":`+tc.userID+`}`), 1)

		p, err := DecodePlan(body)
		if err != nil || p.AirframeID != tc.want {
			t.Errorf("user_id %s: %+v, %v, want %q", tc.userID, p, err, tc.want)
		}
	}
}

// An airframe's Internal ID is the pilot ID, an underscore and a number,
// digits only and not too long: anything else is none.
func TestAirframeID(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct{ id, want string }{
		{"123456_1582090020", "123456_1582090020"},
		{"1_1", "1_1"},
		{" 123456_1582090020\n", "123456_1582090020"},
		{"1582090020", ""},
		{"_1582090020", ""},
		{"123456_", ""},
		{"123456_1582_090020", ""},
		{"123456-1582090020", ""},
		{"12345a_1582090020", ""},
		{"123456_1582090020 ", "123456_1582090020"},
		{"123456 _1582090020", ""},
		{"1234567890123_1", ""},
		{"1_123456789012345678901", ""},
		{"١_1", ""},
		{"", ""},
	} {
		if got := AirframeID(tc.id); got != tc.want {
			t.Errorf("AirframeID(%q) = %q, want %q", tc.id, got, tc.want)
		}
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
// route. The navlog starts with a SID only with a fix of its first run,
// of one name, marked.
func TestDecodeOFPSIDStarMarks(t *testing.T) {
	t.Parallel()

	fix := func(ident, lat, via, mark string) string {
		return `{"ident":"` + ident + `","type":"wpt","pos_lat":"` + lat +
			`","pos_long":"7.0","via_airway":"` + via + `"` + mark + `}`
	}

	for _, tc := range []struct {
		mark string
		sid  bool
	}{
		{"", false},
		{`,"is_sid_star":"0"`, false},
		{`,"is_sid_star":{}`, false},
		{`,"is_sid_star":" 1 "`, true},
		{`,"is_sid_star":"1"`, true},
	} {
		p, err := DecodePlan(ofpWith(`[`+fix("AAAAA", "50.9", "PROC1", tc.mark)+`,`+
			fix("BBBBB", "51.0", "PROC1", "")+`,`+fix("CCCCC", "51.1", "J1", "")+`]`,
			testDestination, testGeneral, testATC))
		if err != nil {
			t.Fatal(err)
		}

		want, proc := "EDKB:Aerodrome > AAAAA:Unknown > BBBBB:Unknown > CCCCC:Unknown > "+
			"EDLN:Aerodrome", Procedures{}
		if tc.sid {
			want, proc = "EDKB:Aerodrome > BBBBB:Unknown > CCCCC:Unknown > EDLN:Aerodrome",
				Procedures{
					SID: "PROC1", SIDVia: "AAAAA", SIDTo: "BBBBB",
					SIDPoints: ".AAAAA_50.9000_7.0000~.BBBBB_51.0000_7.0000",
				}
		}

		if got := identsOf(p.Points); got != want || p.Procedures != proc {
			t.Errorf("%s: %s, %+v", tc.mark, got, p.Procedures)
		}
	}
}

// The origin the navlog starts with and the destination it ends with are
// the route's own; passed over in between, each is a point of it.
func TestDecodeOFPOverItsEnds(t *testing.T) {
	t.Parallel()

	lats := map[string]string{
		"EDKB": "50.8659", "EDLN": "51.2304", "EDDL": "51.29", "EDLV": "51.6", "TOD": "51.3",
	}

	for _, tc := range []struct{ fixes, destination, want string }{
		{"EDKB EDDL EDKB EDLN EDLV EDLN", "EDLN", "EDKB EDDL EDKB EDLN EDLV EDLN"},
		{"EDDL EDLN TOD EDLN", "EDLN", "EDKB EDDL EDLN"},
		{"EDKB TOD EDKB EDLN", "EDLN", "EDKB EDLN"},
		// A round trip.
		{"EDDL EDKB EDLV EDKB", "EDKB", "EDKB EDDL EDKB EDLV EDKB"},
	} {
		var got []string

		ids := strings.Fields(tc.fixes)
		fixes := make([]string, 0, len(ids))

		for _, id := range ids {
			typ := "apt"
			if id == "TOD" {
				typ = "ltlg"
			}

			fixes = append(fixes, `{"ident":"`+id+`","type":"`+typ+`","pos_lat":"`+lats[id]+
				`","pos_long":"7.0"}`)
		}

		p, err := DecodePlan(ofpWith("["+strings.Join(fixes, ",")+"]", `{"icao_code":"`+
			tc.destination+`","pos_lat":"`+lats[tc.destination]+`","pos_long":"7.0"}`,
			testGeneral, testATC))
		if err != nil {
			t.Fatal(err)
		}

		for _, point := range p.Points {
			got = append(got, point.Ident)
		}

		if got := strings.Join(got, " "); got != tc.want {
			t.Errorf("%s: %s, want %s", tc.fixes, got, tc.want)
		}
	}
}

// As a plan from SimBrief has them: the SID's last fix, reached via its
// name, and the fix the STAR starts at, reached by the airway, not
// flagged, the destination last, reached via the STAR's name; the route
// keeps those two of the procedures' fixes and names them.
func TestDecodeOFPProceduresAsPlanned(t *testing.T) {
	t.Parallel()

	fix := func(ident, typ, lat, via, mark string) string {
		return `{"ident":"` + ident + `","type":"` + typ + `","pos_lat":"` + lat +
			`","pos_long":"7.0","via_airway":"` + via + `","is_sid_star":"` + mark + `"}`
	}

	navlog := `[` + strings.Join([]string{
		fix("SIDAA", "wpt", "50.9", "SIDAA1X", "1"),
		fix("SIDBB", "wpt", "50.95", "SIDAA1X", "0"),
		fix("TOC", "ltlg", "50.97", "Y123", "0"),
		fix("ENRAA", "wpt", "51.0", "Y123", "0"),
		fix("ENRBB", "vor", "51.05", "Y123", "0"),
		fix("ENTRY", "wpt", "51.1", "Z45", "0"),
		fix("TOD", "ltlg", "51.12", "STRBB2Y", "0"),
		fix("STRAA", "wpt", "51.15", "STRBB2Y", "1"),
		fix("EDLN", "apt", "51.2304", "STRBB2Y", "0"),
	}, ",") + `]`

	body := bytes.Replace(ofpWith(navlog, testDestination, testGeneral, testATC),
		[]byte(`"pos_long":7.1427}`), []byte(`"pos_long":7.1427,"plan_rwy":"24L"}`), 1)

	p, err := DecodePlan(body)
	if err != nil {
		t.Fatal(err)
	}

	want := "EDKB:Aerodrome > SIDBB:Unknown > ENRAA:Unknown > ENRBB:RadioAid > " +
		"ENTRY:Unknown > EDLN:Aerodrome"
	if got := identsOf(p.Points); got != want ||
		p.Procedures.String() != "SID SIDAA1X via SIDAA to SIDBB (runway 24L), "+
			"STAR STRBB2Y via ENTRY to STRAA" {
		t.Errorf("%s, want %s; %s", got, want, p.Procedures)
	}

	// A STAR's fix reached direct, unnamed, stays.
	p, err = DecodePlan(ofpWith(`[`+fix("ENRAA", "wpt", "51.0", "J1", "0")+`,`+
		fix("STRAA", "wpt", "51.15", "DCT", "1")+`,`+fix("EDLN", "apt", "51.2304", "DCT", "0")+
		`]`, testDestination, testGeneral, testATC))
	if err != nil {
		t.Fatal(err)
	}

	want = "EDKB:Aerodrome > ENRAA:Unknown > STRAA:Unknown > EDLN:Aerodrome"
	if got := identsOf(p.Points); got != want || p.Procedures != (Procedures{}) {
		t.Errorf("unnamed: %s, want %s; %+v", got, want, p.Procedures)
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
		p, err := DecodePlan(ofpWith(tc.fixes, tc.dest, tc.general, tc.atc))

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

// A cruise is a flight level as the ICAO route's level says, F or S,
// else above the origin's transition altitude, at it an altitude; from
// 18,000 ft on, FL180, it is one also at it, and without a transition
// altitude.
func TestDecodeOFPFlightLevel(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		transAlt, cruise, route string
		want                    bool
	}{
		{`"5000"`, "5500", "", true},
		{`"5000"`, "5000", "", false},
		{`5000`, "4500", "", false},
		{`{}`, "17000", "", false},
		{`{}`, "18000", "", true},
		{`"18000"`, "17000", "", false},
		{`"18000"`, "18000", "", true},
		{`"0"`, "35000", "", true},
		// FL100 in Europe, without trans_alt: the route says so.
		{`{}`, "10000", "N0110F100 DCT NVO DCT", true},
		{`{}`, "4500", "N0100A045 DCT NVO DCT", false},
		{`"5000"`, "5500", "N0100A055 DCT", false},
		{`{}`, "8000", "K0200S0240 DCT", true},
		// With trans_alt, it tells of F or S, as SimBrief writing F is
		// UNCONFIRMED.
		{`"18000"`, "8000", "N0120F080 DCT", false},
		{`"5000"`, "10000", "N0110F100 DCT", true},
		{`{}`, "8000", "M082M0240 DCT", false},
		// No level of the route's: the transition altitude tells.
		{`{}`, "4500", "N0100VFR DCT NVO", false},
		{`"5000"`, "5500", "DCT NVO", true},
		{`{}`, "10000", "N110F100", false},
	} {
		atc := `{"flight_rules":"I","route":"` + tc.route + `"}`
		body := strings.Replace(
			string(ofpWith(`[]`, testDestination, `{"initial_altitude":"`+tc.cruise+`"}`, atc)),
			`"pos_long":7.1427}`, `"pos_long":7.1427,"trans_alt":`+tc.transAlt+`}`, 1)

		p, err := DecodePlan([]byte(body))
		if err != nil || p.FlightLevel != tc.want {
			t.Errorf("%s ft, transition altitude %s, route %q: flight level %v, %v", tc.cruise,
				tc.transAlt, tc.route, p != nil && p.FlightLevel, err)
		}
	}
}

// ICAO's level is that of item 15's first word, after the speed: N or
// K and four digits, or M and three, then F or A and three, or S or M and
// four; anything else is none.
func TestICAOLevel(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct{ route, want string }{
		{"N0120A035 DCT 503338N0071029E DCT NVO DCT", "A035"},
		{"  n0110f100\tDCT", "F100"},
		{"N0450F350", "F350"},
		{"K0220S0150 DCT", "S0150"},
		{"M082F370 DCT", "F370"},
		{"M082M0240", "M0240"},
		{"N0100VFR DCT", ""},
		{"N0100", ""},
		{"N010F100", ""},
		{"N0100F10", ""},
		{"N0100F1000", ""},
		{"N0100S010", ""},
		{"N01X0F100", ""},
		{"X0100F100", ""},
		{"DCT NVO", ""},
		{"", ""},
	} {
		if got := icaoLevel(tc.route); got != tc.want {
			t.Errorf("icaoLevel(%q) = %q, want %q", tc.route, got, tc.want)
		}
	}
}

// The cruise's true airspeed is general.cruise_tas, as a string or a
// number; one not above 0, above maxCruiseKt or not a number is none.
func TestDecodeOFPCruiseTAS(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		tas  string
		want float64
	}{
		{`"118"`, 118},
		{`448`, 448},
		{`"2000"`, maxCruiseKt},
		{`"2001"`, 0},
		{`"0"`, 0},
		{`"-120"`, 0},
		{`"fast"`, 0},
		{`{}`, 0},
	} {
		p, err := DecodePlan(ofpWith(`[]`, testDestination,
			`{"initial_altitude":"5000","cruise_tas":`+tc.tas+`}`, testATC))
		if err != nil || p.CruiseKt != tc.want {
			t.Errorf("%s: %v, %v", tc.tas, p, err)
		}
	}

	p, err := DecodePlan(readFixture(t, "ofp-ifr.json"))
	if err != nil || p.CruiseKt != 448 {
		t.Errorf("fixture: %+v, %v", p, err)
	}

	p, err = DecodePlan(ofpWith(`[]`, testDestination, testGeneral, testATC))
	if err != nil || p.CruiseKt != 0 {
		t.Errorf("none: %+v, %v", p, err)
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
		_, err := DecodePlan(tc.body)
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

	_, err := DecodePlan(ofpWith(fixes, testDestination, testGeneral, testATC))
	if !errors.Is(err, errTooLong) || !errors.Is(err, errAnswer) {
		t.Errorf("%d fixes: %v", maxFixes+1, err)
	}

	fixes = "[" + strings.TrimSuffix(strings.Repeat(fix, maxFixes), ",") + "]"

	_, err = DecodePlan(ofpWith(fixes, testDestination, testGeneral, testATC))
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

// The second form of SimBrief's JSON, json=v2, gives the same plan as the
// first: its fixes and its alternates are arrays, and its times text.
func TestDecodeOFPSecondForm(t *testing.T) {
	t.Parallel()

	const times = `"times": {"sched_out": "1795003000", "sched_off": "1795004200", ` +
		`"est_time_enroute": "2226"}, `

	first := strings.NewReplacer(
		`"params": {`, times+`"params": {`,
		`"alternate": { "icao_code": "EDDL" }`, `"alternate": { "icao_code": "EDDL", `+
			`"pos_lat": "51.2809", "pos_long": "6.7573", "ete": "1140" }`,
	).Replace(string(readFixture(t, "ofp.json")))
	second := strings.NewReplacer(
		`"1795000000"`, `"2026-11-18T11:06:40Z"`,
		`"1795003000"`, `"2026-11-18T11:56:40Z"`,
		`"1795004200"`, `"2026-11-18T12:16:40Z"`,
		`"2226"`, `"00:37:06"`,
		`"1140"`, `"00:19:00"`,
	).Replace(first)

	var doc map[string]any

	err := json.Unmarshal([]byte(second), &doc)
	if err != nil {
		t.Fatal(err)
	}

	log, ok := doc["navlog"].(map[string]any)
	if !ok {
		t.Fatalf("navlog: %v", doc["navlog"])
	}

	doc["navlog"], doc["alternate"] = log["fix"], []any{doc["alternate"]}

	b, err := json.Marshal(doc)
	if err != nil {
		t.Fatal(err)
	}

	want, err := DecodePlan([]byte(first))
	if err != nil {
		t.Fatal(err)
	}

	if want.Enroute != 37*time.Minute+6*time.Second || want.AlternateTime != 19*time.Minute ||
		want.Departure.Unix() != 1795003000 ||
		want.Generated.Unix() != 1795000000 || len(want.Points) != 4 {
		t.Errorf("the first form: %+v", want)
	}

	got, err := DecodePlan(b)
	if err != nil || !reflect.DeepEqual(got, want) {
		t.Errorf("%+v, %v\nwant %+v", got, err, want)
	}

	for _, in := range []string{`{}`, `""`, `"DCT"`, `[]`, `{"fix": {}}`} {
		n := apiNavlog{Fixes: fixes{apiFix{}}}

		err := n.UnmarshalJSON([]byte(in))
		if err != nil || len(n.Fixes) != 0 {
			t.Errorf("navlog %s: %+v, %v", in, n, err)
		}
	}
}

// A time is a number or one of the second form's texts, a span too.
func TestInstantAndSpan(t *testing.T) {
	t.Parallel()

	known := func(v float64) number { return number{v: v, ok: true} }

	for _, tc := range []struct {
		in       string
		at, took number
	}{
		{`"1795003000"`, known(1795003000), known(1795003000)},
		{`2226`, known(2226), known(2226)},
		{`"2026-11-18T11:56:40Z"`, known(1795003000), number{}},
		{`" 2026-11-18T12:56:40+01:00 "`, known(1795003000), number{}},
		{`"2026-11-18"`, number{}, number{}},
		{`"00:37:06"`, number{}, known(2226)},
		{`" 102:00:01 "`, number{}, known(102*3600 + 1)},
		{`"00:60:00"`, number{}, number{}},
		{`"-1:00:00"`, number{}, number{}},
		{`{}`, number{}, number{}},
		{`""`, number{}, number{}},
	} {
		at, took := instant{known(7)}, span{known(7)}
		if at.UnmarshalJSON([]byte(tc.in)) != nil || took.UnmarshalJSON([]byte(tc.in)) != nil ||
			at.number != tc.at || took.number != tc.took {
			t.Errorf("%s: %+v, %+v, want %+v, %+v", tc.in, at, took, tc.at, tc.took)
		}
	}

	for in, want := range map[span]time.Duration{
		{}: 0, {known(0)}: 0, {known(-5)}: 0, {known(90)}: 90 * time.Second,
		{known(48 * 3600)}: 48 * time.Hour, {known(48*3600 + 1)}: 0,
	} {
		if got := enroute(in); got != want {
			t.Errorf("%+v: %v, want %v", in, got, want)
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

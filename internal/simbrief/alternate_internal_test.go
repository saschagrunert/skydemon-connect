package simbrief

import (
	"bytes"
	"encoding/json"
	"errors"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"testing/fstest"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/flightplan"
	"github.com/saschagrunert/skydemon-connect/internal/route"
	"github.com/saschagrunert/skydemon-connect/internal/testutil"
)

// The IFR fixture's alternate is a route from the destination by the
// alternate's navlog to the alternate, at its own cruise altitude, its
// STAR's fixes left out, as the plan's; the plan was made at
// time_generated, to leave the blocks at sched_out.
func TestDecodeOFPAlternate(t *testing.T) {
	t.Parallel()

	b := readFixture(t, "ofp-ifr.json")

	p, err := decodeOFP(b)
	if err != nil {
		t.Fatal(err)
	}

	a := p.Alternate
	if a == nil || p.AlternateErr != nil {
		t.Fatalf("alternate %+v, %v", a, p.AlternateErr)
	}

	want := "KBBB:Aerodrome > GOLFF:Unknown > KCCC:Aerodrome"
	if got := identsOf(a.Points); got != want || a.Ident != "KCCC" || a.LevelFt != 9000 ||
		a.FlightLevel || a.Points[0] != p.Points[len(p.Points)-1] {
		t.Errorf("alternate %s, want %s; %+v", got, want, a)
	}

	if got := a.Procedures.String(); got != "STAR HOTEL1 via GOLFF" {
		t.Errorf("alternate's procedures %q", got)
	}

	if !p.Generated.Equal(time.Unix(1795000000, 0)) ||
		!p.Departure.Equal(time.Unix(1795003000, 0)) {
		t.Errorf("generated %v, departure %v", p.Generated, p.Departure)
	}

	// As VFR every fix stays, and the cruise altitude, without one, is
	// the alternate navlog's highest.
	vfr := bytes.Replace(b, []byte(`"flight_rules": "I"`), []byte(`"flight_rules": "V"`), 1)
	vfr = bytes.Replace(
		vfr,
		[]byte(`"cruise_altitude": "9000"`),
		[]byte(`"cruise_altitude": {}`),
		1,
	)

	p, err = decodeOFP(vfr)
	if err != nil || p.Alternate == nil {
		t.Fatalf("VFR: %+v, %v", p, err)
	}

	want = "KBBB:Aerodrome > GOLFF:Unknown > HOTEL:Unknown > KCCC:Aerodrome"
	if got := identsOf(p.Alternate.Points); got != want || p.Alternate.LevelFt != 9000 ||
		p.Alternate.Procedures != (Procedures{}) {
		t.Errorf("VFR alternate %s; %+v", got, p.Alternate)
	}
}

// ofpAlternate is a small IFR OFP of the alternate and the alternate's
// navlog given as JSON, "" for none.
func ofpAlternate(alternate, navlog string) []byte {
	b := ofpWith(`[]`, testDestination, testGeneral, testATC)
	extra := ""

	if alternate != "" {
		extra += `,"alternate":` + alternate
	}

	if navlog != "" {
		extra += `,"alternate_navlog":` + navlog
	}

	return append(b[:len(b)-1], []byte(extra+"}")...)
}

// testAlternate is an alternate near the test destination, EDLN.
const testAlternate = `{"icao_code":"EDDL","pos_lat":"51.2895","pos_long":"6.7668",` +
	`"cruise_altitude":"3000","plan_rwy":"23L"}`

// An alternate given once, or as the first of several, without a navlog
// is a direct route; none, {} and [] are none; one that can't be a route
// is none, and why, naming it.
func TestDecodeOFPAlternateShapes(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		name, alternate, navlog string
		want                    string
		err                     error
	}{
		{"none", "", "", "", nil},
		{"empty", `{}`, `{}`, "", nil},
		{"empty array", `[]`, "", "", nil},
		{"direct", testAlternate, "", "EDLN:Aerodrome > EDDL:Aerodrome", nil},
		{"a navlog of no fixes", testAlternate, `{"fix":7}`, "EDLN:Aerodrome > EDDL:Aerodrome", nil},
		{"a navlog of another shape", testAlternate, `"none"`, "EDLN:Aerodrome > EDDL:Aerodrome", nil},
		{
			"first of several", `[` + testAlternate + `,{"icao_code":"EDDK"}]`,
			`[{"fix":[{"ident":"ODD","type":"wpt","pos_lat":"51.3","pos_long":"6.6"}]},{}]`,
			"EDLN:Aerodrome > ODD:Unknown > EDDL:Aerodrome", nil,
		},
		{"no position", `{"icao_code":"EDDL"}`, "", "", errPosition},
		{
			"the destination", `{"icao_code":"EDLN","pos_lat":"51.2304","pos_long":"6.5045",` +
				`"cruise_altitude":"3000"}`, "", "", errSameAirport,
		},
		{
			"no cruise", `{"icao_code":"EDDL","pos_lat":"51.2895","pos_long":"6.7668"}`, "", "",
			errLevel,
		},
		{
			"bad fix", testAlternate, `{"fix":[{"ident":"BAD","pos_lat":"95","pos_long":"6"}]}`,
			"", errPosition,
		},
	} {
		p, err := decodeOFP(ofpAlternate(tc.alternate, tc.navlog))
		if err != nil {
			t.Fatalf("%s: %v", tc.name, err)
		}

		got := ""
		if p.Alternate != nil {
			got = identsOf(p.Alternate.Points)
		}

		if got != tc.want || !errors.Is(p.AlternateErr, tc.err) ||
			tc.err == nil && p.AlternateErr != nil {
			t.Errorf("%s: %q, %v, want %q, %v", tc.name, got, p.AlternateErr, tc.want, tc.err)
		}

		altErr, ok := errors.AsType[*AlternateError](p.AlternateErr)
		if tc.err != nil && (!ok || altErr.Ident == "" ||
			!strings.HasPrefix(altErr.Error(), "alternate "+altErr.Ident+": ")) {
			t.Errorf("%s: error %v", tc.name, p.AlternateErr)
		}
	}

	// The alternate's SID leaves from the destination's runway, the
	// alternate's level is a flight level at the destination's transition
	// altitude.
	body := bytes.Replace(ofpAlternate(`{"icao_code":"EDDL","pos_lat":"51.2895",`+
		`"pos_long":"6.7668","cruise_altitude":"6000"}`,
		`{"fix":[{"ident":"SIDFX","type":"wpt","pos_lat":"51.25","pos_long":"6.6",`+
			`"via_airway":"SID1","is_sid_star":"1"},{"ident":"ENRTE","type":"wpt",`+
			`"pos_lat":"51.27","pos_long":"6.7","via_airway":"DCT"}]}`),
		[]byte(`"pos_long":"6.5045"}`),
		[]byte(`"pos_long":"6.5045","plan_rwy":"13","trans_alt":"5000"}`), 1)

	p, err := decodeOFP(body)
	if err != nil || p.Alternate == nil || !p.Alternate.FlightLevel ||
		p.Alternate.Procedures.String() != "SID SID1 (runway 13)" {
		t.Errorf("SID: %+v, %v", p.Alternate, err)
	}

	// The plan's ICAO level is the destination's route's: the alternate's
	// level is told by the destination's transition altitude alone.
	for _, route := range []string{"N0110F100 DCT", "N0110A030 DCT"} {
		b := bytes.Replace(body, []byte(`"flight_rules":"I"`),
			[]byte(`"flight_rules":"I","route":"`+route+`"`), 1)

		p, err = decodeOFP(b)
		if err != nil || p.Alternate == nil || !p.Alternate.FlightLevel {
			t.Errorf("%s: %+v, %v", route, p.Alternate, err)
		}
	}
}

// time_generated is Unix time in seconds: none, 0, negative, one in
// milliseconds or not a number is no time.
func TestGenerated(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		n    number
		want time.Time
	}{
		{number{v: 1795000000, ok: true}, time.Unix(1795000000, 0)},
		{number{v: 1795000000.7, ok: true}, time.Unix(1795000000, 0)},
		{number{v: 1, ok: true}, time.Unix(1, 0)},
		{number{}, time.Time{}},
		{number{v: 0, ok: true}, time.Time{}},
		{number{v: -5, ok: true}, time.Time{}},
		{number{v: 1795000000000, ok: true}, time.Time{}},
		{number{v: latestGenerated, ok: true}, time.Time{}},
	} {
		if got := generated(tc.n); !got.Equal(tc.want) || got.Location() != time.UTC {
			t.Errorf("%+v: %v, want %v", tc.n, got, tc.want)
		}
	}
}

// The departure is off blocks, sched_out, as SimBrief's plan shows its
// Departure, e.g. 18:35Z of a takeoff at 18:55Z, else the takeoff
// planned, sched_off, each as time_generated is read; neither is none.
func TestDeparture(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		times string
		want  time.Time
	}{
		{
			`{"sched_out":"1796754900","sched_off":"1796756100"}`,
			time.Date(2026, 12, 8, 18, 35, 0, 0, time.UTC),
		},
		{`{"sched_out":"1795003000","sched_off":{}}`, time.Unix(1795003000, 0)},
		{`{"sched_out":{},"sched_off":"1795003600"}`, time.Unix(1795003600, 0)},
		{`{"sched_out":"0","sched_off":1795003600}`, time.Unix(1795003600, 0)},
		{`{"sched_out":{},"sched_off":"soon"}`, time.Time{}},
		{`{}`, time.Time{}},
		{`[]`, time.Time{}},
	} {
		var ofp apiOFP

		err := json.Unmarshal([]byte(`{"times":`+tc.times+`}`), &ofp)
		if !decodes(err) {
			t.Fatal(tc.times, err)
		}

		if got := departure(&ofp); !got.Equal(tc.want) {
			t.Errorf("%s: %v, want %v", tc.times, got, tc.want)
		}
	}
}

// The line for the log names the OFP's fields that were used, as read,
// "-" for those not given, on one line, of at most maxRead characters,
// and never the SimBrief user, which the fetch section names.
func TestAsRead(t *testing.T) {
	t.Parallel()

	p, err := decodeOFP(readFixture(t, "ofp-ifr.json"))
	if err != nil {
		t.Fatal(err)
	}

	for _, want := range []string{
		"; units lbs; fuel plan_ramp 500, plan_landing 220 (in units); weights oew 2400, " +
			"pax_count 3, pax_weight 190, cargo 60, payload 630 (in units)",
		"initial_altitude 33000 ft, atc level -, trans_alt 18000 ft, cruise_tas 448 kt; ",
		"time_generated 2026-11-18 11Z; ",
		"sched_out 1795003000, sched_off 1795003600 (2026-11-18 11:56Z); ",
		"SID ALPHA2 runway 16R, STAR DELTA3 via DELTA; ",
		"alternate KCCC, cruise_altitude 9000 ft, 3 fixes, STAR HOTEL1 via GOLFF",
	} {
		if !strings.Contains(p.Read, want) {
			t.Errorf("no %q in %q", want, p.Read)
		}
	}

	// The second the plan was made names its PDF at SimBrief.
	if strings.Contains(p.Read, "123456") || strings.Contains(p.Read, "1795000000") ||
		len(p.Read) > maxRead {
		t.Errorf("read %q", p.Read)
	}

	// Nor one that is no time, e.g. in milliseconds.
	millis := strings.Replace(string(readFixture(t, "ofp-ifr.json")), `"1795000000"`,
		`"1795000000123"`, 1)

	p, err = decodeOFP([]byte(millis))
	if err != nil || strings.Contains(p.Read, "1795000000") ||
		!strings.Contains(p.Read, "time_generated not a time; ") {
		t.Errorf("no time: %q, %v", p.Read, err)
	}

	// The VFR fixture has no times, no cruise airspeed, no procedures,
	// and an alternate without a position.
	p, err = decodeOFP(readFixture(t, "ofp.json"))
	if err != nil {
		t.Fatal(err)
	}

	for _, want := range []string{
		"left out: alternate EDDL: no valid position; units kgs; fuel plan_ramp -, " +
			"plan_landing - (in units); weights oew -, pax_count -, pax_weight -, cargo -, " +
			"payload - (in units)",
		"sched_out -, sched_off -; ",
		"initial_altitude 3500 ft, atc level A035, trans_alt - ft, cruise_tas - kt",
		"SID - runway -, STAR - via -",
		"alternate EDDL, cruise_altitude - ft, 0 fixes, left out: alternate EDDL: no valid position",
	} {
		if !strings.Contains(p.Read, want) {
			t.Errorf("VFR: no %q in %q", want, p.Read)
		}
	}

	// The alternate's reason why it is left out, of a long ident, isn't
	// cut for the fuel and the weights.
	p, err = decodeOFP(ofpAlternate(`{"icao_code":"`+strings.Repeat("B", 12)+`"}`, ""))
	if err != nil || !strings.Contains(p.Read, "left out: alternate BBBBBBBBBBBB: no valid "+
		"position; units") {
		t.Errorf("alternate first: %q, %v", p.Read, err)
	}

	// Long values are cut, and noise is spaces.
	p, err = decodeOFP(ofpAlternate(`{"icao_code":"`+strings.Repeat("A", 5000)+`"}`, ""))
	if err != nil || len(p.Read) > maxRead || strings.ContainsAny(p.Read, "\n\r") {
		t.Errorf("long: %q, %v", p.Read, err)
	}

	// A line of very long numbers is cut at 800 characters, after the
	// alternate's.
	b := ofpAlternate(`{"icao_code":"EDDL"}`, "")
	b = append(b[:len(b)-1], []byte(`,"weights":{"pax_weight":"1e300","cargo":"1e300",`+
		`"payload":"1e300"}}`)...)

	p, err = decodeOFP(b)
	if err != nil || len(p.Read) != 800 || !strings.Contains(p.Read, "alternate EDDL") {
		t.Errorf("long numbers: %d %q, %v", len(p.Read), p.Read, err)
	}

	if got := alternateRead(&apiOFP{}, &Plan{}); got != "alternate -" {
		t.Errorf("none: %q", got)
	}
}

// Passengers counts the seats holding someone, but the pilot's, told
// apart by their names: a row as many as its weight is of SimBrief's 79 kg,
// one at least, as many as it seats at most; the pilot's row those
// besides the pilot, a second one only over 138 kg, not of a heavy pilot
// alone; without seats it doesn't tell.
func TestPassengers(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		name  string
		loads []route.Load
		want  int
		known bool
	}{
		{"none", nil, 0, false},
		{"tanks and bags only", []route.Load{
			{Name: "Main Tank", Fuel: true, Amount: 100}, {Name: "Baggage", Amount: 20},
		}, 0, false},
		{"solo", []route.Load{
			{Name: "Main Tank", Fuel: true, Amount: 100},
			{Name: "Pilot", Amount: 80},
			{Name: "Front Passenger"},
			{Name: "Row 1 Left", Amount: 0.5},
			{Name: "Baggage", Amount: 5},
		}, 0, true},
		{"three seated", []route.Load{
			{Name: "Pilot", Amount: 80},
			{Name: "Front Passenger", Amount: 70},
			{Name: "Rear Left", Amount: 1},
			{Name: "Rear Right", Amount: 90},
		}, 3, true},
		{"the pilot's seat alone, empty", []route.Load{{Name: "Pilot"}}, 0, true},
		{"front row, pilot alone", []route.Load{{Name: "Front seats", Amount: 80}}, 0, true},
		{"front row, two", []route.Load{{Name: "Front seats", Amount: 160}}, 1, true},
		{"front row, light", []route.Load{{Name: "Front seats", Amount: 20}}, 0, true},
		{"front row, a heavy pilot", []route.Load{{Name: "Front seats", Amount: 135}}, 0, true},
		{"front row, two light", []route.Load{{Name: "Front seats", Amount: 140}}, 1, true},
		{"front row, 138 kg", []route.Load{{Name: "Front seats", Amount: 138}}, 0, true},
		{"front row, 138.5 kg", []route.Load{{Name: "Front seats", Amount: 138.5}}, 1, true},
		{"front row, at most its seats", []route.Load{{Name: "Front seats", Amount: 400}}, 1, true},
		{"rear row, one light", []route.Load{
			{Name: "Pilot", Amount: 80}, {Name: "Rear seats", Amount: 30},
		}, 1, true},
		{"rear row, two", []route.Load{
			{Name: "Pilot", Amount: 80}, {Name: "Rear seats", Amount: 150},
		}, 2, true},
		{"rear row, at most its seats", []route.Load{
			{Name: "Pilot", Amount: 80}, {Name: "Rear seats", Amount: 400},
		}, 2, true},
		{"rear row of three seats", []route.Load{
			{Name: "Pilot", Amount: 80}, {Name: "Seats 3 4 and 5", Amount: 400},
		}, 3, true},
		{"no pilot named: the first seat", []route.Load{
			{Name: "Left Seat", Amount: 80}, {Name: "Right Seat", Amount: 70},
		}, 1, true},
		{"no kind", []route.Load{
			{Name: "Pilot", Amount: 80}, {Name: "Avionics bay", Amount: 10},
		}, 0, true},
	} {
		got, known := Passengers(tc.loads)
		if got != tc.want || known != tc.known {
			t.Errorf("%s: %d, %v, want %d, %v", tc.name, got, known, tc.want, tc.known)
		}
	}
}

// Aboard counts the pilot too, where the pilot's seat holds someone, also
// in the front row; without seats it doesn't tell.
func TestAboard(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		name  string
		loads []route.Load
		want  int
		known bool
	}{
		{"none", nil, 0, false},
		{"bags only", []route.Load{{Name: "Baggage", Amount: 20}}, 0, false},
		{"solo", []route.Load{{Name: "Pilot", Amount: 80}, {Name: "Front Passenger"}}, 1, true},
		{"two", []route.Load{
			{Name: "Pilot", Amount: 80}, {Name: "Front Passenger", Amount: 70},
		}, 2, true},
		{"the pilot's seat empty", []route.Load{
			{Name: "Pilot", Amount: 0.5}, {Name: "Front Passenger", Amount: 70},
		}, 1, true},
		{"front row, two", []route.Load{{Name: "Front seats", Amount: 160}}, 2, true},
		{"front row, pilot alone", []route.Load{{Name: "Front seats", Amount: 80}}, 1, true},
		{"front row, empty", []route.Load{{Name: "Front seats"}}, 0, true},
		{"a pilot of 1 kg", []route.Load{{Name: "Pilot", Amount: 1}}, 1, true},
		{"a pilot of less", []route.Load{{Name: "Pilot", Amount: 0.99}}, 0, true},
	} {
		got, known := Aboard(tc.loads)
		if got != tc.want || known != tc.known {
			t.Errorf("%s: %d, %v, want %d, %v", tc.name, got, known, tc.want, tc.known)
		}
	}
}

// Baggage adds up the baggage points told apart by their names, those a
// cargo is stowed on, not the seats, the tanks or a load of no kind.
func TestBaggage(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		name  string
		loads []route.Load
		want  float64
	}{
		{"none", nil, 0},
		{"seats and a tank only", []route.Load{
			{Name: "Main Tank", Fuel: true, Amount: 100}, {Name: "Pilot", Amount: 80},
		}, 0},
		{"empty", []route.Load{{Name: "Pilot", Amount: 80}, {Name: "Baggage"}}, 0},
		{"two holds", []route.Load{
			{Name: "Pilot", Amount: 80},
			{Name: "Baggage 1", Amount: 20},
			{Name: "Rear seats", Amount: 70},
			{Name: "Baggage 2", Amount: 5.5},
		}, 25.5},
		{"a nose cone and a hook", []route.Load{
			{Name: "Nose cone", Amount: 10}, {Name: "Cargo hook", Amount: 200},
		}, 10},
		{"no kind", []route.Load{
			{Name: "Baggage", Amount: 12}, {Name: "Avionics bay", Amount: 10},
		}, 12},
	} {
		if got := Baggage(tc.loads); got != tc.want {
			t.Errorf("%s: %v, want %v", tc.name, got, tc.want)
		}
	}
}

// parsed are the routes of a file's data.
func parsed(t *testing.T, data []byte) []flightplan.Route {
	t.Helper()

	routes, _, err := flightplan.ParseRoutes(bytes.NewReader(data), fstest.MapFS{})
	if err != nil {
		t.Fatal(err)
	}

	return routes
}

// The record has the points of the alternate of a file written, by which
// RouteInfo withholds a route of the file after the first that starts and
// ends within a nautical mile of the alternate's, whatever else changed:
// saved in SkyDemon with other attributes, an aircraft picked, another
// weight and balance, the plan's route changed, the alternate's points
// between moved to SkyDemon's positions of them, one added or removed.
// Not of an alternate whose start or end moved further, of another file,
// of a plan without an alternate, or without a record, nor a route after
// it with its ends, the pilot's own.
func TestRouteInfoWithheld(t *testing.T) {
	t.Parallel()

	var writer Writer

	p, err := decodeOFP(readFixture(t, "ofp-ifr.json"))
	if err != nil {
		t.Fatal(err)
	}

	dir := t.TempDir()
	recordPath := filepath.Join(t.TempDir(), "simbrief-written.json")

	err = writer.Save(dir, p, nil, recordPath, testutil.Log(t))
	if err != nil {
		t.Fatal(err)
	}

	path := filepath.Join(dir, FileName)
	data := string(FlightPlan(p, nil))

	// As SkyDemon saves it once the aircraft is picked: its reference,
	// cruise profiles, weights, and the plan's level changed.
	const reference = `  <AircraftReference Name="Bonanza" Registration="N123AB" />` + "\n"

	resaved := strings.Replace(data, "<DivelementsFlightPlanner>\n",
		"<DivelementsFlightPlanner>\n"+reference, 1)
	resaved = strings.ReplaceAll(resaved, ` Rules="Mixed">`,
		` CruiseProfile="65 %" Rules="Mixed" PlannedFuel="120.000000">`+"\n"+
			`    <WeightBalance><LoadingPoint Name="Pilot" Weight="90.00" /></WeightBalance>`)
	resaved = strings.Replace(resaved, `Level="FL330"`, `Level="FL310"`, 1)

	alt := p.Alternate.Points
	posOf := func(pt Point, dLat float64) string { return flightplan.Position(pt.Lat+dLat, pt.Lon) }
	moveTo := func(text string, pt Point, dLat float64) string {
		return strings.Replace(text, `To="`+posOf(pt, 0)+`"`, `To="`+posOf(pt, dLat)+`"`, 1)
	}

	const (
		// snapped is how far SkyDemon moved a VOR saving the file: 0.05"
		// of latitude.
		snapped = 0.05 / 3600
		// nearDeg and farDeg are 0.6 NM and 1.2 NM of latitude.
		nearDeg, farDeg = 0.01, 0.02
	)

	// As SkyDemon saved it once the pilot picked the first route's
	// cruise profile: the alternate's middle point moved to its position.
	snappedMiddle := moveTo(strings.Replace(data, ` Rules="Mixed">`,
		` CruiseProfile="Economy" Rules="Mixed">`, 1), alt[1], snapped)

	// A point added between the alternate's ends.
	middle := `<RhumbLineRoute To="` + posOf(alt[1], 0) + `"`
	added := strings.Replace(data, middle, `<RhumbLineRoute To="`+posOf(alt[1], farDeg)+
		`" ToType="Unknown" Level="MSL" LevelChange="B" />`+"\n    "+middle, 1)

	// The point between the alternate's ends removed.
	removed := strings.Replace(data,
		middle+` ToType="Unknown" Level="MSL" LevelChange="B" />`+"\n    ", "", 1)

	// The alternate's start, the destination, as its route has it.
	start := ` Start="` + posOf(alt[0], 0) + `"`

	for _, tc := range []struct {
		name, record, path, data string
		want                     []int
	}{
		{"as written", recordPath, path, data, []int{2}},
		{"its name in capitals", recordPath, strings.ToUpper(path), data, []int{2}},
		{"saved in SkyDemon", recordPath, path, resaved, []int{2}},
		{
			"a point snapped, the first route's profile changed", recordPath, path,
			snappedMiddle,
			[]int{2},
		},
		{"a point added between", recordPath, path, added, []int{2}},
		{"a point between moved far", recordPath, path, moveTo(data, alt[1], 1), []int{2}},
		{"a point removed between", recordPath, path, removed, []int{2}},
		{"its end moved within 1 NM", recordPath, path, moveTo(data, alt[2], nearDeg), []int{2}},
		{"its end moved beyond 1 NM", recordPath, path, moveTo(data, alt[2], farDeg), nil},
		{
			"its start moved beyond 1 NM", recordPath, path,
			strings.Replace(data, start, ` Start="`+posOf(alt[0], -farDeg)+`"`, 1), nil,
		},
		{"another file", recordPath, path + ".old", data, nil},
		{"no record", filepath.Join(dir, "none.json"), path, data, nil},
		{"none", "", path, data, nil},
	} {
		routes := parsed(t, []byte(tc.data))

		got := heldIn(t, tc.record, tc.path, routes)
		if len(routes) != 2 || !slices.Equal(got, tc.want) {
			t.Errorf("%s: %v, want %v", tc.name, got, tc.want)
		}
	}

	if !strings.Contains(resaved, "CruiseProfile") || !strings.Contains(data, start) ||
		strings.Count(snappedMiddle, "CruiseProfile") != 1 ||
		posOf(alt[1], snapped) == posOf(alt[1], 0) ||
		!strings.Contains(snappedMiddle, posOf(alt[1], snapped)) ||
		len(parsed(t, []byte(added))[1].Points) != len(alt)+1 ||
		len(parsed(t, []byte(removed))[1].Points) != len(alt)-1 {
		t.Fatal("not changed")
	}

	// The first route is never withheld, also of the alternate's points.
	first := parsed(t, []byte(data))[1:]
	first[0].Number = 1

	if got := heldIn(t, recordPath, path, first); got != nil {
		t.Errorf("first: %v", got)
	}

	// The way back to an alternate, which the pilot added after it, with
	// a point and at a level of its own.
	back := append(parsed(t, []byte(data)), parsed(t, []byte(added))[1])
	back[2].Number, back[2].LevelFt = 3, 4500

	if got := heldIn(t, recordPath, path, back); !slices.Equal(got, []int{2}) {
		t.Errorf("a route of the alternate's ends added: %v", got)
	}

	// Without an alternate, the file written has none.
	p.Alternate = nil

	err = writer.Save(dir, p, nil, recordPath, testutil.Log(t))
	if err != nil {
		t.Fatal(err)
	}

	if got := heldIn(t, recordPath, path, parsed(t, []byte(data))); got != nil {
		t.Errorf("without: %v", got)
	}
}

// sameEnds takes a route of two points at least, recorded as positions of
// two at least that can be read, as the alternate within a nautical mile
// of both ends, whatever lies between.
func TestSameEnds(t *testing.T) {
	t.Parallel()

	const nmDeg = 1.0 / 60 // a nautical mile of latitude, in degrees

	pt := func(lat float64) flightplan.Point { return flightplan.Point{Lat: lat, Lon: 9} }
	pos := func(lat float64) string { return flightplan.Position(lat, 9) }

	for _, tc := range []struct {
		name     string
		points   []flightplan.Point
		recorded []string
		want     bool
	}{
		{"the same", []flightplan.Point{pt(45), pt(46)}, []string{pos(45), pos(46)}, true},
		{
			"others between",
			[]flightplan.Point{pt(45), pt(40), pt(41), pt(46)},
			[]string{pos(45), pos(45.5), pos(46)},
			true,
		},
		{
			"ends just within",
			[]flightplan.Point{pt(45 + 0.99*nmDeg), pt(46 - 0.99*nmDeg)},
			[]string{pos(45), pos(46)},
			true,
		},
		{
			"start beyond",
			[]flightplan.Point{pt(45 + 1.01*nmDeg), pt(46)},
			[]string{pos(45), pos(46)},
			false,
		},
		{
			"end beyond",
			[]flightplan.Point{pt(45), pt(46 + 1.01*nmDeg)},
			[]string{pos(45), pos(46)},
			false,
		},
		{"reversed", []flightplan.Point{pt(46), pt(45)}, []string{pos(45), pos(46)}, false},
		{"one point", []flightplan.Point{pt(45)}, []string{pos(45), pos(45)}, false},
		{"one recorded", []flightplan.Point{pt(45), pt(45)}, []string{pos(45)}, false},
		{"none recorded", []flightplan.Point{pt(45), pt(46)}, nil, false},
		{"unreadable", []flightplan.Point{pt(45), pt(46)}, []string{"N45", pos(46)}, false},
		// Not read as 0°, 0°.
		{"unreadable start", []flightplan.Point{{}, pt(46)}, []string{"N45", pos(46)}, false},
		{"unreadable end", []flightplan.Point{pt(45), {}}, []string{pos(45), "E009"}, false},
	} {
		if got := sameEnds(tc.points, tc.recorded); got != tc.want {
			t.Errorf("%s: %v, want %v", tc.name, got, tc.want)
		}
	}
}

// errDiskFull is a write of the record that failed.
var errDiskFull = errors.New("disk full")

// The file saved is recorded, also should only the record written once
// it is saved fail, as the one written before has it; should both fail,
// it is ErrNotRecorded, and its alternate isn't withheld.
func TestSaveRecordFails(t *testing.T) {
	t.Parallel()

	p, err := decodeOFP(readFixture(t, "ofp-ifr.json"))
	if err != nil {
		t.Fatal(err)
	}

	data := FlightPlan(p, nil)

	for _, tc := range []struct {
		name     string
		fail     func(call int) bool
		err      error
		withheld []int
	}{
		{"none", func(int) bool { return false }, nil, []int{2}},
		{"once saved", func(call int) bool { return call == 2 }, nil, []int{2}},
		{"before", func(call int) bool { return call == 1 }, nil, []int{2}},
		{"both", func(int) bool { return true }, ErrNotRecorded, nil},
	} {
		dir := t.TempDir()
		recordPath := filepath.Join(t.TempDir(), "simbrief-written.json")
		calls := 0

		err := save(dir, data, alternatePositions(p.Alternate), "SimBrief KAAA-KBBB",
			endsOf(p), "", recordPath, testutil.Log(t), func(r record, path string) error {
				calls++
				if tc.fail(calls) {
					return errDiskFull
				}

				return r.write(path)
			})
		if !errors.Is(err, tc.err) || tc.err == nil && err != nil || calls != 2 {
			t.Errorf("%s: %v, %d writes", tc.name, err, calls)
		}

		got := heldIn(t, recordPath, filepath.Join(dir, FileName), parsed(t, data))
		if !slices.Equal(got, tc.withheld) {
			t.Errorf("%s: withheld %v, want %v", tc.name, got, tc.withheld)
		}
	}
}

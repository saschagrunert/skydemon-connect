package simbrief

import (
	"bytes"
	"encoding/json"
	"errors"
	"path/filepath"
	"strings"
	"testing"
	"testing/fstest"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/flightplan"
	"github.com/saschagrunert/skydemon-connect/internal/route"
	"github.com/saschagrunert/skydemon-connect/internal/testutil"
)

// The IFR fixture's alternate is where it is, at its own cruise altitude,
// of its ICAO code; the plan was made at time_generated, to leave the
// blocks at sched_out.
func TestDecodeOFPAlternate(t *testing.T) {
	t.Parallel()

	p, err := decodeOFP(readFixture(t, "ofp-ifr.json"))
	if err != nil {
		t.Fatal(err)
	}

	a := p.Alternate
	if a == nil || p.AlternateErr != nil || a.Ident != "KCCC" ||
		a.Type != route.TypeAerodrome || a.LevelFt != 9000 || a.FlightLevel {
		t.Fatalf("alternate %+v, %v", a, p.AlternateErr)
	}

	if !p.Generated.Equal(time.Unix(1795000000, 0)) ||
		!p.Departure.Equal(time.Unix(1795003000, 0)) {
		t.Errorf("generated %v, departure %v", p.Generated, p.Departure)
	}
}

// ofpAlternate is a small IFR OFP of the alternate given as JSON, "" for
// none.
func ofpAlternate(alternate string) []byte {
	b := ofpWith(`[]`, testDestination, testGeneral, testATC)
	if alternate == "" {
		return b
	}

	return append(b[:len(b)-1], []byte(`,"alternate":`+alternate+"}")...)
}

// testAlternate is an alternate near the test destination, EDLN.
const testAlternate = `{"icao_code":"EDDL","pos_lat":"51.2895","pos_long":"6.7668",` +
	`"cruise_altitude":"3000","plan_rwy":"23L"}`

// An alternate given once, or as the first of several, is taken, at the
// route's level without a cruise altitude of its own; none, {} and [] are
// none; one without a position, or at the destination, is none, and why,
// naming it.
func TestDecodeOFPAlternateShapes(t *testing.T) {
	t.Parallel()

	const eddl = `"icao_code":"EDDL","pos_lat":"51.2895","pos_long":"6.7668"`

	for _, tc := range []struct {
		name, alternate string
		want            string
		levelFt         int
		err             error
	}{
		{"none", "", "", 0, nil},
		{"empty", `{}`, "", 0, nil},
		{"empty array", `[]`, "", 0, nil},
		{"one", testAlternate, "EDDL", 3000, nil},
		{"first of several", `[` + testAlternate + `,{"icao_code":"EDDK"}]`, "EDDL", 3000, nil},
		{"no cruise altitude", `{` + eddl + `}`, "EDDL", 0, nil},
		{"one that is none", `{` + eddl + `,"cruise_altitude":"-5"}`, "EDDL", 0, nil},
		{"no position", `{"icao_code":"EDDL"}`, "", 0, errPosition},
		{
			"a position out of range",
			`{"icao_code":"EDDL","pos_lat":"95","pos_long":"6.7668"}`, "", 0, errPosition,
		},
		{
			"the destination", `{"icao_code":"EDLN","pos_lat":"51.2304","pos_long":"6.5045",` +
				`"cruise_altitude":"3000"}`, "", 0, errSameAirport,
		},
	} {
		p, err := decodeOFP(ofpAlternate(tc.alternate))
		if err != nil {
			t.Fatalf("%s: %v", tc.name, err)
		}

		got := Alternate{}
		if p.Alternate != nil {
			got = *p.Alternate
		}

		if got.Ident != tc.want || got.LevelFt != tc.levelFt || got.FlightLevel ||
			!errors.Is(p.AlternateErr, tc.err) || tc.err == nil && p.AlternateErr != nil {
			t.Errorf("%s: %+v, %v, want %q, %v", tc.name, got, p.AlternateErr, tc.want, tc.err)
		}

		altErr, ok := errors.AsType[*AlternateError](p.AlternateErr)
		if tc.err != nil && (!ok || altErr.Ident == "" ||
			!strings.HasPrefix(altErr.Error(), "alternate "+altErr.Ident+": ")) {
			t.Errorf("%s: error %v", tc.name, p.AlternateErr)
		}
	}

	// The alternate's level is a flight level at the destination's
	// transition altitude alone: the plan's ICAO level is its route's.
	body := bytes.Replace(ofpAlternate(`{`+eddl+`,"cruise_altitude":"6000"}`),
		[]byte(`"pos_long":"6.5045"}`), []byte(`"pos_long":"6.5045","trans_alt":"5000"}`), 1)

	for _, route := range []string{"", "N0110F100 DCT", "N0110A030 DCT"} {
		b := bytes.Replace(body, []byte(`"flight_rules":"I"`),
			[]byte(`"flight_rules":"I","route":"`+route+`"`), 1)

		p, err := decodeOFP(b)
		if err != nil || p.Alternate == nil || !p.Alternate.FlightLevel {
			t.Errorf("%q: %+v, %v", route, p.Alternate, err)
		}
	}
}

// The alternate is an element of the route, after its last leg and before
// its weight and balance, at its own level, or the route's, "MSL"; a plan
// without one has none. Never a point or a route of its own.
func TestFlightPlanAlternate(t *testing.T) {
	t.Parallel()

	p, err := decodeOFP(ofpAlternate(testAlternate))
	if err != nil {
		t.Fatal(err)
	}

	a := &flightplan.Aircraft{
		Defaults: []route.Load{{Name: "Pilot", Amount: 80}}, Capacities: []float64{0},
	}

	const element = "    <Alternate To=\"N511722.20 E0064600.48\" ToType=\"Aerodrome\" "

	for _, tc := range []struct {
		name    string
		change  func()
		element string
	}{
		{"its own level", func() {}, element + "Level=\"3000\" LevelChange=\"B\" />\n"},
		{
			"its own flight level",
			func() { p.Alternate.LevelFt, p.Alternate.FlightLevel = 6000, true },
			element + "Level=\"FL60\" LevelChange=\"B\" />\n",
		},
		{
			"none of its own", func() { p.Alternate.LevelFt, p.Alternate.FlightLevel = 0, false },
			element + "Level=\"MSL\" LevelChange=\"B\" />\n",
		},
		{"no alternate", func() { p.Alternate = nil }, ""},
	} {
		tc.change()

		data := FlightPlan(p, a)
		// The leg to the destination is the last.
		leg, want := " LevelChange=\"B\" />\n", tc.element+"    <WeightBalance>"

		if n := strings.Count(string(data), "<Alternate "); !strings.Contains(string(data),
			leg+want) || n != min(len(tc.element), 1) {
			t.Errorf("%s: not %q in:\n%s", tc.name, want, data)
		}

		routes := parsed(t, data)
		if len(routes) != 1 || len(routes[0].Points) != len(p.Points) ||
			len(routes[0].Alternates) != min(len(tc.element), 1) {
			t.Errorf("%s: %+v", tc.name, routes)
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
		"; units lbs; fuel plan_ramp 500 (in units); weights oew 2400, " +
			"pax_count 3, pax_weight 190, cargo 60, payload 630 (in units)",
		"initial_altitude 33000 ft, atc level -, trans_alt 18000 ft, cruise_tas 448 kt; ",
		"time_generated 2026-11-18 11Z; ",
		"sched_out 1795003000, sched_off 1795003600 (2026-11-18 11:56Z); ",
		"SID ALPHA2 runway 16R, STAR DELTA3 via DELTA; ",
		"alternate KCCC, cruise_altitude 9000 ft; ",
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
		"left out: alternate EDDL: no valid position; units kgs; fuel plan_ramp - " +
			"(in units); weights oew -, pax_count -, pax_weight -, cargo -, " +
			"payload - (in units)",
		"sched_out -, sched_off -; ",
		"initial_altitude 3500 ft, atc level A035, trans_alt - ft, cruise_tas - kt",
		"SID - runway -, STAR - via -",
		"alternate EDDL, cruise_altitude - ft, left out: alternate EDDL: no valid position",
	} {
		if !strings.Contains(p.Read, want) {
			t.Errorf("VFR: no %q in %q", want, p.Read)
		}
	}

	// The alternate's reason why it is left out, of a long ident, isn't
	// cut for the fuel and the weights.
	p, err = decodeOFP(ofpAlternate(`{"icao_code":"` + strings.Repeat("B", 12) + `"}`))
	if err != nil || !strings.Contains(p.Read, "left out: alternate BBBBBBBBBBBB: no valid "+
		"position; units") {
		t.Errorf("alternate first: %q, %v", p.Read, err)
	}

	// Long values are cut, and noise is spaces.
	p, err = decodeOFP(ofpAlternate(`{"icao_code":"` + strings.Repeat("A", 5000) + `"}`))
	if err != nil || len(p.Read) > maxRead || strings.ContainsAny(p.Read, "\n\r") {
		t.Errorf("long: %q, %v", p.Read, err)
	}

	// A line of very long numbers is cut at 800 characters, after the
	// alternate's.
	b := ofpAlternate(`{"icao_code":"EDDL"}`)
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

// sameEnds takes a route of two points at least, recorded as positions of
// two at least that can be read, as the plan's within a nautical mile of
// both ends, whatever lies between.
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
// it is ErrNotRecorded.
func TestSaveRecordFails(t *testing.T) {
	t.Parallel()

	p, err := decodeOFP(readFixture(t, "ofp-ifr.json"))
	if err != nil {
		t.Fatal(err)
	}

	data := FlightPlan(p, nil)

	for _, tc := range []struct {
		name string
		fail func(call int) bool
		err  error
	}{
		{"none", func(int) bool { return false }, nil},
		{"once saved", func(call int) bool { return call == 2 }, nil},
		{"before", func(call int) bool { return call == 1 }, nil},
		{"both", func(int) bool { return true }, ErrNotRecorded},
	} {
		dir := t.TempDir()
		recordPath := filepath.Join(t.TempDir(), "simbrief-written.json")
		calls := 0

		err := save(dir, data, "SimBrief KAAA-KBBB", endsOf(p), "", recordPath,
			testutil.Log(t), func(r record, path string) error {
				calls++
				if tc.fail(calls) {
					return errDiskFull
				}

				return r.write(path)
			})
		if !errors.Is(err, tc.err) || tc.err == nil && err != nil || calls != 2 {
			t.Errorf("%s: %v, %d writes", tc.name, err, calls)
		}

		if got := readRecord(recordPath).matches(filepath.Join(dir, FileName)); got !=
			(tc.err == nil) {
			t.Errorf("%s: recorded %v", tc.name, got)
		}
	}
}

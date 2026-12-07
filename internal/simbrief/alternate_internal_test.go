package simbrief

import (
	"bytes"
	"errors"
	"math"
	"os"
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
// STAR's fixes left out, as the plan's; the fuel left on landing is
// noted; the plan was made at time_generated.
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

	if !p.LandingFuelKnown || math.Abs(p.LandingFuelKg-220*kgPerLb) > 1e-9 {
		t.Errorf("landing fuel %v, %v", p.LandingFuelKg, p.LandingFuelKnown)
	}

	if !p.Generated.Equal(time.Unix(1795000000, 0)) {
		t.Errorf("generated %v", p.Generated)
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
		"units lbs; ",
		"fuel plan_ramp 500, plan_landing 220 (in units); ",
		"weights pax_count 3, pax_weight 190, cargo 60, payload 630 (in units); ",
		"initial_altitude 33000 ft, trans_alt 18000 ft, cruise_tas 448 kt; ",
		"time_generated 1795000000 (2026-11-18 11:06Z); ",
		"SID ALPHA2 runway 16R, STAR DELTA3 via DELTA; ",
		"alternate KCCC, cruise_altitude 9000 ft, 3 fixes, STAR HOTEL1 via GOLFF",
	} {
		if !strings.Contains(p.Read, want) {
			t.Errorf("no %q in %q", want, p.Read)
		}
	}

	if strings.Contains(p.Read, "123456") || len(p.Read) > maxRead {
		t.Errorf("read %q", p.Read)
	}

	// The VFR fixture has no fuel or weights, no cruise airspeed, no
	// procedures, and an alternate without a position.
	p, err = decodeOFP(readFixture(t, "ofp.json"))
	if err != nil {
		t.Fatal(err)
	}

	for _, want := range []string{
		"fuel plan_ramp -, plan_landing - (in units)",
		"weights pax_count -, pax_weight -, cargo -, payload - (in units)",
		"cruise_tas - kt",
		"SID - runway -, STAR - via -",
		"alternate EDDL, cruise_altitude - ft, 0 fixes, left out: alternate EDDL: no valid position",
	} {
		if !strings.Contains(p.Read, want) {
			t.Errorf("VFR: no %q in %q", want, p.Read)
		}
	}

	// Long values are cut, and noise is spaces.
	p, err = decodeOFP(ofpAlternate(`{"icao_code":"`+strings.Repeat("A", 5000)+`"}`, ""))
	if err != nil || len(p.Read) > maxRead || strings.ContainsAny(p.Read, "\n\r") {
		t.Errorf("long: %q, %v", p.Read, err)
	}

	if got := alternateRead(&apiOFP{}, &Plan{}); got != "alternate -" {
		t.Errorf("none: %q", got)
	}
}

// The alternate's weight and balance is the route's, but of the fuel left
// on landing; without it, the tanks keep SkyDemon's defaults.
func TestAlternateLoads(t *testing.T) {
	t.Parallel()

	a := &flightplan.Aircraft{
		FuelMass: true,
		Points: []flightplan.LoadingPoint{
			{Name: "Main Tank", Fuel: true, Capacity: 150, Default: 100},
			{Name: "Pilot", Default: 80},
			{Name: "Front Passenger"},
			{Name: "Baggage", Default: 5},
		},
	}
	p := &Plan{
		FuelKg: 120, FuelKnown: true, LandingFuelKg: 70, LandingFuelKnown: true,
		Passengers: 1, PassengerKg: 75, CargoKg: 12, PayloadKnown: true,
	}

	want := []route.Load{
		{Name: "Main Tank", Fuel: true, Amount: 70},
		{Name: "Pilot", Amount: 80},
		{Name: "Front Passenger", Amount: 75},
		{Name: "Baggage", Amount: 12},
	}
	if got := AlternateLoads(p, a); !equalLoads(got, want) {
		t.Errorf("loads %+v", got)
	}

	// The plan itself is left as it is.
	if p.FuelKg != 120 {
		t.Errorf("plan %+v", p)
	}

	p.LandingFuelKnown = false
	want[0].Amount = 100

	if got := AlternateLoads(p, a); !equalLoads(got, want) {
		t.Errorf("no landing fuel: %+v", got)
	}
}

// equalLoads reports whether a and b are the same loads, to a
// thousandth.
func equalLoads(a, b []route.Load) bool {
	if len(a) != len(b) {
		return false
	}

	for i := range a {
		if a[i].Name != b[i].Name || a[i].Fuel != b[i].Fuel ||
			math.Abs(a[i].Amount-b[i].Amount) > 1e-3 {
			return false
		}
	}

	return true
}

// Passengers counts the seats holding someone, but the pilot's, as Loads
// tells them apart: a row as many as its weight is of SimBrief's 79 kg,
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

// parsed are the routes of a file's data.
func parsed(t *testing.T, data []byte) []flightplan.Route {
	t.Helper()

	routes, _, err := flightplan.ParseRoutes(bytes.NewReader(data), fstest.MapFS{})
	if err != nil {
		t.Fatal(err)
	}

	return routes
}

// The record has the points of the alternate of a file written, which
// Withheld tells of a route of the file after the first with those
// points, whatever else changed: saved in SkyDemon with other attributes,
// an aircraft picked, another weight and balance, the plan's route
// changed. Not of an alternate whose point moved, of another file, of a
// plan without an alternate, or without a record.
func TestWithheld(t *testing.T) {
	t.Parallel()

	p, err := decodeOFP(readFixture(t, "ofp-ifr.json"))
	if err != nil {
		t.Fatal(err)
	}

	dir := t.TempDir()
	recordPath := filepath.Join(t.TempDir(), "simbrief-written.json")

	name, err := Save(dir, p, nil, nil, nil, recordPath, testutil.Log(t))
	if err != nil {
		t.Fatal(err)
	}

	path := filepath.Join(dir, name)
	data := string(FlightPlan(p, nil, nil, nil))

	// As SkyDemon saves it once the aircraft is picked: its reference,
	// cruise profiles, weights, and the plan's level changed.
	const reference = `  <AircraftReference Name="Bonanza" Registration="N123AB" />` + "\n"

	resaved := strings.Replace(data, "<DivelementsFlightPlanner>\n",
		"<DivelementsFlightPlanner>\n"+reference, 1)
	resaved = strings.ReplaceAll(resaved, ` Rules="Mixed">`,
		` CruiseProfile="65 %" Rules="Mixed" PlannedFuel="120.000000">`+"\n"+
			`    <WeightBalance><LoadingPoint Name="Pilot" Weight="90.00" /></WeightBalance>`)
	resaved = strings.Replace(resaved, `Level="FL330"`, `Level="FL310"`, 1)

	// One of the alternate's points moved, the last but one.
	alt := p.Alternate.Points
	hotel := flightplan.Position(alt[2].Lat, alt[2].Lon)
	moved := strings.Replace(data, `To="`+hotel+`"`,
		`To="`+flightplan.Position(alt[2].Lat+0.01, alt[2].Lon)+`"`, 1)

	for _, tc := range []struct {
		name, record, path, data string
		want                     []int
	}{
		{"as written", recordPath, path, data, []int{2}},
		{"its name in capitals", recordPath, strings.ToUpper(path), data, []int{2}},
		{"saved in SkyDemon", recordPath, path, resaved, []int{2}},
		{"a point moved", recordPath, path, moved, nil},
		{"another file", recordPath, path + ".old", data, nil},
		{"no record", filepath.Join(dir, "none.json"), path, data, nil},
		{"none", "", path, data, nil},
	} {
		got := Withheld(tc.record, tc.path, parsed(t, []byte(tc.data)))
		if !slices.Equal(got, tc.want) {
			t.Errorf("%s: %v, want %v", tc.name, got, tc.want)
		}
	}

	if !strings.Contains(resaved, "CruiseProfile") || moved == data {
		t.Fatal("not changed")
	}

	// The first route is never withheld, also of the alternate's points.
	first := parsed(t, []byte(data))[1:]
	first[0].Number = 1

	if got := Withheld(recordPath, path, first); got != nil {
		t.Errorf("first: %v", got)
	}

	// Without an alternate, the file written has none.
	p.Alternate = nil

	name, err = Save(dir, p, nil, nil, nil, recordPath, testutil.Log(t))
	if err != nil || name != filepath.Base(path) {
		t.Fatalf("%q, %v", name, err)
	}

	if got := Withheld(recordPath, path, parsed(t, []byte(data))); got != nil {
		t.Errorf("without: %v", got)
	}
}

// The record has the file, and its alternate, before the file is placed,
// as the route server may read it at once, written once for it: replacing
// the import's own file, before the file is moved aside, not while it is.
func TestSaveRecordsFirst(t *testing.T) {
	t.Parallel()

	p, err := decodeOFP(readFixture(t, "ofp-ifr.json"))
	if err != nil {
		t.Fatal(err)
	}

	dir := t.TempDir()
	recordPath := filepath.Join(t.TempDir(), "simbrief-written.json")

	_, err = Save(dir, p, nil, nil, nil, recordPath, testutil.Log(t))
	if err != nil {
		t.Fatal(err)
	}

	p.Alternate.LevelFt = 7000
	data := FlightPlan(p, nil, nil, nil)
	calls, writes := 0, 0

	var inRecord bool

	// Before the file is moved aside, then before the new one is placed.
	name, err := save(
		dir,
		data,
		fileBase(p),
		alternatePositions(p.Alternate),
		recordPath,
		testutil.Log(t),
		saveHooks{
			before: func(path string) error {
				calls++
				if calls == 2 {
					inRecord = slices.ContainsFunc(readRecord(recordPath).Files,
						func(e recorded) bool {
							return e.Path == path && e.SHA256 == sum(data) && len(e.Alternate) == 3
						})
				}

				return nil
			},
			write: func(r record, path string) error {
				writes++

				return r.write(path)
			},
		},
	)
	if err != nil || calls != 2 || !inRecord || writes != 2 {
		t.Errorf("%q, %v, %d calls, %d writes, recorded %v", name, err, calls, writes, inRecord)
	}
}

// errAborted ends a save in a test, as a file held busy would.
var errAborted = errors.New("aborted")

// A save that fails once the import's own file there was moved aside,
// as the record was written for the new one, keeps the entry of that
// file, put back: it stays replaceable, and its alternate withheld, and
// the next import replaces it.
func TestSaveFailedKeepsRecord(t *testing.T) {
	t.Parallel()

	p, err := decodeOFP(readFixture(t, "ofp-ifr.json"))
	if err != nil {
		t.Fatal(err)
	}

	dir := t.TempDir()
	recordPath := filepath.Join(t.TempDir(), "simbrief-written.json")

	name, err := Save(dir, p, nil, nil, nil, recordPath, testutil.Log(t))
	if err != nil {
		t.Fatal(err)
	}

	path, old := filepath.Join(dir, name), FlightPlan(p, nil, nil, nil)
	p.Alternate.LevelFt = 7000
	calls := 0

	// Before the file is moved aside, then before the new one is placed,
	// which fails.
	_, err = save(dir, FlightPlan(p, nil, nil, nil), fileBase(p), alternatePositions(p.Alternate),
		recordPath, testutil.Log(t), saveHooks{
			before: func(string) error {
				calls++
				if calls == 2 {
					return errAborted
				}

				return nil
			},
			write: record.write,
		})
	if !errors.Is(err, errAborted) || calls != 2 {
		t.Fatalf("saved: %v, %d calls", err, calls)
	}

	b, err := os.ReadFile(path)
	if err != nil || !bytes.Equal(b, old) {
		t.Fatalf("not put back: %v", err)
	}

	if got := Withheld(recordPath, path, parsed(t, old)); !slices.Equal(got, []int{2}) ||
		readRecord(recordPath).state(path) != replaceable {
		t.Errorf("withheld %v, state %v", got, readRecord(recordPath).state(path))
	}

	// The next import replaces it.
	name, err = Save(dir, p, nil, nil, nil, recordPath, testutil.Log(t))
	if err != nil || filepath.Join(dir, name) != path {
		t.Errorf("again %q, %v", name, err)
	}
}

// A save ended before anything changed, as the import's own file is
// looked at, writes no record and leaves the file as it is; of a name
// free, it makes no file.
func TestSaveAbortedFirst(t *testing.T) {
	t.Parallel()

	p, err := decodeOFP(readFixture(t, "ofp-ifr.json"))
	if err != nil {
		t.Fatal(err)
	}

	dir := t.TempDir()
	recordPath := filepath.Join(t.TempDir(), "simbrief-written.json")

	name, err := Save(dir, p, nil, nil, nil, recordPath, testutil.Log(t))
	if err != nil {
		t.Fatal(err)
	}

	before, err := os.ReadFile(recordPath)
	if err != nil {
		t.Fatal(err)
	}

	calls, writes := 0, 0

	// Only the first step fails.
	_, err = save(dir, []byte("other"), fileBase(p), nil, recordPath, testutil.Log(t), saveHooks{
		before: func(string) error {
			calls++
			if calls == 1 {
				return errAborted
			}

			return nil
		},
		write: func(r record, path string) error {
			writes++

			return r.write(path)
		},
	})
	after, readErr := os.ReadFile(recordPath)

	if !errors.Is(err, errAborted) || calls != 1 || writes != 0 || readErr != nil ||
		!bytes.Equal(before, after) {
		t.Errorf("%v, %d calls, %d writes, record changed: %v", err, calls, writes,
			!bytes.Equal(before, after))
	}

	b, err := os.ReadFile(filepath.Join(dir, name))
	if err != nil || !bytes.Equal(b, FlightPlan(p, nil, nil, nil)) {
		t.Errorf("file changed: %v", err)
	}

	// Of a name free, no file is made.
	free := t.TempDir()

	_, err = save(free, []byte("other"), fileBase(p), nil, "", testutil.Log(t), saveHooks{
		before: func(string) error { return errAborted },
		write:  record.write,
	})

	entries, readErr := os.ReadDir(free)
	if !errors.Is(err, errAborted) || readErr != nil || len(entries) != 0 {
		t.Errorf("free: %v, %v, %d files", err, readErr, len(entries))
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

	data := FlightPlan(p, nil, nil, nil)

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

		name, err := save(
			dir,
			data,
			fileBase(p),
			alternatePositions(p.Alternate),
			recordPath,
			testutil.Log(t),
			saveHooks{
				before: func(string) error { return nil },
				write: func(r record, path string) error {
					calls++
					if tc.fail(calls) {
						return errDiskFull
					}

					return r.write(path)
				},
			},
		)
		if !errors.Is(err, tc.err) || tc.err == nil && err != nil || name == "" || calls != 2 {
			t.Errorf("%s: %q, %v, %d writes", tc.name, name, err, calls)
		}

		got := Withheld(recordPath, filepath.Join(dir, name), parsed(t, data))
		if !slices.Equal(got, tc.withheld) {
			t.Errorf("%s: withheld %v, want %v", tc.name, got, tc.withheld)
		}
	}
}

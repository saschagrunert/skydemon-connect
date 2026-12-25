package aircraft_test

import (
	"bytes"
	"encoding/json"
	"encoding/xml"
	"errors"
	"math"
	"os"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"testing"
	"testing/fstest"

	"github.com/saschagrunert/skydemon-connect/internal/aircraft"
	"github.com/saschagrunert/skydemon-connect/internal/fileio"
	"github.com/saschagrunert/skydemon-connect/internal/flightplan"
	"github.com/saschagrunert/skydemon-connect/internal/route"
	"github.com/saschagrunert/skydemon-connect/internal/simbrief"
)

// Made-up aircraft, as the EFB app sends them: a piston single on avgas
// with the legacy fuel system, a diesel and a turboprop with the modular
// one. None is a real aircraft's.
const (
	pistonJSON = `{"title":"Test Trainer 172","atcId":"D-EXXX",` +
		`"atcModel":"TT:ATCCOM.AC_MODEL C172.0.text","emptyLbs":1680,"maxGrossLbs":2550,` +
		`"engineType":0,"fuelLbsPerGal":6,"unusableGal":3,` +
		`"tanks":[{"name":"Left main tank","gal":28},{"name":"Right main tank","gal":28}],` +
		`"stations":[{"name":"Pilot","lbs":170},{"name":"Copilot","lbs":0},` +
		`{"name":"Rear passengers","lbs":0},{"name":"Baggage","lbs":20}],` +
		`"climbKt":74,"cruiseKt":120,"cruiseAltFt":6000,"fuelFlowPph":51}`
	dieselJSON = `{"title":"Test Diesel","atcId":"dexxy","atcModel":"DA40",` +
		`"emptyLbs":1800,"maxGrossLbs":2535,"engineType":0,` +
		`"fuelLbsPerGal":6.7,"unusableGal":0,"tanks":[{"name":"Tank 1","gal":40}],` +
		`"stations":[],"climbKt":0,"cruiseKt":0,"cruiseAltFt":0,"fuelFlowPph":0}`
	turbineJSON = `{"title":"Test Turboprop","atcId":"N123TP","atcModel":"",` +
		`"emptyLbs":4500,"maxGrossLbs":7450,"engineType":5,` +
		`"fuelLbsPerGal":6.7,"unusableGal":6,"tanks":[{"name":"Tank 1","gal":100},` +
		`{"name":"Tank 2","gal":100},{"name":"Tank 3","gal":100}],` +
		`"stations":[{"name":"Pilot","lbs":190},{"name":"Seat 2","lbs":0}],` +
		`"climbKt":124,"cruiseKt":260,"cruiseAltFt":25000,"fuelFlowPph":402}`
)

// parse is the Sim of js, which must pass.
func parse(t *testing.T, js string) *aircraft.Sim {
	t.Helper()

	s, err := aircraft.Parse([]byte(js))
	if err != nil {
		t.Fatalf("%v of %s", err, js)
	}

	return s
}

// withField is js, an object, with field set to value, as JSON.
func withField(t *testing.T, js, field string, value any) string {
	t.Helper()

	var fields map[string]any

	err := json.Unmarshal([]byte(js), &fields)
	if err != nil {
		t.Fatal(err)
	}

	fields[field] = value

	b, err := json.Marshal(fields)
	if err != nil {
		t.Fatal(err)
	}

	return string(b)
}

// Parse refuses what isn't an aircraft of the sim's: every number bounded,
// not below 0, the masses there, a registration, the counts and strings
// bounded, nothing but the fields known, and nothing after them.
func TestParseRefuses(t *testing.T) {
	t.Parallel()

	tanks := make([]map[string]any, aircraft.MaxTanks+1)
	for i := range tanks {
		tanks[i] = map[string]any{"name": "Tank", "gal": 1}
	}

	stations := make([]map[string]any, aircraft.MaxStations+1)
	for i := range stations {
		stations[i] = map[string]any{"name": "Seat", "lbs": 0}
	}

	for _, tc := range []struct {
		name, js, want string
	}{
		{"not JSON", "{", "the request isn't the EFB app's"},
		{"array", "[]", "the request isn't the EFB app's"},
		{"unknown field", withField(t, pistonJSON, "lat", 1), "unknown field"},
		{"two values", pistonJSON + pistonJSON, "more after it"},
		{"too long", pistonJSON + strings.Repeat(" ", aircraft.MaxRequest), "longer than"},
		{"no empty weight", withField(t, pistonJSON, "emptyLbs", 0), "no empty weight"},
		{"negative empty weight", withField(t, pistonJSON, "emptyLbs", -1), "no empty weight"},
		{"huge empty weight", withField(t, pistonJSON, "emptyLbs", 1e308), "no empty weight"},
		{"max below empty", withField(t, pistonJSON, "maxGrossLbs", 1680), "maximum gross weight"},
		{"no max", withField(t, pistonJSON, "maxGrossLbs", nil), "maximum gross weight"},
		{"huge max", withField(t, pistonJSON, "maxGrossLbs", 2e6), "maximum gross weight"},
		{"no registration", withField(t, pistonJSON, "atcId", "  "), "no registration"},
		{"registration of symbols", withField(t, pistonJSON, "atcId", "../\\"), "no registration"},
		{
			"registration too long", withField(t, pistonJSON, "atcId", "-ABCDEFGHIJK"),
			"the sim's registration (ATC ID) is longer than 10 characters",
		},
		{"engine type", withField(t, pistonJSON, "engineType", 11), "engine type"},
		{"negative engine type", withField(t, pistonJSON, "engineType", -1), "engine type"},
		{"engine type not whole", withField(t, pistonJSON, "engineType", 0.5), "isn't the EFB app's"},
		{"engines, no more", withField(t, pistonJSON, "engines", 1), "unknown field"},
		{"fuel weight", withField(t, pistonJSON, "fuelLbsPerGal", 21), "fuel weight"},
		{"negative fuel weight", withField(t, pistonJSON, "fuelLbsPerGal", -6), "fuel weight"},
		{"climb speed", withField(t, pistonJSON, "climbKt", -1), "climb speed"},
		{"cruise speed", withField(t, pistonJSON, "cruiseKt", 1001), "cruise speed"},
		{"cruise altitude", withField(t, pistonJSON, "cruiseAltFt", 100000), "cruise altitude"},
		{"fuel flow", withField(t, pistonJSON, "fuelFlowPph", 1e6), "fuel flow"},
		{"too many tanks", withField(t, pistonJSON, "tanks", tanks), "tanks"},
		{"too many stations", withField(t, pistonJSON, "stations", stations), "payload stations"},
		{
			"empty tank", withField(t, pistonJSON, "tanks", []map[string]any{{"name": "T", "gal": 0}}),
			"capacity",
		},
		{
			"huge tank", withField(t, pistonJSON, "tanks", []map[string]any{{"name": "T", "gal": 1e6}}),
			"capacity",
		},
		{"unusable fuel", withField(t, pistonJSON, "unusableGal", 57), "more than its tanks hold"},
		{"negative unusable fuel", withField(t, pistonJSON, "unusableGal", -1), "unusable fuel"},
		{
			"station weight",
			withField(t, pistonJSON, "stations", []map[string]any{{"name": "S", "lbs": -1}}),
			"station's weight",
		},
	} {
		_, err := aircraft.Parse([]byte(tc.js))
		if !errors.Is(err, aircraft.ErrInvalid) || !strings.Contains(err.Error(), tc.want) {
			t.Errorf("%s: %v, want %q", tc.name, err, tc.want)
		}
	}
}

// The strings are cleaned: on one line, without control or formatting
// characters, bounded; the registration in capitals of letters, digits and
// dashes; a tank or station without a name named by its number.
func TestParseCleans(t *testing.T) {
	t.Parallel()

	body := withField(t, pistonJSON, "title", "  Test\t\u202eTrainer\n<172> & \"Co\"\x00 ")
	body = withField(t, body, "atcId", " -d-exxx!- ")
	body = withField(t, body, "tanks", []map[string]any{{"name": "\u200b", "gal": 10}})
	body = withField(t, body, "stations", []map[string]any{
		{"name": "Pilot", "lbs": 1},
		{"name": "", "lbs": 0},
		{"name": strings.Repeat("é", 41), "lbs": 0},
	})
	body = withField(t, body, "unusableGal", 0)

	s := parse(t, body)
	if s.Title != `Test Trainer <172> & "Co"` || s.ATCID != "D-EXXX" ||
		s.Tanks[0].Name != "Tank 1" || s.Stations[1].Name != "Station 2" ||
		s.Stations[2].Name != strings.Repeat("é", 40) {
		t.Errorf("%+v", s)
	}

	// Long strings are cut, not refused: the ATC model to 128 bytes, the
	// names of loading points to 40 characters, without a space at the
	// end.
	long := withField(t, pistonJSON, "atcModel", strings.Repeat("x", 300))
	long = withField(t, long, "stations", []map[string]any{
		{"name": strings.Repeat("y", 39) + " zzz", "lbs": 0},
	})

	s = parse(t, long)
	if s.ATCModel != strings.Repeat("x", 128) || s.Stations[0].Name != strings.Repeat("y", 39) {
		t.Errorf("long: %+v", s)
	}

	// Cut at a character, within maxName bytes.
	s = parse(t, withField(t, pistonJSON, "title", strings.Repeat("ü", 120)))
	if s.Title != strings.Repeat("ü", 50) {
		t.Errorf("long title: %q", s.Title)
	}
}

// The ICAO type is the ATC MODEL's: itself, or at the end of a key of the
// sim's texts; anything else is none.
func TestType(t *testing.T) {
	t.Parallel()

	for model, want := range map[string]string{
		"C172":                             "C172",
		" be36 ":                           "BE36",
		"TT:ATCCOM.AC_MODEL C172.0.text":   "C172",
		"ATCCOM.AC_MODEL_DA40.0.text":      "DA40",
		"TT:ATCCOM.AC_MODEL.TBM9.0.text":   "TBM9",
		"TT:ATCCOM.AC_MODEL_DA40NG.0.text": "",
		"TT:ATCCOM.ATC_NAME C172.0.text":   "",
		"C172.0.text":                      "",
		"Cessna 172":                       "",
		"1234":                             "",
		"A":                                "",
		"C-72":                             "",
		"":                                 "",
	} {
		p := aircraft.New(parse(t, withField(t, pistonJSON, "atcModel", model)), nil)
		if p.Type != want {
			t.Errorf("%q: %q, want %q", model, p.Type, want)
		}
	}
}

// The fuel is avgas for a piston engine, but jet fuel for a diesel's,
// heavier, and a turbine's; of another engine type, the fuel's weight
// tells, else avgas.
func TestFuelType(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		engine    int
		lbsPerGal float64
		want, why string
	}{
		{0, 6, "AvGas100LL", "piston engine"},
		{0, 0, "AvGas100LL", "piston engine"},
		{0, 6.39, "AvGas100LL", "piston engine"},
		{0, 6.4, "JetA", "piston engine at 6.4 lb/gal, a diesel"},
		{0, 6.7, "JetA", "piston engine at 6.7 lb/gal, a diesel"},
		{1, 6.7, "JetA", "turbine"},
		{3, 0, "JetA", "turbine"},
		{5, 6, "JetA", "turbine"},
		{2, 6.7, "JetA", "by its weight, 6.7 lb/gal"},
		{4, 6, "AvGas100LL", "by its weight, 6.0 lb/gal"},
		{2, 0, "AvGas100LL", "no engine type"},
		{6, 0, "AvGas100LL", "electric engine, which SkyDemon has no fuel for"},
	} {
		body := withField(
			t,
			withField(t, pistonJSON, "engineType", tc.engine),
			"fuelLbsPerGal",
			tc.lbsPerGal,
		)
		p := aircraft.New(parse(t, body), nil)

		name := map[string]string{"AvGas100LL": "fuel AvGas 100LL (", "JetA": "fuel Jet A ("}[tc.want]

		// A placeholder is a default, to fill in from the handbook.
		placeholder := tc.engine == 6 || strings.HasPrefix(tc.why, "no engine type")

		listed := reportOf(p).FromSim
		if placeholder {
			listed = reportOf(p).Defaults
		}

		if p.FuelType != tc.want || !strings.Contains(strings.Join(listed, "|"), name+tc.why) {
			t.Errorf("%d at %v: %s, %q, want %s, %q", tc.engine, tc.lbsPerGal, p.FuelType,
				listed, tc.want, tc.why)
		}

		handbook := strings.Contains(strings.Join(reportOf(p).Handbook, "|"), "the fuel")
		if handbook != placeholder {
			t.Errorf("%d at %v: handbook %q", tc.engine, tc.lbsPerGal, reportOf(p).Handbook)
		}
	}
}

// reportOf is p's report without SimBrief.
func reportOf(p *aircraft.Profile) *aircraft.Result { return p.Report("") }

// A design cruise altitude below 1000 ft is taken as none: the profile's
// level is the default, 2000 ft, listed as one.
func TestLowCruiseAltitude(t *testing.T) {
	t.Parallel()

	for alt, known := range map[float64]bool{0: false, 140: false, 949: false, 950: true, 6000: true} {
		p := aircraft.New(parse(t, withField(t, pistonJSON, "cruiseAltFt", alt)), nil)

		fromSim := strings.Contains(strings.Join(reportOf(p).FromSim, "|"),
			"design cruise altitude")
		if fromSim != known || (!known && p.CruiseLevelFt != 2000) {
			t.Errorf("%v ft: level %d, from the sim %v", alt, p.CruiseLevelFt, fromSim)
		}
	}
}

// The unusable fuel is spread over the tanks by their capacity; without
// the sim's fuel weight, the burn is by the usual weight of the fuel
// taken: Jet A's 6.7 lb per gallon, avgas' 6.0.
func TestSpreadAndWeight(t *testing.T) {
	t.Parallel()

	body := withField(t, pistonJSON, "tanks", []map[string]any{
		{"name": "Big", "gal": 30}, {"name": "Small", "gal": 10},
	})
	body = withField(t, body, "unusableGal", 4)

	p := aircraft.New(parse(t, body), nil)
	if !near(p.Tanks[0].UnusableL, 3*3.785411784) || !near(p.Tanks[1].UnusableL, 3.785411784) {
		t.Errorf("unusable %+v", p.Tanks)
	}

	for _, tc := range []struct {
		engine int
		burn   float64
	}{{5, 670 / 6.7 * 3.785411784}, {0, 670 / 6.0 * 3.785411784}} {
		body := withField(t, withField(t, pistonJSON, "fuelLbsPerGal", 0), "fuelFlowPph", 670)

		p := aircraft.New(parse(t, withField(t, body, "engineType", tc.engine)), nil)
		if !near(p.CruiseBurnL, tc.burn) {
			t.Errorf("engine type %d: burn %v, want %v", tc.engine, p.CruiseBurnL, tc.burn)
		}
	}

	// A fuel weight no fuel has is taken as unknown, not divided by.
	for _, lbs := range []float64{0.001, 4.9, 8.1, 20} {
		body := withField(t, withField(t, pistonJSON, "fuelLbsPerGal", lbs), "fuelFlowPph", 60)

		p := aircraft.New(parse(t, body), nil)
		if !near(p.CruiseBurnL, 60/6.0*3.785411784) || p.FuelType != "AvGas100LL" {
			t.Errorf("%v lb/gal: burn %v, %s", lbs, p.CruiseBurnL, p.FuelType)
		}
	}
}

// A tank's default is its capacity less its unusable fuel as written,
// not 0.01 L above, as each rounded alone would make it.
func TestTankRounding(t *testing.T) {
	t.Parallel()

	body := withField(t, pistonJSON, "tanks", []map[string]any{{"name": "Tank", "gal": 1.1}})
	p := aircraft.New(parse(t, withField(t, body, "unusableGal", 0.1)), nil)

	want := `DefaultValue="3.78" Capacity="4.16" Unusable="0.38"`
	if data := p.XML(); !bytes.Contains(data, []byte(want)) {
		t.Errorf("want %s in %s", want, data)
	}
}

// file is the generated file's XML, as encoding/xml reads it, for what
// the route reader doesn't read.
type file struct {
	XMLName  xml.Name   `xml:"Aircraft"`
	Attrs    []xml.Attr `xml:",any,attr"`
	Climb    attrs      `xml:"ClimbProfile"`
	Descent  attrs      `xml:"DescentProfile"`
	Cruise   []cruise   `xml:"CruiseProfiles>CruiseProfile"`
	Tanks    []attrs    `xml:"LoadingPoints>FuelLoadingPoint"`
	Stations []attrs    `xml:"LoadingPoints>LoadingPoint"`
}

type attrs struct {
	Attrs []xml.Attr `xml:",any,attr"`
}

type cruise struct {
	Attrs   []xml.Attr `xml:",any,attr"`
	Entries []attrs    `xml:"Entry"`
}

// get is the attribute name of as, "?" without.
func get(as []xml.Attr, name string) string {
	for _, a := range as {
		if a.Name.Local == name {
			return a.Value
		}
	}

	return "?"
}

// readBack reads p's file as SkyDemonConnect reads SkyDemon's: as the
// aircraft a route refers to by its name and registration, found in the
// file SkyDemon would name it, with loads of each loading point.
func readBack(t *testing.T, p *aircraft.Profile, data []byte) flightplan.Route {
	t.Helper()

	var loads strings.Builder

	for _, tk := range p.Tanks {
		loads.WriteString(`<LoadingPoint Name="` + xmlText(t, tk.Name) + `" Weight="10.00" />`)
	}

	for _, s := range p.Seats {
		loads.WriteString(`<LoadingPoint Name="` + xmlText(t, s.Name) + `" Weight="1.00" />`)
	}

	plan := `<?xml version="1.0" encoding="utf-8"?><DivelementsFlightPlanner>` +
		`<AircraftReference Name="` + xmlText(t, p.Name) + `" Registration="` + p.Registration + `" />` +
		`<PrimaryRoute Start="N510000.00 E0070000.00" StartType="Aerodrome" Level="3000" ` +
		`CruiseProfile="MSFS estimate" Rules="Vfr">` +
		`<RhumbLineRoute To="N511000.00 E0071000.00" ToType="Aerodrome" Level="MSL" />` +
		`<WeightBalance>` + loads.String() + `</WeightBalance></PrimaryRoute></DivelementsFlightPlanner>`

	name := p.FileBase() + aircraft.Ext
	dir := fstest.MapFS{name: &fstest.MapFile{Data: data}}

	routes, errs, err := flightplan.ParseRoutes(strings.NewReader(plan), dir)
	if err != nil || len(errs) != 0 || len(routes) != 1 || routes[0].AircraftFile != name ||
		routes[0].AircraftErr != nil {
		t.Fatalf("%v, %v, %+v", err, errs, routes)
	}

	return routes[0]
}

// xmlText is s escaped for XML.
func xmlText(t *testing.T, s string) string {
	t.Helper()

	var b bytes.Buffer

	err := xml.EscapeText(&b, []byte(s))
	if err != nil {
		t.Fatal(err)
	}

	return b.String()
}

// near reports whether a and b are within a hundredth.
func near(a, b float64) bool { return math.Abs(a-b) < 0.01 }

// roundTrip is an aircraft of the sim's, its JSON, with SimBrief's
// equipment, nil for none, and what SkyDemonConnect reads back of its
// file.
type roundTrip struct {
	name      string
	js        string
	equipment *aircraft.Equipment
	aircraft  route.Aircraft
	profile   route.Profile
	cruise    route.CruiseEntry
	// climbKt and descentKt are indicated airspeeds.
	climbKt, descentKt float64
	ceiling            int
	seats              int
}

// The file is SkyDemon's XML, with a byte order mark and Windows' line
// ends, which SkyDemonConnect reads back to the values written: masses in
// kg, fuel in litres, speeds in kt, the sim's values where it gives them,
// the defaults else; every lever arm 0, the envelope empty.
func TestRoundTrip(t *testing.T) {
	t.Parallel()

	equipment := &aircraft.Equipment{
		COMNAV: "BDFGLORVY", Surveillance: "S", PBN: "B2C2D2O2S1", HexCode: "3C0001",
	}

	for _, tc := range []roundTrip{
		{
			"piston", pistonJSON, equipment,
			route.Aircraft{Name: "Test Trainer 172", Registration: "D-EXXX", Type: "C172"},
			route.Profile{
				EmptyKg: 762.04, MaxKg: 1156.67, FuelCapacity: 211.98, FuelUnusable: 11.36,
				FuelKgPerL: 0.7185,
			},
			route.CruiseEntry{LevelFt: 6000, Kt: 120, Burn: 32.18},
			74, 107.14, 10000, 4,
		},
		{
			"diesel", dieselJSON, nil,
			route.Aircraft{Name: "Test Diesel", Registration: "DEXXY", Type: "DA40"},
			route.Profile{EmptyKg: 816.47, MaxKg: 1149.86, FuelCapacity: 151.42, FuelKgPerL: 0.80},
			route.CruiseEntry{LevelFt: 2000},
			0, 0, 10000, 0,
		},
		{
			"turboprop", turbineJSON, nil,
			route.Aircraft{Name: "Test Turboprop", Registration: "N123TP", Type: ""},
			route.Profile{
				EmptyKg: 2041.17, MaxKg: 3379.26, FuelCapacity: 1135.62, FuelUnusable: 22.71,
				FuelKgPerL: 0.80,
			},
			route.CruiseEntry{LevelFt: 25000, Kt: 260, Burn: 227.13},
			124, 173.33, 25000, 2,
		},
	} {
		p := aircraft.New(parse(t, tc.js), tc.equipment)
		data := p.XML()

		if !bytes.HasPrefix(
			data,
			[]byte("\uFEFF<?xml version=\"1.0\" encoding=\"utf-8\"?>\r\n<Aircraft "),
		) ||
			bytes.Count(data, []byte("\n")) != bytes.Count(data, []byte("\r\n")) {
			t.Errorf("%s: starts %q", tc.name, data[:60])
		}

		r := readBack(t, p, data)
		tc.checkProfile(t, &r)
		tc.checkPerformance(t, r.Performance)
		tc.checkLoads(t, &r, len(p.Tanks))
		checkFile(t, tc.name, data, p)
	}
}

// checkProfile checks r's aircraft, masses, fuel and equipment.
func (tc *roundTrip) checkProfile(t *testing.T, r *flightplan.Route) {
	t.Helper()

	got := r.Profile
	if r.Aircraft != tc.aircraft || got == nil || !near(got.EmptyKg, tc.profile.EmptyKg) ||
		!near(got.MaxKg, tc.profile.MaxKg) || got.EnvelopeMaxKg != 0 ||
		!near(got.FuelCapacity, tc.profile.FuelCapacity) ||
		!near(
			got.FuelUnusable,
			tc.profile.FuelUnusable,
		) || got.FuelKgPerL != tc.profile.FuelKgPerL {
		t.Errorf("%s: %+v %+v", tc.name, r.Aircraft, got)
	}

	// Without a Mode S address, 000000, as SkyDemon saves it.
	want := flightplan.Equipment{HexCode: "000000", MaxWeightKg: r.Equipment.MaxWeightKg}
	if eq := tc.equipment; eq != nil {
		want = flightplan.Equipment{
			COMNAV: eq.COMNAV, Surveillance: eq.Surveillance, PBN: eq.PBN, HexCode: eq.HexCode,
			MaxWeightKg: r.Equipment.MaxWeightKg,
		}
	}

	if r.Equipment != want || !near(r.Equipment.MaxWeightKg, tc.profile.MaxKg) ||
		!r.FuelUnitKnown || r.FuelMass {
		t.Errorf("%s: equipment %+v, fuel by mass %v", tc.name, r.Equipment, r.FuelMass)
	}
}

// checkPerformance checks perf against the cruise, the climb's and the
// descent's speeds and the defaults, but for the rates, see TestSlopes.
func (tc *roundTrip) checkPerformance(t *testing.T, perf *flightplan.Performance) {
	t.Helper()

	if perf == nil || perf.Cruise != "MSFS estimate" || perf.CruiseMissing || !perf.TrueAirspeed ||
		len(perf.Entries) != 1 || perf.Entries[0].LevelFt != tc.cruise.LevelFt ||
		!near(perf.Entries[0].Kt, tc.cruise.Kt) || !near(perf.Entries[0].Burn, tc.cruise.Burn) {
		t.Errorf("%s: cruise %+v", tc.name, perf)

		return
	}

	if perf.ClimbKIAS != tc.climbKt || !near(perf.ClimbBurn, tc.cruise.Burn*1.25) ||
		!near(perf.DescentKIAS, tc.descentKt) || !near(perf.DescentBurn, tc.cruise.Burn) ||
		perf.CeilingFt != tc.ceiling || !near(perf.TaxiFuel, 7.57) {
		t.Errorf("%s: performance %+v", tc.name, perf)
	}
}

// checkLoads checks that r's loads of the tanks, the first of them, are
// tanks, and the seats' and holds' payload.
func (tc *roundTrip) checkLoads(t *testing.T, r *flightplan.Route, tanks int) {
	t.Helper()

	if len(r.Loads) != tanks+tc.seats {
		t.Fatalf("%s: loads %+v", tc.name, r.Loads)
	}

	for i, l := range r.Loads {
		if l.Fuel != (i < tanks) {
			t.Errorf("%s: load %+v", tc.name, l)
		}
	}
}

// checkFile checks what the route reader doesn't read of data, p's file:
// every lever arm 0, the envelope empty, the tanks full of usable fuel,
// the seats and holds at their weights, the defaults.
func checkFile(t *testing.T, name string, data []byte, p *aircraft.Profile) {
	t.Helper()

	var f file

	err := xml.Unmarshal(bytes.TrimPrefix(data, []byte("\uFEFF")), &f)
	if err != nil {
		t.Fatalf("%s: %v", name, err)
	}

	for attr, want := range map[string]string{
		"AirframeType": "Aeroplane", "WeightBalanceType": "Standard", "EnvelopeType": "DatumDistance",
		"Envelope": "", "EmptyArmLon": "0.00", "FuelMeasurementType": "Volume",
		"FuelMeasurementVolumeType": "USGallons", "FuelContingency": "0.05", "HoldingMinutes": "45",
		"LandingFuel": "3.785412", "TaxiFuel": "7.570824", "GlideRatio": "0.00", "DefaultLevel": "2000",
		"MaxFuel": maxFuel(p), "AlternateFuelType": "None",
	} {
		if got := get(f.Attrs, attr); got != want {
			t.Errorf("%s: %s=%q, want %q", name, attr, got, want)
		}
	}

	if len(f.Tanks) != len(p.Tanks) || len(f.Stations) != len(p.Seats) || len(f.Cruise) != 1 {
		t.Fatalf("%s: %+v", name, f)
	}

	for i, tank := range f.Tanks {
		capacity := cents(p.Tanks[i].CapacityL)
		usable := capacity - cents(p.Tanks[i].UnusableL)

		if get(tank.Attrs, "LeverArm") != "0.00" || get(tank.Attrs, "LeverArmLat") != "0.00" ||
			get(
				tank.Attrs,
				"Name",
			) != p.Tanks[i].Name || get(tank.Attrs, "Capacity") != two(capacity) ||
			get(tank.Attrs, "DefaultValue") != two(usable) {
			t.Errorf("%s: tank %v", name, tank.Attrs)
		}
	}

	for i, s := range f.Stations {
		if get(s.Attrs, "LeverArm") != "0.00" || get(s.Attrs, "Name") != p.Seats[i].Name ||
			get(s.Attrs, "DefaultValue") != two(p.Seats[i].Kg) {
			t.Errorf("%s: station %v", name, s.Attrs)
		}
	}
}

// maxFuel is the MaxFuel p's file has: all tanks hold, in litres.
func maxFuel(p *aircraft.Profile) string {
	total := 0.0
	for _, tk := range p.Tanks {
		total += tk.CapacityL
	}

	return strconv.FormatFloat(total, 'f', 6, 64)
}

// two is v with two decimals, as the loading points have it.
func two(v float64) string { return strconv.FormatFloat(v, 'f', 2, 64) }

func cents(v float64) float64 { return math.Round(v*100) / 100 }

// The strings of the sim, hostile or not, stay text in the file: escaped,
// they read back as written, and loading points of the same name get a
// number, as SkyDemon tells them by their names.
func TestHostileNames(t *testing.T) {
	t.Parallel()

	body := withField(t, pistonJSON, "title", `A" Name="X"/><Evil x="&amp;`)
	body = withField(t, body, "stations", []map[string]any{
		{
			"name": "Seat",
			"lbs":  0,
		},
		{"name": "Seat", "lbs": 0},
		{"name": "Left main tank", "lbs": 0},
	})

	p := aircraft.New(parse(t, body), nil)
	data := p.XML()

	r := readBack(t, p, data)
	if r.Aircraft.Name != `A" Name="X"/><Evil x="&amp;` {
		t.Errorf("name %q", r.Aircraft.Name)
	}

	var f file

	err := xml.Unmarshal(bytes.TrimPrefix(data, []byte("\uFEFF")), &f)
	if err != nil {
		t.Fatal(err)
	}

	names := make([]string, 0, len(f.Stations))
	for _, s := range f.Stations {
		names = append(names, get(s.Attrs, "Name"))
	}

	if strings.Join(names, "|") != "Seat|Seat 2|Left main tank 2" ||
		bytes.Contains(data, []byte("<Evil")) {
		t.Errorf("stations %q", names)
	}

	// Its file's name has nothing Windows refuses.
	if base := p.FileBase(); base != `A_ Name=_X____Evil x=_&amp; (D-EXXX)` {
		t.Errorf("file %q", base)
	}
}

// The file is named as SkyDemon names its aircraft, one space before the
// registration in parentheses, without what Windows can't hold, and
// without dots or spaces at the end.
func TestFileBase(t *testing.T) {
	t.Parallel()

	for title, want := range map[string]string{
		"Test Trainer 172":  "Test Trainer 172 (D-EXXX)",
		"Test Trainer 172 ": "Test Trainer 172 (D-EXXX)",
		"Test/Trainer: 1?":  "Test_Trainer_ 1_ (D-EXXX)",
		"":                  "MSFS C172 (D-EXXX)",
		"CON.x":             "_CON.x (D-EXXX)",
		"com1 .2":           "_com1 .2 (D-EXXX)",
		"CON":               "CON (D-EXXX)",
	} {
		p := aircraft.New(parse(t, withField(t, pistonJSON, "title", title)), nil)
		if got := p.FileBase(); got != want {
			t.Errorf("%q: %q, want %q", title, got, want)
		}
	}

	js := withField(t, withField(t, pistonJSON, "title", ""), "atcModel", "")
	if got := aircraft.New(parse(t, js), nil).FileBase(); got != "MSFS aircraft (D-EXXX)" {
		t.Errorf("no title nor type: %q", got)
	}
}

// rel is the folder Save saves into below the Documents folder.
const rel = "SkyDemonConnect" + string(filepath.Separator) + "Aircraft"

// Save makes the folders, and never writes over a file: the next free
// number goes, up to 99.
func TestSave(t *testing.T) {
	t.Parallel()

	root := t.TempDir()
	dir := filepath.Join(root, rel)

	for i, want := range []string{"Plane (D-EXXX).aircraft", "Plane (D-EXXX) 2.aircraft"} {
		name, err := aircraft.Save(root, rel, "Plane (D-EXXX)", []byte{byte('a' + i)})
		if err != nil || name != want {
			t.Fatalf("%q, %v, want %q", name, err, want)
		}
	}

	// A file of another program's in between is left alone.
	other := filepath.Join(dir, "Plane (D-EXXX) 3.aircraft")

	err := os.WriteFile(other, []byte("mine"), 0o600)
	if err != nil {
		t.Fatal(err)
	}

	name, err := aircraft.Save(root, rel, "Plane (D-EXXX)", []byte("c"))
	if err != nil || name != "Plane (D-EXXX) 4.aircraft" {
		t.Errorf("%q, %v", name, err)
	}

	for file, want := range map[string]string{
		"Plane (D-EXXX).aircraft": "a", "Plane (D-EXXX) 2.aircraft": "b",
		"Plane (D-EXXX) 3.aircraft": "mine", "Plane (D-EXXX) 4.aircraft": "c",
	} {
		b, err := os.ReadFile(filepath.Join(dir, file))
		if err != nil || string(b) != want {
			t.Errorf("%s: %q, %v", file, b, err)
		}
	}

	// Every name taken: none free.
	for n := 5; n <= 99; n++ {
		_, err := aircraft.Save(root, rel, "Plane (D-EXXX)", []byte("x"))
		if err != nil {
			t.Fatal(err)
		}
	}

	_, err = aircraft.Save(root, rel, "Plane (D-EXXX)", []byte("x"))
	if !errors.Is(err, fileio.ErrNoFreeName) {
		t.Errorf("all taken: %v", err)
	}

	// Never outside root.
	_, err = aircraft.Save(root, "..", "Plane (D-EXXX)", []byte("x"))
	if err == nil {
		t.Error("outside: no error")
	}
}

// No folder below root that is a link, at any level, nor a file, is saved
// into or made a folder in.
func TestSaveNotIntoLink(t *testing.T) {
	t.Parallel()

	for _, linked := range []string{"SkyDemonConnect", rel} {
		root := t.TempDir()
		target := filepath.Join(t.TempDir(), "elsewhere")

		err := os.MkdirAll(filepath.Dir(filepath.Join(root, linked)), 0o700)
		if err == nil {
			err = os.Mkdir(target, 0o700)
		}

		if err != nil {
			t.Fatal(err)
		}

		err = os.Symlink(target, filepath.Join(root, linked))
		if err != nil {
			t.Skipf("no links: %v", err)
		}

		_, err = aircraft.Save(root, rel, "Plane (D-EXXX)", []byte("x"))
		if !errors.Is(err, fileio.ErrNotDir) || !strings.Contains(err.Error(), "a link") {
			t.Errorf("%s a link: %v", linked, err)
		}

		entries, _ := os.ReadDir(target)
		if len(entries) != 0 {
			t.Errorf("%s a link: made through it: %v", linked, entries)
		}
	}

	root := t.TempDir()

	err := os.WriteFile(filepath.Join(root, "SkyDemonConnect"), nil, 0o600)
	if err != nil {
		t.Fatal(err)
	}

	_, err = aircraft.Save(root, rel, "Plane (D-EXXX)", []byte("x"))
	if err == nil {
		t.Error("below a file: no error")
	}

	_, err = aircraft.Save(filepath.Join(root, "missing"), rel, "Plane (D-EXXX)", []byte("x"))
	if err == nil || !strings.HasPrefix(err.Error(), "make ") {
		t.Error("without the root: no error")
	}
}

// The report says what came from the sim, from SimBrief, what are defaults
// and what needs the handbook.
func TestReport(t *testing.T) {
	t.Parallel()

	equipment := &aircraft.Equipment{
		COMNAV:       "BDFGLORVY",
		Surveillance: "S",
		PBN:          "B2C2D2O2S1",
		HexCode:      "3C0001",
	}
	r := aircraft.New(parse(t, pistonJSON), equipment).Report("")

	for _, tc := range []struct {
		lines []string
		want  string
	}{
		{r.FromSim, `name "Test Trainer 172", registration D-EXXX`},
		{r.FromSim, "empty weight 762 kg, maximum mass 1,157 kg"},
		{r.FromSim, "fuel AvGas 100LL (piston engine)"},
		{r.FromSim, "ICAO type C172"},
		{r.FromSim, "2 tanks holding 212.0 L (56.0 gal), 11.4 L of it unusable"},
		{r.FromSim, "4 seats or holds at their weights now: Pilot, Copilot, Rear passengers, Baggage"},
		{r.FromSim, "design cruise altitude 6,000 ft"},
		{r.FromSim, `cruise speed 120 kt true, as the profile "MSFS estimate"`},
		{r.FromSim, "cruise burn 32.2 L/h (8.5 gal/h)"},
		{r.FromSim, "climb speed 74 kt"},
		{r.FromSimBrief, "equipment BDFGLORVY/S"},
		{r.FromSimBrief, "PBN B2C2D2O2S1"},
		{r.FromSimBrief, "Mode S address 3C0001"},
		{r.Defaults, "taxi fuel 2 gal, landing fuel 1 gal"},
		{r.Defaults, "reserve: 45 minutes holding, 5 % contingency"},
		{r.Defaults, "service ceiling 10,000 ft, default level 2,000 ft"},
		{r.Handbook, "every lever arm, all 0, and the envelope, empty"},
	} {
		if !strings.Contains(strings.Join(tc.lines, "\n"), tc.want) {
			t.Errorf("no %q in %q", tc.want, tc.lines)
		}
	}

	if r.SimBrief != "" || strings.Contains(strings.Join(r.Handbook, "\n"), "equipment") {
		t.Errorf("with SimBrief's: %+v", r)
	}

	// Only what SimBrief gave.
	r = aircraft.New(parse(t, pistonJSON), &aircraft.Equipment{PBN: "S1"}).Report("")
	if strings.Join(r.FromSimBrief, "|") != "PBN S1" {
		t.Errorf("PBN only: %q", r.FromSimBrief)
	}

	// Without SimBrief's, nor the sim's speeds, type and tanks: the
	// handbook says them.
	bare := withField(t, withField(t, dieselJSON, "tanks", nil), "atcModel", "")
	r = aircraft.New(parse(t, bare), nil).Report("no SimBrief user set up")

	for _, want := range []string{
		"the ICAO type", "the cruise speed", "the fuel burn",
		"the climb speed, without which no climb is counted", "the equipment",
	} {
		if !strings.Contains(strings.Join(r.Handbook, "\n"), want) {
			t.Errorf("no %q in %q", want, r.Handbook)
		}
	}

	if r.SimBrief != "no SimBrief user set up" || len(r.FromSimBrief) != 0 ||
		!strings.Contains(strings.Join(r.FromSim, "\n"), "no fuel tanks") ||
		!strings.Contains(strings.Join(r.FromSim, "\n"), "no payload stations") ||
		!strings.Contains(strings.Join(r.Defaults, "\n"), "the cruise profile at 2,000 ft") {
		t.Errorf("without: %+v", r)
	}

	// One of each.
	one := withField(t, pistonJSON, "tanks", []map[string]any{{"name": "Tank", "gal": 10}})
	one = withField(t, withField(t, one, "unusableGal", 0), "stations",
		[]map[string]any{{"name": "P", "lbs": 0}})

	r = aircraft.New(parse(t, one), nil).Report("")
	if s := strings.Join(r.FromSim, "\n"); !strings.Contains(s, "1 tank holding") ||
		!strings.Contains(s, "1 seat or hold at") {
		t.Errorf("one: %q", r.FromSim)
	}
}

// The climb and the descent are made up by the engine type: a turboprop, a
// helicopter's turbine with it, and a jet have their own, all others those
// of a light piston aircraft. The file has what the report says.
func TestSlopes(t *testing.T) {
	t.Parallel()

	type slopes struct {
		fpm, fpmCeiling, burning float64
		report                   string
	}

	light := slopes{
		500, 100, 1.25,
		"climb at 500 fpm, 100 fpm at the ceiling, burning 1.25 times the cruise burn; " +
			"descent at 500 fpm and the cruise's indicated speed and burn",
	}
	turboprop := slopes{
		1000, 500, 1.25,
		"climb at 1000 fpm, 500 fpm at the ceiling, burning 1.25 times the cruise burn; " +
			"descent at 1000 fpm and the cruise's indicated speed and burn",
	}
	jet := slopes{
		1500, 1000, 2,
		"climb at 1500 fpm, 1000 fpm at the ceiling, burning 2 times the cruise burn; " +
			"descent at 1500 fpm and the cruise's indicated speed and burn",
	}

	for _, tc := range []struct {
		name   string
		engine int
		want   slopes
	}{
		{"piston", 0, light},
		{"jet", 1, jet},
		{"none", 2, light},
		{"helicopter's turbine", 3, turboprop},
		{"unsupported", 4, light},
		{"turboprop", 5, turboprop},
		{"electric", 6, light},
	} {
		p := aircraft.New(parse(t, withField(t, turbineJSON, "engineType", tc.engine)), nil)

		perf := readBack(t, p, p.XML()).Performance
		if perf.ClimbFpm != tc.want.fpm || perf.ClimbFpmCeiling != tc.want.fpmCeiling ||
			!near(perf.ClimbBurn, p.CruiseBurnL*tc.want.burning) ||
			perf.ClimbBurnCeiling != perf.ClimbBurn || perf.DescentFpm != tc.want.fpm ||
			!near(perf.DescentBurn, p.CruiseBurnL) {
			t.Errorf("%s: %+v", tc.name, perf)
		}

		if got := reportOf(p).Defaults; !slices.Contains(got, tc.want.report) {
			t.Errorf("%s: no %q in %q", tc.name, tc.want.report, got)
		}
	}
}

// SimBrief's equipment goes into the profile only for the sim's aircraft:
// the same type, and the same registration whatever its dashes and case;
// the same registration of another type is another aircraft.
func TestFromSimBrief(t *testing.T) {
	t.Parallel()

	sim := parse(t, pistonJSON)
	full := simbrief.Airframe{
		ICAO: "C172", Registration: "DEXXX", COMNAV: "SBDFGRY", Surveillance: "S",
		PBN: "B2C2D2O2S1", HexCode: "3C0001",
	}

	got, why := aircraft.FromSimBrief(sim, &full)
	if why != "" || got == nil || *got != (aircraft.Equipment{
		COMNAV: "BDFGLORVY", Surveillance: "S", PBN: "B2C2D2O2S1", HexCode: "3C0001",
	}) {
		t.Errorf("match: %+v, %q", got, why)
	}

	for _, tc := range []struct {
		name string
		sim  string
		a    simbrief.Airframe
		want string
	}{
		{
			"other type", pistonJSON, with(full, func(a *simbrief.Airframe) { a.ICAO = "DA40" }),
			"is for DA40 DEXXX, not the sim's C172 D-EXXX",
		},
		{
			"other registration", pistonJSON, with(full, func(a *simbrief.Airframe) { a.Registration = "D-EXXY" }),
			"is for C172 D-EXXY",
		},
		{
			"no type in the sim", withField(t, pistonJSON, "atcModel", "Cessna"), full,
			"the sim gives no ICAO type",
		},
		{
			"no type in SimBrief", pistonJSON, with(full, func(a *simbrief.Airframe) { a.ICAO = "" }),
			"names no aircraft type or registration",
		},
		{
			"no registration in SimBrief", pistonJSON,
			with(full, func(a *simbrief.Airframe) { a.Registration = "" }), "names no aircraft type",
		},
		{
			"no equipment", pistonJSON,
			simbrief.Airframe{ICAO: "C172", Registration: "d-exxx"},
			"gives no equipment",
		},
	} {
		got, why := aircraft.FromSimBrief(parse(t, tc.sim), &tc.a)
		if got != nil || !strings.Contains(why, tc.want) {
			t.Errorf("%s: %+v, %q, want %q", tc.name, got, why, tc.want)
		}
	}

	// Any part of it is taken.
	got, why = aircraft.FromSimBrief(
		sim,
		&simbrief.Airframe{ICAO: "C172", Registration: "D-EXXX", PBN: "S1"},
	)
	if got == nil || why != "" || got.PBN != "S1" || got.COMNAV != "" {
		t.Errorf("PBN only: %+v, %q", got, why)
	}
}

// with is a changed by change.
func with(a simbrief.Airframe, change func(*simbrief.Airframe)) simbrief.Airframe {
	change(&a)

	return a
}

// Item 10a becomes SkyDemon's Equipment1: its codes in order, each once,
// S as L, O and V, a code of a letter and a digit kept whole.
func TestEquipment1(t *testing.T) {
	t.Parallel()

	sim := parse(t, pistonJSON)

	for item, want := range map[string]string{
		"SBDFGRY":  "BDFGLORVY",
		"SDFGY":    "DFGLOVY",
		"SE2J1GRY": "E2GJ1LORVY",
		"LOVS":     "LOV",
		"N":        "N",
		"GB1":      "B1G",
		"S-D/F 1":  "DFLOV",
		"":         "",
	} {
		eq, _ := aircraft.FromSimBrief(sim, &simbrief.Airframe{
			ICAO: "C172", Registration: "D-EXXX", COMNAV: item, Surveillance: "S",
		})
		if eq == nil || eq.COMNAV != want {
			t.Errorf("%q: %+v, want %q", item, eq, want)
		}
	}
}

// The loading points' names: on one line, without invisible characters,
// at most 40 characters, one without named by its number, each once, the
// tanks first; made again, the same.
func TestPointNames(t *testing.T) {
	t.Parallel()

	tanks, stations := aircraft.PointNames(
		[]string{"Left main tank", "", "Left main tank"},
		[]string{
			"Pilot", "Pilot", "", "Left main tank", " Rear \t seats\u2028", "Bench\u200b seat",
			strings.Repeat("ü", 45), strings.Repeat("y", 39) + " z", "Pilot 2", "\u202e",
		},
	)

	wantTanks := []string{"Left main tank", "Tank 2", "Left main tank 2"}
	wantStations := []string{
		"Pilot", "Pilot 2", "Station 3", "Left main tank 3", "Rear seats", "Bench seat",
		strings.Repeat("ü", 40), strings.Repeat("y", 39), "Pilot 2 2", "Station 10",
	}

	if !slices.Equal(tanks, wantTanks) || !slices.Equal(stations, wantStations) {
		t.Errorf("%q %q", tanks, wantTanks)
		t.Errorf("%q %q", stations, wantStations)
	}

	// Ten and more of a long name fit their numbers in.
	_, long := aircraft.PointNames(nil, slices.Repeat([]string{strings.Repeat("x", 38)}, 12))
	if long[1] != strings.Repeat("x", 38)+" 2" || long[11] != strings.Repeat("x", 37)+" 12" {
		t.Errorf("long: %q", long)
	}

	if _, again := aircraft.PointNames(nil, long); !slices.Equal(again, long) {
		t.Errorf("long again: %q", again)
	}

	again, againStations := aircraft.PointNames(tanks, stations)
	if !slices.Equal(again, tanks) || !slices.Equal(againStations, stations) {
		t.Errorf("again: %q %q", again, againStations)
	}

	// What wasn't UTF-8, or a lone surrogate, which JSON gives as U+FFFD,
	// is a space.
	body := withField(t, pistonJSON, "stations", []map[string]any{{"name": "a\xffb", "lbs": 0}})
	body = strings.Replace(body, `"a\ufffdb"`, `"a\ud800b \udc00"`, 1)

	if s := parse(t, body); s.Stations[0].Name != "a b" {
		t.Errorf("surrogate: %q of %s", s.Stations[0].Name, body)
	}
}

// Invisible tells control and formatting characters, not text.
func TestInvisible(t *testing.T) {
	t.Parallel()

	for r, want := range map[rune]bool{
		0: true, '\n': true, 0x7f: true, 0x85: true, 0xad: true, 0x61c: true, 0x180e: true,
		0x200b: true, 0x200f: true, 0x202a: true, 0x202e: true, 0x2060: true, 0x206f: true,
		0xfeff: true, 0xfff9: true, 0xfffd: true, 0xffff: true,
		' ': false, 'a': false, 0xa0: false, 0xe9: false, 0x200a: false, 0x2010: false,
		0x2029: false, 0x202f: false, 0x2070: false, 0xfff8: false, 0x1f6e9: false,
	} {
		if aircraft.Invisible(r) != want {
			t.Errorf("U+%04X: %v", r, !want)
		}
	}
}

package flightplan_test

import (
	"bytes"
	"math"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"testing"
	"testing/fstest"

	"github.com/saschagrunert/skydemon-connect/internal/flightplan"
	"github.com/saschagrunert/skydemon-connect/internal/route"
)

func TestPosition(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		lat, lon float64
		want     string
	}{
		{50.865917, 7.142744, "N505157.30 E0070833.88"},
		{0, 0, "N000000.00 E0000000.00"},
		{-33.946111, -118.408333, "S335646.00 W1182430.00"},
		{90, 180, "N900000.00 E1800000.00"},
		// Seconds rounded up to the next minute and degree.
		{50.9999999, 6.9999999, "N510000.00 E0070000.00"},
		// Rounded to zero: no S or W.
		{-0.000001, -0.000001, "N000000.00 E0000000.00"},
	} {
		if got := flightplan.Position(tc.lat, tc.lon); got != tc.want {
			t.Errorf("%v %v: %s, want %s", tc.lat, tc.lon, got, tc.want)
		}
	}
}

// testRoute is a route at 3500 ft, with a point south and west and a
// leg at another level.
func testRoute() flightplan.Route {
	return flightplan.Route{
		Points: []flightplan.Point{
			{Lat: 50.865917, Lon: 7.142744, Type: "Aerodrome"},
			{Lat: 50.560556, Lon: 7.174722, LevelFt: 3500, Type: "Unknown"},
			{Lat: -50.822667, Lon: -6.636528, LevelFt: 3500, Type: "RadioAid"},
			{Lat: 51.230361, Lon: 6.504500, LevelFt: 4500, Type: "Aerodrome"},
		},
		LevelFt: 3500,
	}
}

// testAircraftDir is SkyDemon's folder of aircraft, with D-EXXX in a
// file named otherwise than SkyDemon names it.
func testAircraftDir() fstest.MapFS {
	return fstest.MapFS{
		"Other (D-EYYY).aircraft": {
			Data: []byte(`<Aircraft Name="Other" Registration="D-EYYY" />`),
		},
		"renamed.aircraft": {
			Data: []byte(`<Aircraft Name="Diamond DA40D" Registration="D-EXXX" Type="DA40" />`),
		},
		"broken.aircraft": {Data: []byte(`<Aircraft`)},
		"notes.txt":       {Data: []byte(`D-EXXX`)},
	}
}

// A route written reads back as its points, types and levels, IFR or
// VFR, with the aircraft it refers to found in SkyDemon's folder, as
// ParseRoutes finds a route's aircraft.
func TestFormatRoundTrip(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		name     string
		vfr      bool
		aircraft *route.Aircraft
	}{
		{"VFR, no aircraft", true, nil},
		{"IFR, aircraft", false, &route.Aircraft{Name: "Diamond DA40D", Registration: "D-EXXX"}},
	} {
		want := testRoute()
		want.VFR = tc.vfr

		if tc.aircraft != nil {
			want.Aircraft, want.AircraftReferred = *tc.aircraft, true
		}

		b := flightplan.Format(&want)

		r, err := parsePlanWith(bytes.NewReader(b), testAircraftDir())
		if err != nil {
			t.Fatalf("%s: %v\n%s", tc.name, err, b)
		}

		if len(r.Points) != len(want.Points) || r.VFR != tc.vfr || r.LevelFt != want.LevelFt ||
			r.FlightLevel {
			t.Fatalf("%s: %+v", tc.name, r)
		}

		for i, pt := range r.Points {
			w := want.Points[i]
			// SkyDemon's hundredth of a second.
			if math.Abs(pt.Lat-w.Lat) > 1.0/360000 || math.Abs(pt.Lon-w.Lon) > 1.0/360000 ||
				pt.Type != w.Type || pt.LevelFt != w.LevelFt || pt.LevelAtEnd {
				t.Errorf("%s: point %d %+v, want %+v", tc.name, i, pt, w)
			}
		}

		switch {
		case tc.aircraft == nil && (r.AircraftReferred || r.Aircraft.Registration != ""):
			t.Errorf("%s: aircraft %+v", tc.name, r.Aircraft)
		case tc.aircraft != nil && (r.AircraftFile != "renamed.aircraft" ||
			r.Aircraft.Type != "DA40"):
			t.Errorf("%s: aircraft %+v from %q, %v", tc.name, r.Aircraft, r.AircraftFile,
				r.AircraftErr)
		}
	}
}

// Several routes are written as SkyDemon saves a plan of several
// flights: the first as the PrimaryRoute, with the aircraft's reference,
// each after it as a Route, with its own level, rules, cruise profile, if
// any, and weight and balance; a route without points is left out.
// ParseRoutes reads them back in their order.
func TestFormatRoutes(t *testing.T) {
	t.Parallel()

	first := testRoute()
	first.Aircraft, first.AircraftReferred = route.Aircraft{
		Name:         "Diamond DA40D",
		Registration: "D-EXXX",
	}, true
	first.Loads = []route.Load{{Name: "Main", Fuel: true, Amount: 120}, {Name: "Pilot", Amount: 80}}
	first.CruiseProfile = "75 % (25/2500)"

	second := flightplan.Route{
		Points: []flightplan.Point{
			{Lat: 51.230361, Lon: 6.5045, Type: "Aerodrome"},
			{Lat: 51.289453, Lon: 6.766775, LevelFt: 5500, FlightLevel: true, Type: "Aerodrome"},
		},
		LevelFt: 5500, FlightLevel: true, VFR: true,
		Loads: []route.Load{{Name: "Main", Fuel: true, Amount: 60}, {Name: "Pilot", Amount: 80}},
		// Only the first's reference is written.
		Aircraft: route.Aircraft{Name: "Other"}, AircraftReferred: true,
	}

	b := flightplan.FormatRoutes(&first, &flightplan.Route{}, &second)
	text := string(b)

	if strings.Count(text, "<AircraftReference ") != 1 ||
		!strings.Contains(text, "  </PrimaryRoute>\n  <Route CourseType=") ||
		!strings.HasSuffix(text, "  </Route>\n</DivelementsFlightPlanner>\n") {
		t.Errorf("file\n%s", b)
	}

	routes, skipped, err := flightplan.ParseRoutes(bytes.NewReader(b), testAircraftDir())
	if err != nil || len(skipped) != 0 || len(routes) != 2 {
		t.Fatalf("%+v, %v, %v\n%s", routes, skipped, err, b)
	}

	if r := routes[0]; r.LevelFt != 3500 || r.VFR || len(r.Points) != 4 ||
		r.Loads[0].Amount != 120 || r.Aircraft.Type != "DA40" ||
		r.CruiseProfile != "75 % (25/2500)" ||
		!strings.Contains(text, `Level="3500" CruiseProfile="75 % (25/2500)" Rules="Mixed"`) {
		t.Errorf("first %+v", r)
	}

	if r := routes[1]; r.Number != 2 || r.LevelFt != 5500 || !r.FlightLevel || !r.VFR ||
		len(r.Points) != 2 || r.Loads[0].Amount != 60 || r.Aircraft.Registration != "D-EXXX" ||
		r.CruiseProfile != "" || !strings.Contains(text, `Level="FL55" Rules="Vfr" PlannedFuel="60.000000">`) {
		t.Errorf("second %+v", r)
	}

	// One route is Format's file.
	if !bytes.Equal(flightplan.FormatRoutes(&first), flightplan.Format(&first)) {
		t.Error("one route differs from Format's")
	}

	if got := string(flightplan.FormatRoutes()); !strings.HasSuffix(got,
		"<DivelementsFlightPlanner>\n</DivelementsFlightPlanner>\n") {
		t.Errorf("none: %s", got)
	}
}

// The aircraft's name and registration, the cruise profile and the
// points' types are escaped.
func TestFormatEscapes(t *testing.T) {
	t.Parallel()

	escaped := testRoute()
	escaped.Aircraft = route.Aircraft{Name: `A "B" & <C>`, Registration: "D-E"}
	escaped.AircraftReferred = true
	escaped.CruiseProfile = `"Eco" & <75 %>`
	escaped.Points[1].Type = `<x y="1">`

	b := flightplan.Format(&escaped)

	r, err := parsePlan(bytes.NewReader(b))
	if err != nil || r.Aircraft.Name != `A "B" & <C>` || r.Aircraft.Registration != "D-E" ||
		r.CruiseProfile != `"Eco" & <75 %>` || r.Points[1].Type != `<x y="1">` {
		t.Errorf("%+v, %v\n%s", r.Aircraft, err, b)
	}
}

// A route without points is the file's element alone, which reads as no
// route.
func TestFormatEmpty(t *testing.T) {
	t.Parallel()

	b := flightplan.Format(&flightplan.Route{})

	if !strings.HasSuffix(string(b), "<DivelementsFlightPlanner>\n</DivelementsFlightPlanner>\n") {
		t.Errorf("%s", b)
	}

	_, err := parsePlan(bytes.NewReader(b))
	if err == nil {
		t.Error("parsed")
	}
}

// Levels are written as SkyDemon writes them: a flight level as FL55, a
// leg at the route's level, or at none, as MSL, which moves with it, and
// read back alike.
func TestFormatLevels(t *testing.T) {
	t.Parallel()

	plan := flightplan.Route{
		Points: []flightplan.Point{
			{Lat: 51, Lon: 14, Type: "Aerodrome"},
			{Lat: 51.1, Lon: 14, LevelFt: 5500, FlightLevel: true, Type: "Unknown"},
			{Lat: 51.2, Lon: 14, LevelFt: 5500, Type: "Unknown"},
			{Lat: 51.3, Lon: 14, LevelFt: 6500, FlightLevel: true, Type: "Unknown"},
			{Lat: 51.35, Lon: 14, LevelFt: 6550, FlightLevel: true, Type: "Unknown"},
			{Lat: 51.4, Lon: 14, Type: "Aerodrome"},
		},
		LevelFt:     5500,
		FlightLevel: true,
	}

	b := string(flightplan.Format(&plan))
	for _, want := range []string{
		`StartType="Aerodrome" Level="FL55" Rules="Mixed">`,
		`To="N510600.00 E0140000.00" ToType="Unknown" Level="MSL"`,
		`To="N511200.00 E0140000.00" ToType="Unknown" Level="5500"`,
		`To="N511800.00 E0140000.00" ToType="Unknown" Level="FL65"`,
		// Between flight levels: in feet, not rounded to one.
		`To="N512100.00 E0140000.00" ToType="Unknown" Level="6550"`,
		`To="N512400.00 E0140000.00" ToType="Aerodrome" Level="MSL"`,
	} {
		if !strings.Contains(b, want) {
			t.Errorf("no %s in\n%s", want, b)
		}
	}

	r, err := parsePlan(strings.NewReader(b))
	if err != nil || r.LevelFt != 5500 || !r.FlightLevel {
		t.Fatalf("%+v, %v", r, err)
	}

	for i, want := range []struct {
		ft int
		fl bool
	}{{0, false}, {5500, true}, {5500, false}, {6500, true}, {6550, false}, {5500, true}} {
		if pt := r.Points[i]; pt.LevelFt != want.ft || pt.FlightLevel != want.fl {
			t.Errorf("point %d: %d ft, flight level %v, want %+v",
				i, pt.LevelFt, pt.FlightLevel, want)
		}
	}
}

// IFR is written as SkyDemon's IFR+VFR, Mixed, which keeps its VFR
// charts, and read back as IFR, as SkyDemon's own Mixed and Ifr are;
// only Vfr is VFR.
func TestFormatRules(t *testing.T) {
	t.Parallel()

	plan := testRoute()
	if b := string(flightplan.Format(&plan)); !strings.Contains(b, `Rules="Mixed">`) {
		t.Errorf("IFR:\n%s", b)
	}

	plan.VFR = true
	if b := string(flightplan.Format(&plan)); !strings.Contains(b, `Rules="Vfr">`) {
		t.Errorf("VFR:\n%s", b)
	}

	for rules, vfr := range map[string]bool{"Mixed": false, "Ifr": false, "Vfr": true, "vfr": true} {
		r, err := parsePlan(strings.NewReader(`<DivelementsFlightPlanner><PrimaryRoute ` +
			`Start="N510000.00 E0140000.00" Level="2000" Rules="` + rules + `">` +
			`<RhumbLineRoute To="N511000.00 E0140000.00" Level="MSL" /></PrimaryRoute>` +
			`</DivelementsFlightPlanner>`))
		if err != nil || r.VFR != vfr {
			t.Errorf("%s: VFR %v, %v", rules, r.VFR, err)
		}
	}
}

// The route's loads are its weight and balance, plan their order, after
// the legs, as SkyDemon writes it, with the first tank's fuel as its
// planned fuel, and read back with the aircraft's tanks; a route without
// loads has neither.
func TestFormatLoads(t *testing.T) {
	t.Parallel()

	plan := testRoute()
	plan.Aircraft = route.Aircraft{Name: "Diamond DA40D", Registration: "D-EXXX"}
	plan.AircraftReferred = true
	plan.Loads = []route.Load{
		{Name: "Pilot", Amount: 80},
		{Name: "Main Fuel Tank", Fuel: true, Amount: 74.256},
		{Name: `Bag "1"`, Amount: 0},
		{Name: "Auxiliary Fuel Tank", Fuel: true, Amount: 10},
	}

	b := string(flightplan.Format(&plan))
	for _, want := range []string{
		`Rules="Mixed" PlannedFuel="74.256000">`,
		`ToType="Aerodrome" Level="4500" LevelChange="B" />` + "\n    <WeightBalance>\n" +
			`      <LoadingPoint Name="Pilot" Weight="80.00" />` + "\n" +
			`      <LoadingPoint Name="Main Fuel Tank" Weight="74.26" />` + "\n" +
			`      <LoadingPoint Name="Bag &#34;1&#34;" Weight="0.00" />` + "\n" +
			`      <LoadingPoint Name="Auxiliary Fuel Tank" Weight="10.00" />` + "\n" +
			"    </WeightBalance>\n    <ReferencedAirfields />",
	} {
		if !strings.Contains(b, want) {
			t.Errorf("no %s in\n%s", want, b)
		}
	}

	r, err := parsePlanWith(strings.NewReader(b), testAircraftDir())
	if err != nil || !slices.Equal(r.Loads, []route.Load{
		{Name: "Pilot", Amount: 80},
		{Name: "Main Fuel Tank", Fuel: true, Amount: 74.26},
		{Name: `Bag "1"`, Amount: 0},
		{Name: "Auxiliary Fuel Tank", Fuel: true, Amount: 10},
	}) {
		t.Errorf("read back: %+v, %v", r.Loads, err)
	}

	// Without a tank, the planned fuel is 0.
	plan.Loads = []route.Load{{Name: "Pilot", Amount: 80}}
	if b := string(flightplan.Format(&plan)); !strings.Contains(b, `PlannedFuel="0.000000">`) {
		t.Errorf("no tank:\n%s", b)
	}

	plan.Loads = nil
	if b := string(flightplan.Format(&plan)); strings.Contains(b, "PlannedFuel") ||
		strings.Contains(b, "WeightBalance") {
		t.Errorf("no loads:\n%s", b)
	}
}

// SkyDemon's routes of the testdata hold as their planned fuel the first
// tank's of their weight and balance alone, as Format writes it: also
// where the tanks hold different amounts, a main and a tip tank's.
func TestPlannedFuelIsFirstTanks(t *testing.T) {
	t.Parallel()

	files, err := filepath.Glob("testdata/*.flightplan")
	if err != nil || len(files) == 0 {
		t.Fatal(err, files)
	}

	plannedRE := regexp.MustCompile(`PlannedFuel="([0-9.]+)"`)
	differ := false

	for _, file := range files {
		b, err := os.ReadFile(file)
		if err != nil {
			t.Fatal(err)
		}

		routes, _, err := flightplan.ParseRoutes(bytes.NewReader(b), os.DirFS("testdata"))
		if err != nil {
			t.Fatal(file, err)
		}

		planned := plannedRE.FindAllSubmatch(b, -1)
		if len(planned) != len(routes) {
			t.Fatalf("%s: %d planned fuels, %d routes", file, len(planned), len(routes))
		}

		for i, r := range routes {
			var tanks []float64

			for _, l := range r.Loads {
				if l.Fuel {
					tanks = append(tanks, l.Amount)
				}
			}

			want, err := strconv.ParseFloat(string(planned[i][1]), 64)
			if err != nil || len(tanks) == 0 || tanks[0] != want {
				t.Errorf("%s, route %d: planned %s, tanks %v", file, i+1, planned[i][1], tanks)
			}

			differ = differ ||
				slices.ContainsFunc(tanks, func(v float64) bool { return v != tanks[0] })
		}
	}

	if !differ {
		t.Error("no route of tanks holding different amounts")
	}
}

// A route of SkyDemon's IFR+VFR rules, Mixed, is IFR, with its aircraft's
// tanks in its weight and balance.
func TestParseMixedRules(t *testing.T) {
	t.Parallel()

	r := parseFile(t, "Test Airfield - Test Field.flightplan")
	if r.VFR || r.LevelFt != 8000 || !r.FlightLevel || !slices.Equal(r.Loads, []route.Load{
		{Name: "Main Tanks", Fuel: true, Amount: 231.75},
		{Name: "Pilot", Amount: 85},
		{Name: "Front Passenger", Amount: 70},
		{Name: "Baggage", Amount: 12},
		{Name: "Tip Tanks", Fuel: true, Amount: 52.4},
	}) {
		t.Errorf("%+v", r)
	}
}

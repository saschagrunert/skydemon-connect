package flightplan_test

import (
	"bytes"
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
			{
				Lat: 51.230361, Lon: 6.504500, LevelFt: 4500, LevelAtEnd: true,
				Type: "Aerodrome",
			},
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

// A route written reads back as its points, types and levels, one that
// only changes from the leg's start too, IFR or VFR, with the aircraft it
// refers to found in SkyDemon's folder, as ParseRoutes finds a route's
// aircraft.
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

		b := flightplan.FormatRoutes(&want)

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
				pt.Type != w.Type || pt.LevelFt != w.LevelFt ||
				pt.LevelAtEnd != w.LevelAtEnd {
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
// flights: the one selected, else the first, as the PrimaryRoute, each
// other as a Route, with its own level, rules and cruise profile, if any,
// after the first's aircraft; a route without points is left out.
// ParseRoutes reads them back in their order.
func TestFormatRoutes(t *testing.T) {
	t.Parallel()

	first := testRoute()
	first.Aircraft, first.AircraftReferred = route.Aircraft{
		Name:         "Diamond DA40D",
		Registration: "D-EXXX",
	}, true
	first.CruiseProfile = "75 % (25/2500)"

	second := flightplan.Route{
		Points: []flightplan.Point{
			{Lat: 51.230361, Lon: 6.5045, Type: "Aerodrome"},
			{Lat: 51.289453, Lon: 6.766775, LevelFt: 5500, FlightLevel: true, Type: "Aerodrome"},
		},
		LevelFt: 5500, FlightLevel: true, VFR: true,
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
		r.Aircraft.Type != "DA40" ||
		r.CruiseProfile != "75 % (25/2500)" ||
		!strings.Contains(text, `Level="3500" CruiseProfile="75 % (25/2500)" Rules="Mixed"`) {
		t.Errorf("first %+v", r)
	}

	if r := routes[1]; r.Number != 2 || r.LevelFt != 5500 || !r.FlightLevel || !r.VFR ||
		len(r.Points) != 2 || r.Aircraft.Registration != "D-EXXX" ||
		r.CruiseProfile != "" || !strings.Contains(text, `Level="FL55" Rules="Vfr">`) {
		t.Errorf("second %+v", r)
	}

	second.Selected = true

	routes, _, err = flightplan.ParseRoutes(
		bytes.NewReader(flightplan.FormatRoutes(&first, &second)), nil)
	if err != nil || len(routes) != 2 || routes[0].Selected || !routes[1].Selected {
		t.Errorf("the second selected: %+v, %v", routes, err)
	}

	if got := string(flightplan.FormatRoutes()); !strings.HasSuffix(got,
		"<DivelementsFlightPlanner>\n</DivelementsFlightPlanner>\n") {
		t.Errorf("none: %s", got)
	}
}

// The alternates are written after the route's legs, as SkyDemon saves
// them, each at its level, or the route's, and read back apart from the
// route's points.
func TestFormatAlternates(t *testing.T) {
	t.Parallel()

	r := testRoute()
	r.Alternates = []flightplan.Point{
		{Lat: 51.289453, Lon: 6.766775, LevelFt: 3000, Type: "Aerodrome"},
		{Lat: 51.5, Lon: 7, LevelFt: 5500, FlightLevel: true, Type: "Aerodrome"},
	}

	b := flightplan.FormatRoutes(&r)

	const want = `LevelChange="F" />
    <Alternate To="N511722.03 E0064600.39" ToType="Aerodrome" Level="3000" LevelChange="B" />
    <Alternate To="N513000.00 E0070000.00" ToType="Aerodrome" Level="FL55" LevelChange="B" />
    <ReferencedAirfields />
`
	if !strings.Contains(string(b), want) {
		t.Errorf("file\n%s", b)
	}

	routes, _, err := flightplan.ParseRoutes(bytes.NewReader(b), nil)
	if err != nil || len(routes) != 1 || len(routes[0].Points) != len(r.Points) ||
		len(routes[0].Alternates) != 2 {
		t.Fatalf("%+v, %v", routes, err)
	}

	for i, got := range routes[0].Alternates {
		w := r.Alternates[i]
		if math.Abs(got.Lat-w.Lat) > 1.0/360000 || math.Abs(got.Lon-w.Lon) > 1.0/360000 ||
			got.LevelFt != w.LevelFt || got.FlightLevel != w.FlightLevel || !got.Aerodrome {
			t.Errorf("alternate %d %+v, want %+v", i, got, w)
		}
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

	b := flightplan.FormatRoutes(&escaped)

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

	b := flightplan.FormatRoutes(&flightplan.Route{})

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

	b := string(flightplan.FormatRoutes(&plan))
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
	if b := string(flightplan.FormatRoutes(&plan)); !strings.Contains(b, `Rules="Mixed">`) {
		t.Errorf("IFR:\n%s", b)
	}

	plan.VFR = true
	if b := string(flightplan.FormatRoutes(&plan)); !strings.Contains(b, `Rules="Vfr">`) {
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

// A route's loads are its weight and balance, in their order, after the
// legs, to two decimals, and its planned fuel the first tank's, to six,
// as SkyDemon writes them: the aircraft's defaults as in a route SkyDemon
// saved of them. Without loads, neither is written, and SkyDemon loads
// the aircraft as for a route planned in it; it reads them back.
func TestFormatLoads(t *testing.T) {
	t.Parallel()

	plan := testRoute()
	plan.Aircraft = route.Aircraft{Name: "Diamond DA40D", Registration: "D-EXXX"}
	plan.AircraftReferred = true

	b := string(flightplan.FormatRoutes(&plan))
	if strings.Contains(b, "PlannedFuel") || strings.Contains(b, "WeightBalance") ||
		!strings.Contains(b, `Rules="Mixed">`) {
		t.Errorf("without loads:\n%s", b)
	}

	all, err := flightplan.AircraftIn(os.DirFS("testdata"))
	if err != nil || len(all) != 1 {
		t.Fatal(all, err)
	}

	plan.Loads = all[0].Defaults
	plan.Loads[0].Amount = 74.25
	b = string(flightplan.FormatRoutes(&plan))

	saved, err := os.ReadFile(filepath.Join("testdata", "Bonn-Hangelar round.flightplan"))
	if err != nil {
		t.Fatal(err)
	}

	text := strings.ReplaceAll(string(saved), "\r\n", "\n")
	start, end := strings.Index(
		text,
		"    <WeightBalance>",
	), strings.Index(
		text,
		"</WeightBalance>",
	)
	want := strings.Replace(text[start:end], `"Main Fuel Tank" Weight="74.00"`,
		`"Main Fuel Tank" Weight="74.25"`, 1)

	if !strings.Contains(b, `Rules="Mixed" PlannedFuel="74.250000">`) ||
		!strings.Contains(b, want+"</WeightBalance>\n    <ReferencedAirfields />") {
		t.Errorf("loads:\n%s\nwant\n%s", b, want)
	}

	r, err := parsePlanWith(strings.NewReader(b), os.DirFS("testdata"))
	if err != nil || !slices.Equal(r.Loads, plan.Loads) {
		t.Errorf("read back: %+v, %v", r.Loads, err)
	}
}

// The departure time is the route's Time, a Windows FILETIME, after its
// CruiseProfile, in whole seconds, as UTC, and reads back to the second,
// also of SkyDemon's, whose last ticks are a fraction of a millisecond;
// none without, nor of a Time that is none.
func TestFormatDeparture(t *testing.T) {
	t.Parallel()

	plan := testRoute()
	plan.CruiseProfile = "Cruise"
	plan.Departure = time.Date(2026, 11, 18, 12, 6, 0, 500_000_000, time.FixedZone("CET", 3600))

	b := string(flightplan.FormatRoutes(&plan))
	if !strings.Contains(b, `CruiseProfile="Cruise" Time="134394735600000000" Rules="Mixed">`) {
		t.Errorf("no Time in\n%s", b)
	}

	r, err := parsePlan(strings.NewReader(b))
	if want := time.Date(2026, 11, 18, 11, 6, 0, 0, time.UTC); err != nil ||
		!r.Departure.Equal(want) || r.Departure.Location() != time.UTC {
		t.Errorf("read back %v, %v", r.Departure, err)
	}

	// SkyDemon showed this Time as 18:55, CONFIRMED: UTC.
	if got := departureOf(t, "134412297000000000"); !got.Equal(
		time.Date(2026, 12, 8, 18, 55, 0, 0, time.UTC)) {
		t.Errorf("shown as 18:55: %v", got)
	}

	if b := string(flightplan.FormatRoutes(&flightplan.Route{
		Points: plan.Points, Departure: time.Date(2026, 12, 8, 18, 55, 0, 0, time.UTC),
	})); !strings.Contains(b, `Time="134412297000000000"`) {
		t.Errorf("18:55Z written as\n%s", b)
	}

	// As SkyDemon saved a route's, of 2026-12-08 15:00:00.0007213.
	if got := departureOf(t, "134412156000007213"); !got.Equal(
		time.Date(2026, 12, 8, 15, 0, 0, 0, time.UTC)) {
		t.Errorf("SkyDemon's: %v", got)
	}

	if r := parseFile(t, "Test Airfield - Test Field.flightplan"); !r.Departure.Equal(
		time.Date(2026, 11, 18, 12, 6, 0, 0, time.UTC)) {
		t.Errorf("testdata: %v", r.Departure)
	}

	plan.Departure = time.Time{}
	if b := string(flightplan.FormatRoutes(&plan)); strings.Contains(b, "Time=") {
		t.Errorf("without:\n%s", b)
	}

	for _, attr := range []string{
		"", "x", "0", "-1", "116444736000000000",
		"3000000000000000000",
	} {
		if got := departureOf(t, attr); !got.IsZero() {
			t.Errorf("%q: %v", attr, got)
		}
	}
}

// departureOf is the departure of a route of the Time attr.
func departureOf(t *testing.T, attr string) time.Time {
	t.Helper()

	r, err := parsePlan(strings.NewReader(`<DivelementsFlightPlanner><PrimaryRoute ` +
		`Start="N510000.00 E0140000.00" Level="2000" Time="` + attr + `">` +
		`<RhumbLineRoute To="N511000.00 E0140000.00" Level="MSL" /></PrimaryRoute>` +
		`</DivelementsFlightPlanner>`))
	if err != nil {
		t.Fatal(attr, err)
	}

	return r.Departure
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

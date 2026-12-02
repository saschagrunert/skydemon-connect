package flightplan_test

import (
	"bytes"
	"math"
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
// ParseWithAircraft finds a route's aircraft.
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

		r, err := flightplan.ParseWithAircraft(bytes.NewReader(b), testAircraftDir())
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

// The aircraft's name and registration, and the points' types, are
// escaped.
func TestFormatEscapes(t *testing.T) {
	t.Parallel()

	in := testRoute()
	in.Aircraft = route.Aircraft{Name: `A "B" & <C>`, Registration: "D-E"}
	in.AircraftReferred = true
	in.Points[1].Type = `<x y="1">`

	b := flightplan.Format(&in)

	r, err := flightplan.Parse(bytes.NewReader(b))
	if err != nil || r.Aircraft.Name != `A "B" & <C>` || r.Aircraft.Registration != "D-E" ||
		r.Points[1].Type != `<x y="1">` {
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

	_, err := flightplan.Parse(bytes.NewReader(b))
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
		`StartType="Aerodrome" Level="FL55" Rules="Ifr"`,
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

	r, err := flightplan.Parse(strings.NewReader(b))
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

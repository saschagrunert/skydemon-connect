package flightplan_test

import (
	"strings"
	"testing"

	"github.com/saschagrunert/skydemon-connect/internal/flightplan"
	"github.com/saschagrunert/skydemon-connect/internal/route"
)

// The route's aircraft says what a flight plan needs of it; one only
// referred to, without its file, says nothing.
func TestParseEquipment(t *testing.T) {
	t.Parallel()

	r := parseFile(t, "LeipzigHalle - Karlovy Vary.flightplan")

	want := flightplan.Equipment{
		COMNAV: "DGLOVY", Surveillance: "S", PBN: "", COM: "", NAV: "",
		HexCode: "000000", MaxWeightKg: 1150,
	}
	if r.Equipment != want || r.FlightLevel {
		t.Errorf("equipment %+v, flight level %v", r.Equipment, r.FlightLevel)
	}

	r = parseFile(t, "Bonn-Hangelar round.flightplan")
	if r.Equipment != (flightplan.Equipment{}) || r.Performance != nil ||
		r.Aircraft != (route.Aircraft{Name: "Diamond DA40D", Registration: "D-EXXX", Type: ""}) {
		t.Errorf("aircraft %+v, equipment %+v", r.Aircraft, r.Equipment)
	}

	for _, tc := range []struct {
		level string
		fl    bool
	}{{"FL55", true}, {"fl75", true}, {"FL", false}, {"5500", false}, {"MSL", false}} {
		r, err := parsePlan(strings.NewReader(`<DivelementsFlightPlanner>` +
			`<PrimaryRoute Start="N450000.00 E0110000.00" Level="` + tc.level + `">` +
			`<RhumbLineRoute To="N451000.00 E0110000.00" /></PrimaryRoute></DivelementsFlightPlanner>`))
		if err != nil {
			t.Fatal(err)
		}

		if r.FlightLevel != tc.fl {
			t.Errorf("%s: flight level %v", tc.level, r.FlightLevel)
		}
	}
}

// Between the profile's entries the airspeed and burn are in proportion;
// below and above them, the lowest and the highest entry's.
func TestCruiseAt(t *testing.T) {
	t.Parallel()

	p := &flightplan.Performance{Entries: []route.CruiseEntry{
		{LevelFt: 2000, Kt: 100, Burn: 20},
		{LevelFt: 4000, Kt: 120, Burn: 30},
	}}

	for _, tc := range []struct {
		level    int
		kt, burn float64
	}{{0, 100, 20}, {2000, 100, 20}, {2500, 105, 22.5}, {4000, 120, 30}, {9000, 120, 30}} {
		c, ok := p.CruiseAt(tc.level)
		if !ok || !near(c.Kt, tc.kt) || !near(c.Burn, tc.burn) {
			t.Errorf("%d ft: %+v, %v", tc.level, c, ok)
		}
	}

	var none *flightplan.Performance
	if _, ok := none.CruiseAt(2000); ok {
		t.Error("cruise without a profile")
	}

	if _, ok := (&flightplan.Performance{}).CruiseAt(2000); ok {
		t.Error("cruise without entries")
	}
}

// A profile's true airspeed, also a route's, is its own between its
// entries, or an indicated one made true by 2 % per 1000 ft; one of no
// airspeed, or no entries, is none, as is a route's without its aircraft.
func TestTrueAirspeedAt(t *testing.T) {
	t.Parallel()

	entries := []route.CruiseEntry{{LevelFt: 2000, Kt: 100}, {LevelFt: 6000, Kt: 120}}

	for _, tc := range []struct {
		name  string
		c     flightplan.CruiseProfile
		level int
		kt    float64
		ok    bool
	}{
		{"true, between", flightplan.CruiseProfile{TrueAirspeed: true, Entries: entries}, 3000, 105, true},
		{"true, below", flightplan.CruiseProfile{TrueAirspeed: true, Entries: entries}, 1000, 100, true},
		{"true, above", flightplan.CruiseProfile{TrueAirspeed: true, Entries: entries}, 9000, 120, true},
		{"indicated", flightplan.CruiseProfile{Entries: entries}, 5000, 115 * 1.1, true},
		{"indicated, below 0 ft", flightplan.CruiseProfile{Entries: entries}, -500, 100, true},
		{"no airspeed", flightplan.CruiseProfile{Entries: []route.CruiseEntry{{}}}, 2000, 0, false},
		{"no entries", flightplan.CruiseProfile{TrueAirspeed: true}, 2000, 0, false},
	} {
		tas, ok := tc.c.TrueAirspeedAt(tc.level)
		if ok != tc.ok || !near(tas, tc.kt) {
			t.Errorf("%s: %v, %v", tc.name, tas, ok)
		}

		// A route's profile alike.
		perf := &flightplan.Performance{}
		perf.TrueAirspeed, perf.Entries = tc.c.TrueAirspeed, tc.c.Entries

		tas, ok = perf.TrueAirspeedAt(tc.level)
		if ok != tc.ok || !near(tas, tc.kt) {
			t.Errorf("%s, a route's: %v, %v", tc.name, tas, ok)
		}
	}

	var none *flightplan.Performance
	if kt, ok := none.TrueAirspeedAt(2000); ok || kt != 0 {
		t.Errorf("without the aircraft: %v, %v", kt, ok)
	}
}

// The route's level where a leg has it, else its highest leg's; the fuel of
// all its tanks.
func TestPlannedLevelAndFuel(t *testing.T) {
	t.Parallel()

	r := parseFile(t, "LeipzigHalle - Karlovy Vary.flightplan")
	if r.PlannedLevelFt() != 2000 || r.Fuel() != 148 {
		t.Errorf("level %d, fuel %v", r.PlannedLevelFt(), r.Fuel())
	}

	r.LevelFt = 0
	if r.PlannedLevelFt() != 4300 {
		t.Errorf("highest level %d", r.PlannedLevelFt())
	}

	// At MSL, with flight levels for the legs: the highest leg's, a flight
	// level as it was given.
	r, err := parsePlan(strings.NewReader(`<DivelementsFlightPlanner>` +
		`<PrimaryRoute Start="N450000.00 E0110000.00" Level="MSL" Rules="Ifr">` +
		`<RhumbLineRoute To="N451000.00 E0110000.00" Level="4500" />` +
		`<RhumbLineRoute To="N452000.00 E0110000.00" Level="FL65" />` +
		`<RhumbLineRoute To="N453000.00 E0110000.00" /></PrimaryRoute></DivelementsFlightPlanner>`))
	if err != nil {
		t.Fatal(err)
	}

	if ft, fl := r.PlannedLevel(); ft != 6500 || !fl || r.Points[1].FlightLevel ||
		!r.Points[2].FlightLevel || r.Points[3].FlightLevel || r.FlightLevel {
		t.Errorf("planned %d %v, points %+v", ft, fl, r.Points)
	}
}

// SkyDemon keeps a route's own level where the pilot changed all its legs: a
// level none of them is flown at is not the one planned.
func TestPlannedLevelOfLegs(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		name string
		legs []int
		ft   int
		isFL bool
	}{
		{"on all legs", []int{4500, 4500}, 4500, false},
		{"on one, the other higher", []int{6500, 4500}, 4500, false},
		{"on none, all higher", []int{6500, 6500}, 6500, true},
		{"on none, all lower", []int{2500, 3500}, 3500, false},
		{"on none, one without", []int{0, 8500}, 8500, true},
		{"no leg has any", []int{0, 0}, 4500, false},
	} {
		r := flightplan.Route{LevelFt: 4500, Points: []flightplan.Point{{Aerodrome: true}}}
		for _, ft := range tc.legs {
			r.Points = append(r.Points, flightplan.Point{LevelFt: ft, FlightLevel: ft > 5000})
		}

		if ft, isFL := r.PlannedLevel(); ft != tc.ft || isFL != tc.isFL || r.LevelFt != 4500 {
			t.Errorf("%s: %d, a flight level %v", tc.name, ft, isFL)
		}
	}

	// 5500 ft and FL55 are two levels.
	for _, isFL := range []bool{false, true} {
		r := flightplan.Route{
			LevelFt: 5500, FlightLevel: !isFL,
			Points: []flightplan.Point{{Aerodrome: true}, {LevelFt: 5500, FlightLevel: isFL}},
		}

		if ft, got := r.PlannedLevel(); ft != 5500 || got != isFL {
			t.Errorf("%d, a flight level %v, the leg's %v", ft, got, isFL)
		}
	}
}

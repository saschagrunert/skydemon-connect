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
		r, err := flightplan.Parse(strings.NewReader(`<DivelementsFlightPlanner>` +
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

// The route's level, else its highest leg's; the fuel of all its tanks.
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
	r, err := flightplan.Parse(strings.NewReader(`<DivelementsFlightPlanner>` +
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

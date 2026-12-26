package webplan

import (
	"encoding/json/v2"
	"math"
	"os"
	"reflect"
	"testing"

	"github.com/saschagrunert/skydemon-connect/internal/flightplan"
	"github.com/saschagrunert/skydemon-connect/internal/route"
)

// pilotLogFile has flights as this package counts them, which
// internal/plugin/jstest/efb-climb.test.js checks the EFB app's pilot log
// against.
const pilotLogFile = "testdata/pilotlog.json"

// pilotLogs are what pilotLogFile has: the flights, and performances by
// name, those of golden.json's flights among them, for the EFB app to count
// these too.
type pilotLogs struct {
	Performances map[string]*route.Performance `json:"performances"`
	Flights      []pilotLog                    `json:"flights"`
}

// pilotLog is a flight between fields of the elevations, with the minutes
// and the litres over each point, and the corners of its line seen from the
// side: where it goes from a climb, level flight or a descent over into
// another, each the NM along, the altitude in feet and the minutes to it.
type pilotLog struct {
	Name        string          `json:"name"`
	Performance string          `json:"performance"`
	Elevations  [2]int          `json:"elevations"`
	Points      []pilotLogPoint `json:"points"`
	Min         []float64       `json:"min"`
	Fuel        []float64       `json:"fuel"`
	Corners     [][3]float64    `json:"corners"`
}

// pilotLogPoint is a point as the EFB app gets it, see route.Point.
type pilotLogPoint struct {
	Lat        float64 `json:"lat"`
	Lon        float64 `json:"lon"`
	LevelFt    int     `json:"levelFt"`
	LevelAtEnd bool    `json:"levelAtEnd"`
}

// The EFB app's pilot log counts climb and descent as the page does: go
// test ./internal/webplan -update, then make format, writes what this
// package makes of the flights anew.
func TestPilotLog(t *testing.T) {
	t.Parallel()

	got := pilotLogs{Performances: pilotLogPerformances(t), Flights: nil}

	for _, r := range []struct {
		name       string
		elevations [2]int
	}{
		{"EDKB-EDFE", [2]int{197, 384}},
		{"EDKB-EDFE Rhine", [2]int{197, 384}},
		{"EDKB-EDFE north", [2]int{197, 384}},
		{"EDFE-EDKB", [2]int{384, 197}},
	} {
		points := exampleRoute(t, r.name+".flightplan").Points
		for _, plane := range []string{"D-EXXX 65 %", "D-EYYY 65 %"} {
			got.fly(t, r.name, plane, r.elevations, points)
		}
	}

	const byStart, fromStart = false, true

	fields := [2]int{200, 400}

	for _, tc := range []struct {
		name, performance string
		elevations        [2]int
		legs              []leg
	}{
		{
			"changes before the legs", "plain", fields,
			[]leg{{20, 2500, byStart}, {30, 4500, byStart}, {30, 3000, byStart}},
		},
		{
			"changes from the legs' starts", "plain", fields,
			[]leg{{20, 2500, byStart}, {30, 4500, fromStart}, {30, 3000, fromStart}},
		},
		{
			"goes on after a point too near", "plain", fields,
			[]leg{{2, 2500, byStart}, {40, 4500, byStart}},
		},
		{
			"too short to go down and up again", "plain", fields,
			[]leg{{30, 4500, byStart}, {8, 1500, fromStart}, {30, 4500, byStart}},
		},
		{"doesn't get to its altitude", "plain", fields, []leg{{10, 6500, byStart}}},
		{"doesn't get to a circuit's", "plain", fields, []leg{{1, 6500, byStart}}},
		{
			"starts its last descent before the last leg", "plain", fields,
			[]leg{{40, 6500, byStart}, {5, 6500, byStart}},
		},
		{
			"turns down before a leg too high", "plain", fields,
			[]leg{{40, 2500, byStart}, {8, 8500, byStart}},
		},
		{
			"turns down before two legs too high", "plain", fields,
			[]leg{{12, 2500, byStart}, {18, 4500, byStart}, {6, 9500, byStart}, {4, 5500, byStart}},
		},
		{
			"turns down in its first climb, before a leg too high", "plain", fields,
			[]leg{{14, 2500, byStart}, {6, 9500, byStart}},
		},
		{
			"goes down before it would climb for a leg too high", "plain", fields,
			[]leg{{60, 8500, byStart}, {3, 9500, byStart}},
		},
		{"from above", "plain", [2]int{6000, 3000}, []leg{{60, 3500, byStart}}},
		{"above the ceiling", "plain", fields, []leg{{300, 12500, byStart}}},
		{"higher than it climbs", "climbs less and less", fields, []leg{{300, 12500, byStart}}},
		{"without a ceiling", "without a ceiling", fields, []leg{{300, 12500, byStart}}},
		{
			"legs without an altitude", "plain", fields,
			[]leg{{20, 0, byStart}, {20, 4500, fromStart}, {20, 0, byStart}, {20, 0, byStart}},
		},
		{
			"a leg without an altitude after a change", "plain", fields,
			[]leg{{20, 2500, byStart}, {30, 4500, byStart}, {30, 0, byStart}},
		},
		{
			"no altitude at all", "plain",
			[2]int{1600, 700},
			[]leg{{20, 0, byStart}, {20, 0, byStart}},
		},
		{"no climb", "without a climb", fields, []leg{{20, 2500, byStart}, {30, 4500, byStart}}},
		{
			"no descent", "without a descent", fields,
			[]leg{{20, 2500, byStart}, {30, 4500, byStart}},
		},
		{"neither", "without either", fields, []leg{{20, 2500, byStart}, {30, 4500, byStart}}},
		{"one burn of the climb's", "one burn", fields, []leg{{30, 4500, byStart}}},
	} {
		got.fly(t, tc.name, tc.performance, tc.elevations, madePoints(tc.legs))
	}

	if *update {
		writePilotLog(t, &got)
	}

	b, err := os.ReadFile(pilotLogFile)
	if err != nil {
		t.Fatal(err)
	}

	var want pilotLogs

	err = json.Unmarshal(b, &want, json.RejectUnknownMembers(true))
	if err != nil {
		t.Fatal(err)
	}

	if !reflect.DeepEqual(got, want) {
		t.Errorf("%s isn't what this package counts: write it anew with -update, then "+
			"make format, if it is meant", pilotLogFile)
	}
}

// pilotLogPerformances are those of golden.json's flights, by aircraft and
// power, and plainPerf's with figures changed or left out.
func pilotLogPerformances(t *testing.T) map[string]*route.Performance {
	t.Helper()

	out := map[string]*route.Performance{}
	planes := goldenPlanes(t)

	for _, r := range goldens(t) {
		for i := range r.Flights {
			f := &r.Flights[i]
			out[f.Aircraft+" "+f.Power] = goldenPerf(planes[f.Aircraft], f.Power)
		}
	}

	for name, change := range map[string]func(p *route.Performance){
		"plain":                func(*route.Performance) {},
		"climbs less and less": func(p *route.Performance) { p.ClimbFpmCeiling = 0 },
		"without a ceiling":    func(p *route.Performance) { p.CeilingFt = 0 },
		"without a climb":      func(p *route.Performance) { p.ClimbKIAS = 0 },
		"without a descent":    func(p *route.Performance) { p.DescentBurn = 0 },
		"without either":       func(p *route.Performance) { p.ClimbFpm, p.DescentFpm = 0, 0 },
		"one burn":             func(p *route.Performance) { p.ClimbBurn = 0 },
	} {
		out[name] = plainPerf()
		change(out[name])
	}

	return out
}

// fly adds the flight along points between fields of the elevations.
func (l *pilotLogs) fly(
	t *testing.T, name, performance string, elevations [2]int, points []flightplan.Point,
) {
	t.Helper()

	log := pilotLog{Name: name, Performance: performance, Elevations: elevations}

	for i := range points {
		// Near enough, and short to read.
		points[i].Lat, points[i].Lon = decimals(points[i].Lat), decimals(points[i].Lon)
		log.Points = append(log.Points, pilotLogPoint{
			points[i].Lat, points[i].Lon, points[i].LevelFt, points[i].LevelAtEnd,
		})
	}

	from, to := Airfield{ElevationFt: &elevations[0]}, Airfield{ElevationFt: &elevations[1]}
	r := &planned{Route: &flightplan.Route{Points: points}}
	levels, _ := legLevels(&flight{Head: Flight{From: from, To: to}}, r)

	got, err := flyLegs(r.legs(levels), elevations[0], elevations[1], l.Performances[performance])
	if err != nil {
		t.Fatal(err)
	}

	for _, over := range got.Over {
		log.Min = append(log.Min, decimals(over.Min))
		log.Fuel = append(log.Fuel, decimals(over.Fuel))
	}

	for i, p := range got.Path {
		if i == 0 || i == len(got.Path)-1 || p.Phase != got.Path[i+1].Phase {
			corner := [3]float64{decimals(p.NM), decimals(p.Ft), decimals(p.Min)}
			log.Corners = append(log.Corners, corner)
		}
	}

	l.Flights = append(l.Flights, log)
}

// decimals is v to four.
func decimals(v float64) float64 { return math.Round(v*1e4) / 1e4 }

func writePilotLog(t *testing.T, logs *pilotLogs) {
	t.Helper()

	out, err := json.Marshal(logs, json.Deterministic(true))
	if err != nil {
		t.Fatal(err)
	}

	err = os.WriteFile(pilotLogFile, append(out, '\n'), 0o600)
	if err != nil {
		t.Fatal(err)
	}
}

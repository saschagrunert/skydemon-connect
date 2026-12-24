package webplan

import (
	"encoding/json/v2"
	"fmt"
	"math"
	"os"
	"slices"
	"strconv"
	"strings"
	"testing"

	"github.com/saschagrunert/skydemon-connect/internal/flightplan"
	"github.com/saschagrunert/skydemon-connect/internal/route"
)

// goldenPlanes are the aircraft of the golden figures by registration.
func goldenPlanes(t *testing.T) map[string]*flightplan.Aircraft {
	t.Helper()

	return map[string]*flightplan.Aircraft{
		"D-EXXX": exampleAircraft(t, "Diamond DA40D (D-EXXX).aircraft"),
		"D-EYYY": exampleAircraft(t, "Cessna 172 (D-EYYY).aircraft"),
	}
}

// goldenLegs are the legs of the flight want along r, whose changes of
// altitude all start with the leg.
func goldenLegs(r *goldenRoute, want *goldenFlight) []leg {
	legs := make([]leg, len(r.NM))
	for i, nm := range r.NM {
		legs[i] = leg{NM: nm, LevelFt: want.Levels[i], FromStart: true}
	}

	return legs
}

// goldenPerf is a's performance with its cruise profile of the name.
func goldenPerf(a *flightplan.Aircraft, power string) *route.Performance {
	k := pick{Craft: &craft{Plane: a}, Cruise: cruiseOf(a, power)}
	perf := k.performance()

	return &perf
}

// Each golden flight comes out with all its figures.
func TestFlyGoldens(t *testing.T) {
	t.Parallel()

	planes := goldenPlanes(t)

	for _, r := range goldens(t) {
		for i := range r.Flights {
			want := &r.Flights[i]
			perf := goldenPerf(planes[want.Aircraft], want.Power)

			got, err := flyLegs(goldenLegs(&r, want), r.Elevations[0], r.Elevations[1], perf)
			if err != nil {
				t.Fatal(err)
			}

			name := fmt.Sprintf(
				"%s, %v at %s in %s",
				r.Name,
				want.Levels,
				want.Power,
				want.Aircraft,
			)
			compareGolden(t, name, got, want, r.Usable[want.Aircraft])
			checkFlown(t, name, got, goldenLegs(&r, want))
		}
	}
}

// compareGolden compares the flight got with want, rounded as it is.
func compareGolden(t *testing.T, name string, got *flown, want *goldenFlight, usable float64) {
	t.Helper()

	end := got.end()

	climb := "none"
	if got.Climb != nil {
		climb = fmt.Sprintf("%.1f NM, %.0f min", got.Climb.NM, got.Climb.Min)
	}

	wantClimb := "none"
	if want.ClimbEnd != nil {
		wantClimb = fmt.Sprintf("%.1f NM, %.0f min", want.ClimbEnd[0], want.ClimbEnd[1])
	}

	for _, one := range []struct{ what, got, want string }{
		{"minutes", strconv.Itoa(whole(end.Min)), strconv.Itoa(want.Minutes)},
		{"trip", fmt.Sprint(tenth(end.Fuel)), fmt.Sprint(want.Trip)},
		{"top", strconv.Itoa(whole(got.TopFt)), strconv.Itoa(want.Top)},
		{"reached", strconv.FormatBool(got.Reached), strconv.FormatBool(want.Reached)},
		{"climb's end", climb, wantClimb},
		{
			"descent", fmt.Sprintf("%.1f NM to go", tenth(end.NM-got.Descent.NM)),
			fmt.Sprintf("%.1f NM to go", want.Descent[0]),
		},
		{
			"descent at", fmt.Sprintf("%.0f min", got.Descent.Min),
			fmt.Sprintf("%.0f min", want.Descent[1]),
		},
	} {
		if one.got != one.want {
			t.Errorf("%s: %s %s, want %s", name, one.what, one.got, one.want)
		}
	}

	for phase, w := range want.Parts {
		p := got.Parts[phase]
		if tenth(p.NM) != w[0] || tenth(p.Min) != w[1] || tenth(p.Fuel) != w[2] {
			t.Errorf("%s: %s %.3f, want %v", name, phase, p, w)
		}
	}

	for i, over := range got.Over {
		left := tenth(tenth(usable) - tenth(over.Fuel))
		if whole(over.Ft) != want.Over.Ft[i] || whole(over.Min) != want.Over.Min[i] ||
			left != want.Over.Left[i] {
			t.Errorf("%s: %+v over point %d, want %d ft, %d min, %v L left", name, over, i,
				want.Over.Ft[i], want.Over.Min[i], want.Over.Left[i])
		}
	}
}

// checkFlown fails for a flight that can't be: one that goes back, whose
// phases don't add up, whose figures aren't those of its path, or with a
// value that is none.
func checkFlown(t *testing.T, name string, f *flown, legs []leg) {
	t.Helper()

	sum, parts := way{}, way{}

	for i, p := range f.Path[1:] {
		b := f.Path[i]
		checkStep(t, name, b, p)

		sum = sum.plus(way{NM: p.NM - b.NM, Min: p.Min - b.Min, Fuel: p.Fuel - b.Fuel})
	}

	for _, p := range f.Parts {
		parts = parts.plus(p)
	}

	off := sum.minus(parts)
	if math.Abs(off.NM)+math.Abs(off.Min)+math.Abs(off.Fuel) > 1e-6*(1+f.end().Min) {
		t.Fatalf("%s: phases of %+v, a path of %+v", name, parts, sum)
	}

	if !slices.Contains(f.Path, f.Descent) || f.Climb != nil && !slices.Contains(f.Path, *f.Climb) {
		t.Fatalf("%s: climb to %+v, descent from %+v not on the path", name, f.Climb, f.Descent)
	}

	checkOver(t, name, f, legs)
}

// checkStep fails for a part of a path that goes back, or not as its phase
// does, or with a value that is none.
func checkStep(t *testing.T, name string, from, next PathPoint) {
	t.Helper()

	for _, v := range []float64{from.NM, from.Ft, next.NM, next.Ft, next.Min, next.Fuel} {
		if math.IsNaN(v) || math.IsInf(v, 0) {
			t.Fatalf("%s: %+v on its path", name, next)
		}
	}

	if next.NM < from.NM || next.Min < from.Min || next.Fuel < from.Fuel ||
		next.Phase == PhaseCruise &&
			next.Ft != from.Ft || next.Phase == PhaseClimb && next.Ft < from.Ft ||
		next.Phase == PhaseDescent && next.Ft > from.Ft {
		t.Fatalf("%s: %+v after %+v", name, next, from)
	}
}

// checkOver fails for places over the points that aren't on the path, each
// where its leg ends.
func checkOver(t *testing.T, name string, f *flown, legs []leg) {
	t.Helper()

	if len(f.Over) != len(legs)+1 || f.Over[len(legs)] != f.end() || f.Over[0] != f.Path[0] {
		t.Fatalf("%s: %d points of %d legs, or not the path's ends", name, len(f.Over), len(legs))
	}

	path, dist := f.Path, 0.0

	for i, one := range legs {
		over := f.Over[i+1]
		dist += one.NM

		index := slices.Index(path, over)
		if index < 0 || math.Abs(over.NM-dist) > 1e-6 {
			t.Fatalf(
				"%s: %+v over point %d isn't on the path, or not after %v NM",
				name,
				over,
				i+1,
				dist,
			)
		}

		path = path[index:]
	}
}

// plainPerf climbs at 500 ft/min with 60 KIAS up to 10,000 ft, where it is
// down to 100, and descends at 600 ft/min with 120 KIAS, cruising at 100 kt
// at any altitude.
func plainPerf() *route.Performance {
	return &route.Performance{
		Cruise: "65 %", TrueAirspeed: true,
		Entries:  []route.CruiseEntry{{LevelFt: 0, Kt: 100, Burn: 20}},
		ClimbFpm: 500, ClimbFpmCeiling: 100, ClimbKIAS: 60, ClimbBurn: 30, ClimbBurnCeiling: 24,
		DescentFpm: 600, DescentKIAS: 120, DescentBurn: 12, CeilingFt: 10000,
	}
}

// A leg is flown at its altitude until it is time to be at the next one's as
// it ends, not to leave it at once.
func TestFlyLeavesInTime(t *testing.T) {
	t.Parallel()

	got, err := flyLegs([]leg{{30, 4500, false}, {30, 2500, false}}, 0, 0, plainPerf())
	if err != nil {
		t.Fatal(err)
	}

	text := make([]string, 0, len(got.Path))
	for _, p := range got.Path {
		text = append(text, fmt.Sprintf("%.1f NM %s to %d ft", p.NM, p.Phase, whole(p.Ft)))
	}

	for _, want := range []string{
		"11.7 NM climb to 4500 ft", "22.9 NM cruise to 4500 ft", "30.0 NM descent to 2500 ft",
	} {
		if !slices.Contains(text, want) {
			t.Errorf("no %q in %s", want, strings.Join(text, ", "))
		}
	}
}

// The climb burns what it does at sea level less and less of, and what it
// does at the ceiling more and more: one of the two alone stands for both.
func TestClimbBurn(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		sea, ceiling, ft, want float64
	}{
		{30, 24, 0, 30},
		{30, 24, 5000, 27},
		{30, 24, 10000, 24},
		{30, 0, 0, 30},
		{30, 0, 10000, 30},
		{0, 24, 0, 24},
		{0, 24, 10000, 24},
	} {
		perf := plainPerf()
		perf.ClimbBurn, perf.ClimbBurnCeiling = tc.sea, tc.ceiling

		if got := climbBurn(perf, tc.ft); math.Abs(got-tc.want) > 1e-9 {
			t.Errorf("%+v: %v", tc, got)
		}
	}
}

// How the altitudes of the legs are flown: which one the flight has over
// each point, and how high it gets.
func TestFlyLevels(t *testing.T) {
	t.Parallel()

	const byStart, fromStart = false, true

	for _, tc := range []struct {
		name string
		legs []leg
		over []int
		top  int
	}{
		{
			"climbs before the leg",
			[]leg{{20, 2500, byStart}, {30, 4500, byStart}},
			[]int{0, 4500, 1000},
			4500,
		},
		{
			"climbs from the leg's start",
			[]leg{{20, 2500, byStart}, {30, 4500, fromStart}},
			[]int{0, 2500, 1000},
			4500,
		},
		{
			"descends before the leg",
			[]leg{{30, 4500, byStart}, {30, 2500, byStart}},
			[]int{0, 2500, 1000},
			4500,
		},
		{
			"descends from the leg's start",
			[]leg{{30, 4500, byStart}, {30, 2500, fromStart}},
			[]int{0, 4500, 1000},
			4500,
		},
		{
			"goes on after a point too near",
			[]leg{{2, 2500, byStart}, {40, 4500, byStart}},
			[]int{0, 953, 1000},
			4500,
		},
		{
			"turns round where a leg is too short for its altitude",
			[]leg{{12, 6500, byStart}, {30, 2500, byStart}},
			[]int{0, 2500, 1000},
			3493,
		},
		{
			"goes down for a leg between two higher ones",
			[]leg{{30, 4500, byStart}, {10, 1500, byStart}, {30, 4500, byStart}},
			[]int{0, 1500, 4500, 1000},
			4500,
		},
		{
			"turns round where a leg is too short to go down and up again",
			[]leg{{30, 4500, byStart}, {8, 1500, fromStart}, {30, 4500, byStart}},
			[]int{0, 4500, 4500, 1000},
			4500,
		},
		{
			"starts its last descent on the leg before the last",
			[]leg{{40, 6500, byStart}, {5, 6500, byStart}},
			[]int{0, 2450, 1000},
			6500,
		},
		{
			"doesn't get to its altitude",
			[]leg{{10, 6500, byStart}},
			[]int{0, 1000},
			2350,
		},
		{
			"has no way to climb above the circuit",
			[]leg{{1, 6500, byStart}},
			[]int{0, 480},
			480,
		},
	} {
		got, err := flyLegs(tc.legs, 0, 0, plainPerf())
		if err != nil {
			t.Fatal(err)
		}

		checkFlown(t, tc.name, got, tc.legs)

		over := make([]int, len(got.Over))
		for i, p := range got.Over {
			over[i] = whole(p.Ft)
		}

		if !slices.Equal(over, tc.over) || whole(got.TopFt) != tc.top {
			t.Errorf("%s: %v over the points, at the top %v; want %v and %d", tc.name, over,
				got.TopFt, tc.over, tc.top)
		}
	}
}

// Where the way is too short for a leg's altitude the flight gets as near
// to it as lets it be at the next one's in time.
func TestFlyValley(t *testing.T) {
	t.Parallel()

	got, err := flyLegs(
		[]leg{{30, 4500, false}, {8, 1500, true}, {30, 4500, false}},
		0,
		0,
		plainPerf(),
	)
	if err != nil {
		t.Fatal(err)
	}

	lowest := 4500.0

	for _, p := range got.Path {
		if p.NM > 30 && p.NM < 38 {
			lowest = min(lowest, p.Ft)
		}
	}

	if whole(lowest) != 3312 {
		t.Errorf("down to %v ft", lowest)
	}
}

// A climb or a descent without figures takes nothing, and the cruise all of
// the way. A performance without a cruise is an error.
func TestFlyWithoutFigures(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		name                 string
		change               func(p *route.Performance)
		climb, cruise, down  float64
		minutes, climbEndMin int
	}{
		{"neither", func(p *route.Performance) { p.ClimbFpm, p.DescentKIAS = 0, 0 }, 0, 50, 0, 30, -1},
		{"no climb", func(p *route.Performance) { p.ClimbKIAS = 0 }, 0, 44.8, 5.2, 29, -1},
		{"no climb's burn", func(p *route.Performance) {
			p.ClimbBurn, p.ClimbBurnCeiling = 0, 0
		}, 0, 44.8, 5.2, 29, -1},
		{"no descent", func(p *route.Performance) { p.DescentBurn = 0 }, 5.7, 44.3, 0, 32, 6},
	} {
		perf := plainPerf()
		tc.change(perf)

		legs := []leg{{NM: 50, LevelFt: 2500}}

		got, err := flyLegs(legs, 0, 0, perf)
		if err != nil {
			t.Fatal(err)
		}

		checkFlown(t, tc.name, got, legs)

		climbEnd := -1
		if got.Climb != nil {
			climbEnd = whole(got.Climb.Min)
		}

		p := got.Parts
		if tenth(p[PhaseClimb].NM) != tc.climb || tenth(p[PhaseCruise].NM) != tc.cruise ||
			tenth(p[PhaseDescent].NM) != tc.down || whole(got.end().Min) != tc.minutes ||
			climbEnd != tc.climbEndMin || !got.Reached || got.end().Ft != 1000 {
			t.Errorf("%s: %+v, ends %+v, climb's end %d", tc.name, p, got.end(), climbEnd)
		}
	}

	perf := plainPerf()
	perf.Entries = nil

	_, err := flyLegs([]leg{{NM: 50, LevelFt: 2500}}, 0, 0, perf)
	if err == nil {
		t.Error("flown without a cruise")
	}
}

// The climb ends where the aircraft climbs no more, and says so.
func TestFlyCeiling(t *testing.T) {
	t.Parallel()

	perf := plainPerf()
	perf.ClimbFpmCeiling = 0

	legs := []leg{{NM: 300, LevelFt: 12500}}

	got, err := flyLegs(legs, 0, 0, perf)
	if err != nil {
		t.Fatal(err)
	}

	checkFlown(t, "above the ceiling", got, legs)

	// 500 ft/min less 0.05 ft/min each foot: 10 ft/min at 9,800 ft.
	if got.Reached || got.TopFt < 9790 || got.TopFt > 9820 {
		t.Errorf("up to %v ft, reached %t", got.TopFt, got.Reached)
	}
}

// Nobody has figures of a climb above the ceiling: it ends there, and the
// cruise has the values of the highest entry. Without a ceiling the climb's
// rate at sea level is for all of it.
func TestFlyAboveCeiling(t *testing.T) {
	t.Parallel()

	legs := []leg{{NM: 300, LevelFt: 12500}}

	for ceiling, want := range map[int]struct{ top, climbed int }{
		10000: {10000, 40},
		0:     {12500, 25},
	} {
		perf := plainPerf()
		perf.CeilingFt = ceiling

		got, err := flyLegs(legs, 0, 0, perf)
		if err != nil {
			t.Fatal(err)
		}

		checkFlown(t, "above the ceiling", got, legs)

		// To 10,000 ft from 500 ft/min down to 100: 25 ft ln 5, in minutes.
		if whole(got.TopFt) != want.top || whole(got.Parts[PhaseClimb].Min) != want.climbed ||
			got.Reached != (ceiling == 0) {
			t.Errorf("a ceiling of %d ft: up to %v ft after %+v, reached %t", ceiling, got.TopFt,
				got.Parts[PhaseClimb], got.Reached)
		}
	}
}

// Fields higher than the altitudes: the flight goes down to its first, and
// stays where it is where it can't be higher at its end.
func TestFlyFromAbove(t *testing.T) {
	t.Parallel()

	legs := []leg{{NM: 60, LevelFt: 3500}}

	got, err := flyLegs(legs, 6000, 3000, plainPerf())
	if err != nil {
		t.Fatal(err)
	}

	checkFlown(t, "from above", got, legs)

	if got.Path[1].Phase != PhaseDescent || got.TopFt != 6000 || got.end().Ft != 3500 {
		t.Errorf("%+v, top %v, end %+v", got.Path[1], got.TopFt, got.end())
	}
}

// The legs of a flight in cruise all the way are those of the EFB app's
// pilot log: testdata/pilotlog.json has the NM, the minutes and the litres
// that legsOf in internal/plugin/src/efb/legs.js gives for the example's
// routes, in still air as here. With a climb and a descent they differ.
func TestFlyPilotLog(t *testing.T) {
	t.Parallel()

	b, err := os.ReadFile("testdata/pilotlog.json")
	if err != nil {
		t.Fatal(err)
	}

	var logs []struct {
		Route    string       `json:"route"`
		Aircraft string       `json:"aircraft"`
		Power    string       `json:"power"`
		Legs     [][3]float64 `json:"legs"`
	}

	err = json.Unmarshal(b, &logs)
	if err != nil {
		t.Fatal(err)
	}

	planes := goldenPlanes(t)

	for _, log := range logs {
		r := &planned{Route: exampleRoute(t, log.Route)}
		along, _ := r.lengths()
		perf := goldenPerf(planes[log.Aircraft], log.Power)
		perf.ClimbFpm, perf.DescentFpm = 0, 0

		legs := make([]leg, len(log.Legs))
		for i := range legs {
			p := &r.Route.Points[i+1]
			legs[i] = leg{NM: along[i+1] - along[i], LevelFt: p.LevelFt, FromStart: p.LevelAtEnd}
		}

		got, err := flyLegs(legs, 197, 384, perf)
		if err != nil {
			t.Fatal(err)
		}

		for i, want := range log.Legs {
			a, b := got.Over[i], got.Over[i+1]
			for j, v := range []float64{b.NM - a.NM, b.Min - a.Min, b.Fuel - a.Fuel} {
				if math.Abs(v-want[j]) > 0.0002 {
					t.Errorf(
						"%s, %s at %s, leg %d: %v; the pilot log has %v",
						log.Route,
						log.Aircraft,
						log.Power,
						i+1,
						v,
						want[j],
					)
				}
			}
		}
	}
}

package webplan

import (
	"math"
	"reflect"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/flightplan"
	"github.com/saschagrunert/skydemon-connect/internal/position"
	"github.com/saschagrunert/skydemon-connect/internal/route"
)

// madeProfile is a cruise profile of a true airspeed and a burn at each of
// the altitudes, 5,000 ft apart from the ground up.
func madeProfile(name string, kt float64, burns ...float64) flightplan.CruiseProfile {
	out := flightplan.CruiseProfile{Name: name, TrueAirspeed: true}
	for i, burn := range burns {
		out.Entries = append(out.Entries, route.CruiseEntry{LevelFt: i * 5000, Kt: kt, Burn: burn})
	}

	return out
}

// reservedCraft burns 12 L/h at 100 kt with "low" and 30 L/h at 120 kt with
// "high", at all altitudes, and 3 L taxiing. It has no climb and no descent,
// so that all of a way is cruise.
func reservedCraft(t *testing.T, reserves flightplan.Reserves) *craft {
	t.Helper()

	c := exampleCraft(t, exampleDA40)
	c.Plane.FuelShown = flightplan.FuelShownLitres
	c.Plane.Flown = route.Performance{TaxiFuel: 3}
	c.Plane.Reserves = reserves
	c.Plane.Cruise = []flightplan.CruiseProfile{
		madeProfile("low", 100, 12), madeProfile("high", 120, 30),
	}

	return c
}

// usualReserves are what most of SkyDemon's aircraft have, but for the
// contingency, of which 5 % would be on the edge of what is rounded.
func usualReserves() flightplan.Reserves {
	return flightplan.Reserves{Landing: 4, Contingency: 0.06, HoldingMinutes: 45}
}

// diverting is r with an alternate so far north of its end, at an altitude,
// 0 for the route's, its field at the elevation.
func diverting(r *planned, nm float64, levelFt, elevation int) *planned {
	to := r.Route.Points[len(r.Route.Points)-1]
	to.Lat += nm * position.MetersPerNM / position.LatDistanceM(0, 1)
	to.LevelFt, to.FlightLevel = levelFt, false
	r.Route.Alternates = []flightplan.Point{to}
	r.Head.Alternate = &Airfield{ElevationFt: &elevation}

	return r
}

// neededLines are the lines of n in SkyDemon's order.
func neededLines(n *Needed) []float64 {
	return []float64{
		n.Taxi, n.Trip, n.Diversion, n.Holding, n.Landing, n.Contingency, n.Final,
	}
}

// neededParts are the lines' names as Needed.Short has them.
func neededParts() []NeededPart {
	return []NeededPart{
		NeededTaxi, NeededTrip, NeededDiversion, NeededHolding, NeededLanding,
		NeededContingency, NeededFinal,
	}
}

// checkNeeded fails for a row whose fuel needed doesn't add up.
func checkNeeded(tb testing.TB, c *Choice, taxi float64) {
	tb.Helper()

	n := c.Needed
	if n == nil {
		return
	}

	sum := 0.0
	for _, line := range neededLines(n) {
		sum += line
	}

	if math.Abs(sum-n.Total) > 1e-6 || slices.Min(neededLines(n)) < 0 || n.Trip != *c.Trip ||
		(n.Alternate == nil && n.Diversion != 0) {
		tb.Errorf("%s: lines %v of %v, trip %v", c.Name, neededLines(n), n.Total, *c.Trip)
	}

	if c.Usable == nil {
		if n.Spare != nil || n.Short != nil {
			tb.Errorf("%s: %+v of fuel not known", c.Name, n)
		}

		return
	}

	usable := *c.Usable + taxi
	if n.Taxi != taxi || math.Abs(*n.Spare-(usable-n.Total)) > 1e-6 ||
		(n.Short != nil) != (*n.Spare < 0) {
		tb.Errorf("%s: %v of %v to spare, short of %v", c.Name, *n.Spare, usable, n.Short)
	}

	if n.Short == nil {
		return
	}

	// What comes before the line it is short of is covered.
	last := slices.Index(neededParts(), *n.Short)
	for i, line := range neededLines(n)[:last+1] {
		if usable -= line; (usable < -1e-6) != (i == last) {
			tb.Errorf("%s: %v short of %s, not of %s", c.Name, usable, *n.Short, neededParts()[i])
		}
	}
}

// 60 NM at 120 kt take half an hour and 15 L, and the 40 NM to the alternate
// 20 min and 10 L. 45 min of holding are 9 L of the first profile's, whatever
// is flown, and 6 % of the trip are 0.9 L.
func TestNeededByHand(t *testing.T) {
	t.Parallel()

	const far = 40

	usual, all := usualReserves(), []float64{3, 15, 10, 9, 4, 0.9, 0}

	for _, tc := range []struct {
		name     string
		reserves flightplan.Reserves
		usable   float64
		dist     float64
		lines    []float64
		total    float64
		spare    float64
		short    NeededPart
	}{
		{"enough", usual, 50, far, all, 41.9, 8.1, ""},
		{"just enough", usual, 41.9, far, all, 41.9, 0, ""},
		{"no alternate", usual, 50, 0, []float64{3, 15, 0, 9, 4, 0.9, 0}, 31.9, 18.1, ""},
		{"not for the contingency", usual, 41.8, far, all, 41.9, -0.1, NeededContingency},
		{"not for the landing", usual, 40.9, far, all, 41.9, -1, NeededLanding},
		{"not for all of the holding", usual, 36.9, far, all, 41.9, -5, NeededHolding},
		{"just to the alternate", usual, 28, far, all, 41.9, -13.9, NeededHolding},
		{"not to the alternate", usual, 27.9, far, all, 41.9, -14, NeededDiversion},
		{"not to the destination", usual, 17.9, far, all, 41.9, -24, NeededTrip},
		{"not to the takeoff", usual, 2.9, far, all, 41.9, -39, NeededTaxi},
		{"nothing set", flightplan.Reserves{}, 50, 0, []float64{3, 15, 0, 0, 0, 0, 0}, 18, 32, ""},
		{
			"a final reserve",
			flightplan.Reserves{FinalMinutes: 30},
			23, 0,
			[]float64{3, 15, 0, 0, 0, 0, 6},
			24, -1, NeededFinal,
		},
	} {
		c := reservedCraft(t, tc.reserves)

		r := madeRoute(c, []leg{{60, 3000, true}}, tc.usable-3)
		if tc.dist > 0 {
			r = diverting(r, tc.dist, 0, 0)
		}

		s, err := sumsOf(madeFlight([2]int{}, []*craft{c}, r).pick(Picks{Power: "high"}))
		if err != nil {
			t.Fatal(err)
		}

		row := New("test").choiceOf(s)
		checkNeeded(t, &row, 3)

		got, short := row.Needed, NeededPart("")
		if got.Short != nil {
			short = *got.Short
		}

		if !slices.Equal(neededLines(got), tc.lines) || got.Total != tc.total ||
			*got.Spare != tc.spare || short != tc.short ||
			got.Reserve != (tc.reserves.HoldingMinutes+tc.reserves.FinalMinutes > 0) ||
			got.HoldingMin != int(tc.reserves.HoldingMinutes) ||
			got.FinalMin != int(tc.reserves.FinalMinutes) ||
			got.ContingencyPercent != tc.reserves.Contingency*100 {
			t.Errorf("%s: %+v, %v to spare, short of %q", tc.name, got, *got.Spare, short)
		}

		var want *Diversion
		if tc.dist > 0 {
			want = &Diversion{NM: far, Track: 360, LevelFt: 3000, Top: 3000, Minutes: 20}
		}

		if !reflect.DeepEqual(got.Alternate, want) {
			t.Errorf("%s: %+v", tc.name, got.Alternate)
		}
	}
}

// In another unit the lines are 0.79, 3.96, 2.64, 2.38, 1.06 and 0.24 gal of
// 11.07: what rounding cuts off most goes up.
func TestNeededInGallons(t *testing.T) {
	t.Parallel()

	c := reservedCraft(t, usualReserves())
	f := madeFlight(
		[2]int{},
		[]*craft{c},
		diverting(madeRoute(c, []leg{{60, 3000, true}}, 47), 40, 0, 0),
	)
	f.Head.FuelUnit = flightplan.FuelShownUSGallons

	s, err := sumsOf(f.pick(Picks{Power: "high"}))
	if err != nil {
		t.Fatal(err)
	}

	got, want := s.Needed, []float64{0.8, 4, 2.6, 2.4, 1.1, 0.2, 0}
	if !slices.Equal(neededLines(got), want) || got.Total != 11.1 || *got.Spare != 2.1 {
		t.Errorf("%+v, %v to spare", got, *got.Spare)
	}
}

// Holding and the final reserve burn what the aircraft's first profile does,
// whichever is picked: the most from the ground up to the altitudes flown.
func TestNeededReserveBurn(t *testing.T) {
	t.Parallel()

	low, high := madeProfile("low", 100, 12), madeProfile("high", 120, 30)

	for _, tc := range []struct {
		name             string
		cruise           []flightplan.CruiseProfile
		power            string
		level, alternate int
		hourly           float64
	}{
		{"with the first", []flightplan.CruiseProfile{low, high}, "low", 3000, 0, 12},
		{"with another", []flightplan.CruiseProfile{low, high}, "high", 3000, 0, 12},
		{"the first isn't the thriftiest", []flightplan.CruiseProfile{high, low}, "low", 3000, 0, 30},
		{
			"the first can't be planned with",
			[]flightplan.CruiseProfile{madeProfile("broken", 100, 0), low, high},
			"low", 3000, 0, 12,
		},
		{
			"the first can't be picked",
			[]flightplan.CruiseProfile{madeProfile("", 120, 30), low},
			"low", 3000, 0, 30,
		},
		{
			"more higher up",
			[]flightplan.CruiseProfile{madeProfile("low", 100, 12, 17, 27)},
			"low", 3000, 0, 15,
		},
		{
			"more lower down",
			[]flightplan.CruiseProfile{madeProfile("low", 100, 14, 12, 27)},
			"low", 5000, 0, 14,
		},
		{
			"more on the way to the alternate",
			[]flightplan.CruiseProfile{madeProfile("low", 100, 12, 12, 27)},
			"low", 3000, 6000, 15,
		},
	} {
		c := reservedCraft(t, flightplan.Reserves{HoldingMinutes: 60, FinalMinutes: 30})
		c.Plane.Cruise = tc.cruise

		r := madeRoute(c, []leg{{60, tc.level, true}}, 100)
		if tc.alternate > 0 {
			r = diverting(r, 60, tc.alternate, 0)
		}

		s, err := sumsOf(madeFlight([2]int{}, []*craft{c}, r).pick(Picks{Power: tc.power}))
		if err != nil {
			t.Fatal(err)
		}

		if got := s.reserveBurn(); math.Abs(got-tc.hourly) > 1e-9 ||
			math.Abs(s.Needed.Holding-tc.hourly) > 0.1 ||
			math.Abs(s.Needed.Final-tc.hourly/2) > 0.1 {
			t.Errorf("%s: %v an hour, %+v", tc.name, got, s.Needed)
		}
	}
}

// The way to the alternate is a flight of its own, with its climb from the
// destination's field and its descent, at its own altitude, or at the
// route's with that. One of the same way burns just what the trip does.
func TestNeededDiversion(t *testing.T) {
	t.Parallel()

	perf := &route.Performance{
		ClimbFpm: 500, ClimbFpmCeiling: 500, ClimbKIAS: 100, ClimbBurn: 30, ClimbBurnCeiling: 30,
		DescentFpm: 500, DescentKIAS: 100, DescentBurn: 12, CeilingFt: 20000,
	}

	for _, tc := range []struct {
		name       string
		nm         float64
		levelFt    int
		elevations [2]int
		picks      Picks
		want       Diversion
		burned     float64
	}{
		// 5 L up in 10 min, 1.6 down in 8, and 28.4 NM at 125 kt and 20 L/h
		// between them, see TestWindSlopesByHand.
		{
			"as the trip", 60.04, 0,
			[2]int{},
			Picks{},
			Diversion{NM: 60, Track: 360, LevelFt: 5000, Top: 5000, Minutes: 32},
			11.145,
		},
		// 3 L up in 6 min, 0.8 down in 4, and 42.8 NM.
		{
			"at its own altitude", 60.04, 3000,
			[2]int{},
			Picks{},
			Diversion{NM: 60, Track: 360, LevelFt: 3000, Top: 3000, Minutes: 31},
			10.649,
		},
		{
			"at its own altitude, another picked", 60.04, 3000,
			[2]int{},
			Picks{Altitude: "7000"},
			Diversion{NM: 60, Track: 360, LevelFt: 3000, Top: 3000, Minutes: 31},
			10.649,
		},
		// 7 L up in 14 min, 2.4 down in 12, and 13.5 NM.
		{
			"with the altitude picked", 60.04, 0,
			[2]int{},
			Picks{Altitude: "7000"},
			Diversion{NM: 60, Track: 360, LevelFt: 7000, Top: 7000, Minutes: 32},
			11.556,
		},
		// 3 L up from 2,000 ft in 6 min, 0.8 down to 3,000 ft in 4, and 42.1 NM.
		{
			"between high fields", 60.04, 0,
			[2]int{2000, 2000},
			Picks{},
			Diversion{NM: 60, Track: 360, LevelFt: 5000, Top: 5000, Minutes: 30},
			10.542,
		},
		// 1.4 L down to 1,500 ft in 7 min, and 36.9 NM.
		{
			"to a lower field", 60.04, 0,
			[2]int{2000, 500},
			Picks{},
			Diversion{NM: 60, Track: 360, LevelFt: 5000, Top: 5000, Minutes: 31},
			10.306,
		},
		// 2,110 ft up and 1,110 down are 7.2 and 3.8 NM.
		{
			"too near for its altitude", 11, 0,
			[2]int{},
			Picks{},
			Diversion{NM: 11, Track: 360, LevelFt: 5000, Top: 2110, Minutes: 6},
			2.554,
		},
		{
			"the destination itself", 0, 0,
			[2]int{},
			Picks{},
			Diversion{NM: 0, Track: 360, LevelFt: 5000, Top: 0, Minutes: 0},
			0,
		},
	} {
		f := northFlight(t, 5000, perf)
		f.Head.To.ElevationFt = &tc.elevations[0]
		diverting(f.Routes[0], tc.nm, tc.levelFt, tc.elevations[1])

		s, err := sumsOf(f.pick(tc.picks))
		if err != nil {
			t.Fatal(err)
		}

		burned := s.Onward.Flown.end().Fuel
		if got := *s.Needed.Alternate; got != tc.want || math.Abs(burned-tc.burned) > 0.001 ||
			math.Abs(s.Needed.Diversion-burned) > 0.1 {
			t.Errorf("%s: %+v, burned %v, as %v", tc.name, got, burned, s.Needed.Diversion)
		}
	}
}

// The altitude of an alternate without one of its own is the route's, or,
// where that has none, the one its last leg is counted at.
func TestNeededAlternateLevel(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		name  string
		route int
		legs  []leg
		want  int
	}{
		{"the route's", 4000, []leg{{30, 4000, true}, {30, 2500, true}}, 4000},
		{"the last leg's", 0, []leg{{30, 4000, true}, {30, 2500, true}}, 2500},
		{"the lowest compared", 0, []leg{{60, 0, true}}, 1000},
	} {
		c := reservedCraft(t, usualReserves())
		r := diverting(madeRoute(c, tc.legs, 50), 40, 0, 0)
		r.Route.LevelFt, r.Route.Alternates[0].LevelFt = tc.route, tc.route

		s, err := sumsOf(madeFlight([2]int{}, []*craft{c}, r).pick(Picks{}))
		if err != nil {
			t.Fatal(err)
		}

		if got := s.Needed.Alternate.LevelFt; got != tc.want {
			t.Errorf("%s: %d ft", tc.name, got)
		}
	}
}

// The way to the alternate is in the forecast where that has all of it for as
// long as it takes, else in still air, and nothing is told of fuel needed
// where the wind doesn't let the aircraft get there.
func TestNeededInWind(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		name string
		// The wind of the hours, and how many of them there are.
		wind   profile
		hours  int
		near   bool
		trip   float64
		inWind bool
		burned float64
	}{
		// 100 kt of 125: 60 NM in 36 min and 12 L, and 25 in 15 and 5.
		{"against it", steady(360, 25), 3, true, 12, true, 5},
		// 60 NM in 24 min and 8 L, and 25 in 10 and 3.3.
		{"with it", steady(180, 25), 3, true, 8, true, 3.3},
		// 25 NM in 12 min and 4 L.
		{"not known there", steady(360, 25), 3, false, 12, false, 4},
		{"not known for so long", steady(360, 25), 2, true, 12, false, 4},
	} {
		f := northFlight(t, 3000, &route.Performance{})
		diverting(f.Routes[0], 25, 0, 0)

		air := inWind(f, slices.Repeat([]profile{tc.wind}, tc.hours)...)
		if tc.near {
			for _, c := range f.Routes[0].diversion().area(0).Corners {
				air.Winds.Corners[c] = air.Winds.Corners[f.area().Corners[0]]
			}
		}

		// It leaves half an hour after the first of them.
		air.Off = air.Off.Add(30 * time.Minute)

		s, err := sumsOf(f.pick(Picks{}).in(air))
		if err != nil {
			t.Fatal(err)
		}

		if got := s.Needed; got.Trip != tc.trip || got.Alternate.Wind != tc.inWind ||
			math.Abs(got.Diversion-tc.burned) > 1e-9 {
			t.Errorf("%s: trip %v, diversion %v, %+v", tc.name, got.Trip, got.Diversion,
				*got.Alternate)
		}
	}
}

// A storm only on the way to the alternate leaves the trip its figures.
func TestNeededInStorm(t *testing.T) {
	t.Parallel()

	f := northFlight(t, 3000, &route.Performance{})
	diverting(f.Routes[0], 60, 0, 0)

	air, storm := inWind(f, steady(0, 0), steady(0, 0), steady(0, 0)), steady(360, 120)
	for _, c := range f.Routes[0].diversion().area(0).Corners {
		if air.Winds.Corners[c] == nil {
			air.Winds.Corners[c] = []profile{storm, storm, storm}
		}
	}

	s, err := sumsOf(f.pick(Picks{}).in(air))
	if err != nil {
		t.Fatal(err)
	}

	row, notes := New("test").choiceOf(s), notesOf(s, exampleNow())
	if row.Needed != nil || row.Trip == nil || !slices.ContainsFunc(notes, func(n Note) bool {
		return n.Code == NoteAlternate && n.Check && strings.Contains(n.Text, "too strong")
	}) {
		t.Errorf("%+v, %+v", row.Needed, notes)
	}

	// Too strong for the trip itself nothing is told of the alternate.
	s, err = sumsOf(f.pick(Picks{}).in(inWind(f, storm, storm)))
	if err != nil {
		t.Fatal(err)
	}

	if notes = notesOf(s, exampleNow()); s.Needed != nil ||
		strings.Contains(codes(notes), string(NoteAlternate)) {
		t.Errorf("%+v, %+v", s.Needed, notes)
	}
}

// The example's route with an alternate, as the page gets it: 27 NM from
// EDFE at its own 2,500 ft, whatever is picked.
func TestNeededOfExample(t *testing.T) {
	t.Parallel()

	const last = `ToType="Aerodrome" Level="MSL" LevelChange="B" />`

	p := openedPlanner(t, opening{Name: exampleFile, With: []string{
		last, last + `<Alternate To="N500000.00 E0075600.00" ToType="Aerodrome" Level="2500" />`,
	}}, opening{Name: exampleC172})

	f := p.flights[0]
	for _, question := range f.Head.Questions {
		for _, row := range rowsFor(t, p, 0, question, Picks{}) {
			if row.Needed == nil || row.Needed.Alternate == nil {
				t.Fatalf("%s: %+v", row.Name, row.Needed)
			}

			picks := Picks{}.with(question, row.ID)
			if plan := planOf(t, p, 0, picks); !reflect.DeepEqual(row.Needed, plan.Flown.Needed) {
				t.Errorf("%s: %+v, the plan %+v", row.Name, row.Needed, plan.Flown.Needed)
			}

			if one := row.Needed.Alternate; one.LevelFt != 2500 || one.NM != 27 ||
				one.Track != 274 || *f.Head.Routes[0].Onward != one.NM {
				t.Errorf("%s: %+v", row.Name, one)
			}
		}
	}

	plan := planOf(t, p, 0, Picks{})
	if got := codes(plan.Notes); got != "elevation!" {
		t.Errorf("notes %s: %+v", got, plan.Notes)
	}

	// Without an altitude of its own it is flown to at the picked one.
	p = openedPlanner(t, opening{Name: exampleFile, With: []string{last, last + eastAlternate}})

	for picked, want := range map[string]int{"": 4500, "2500": 2500, "6500": 6500} {
		got := planOf(t, p, 0, Picks{Altitude: picked}).Flown
		if one := got.Needed.Alternate; one.LevelFt != want {
			t.Errorf("at %q: %+v", picked, one)
		}
	}
}

// eastAlternate is an alternate for the example's route, as SkyDemon saves
// one at the route's altitude: 27 NM from EDFE, on no corner of the wind that
// is asked for the route.
const eastAlternate = `<Alternate To="N495800.00 E0092000.00" ToType="Aerodrome" Level="MSL" ` +
	`LevelChange="B" />`

// The longest way, the slowest aircraft and the most it can burn give figures
// all the same, that add up.
func TestNeededOfMost(t *testing.T) {
	t.Parallel()

	const most = 1e6

	c := reservedCraft(t, flightplan.Reserves{
		Landing: most, Contingency: 10, HoldingMinutes: most, FinalMinutes: most,
	})
	c.Plane.FuelShown = flightplan.FuelShownLb
	c.Plane.Cruise = []flightplan.CruiseProfile{madeProfile("low", 1, most)}

	r := madeRoute(c, []leg{{1, 3000, true}}, 50)
	points := r.Route.Points[:1]

	for i := range maxPoints - 1 {
		points = append(points, flightplan.Point{Lon: 180 * float64(i%2), LevelFt: 3000})
	}

	r.Route.Points = points

	s, err := sumsOf(madeFlight([2]int{}, []*craft{c}, diverting(r, 5000, 0, 0)).pick(Picks{}))
	if err != nil {
		t.Fatal(err)
	}

	n, sum := s.Needed, 0.0
	for _, line := range neededLines(n) {
		sum += line
	}

	if n.Trip < 1e13 || math.Abs(n.Contingency/n.Trip-10) > 1e-9 ||
		math.Abs(sum/n.Total-1) > 1e-12 || *n.Short != NeededTrip {
		t.Errorf("%+v, short of %s", n, *n.Short)
	}
}

// Of a plan of SimBrief's nothing is counted, as it has its own reserves, and
// neither is anything without an aircraft. Without its fuel known a flight
// still needs as much.
func TestNeededNotKnown(t *testing.T) {
	t.Parallel()

	p := openedPlanner(t, opening{Name: exampleDA40})

	_, err := p.openData("", exampleAnswer(t))
	if err != nil {
		t.Fatal(err)
	}

	if plan := planOf(t, p, 0, Picks{}); plan.Flown.Trip == nil || plan.Flown.Needed != nil {
		t.Errorf("SimBrief's: %+v", plan.Flown.Needed)
	}

	c := reservedCraft(t, usualReserves())
	f := madeFlight([2]int{}, []*craft{c}, madeRoute(c, []leg{{60, 3000, true}}, 50))
	f.Routes[0].Route.Loads, c.Plane.Defaults, c.Plane.Capacities = nil, nil, nil

	s, err := sumsOf(f.pick(Picks{}))
	if err != nil {
		t.Fatal(err)
	}

	// 36 min at 12 L/h.
	row := New("test").choiceOf(s)
	checkNeeded(t, &row, 3)

	if got := row.Needed; row.Left != nil || got.Total != 23.6 || got.Spare != nil {
		t.Errorf("of fuel not known: %+v", got)
	}

	f.Head.Known, f.Crafts = false, nil

	s, err = sumsOf(f.pick(Picks{}))
	if err != nil {
		t.Fatal(err)
	}

	if row = New("test").choiceOf(s); row.Needed != nil {
		t.Errorf("of no aircraft: %+v", row.Needed)
	}
}

// Whole numbers that add up to a total: those cut most go up, and none that
// is 0.
func TestAddUp(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		parts []float64
		total int
		want  []int
	}{
		{[]float64{100, 90, 40, 9, 0}, 239, []int{100, 90, 40, 9, 0}},
		{[]float64{50.5, 20.4, 0, 3.3}, 74, []int{51, 20, 0, 3}},
		{[]float64{50.5, 20.6, 0, 3.3}, 75, []int{51, 21, 0, 3}},
		{[]float64{50.5, 20.9, 0, 3.3}, 72, []int{50, 20, 0, 2}},
		{[]float64{10.9, 0}, 12, []int{12, 0}},
		{[]float64{0.4}, -1, []int{0}},
		{[]float64{0, 0}, 1, []int{0, 0}},
		{nil, 1, []int{}},
	} {
		if got := addUp(tc.parts, tc.total); !slices.Equal(got, tc.want) {
			t.Errorf("%v to %d: %v", tc.parts, tc.total, got)
		}
	}
}

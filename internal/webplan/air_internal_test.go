package webplan

import (
	"cmp"
	"encoding/json/v2"
	"fmt"
	"math"
	"os"
	"slices"
	"testing"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/flightplan"
	"github.com/saschagrunert/skydemon-connect/internal/position"
	"github.com/saschagrunert/skydemon-connect/internal/route"
)

// inWind is f in the winds of the hours after it leaves, each one the same
// everywhere.
func inWind(f *flight, hours ...profile) *aloft {
	needs, off := f.area(), exampleNow()
	out := &winds{
		Asked: &request{
			Corners: needs.Corners, Levels: levelsTo(needs.pressure()),
			First: off, Last: off.Add(time.Duration(len(hours)-1) * time.Hour),
		},
		Corners: map[corner][]profile{}, Clouds: map[corner][]cloudsAt{},
	}

	for _, c := range needs.Corners {
		out.Corners[c], out.Clouds[c] = hours, make([]cloudsAt, len(hours))
	}

	return &aloft{Winds: out, Off: off}
}

// steady is one wind at all altitudes.
func steady(deg, kt float64) profile {
	return profile{{Ft: 0, Wind: windFrom(deg, kt)}, {Ft: 10000, Wind: windFrom(deg, kt)}}
}

// northFlight is a flight from 50° to 51° north along 8° east, of one leg,
// in an aircraft of 125 kt.
func northFlight(t *testing.T, altitude int, perf *route.Performance) *flight {
	t.Helper()

	nm := position.LatDistanceM(50, 51) / position.MetersPerNM

	return flightOfLegs(t, [2]int{}, perf, leg{nm, altitude, true})
}

// flightOfLegs is a flight of legs due north from 50° north, 8° east, between
// fields of the elevations, in an aircraft of 125 kt.
func flightOfLegs(
	t *testing.T,
	elevations [2]int,
	perf *route.Performance,
	legs ...leg,
) *flight {
	t.Helper()

	c := exampleCraft(t, exampleDA40)
	c.Plane.Flown = *perf
	c.Plane.Cruise = []flightplan.CruiseProfile{{
		Name: "all", TrueAirspeed: true,
		Entries: []route.CruiseEntry{{LevelFt: 0, Kt: 125, Burn: 20}},
	}}

	return madeFlight(elevations, []*craft{c}, madeRoute(c, legs, 60))
}

// What the wind makes of a flight, worked out by hand: 60.04 NM due north
// at 125 kt, without a climb or a descent.
func TestWindByHand(t *testing.T) {
	t.Parallel()

	calm, more := steady(0, 0), steady(360, 50)

	for _, tc := range []struct {
		name          string
		hours         []profile
		minutes, near float64
		tail          int
		wind          LegWind
	}{
		{"none", []profile{calm, calm}, 28.82, 0.005, 0, LegWind{0, 360, 0}},
		{
			"against",
			[]profile{steady(360, 25), steady(360, 25)},
			36.02, 0.005, -25,
			LegWind{-25, 360, 25},
		},
		{
			"from behind",
			[]profile{steady(180, 25), steady(180, 25)},
			24.02, 0.005, 25,
			LegWind{25, 180, 25},
		},
		// √(125² − 35²) is 120.
		{
			"from the side",
			[]profile{steady(270, 35), steady(270, 35)},
			30.02, 0.005, -5,
			LegWind{-5, 270, 35},
		},
		{
			"between two altitudes", slices.Repeat([]profile{{
				{2000, windFrom(360, 10)}, {4000, windFrom(360, 40)},
			}}, 2), 36.02, 0.005, -25, LegWind{-25, 360, 25},
		},
		// By its degrees it would be from the south.
		{
			"between two directions", slices.Repeat([]profile{{
				{2000, windFrom(350, 25)}, {4000, windFrom(10, 25)},
			}}, 2), 35.89, 0.005, -25, LegWind{-25, 360, 25},
		},
		// 125t − 25t² NM in t hours.
		{"rising", []profile{calm, more}, 32.30, 0.02, -13, LegWind{-13, 360, 13}},
		// 175t − 93t² NM: in the wind of when still air is where it takes as
		// long as in still air.
		{
			"falling to the other side",
			[]profile{steady(180, 50), steady(360, 136)},
			27.09, 0.02, 8,
			LegWind{8, 180, 8},
		},
		{"after the last hour", []profile{more, more}, 48.03, 0.005, -50, LegWind{-50, 360, 50}},
	} {
		f := northFlight(t, 3000, &route.Performance{})

		s, err := sumsOf(f.pick(Picks{}).in(inWind(f, tc.hours...)))
		if err != nil {
			t.Fatal(err)
		}

		row := New("test").choiceOf(s)
		if got := s.Flown.end().Min; math.Abs(got-tc.minutes) > tc.near ||
			*row.Wind.Tail != tc.tail || *s.legWind(1) != tc.wind || row.Limit != nil {
			t.Errorf("%s: %.2f min, %d kt, %+v", tc.name, got, *row.Wind.Tail, *s.legWind(1))
		}

		// In the middle of 31 pieces of 1.94 NM.
		if at := row.Wind.At; len(at) != 31 || at[0][0] != 1 || at[30][0] != 59.1 {
			t.Errorf("%s: places %v", tc.name, at)
		}

		if still := s.Still.end().Min; math.Abs(still-28.82) > 0.005 || s.still().Minutes != 29 {
			t.Errorf("%s: %.2f min in still air", tc.name, still)
		}
	}
}

// A climb and a descent take the time they do in still air, and the way the
// wind leaves of it: against 30 kt 5 NM less in 10 min.
func TestWindSlopesByHand(t *testing.T) {
	t.Parallel()

	perf := &route.Performance{
		ClimbFpm: 500, ClimbFpmCeiling: 500, ClimbKIAS: 100, ClimbBurn: 30, ClimbBurnCeiling: 30,
		DescentFpm: 500, DescentKIAS: 100, DescentBurn: 12, CeilingFt: 20000,
	}

	for _, tc := range []struct {
		name                    string
		wind                    profile
		minutes, climb, descent float64
	}{
		{"none", steady(0, 0), 31.64, 17.50, 14.13},
		{"against", steady(360, 30), 41.63, 12.50, 10.13},
	} {
		f := northFlight(t, 5000, perf)

		s, err := sumsOf(f.pick(Picks{}).in(inWind(f, tc.wind, tc.wind)))
		if err != nil {
			t.Fatal(err)
		}

		parts := s.Flown.Parts
		for _, one := range []struct {
			what            string
			got, want, near float64
		}{
			{"minutes", s.Flown.end().Min, tc.minutes, 0.01},
			{"NM of the climb", parts[PhaseClimb].NM, tc.climb, 0.01},
			{"NM of the descent", parts[PhaseDescent].NM, tc.descent, 0.01},
			{"minutes of the climb", parts[PhaseClimb].Min, 10, 1e-6},
			{"minutes of the descent", parts[PhaseDescent].Min, 8, 1e-6},
			{"burned in the climb", parts[PhaseClimb].Fuel, 5, 1e-6},
			{"burned in the descent", parts[PhaseDescent].Fuel, 1.6, 1e-6},
		} {
			if math.Abs(one.got-one.want) > one.near {
				t.Errorf("%s: %s %.3f, want %.3f", tc.name, one.what, one.got, one.want)
			}
		}
	}
}

// The wind of a leg is that of all its minutes, also of a narrow one that it
// climbs through slowly, but what that gives isn't by its mean: a wind that
// turns costs, too.
func TestWindOfLeg(t *testing.T) {
	t.Parallel()

	// 600 ft at 45 kt, 1.2 of the 6 min to 3,000 ft, at some 16 kt over the
	// ground.
	jet := profile{
		{Ft: 1100, Wind: wind{}},
		{Ft: 1300, Wind: windFrom(360, 45)},
		{Ft: 1700, Wind: windFrom(360, 45)},
		{Ft: 1900, Wind: wind{}},
	}
	perf := &route.Performance{
		ClimbFpm: 500, ClimbFpmCeiling: 500, ClimbKIAS: 60, ClimbBurn: 30, ClimbBurnCeiling: 30,
		CeilingFt: 20000,
	}
	f := northFlight(t, 3000, perf)
	f.Routes[0].Route.Points[1].Lat = 50.1

	s, err := sumsOf(f.pick(Picks{}).in(inWind(f, jet, jet)))
	if err != nil {
		t.Fatal(err)
	}

	mean := 1.2 * 45 / s.Flown.end().Min
	if got := s.legWind(1); got.From != 360 || got.Kt != whole(mean) || got.Tail != -got.Kt {
		t.Errorf("%+v, want %.2f kt in %.2f min", got, mean, s.Flown.end().Min)
	}

	// Between two points at one place there is none.
	f = flightOfLegs(t, [2]int{}, perf, leg{3, 3000, true}, leg{0, 3000, true}, leg{20, 3000, true})

	s, err = sumsOf(f.pick(Picks{}).in(inWind(f, jet, jet)))
	if err != nil {
		t.Fatal(err)
	}

	if got := s.legWind(2); got != nil || s.legWind(1) == nil || s.legWind(3) == nil {
		t.Errorf("%+v on a leg of 0 NM", got)
	}

	// 60 kt from the east, then as long from the west: √(125² − 60²) is 110.
	f = northFlight(t, 3000, &route.Performance{})
	air := inWind(f, steady(90, 60), steady(90, 60))
	air.Winds.Corners[corner{Lat: 101, Lon: 16}] = []profile{steady(270, 60), steady(270, 60)}

	s, err = sumsOf(f.pick(Picks{}).in(air))
	if err != nil {
		t.Fatal(err)
	}

	if got := s.legWind(1); got.Tail != -15 || got.Kt > 2 || *s.wind().Tail != -15 {
		t.Errorf("%+v, %d kt in level flight", got, *s.wind().Tail)
	}
}

// Each place of the wind of a row is in level flight, on one track, and each
// part of that has one, but where there are more parts than places.
func TestWindPlaces(t *testing.T) {
	t.Parallel()

	south, many := steady(180, 30), make([]leg, 50)
	for i := range many {
		many[i] = leg{NM: 6, LevelFt: 3000 + 500*(i%2), FromStart: true}
	}

	for _, tc := range []struct {
		name  string
		legs  []leg
		parts int
	}{
		{"short", []leg{{30, 4500, true}, {30, 2500, true}}, 2},
		{"long", []leg{{72, 6500, true}, {66, 2500, true}}, 2},
		{"at one altitude", []leg{{72, 4500, true}, {66, 4500, true}}, 1},
		{"with a short part", []leg{{16, 2500, true}, {3, 3500, true}, {300, 4500, true}}, 3},
		{"in many parts", many, 48},
	} {
		f := flightOfLegs(t, [2]int{}, plainPerf(), tc.legs...)

		// Every other leg goes back south, against the wind.
		points := f.Routes[0].Route.Points
		for i, before := 1, points[0].Lat; i < len(points); i++ {
			north := points[i].Lat - before
			if i%2 == 0 {
				north = -north
			}

			before, points[i].Lat = points[i].Lat, points[i-1].Lat+north
		}

		s, err := sumsOf(f.pick(Picks{}).in(inWind(f, south, south)))
		if err != nil {
			t.Fatal(err)
		}

		row := New("test").choiceOf(s)
		checkWind(t, &row)

		for _, one := range row.Wind.At {
			i := slices.IndexFunc(s.NM, func(nm float64) bool { return nm > one[0] })
			if want := []float64{-30, 30}[i%2]; one[1] != want {
				t.Errorf("%s: %v on leg %d", tc.name, one, i)
			}
		}

		if parts := levelParts(row.Path); len(parts) != tc.parts {
			t.Errorf("%s: %d parts", tc.name, len(parts))
		} else if len(parts) <= mostPlaces {
			for _, part := range parts {
				if !slices.ContainsFunc(row.Wind.At, func(at [4]float64) bool {
					return at[0] >= part[0] && at[0] <= part[1]
				}) {
					t.Errorf("%s: no place in %v", tc.name, part)
				}
			}
		}
	}
}

// levelParts are where the parts of a path in level flight start and end, in
// NM from the start.
func levelParts(path []PathPoint) [][2]float64 {
	var out [][2]float64

	for i, p := range path {
		switch {
		case p.Phase != PhaseCruise:
		case path[i-1].Phase == PhaseCruise:
			out[len(out)-1][1] = p.NM
		default:
			out = append(out, [2]float64{path[i-1].NM, p.NM})
		}
	}

	return out
}

// Where the wind leaves 10 kt or less, or blows faster across the track than
// the aircraft flies, nothing is counted but what doesn't need the time, in
// level flight and in a climb alike.
func TestWindTooStrong(t *testing.T) {
	t.Parallel()

	climbing := &route.Performance{
		ClimbFpm: 500, ClimbFpmCeiling: 500, ClimbKIAS: 60, ClimbBurn: 30, ClimbBurnCeiling: 30,
		CeilingFt: 20000,
	}

	for _, tc := range []struct {
		name  string
		perf  *route.Performance
		wind  profile
		limit string
	}{
		{"on the nose", &route.Performance{}, steady(360, 120), "wind"},
		{"just too much", &route.Performance{}, steady(360, 115), "wind"},
		{"just not", &route.Performance{}, steady(360, 114.9), ""},
		{"from the side", &route.Performance{}, steady(90, 130), "wind"},
		// 127 kt across, more than it flies, and as much from behind.
		{"from behind at an angle", &route.Performance{}, steady(225, 180), "wind"},
		{"just not across", &route.Performance{}, steady(225, 176), ""},
		{"in the climb", climbing, steady(360, 60), "wind"},
		{"across the climb", climbing, steady(250, 100), "wind"},
		{"above it", climbing, profile{
			{Ft: 3200, Wind: windFrom(360, 40)}, {Ft: 3400, Wind: windFrom(360, 120)},
		}, ""},
	} {
		f := northFlight(t, 3000, tc.perf)
		air := inWind(f, tc.wind, tc.wind)

		s, err := sumsOf(f.pick(Picks{}).in(air))
		if err != nil {
			t.Fatal(err)
		}

		row, limit := New("test").choiceOf(s), ""
		if row.Limit != nil {
			limit = string(*row.Limit)
		}

		if limit != tc.limit || row.Reached != (limit == "") ||
			(row.Minutes == nil) != (limit != "") || (row.Trip == nil) != (limit != "") ||
			(row.Wind == nil) != (limit != "") || (len(row.Path) == 0) != (limit != "") ||
			(row.Left == nil) != (limit != "") || s.still().Minutes == 0 {
			t.Errorf("%s: limited by %q: %+v", tc.name, limit, row)
		}

		// It weighs what it does in any air, but nobody knows with how much of
		// its fuel it lands.
		if s.Weight == nil || row.TakeoffKg == nil || *row.TakeoffKg != s.Weight.TakeoffKg ||
			row.MaxKg == nil || *row.TakeoffKg != *row.MaxKg+180 ||
			(s.Weight.LandingKg == nil) != (limit != "") {
			t.Errorf("%s: weighs %+v, %+v", tc.name, row, s.Weight)
		}

		rows := []Choice{row}
		nameRows(rows, []*sums{s}, QuestionAircraft)

		if limit != "" && (rows[0].Note[0][0] != "wind too strong" ||
			rows[0].Note[1][0] != "180 kg above maximum") {
			t.Errorf("%s: %q", tc.name, rows[0].Note)
		}

		nameRows(rows, []*sums{s}, QuestionPower)

		if got := rows[0].Sub[0]; got != "125 kt, 20.0 L/h" {
			t.Errorf("%s: %q", tc.name, got)
		}
	}
}

// Only what is flown of a climb or a descent counts, and why a flight doesn't
// get to its highest altitude is told by one in the same wind.
func TestWindLimits(t *testing.T) {
	t.Parallel()

	perf := &route.Performance{
		ClimbFpm: 500, ClimbFpmCeiling: 500, ClimbKIAS: 100, ClimbBurn: 30, ClimbBurnCeiling: 30,
		DescentFpm: 500, DescentKIAS: 100, DescentBurn: 12, CeilingFt: 20000,
	}
	below := profile{{Ft: 3000, Wind: windFrom(360, 120)}, {Ft: 3500, Wind: wind{}}}

	for _, tc := range []struct {
		name       string
		elevations [2]int
		legs       []leg
		wind       profile
		limit      Limit
	}{
		// The second leg is over at some 7,500 ft.
		{
			"a storm below the way down",
			[2]int{7000, 7000},
			[]leg{{40, 9000, true}, {6, 2000, true}, {40, 9000, true}},
			below, "",
		},
		{
			"a storm at its end",
			[2]int{7000, 7000},
			[]leg{{40, 9000, true}, {40, 2000, true}, {40, 9000, true}},
			below, LimitWind,
		},
		// 5,000 ft up and 4,000 down are some 32 NM, and with 60 kt from
		// behind 50.
		{"too short a leg", [2]int{}, []leg{{35, 2000, true}, {5, 5000, true}}, steady(0, 0), LimitLeg},
		{
			"too short a way in the wind",
			[2]int{},
			[]leg{{35, 2000, true}, {5, 5000, true}},
			steady(180, 60), LimitDistance,
		},
	} {
		f := flightOfLegs(t, tc.elevations, perf, tc.legs...)

		s, err := sumsOf(f.pick(Picks{}).in(inWind(f, tc.wind, tc.wind)))
		if err != nil {
			t.Fatal(err)
		}

		if limit := cmp.Or(s.Limit, new(Limit(""))); *limit != tc.limit {
			t.Errorf("%s: limited by %q, want %q", tc.name, *limit, tc.limit)
		}

		// Nobody knows where the balance is at a landing that isn't reached.
		if known := s.Balance != nil; known == (tc.limit == LimitWind) {
			t.Errorf("%s: balance %v with limit %q", tc.name, known, tc.limit)
		}
	}
}

// Where a climb gets to another corner it is in the wind of that at once,
// however little higher it is: by the pieces it goes 15.5 NM at 100 kt, 29.1
// at 51 and 15.5 at 102.
func TestWindSlowClimb(t *testing.T) {
	t.Parallel()

	f := northFlight(t, 3000, &route.Performance{
		ClimbFpm: 20, ClimbFpmCeiling: 20, ClimbKIAS: 100, ClimbBurn: 30, ClimbBurnCeiling: 30,
		CeilingFt: 20000,
	})
	air := inWind(f, steady(0, 0), steady(0, 0))
	air.Winds.Corners[corner{Lat: 101, Lon: 16}] = []profile{steady(360, 50), steady(360, 50)}

	s, err := sumsOf(f.pick(Picks{}).in(air))
	if err != nil {
		t.Fatal(err)
	}

	if got := s.Flown.end().Min; math.Abs(got-52.5) > 0.1 {
		t.Errorf("%.2f min", got)
	}
}

// windFlight is a flight of testdata/wind.json: when it leaves, in hours
// after the first one, and what it takes, worked out by another program,
// second by second.
type windFlight struct {
	Wind       string       `json:"wind"`
	Hours      float64      `json:"hours"`
	Points     [][2]float64 `json:"points"`
	Elevations [2]int       `json:"elevations"`
	Levels     []int        `json:"levels"`
	FromStart  []bool       `json:"fromStart"`
	Aircraft   string       `json:"aircraft"`
	Power      string       `json:"power"`
	Still      float64      `json:"still"`
	Minutes    float64      `json:"minutes"`
	Trip       float64      `json:"trip"`
	Top        float64      `json:"top"`
	// Leave is where the last descent starts, in NM from the start, and
	// Over the minutes over each point.
	Leave float64   `json:"leave"`
	Over  []float64 `json:"over"`
}

// formula is a wind of testdata/wind.json: its speed and where it is from
// at sea level at 50° north, 8° east in the first hour, and by how much each
// is more for 1,000 ft, an hour, a degree to the north and one to the east.
type formula struct {
	Kt  [5]float64 `json:"kt"`
	Deg [5]float64 `json:"deg"`
}

// weather is f from a first hour on.
func (f *formula) weather(first time.Time) weather {
	return func(lat, lon, ft float64, at time.Time) (float64, float64) {
		by := func(c [5]float64) float64 {
			return c[0] + c[1]*ft/1000 + c[2]*at.Sub(first).Hours() + c[3]*(lat-50) + c[4]*(lon-8)
		}

		return position.Norm360(by(f.Deg)), max(by(f.Kt), 0)
	}
}

// flight is f as a flight.
func (f *windFlight) flight(t *testing.T) *flight {
	t.Helper()

	c := exampleCraft(
		t,
		map[string]string{"D-EXXX": exampleDA40, "D-EYYY": exampleC172}[f.Aircraft],
	)
	r := madeRoute(c, make([]leg, len(f.Levels)), 60)
	r.Route.CruiseProfile = f.Power

	for i, at := range f.Points {
		r.Route.Points[i].Lat, r.Route.Points[i].Lon = at[0], at[1]

		if i > 0 {
			r.Route.Points[i].LevelFt, r.Route.Points[i].LevelAtEnd = f.Levels[i-1], f.FromStart[i-1]
		}
	}

	return madeFlight(f.Elevations, []*craft{c}, r)
}

// Flights in winds that change with the altitude, the hour and the place
// come out as another program has them.
func TestWindFlights(t *testing.T) {
	t.Parallel()

	b, err := os.ReadFile("testdata/wind.json")
	if err != nil {
		t.Fatal(err)
	}

	var all struct {
		Winds   map[string]formula `json:"winds"`
		Flights []windFlight       `json:"flights"`
	}

	err = json.Unmarshal(b, &all, json.RejectUnknownMembers(true))
	if err != nil {
		t.Fatal(err)
	}

	for i := range all.Flights {
		want := &all.Flights[i]
		blows, now := all.Winds[want.Wind], exampleNow()
		off := now.Add(time.Duration(want.Hours * float64(time.Hour)))

		p := New("test")
		p.flights = []*flight{want.flight(t)}
		air := airIn(t, p, off, now, blows.weather(now))

		picked, err := p.pickOf(p.flights[0].Head.ID, Picks{}, &air)
		if err != nil {
			t.Fatal(err)
		}

		s, err := sumsOf(picked)
		if err != nil {
			t.Fatal(err)
		}

		name, got := fmt.Sprintf("%d, %s, %s", i, want.Wind, want.Aircraft), s.Flown
		near := func(what string, got, want, near float64) {
			if math.Abs(got-want) > near {
				t.Errorf("%s: %s %.3f, want %.3f", name, what, got, want)
			}
		}

		near("minutes in still air", s.Still.end().Min, want.Still, 0.03)
		near("minutes", got.end().Min, want.Minutes, 0.1)
		near("fuel", got.end().Fuel, want.Trip, 0.05)
		near("the top", got.TopFt, want.Top, 40)
		near("the last descent", got.Descent.NM, want.Leave, 0.3)

		for k, at := range want.Over {
			near(fmt.Sprintf("point %d", k), got.Over[k].Min, at, 0.1)
		}
	}
}

// legsOf are the legs of r as sumsOf flies them.
func legsOf(r *planned) []leg {
	along, _ := r.lengths()
	out := make([]leg, len(along)-1)

	for i := range out {
		point := &r.Route.Points[i+1]
		out[i] = leg{NM: along[i+1] - along[i], LevelFt: point.LevelFt, FromStart: point.LevelAtEnd}
	}

	return out
}

// anyRoute is a route of legs, zigzag, in an aircraft that isn't told.
func anyRoute(legs []leg, turn func() float64) *planned {
	r := &flightplan.Route{Points: []flightplan.Point{{Lat: 50, Lon: 8}}}
	end := r.Points[0]

	for _, l := range legs {
		north, east := math.Sincos(turn())
		end.Lat = min(max(end.Lat+l.NM*north/60, -80), 80)
		end.Lon = math.Remainder(end.Lon+l.NM*east/60/math.Cos(end.Lat/position.DegPerRad), 360)
		end.LevelFt, end.LevelAtEnd = l.LevelFt, l.FromStart
		r.Points = append(r.Points, end)
	}

	return &planned{Route: r}
}

// Without a wind any flight is that of still air, and in any wind it ends,
// on a path that never goes back, with its phases adding up to it.
func TestAnyWind(t *testing.T) {
	t.Parallel()

	rnd := seeded(5, 6)

	for i := range 300 {
		legs, ends, perf := someFlight(rnd)
		r := anyRoute(legs, func() float64 { return 2 * math.Pi * rnd.Float64() })
		legs = legsOf(r)

		s, err := startOf(legs, ends[0], ends[1], perf)
		if err != nil {
			t.Fatal(err)
		}

		hours := make([]profile, 8)
		for k := range hours {
			for ft := -500.0; ft < 40000; ft += 1 + 9000*rnd.Float64() {
				hours[k] = append(hours[k],
					windLevel{Ft: ft, Wind: windFrom(360*rnd.Float64(), mostWindKt*rnd.Float64())})
			}
		}

		still, name := s.fly(legs, nil), fmt.Sprintf("flight %d", i)
		first := slices.Clone(still.Path)

		for _, calm := range []bool{true, false} {
			air := &air{}

			for _, one := range r.pieces() {
				blows := slices.Repeat([]profile{steady(0, 0)}, len(hours))
				if !calm {
					blows = hours
				}

				air.Pieces = append(air.Pieces, passed{piece: one, Hours: blows})
			}

			in := &aloft{Off: exampleNow(), Winds: &winds{Asked: &request{
				First: exampleNow(),
				Last:  exampleNow().Add(time.Duration(len(hours)-1) * time.Hour),
			}}}

			got := in.fly(s, legs, air, still)
			checkFlown(t, name, got, legs)

			if calm {
				checkStill(t, name, got, still)
			}
		}

		if !slices.Equal(first, still.Path) {
			t.Fatalf("%s: another one after it", name)
		}
	}
}

// checkStill fails where a flight without a wind isn't as in still air.
func checkStill(t *testing.T, name string, got, still *flown) {
	t.Helper()

	a, b := got.end(), still.end()
	// It may end its climb a step earlier or later.
	if math.Abs(a.Min-b.Min) > 0.02 || math.Abs(a.Fuel-b.Fuel) > 0.08 ||
		math.Abs(a.Air-b.Air) > 1e-3 || math.Abs(got.TopFt-still.TopFt) > stepFt ||
		got.Reached != still.Reached || got.Slow {
		t.Fatalf("%s: %+v up to %v without a wind, %+v up to %v in still air",
			name, a, got.TopFt, b, still.TopFt)
	}
}

// A line across 180° east stays there, and one along a meridian or a
// parallel on it.
func TestPartOf(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		name     string
		from, to flightplan.Point
		lat, lon float64
		corner   corner
	}{
		{
			"across 180°",
			flightplan.Point{Lat: 10, Lon: 179},
			flightplan.Point{Lat: 10, Lon: -178},
			10, 180.5,
			corner{20, -359},
		},
		{
			"at 180°",
			flightplan.Point{Lat: 0, Lon: 179.9},
			flightplan.Point{Lat: 1, Lon: -179.9},
			0.5, 180,
			corner{1, 360},
		},
		{
			"north",
			flightplan.Point{Lat: 50, Lon: 8},
			flightplan.Point{Lat: 51, Lon: 8},
			50.5, 8,
			corner{101, 16},
		},
		// Further east than half, as the meridians are nearer to each other
		// in the north.
		{
			"far north",
			flightplan.Point{Lat: 0, Lon: 0},
			flightplan.Point{Lat: 80, Lon: 100},
			40, 31.31,
			corner{80, 63},
		},
	} {
		lat, lon := partOf(&tc.from, &tc.to, 0.5)
		if math.Abs(lat-tc.lat) > 0.01 || math.Abs(lon-tc.lon) > 0.01 {
			t.Errorf("%s: %v, %v", tc.name, lat, lon)
		}

		if got := cornerOf(lat, lon); got != tc.corner {
			t.Errorf("%s: %+v", tc.name, got)
		}
	}

	if west := cornerOf(-0.3, -180); west != (corner{-1, 360}) {
		t.Errorf("180° west: %+v", west)
	}
}

package webplan

import (
	"cmp"
	"encoding/json/v2"
	"fmt"
	"math"
	"os"
	"reflect"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/balance"
	"github.com/saschagrunert/skydemon-connect/internal/balance/balancetest"
	"github.com/saschagrunert/skydemon-connect/internal/flightplan"
	"github.com/saschagrunert/skydemon-connect/internal/route"
)

// planOf is p's n-th flight as picked, checked.
func planOf(tb testing.TB, p *Planner, n int, picks Picks) *Plan {
	tb.Helper()

	got, err := p.plan(FlightArg{Flight: p.flights[n].Head.ID, Picks: picks})
	if err != nil {
		tb.Fatal(err)
	}

	checkPlan(tb, &got)

	return &got
}

// checkPlan fails for a plan whose figures contradict each other.
func checkPlan(tb testing.TB, got *Plan) {
	tb.Helper()

	// Neither NaN nor infinity can be written.
	_, err := json.Marshal(got)
	if err != nil {
		tb.Fatalf("%+v: %v", got.Picks, err)
	}

	c := &got.Flown
	last := len(got.Points) - 1

	if len(c.Levels) != last || len(c.Points) != len(got.Points) || c.Points[last].NM != c.Dist {
		tb.Fatalf("%+v: %d legs, %+v", got.Picks, last, c)
	}

	if c.Minutes == nil {
		return
	}

	checkPath(tb, c)

	balancetest.Check(tb, fmt.Sprintf("%+v", got.Picks), got.Balance)

	if got.Fuel == nil {
		checkNeeded(tb, c, 0)

		if c.Left != nil || c.LeftMin != nil || c.Usable != nil || got.Weight != nil ||
			got.Points[last].Left != nil {
			tb.Errorf("%+v: something is left of fuel not known: %+v", got.Picks, c)
		}

		return
	}

	minutes := 0

	for i := range got.Points[1:] {
		minutes += *got.Points[i+1].Leg.Minutes
	}

	fuel := got.Fuel
	for _, one := range []struct {
		what      string
		got, want float64
	}{
		{"minutes of the legs", float64(minutes), float64(*c.Minutes)},
		{"tanks", fuel.Tanks, fuel.Usable + fuel.Unusable},
		{"trip", fuel.Trip, fuel.Climb + fuel.Cruise + fuel.Descent},
		{"trip of the row", *c.Trip, fuel.Trip},
		{"left", fuel.Left, fuel.Usable - fuel.Taxi - fuel.Trip},
		{"left of the row", *c.Left, *c.Usable - *c.Trip},
		{"left at the end", *got.Points[last].Left, fuel.Left},
		{"left at the start", *got.Points[0].Left, fuel.Usable - fuel.Taxi},
		{"usable of the row", *c.Usable, fuel.Usable - fuel.Taxi},
	} {
		if math.Abs(one.got-one.want) > 1e-6 {
			tb.Errorf("%+v: %s %v, want %v", got.Picks, one.what, one.got, one.want)
		}
	}

	checkNeeded(tb, c, fuel.Taxi)

	if (fuel.Empty != nil) != (fuel.Left < 0) || min(fuel.Climb, fuel.Cruise, fuel.Descent) < 0 {
		tb.Errorf("%+v: fuel %+v", got.Picks, fuel)
	}

	w := got.Weight
	if w == nil {
		return
	}

	sum := w.EmptyKg + w.FuelKg
	for _, l := range w.Loads {
		sum += l.Kg
	}

	if sum != w.TakeoffKg || *w.LandingKg > w.TakeoffKg || *c.TakeoffKg != w.TakeoffKg {
		tb.Errorf("%+v: weights %+v add up to %d", got.Picks, w, sum)
	}

	// They are where the balance is.
	b := got.Balance
	if b.State != balance.Unknown && (b.Takeoff.Kg != w.TakeoffKg || b.Landing.Kg != *w.LandingKg) {
		tb.Errorf("%+v: weights %+v, balance %+v, %+v", got.Picks, w, *b.Takeoff, *b.Landing)
	}
}

// checkPath fails for a row whose line goes back, or whose figures aren't
// those of its line.
func checkPath(tb testing.TB, c *Choice) {
	tb.Helper()

	for i, p := range c.Path[1:] {
		b := c.Path[i]
		if p.NM < b.NM || p.Min < b.Min || p.Fuel < b.Fuel {
			tb.Fatalf("%s: %+v after %+v", c.Name, p, b)
		}
	}

	end := c.Path[len(c.Path)-1]
	top := slices.MaxFunc(c.Path, func(a, b PathPoint) int { return int(a.Ft - b.Ft) })

	if whole(end.Min) != *c.Minutes || math.Abs(end.Fuel-*c.Trip) > 0.0501 ||
		math.Abs(end.NM-c.Dist) > 0.0501 || int(top.Ft) != c.Top {
		tb.Errorf(
			"%s: %+v at its end, %v at the top; figures %d min, %v, %v NM, %d ft",
			c.Name,
			end,
			top.Ft,
			*c.Minutes,
			*c.Trip,
			c.Dist,
			c.Top,
		)
	}

	down := end
	for i := len(c.Path) - 1; i > 0 && c.Path[i].Phase == PhaseDescent; i-- {
		down = c.Path[i-1]
	}

	if c.Descent.Min != whole(down.Min) || math.Abs(c.Descent.ToGo-(end.NM-down.NM)) > 0.0502 {
		tb.Errorf("%s: descent %+v, of %+v", c.Name, c.Descent, down)
	}
}

// codes are the codes of notes, those to check with an exclamation mark.
func codes(notes []Note) string {
	out := make([]string, len(notes))
	for i, n := range notes {
		out[i] = string(n.Code)
		if n.Check {
			out[i] += "!"
		}
	}

	return strings.Join(out, " ")
}

// The example as planned: its fuel, its weights, and nothing to tell.
func TestPlan(t *testing.T) {
	t.Parallel()

	p := examplePlanner(t)
	got := planOf(t, p, 0, Picks{})
	f := &p.flights[0].Head

	if got.Flight != f.ID || got.Picks != f.Planned || len(got.Changed)+len(got.Notes) != 0 {
		t.Errorf("%+v", got)
	}

	if !got.Flown.Plan || !got.Flown.Planned || got.Flown.Name != "4,500 ft" {
		t.Errorf("flown %+v", got.Flown)
	}

	totals := *got.Planned
	if *totals.TakeoffKg != 1050 {
		t.Errorf("planned with %d kg", *totals.TakeoffKg)
	}

	if *totals.Left != 46.9 || *totals.LeftMin != 169 {
		t.Errorf("planned with %v L, %d min left", *totals.Left, *totals.LeftMin)
	}

	totals.TakeoffKg, totals.Left, totals.LeftMin, totals.Cost = nil, nil, nil, nil
	if want := (Totals{Minutes: 41, Trip: 13.1}); totals != want {
		t.Errorf("planned %+v, want %+v", totals, want)
	}

	fuel := *got.Fuel
	if tenth(fuel.Tanks*fuel.OtherPerUnit) != 19.5 {
		t.Errorf("fuel of %v USG", fuel.Tanks*fuel.OtherPerUnit)
	}

	fuel.OtherPerUnit = 0
	if want := (Fuel{
		Unit: "L", Other: "USG", From: FuelFromRoute, Tanks: 74, Unusable: 6, Usable: 68, Taxi: 8,
		Trip: 13.1, Climb: 4.2, Cruise: 7.9, Descent: 1, Left: 46.9, LeftMin: 169, Burn: 16.7,
	}); fuel != want {
		t.Errorf("fuel %+v, want %+v", fuel, want)
	}

	w := got.Weight
	if w.EmptyKg != 825 || w.FuelKg != 55 || *w.MaxKg != 1150 || *w.LandingKg != 1039 ||
		w.SimBriefMaxKg != nil || !slices.Equal(w.Loads, []Load{
		{"Pilot", 80}, {"Front Passenger", 78}, {"Baggage", 12},
	}) {
		t.Errorf("weight %+v", w)
	}

	if back := planOf(t, p, 1, Picks{}).Planned; back.Minutes != 42 || back.Trip != 13.5 {
		t.Errorf("the way back %+v", back)
	}
}

// The points of the example with the legs to them.
func TestPlanPoints(t *testing.T) {
	t.Parallel()

	got := planOf(t, examplePlanner(t), 0, Picks{}).Points

	points := make([]string, 0, len(got))
	for _, one := range got {
		points = append(points, one.ID)
	}

	if text := strings.Join(points, " "); text != "EDKB ECHO SGB NOVEM EDFE" {
		t.Errorf("points %s", text)
	}

	want := Leg{NM: 24, Track: 128, LevelFt: 4500, HeightFt: 4500, FIS: []LegFIS{}}
	sgb := got[2]
	leg := *sgb.Leg
	leg.Minutes = nil

	if !reflect.DeepEqual(leg, want) || sgb.Kind != PointRadioAid || !sgb.Coded || *sgb.Ft != 4500 {
		t.Errorf("SGB %+v, leg %+v", sgb, leg)
	}

	if got[0].Leg != nil || got[0].Name != "Bonn-Hangelar" || *got[0].Ft != 197 ||
		*got[4].Ft != 1384 {
		t.Errorf("EDKB %+v, EDFE %+v", got[0], got[4])
	}
}

// Every pick with every other gives a flight, or the pick as planned, and
// its row in each question is the flight itself, also where another pick is
// taken as planned for the route or the aircraft but not for each row's.
func TestPlanEveryPick(t *testing.T) {
	t.Parallel()

	p := openedPlanner(t, opening{Name: exampleFile}, opening{Name: exampleRhine},
		opening{Name: exampleNorth}, opening{Name: exampleC172, With: inPounds()})
	f := p.flights[0]

	routes := make([]string, 0, len(f.Routes))

	aircraft := make([]string, 0, len(f.Crafts))

	var powers []string

	for _, r := range f.Routes {
		routes = append(routes, r.Head.ID)
	}

	for _, c := range f.Crafts {
		aircraft = append(aircraft, c.Head.ID)

		for i := range c.Plane.Cruise {
			powers = append(powers, c.Plane.Cruise[i].Name)
		}
	}

	altitudes := []string{AltitudePlanned, "3500", "4500", "6500", "99999"}
	seen, asked := map[Picks]bool{}, map[string][]Choice{}

	for _, picks := range everyPick(altitudes, append(powers, "120 %"), routes, append(aircraft, "gone")) {
		got := planOf(t, p, 0, picks)
		seen[got.Picks] = true

		for _, question := range f.Head.Questions {
			// Its own pick doesn't matter to a question.
			others := picks.with(question, "")
			key := fmt.Sprint(question, others)

			if asked[key] == nil {
				asked[key] = rowsFor(t, p, 0, question, others)
				checkRows(t, asked[key])
			}

			id := f.pick(picks).id(question)

			at := slices.IndexFunc(asked[key], func(c Choice) bool { return c.ID == id })
			if at < 0 {
				t.Fatalf("%+v: no row %q of %s", picks, id, question)
			}

			row := &asked[key][at]
			if !slices.Equal(row.Path, got.Flown.Path) || *row.Left != *got.Flown.Left ||
				row.Plan != (len(got.Changed) == 0) {
				t.Errorf("%+v: %s's row %s isn't the flight", picks, question, row.Name)
			}
		}
	}

	// Of the routes' own altitudes, 2 others and for the second route 1, as it
	// can't be 1,000 ft lower, 3 powers and 2 aircraft.
	if want := (3 + 2 + 3) * 3 * 2; len(seen) != want {
		t.Errorf("%d flights, want %d", len(seen), want)
	}
}

// inPounds makes the example's Cessna one whose fuel is by mass, in lb.
func inPounds() []string {
	return []string{
		`FuelMeasurementType="Volume"`, `FuelMeasurementType="Mass"`,
		`FuelMeasurementMassType="Kilograms"`, `FuelMeasurementMassType="Pounds"`,
	}
}

// everyPick are all picks of these together.
func everyPick(altitudes, powers, routes, aircraft []string) []Picks {
	out := make([]Picks, 0, len(altitudes)*len(powers)*len(routes)*len(aircraft))

	for _, a := range altitudes {
		for _, b := range powers {
			for _, c := range routes {
				for _, d := range aircraft {
					out = append(out, Picks{Altitude: a, Power: b, Route: c, Aircraft: d})
				}
			}
		}
	}

	return out
}

// checkRows fails for a question's rows that can't be told apart, without
// just one planned, or of different numbers of forms.
func checkRows(t *testing.T, rows []Choice) {
	t.Helper()

	planned := 0
	ids, names := map[string]bool{}, map[string]bool{}

	for i := range rows {
		c := &rows[i]
		if c.Planned {
			planned++
		}

		if ids[c.ID] || names[c.Name] || c.Name == "" || c.Short == "" {
			t.Errorf("%q, %q: not by itself", c.ID, c.Name)
		}

		ids[c.ID], names[c.Name] = true, true

		if len(c.Sub) != len(rows[0].Sub) || len(c.Note) != len(rows[0].Note) {
			t.Errorf("%s: %v, %v; not as %v, %v", c.Name, c.Sub, c.Note, rows[0].Sub, rows[0].Note)

			continue
		}

		for j, forms := range c.Note {
			if len(forms) != len(rows[0].Note[j]) {
				t.Errorf("%s: %v, not as %v", c.Name, forms, rows[0].Note[j])
			}
		}

		checkPath(t, c)
	}

	if planned != 1 {
		t.Errorf("%d planned rows of %s", planned, namesOf(rows))
	}
}

// What is picked is only taken where there is a choice of it.
func TestPicksTaken(t *testing.T) {
	t.Parallel()

	p := examplePlanner(t)
	f := p.flights[0]
	other := f.Crafts[1].Head.ID
	north := f.Routes[2].Head.ID

	for _, tc := range []struct {
		name    string
		picks   Picks
		want    Picks
		changed []Question
	}{
		{"none", Picks{}, Picks{}, nil},
		{"an altitude", Picks{Altitude: "6500"}, Picks{Altitude: "6500"}, []Question{QuestionAltitude}},
		{"the planned altitude", Picks{Altitude: "4500"}, Picks{}, nil},
		{"none of the altitudes", Picks{Altitude: "6000"}, Picks{}, nil},
		{
			"the planned altitude, for another route in steps",
			Picks{Altitude: "4500", Route: north},
			Picks{Route: north},
			[]Question{QuestionRoute},
		},
		{
			"steps moved",
			Picks{Altitude: "5500", Route: north},
			Picks{Altitude: "5500", Route: north},
			[]Question{QuestionAltitude, QuestionRoute},
		},
		{"the planned power", Picks{Power: "65 %"}, Picks{}, nil},
		{
			"all of them",
			Picks{Altitude: "2500", Power: "75 %", Route: north, Aircraft: other},
			Picks{Altitude: "2500", Power: "75 %", Route: north, Aircraft: other},
			[]Question{QuestionAltitude, QuestionPower, QuestionRoute, QuestionAircraft},
		},
	} {
		want := f.Head.Planned
		for _, one := range []struct{ to, from *string }{
			{&want.Altitude, &tc.want.Altitude},
			{&want.Power, &tc.want.Power},
			{&want.Route, &tc.want.Route},
			{&want.Aircraft, &tc.want.Aircraft},
		} {
			if *one.from != "" {
				*one.to = *one.from
			}
		}

		got := planOf(t, p, 0, tc.picks)
		if got.Picks != want || !slices.Equal(got.Changed, tc.changed) {
			t.Errorf("%s: %+v, changed %v; want %+v, %v", tc.name, got.Picks, got.Changed, want,
				tc.changed)
		}
	}
}

// Fuel by other units than litres: all of a flight's is in its aircraft's,
// also another aircraft's, by the density where one is by mass.
func TestPlanUnits(t *testing.T) {
	t.Parallel()

	const volume = `FuelMeasurementVolumeType="Litres"`

	usg := []string{volume, `FuelMeasurementVolumeType="USGallons"`}
	imperial := []string{volume, `FuelMeasurementVolumeType="ImperialGallons"`}
	mass := []string{`FuelMeasurementType="Volume"`, `FuelMeasurementType="Mass"`}
	unknown := []string{`FuelType="MoDiesel"`, `FuelType="Hydrogen"`}

	for _, tc := range []struct {
		name        string
		with, other []string
		unit        string
		usable      float64
		// second is what the second aircraft can use at the takeoff, 0 for one
		// that isn't among the choices.
		second  float64
		fuelKg  int
		seconds string
	}{
		{"US gallons", usg, nil, "USG", 18, 27.8, 55, "22.2 gal, 2 h 53 min left"},
		{"imperial gallons", imperial, nil, "IG", 15, 23.1, 55, "18.4 imp gal, 2 h 53 min left"},
		// The figures of the file are then kg: 74 in all, 68 usable, 66 at the
		// takeoff.
		{"kg", mass, nil, "kg", 68, 75.4, 66, "60.2 kg, 2 h 53 min left"},
		{"litres and pounds", nil, inPounds(), "L", 68, 146.1, 55, "116.6 L, 2 h 53 min left"},
		{"pounds", inPounds(), nil, "lb", 149.9, 166.3, 66, "132.7 lb, 2 h 53 min left"},
		{"kg of no known density", slices.Concat(mass, unknown), nil, "kg", 68, 75.4, 66, "60.2 kg, 2 h 53 min left"},
		{"litres of no known density", unknown, nil, "L", 68, 105, -1, "83.8 L, 2 h 53 min left"},
		{
			"another aircraft of no known density", mass,
			[]string{`FuelType="Avgas"`, `FuelType="?"`},
			"kg", 68, 0, 66, "",
		},
	} {
		p := openedPlanner(t, opening{Name: exampleFile, With: tc.with},
			opening{Name: exampleC172, With: tc.other})
		got := planOf(t, p, 0, Picks{})

		fuelKg := -1
		if got.Weight != nil {
			fuelKg = got.Weight.FuelKg
		}

		if got.Fuel.Unit != tc.unit || got.Fuel.Usable != tc.usable || fuelKg != tc.fuelKg ||
			*got.Flown.Minutes != 41 || *got.Flown.LeftMin != 169 {
			t.Errorf("%s: %+v, %d kg, %d min", tc.name, got.Fuel, fuelKg, *got.Flown.Minutes)
		}

		second, note := 0.0, ""

		if rows := rowsFor(t, p, 0, QuestionAircraft, Picks{}); len(rows) > 1 {
			second, note = *rows[1].Usable, rows[1].Note[0][0]
		}

		if second != tc.second || note != tc.seconds {
			t.Errorf("%s: the other can use %v, %q; want %v, %q", tc.name, second, note, tc.second,
				tc.seconds)
		}
	}
}

// A route without fuel or loads has the aircraft's usual ones, or full
// tanks, and it is told. Its fuel may run out.
func TestPlanFuel(t *testing.T) {
	t.Parallel()

	tank := func(kg string) string { return `<LoadingPoint Name="Main Fuel Tank" Weight="` + kg + `" />` }
	noFuel := []string{tank("74.00"), tank("0.00")}
	noLoads := []string{
		`Name="Pilot" Weight="80.00"`, `Name="Pilot" Weight="0.00"`,
		`Name="Front Passenger" Weight="78.00"`, `Name="Front Passenger" Weight="0.00"`,
		`Name="Baggage" Weight="12.00"`, `Name="Baggage" Weight="0.00"`,
	}

	for _, tc := range []struct {
		name      string
		with      []string
		from      FuelFrom
		tanks     float64
		left      float64
		loads     int
		takeoffKg int
		notes     string
	}{
		{"usual fuel", noFuel, FuelFromUsual, 148, 120.9, 3, 1112, "runway! fuel!"},
		{
			"full tanks", slices.Concat(noFuel, []string{`DefaultValue="74.00"`, `DefaultValue="0.00"`}),
			FuelFromFull, 154, 126.9, 3, 1117, "runway! fuel!",
		},
		{"no loads", noLoads, FuelFromRoute, 74, 46.9, 2, 965, "fuel!"},
		{
			"neither", slices.Concat(noFuel, noLoads), FuelFromUsual, 148, 120.9, 2, 1027, "fuel!",
		},
		// Of 8 L in each tank 3 can't be used, and 8 L are for taxiing.
		{
			"two tanks", []string{
				tank("74.00"), tank("8.00"),
				`Name="Auxiliary Fuel Tank" Weight="0.00"`, `Name="Auxiliary Fuel Tank" Weight="8.00"`,
			}, FuelFromRoute, 16, -11.1, 3, 1001, "",
		},
	} {
		got := planOf(t, openedPlanner(t, opening{Name: exampleFile, With: tc.with}), 0, Picks{})
		fuel := got.Fuel

		if fuel.From != tc.from || fuel.Tanks != tc.tanks || fuel.Left != tc.left ||
			len(got.Weight.Loads) != tc.loads || got.Weight.TakeoffKg != tc.takeoffKg ||
			codes(got.Notes) != tc.notes {
			t.Errorf("%s: %+v, %+v, %+v", tc.name, fuel, got.Weight, got.Notes)
		}

		if tc.left < 0 && (*fuel.Empty != Empty{4, 68.9} || fuel.LeftMin != -40) {
			t.Errorf("%s: empty %+v, %d min left", tc.name, fuel.Empty, fuel.LeftMin)
		}

		// It lands without the 7 kg of fuel it had, not without the 17 kg that
		// it takes.
		if w := got.Weight; tc.left < 0 && *w.LandingKg != 995 {
			t.Errorf("%s: lands at %+v", tc.name, w)
		}
	}
}

// How long fuel lasts, never the other way than what is left as shown.
func TestLasting(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		name       string
		left, fuel float64
		want       int
	}{
		{"half an hour", 10, 10, 30},
		{"none", 0, 0, 0},
		{"a little missing, shown as none", 0, -0.4, 0},
		{"some missing", -5, -5, -15},
		{"shown as missing, but there", -0.1, 0.4, 0},
	} {
		if got := lasting(tc.left, tc.fuel, 20); got != tc.want {
			t.Errorf("%s: %d min", tc.name, got)
		}
	}
}

// A route in steps is counted in cruise at its own altitude, not at its
// highest leg's, and at the one that becomes with a pick, which leaves the legs
// that reach their altitudes only by their ends so.
func TestPlanSteps(t *testing.T) {
	t.Parallel()

	c := exampleCraft(t, exampleDA40)
	made := madeRoute(c, []leg{{40, 4500, false}, {60, 9500, true}, {40, 4500, false}}, 60)
	made.Route.LevelFt = 4500
	f := madeFlight([2]int{200, 400}, []*craft{c}, made)

	for _, tc := range []struct {
		pick   string
		cruise int
		atEnd  []bool
	}{
		{AltitudePlanned, 4500, []bool{false, true, false}},
		{"6500", 6500, []bool{false, true, false}},
	} {
		s, err := sumsOf(f.pick(Picks{Altitude: tc.pick}))
		if err != nil {
			t.Fatal(err)
		}

		atEnd := []bool{s.legTo(1).LevelAtEnd, s.legTo(2).LevelAtEnd, s.legTo(3).LevelAtEnd}
		if s.cruiseFt() != tc.cruise || !slices.Equal(atEnd, tc.atEnd) {
			t.Errorf("%s: cruise at %d ft, by the end %v", tc.pick, s.cruiseFt(), atEnd)
		}
	}
}

// Where neither the route nor the aircraft's tanks say what is in them, the
// time and the trip's fuel are counted, but nothing is told of what is left,
// nor of the weight.
func TestPlanFuelNotKnown(t *testing.T) {
	t.Parallel()

	p := openedPlanner(t, opening{Name: exampleFile, With: []string{
		`Name="Main Fuel Tank" Weight="74.00"`, `Name="Main Fuel Tank" Weight="0.00"`,
		`DefaultValue="74.00" Capacity="77.00"`, `DefaultValue="0.00" Capacity="0.00"`,
	}}, opening{Name: exampleBack, With: nil})
	got := planOf(t, p, 0, Picks{})

	if *got.Flown.Minutes != 41 || *got.Flown.Trip != 13.1 {
		t.Errorf("%+v", got.Flown)
	}

	if got.Fuel != nil || got.Weight != nil || got.Planned.Left != nil ||
		got.Planned.LeftMin != nil {
		t.Errorf("%+v, %+v, planned %+v", got.Fuel, got.Weight, got.Planned)
	}

	// Of a weight that isn't known the maximum counts on the runways.
	if codes(got.Notes) != "runway! fuel!" ||
		!strings.Contains(got.Notes[1].Text, "what is left isn't known") {
		t.Errorf("%+v", got.Notes)
	}

	totals, err := p.trip(TripArg{Trip: p.trips[0].Head.ID})
	if err != nil {
		t.Fatal(err)
	}

	if *totals.Burned != 26.6 || totals.Left != nil || totals.LeftMin != nil ||
		totals.Flights[0].Left != nil {
		t.Errorf("the trip %+v", totals)
	}

	if note := leftNote(&sums{}); !slices.Equal(
		note, []string{"fuel not known", "fuel not known", "fuel unknown"}) {
		t.Errorf("%q", note)
	}
}

// What a file lacks is told, and counted without it.
func TestNotesOf(t *testing.T) {
	t.Parallel()

	const levels = `Level="4500" CruiseProfile`

	for _, tc := range []struct {
		name string
		with []string
		// levels are of all legs, minutes nil for none.
		levels int
		known  bool
		notes  string
		text   string
	}{
		{"nothing", nil, 4500, true, "", ""},
		{
			"no climb",
			[]string{`FpmSL="560.000000" FpmSC="109.000000"`, `FpmSL="0" FpmSC="0"`},
			4500, true, "climb!", "no climb figures",
		},
		{
			"no descent",
			[]string{`Fpm="-700.000000"`, `Fpm="0"`},
			4500, true, "climb", "no descent figures",
		},
		{
			"no ceiling",
			[]string{`ServiceCeiling="16400"`, `ServiceCeiling="0"`},
			4500, true, "climb!", "no ceiling in SkyDemon, so its climb rate at sea level",
		},
		{"no altitude", []string{levels, "CruiseProfile"}, 1500, true, "level!", "no altitude"},
		{
			"low",
			[]string{levels, `Level="1200" CruiseProfile`},
			1200, true, "level!",
			"1,200 ft on the last leg is less than 1,000 ft above the destination.",
		},
		{
			"flight levels",
			[]string{levels, `Level="FL175" CruiseProfile`},
			17500, true, "level!",
			"FL175 is above this aircraft's ceiling of 16,400 ft in SkyDemon.",
		},
		{
			"unknown power",
			[]string{`CruiseProfile="65 %"`, `CruiseProfile="Fast"`},
			4500, true,
			"cruise!", "Fast",
		},
		{
			"no cruise",
			[]string{
				`FuelBurn="13.8`, `FuelBurn="0.0`, `FuelBurn="16.7`, `FuelBurn="0.0`,
				`FuelBurn="19.7`, `FuelBurn="0.0`,
			},
			4500, false, "runway!", "EDKB and EDFE are tight.",
		},
	} {
		got := planOf(t, openedPlanner(t, opening{Name: exampleFile, With: tc.with}), 0, Picks{})

		text := ""
		if len(got.Notes) > 0 {
			text = got.Notes[0].Text
		}

		if codes(got.Notes) != tc.notes || !strings.Contains(text, tc.text) ||
			slices.Min(
				got.Flown.Levels,
			) != tc.levels || slices.Max(got.Flown.Levels) != tc.levels ||
			(got.Fuel != nil) != tc.known || (got.Planned != nil) != tc.known ||
			(got.Flown.Minutes != nil) != tc.known {
			t.Errorf("%s: %v, %+v", tc.name, got.Flown.Levels, got.Notes)
		}
	}
}

// A flight that doesn't get to an altitude says why, and tells of the legs
// that are too short to get up or down to theirs.
func TestLimits(t *testing.T) {
	t.Parallel()

	const byStart = false

	for _, tc := range []struct {
		name  string
		legs  []leg
		limit string
		notes []string
	}{
		{"as planned", []leg{{74, 4500, byStart}}, "", nil},
		{"climbs in steps", []leg{{20, 2500, byStart}, {40, 4500, byStart}}, "", nil},
		{"a short way", []leg{{20, 9500, byStart}}, "distance", nil},
		{"a short way in steps", []leg{{3, 2500, byStart}, {17, 9500, byStart}}, "distance", nil},
		{"a short leg", []leg{{30, 4500, byStart}, {5, 9500, true}, {40, 4500, byStart}}, "leg", []string{
			"The way at 9,500 ft is too short to get that high: the flight gets up to about 5,300 ft.",
		}},
		{"two of an altitude", []leg{
			{30, 4500, byStart}, {5, 9500, true}, {30, 9500, byStart}, {40, 4500, byStart},
		}, "", nil},
		{"a short leg before a long one", []leg{
			{30, 4500, byStart}, {5, 9500, true}, {40, 4500, byStart}, {60, 9500, true},
		}, "", []string{
			"The way at 9,500 ft is too short to get that high: the flight gets up to about 5,300 ft.",
		}},
		{"a short valley", []leg{{30, 6500, byStart}, {4, 2500, true}, {40, 6500, byStart}}, "", []string{
			"The way at 2,500 ft is too short to get that low: the flight gets down to about 5,900 ft.",
		}},
		{"above the ceiling", []leg{{200, 17500, byStart}}, "ceiling", []string{
			"17,500 ft is above this aircraft's ceiling of 16,400 ft in SkyDemon.",
		}},
	} {
		c := exampleCraft(t, exampleDA40)

		s, err := sumsOf(
			madeFlight([2]int{200, 400}, []*craft{c}, madeRoute(c, tc.legs, 60)).pick(Picks{}),
		)
		if err != nil {
			t.Fatal(err)
		}

		row := New("test").choiceOf(s)

		limit := ""
		if row.Limit != nil {
			limit = string(*row.Limit)
		}

		var notes []string
		for _, n := range notesOf(s, exampleNow()) {
			notes = append(notes, n.Text)
			if n.Code != NoteLevel || !n.Check {
				t.Errorf("%s: %+v", tc.name, n)
			}
		}

		if limit != tc.limit || row.Reached != (limit == "") || !slices.Equal(notes, tc.notes) {
			t.Errorf("%s: limited by %q, up to %d ft: %q", tc.name, limit, row.Top, notes)
		}
	}
}

// Without the airports' file the elevations and the names aren't known.
func TestPlanUnknownFields(t *testing.T) {
	t.Parallel()

	p := openedPlanner(t, opening{Name: exampleFile})
	p.places = nil
	p.regroup()

	got := planOf(t, p, 0, Picks{})
	if codes(got.Notes) != "elevation!" || got.Flown.Elev != [2]int{0, 0} ||
		got.Points[0].ID != "Start" || got.Points[1].ID != "1" || got.Points[4].ID != "End" ||
		got.Points[1].Coded || got.Flown.Points[1].Coded {
		t.Errorf("%+v, %+v", got.Notes, got.Points)
	}

	head := &p.flights[0].Head

	for _, tc := range []struct {
		from, to *int
		want     string
	}{
		{new(100), nil, "of the destination"},
		{nil, new(100), "of the departure"},
		{new(100), new(100), ""},
	} {
		head.From.ElevationFt, head.To.ElevationFt = tc.from, tc.to

		notes := planOf(t, p, 0, Picks{}).Notes
		if len(notes) > 0 != (tc.want != "") ||
			len(notes) > 0 && !strings.Contains(notes[0].Text, tc.want) {
			t.Errorf("%+v, want %q", notes, tc.want)
		}
	}
}

// A flight in an aircraft that isn't here has altitudes and routes to
// compare, but no time and no fuel.
func TestPlanUnknownAircraft(t *testing.T) {
	t.Parallel()

	p := openedPlanner(t, opening{Name: exampleFile}, opening{Name: exampleRhine})

	for _, f := range p.flights {
		f.Head.Known, f.Head.Planned.Aircraft, f.Crafts = false, "", nil

		for _, r := range f.Routes {
			r.Craft = nil
		}
	}

	f := p.flights[0]
	if got := questionsOf(f); !slices.Equal(got, []Question{QuestionAltitude, QuestionRoute}) {
		t.Errorf("questions %v", got)
	}

	got := planOf(t, p, 0, Picks{Altitude: "6500", Power: "75 %", Aircraft: "x"})
	if got.Fuel != nil || got.Weight != nil || got.Planned != nil || got.Flown.Minutes != nil ||
		len(got.Flown.Path) != 0 || got.Flown.Top != 6500 || got.Points[1].Ft != nil ||
		!slices.Equal(got.Changed, []Question{QuestionAltitude}) || !got.Flown.Reached {
		t.Errorf("%+v", got)
	}

	for _, q := range []Question{QuestionPower, QuestionAircraft} {
		if rows := rowsFor(t, p, 0, q, Picks{}); len(rows) != 0 {
			t.Errorf("%s: %s", q, namesOf(rows))
		}
	}

	if got := namesOf(rowsFor(t, p, 0, QuestionRoute, Picks{})); got != "via SGB*, via KOBLN" {
		t.Errorf("routes %s", got)
	}
}

// Another aircraft has the route's people and baggage on places of its own.
func TestLoadsOfAnother(t *testing.T) {
	t.Parallel()

	p := examplePlanner(t)
	f := p.flights[0]
	got := planOf(t, p, 0, Picks{Aircraft: f.Crafts[1].Head.ID})

	if !slices.Equal(got.Weight.Loads, []Load{
		{"Pilot", 80}, {"Front Passenger", 78}, {"Baggage", 12},
	}) || got.Fuel.From != FuelFromUsual || got.Fuel.Tanks != 112.5 || *got.Weight.MaxKg != 1111 {
		t.Errorf("%+v, %+v", got.Weight, got.Fuel)
	}

	plane := &flightplan.Aircraft{Defaults: []route.Load{
		{Name: "Captain", Amount: 1},
		{Name: "Tank", Fuel: true, Amount: 5},
		{Name: "Seat 2"},
		{Name: "Hold"},
	}}

	loads, _ := seated([]route.Load{
		{Name: "Pilot", Amount: 80},
		{Name: "Main Fuel Tank", Fuel: true, Amount: 70},
		{Name: "Row 1 Left", Amount: 60},
		{Name: "Row 1 Right", Amount: 50},
		{Name: "Baggage", Amount: 12},
	}, plane)

	total := 0.0
	for _, l := range loads {
		total += l.Amount
	}

	if len(loads) != 4 || loads[1].Amount != 0 || total != 202 || loads[0].Amount < 80 {
		t.Errorf("%+v", loads)
	}
}

// The loads of the same aircraft are on its places by their names, two of
// one name in their order, and one of another name keeps it.
func TestLoadsPlaced(t *testing.T) {
	t.Parallel()

	plane := &flightplan.Aircraft{Defaults: []route.Load{
		{Name: "Tank", Fuel: true, Amount: 9},
		{Name: "Pilot", Amount: 9},
		{Name: "Tank", Fuel: true, Amount: 9},
		{Name: "Tank", Amount: 9},
	}}

	got := placed([]route.Load{
		{Name: "Pilot", Amount: 80},
		{Name: "Tank", Fuel: true, Amount: 1},
		{Name: "Tank", Fuel: true, Amount: 2},
		{Name: "Dog", Amount: 30},
	}, plane)

	if !slices.Equal(got, []route.Load{
		{Name: "Tank", Fuel: true, Amount: 1},
		{Name: "Pilot", Amount: 80},
		{Name: "Tank", Fuel: true, Amount: 2},
		{Name: "Tank"},
		{Name: "Dog", Amount: 30},
	}) {
		t.Errorf("%+v", got)
	}
}

// An aircraft without a maximum weight has none to be below, and one
// without an empty weight no weights.
func TestPlanNoWeight(t *testing.T) {
	t.Parallel()

	const maximum, empty = `MaximumWeight="1150.000000"`, `EmptyWeight="824.600000"`

	got := planOf(t, openedPlanner(t, opening{
		Name: exampleFile, With: []string{maximum, `MaximumWeight="0"`},
	}), 0, Picks{})
	if got.Weight.MaxKg != nil || got.Flown.MaxKg != nil || got.Weight.TakeoffKg != 1050 {
		t.Errorf("no maximum: %+v", got.Weight)
	}

	got = planOf(t, openedPlanner(t, opening{
		Name: exampleFile, With: []string{empty, `EmptyWeight="0"`},
	}), 0, Picks{})
	if got.Weight != nil || got.Flown.TakeoffKg != nil || got.Planned.TakeoffKg != nil {
		t.Errorf("no empty weight: %+v", got.Weight)
	}
}

// Picked altitudes are those above both fields and below the ceiling, 2,000
// ft apart for flight levels, and those of steps as much higher or lower.
func TestComparedLevels(t *testing.T) {
	t.Parallel()

	const level = `Level="4500" CruiseProfile`

	for _, tc := range []struct {
		with []string
		want string
	}{
		{nil, "2,500 ft, 3,500 ft, 4,500 ft*, 5,500 ft, 6,500 ft, 7,500 ft"},
		{[]string{level, `Level="2000" CruiseProfile`}, "2,000 ft*, 3,000 ft, 4,000 ft, 5,000 ft"},
		{[]string{level, `Level="FL90" CruiseProfile`}, "FL50, FL70, FL90*, FL110, FL130, FL150"},
		// The route's own as it has it, but none picked so low.
		{[]string{level, `Level="FL35" CruiseProfile`}, "1,500 ft, FL35*, FL55, FL75, FL95"},
		{
			[]string{level, `Level="15000" CruiseProfile`},
			"13,000 ft, 14,000 ft, 15,000 ft*, 16,000 ft",
		},
		{
			[]string{
				level, `Level="FL65" CruiseProfile`, `ToType="Aerodrome" Level="MSL"`,
				`ToType="Aerodrome" Level="FL65"`, `Level="MSL"`, `Level="6050"`,
			},
			"−4,000 ft, −2,000 ft, Steps*, +2,000 ft, +4,000 ft, +6,000 ft",
		},
		// None of its legs is at the route's own flight level.
		{
			[]string{level, `Level="FL65" CruiseProfile`, `Level="MSL"`, `Level="6050"`},
			"4,050 ft, 5,050 ft, 6,050 ft*, 7,050 ft, 8,050 ft, 9,050 ft",
		},
		// The route's own stays, also above the ceiling.
		{[]string{level, `Level="18000" CruiseProfile`}, "16,000 ft, 18,000 ft*"},
	} {
		p := openedPlanner(t, opening{Name: exampleFile, With: tc.with})
		if got := namesOf(rowsFor(t, p, 0, QuestionAltitude, Picks{})); got != tc.want {
			t.Errorf("%v: %s, want %s", tc.with, got, tc.want)
		}
	}
}

// Each leg's altitude is in what the route has it in, also one of another
// unit than the flight's, and a picked one in the flight's.
func TestLevelUnits(t *testing.T) {
	t.Parallel()

	p := openedPlanner(t, opening{Name: exampleFile, With: []string{
		`Level="4500" CruiseProfile`, `Level="FL65" CruiseProfile`,
		`ToType="RadioAid" Level="MSL"`, `ToType="RadioAid" Level="3500"`,
	}})

	got := planOf(t, p, 0, Picks{})
	units := []LevelUnit{LevelFlightLevel, LevelFeet, LevelFlightLevel, LevelFlightLevel}

	if !slices.Equal(got.Flown.LevelUnits, units) ||
		!slices.Equal(got.Flown.Levels, []int{6500, 3500, 6500, 6500}) {
		t.Errorf("%v in %v", got.Flown.Levels, got.Flown.LevelUnits)
	}

	for i, point := range got.Points[1:] {
		if point.Leg.FlightLevel != (units[i] == LevelFlightLevel) {
			t.Errorf("leg %d: %+v", i+1, point.Leg)
		}
	}

	if row := rowsFor(t, p, 0, QuestionRoute, Picks{})[0]; row.Sub[0] != "74 NM, up to FL65" {
		t.Errorf("%q", row.Sub)
	}

	got = planOf(t, p, 0, Picks{Altitude: "4500"})
	if !slices.Equal(got.Flown.LevelUnits, slices.Repeat([]LevelUnit{LevelFeet}, 4)) ||
		got.Points[1].Leg.FlightLevel {
		t.Errorf("picked at 4,500 ft: %v", got.Flown.LevelUnits)
	}
}

// Of two aircraft of one registration each is called by its name.
func TestSharedRegistration(t *testing.T) {
	t.Parallel()

	const registration = `Registration="D-EYYY"`

	p := openedPlanner(t, opening{Name: exampleFile}, opening{
		Name: exampleC172, With: []string{registration, `Registration="d-exxx"`},
	})

	rows := rowsFor(t, p, 0, QuestionAircraft, Picks{})
	if got := namesOf(rows); got != "Diamond DA40D*, Cessna 172" ||
		!slices.Equal(rows[1].Sub, []string{"d-exxx", "C172"}) {
		t.Errorf("%s, %q", got, rows[1].Sub)
	}

	file, _, err := p.skydemon(FlightArg{
		Flight: p.flights[0].Head.ID, Picks: Picks{Aircraft: rows[1].ID},
	})
	if err != nil || file.Name != "EDKB-EDFE Cessna 172.flightplan" {
		t.Errorf("%+v, %v", file, err)
	}

	alone := openedPlanner(t, opening{Name: exampleFile}, opening{Name: exampleC172})
	if row := rowsFor(t, alone, 0, QuestionAircraft, Picks{})[1]; row.Name != "D-EYYY" ||
		!slices.Equal(row.Sub, []string{"Cessna 172", "C172"}) {
		t.Errorf("%s, %q", row.Name, row.Sub)
	}
}

// A trip's flights fly on what the ones before left, each aircraft on its
// own.
func TestTrip(t *testing.T) {
	t.Parallel()

	p := examplePlanner(t)
	there, back := p.flights[0], p.flights[1]
	id := p.trips[0].Head.ID

	got, err := p.trip(TripArg{Trip: id})
	if err != nil {
		t.Fatal(err)
	}

	// 68 L usable less 8 L of taxiing before each flight.
	if len(got.Flights) != 2 || *got.Minutes != 83 || *got.Burned != 26.6 || *got.Taxi != 16 ||
		*got.Left != 25.4 || *got.LeftMin != 91 || got.Unit != "L" ||
		*got.Flights[0].Left != 46.9 || *got.Flights[0].Taxi != 8 || *got.Flights[0].Burned != 13.1 ||
		*got.Flights[1].Left != 25.4 {
		t.Errorf("%+v", got)
	}

	got, err = p.trip(TripArg{Trip: id, Picks: map[string]Picks{
		back.Head.ID: {Aircraft: back.Crafts[1].Head.ID, Altitude: "4500"},
	}})
	if err != nil {
		t.Fatal(err)
	}

	if got.Left != nil || got.LeftMin != nil || got.Burned == nil || *got.Flights[0].Left != 46.9 ||
		*got.Flights[1].Left < 80 || got.Flights[1].Picks.Altitude != "4500" {
		t.Errorf("in two aircraft %+v", got)
	}

	there.Head.Known = false

	got, err = p.trip(TripArg{Trip: id})
	if err != nil {
		t.Fatal(err)
	}

	if got.Minutes != nil || got.Burned != nil || got.Left != nil ||
		got.Flights[0].Minutes != nil ||
		got.Flights[1].Minutes == nil {
		t.Errorf("one not known %+v", got)
	}

	_, err = p.trip(TripArg{Trip: "gone"})
	if problemOf(err).Code != ProblemGone {
		t.Errorf("no trip: %v", err)
	}
}

// What is left lasts as long whatever unit the flight back is shown in.
func TestTripUnits(t *testing.T) {
	t.Parallel()

	p := openedPlanner(t, opening{Name: exampleFile}, opening{Name: exampleBack, With: []string{
		`FuelMeasurementVolumeType="Litres"`, `FuelMeasurementVolumeType="USGallons"`,
	}})

	got, err := p.trip(TripArg{Trip: p.trips[0].Head.ID})
	if err != nil {
		t.Fatal(err)
	}

	if unit := p.flights[1].Head.FuelUnit; unit != "USG" || got.Unit != "L" ||
		*got.Left != 25.4 || *got.LeftMin != 91 || *got.Flights[1].Spare != 9.4 ||
		got.Flights[0].After != nil || *got.Flights[1].After != p.flights[0].Head.ID {
		t.Errorf("back in %s: %+v", unit, got)
	}
}

// A flight that has enough for its reserves by its own file may lack them
// after the one before, without refuelling: its trip tells up to which.
func TestTripShort(t *testing.T) {
	t.Parallel()

	// 6 L can't be used, the way there takes 21.1 L with its taxiing, and the
	// one back needs 37.5: 8, 13.5, 10.3 to hold, 5 and 0.7.
	for _, tc := range []struct {
		tank  string
		spare float64
		short NeededPart
	}{
		{"64.60", 0, ""},
		{"64.50", -0.1, NeededContingency},
		{"55.00", -9.6, NeededHolding},
		{"40.00", -24.6, NeededTrip},
		{"30.00", -34.6, NeededTaxi},
	} {
		with := []string{`Weight="74.00"`, `Weight="` + tc.tank + `"`}
		p := openedPlanner(t, opening{Name: exampleFile, With: with},
			opening{Name: exampleBack, With: with})

		got, err := p.trip(TripArg{Trip: p.trips[0].Head.ID})
		if err != nil {
			t.Fatal(err)
		}

		// The first one starts with the fuel of its own file.
		first := planOf(t, p, 0, Picks{}).Flown.Needed
		if !reflect.DeepEqual(got.Flights[0].Spare, first.Spare) ||
			!reflect.DeepEqual(got.Flights[0].Short, first.Short) {
			t.Errorf("%s L: %v to spare at first", tc.tank, *got.Flights[0].Spare)
		}

		short := NeededPart("")
		if got.Flights[1].Short != nil {
			short = *got.Flights[1].Short
		}

		if own := planOf(t, p, 1, Picks{}).Flown.Needed; *got.Flights[1].Spare != tc.spare ||
			short != tc.short || *own.Spare != tenth(tc.spare+21.1) {
			t.Errorf("%s L twice: %v to spare, short of %q", tc.tank, *got.Flights[1].Spare, short)
		}
	}
}

// tripFlightsOf are the flights of the trip there and back of the example,
// each with changes of its file.
func tripFlightsOf(t *testing.T, there, back []string) []TripFlight {
	t.Helper()

	p := openedPlanner(t, opening{Name: exampleFile, With: there},
		opening{Name: exampleBack, With: back})

	got, err := p.trip(TripArg{Trip: p.trips[0].Head.ID})
	if err != nil {
		t.Fatal(err)
	}

	return got.Flights
}

// fuelled are changes of a file: so many litres in the main tank and in the
// auxiliary one.
func fuelled(litres, aux string) []string {
	return []string{
		`Name="Main Fuel Tank" Weight="74.00"`,
		`Name="Main Fuel Tank" Weight="` + litres + `"`,
		`Name="Auxiliary Fuel Tank" Weight="0.00"`,
		`Name="Auxiliary Fuel Tank" Weight="` + aux + `"`,
	}
}

// Without refuelling a flight weighs and balances as one that has in its own
// file what the one before leaves: here 21.1 L less than that started with.
func TestTripWeight(t *testing.T) {
	t.Parallel()

	const passenger = `Name="Front Passenger" Weight="78.00"`

	aft := []string{
		passenger, `Name="Front Passenger" Weight="0.00"`,
		`Name="Row 1 Left" Weight="0.00"`, `Name="Row 1 Left" Weight="140.00"`,
	}
	front := []string{passenger, `Name="Front Passenger" Weight="150.00"`}
	heavy := []string{`Name="Row 1 Left" Weight="0.00"`, `Name="Row 1 Left" Weight="70.00"`}
	gallons := []string{
		`FuelMeasurementVolumeType="Litres"`, `FuelMeasurementVolumeType="USGallons"`,
	}

	for _, tc := range []struct {
		name            string
		main, aux, less string
		// shown is the unit of all the files, nil for litres.
		shown, loads []string
		kg           int
		want         BalanceState
	}{
		{"as in the files", "74.00", "0.00", "52.90", nil, nil, 1032, balance.Inside},
		{"full tanks", "148.00", "0.00", "126.90", nil, heavy, 1164, balance.Outside},
		{"both tanks", "74.00", "74.00", "126.90", nil, heavy, 1164, balance.Outside},
		// The trip counts in gallons then, the weight still in litres.
		{"in US gallons", "74.00", "74.00", "126.90", gallons, heavy, 1164, balance.Outside},
		{"too far aft", "74.00", "0.00", "52.90", nil, aft, 1094, balance.Outside},
		{"too far forward", "74.00", "0.00", "52.90", nil, front, 1104, balance.Outside},
		{"less than it takes", "30.00", "0.00", "8.90", nil, front, 1067, balance.Outside},
	} {
		got := tripFlightsOf(t, slices.Concat(fuelled(tc.main, tc.aux), tc.shown),
			slices.Concat(tc.shown, tc.loads))

		alone := planOf(t, openedPlanner(t, opening{
			Name: exampleBack, With: slices.Concat(fuelled(tc.less, "0.00"), tc.shown, tc.loads),
		}), 0, Picks{})
		if one := got[1]; *one.TakeoffKg != tc.kg || *one.Balance != tc.want ||
			*one.TakeoffKg != alone.Weight.TakeoffKg || *one.MaxKg != 1150 ||
			*one.Balance != alone.Balance.State ||
			!reflect.DeepEqual(one.Outside, alone.Balance.Outside) ||
			!reflect.DeepEqual(one.Room, alone.Balance.Room) {
			t.Errorf("%s: %d kg, %s, %+v, %+v, alone %d kg, %+v", tc.name, *one.TakeoffKg,
				*one.Balance, one.Outside, one.Room, alone.Weight.TakeoffKg, *alone.Balance)
		}
	}

	// The first one is as in its own file.
	p := openedPlanner(t, opening{Name: exampleFile}, opening{Name: exampleBack})

	first := planOf(t, p, 0, Picks{})
	if one := tripFlightsOf(t, nil, nil)[0]; *one.TakeoffKg != first.Weight.TakeoffKg ||
		*one.Balance != first.Balance.State || !reflect.DeepEqual(one.Room, first.Balance.Room) {
		t.Errorf("%+v, alone %+v", one, *first.Balance)
	}
}

// Which tank was used first counts from the first flight on: what is left of
// two of 37 L may then all be out of the one in front, 15.9 L in it.
func TestTripTanks(t *testing.T) {
	t.Parallel()

	loaded := func(main, aux string) []string {
		return slices.Concat(fuelled(main, aux), []string{
			`Name="Main Fuel Tank" LeverArm="2630.00"`, `Name="Main Fuel Tank" LeverArm="2200.00"`,
			`Name="Auxiliary Fuel Tank" LeverArm="2630.00"`,
			`Name="Auxiliary Fuel Tank" LeverArm="3060.00"`,
			`Name="Front Passenger" Weight="78.00"`, `Name="Front Passenger" Weight="0.00"`,
			`Name="Row 1 Left" Weight="0.00"`, `Name="Row 1 Left" Weight="118.00"`,
		})
	}

	alone := func(main, aux string) *Balance {
		return planOf(t, openedPlanner(t, opening{Name: exampleBack, With: loaded(main, aux)}),
			0, Picks{}).Balance
	}

	got := tripFlightsOf(t, loaded("37.00", "37.00"), loaded("37.00", "37.00"))[1]
	full, alike, front := alone("37.00", "37.00"), alone("26.45", "26.45"), alone("15.90", "37.00")

	if *got.Balance != balance.Tanks || len(got.Outside) != 1 ||
		got.Outside[0].Limit != balance.TooAft ||
		got.Outside[0].By != front.Outside[0].By ||
		full.State != balance.Later ||
		alike.State != balance.Inside {
		t.Errorf("%s, %+v; alone %s with its own fuel, %s from both alike, %+v from the front one",
			*got.Balance, got.Outside, full.State, alike.State, front.Outside)
	}
}

// Nothing is told of the weight of a flight there is no fuel left for, nor
// after one that nobody knows what it leaves.
func TestTripWithoutWeight(t *testing.T) {
	t.Parallel()

	empty := tripFlightsOf(t, fuelled("27.00", "0.00"), nil)
	if *empty[0].Left > 0 || empty[0].Balance == nil || empty[1].TakeoffKg != nil ||
		empty[1].MaxKg != nil || empty[1].Balance != nil || len(empty[1].Room) > 0 {
		t.Errorf("%v L left, but %+v", *empty[0].Left, empty[1])
	}

	unweighed := tripFlightsOf(t, []string{
		`Weight="74.00"`, `Weight="0.00"`, `DefaultValue="74.00"`, `DefaultValue="0.00"`,
		`Capacity="77.00"`, `Capacity="0.00"`,
	}, nil)
	if unweighed[1].Left != nil || unweighed[1].TakeoffKg != nil || unweighed[1].Balance != nil {
		t.Errorf("after an unknown fuel %+v", unweighed[1])
	}
}

// A flight goes on with what the last one before it in the same aircraft
// leaves, whatever flies between them: with that of none in another one.
func TestTripAfter(t *testing.T) {
	t.Parallel()

	p := openedPlanner(t, opening{Name: exampleFile}, opening{Name: exampleBack},
		opening{Name: exampleC172})
	id, there, back := p.trips[0].Head.ID, p.flights[0].Head.ID, p.flights[1].Head.ID

	other := Picks{Aircraft: p.files[2].Craft.Head.ID}

	for _, tc := range []struct {
		name  string
		picks map[string]Picks
		after string
	}{
		{"both in the route's own", nil, there},
		{"both in another", map[string]Picks{there: other, back: other}, there},
		{"back in another", map[string]Picks{back: other}, ""},
	} {
		got, err := p.trip(TripArg{Trip: id, Picks: tc.picks})
		if err != nil {
			t.Fatal(err)
		}

		after := ""
		if got.Flights[1].After != nil {
			after = *got.Flights[1].After
		}

		if after != tc.after || got.Flights[0].After != nil {
			t.Errorf("%s: after %q, want %q", tc.name, after, tc.after)
		}
	}
}

// dayPlanner has the routes of the example's files names, in one file.
func dayPlanner(t *testing.T, names ...string) *Planner {
	t.Helper()

	const end = `</PrimaryRoute>`

	var (
		text string
		more strings.Builder
	)

	for i, name := range names {
		b, err := os.ReadFile(exampleDir + name)
		if err != nil {
			t.Fatal(err)
		}

		if i == 0 {
			text = string(b)

			continue
		}

		one := string(b)
		one = one[strings.Index(one, "<PrimaryRoute") : strings.Index(one, end)+len(end)]
		one = strings.ReplaceAll(one, "PrimaryRoute", "Route")

		if name == exampleNorth {
			one = strings.Replace(one, `"65 %"`, `"75 %"`, 1)
		}

		more.WriteString(one)
	}

	p := openedPlanner(t)

	_, err := p.openData("day.flightplan", []byte(strings.Replace(text, end, end+more.String(), 1)))
	if err != nil {
		t.Fatal(err)
	}

	return p
}

// A file with two routes for one way, which don't follow each other, and one
// back is a flight there and one back: counted by the route the page shows,
// the planned one or that picked, as is a flight planned by another file's.
func TestTripOfChoices(t *testing.T) {
	t.Parallel()

	beside := openedPlanner(t, opening{Name: exampleFile})
	testOpen(t, beside, "day.flightplan", dayPlanner(t, exampleNorth, exampleBack).files[0].Data)

	for name, p := range map[string]*Planner{
		"in one file": dayPlanner(t, exampleFile, exampleNorth, exampleBack),
		"in two":      beside,
	} {
		if len(p.trips) != 1 || len(p.trips[0].Head.Flights) != 2 {
			t.Fatalf("%s: trips %+v", name, p.trips)
		}

		there := p.flights[0].Head

		for _, picks := range []Picks{
			{},
			there.Planned,
			{Route: there.Routes[1].ID},
			{Route: there.Routes[1].ID, Altitude: "5500"},
		} {
			got, err := p.trip(TripArg{
				Trip: p.trips[0].Head.ID, Picks: map[string]Picks{there.ID: picks},
			})
			if err != nil {
				t.Fatal(err)
			}

			shown, first := planOf(t, p, 0, picks), got.Flights[0]
			if first.Picks != shown.Picks || *first.Minutes != *shown.Flown.Minutes ||
				*first.Burned != *shown.Flown.Trip || *first.Left != *shown.Flown.Left {
				t.Errorf("%s, %+v: %+v, shown %+v", name, picks, first, shown.Flown)
			}
		}
	}
}

// A file that flies the same way twice, by two routes, has each as it is at
// its place, and what is picked for the flight for both.
func TestTripByRoutes(t *testing.T) {
	t.Parallel()

	p := dayPlanner(t, exampleFile, exampleBack, exampleNorth)
	trip := p.trips[0].Head
	there, back := p.flights[0], p.flights[1]
	routes := []string{there.Routes[0].Head.ID, back.Routes[0].Head.ID, there.Routes[1].Head.ID}

	for _, tc := range []struct {
		name  string
		picks Picks
		want  []Picks
	}{
		{"as planned", Picks{}, []Picks{
			{Power: "65 %", Route: routes[0]},
			{Power: "65 %", Route: routes[1]},
			{Power: "75 %", Route: routes[2]},
		}},
		{"as the flight is planned", there.Head.Planned, []Picks{
			{Power: "65 %", Route: routes[0]},
			{Power: "65 %", Route: routes[1]},
			{Power: "75 %", Route: routes[2]},
		}},
		{"another power", Picks{Power: "55 %"}, []Picks{
			{Power: "55 %", Route: routes[0]},
			{Power: "65 %", Route: routes[1]},
			{Power: "55 %", Route: routes[2]},
		}},
		{"another route", Picks{Route: routes[2], Altitude: "5500"}, []Picks{
			{Altitude: "5500", Power: "65 %", Route: routes[2]},
			{Power: "65 %", Route: routes[1]},
			{Altitude: "5500", Power: "75 %", Route: routes[2]},
		}},
	} {
		got, err := p.trip(TripArg{Trip: trip.ID, Picks: map[string]Picks{there.Head.ID: tc.picks}})
		if err != nil {
			t.Fatal(err)
		}

		left, usable := 0.0, 68.0

		for i, one := range got.Flights {
			want := tc.want[i]
			want.Altitude = cmp.Or(want.Altitude, AltitudePlanned)
			want.Aircraft = there.Head.Planned.Aircraft

			if one.Flight != trip.Flights[i] || one.Picks != want {
				t.Errorf("%s, flight %d: %+v, want %+v", tc.name, i+1, one.Picks, want)
			}

			usable = tenth(usable - *one.Taxi - *one.Burned)
			left = *one.Left

			if left != usable {
				t.Errorf("%s, flight %d: %v L left, want %v", tc.name, i+1, left, usable)
			}
		}

		if len(got.Flights) != 3 || *got.Left != left || *got.Taxi != 24 {
			t.Errorf("%s: %+v", tc.name, got)
		}
	}
}

// What a call names must be there.
func TestPlanGone(t *testing.T) {
	t.Parallel()

	p := examplePlanner(t)

	_, err := p.plan(FlightArg{Flight: "x"})
	if problemOf(err).Code != ProblemGone {
		t.Errorf("plan: %v", err)
	}

	_, err = p.choices(ChoicesArg{Flight: "x", Question: QuestionPower})
	if problemOf(err).Code != ProblemGone {
		t.Errorf("choices: %v", err)
	}

	_, err = p.choices(ChoicesArg{Flight: p.flights[0].Head.ID, Question: "time"})
	if problemOf(err).Code != ProblemBadCall {
		t.Errorf("no question: %v", err)
	}
}

// Rows of the same names are numbered, and a file's name tells routes apart
// that have no named point.
func TestRouteNames(t *testing.T) {
	t.Parallel()

	via := func(s string) *string { return &s }
	made := func(name string, via *string) *planned {
		return &planned{Head: Route{Via: via}, File: &opened{Head: OpenFile{Name: name}}}
	}

	several := func(r *planned, number int) *planned {
		r.Head.Number, r.File.Head.Routes = number, 3

		return r
	}
	imported := func(via *string) *planned {
		r := made("", via)
		r.Head.Source = SourceSimBrief

		return r
	}

	for _, tc := range []struct {
		routes []*planned
		want   string
	}{
		{[]*planned{made("a", via("SGB")), made("b", via(""))}, "via SGB, direct"},
		{
			[]*planned{
				made("EDKB-EDFE.flightplan", via("SGB")), made("EDKB-EDFE older.flightplan", via("SGB")),
			},
			"via SGB, via SGB, older",
		},
		{[]*planned{made("Ways north", via("SGB")), made("Ways", via("SGB"))}, "via SGB, via SGB (2)"},
		{
			[]*planned{made("To the coast.flightplan", nil), made("To the coast north.flightplan", nil)},
			"To the coast, north",
		},
		{[]*planned{made("", nil), made("", nil)}, "Route, Route (2)"},
		{
			[]*planned{imported(via("SGB")), imported(via("SGB")), imported(via("SGB"))},
			"via SGB, via SGB, older, via SGB, older (2)",
		},
		{
			[]*planned{several(made("Ways.flightplan", nil), 1), several(made("Ways.flightplan", nil), 2)},
			"route 1, route 2",
		},
		{
			[]*planned{made("Ways.flightplan.xml", nil), several(made("Ways back.flightplan", nil), 3)},
			"Ways, back route 3",
		},
	} {
		if got := strings.Join(routeNames(tc.routes), ", "); got != tc.want {
			t.Errorf("%s, want %s", got, tc.want)
		}
	}
}

// What a row says of the fuel left and the weight, longest first.
func TestAircraftNotes(t *testing.T) {
	t.Parallel()

	row := func(left float64, leftMin, takeoffKg int, maxKg *int) *sums {
		return &sums{
			Pick:    &pick{Flight: &flight{Head: Flight{FuelUnit: "USG"}}},
			Fueled:  true,
			Left:    left,
			LeftMin: leftMin,
			Weight:  &Weight{TakeoffKg: takeoffKg, MaxKg: maxKg},
		}
	}

	crowded := func(s *sums) *sums {
		s.Pick.Crowd.Names = []string{"Rear Left"}

		return s
	}

	for _, tc := range []struct {
		row  *sums
		want string
	}{
		{
			row(57.9, 208, 1057, new(1150)),
			"57.9 gal, 3 h 28 min left | 57.9 gal, 3 h 28 left | 3 h 28 left | " +
				"93 kg below maximum | 93 kg to spare",
		},
		{
			row(5, 95, 3057, new(1150)),
			"5.0 gal, 1 h 35 min left | 5.0 gal, 1 h 35 left | 1 h 35 left | " +
				"1,907 kg above maximum | 1,907 kg too much",
		},
		{
			crowded(row(5, 95, 1057, new(1150))),
			"5.0 gal, 1 h 35 min left | 5.0 gal, 1 h 35 left | 1 h 35 left | " +
				"too few places | too few places",
		},
		{
			crowded(row(5, 95, 1157, new(1150))),
			"5.0 gal, 1 h 35 min left | 5.0 gal, 1 h 35 left | 1 h 35 left | " +
				"7 kg above maximum | 7 kg too much",
		},
		{
			row(-3, -12, 1057, nil),
			"3.0 gal, 12 min missing | 3.0 gal, 12 min missing | 12 min missing | " +
				"weight not known | no weight",
		},
	} {
		got := strings.Join(slices.Concat(leftNote(tc.row), spareNote(tc.row)), " | ")
		if got != tc.want {
			t.Errorf("%s\nwant\n%s", got, tc.want)
		}
	}
}

// Of many powers the ones around the planned one are compared, and another
// aircraft without the planned one starts at its place among its own.
func TestPowers(t *testing.T) {
	t.Parallel()

	made := func(id string, names ...string) *craft {
		c := &craft{Head: Aircraft{ID: id}, Plane: &flightplan.Aircraft{}}
		for _, name := range names {
			c.Plane.Cruise = append(c.Plane.Cruise, flightplan.CruiseProfile{
				Name: name, Entries: []route.CruiseEntry{{Kt: 100, Burn: 20}},
			})
		}

		return c
	}
	nine := []string{"1", "2", "3", "4", "5", "6", "7", "8", "9"}

	// The fastest first, of others that have it last.
	slower := made("b", "a", "b", "c")
	for i := range slower.Plane.Cruise {
		slower.Plane.Cruise[i].Entries[0].Kt -= 10 * float64(i)
	}

	for _, tc := range []struct {
		name string
		// route is the power the route names, and planned the one of its own
		// aircraft taken for it.
		route, planned string
		in             *craft
		want           string
	}{
		{"its own", "5", "5", nil, "3 4 5* 6 7 8"},
		{"its first", "1", "1", nil, "1* 2 3 4 5 6"},
		{"its last", "9", "9", nil, "4 5 6 7 8 9*"},
		{"none of its own", "x", "1", nil, "1* 2 3 4 5 6"},
		{"of the same name", "5", "5", made("b", "a", "5"), "a 5*"},
		{"the middle one", "5", "5", made("b", "a", "b", "c"), "a b* c"},
		{"the last one", "9", "9", made("b", "a", "b", "c"), "a b c*"},
		{"the last one of the slowest last", "9", "9", slower, "a* b c"},
		{"the only one", "5", "5", made("b", "a"), "a*"},
		{"only the other has the route's", "x", "1", made("b", "1", "a", "x"), "1 a x*"},
		{"neither has the route's", "x", "1", made("b", "a", "b", "1"), "a b 1*"},
		{"of the same percentage", "55 %", "5", made("b", "65%", "55% power", "55 % lean"), "65% 55% power* 55 % lean"},
		{"two of a name, and one without values", "5", "5", &craft{
			Head: Aircraft{ID: "b"}, Plane: &flightplan.Aircraft{Cruise: slices.Concat(
				made("", "a", "a").Plane.Cruise, []flightplan.CruiseProfile{{Name: "b"}},
			)},
		}, "a*"},
		{"one without a name beside others", "5", "5", made("b", "", "a", "5"), "a 5*"},
		{"only one without a name", "5", "5", made("b", ""), "*"},
		{"none", "5", "5", made("b"), ""},
	} {
		own := made("a", nine...)
		f := &flight{
			Head:   Flight{Known: true, Planned: Picks{Power: tc.planned}},
			Routes: []*planned{{Route: &flightplan.Route{CruiseProfile: tc.route}}},
			Crafts: []*craft{own},
		}

		in := tc.in
		if in == nil {
			in = own
		}

		list, planned := powers(f, in)
		got := make([]string, len(list))

		for i, c := range list {
			got[i] = c.Name
			if i == planned {
				got[i] += "*"
			}
		}

		if text := strings.Join(got, " "); text != tc.want {
			t.Errorf("%s: %s, want %s", tc.name, text, tc.want)
		}
	}

	// The middle one where there is no place to tell by: the flight's own
	// aircraft has only one, or isn't known, whichever is first then.
	first := made("a", "x", "y", "z")

	for name, tc := range map[string]struct {
		known     bool
		first, in *craft
	}{
		"only one":               {true, made("a", "1"), made("b", "a", "b", "c")},
		"not known":              {false, first, made("b", "a", "b", "c")},
		"the first of not known": {false, first, first},
	} {
		f := &flight{
			Head:   Flight{Known: tc.known, Planned: Picks{Power: "1"}},
			Routes: []*planned{{Route: &flightplan.Route{CruiseProfile: "1"}}},
			Crafts: []*craft{tc.first},
		}
		if _, planned := powers(f, tc.in); planned != 1 {
			t.Errorf("%s: the %d. is planned", name, planned+1)
		}
	}
}

// A SimBrief plan has SimBrief's names of the points and its maximum
// weight, and the notes of how it was matched.
func TestPlanOfSimBrief(t *testing.T) {
	t.Parallel()

	p := openedPlanner(t, opening{Name: exampleDA40})

	_, err := p.openData("", exampleAnswer(t))
	if err != nil {
		t.Fatal(err)
	}

	got := planOf(t, p, 0, Picks{})
	plan := examplePlan(t)

	if len(got.Points) != len(plan.Points) || got.Points[1].ID != plan.Points[1].Ident ||
		!got.Points[1].Coded || got.Fuel == nil || got.Weight == nil ||
		(got.Weight.SimBriefMaxKg != nil) != (plan.MaxTakeoffKg > 0) || len(got.Notes) == 0 {
		t.Errorf("%+v, weight %+v", got.Points, got.Weight)
	}

	// A page may stay open until the plan is another day's.
	age := Note{
		NoteAge, "SimBrief made this plan more than 12 hours ago: " +
			"check that it is the one you fly.", true,
	}

	for later, want := range map[time.Duration]bool{0: false, 24 * time.Hour: true} {
		got, err := p.plan(FlightArg{
			Flight: p.flights[0].Head.ID, Picks: Picks{},
			Now: exampleNow().Add(later).UnixMilli(),
		})
		if err != nil || slices.Contains(got.Notes, age) != want {
			t.Errorf("%v later: %+v, %v", later, got.Notes, err)
		}
	}
}

// Whole numbers that add up to the rounded sum.
func TestShares(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		parts []float64
		want  []int
		total int
	}{
		{[]float64{824.6, 62.16, 80, 78, 12}, []int{825, 62, 80, 78, 12}, 1057},
		{[]float64{0.4, 0.4, 0.4}, []int{1, 0, 0}, 1},
		{[]float64{0.5, 0.5}, []int{1, 0}, 1},
		{nil, []int{}, 0},
	} {
		got, total := shares(tc.parts)
		if !slices.Equal(got, tc.want) || total != tc.total {
			t.Errorf("%v: %v, %d", tc.parts, got, total)
		}
	}
}

// All choices of a flight, as the page asks for them after a pick.
func BenchmarkChoices(b *testing.B) {
	p := examplePlanner(b)
	id := p.flights[0].Head.ID

	for b.Loop() {
		for _, q := range p.flights[0].Head.Questions {
			_, err := p.choices(ChoicesArg{Flight: id, Question: q})
			if err != nil {
				b.Fatal(err)
			}
		}
	}

	b.ReportMetric(float64(len(p.flights[0].Head.Questions)), "questions/op")
}

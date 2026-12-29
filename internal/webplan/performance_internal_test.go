package webplan

import (
	"encoding/json"
	"fmt"
	"math"
	"slices"
	"strings"
	"testing"

	"github.com/saschagrunert/skydemon-connect/internal/flightplan"
	"github.com/saschagrunert/skydemon-connect/internal/route"
)

// pageOf is what p answers of the aircraft of the registration, with arg.
func pageOf(t *testing.T, p *Planner, registration string, arg *AircraftPageArg) *AircraftPage {
	t.Helper()

	ask := *arg
	ask.Aircraft = craftNamed(t, p, registration).Head.ID

	got, err := p.aircraft(&ask)
	if err != nil {
		t.Fatal(err)
	}

	return &got
}

// orNone is what a pointer is to, "-" for none.
func orNone[T any](v *T) string {
	if v == nil {
		return "-"
	}

	return fmt.Sprint(*v)
}

// climbText is a climb, "-" for none.
func climbText(c *ClimbFigures) string {
	if c == nil {
		return "-"
	}

	return fmt.Sprintf("%d min %v %d NM of %d to %s ft/min at %d kt, %v to %v", c.Min, c.Fuel,
		c.NM, c.RateSeaLevel, orNone(c.RateCeiling), c.IndicatedKt, c.BurnSeaLevel, c.BurnCeiling)
}

// performanceText is a performance, a line a part of it.
func performanceText(p *Performance) string {
	var b strings.Builder

	fmt.Fprintf(&b, "%d ft (%s %s), %s to %s of %d to %d, %s (%s), without %v\n",
		p.LevelFt, orNone(p.PlannedFt), p.LevelOf, orNone(p.LowerFt), orNone(p.HigherFt),
		p.LevelsFt[0], p.LevelsFt[len(p.LevelsFt)-1], orNone(p.PlannedPower), p.PowerOf, p.Lacks)

	for _, one := range p.Powers {
		fmt.Fprintf(&b, "%s: %d kt (%s), %v %s/h, %v, ",
			one.Name, one.Kt, orNone(one.IndicatedKt), one.Burn, p.Unit, one.PerUnit)
		fmt.Fprintf(&b, "100 NM %d min %v, full %s, %s to %s\n", one.Hundred.Min,
			one.Hundred.Fuel, orNone(one.Full), orNone(one.FromFt), orNone(one.TopFt))
	}

	for _, one := range p.Gaps {
		fmt.Fprintf(&b, "without %s of %s at %s\n", one.Without, one.Name, orNone(one.LevelFt))
	}

	fmt.Fprintf(&b, "climb %s, descent %s, ceiling %s, fastest %s, glide %s %s\n",
		climbText(p.Climb), orNone(p.Descent), orNone(p.CeilingFt), orNone(p.Fastest),
		orNone(p.GlideKt), orNone(p.GlideRatio))

	return b.String()
}

// What an aircraft does at an altitude: the example's, whose figures are
// worked out by hand in TestPerformanceByHand, at the altitude and with the
// power planned, away from it, and without a flight.
func TestPerformance(t *testing.T) {
	t.Parallel()

	const (
		at4500 = "55 %: 110 kt (-), 13.8 L/h, 7.9, 100 NM 55 min 12.6, full {599 1089}, 1000 to 16400\n" +
			"65 %: 115 kt (-), 16.7 L/h, 6.9, 100 NM 52 min 14.6, full {497 944}, 1000 to 16400\n" +
			"75 %: 123 kt (-), 19.7 L/h, 6.2, 100 NM 49 min 16, full {424 862}, 1000 to 16400\n" +
			"climb 9 min 4.4 12 NM of 560 to 109 ft/min at 73 kt, 29.1 to 29.1, descent {6 1.5 13 700 115 13.6}, "
		always = "ceiling 16400, fastest {133 75 % 16000}, glide 73 8.8\n"
	)

	p := examplePlanner(t)
	flight := p.flights[0].Head.ID

	for _, tc := range []struct {
		why  string
		arg  AircraftPageArg
		want string
	}{
		{
			"as planned",
			AircraftPageArg{Flight: flight},
			"4500 ft (4500 flight), 3500 to 5500 of 500 to 16000, 65 % (flight), without []\n" +
				at4500 + always,
		},
		{
			"without a flight",
			AircraftPageArg{},
			"4500 ft (- ), 3500 to 5500 of 500 to 16000, - (), without []\n" +
				at4500 + always,
		},
		{
			"at the highest, a full 1,000 ft",
			AircraftPageArg{Flight: flight, LevelFt: new(99000)},
			"16000 ft (4500 flight), 15000 to - of 500 to 16000, 65 % (flight), without []\n" +
				"55 %: 119 kt (-), 13.8 L/h, 8.6, 100 NM 50 min 11.6, full {547 1061}, 1000 to 16400\n" +
				"65 %: 125 kt (-), 16.7 L/h, 7.5, 100 NM 48 min 13.4, full {466 938}, 1000 to 16400\n" +
				"75 %: 133 kt (-), 19.7 L/h, 6.8, 100 NM 45 min 14.8, full {407 859}, 1000 to 16400\n" +
				"climb 56 min 27.2 82 NM of 560 to 109 ft/min at 73 kt, 29.1 to 29.1, " +
				"descent {23 5.2 51 700 115 13.6}, " + always,
		},
		{
			"at the lowest",
			AircraftPageArg{Flight: flight, LevelFt: new(-1)},
			"500 ft (4500 flight), - to 1500 of 500 to 16000, 65 % (flight), without []\n" +
				"55 %: 107 kt (-), 13.8 L/h, 7.8, 100 NM 56 min 12.9, full {608 1083}, 1000 to 16400\n" +
				"65 %: 111 kt (-), 16.7 L/h, 6.6, 100 NM 54 min 15, full {502 929}, 1000 to 16400\n" +
				"75 %: 119 kt (-), 19.7 L/h, 6, 100 NM 50 min 16.6, full {426 845}, 1000 to 16400\n" +
				"climb 1 min 0.4 1 NM of 560 to 109 ft/min at 73 kt, 29.1 to 29.1, descent {1 0.2 1 700 115 13.6}, " + always,
		},
	} {
		got := pageOf(t, p, "D-EXXX", &tc.arg)
		if text := performanceText(got.Performance); text != tc.want {
			t.Errorf("%s:\n%swant\n%s", tc.why, text, tc.want)
		}
	}
}

// The figures of the example's DA40 at 4,500 ft, worked out another way: the
// climb's rate falls evenly with the height, from 560 ft/min by 451 on
// 16,400 ft, so that its time is a logarithm, and the way of a climb and a
// descent has the 2 % of true airspeed a 1,000 ft of its mean height.
func TestPerformanceByHand(t *testing.T) {
	t.Parallel()

	const (
		top, fall = 4500.0, 451.0 / 16400
		// The 65 % at 4,500 ft is halfway between 114 kt and 115 kt, and
		// the tanks have 2 x 74 l to use, less 8 l to taxi.
		speed, burn, fuel = 114.5, 16.7, 140.0
	)

	climbing := math.Log(560/(560-fall*top)) / fall
	// The mean height of the climb by time: the integral of h dt over it.
	mean := (560*climbing - top) / fall / climbing
	upNM := 73 * (1 + mean*0.02/1000) * climbing / 60
	down := top / 700
	downNM := 115 * (1 + top/2*0.02/1000) * down / 60
	hours := (fuel - 29.1*climbing/60 - 13.6*down/60) / burn

	got := pageOf(t, examplePlanner(t), "D-EXXX", &AircraftPageArg{}).Performance
	power, climb, descent := got.Powers[1], got.Climb, got.Descent

	for _, tc := range []struct {
		what               string
		got, want, rounded float64
	}{
		{"min to climb", float64(climb.Min), climbing, 1},
		{"L to climb", climb.Fuel, 29.1 * climbing / 60, 0.1},
		{"NM to climb", float64(climb.NM), upNM, 1},
		{"min to descend", float64(descent.Min), down, 1},
		{"L to descend", descent.Fuel, 13.6 * down / 60, 0.1},
		{"NM to descend", float64(descent.NM), downNM, 1},
		{"min for 100 NM", float64(power.Hundred.Min), 100 / speed * 60, 1},
		{"L for 100 NM", power.Hundred.Fuel, 100 / speed * burn, 0.1},
		{"NM a litre", power.PerUnit, speed / burn, 0.1},
		{"min on full tanks", float64(power.Full.Min), hours*60 + climbing + down, 1},
		{"NM on full tanks", float64(power.Full.NM), hours*speed + upNM + downNM, 1},
	} {
		if math.Abs(tc.got-tc.want) > tc.rounded/2+0.02 {
			t.Errorf("%s: %v, by hand %v", tc.what, tc.got, tc.want)
		}
	}
}

// The page of the aircraft says what a flight of it does: the climb, the
// cruise and the burn of one from sea level at the same altitude.
func TestPerformanceAsFlown(t *testing.T) {
	t.Parallel()

	for _, name := range []string{exampleDA40, exampleC172} {
		a := exampleAircraft(t, name)

		for _, level := range []int{2500, 4500, 9500} {
			for _, c := range profiles(a) {
				perf := a.Flown
				perf.Cruise, perf.TrueAirspeed, perf.Entries = c.Name, c.TrueAirspeed, c.Entries

				flight, err := flyLegs([]leg{{NM: 400, LevelFt: level}}, 0, 0, &perf)
				if err != nil {
					t.Fatal(err)
				}

				shown := performingAt(a, level, flightplan.FuelShownLitres)
				climb, cruise := flight.Parts[PhaseClimb], flight.Parts[PhaseCruise]

				if up := shown.climb(); up.Min != whole(climb.Min) ||
					up.Fuel != tenth(climb.Fuel) ||
					up.NM != whole(climb.NM) {
					t.Errorf("%s at %d ft: climbs as %+v, flown %+v", name, level, up, climb)
				}

				got, each := shown.power(c), cruise.times(hundredNM/cruise.NM)
				kt := cruise.NM / cruise.Min * minutesPerHour

				if math.Abs(float64(got.Hundred.Min)-each.Min) > 0.501 ||
					math.Abs(got.Hundred.Fuel-each.Fuel) > 0.0501 ||
					math.Abs(float64(got.Kt)-kt) > 0.501 {
					t.Errorf("%s at %d ft, %s: %+v, flown %+v", name, level, c.Name, got, each)
				}
			}
		}
	}
}

// Full tanks last until nothing usable is left.
func TestFullTanksAddUp(t *testing.T) {
	t.Parallel()

	a := exampleAircraft(t, exampleC172)
	shown := performingAt(a, 6500, flightplan.FuelShownLitres)

	for _, c := range profiles(a) {
		entry, _ := c.CruiseAt(6500)
		kt, _ := c.TrueAirspeedAt(6500)
		full := shown.full(kt, entry.Burn)
		cruise := (float64(full.Min) - shown.Up.Min - shown.Down.Min) / minutesPerHour

		used := a.Flown.TaxiFuel + shown.Up.Fuel + cruise*entry.Burn + shown.Down.Fuel
		// 2 x 77.25 l less 2 x 1.25 l, to half a minute.
		if math.Abs(used-152) > entry.Burn/minutesPerHour {
			t.Errorf("%s: %v l of 152 used", c.Name, used)
		}
	}
}

// The altitudes go up and down by 1,000 ft from any, and any 500 ft is there to
// be picked, as the first one is, whatever it is.
func TestLadder(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		start       int
		top         float64
		want        ladder
		at          int
		first, last string
	}{
		{4500, 16400, ladder{4500, 500, 16000}, 4500, "500 1000 1500", "15000 15500 16000"},
		{4500, 4500, ladder{4500, 500, 4500}, 4500, "500 1000 1500", "3500 4000 4500"},
		{4300, 14000, ladder{4300, 500, 14000}, 4300, "500 1000 1500", "13000 13500 14000"},
		{4300, 4400, ladder{4300, 500, 4300}, 4300, "500 1000 1500", "3500 4000 4300"},
		{17500, 14000, ladder{17500, 500, 14000}, 13500, "500 1000 1500", "13000 13500 14000"},
		{300, 14000, ladder{300, 300, 14000}, 300, "300 500 1000", "13000 13500 14000"},
		{4500, 200, ladder{4500, 500, 500}, 500, "500", "500"},
	} {
		got := ladderOf(tc.start, tc.top)
		levels := strings.Trim(fmt.Sprint(got.levels(got.at(nil))), "[]")

		if got != tc.want || got.at(nil) != tc.at || !strings.HasPrefix(levels, tc.first) ||
			!strings.HasSuffix(levels, tc.last) {
			t.Errorf("from %d ft to %v: %+v, %d of %s", tc.start, tc.top, got, got.at(nil), levels)
		}
	}

	l := ladderOf(4500, 14200)

	for want, text := range map[int]string{
		4500: "3500 5500", 5000: "4000 6000", 8200: "7200 9200", 1000: "- 2000", 13500: "12500 -",
		14000: "13000 -",
		// Too high for this aircraft, or too low for any.
		16000: "13000 -", 15500: "12500 -", -9: "- 1500",
	} {
		at := l.at(&want)
		lower, higher := l.around(at)

		got := orNone(lower) + " " + orNone(higher)
		if got != text || !slices.Contains(l.levels(at), at) {
			t.Errorf("at %d ft for %d: %s, want %s", at, want, got, text)
		}
	}
}

// What SkyDemon has no value of isn't told as 0, and what is odd isn't
// either: an aircraft with nothing filled in, one without a ceiling, one
// that climbs no more below it, and profiles without altitudes.
func TestPerformanceOdd(t *testing.T) {
	t.Parallel()

	one := func(name string, kt float64, isTrue bool) flightplan.CruiseProfile {
		return flightplan.CruiseProfile{
			Name: name, TrueAirspeed: isTrue, Entries: []route.CruiseEntry{{Kt: kt, Burn: 20}},
		}
	}

	leveled := one("Any", 90, true)
	leveled.Entries = append(leveled.Entries, route.CruiseEntry{LevelFt: 6000, Kt: 90, Burn: 20})

	// 100 kt and 20 l/h at 2,000 ft, and these at 6,000 ft.
	gap := func(name string, kt, burn float64) flightplan.CruiseProfile {
		return flightplan.CruiseProfile{
			Name:         name,
			TrueAirspeed: true,
			Entries: []route.CruiseEntry{
				{LevelFt: 2000, Kt: 100, Burn: 20}, {LevelFt: 6000, Kt: kt, Burn: burn},
			},
		}
	}

	climbing := route.Performance{ClimbFpm: 500, ClimbKIAS: 70, ClimbBurn: 30}
	thirsty := climbing
	thirsty.CeilingFt, thirsty.ClimbFpmCeiling, thirsty.ClimbBurnCeiling = 10_000, 100, 22
	fading := climbing
	fading.CeilingFt = 10_000

	for _, tc := range []struct {
		why   string
		plane flightplan.Aircraft
		start int
		want  string
	}{
		{
			"nothing filled in",
			flightplan.Aircraft{},
			4500,
			"4500 ft (- ), 3500 to 5500 of 500 to 10000, - (), without [climb descent taxi-fuel]\n" +
				"climb -, descent -, ceiling -, fastest -, glide - -\n",
		},
		{
			"an indicated airspeed without altitudes",
			flightplan.Aircraft{Cruise: []flightplan.CruiseProfile{one("", 100, false)}},
			4500,
			"4500 ft (- ), 3500 to 5500 of 500 to 10000, - (), without [climb descent taxi-fuel]\n" +
				": 109 kt (100), 20 L/h, 5.5, 100 NM 55 min 18.3, full -, - to -\n" +
				"climb -, descent -, ceiling -, fastest -, glide - -\n",
		},
		{
			"a true one",
			flightplan.Aircraft{
				Cruise: []flightplan.CruiseProfile{one("Fast", 100, true), one("Slow", 80, true)},
				Flown:  climbing, GlideRatio: 9.04,
			},
			9500,
			"9500 ft (- ), 8500 to - of 500 to 10000, - (), without [descent taxi-fuel ceiling]\n" +
				"Fast: 100 kt (-), 20 L/h, 5, 100 NM 60 min 20, full -, - to -\n" +
				"Slow: 80 kt (-), 20 L/h, 4, 100 NM 75 min 25, full -, - to -\n" +
				"climb 19 min 9.5 24 NM of 500 to - ft/min at 70 kt, 30 to 30, descent -, ceiling -, fastest -, glide - 9\n",
		},
		{
			"altitudes, but nobody knows how high it climbs",
			flightplan.Aircraft{Cruise: []flightplan.CruiseProfile{{
				Name: "Any", TrueAirspeed: true,
				Entries: []route.CruiseEntry{{Kt: 90, Burn: 20}, {LevelFt: 16_000, Kt: 106, Burn: 20}},
			}}},
			5000,
			"5000 ft (- ), 4000 to 6000 of 500 to 16000, - (), without [climb descent taxi-fuel]\n" +
				"Any: 95 kt (-), 20 L/h, 4.8, 100 NM 63 min 21.1, full -, 0 to 16000\n" +
				"climb -, descent -, ceiling -, fastest -, glide - -\n",
		},
		{
			// 90 kt at 20 l/h all the way, and 100 kt at each altitude.
			"one faster without altitudes",
			flightplan.Aircraft{
				Cruise: []flightplan.CruiseProfile{leveled, one("Fast", 100, true)},
				Flown:  route.Performance{CeilingFt: 9000},
			},
			8500,
			"8500 ft (- ), 7500 to - of 500 to 9000, - (), without [climb descent taxi-fuel]\n" +
				"Any: 90 kt (-), 20 L/h, 4.5, 100 NM 67 min 22.2, full -, 0 to 6000\n" +
				"Fast: 100 kt (-), 20 L/h, 5, 100 NM 60 min 20, full -, - to -\n" +
				"climb -, descent -, ceiling 9000, fastest -, glide - -\n",
		},
		{
			// 500 ft/min less 50 a 1,000 ft are 10 at 9,800 ft.
			"a climb that ends below its ceiling",
			flightplan.Aircraft{Flown: fading, GlideKIAS: 60},
			9900,
			"8900 ft (- ), 7900 to - of 500 to 9500, - (), without [descent taxi-fuel ceiling-rate]\n" +
				"climb 44 min 22 58 NM of 500 to - ft/min at 70 kt, 30 to 30, descent -, ceiling 10000, fastest -, glide 60 -\n",
		},
		{
			"another burn at the ceiling, and no cruise",
			flightplan.Aircraft{Flown: thirsty},
			4500,
			"4500 ft (- ), 3500 to 5500 of 500 to 10000, - (), without [descent taxi-fuel]\n" +
				"climb 11 min 5.2 14 NM of 500 to 100 ft/min at 70 kt, 30 to 22, " +
				"descent -, ceiling 10000, fastest -, glide - -\n",
		},
		{
			"planned above all there is a value for",
			flightplan.Aircraft{},
			12_500,
			"12500 ft (- ), 11500 to - of 500 to 12500, - (), without [climb descent taxi-fuel]\n" +
				"climb -, descent -, ceiling -, fastest -, glide - -\n",
		},
		{
			"as fast at each altitude",
			flightplan.Aircraft{
				Cruise: []flightplan.CruiseProfile{leveled},
				Flown:  route.Performance{CeilingFt: 9000},
			},
			4500,
			"4500 ft (- ), 3500 to 5500 of 500 to 9000, - (), without [climb descent taxi-fuel]\n" +
				"Any: 90 kt (-), 20 L/h, 4.5, 100 NM 67 min 22.2, full -, 0 to 6000\n" +
				"climb -, descent -, ceiling 9000, fastest {90 Any 0}, glide - -\n",
		},
		{
			// 75 % is faster, but has no burn at 6,000 ft: only its airspeed
			// counts.
			"a power without a burn",
			flightplan.Aircraft{
				Cruise: []flightplan.CruiseProfile{leveled, gap("75 %", 110, 0)},
				Flown:  route.Performance{CeilingFt: 9000},
			},
			4500,
			"4500 ft (- ), 3500 to 5500 of 500 to 9000, - (), without [climb descent taxi-fuel]\n" +
				"Any: 90 kt (-), 20 L/h, 4.5, 100 NM 67 min 22.2, full -, 0 to 6000\n" +
				"without burn of 75 % at 6000\n" +
				"climb -, descent -, ceiling 9000, fastest {110 75 % 6000}, glide - -\n",
		},
		{
			// Nobody knows how fast 85 % is at the best.
			"powers without an airspeed",
			flightplan.Aircraft{
				Cruise: []flightplan.CruiseProfile{
					leveled, gap("85 %", 0, 20), one("Flat", 0, true), gap("85 %", 0, 0), {Name: "None"},
				},
				Flown: route.Performance{CeilingFt: 9000},
			},
			4500,
			"4500 ft (- ), 3500 to 5500 of 500 to 9000, - (), without [climb descent taxi-fuel]\n" +
				"Any: 90 kt (-), 20 L/h, 4.5, 100 NM 67 min 22.2, full -, 0 to 6000\n" +
				"without airspeed of 85 % at 6000\n" +
				"without airspeed of Flat at -\n" +
				"without both of None at -\n" +
				"climb -, descent -, ceiling 9000, fastest -, glide - -\n",
		},
	} {
		c := compare(&craft{Plane: &tc.plane}, nil, nil)
		c.LevelFt = tc.start

		l := ladderOf(tc.start, stepTop(c.Plane, tc.start))
		if text := performanceText(c.performance(l, nil)); text != tc.want {
			t.Errorf("%s:\n%swant\n%s", tc.why, text, tc.want)
		}
	}
}

// The altitude planned may be above the ceiling: the highest step below it
// stands for it.
func TestPerformanceAboveCeiling(t *testing.T) {
	t.Parallel()

	p := openedPlanner(t, opening{Name: exampleFile, With: []string{
		`ServiceCeiling="16400"`, `ServiceCeiling="4000"`,
	}})

	got := pageOf(t, p, "D-EXXX", &AircraftPageArg{Flight: p.flights[0].Head.ID}).Performance
	if got.LevelFt != 3500 || got.LevelOf != WhoseFlight || orNone(got.PlannedFt) != "4500" ||
		got.HigherFt != nil || got.Climb == nil {
		t.Errorf("%+v", got)
	}
}

// Whose the altitude and the power shown first are: the route's own, or what
// the pilot picked on Plan, but the route's again where that is the same.
func TestPerformanceWhose(t *testing.T) {
	t.Parallel()

	p := examplePlanner(t)

	for _, tc := range []struct {
		picks Picks
		want  string
	}{
		{Picks{}, "4500 flight, 65 % flight"},
		{Picks{Altitude: "6500"}, "6500 pick, 65 % flight"},
		{Picks{Power: "55 %"}, "4500 flight, 55 % pick"},
		{Picks{Altitude: "4500", Power: "65 %"}, "4500 flight, 65 % flight"},
	} {
		got := pageOf(t, p, "D-EXXX",
			&AircraftPageArg{Flight: p.flights[0].Head.ID, Picks: tc.picks}).Performance
		if text := fmt.Sprintf("%d %s, %s %s", got.LevelFt, got.LevelOf,
			orNone(got.PlannedPower), got.PowerOf); text != tc.want {
			t.Errorf("%+v: %s, want %s", tc.picks, text, tc.want)
		}
	}
}

// The flight's aircraft may be another version of the one shown: it is planned
// with the power of the same name.
func TestPerformanceOfVersion(t *testing.T) {
	t.Parallel()

	p := openedPlanner(t, opening{Name: exampleFile}, opening{Name: exampleDA40, With: []string{
		`EmptyWeight="824`, `EmptyWeight="834`,
	}})
	versions := 0

	for _, c := range p.crafts() {
		if c.Head.Registration != "D-EXXX" {
			continue
		}

		versions++

		got, err := p.aircraft(
			&AircraftPageArg{Aircraft: c.Head.ID, Flight: p.flights[0].Head.ID})
		if err != nil {
			t.Fatal(err)
		}

		if planned := orNone(got.Performance.PlannedPower); planned != "65 %" {
			t.Errorf("of %d kg: %s planned", *got.Weights.Empty, planned)
		}
	}

	if versions != 2 {
		t.Errorf("%d versions", versions)
	}
}

// Of many powers those Plan compares are shown first: around the planned
// one, or the middle one where none is.
func TestPerformanceNear(t *testing.T) {
	t.Parallel()

	a := &flightplan.Aircraft{}
	for i := range 9 {
		a.Cruise = append(a.Cruise, flightplan.CruiseProfile{
			Name: string(rune('1' + i)), Entries: []route.CruiseEntry{{Kt: 100, Burn: 20}},
		})
	}

	for _, tc := range []struct {
		flown int
		want  string
	}{{-1, "345678"}, {0, "123456"}, {3, "234567"}, {8, "456789"}} {
		c := compare(&craft{Plane: a}, nil, nil)
		if tc.flown >= 0 {
			c.Flown = &a.Cruise[tc.flown]
		}

		near := c.performance(ladderOf(4500, 9500), nil).Near
		if got := strings.Join(near, ""); got != tc.want {
			t.Errorf("flown at the %d.: %s, want %s", tc.flown+1, got, tc.want)
		}
	}
}

// Tanks and weights are what SkyDemon has, and nothing of what isn't there.
func TestTanksAndWeights(t *testing.T) {
	t.Parallel()

	text := func(a *flightplan.Aircraft) string {
		tanks, weights := tanksOf(a), weightsOf(a)

		return fmt.Sprintf(
			"%s of %s, %s not; taxi %s, landing %s, %d and %d min, %v %%; %s to %s kg, %s; %v, %v",
			valuesText(tanks.Usable), valuesText(tanks.Capacity), valuesText(tanks.Unusable),
			valuesText(tanks.Taxi), valuesText(tanks.Landing), tanks.HoldingMin, tanks.FinalMin,
			tanks.ContingencyPercent, orNone(weights.Empty), orNone(weights.Maximum),
			orNone(weights.Payload), weights.SeatArms, weights.TankArms,
		)
	}

	heavy := exampleAircraft(t, exampleDA40)
	heavy.MaxKg, heavy.Reserves = 940, flightplan.Reserves{Contingency: 0.075, FinalMinutes: 30}

	unknown := exampleAircraft(t, exampleC172)
	unknown.Capacities = slices.Clone(unknown.Capacities)
	unknown.Capacities[1] = 0

	for _, tc := range []struct {
		why  string
		of   *flightplan.Aircraft
		want string
	}{
		{
			// 1,150 kg less 824.6 kg and 154 l less 8 l of 0.84 kg/l.
			"the DA40", exampleAircraft(t, exampleDA40),
			"148 L, 39.1 USG of 154 L, 40.7 USG, 6 L, 1.6 USG not; taxi 8 L, 2.1 USG, " +
				"landing 5 L, 1.3 USG, 45 and 0 min, 5 %; 825 to 1150 kg, 203; " +
				"[2300 3250 3650], [2630]",
		},
		{
			"too heavy with full tanks", heavy,
			"148 L, 39.1 USG of 154 L, 40.7 USG, 6 L, 1.6 USG not; taxi 8 L, 2.1 USG, " +
				"landing , 0 and 30 min, 7.5 %; 825 to 940 kg, -7; [2300 3250 3650], [2630]",
		},
		{
			"one tank of no known size", unknown,
			" of , 2.5 L, 0.7 USG not; taxi 5 L, 1.3 USG, landing 4 L, 1.1 USG, 45 and 0 min, 5 %; " +
				"779 to 1111 kg, -; [940 1850 2410], [1220]",
		},
		{
			"nothing", &flightplan.Aircraft{},
			" of ,  not; taxi , landing , 0 and 0 min, 0 %; - to - kg, -; [], []",
		},
	} {
		if got := text(tc.of); got != tc.want {
			t.Errorf("%s:\n%s\nwant\n%s", tc.why, got, tc.want)
		}
	}
}

// pairText is a pair, a line a part of it and a row.
func pairText(p *AircraftPair) string {
	var b strings.Builder

	fmt.Fprintf(&b, "%s and %s of %s, %s to %s, above %v, both at %s, without %v\n",
		orNone(p.Power), orNone(p.SecondPower), p.Second.Registration, orNone(p.LowerPower),
		orNone(p.HigherPower), p.Above, orNone(p.ReachableFt), p.SecondLacks)

	for _, r := range p.Rows {
		differences := make([]string, len(r.Differences))
		for i, d := range r.Differences {
			differences[i] = orNone(d)
		}

		fmt.Fprintf(&b, "%s | %s%s | %s%s | %s\n", r.What, valuesText(r.First.Values), r.First.Why,
			valuesText(r.Second.Values), r.Second.Why, strings.Join(differences, ", "))
	}

	return b.String()
}

// Two aircraft stand beside each other at one altitude, each with the power
// that goes with the other's, and differ by the figures shown.
func TestAircraftPair(t *testing.T) {
	t.Parallel()

	const weights = "ceiling | 16400 ft | 14000 ft | -2400\n" +
		"usable-fuel | 148 L | 152 L | 4\n" +
		"payload | 203 kg | 225 kg | 22\n" +
		"empty-weight | 825 kg | 779 kg | -46\n" +
		"maximum-weight | 1150 kg | 1111 kg | -39\n"

	p := examplePlanner(t)
	flight, other := p.flights[0].Head.ID, craftNamed(t, p, "D-EYYY").Head.ID

	for _, tc := range []struct {
		why  string
		arg  AircraftPageArg
		want string
	}{
		{
			"as planned",
			AircraftPageArg{Flight: flight},
			"65 % and 65 % of D-EYYY, 55 % to 75 %, above [], both at -, without []\n" +
				"airspeed | 115 kt, 65 % | 110 kt, 65 % | -5, -\n" +
				"burn | 16.7 L/h, 6.9 NM/L | 29 L/h, 3.8 NM/L | 12.3, -\n" +
				"hundred | 52 min, 14.6 L | 55 min, 26.5 L | 3, 11.9\n" +
				"full | 497 min, 944 NM | 303 min, 550 NM | -194, -394\n" +
				"climb | 9 min, 4.4 L | 7 min, 5.1 L | -2, 0.7\n" +
				"descent | 6 min, 1.5 L | 9 min, 3.3 L | 3, 1.8\n" + weights,
		},
		{
			"another power, above the ceiling of the other",
			AircraftPageArg{Flight: flight, Power: "75 %", LevelFt: new(15500)},
			"75 % and 75 % of D-EYYY, 65 % to -, above [{second 14000}], " +
				"both at 13500, without []\n" +
				"airspeed | 133 kt, 75 % | above-ceiling | -, -\n" +
				"burn | 19.7 L/h, 6.7 NM/L | above-ceiling | -, -\n" +
				"hundred | 45 min, 14.9 L | above-ceiling | -, -\n" +
				"full | 408 min, 863 NM | above-ceiling | -, -\n" +
				"climb | 52 min, 25.2 L | above-ceiling | -, -\n" +
				"descent | 22 min, 5 L | above-ceiling | -, -\n" + weights,
		},
	} {
		tc.arg.Beside = &other

		got := pageOf(t, p, "D-EXXX", &tc.arg)
		if text := pairText(got.Pair); text != tc.want || got.Beside != other {
			t.Errorf("%s, beside %s:\n%swant\n%s", tc.why, got.Beside, text, tc.want)
		}
	}

	// They start at what is planned, also where that isn't the middle one.
	planned := pageOf(t, p, "D-EXXX",
		&AircraftPageArg{Flight: flight, Beside: &other, Picks: Picks{Power: "55 %"}}).Pair
	if orNone(planned.Power) != "55 %" || orNone(planned.SecondPower) != "55 %" {
		t.Errorf("55 %% planned: %s and %s", orNone(planned.Power), orNone(planned.SecondPower))
	}

	// From the other one's side each difference is the other way round, and
	// the altitude goes as high as the higher ceiling again.
	first := craftNamed(t, p, "D-EXXX").Head.ID
	one := pageOf(t, p, "D-EXXX", &AircraftPageArg{Beside: &other})
	two := pageOf(t, p, "D-EYYY", &AircraftPageArg{Beside: &first, LevelFt: new(99000)})

	if got := two.Performance; got.LevelFt != 16000 || got.Climb != nil || got.Descent != nil ||
		got.HigherFt != nil || len(two.Pair.Above) != 1 || two.Pair.Above[0].Of != PairFirst {
		t.Errorf("above its own ceiling: %+v, %+v", got, two.Pair.Above)
	}

	two = pageOf(t, p, "D-EYYY", &AircraftPageArg{Beside: &first})

	for i, r := range one.Pair.Rows {
		for j, d := range r.Differences {
			if back := two.Pair.Rows[i].Differences[j]; d != nil && *d != -*back {
				t.Errorf("%s: %v and back %v", r.What, *d, *back)
			}
		}
	}
}

// Two aircraft have the same rows at each altitude, also where one of them has
// no value there and the other never, so that no step moves them.
func TestPairRows(t *testing.T) {
	t.Parallel()

	da40, c172 := exampleAircraft(t, exampleDA40), exampleAircraft(t, exampleC172)

	poor := *da40
	poor.Flown.DescentFpm, poor.Capacities = 0, nil
	short := *c172
	short.Capacities = slices.Repeat([]float64{8}, len(short.Capacities))
	dry := *c172
	dry.Capacities = nil

	const all = "[airspeed burn hundred full climb descent ceiling usable-fuel payload " +
		"empty-weight maximum-weight]"

	for _, tc := range []struct {
		first, second *flightplan.Aircraft
		want          string
	}{
		{da40, c172, all},
		{&poor, c172, all},
		{&poor, &short, all},
		{&poor, &dry, strings.NewReplacer("full ", "", "usable-fuel payload ", "").Replace(all)},
	} {
		c := compare(&craft{Plane: tc.first}, nil, nil)
		steps, both := c.pairLadder(tc.second)

		for _, level := range steps.levels(steps.at(nil)) {
			var got []PairWhat
			for _, row := range c.pair(&craft{Plane: tc.second}, level, both, "").Rows {
				got = append(got, row.What)
			}

			if text := fmt.Sprint(got); text != tc.want {
				t.Fatalf("at %d ft: %s, want %s", level, text, tc.want)
			}
		}
	}
}

// The second aircraft is shown with its profile of the same name or
// percentage, else with the one at the same place from the slowest on, and
// the power beside one is the slower or the faster one, whatever the order
// SkyDemon has them in, and whatever the altitude.
func TestPairPowers(t *testing.T) {
	t.Parallel()

	craftOf := func(names ...string) *craft {
		out := &flightplan.Aircraft{}

		for i, name := range names {
			speed := 100 + 10*float64(i)
			// Named last the slowest stands last too.
			if name < names[0] {
				speed = 100 - 10*float64(i)
			}

			out.Cruise = append(out.Cruise, flightplan.CruiseProfile{
				Name: name, TrueAirspeed: true, Entries: []route.CruiseEntry{{Kt: speed, Burn: 20}},
			})
		}

		return &craft{Plane: out}
	}

	// Its highest power ends so low that it is the slowest one far above.
	turbo := &craft{Plane: &flightplan.Aircraft{Flown: route.Performance{CeilingFt: 25_000}}}
	for _, one := range []struct {
		name      string
		sea, high float64
		highest   int
	}{{"55 %", 138, 172, 25_000}, {"65 %", 148, 180, 20_000}, {"75 %", 158, 168, 10_000}} {
		turbo.Plane.Cruise = append(turbo.Plane.Cruise, flightplan.CruiseProfile{
			Name: one.name, TrueAirspeed: true, Entries: []route.CruiseEntry{
				{Kt: one.sea, Burn: 40}, {LevelFt: one.highest, Kt: one.high, Burn: 40},
			},
		})
	}

	for _, tc := range []struct {
		first, second *craft
		power         string
		want          string
	}{
		{craftOf("55 %", "65 %", "75 %"), craftOf("65 %"), "", "65 % 65 % 55 % 75 %"},
		{craftOf("55 %", "65 %", "75 %"), craftOf("65%", "75%"), "75 %", "75 % 75% 65 % -"},
		{craftOf("75 %", "65 %", "55 %"), craftOf("65 %"), "75 %", "75 % 65 % 65 % -"},
		{craftOf("1", "2", "3"), craftOf("a", "b", "c", "d", "e"), "3", "3 e 2 -"},
		{craftOf("1", "2", "3"), craftOf("a", "b", "c", "d", "e"), "", "2 c 1 3"},
		{craftOf("1", "2", "3"), craftOf("c", "b", "a"), "1", "1 a - 2"},
		{craftOf("1", "2", "3"), craftOf("c", "b", "a"), "3", "3 c 2 -"},
		{craftOf("3", "2", "1"), craftOf("a", "b", "c"), "3", "3 c 2 -"},
		{craftOf("1"), craftOf("a", "b", "c"), "gone", "1 b - -"},
		{craftOf(), craftOf("a", "b", "c"), "", "- b - -"},
		{craftOf("1", "2"), craftOf(), "", "1 - - 2"},
		{turbo, craftOf("a", "b", "c"), "75 %", "75 % c 65 % -"},
		{craftOf("a", "b", "c"), turbo, "c", "c 75 % b -"},
	} {
		c := compare(tc.first, nil, nil)
		steps, both := c.pairLadder(tc.second.Plane)

		for _, level := range []*int{nil, new(24_000)} {
			got := c.pair(tc.second, steps.at(level), both, tc.power)

			text := strings.Join([]string{
				orNone(got.Power), orNone(got.SecondPower),
				orNone(got.LowerPower), orNone(got.HigherPower),
			}, " ")
			if text != tc.want {
				t.Errorf("%q at %d ft: %s; want %s", tc.power, steps.at(level), text, tc.want)
			}
		}
	}
}

// One of two aircraft may have its fuel by mass: by its density it is told in
// the other's unit, and without one it keeps its own, with no difference.
// What isn't filled in says so.
func TestPairUnits(t *testing.T) {
	t.Parallel()

	first := &craft{Plane: exampleAircraft(t, exampleC172)}
	mass := *first.Plane
	mass.FuelMass, mass.FuelShown = true, flightplan.FuelShownLb

	light := mass
	light.FuelKgPerL = 0

	rowsOf := func(second *flightplan.Aircraft) string {
		c := compare(first, nil, nil)
		steps, both := c.pairLadder(second)
		text := pairText(c.pair(&craft{Plane: second}, steps.at(nil), both, ""))
		_, text, _ = strings.Cut(text, "\n")
		text, _, _ = strings.Cut(text, "climb")

		return text
	}

	// 29 kg/h of 0.72 kg/l are 40.3 l/h.
	mass.FuelKgPerL = 0.72

	const own = "airspeed | 110 kt, 65 % | 110 kt, 65 % | 0, -\n" + "burn | 29 L/h, 3.8 NM/L | "

	if got, want := rowsOf(&mass), own+"40.3 L/h, 2.7 NM/L | 11.3, -\n"+
		"hundred | 55 min, 26.5 L | 55 min, 36.8 L | 0, 10.3\n"+
		"full | 303 min, 550 NM | 303 min, 550 NM | 0, 0\n"; got != want {
		t.Errorf("by mass:\n%swant\n%s", got, want)
	}

	if got, want := rowsOf(&light), own+"63.9 lb/h, 1.71 NM/lb | -, -\n"+
		"hundred | 55 min, 26.5 L | 55 min, 58.4 lb | 0, -\n"+
		"full | 303 min, 550 NM | 303 min, 550 NM | 0, 0\n"; got != want {
		t.Errorf("of no known density:\n%swant\n%s", got, want)
	}

	if got, want := rowsOf(&flightplan.Aircraft{}),
		"airspeed | 110 kt, 65 % | not-filled-in | -, -\n"+
			"burn | 29 L/h, 3.8 NM/L | not-filled-in | -, -\n"+
			"hundred | 55 min, 26.5 L | not-filled-in | -, -\n"+
			"full | 303 min, 550 NM | not-filled-in | -, -\n"; got != want {
		t.Errorf("nothing filled in:\n%swant\n%s", got, want)
	}

	// Without the size of its tanks nobody knows how far it gets.
	dry := *first.Plane

	dry.Capacities = nil
	if got := rowsOf(&dry); !strings.Contains(got, "full | 303 min, 550 NM | not-known | -, -\n") {
		t.Errorf("tanks of no known size:\n%s", got)
	}

	// Of 2 x 8 l there are 8.5 l after taxiing, of which the climb and the
	// descent take 8.4 l, and of 2 x 7.9 l there are 8.3 l.
	small := *first.Plane

	for size, want := range map[float64]string{8: "16 min, 27 NM", 7.9: "not-enough"} {
		small.Capacities = slices.Repeat([]float64{size}, len(small.Capacities))
		if got := rowsOf(&small); !strings.Contains(got, "full | 303 min, 550 NM | "+want) {
			t.Errorf("tanks of %v l each:\n%s", size, got)
		}
	}
}

// What SkyDemon doesn't have of the second aircraft is told as of the first,
// and a ceiling also where neither has one, but a climb is counted.
func TestPairLacks(t *testing.T) {
	t.Parallel()

	first := &craft{Plane: exampleAircraft(t, exampleC172)}
	poor := *first.Plane
	poor.Flown.CeilingFt, poor.Flown.TaxiFuel, poor.Flown.DescentFpm = 0, 0, 0
	still := poor
	still.Flown.ClimbFpm = 0
	odd := *first.Plane
	odd.Flown.ClimbFpmCeiling = 0

	for _, tc := range []struct {
		of, second *flightplan.Aircraft
		lacks      string
		ceiling    string
	}{
		{first.Plane, first.Plane, "[]", "ft, ft"},
		{first.Plane, &poor, "[descent taxi-fuel ceiling]", "ft, not-filled-in"},
		{&poor, &poor, "[descent taxi-fuel ceiling]", "not-filled-in, not-filled-in"},
		{&still, &still, "[climb descent taxi-fuel]", ""},
		{&still, &odd, "[ceiling-rate]", "not-filled-in, ft"},
	} {
		c := compare(&craft{Plane: tc.of}, nil, nil)
		steps, both := c.pairLadder(tc.second)
		got := c.pair(&craft{Plane: tc.second}, steps.at(nil), both, "")

		ceiling := ""

		for _, r := range got.Rows {
			if r.What == PairCeiling {
				unit := func(s PairSide) string {
					if len(s.Values) > 0 {
						return s.Values[0].Unit
					}

					return string(s.Why)
				}
				ceiling = unit(r.First) + ", " + unit(r.Second)
			}
		}

		if lacks := fmt.Sprint(got.SecondLacks); lacks != tc.lacks || ceiling != tc.ceiling {
			t.Errorf("%s, ceiling %q; want %s, %q", lacks, ceiling, tc.lacks, tc.ceiling)
		}
	}
}

// An aircraft is compared with what the pilot picked, as long as that is
// there, else with the plan of it, else with nothing.
func TestAircraftPageBeside(t *testing.T) {
	t.Parallel()

	p := examplePlanner(t)
	other := craftNamed(t, p, "D-EYYY").Head.ID
	own := craftNamed(t, p, "D-EXXX").Head.ID
	flight := p.flights[0].Head.ID

	ask := func(beside *string) string {
		got := pageOf(t, p, "D-EXXX", &AircraftPageArg{Beside: beside, Flight: flight})
		// Only what is compared has rows that differ.
		has := []string{got.Beside}
		for _, one := range []struct {
			what string
			is   bool
		}{
			{"differing", got.Rows[0].State != RowUnknown},
			{"pair", got.Pair != nil},
			{"plan", got.SimBrief != nil},
		} {
			if one.is {
				has = append(has, one.what)
			}
		}

		return strings.Join(has, " ")
	}

	for _, tc := range []struct {
		beside *string
		want   string
	}{
		{nil, ""},
		{new(""), ""},
		{new(BesideSimBrief), ""},
		{&other, other + " pair"},
		{&own, ""},
		{new("gone"), ""},
	} {
		if got := ask(tc.beside); got != tc.want {
			t.Errorf("beside %s: %q, want %q", orNone(tc.beside), got, tc.want)
		}
	}

	openAnswer(t, p)

	for _, tc := range []struct {
		beside *string
		want   string
	}{
		{nil, "simbrief differing plan"},
		{new(""), " plan"},
		{&other, other + " pair plan"},
		{new("gone"), "simbrief differing plan"},
	} {
		if got := ask(tc.beside); got != tc.want {
			t.Errorf("beside %s with a plan: %q, want %q", orNone(tc.beside), got, tc.want)
		}
	}

	// A plan of another type says nothing of the power this one is flown at.
	c172 := pageOf(t, p, "D-EYYY", &AircraftPageArg{File: p.simbriefFiles()[0].Head.ID})
	if c172.Performance.PlannedPower != nil ||
		c172.Performance.LevelOf != WhoseSimBrief {
		t.Errorf("beside a DA40's plan: %+v", c172.Performance)
	}
}

// testFuzzPage asks for the pages of all of p's aircraft, alone and beside
// each other, none of which has a figure that isn't a number.
func testFuzzPage(t *testing.T, p *Planner, arg *AircraftPageArg) {
	t.Helper()

	all := p.crafts()

	for i, c := range all {
		arg.Aircraft = c.Head.ID
		other := all[(i+1)%len(all)].Head.ID

		for _, beside := range []*string{nil, &other} {
			arg.Beside = beside

			got, err := p.aircraft(arg)
			if err == nil {
				_, err = json.Marshal(got)
			}

			if err != nil {
				t.Errorf("%+v: %v", *arg, err)
			}
		}
	}
}

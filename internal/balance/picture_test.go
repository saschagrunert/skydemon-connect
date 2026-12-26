package balance_test

import (
	"fmt"
	"math"
	"slices"
	"strings"
	"testing"

	"github.com/saschagrunert/skydemon-connect/internal/balance"
	"github.com/saschagrunert/skydemon-connect/internal/balance/balancetest"
	"github.com/saschagrunert/skydemon-connect/internal/flightplan"
	"github.com/saschagrunert/skydemon-connect/internal/route"
)

// The sentences below each balance, and before them where it is outside.
const (
	alwaysNote = "Arms and limits as SkyDemon has them, the fuel taken from all tanks alike, " +
		"in still air."
	changeNote = "Change people, baggage or fuel in SkyDemon, then save the route again. "
	tanksNote  = "It depends on which tank is used first. "
)

// caseOf is the made-up flight of the name.
func caseOf(t *testing.T, name string) *balancetest.Case {
	t.Helper()

	all := balancetest.Cases()

	i := slices.IndexFunc(all, func(c balancetest.Case) bool { return c.Name == name })
	if i < 0 {
		t.Fatalf("no case %q", name)
	}

	return &all[i]
}

// pictured is the picture of the made-up flight of the name, changed.
func pictured(t *testing.T, name string, change func(f *balance.Flight)) *balance.Picture {
	t.Helper()

	c := caseOf(t, name)
	f := c.Flight()

	if change != nil {
		change(f)
	}

	got := balance.Pictured(f, c.Minutes, "L")
	if got.Balance == nil || got.Missing != "" {
		t.Fatalf("%s: nothing to show: %q", name, got.Missing)
	}

	checkPicture(t, name, got.Balance)

	return got.Balance
}

// saidIn is what a picture says, but for the sentence below each.
func saidIn(p *balance.Picture) string {
	return strings.Join([]string{
		string(p.State), string(p.Tone), string(p.Limit), p.Where, p.Says,
		strings.Join(p.Brief[:], " "), p.Warn, strings.TrimSuffix(p.Note, alwaysNote),
	}, "|")
}

// Each state and each limit has its words.
func TestPicturedWords(t *testing.T) {
	t.Parallel()

	for name, want := range map[string]string{
		"inside": "inside|ok|forward|Forward limit|57 mm inside|Inside by 57 mm||",
		"near":   "inside|ok|aft|Aft limit|10 mm inside|Inside by 10 mm||",
		"limit":  "inside|ok|aft|Aft limit|On the limit|Inside on the limit||",
		"leaves": "outside|bad|aft|After 2:25 h|9 mm too far aft|Outside 9 mm too far aft|" +
			"balance 9 mm too far aft after 2:25 h|" + changeNote,
		"enters": "outside|bad|forward|At takeoff|15 mm too far forward|" +
			"Outside 15 mm too far forward|" +
			"balance 15 mm too far forward at takeoff|" + changeNote,
		"heavy": "outside|bad|heavy|From takeoff on|40 kg too heavy|Outside 40 kg too heavy|" +
			"balance 40 kg too heavy from takeoff on|" + changeNote,
		"maximum": "outside|bad|heavy|At takeoff|10 kg too heavy|Outside 10 kg too heavy|" +
			"balance 10 kg too heavy at takeoff|" + changeNote,
		"light": "outside|bad|light|After 17 min|5 kg too light|Outside 5 kg too light|" +
			"balance 5 kg too light after 17 min|" + changeNote,
		"later": "later|warn|aft|With less than 96 L left|Too far aft|Inside until landing||",
		"tanks": "tanks|warn|aft|At worst, by tank|4 mm too far aft|Depends on the tanks||" +
			tanksNote,
	} {
		if got := saidIn(pictured(t, name, nil)); got != want {
			t.Errorf("%s: %s, want %s", name, got, want)
		}
	}
}

// What is rarer is said, too.
func TestPicturedRarely(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		name, of string
		change   func(f *balance.Flight)
		want     string
	}{
		{
			"at the landing only", "leaves",
			func(f *balance.Flight) {
				f.MinuteAfter = func(float64) int { return 205 }
			},
			"outside|bad|aft|At landing|9 mm too far aft|Outside 9 mm too far aft|" +
				"balance 9 mm too far aft at landing|" + changeNote,
		},
		{
			"nearest at the landing", "leaves",
			func(f *balance.Flight) {
				f.BurnedKg, f.UsableKg = 80, 100
				f.MinuteAfter = func(float64) int { return 205 }
			},
			"inside|ok|aft|Aft limit, at landing|5 mm inside|Inside by 5 mm||",
		},
		{
			"the last of the fuel", "leaves",
			func(f *balance.Flight) {
				f.BurnedKg, f.LeftAfter = 100, func(float64) float64 { return 0.04 }
			},
			"later|warn|aft|With the last of the fuel|Too far aft|Inside until landing||",
		},
		{
			// What can't be used isn't in what is left, see Flight.LeftAfter.
			"with unusable fuel", "later",
			func(f *balance.Flight) { f.UsableKg = f.FuelKg - 4 },
			"later|warn|aft|With less than 96 L usable left|Too far aft|Inside until landing||",
		},
		{
			"the last of the usable fuel", "leaves",
			func(f *balance.Flight) {
				f.BurnedKg, f.LeftAfter = 100, func(float64) float64 { return 0.04 }
				f.UsableKg = f.FuelKg - 4
			},
			"later|warn|aft|With the last of the usable fuel|Too far aft|Inside until landing||",
		},
		{
			"two limits", "heavy",
			func(f *balance.Flight) {
				f.Plane.Limits[3].ArmMM, f.Plane.Limits[4].ArmMM = 1090, 1090
			},
			"outside|bad|aft|From takeoff on|6 mm too far aft|Outside 6 mm too far aft|" +
				"balance 6 mm too far aft from takeoff on|Also 40 kg too heavy. " + changeNote,
		},
		{
			// Inside at the takeoff, though not for half a minute.
			"soon after the takeoff", "leaves",
			func(f *balance.Flight) {
				f.Loads[0].Amount -= 30
				f.Loads[2].Amount += 15.97
				f.TakeoffKg -= 30 - 15.97
			},
			"outside|bad|aft|From takeoff on|30 mm too far aft|Outside 30 mm too far aft|" +
				"balance 30 mm too far aft from takeoff on|" + changeNote,
		},
		{
			"soon after the takeoff, then inside", "enters",
			func(f *balance.Flight) {
				f.Plane.Limits = balance.LimitsOf(t, "1880,1100,1880,1300,2057,1649.8,"+
					"1880,1649.9,1880,1655,2200,1655,2200,1100")
				f.MinuteAfter = func(kg float64) int { return int(kg) }
			},
			"outside|bad|forward|At takeoff|15 mm too far forward|" +
				"Outside 15 mm too far forward|" +
				"balance 15 mm too far forward at takeoff|" + changeNote,
		},
		{
			"another by the tanks", "tanks",
			func(f *balance.Flight) { f.Plane.MaxKg = 1600 },
			"outside|bad|heavy|At takeoff|11 kg too heavy|Outside 11 kg too heavy|" +
				"balance 11 kg too heavy at takeoff|" +
				"By the tanks also 4 mm too far aft. " + changeNote,
		},
		{
			"either way by the tanks", "tanks",
			func(f *balance.Flight) {
				f.Plane.Limits = balance.LimitsOf(t, "2160,1100,2160,1655,2200,1655,2200,1100")
			},
			"tanks|warn|forward|At worst, by tank|12 mm too far forward|Depends on the tanks||" +
				tanksNote + "Also 4 mm too far aft. ",
		},
		{
			// The worst is the furthest beyond, not the first it comes to.
			"further the other way by the tanks", "tanks",
			func(f *balance.Flight) {
				f.Plane.Limits = balance.LimitsOf(t, "2150,1100,2150,1655,2190,1655,2190,1100")
			},
			"tanks|warn|aft|At worst, by tank|14 mm too far aft|Depends on the tanks||" +
				tanksNote + "Also 2 mm too far forward. ",
		},
		{
			"later by the tanks", "tanks",
			func(f *balance.Flight) { f.BurnedKg = 100 },
			"later|warn|aft|With less than 112 L left|Too far aft|Inside until landing||" +
				tanksNote,
		},
		{
			"across", "inside",
			func(f *balance.Flight) { f.Plane.Lateral = true },
			"inside|ok|forward|Forward limit|57 mm inside|Inside by 57 mm||" + alwaysNote +
				" Arms across the aircraft aren't checked.",
		},
	} {
		if got := saidIn(pictured(t, tc.of, tc.change)); got != tc.want {
			t.Errorf("%s: %s, want %s", tc.name, got, tc.want)
		}
	}
}

// The envelope is drawn as far as it counts: up to the maximum weight, and
// down to somewhat below the aircraft without fuel.
func TestPicturedOutline(t *testing.T) {
	t.Parallel()

	// The least that is left of the envelope of heavy, 0.15 of 680 to 1111 kg.
	const least = "1111 cut [968.6 1046.4] [1000 1111] [1200 1111] [1200 1046.4]; " +
		"[1000 1111] [1200 1111]"

	heavier := func(kg float64) func(f *balance.Flight) {
		return func(f *balance.Flight) {
			f.Loads[1].Amount += kg
			f.TakeoffKg += kg
		}
	}

	for _, tc := range []struct {
		name, of string
		change   func(f *balance.Flight)
		want     string
	}{
		{
			// 1458 - 0.18 * (1655 - 1458), and between 1880 and 2060 there.
			"the foot cut", "leaves", nil,
			"1655 cut [1942.1 1422.5] [2060 1655] [2200 1655] [2200 1422.5]; " +
				"[2200 1422.5] [2200 1655]",
		},
		{
			"below the maximum weight", "maximum", nil,
			"1500 cut [1880 1287.6] [1880 1300] [1981.4 1500] [2200 1500] [2200 1287.6]; " +
				"[1981.4 1500] [2200 1500]",
		},
		{
			"a maximum weight above it", "leaves",
			func(f *balance.Flight) { f.Plane.MaxKg = 1700 },
			"1655 cut [1942.1 1422.5] [2060 1655] [2200 1655] [2200 1422.5]; " +
				"[2200 1422.5] [2200 1655]",
		},
		{
			"whole", "light", nil,
			"1655 [1880 1140] [1880 1300] [2060 1655] [2200 1655] [2200 1140]; " +
				"[1880 1140] [2200 1140]",
		},
		{
			"forward", "enters", nil,
			"1655 cut [1943.3 1424.9] [2060 1655] [2200 1655] [2200 1424.9]; " +
				"[1943.3 1424.9] [2060 1655]",
		},
		{
			"the maximum weight below the aircraft without fuel", "heavy",
			func(f *balance.Flight) { f.Plane.MaxKg = 1040 },
			"1040 cut [939.2 986] [965.4 1040] [1200 1040] [1200 986]; [965.4 1040] [1200 1040]",
		},
		// However near the top the aircraft without fuel is, below or above
		// it, as much is left: it is 59 kg below it in heavy.
		{"4 kg below the top", "heavy", heavier(55), least},
		{"just below the top", "heavy", heavier(58.99), least},
		{"at the top", "heavy", heavier(59), least},
		{"above the top", "heavy", heavier(60), least},
		{
			"too low to cut", "heavy",
			func(f *balance.Flight) { f.Plane.MaxKg = 680.1 },
			"680.1 [890 680] [890 680.1] [1200 680.1] [1200 680]; [890 680.1] [1200 680.1]",
		},
		{
			"the other way round, closed", "light",
			func(f *balance.Flight) {
				f.Plane.Limits = balance.LimitsOf(t,
					"2200,1140,2200,1655,2060,1655,1880,1300,1880,1140,2200,1140")
			},
			"1655 [1880 1140] [1880 1300] [2060 1655] [2200 1655] [2200 1140]; " +
				"[1880 1140] [2200 1140]",
		},
		{
			// From one corner up to one.
			"corners at the foot and the top", "light",
			func(f *balance.Flight) {
				f.Plane.Limits = balance.LimitsOf(t, "2000,1040,1880,1300,2060,1655,2080,1200")
			},
			"1655 [2000 1040] [1880 1300] [2060 1655] [2080 1200]; [2000 1040] [2080 1200] " +
				"[2060 1655]",
		},
		{
			// Between two feet nobody could tell what is inside.
			"not cut in two", "leaves",
			func(f *balance.Flight) {
				f.Plane.Limits = balance.LimitsOf(t,
					"1880,1100,1880,1300,2060,1655,2200,1655,2200,1100,2100,1100,2050,1450,2000,1100")
			},
			"1655 [1880 1100] [1880 1300] [2060 1655] [2200 1655] [2200 1100] [2100 1100] " +
				"[2050 1450] [2000 1100]; [2200 1100] [2200 1655]",
		},
	} {
		p := pictured(t, tc.of, tc.change)

		cut := ""
		if p.Cut {
			cut = "cut "
		}

		got := fmt.Sprintf("%v %s%s; %s", p.TopKg, cut, corners(p.Outline), corners(p.Edge))
		if !strings.HasPrefix(got, tc.want) {
			t.Errorf("%s: %s, want %s", tc.name, got, tc.want)
		}
	}
}

// corners are places as text.
func corners(all []balance.ArmAndMass) string {
	text := fmt.Sprint(all)

	return text[1 : len(text)-1]
}

// The way is cut where it passes a limit, and the ruler goes from where it is
// the nearest to it, or the furthest beyond.
func TestPicturedWay(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		name, of string
		change   func(f *balance.Flight)
		want     string
	}{
		{"inside", "inside", nil, "in 1037.6 1021.7; 1021 1037.6, 964.3 1037.6"},
		{"out", "leaves", nil, "in 1648 1541.7; out 1541.7 1498; 2208.6 1498, 2200 1498"},
		{"in", "enters", nil, "out 1650 1623.2; in 1623.2 1500; 2041.6 1650, 2057.5 1650"},
		{"always out", "heavy", nil, "out 1150.6 1134.7; 1096.5 1150.6, 1096.5 1111"},
		{"down to it", "maximum", nil, "out 1510 1500; in 1500 1470; 2068.2 1510, 2068.2 1500"},
		{"below it", "light", nil, "in 1150 1140; out 1140 1135; 2009.5 1135, 2009.5 1140"},
		{"later", "later", nil, "in 1650 1562; 2213.9 1460, 2200 1460"},
		{
			// What can't be used stays in the tanks.
			"later, but for fuel that can't be used", "later",
			func(f *balance.Flight) { f.UsableKg = 170 },
			"in 1650 1562; 2209.7 1480, 2200 1480",
		},
		{
			// By less than half a mm it is on the line.
			"on the edge", "limit",
			func(f *balance.Flight) {
				f.Plane.Limits[3].ArmMM, f.Plane.Limits[4].ArmMM = 1199.5, 1199.5
			},
			"in 1107.9 1092; 1200 1107.9, 1199.5 1107.9",
		},
		{
			"through a hollow", "leaves",
			func(f *balance.Flight) {
				f.Plane.Limits = balance.LimitsOf(t,
					"1880,1100,1880,1300,2060,1655,2400,1655,2400,1600,2100,1580,2400,1560,2400,1100")
			},
			"in 1648 1585.6; out 1585.6 1574.2; in 1574.2 1498; 2192.9 1580, 2100 1580",
		},
		{
			"nothing burned", "inside", func(f *balance.Flight) { f.BurnedKg = 0 },
			"in 1037.6 1037.6; 1021 1037.6, 964.3 1037.6",
		},
	} {
		p := pictured(t, tc.of, tc.change)

		out := make([]string, 0, len(p.Way)+1)

		for _, part := range p.Way {
			word := "in"
			if part.Past {
				word = "out"
			}

			out = append(out, fmt.Sprintf("%s %v %v", word, part.At[0][1],
				part.At[len(part.At)-1][1]))
		}

		out = append(out, fmt.Sprintf("%v %v, %v %v",
			p.Ruler[0][0], p.Ruler[0][1], p.Ruler[1][0], p.Ruler[1][1]))

		if got := strings.Join(out, "; "); !strings.HasPrefix(got, tc.want) {
			t.Errorf("%s: %s, want %s", tc.name, got, tc.want)
		}
	}
}

// The table has the places as the lines have them, with the limits there.
func TestPicturedPlaces(t *testing.T) {
	t.Parallel()

	const inside, arm, mass = "", "arm", "mass"

	place := func(mm, kg, fore, aft int, out string) balance.Place {
		return balance.Place{
			MM: mm, Kg: kg, Limits: [2]int{fore, aft},
			Out: out != inside, OutMM: out == arm, OutKg: out == mass,
		}
	}

	for name, want := range map[string][3]balance.Place{
		"leaves": {
			place(2181, 1648, 2056, 2200, inside), place(2209, 1498, 1980, 2200, arm),
			place(2217, 1458, 1960, 2200, arm),
		},
		// Above the envelope they are those at its top.
		"heavy": {
			place(1096, 1151, 1000, 1200, mass), place(1095, 1135, 1000, 1200, mass),
			place(1085, 1052, 971, 1200, inside),
		},
	} {
		p := pictured(t, name, nil)
		if got := [3]balance.Place{p.Takeoff, p.Landing, p.NoFuel}; got != want {
			t.Errorf("%s: %+v, want %+v", name, got, want)
		}
	}
}

// Without a balance there is nothing to show, and the reason is told, but not
// where the pilot has nothing to do about it.
func TestPicturedMissing(t *testing.T) {
	t.Parallel()

	const always = "Balance not checked: "

	plane := func(change func(a *flightplan.Aircraft)) func(f *balance.Flight) {
		return func(f *balance.Flight) { change(f.Plane) }
	}
	homeless := func(names ...string) func(f *balance.Flight) {
		return func(f *balance.Flight) { f.Homeless, f.Unplaced = names, true }
	}

	for _, tc := range []struct {
		name   string
		change func(f *balance.Flight)
		want   string
	}{
		{"no envelope", plane(func(a *flightplan.Aircraft) { a.LimitsType = "" }), ""},
		{"no fuel planned", func(f *balance.Flight) { f.Fueled = false }, ""},
		{"nobody aboard", func(f *balance.Flight) { f.Piloted = false }, ""},
		{
			"an arm missing and nobody aboard",
			func(f *balance.Flight) { f.Piloted, f.Plane.EmptyArmMM = false, 0 }, "",
		},
		{
			"moments",
			plane(func(a *flightplan.Aircraft) { a.LimitsType = "MomentAndMass" }),
			always + "its limits aren't set by arm and weight in SkyDemon.",
		},
		{
			"two corners",
			plane(func(a *flightplan.Aircraft) { a.Limits = a.Limits[:2] }),
			always + "its limits in SkyDemon aren't complete.",
		},
		{
			"crossing",
			plane(func(a *flightplan.Aircraft) {
				a.Limits = balance.LimitsOf(t, "890,680,1200,1111,890,1111,1200,680")
			}),
			always + "the lines of its limits cross in SkyDemon.",
		},
		{
			"a maximum weight below all",
			plane(func(a *flightplan.Aircraft) { a.MaxKg = 600 }),
			always + "the maximum weight is below all of its limits in SkyDemon.",
		},
		{
			"no empty weight",
			plane(func(a *flightplan.Aircraft) { a.EmptyKg = 0 }),
			always + "SkyDemon has no empty weight for the aircraft.",
		},
		{
			"no arm when empty",
			plane(func(a *flightplan.Aircraft) { a.EmptyArmMM = 0 }),
			always + "no arm for the empty aircraft.",
		},
		{
			"fuel of no weight", func(f *balance.Flight) { f.KgPerSaved = 0 },
			always + "SkyDemon doesn't say what the fuel weighs.",
		},
		{
			"no arms",
			plane(func(a *flightplan.Aircraft) { a.ArmsMM = nil }),
			always + "no arm for Front Seats, Rear Seats, Baggage and Main Tanks.",
		},
		{
			"an arm of no name",
			func(f *balance.Flight) {
				f.Plane.Defaults = slices.Clone(f.Plane.Defaults)
				f.Plane.Defaults[0].Name, f.Plane.ArmsMM[0] = "", 0
			},
			always + "no arm for some places.",
		},
		{
			"a load without a place", homeless("Dog"),
			always + "nobody knows where Dog goes in this aircraft.",
		},
		{
			"many of them", homeless("A", "B", "C", "D", "E"),
			always + "nobody knows where A, B, C and 2 more go in this aircraft.",
		},
		{
			"SimBrief's", func(f *balance.Flight) { f.Placed = false },
			always + "SimBrief doesn't say where people and baggage are.",
		},
	} {
		f := caseOf(t, "heavy").Flight()
		f.Loads = append([]route.Load(nil), f.Loads...)
		tc.change(f)

		got := balance.Pictured(f, 41, "L")
		if got.Balance != nil || got.Missing != tc.want {
			t.Errorf("%s: %+v, %q, want %q", tc.name, got.Balance, got.Missing, tc.want)
		}
	}
}

// checkPicture fails for a picture whose parts don't fit each other.
func checkPicture(t *testing.T, name string, p *balance.Picture) {
	t.Helper()

	drawnAt := func(place balance.Place, drawn balance.ArmAndMass) bool {
		return math.Abs(float64(place.MM)-drawn[0]) < 0.56 &&
			math.Abs(float64(place.Kg)-drawn[1]) < 0.56
	}
	first, last := p.Way[0].At, p.Way[len(p.Way)-1].At

	for what, ok := range map[string]bool{
		"takeoff": drawnAt(p.Takeoff, first[0]) && p.Takeoff.Out == p.Way[0].Past,
		"landing": drawnAt(p.Landing, last[len(last)-1]) && drawnAt(p.Landing, p.Rest[0]) &&
			p.Landing.Out == p.Way[len(p.Way)-1].Past,
		"no fuel": drawnAt(p.NoFuel, p.Rest[len(p.Rest)-1]),
		"top": p.TopKg == slices.MaxFunc(p.Outline, func(a, b balance.ArmAndMass) int {
			return int(math.Copysign(1, a[1]-b[1]))
		})[1],
		"edge": !slices.ContainsFunc(p.Edge, func(c balance.ArmAndMass) bool {
			return !slices.Contains(p.Outline, c)
		}),
		"note": strings.Contains(p.Note, alwaysNote),
		"warn": (p.Warn != "") == (p.State == balance.Outside),
	} {
		if !ok {
			t.Errorf("%s: its %s: %+v", name, what, p)
		}
	}

	for i, part := range p.Way {
		if len(part.At) < 2 || i > 0 && (part.Past == p.Way[i-1].Past ||
			part.At[0] != p.Way[i-1].At[len(p.Way[i-1].At)-1]) {
			t.Errorf("%s: a way of %+v", name, p.Way)
		}
	}
}

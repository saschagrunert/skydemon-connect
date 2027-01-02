package webplan

import (
	"testing"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/flightplan"
)

// daylightOf is what is said of the light of the first flight of p, which
// leaves at off by its route, "" for nothing. It is one note at most, and
// nothing to check.
func daylightOf(t *testing.T, p *Planner, off time.Time, picks Picks) string {
	t.Helper()

	for _, r := range p.flights[0].Routes {
		r.Head.OffBlocks = new(off.UnixMilli())
	}

	return daylightIn(t, planOf(t, p, 0, picks).Notes)
}

func daylightIn(t *testing.T, notes []Note) string {
	t.Helper()

	text := ""

	for _, n := range notes {
		if n.Code != NoteDaylight {
			continue
		}

		if text != "" || n.Check {
			t.Errorf("%+v beside %q", n, text)
		}

		text = spaced(n.Text)
	}

	return text
}

// The example's flight takes 41 minutes from EDKB, where the sun sets at 19:48Z
// and rises at 03:18Z on that day, to EDFE, 19:38Z and 03:16Z.
func TestNoteOfDaylight(t *testing.T) {
	t.Parallel()

	p := openedPlanner(t, opening{Name: exampleFile})

	for _, tc := range []struct {
		off  time.Time
		want string
	}{
		{exampleAt(14, 0), ""},
		// At the sunset itself it isn't behind it.
		{exampleAt(18, 57), ""},
		{exampleAt(18, 58), "Lands 1 min after sunset at EDFE (19:38Z)."},
		// The civil twilight ends there at 20:22Z.
		{exampleAt(19, 41), "Lands 44 min after sunset at EDFE (19:38Z)."},
		{exampleAt(19, 42), "Lands 45 min after sunset at EDFE (19:38Z)." + nightPlan},
		{exampleAt(19, 48), "Lands 51 min after sunset at EDFE (19:38Z)." + nightPlan},
		{
			exampleAt(20, 0),
			"Takes off 12 min and lands 1 h 3 min after sunset (EDKB 19:48Z, EDFE 19:38Z)." +
				nightPlan,
		},
		{
			exampleAt(1, 30),
			"Takes off 1 h 48 min and lands 1 h 5 min before sunrise (EDKB 03:18Z, EDFE 03:16Z)." +
				nightPlan,
		},
		{exampleAt(3, 0), "Takes off 18 min before sunrise at EDKB (03:18Z)."},
		{exampleAt(3, 18), ""},
	} {
		if got := daylightOf(t, p, tc.off, Picks{}); got != tc.want {
			t.Errorf("at %v: %q", tc.off, got)
		}
	}

	// As long as it takes as picked.
	slow := Picks{Power: "55 %", Altitude: "8500"}
	if got := daylightOf(t, p, exampleAt(18, 57), slow); got == "" {
		t.Errorf("slower, %+v: nothing", *planOf(t, p, 0, slow).Flown.Minutes)
	}

	// Without a time, or for IFR, nothing is said.
	r := p.flights[0].Routes[0]
	for name, rules := range map[string]Rules{"IFR": RulesIFR, "mixed": RulesMixed} {
		r.Head.Rules = rules

		if got := daylightOf(t, p, exampleAt(20, 0), Picks{}); got != "" {
			t.Errorf("%s: %q", name, got)
		}
	}

	r.Head.Rules, r.Head.OffBlocks = RulesVFR, nil

	if got := daylightIn(t, planOf(t, p, 0, Picks{}).Notes); got != "" {
		t.Errorf("without a time: %q", got)
	}
}

// The rule asks for 30 minutes by day, and for 45 at night, which begins on the
// way here, and by IFR.
func TestRuleMin(t *testing.T) {
	t.Parallel()

	for name, tc := range map[string]struct {
		off    *int64
		rules  Rules
		want   int
		nearby int
	}{
		"by day":               {new(exampleAt(14, 0).UnixMilli()), RulesVFR, 30, 30},
		"in the twilight":      {new(exampleAt(19, 41).UnixMilli()), RulesVFR, 30, 45},
		"at night":             {new(exampleAt(19, 42).UnixMilli()), RulesVFR, 45, 45},
		"in the early morning": {new(exampleAt(2, 0).UnixMilli()), RulesVFR, 45, 45},
		"without a time":       {nil, RulesVFR, 30, 30},
		"by IFR":               {nil, RulesIFR, 45, 45},
		"by IFR in part":       {new(exampleAt(14, 0).UnixMilli()), RulesMixed, 45, 45},
	} {
		p := openedPlanner(t, opening{Name: exampleFile})

		f := p.flights[0]
		for _, r := range f.Routes {
			r.Head.OffBlocks, r.Head.Rules = tc.off, tc.rules
		}

		picked, err := p.pickOf(f.Head.ID, Picks{}, nil)
		if err != nil {
			t.Fatal(err)
		}

		s, err := sumsOf(picked)
		if err != nil {
			t.Fatal(err)
		}

		if got := s.ruleMin(); got != tc.want {
			t.Errorf("%s: %d", name, got)
		}

		// A landing on from there a few minutes later.
		if got := s.ruleMinAt(f.Routes[0].end(), 5); got != tc.nearby {
			t.Errorf("%s, nearby: %d", name, got)
		}
	}
}

// With a forecast its own departure counts, and its wind.
func TestNoteOfDaylightInWind(t *testing.T) {
	t.Parallel()

	for name, tc := range map[string]struct {
		deg  float64
		want string
	}{
		"behind":  {300, "Lands 26 min after sunset at EDFE (19:38Z)."},
		"against": {120, "Lands 45 min after sunset at EDFE (19:38Z)." + nightPlan},
	} {
		p := openedPlanner(t, opening{Name: exampleFile})
		air := airIn(t, p, exampleAt(19, 30), exampleAt(10, 42),
			func(_, _, _ float64, _ time.Time) (float64, float64) { return tc.deg, 25 })

		got, err := p.plan(FlightArg{Flight: p.flights[0].Head.ID, Air: &air})
		if err != nil {
			t.Fatal(err)
		}

		if text := daylightIn(t, got.Notes); text != tc.want {
			t.Errorf("%s: %q", name, text)
		}
	}
}

// A SimBrief plan has the time off blocks: a landing is at least so long after
// the sunset, and nobody knows of one shortly before it, or before the sunrise.
func TestNoteOfDaylightSimBrief(t *testing.T) {
	t.Parallel()

	p := New("test")
	exampleOpen(t, p, exampleDA40)
	openAnswer(t, p)

	if r := p.flights[0].Routes[0]; r.Head.Rules != RulesVFR || r.Head.Source != SourceSimBrief {
		t.Fatalf("%+v", r.Head)
	}

	for _, tc := range []struct {
		off  time.Time
		want string
	}{
		{exampleAt(18, 50), ""},
		// Half an hour of taxiing may put the landing at night, from 20:22Z.
		{exampleAt(19, 10), "Lands at least 13 min after sunset at EDFE (19:38Z)."},
		{exampleAt(19, 30), "Lands at least 33 min after sunset at EDFE (19:38Z)." + nightPlan},
		{
			exampleAt(20, 0),
			"Off blocks 12 min and lands at least 1 h 3 min after sunset" +
				" (EDKB 19:48Z, EDFE 19:38Z)." + nightPlan,
		},
		{exampleAt(2, 20), "Off blocks 58 min before sunrise at EDKB (03:18Z)." + nightPlan},
	} {
		if got := daylightOf(t, p, tc.off, Picks{}); got != tc.want {
			t.Errorf("at %v: %q", tc.off, got)
		}
	}

	p = New("test")
	exampleOpen(t, p, exampleDA40)
	openAnswer(t, p, `"flight_rules": "V"`, `"flight_rules": "I"`)

	if got := daylightOf(t, p, exampleAt(20, 0), Picks{}); got != "" ||
		p.flights[0].Routes[0].Head.Rules != RulesIFR {
		t.Errorf("for IFR: %q", got)
	}
}

// Of nights without a sunset or a sunrise only that is told which there is,
// and two times are told together only of one night.
func TestDarkAt(t *testing.T) {
	t.Parallel()

	pole := &flightplan.Point{Lat: 78.22, Lon: 15.65}
	day := func(month time.Month, day int) time.Time {
		return time.Date(2026, month, day, 11, 30, 0, 0, time.UTC)
	}

	for _, tc := range []struct {
		at          time.Time
		text, later string
	}{
		{day(time.June, 21), "", ""},
		{day(time.December, 21), "in the polar night at ENSB", "in the polar night at ENSB"},
	} {
		one := darkAt(pole, "ENSB", tc.at)
		if (one == nil) != (tc.text == "") {
			t.Fatalf("%v: %+v", tc.at, one)
		}

		if one != nil && (one.text("") != tc.text || one.orLater().text("at least ") != tc.later) {
			t.Errorf("%v: %q, later %q", tc.at, one.text(""), one.orLater().text("at least "))
		}
	}

	field := &flightplan.Point{Lat: 50, Lon: 8}
	early, late := darkAt(field, "A", exampleAt(3, 0)), darkAt(field, "B", exampleAt(22, 0))

	if side, ok := nearerSide(early, late); ok {
		t.Errorf("before one night and after another: %s", side)
	}

	if early.orLater() != nil {
		t.Error("a landing before the sunrise that may be later")
	}
}

// Far enough north all of a short night may be on the way, with the takeoff and
// the landing in the twilight.
func TestNightBetween(t *testing.T) {
	t.Parallel()

	// Stockholm and Turku.
	from := &flightplan.Point{Lat: 59.4, Lon: 17.9}
	last := &flightplan.Point{Lat: 60.5, Lon: 22.3}

	for _, tc := range []struct {
		off, long int
		want      bool
	}{
		{21, 0, false},
		{21, 180, true},
		{23, 0, true},
		{24, 0, false},
		{24, 180, false},
	} {
		off := exampleAt(tc.off, 0)
		if got := nightBetween(from, last, off, exampleAt(tc.off, tc.long)); got != tc.want {
			t.Errorf("%d min from %v: %v", tc.long, off, got)
		}
	}

	if lands := exampleAt(24, 0); nightBetween(last, last, lands, lands) {
		t.Error("the landing is at night, too")
	}
}

// The way back within a night begins and ends at the same airfield as the one
// there: when that has its sunset stands there once.
func TestNoteOfRoundFlight(t *testing.T) {
	t.Parallel()

	p := openedPlanner(t, opening{Name: exampleFile})
	f := p.flights[0]
	points := f.Routes[0].Route.Points
	points[len(points)-1] = points[0]
	f.Head.To = f.Head.From

	const want = "Takes off 12 min and lands 53 min after sunset (EDKB 19:48Z)." + nightPlan
	if got := daylightOf(t, p, exampleAt(20, 0), Picks{}); got != want {
		t.Errorf("%q", got)
	}
}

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
		{exampleAt(19, 48), "Lands 51 min after sunset at EDFE (19:38Z)."},
		{
			exampleAt(20, 0),
			"Takes off 12 min and lands 1 h 3 min after sunset (EDKB 19:48Z, EDFE 19:38Z).",
		},
		{
			exampleAt(1, 30),
			"Takes off 1 h 48 min and lands 1 h 5 min before sunrise (EDKB 03:18Z, EDFE 03:16Z).",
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

// With a forecast its own departure counts, and its wind.
func TestNoteOfDaylightInWind(t *testing.T) {
	t.Parallel()

	for name, tc := range map[string]struct {
		deg  float64
		want string
	}{
		"behind":  {300, "Lands 26 min after sunset at EDFE (19:38Z)."},
		"against": {120, "Lands 45 min after sunset at EDFE (19:38Z)."},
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
		{exampleAt(19, 30), "Lands at least 33 min after sunset at EDFE (19:38Z)."},
		{
			exampleAt(20, 0),
			"Off blocks 12 min and lands at least 1 h 3 min after sunset" +
				" (EDKB 19:48Z, EDFE 19:38Z).",
		},
		{exampleAt(2, 20), "Off blocks 58 min before sunrise at EDKB (03:18Z)."},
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

// The way back within a night begins and ends at the same airfield as the one
// there: when that has its sunset stands there once.
func TestNoteOfRoundFlight(t *testing.T) {
	t.Parallel()

	p := openedPlanner(t, opening{Name: exampleFile})
	f := p.flights[0]
	points := f.Routes[0].Route.Points
	points[len(points)-1] = points[0]
	f.Head.To = f.Head.From

	const want = "Takes off 12 min and lands 53 min after sunset (EDKB 19:48Z)."
	if got := daylightOf(t, p, exampleAt(20, 0), Picks{}); got != want {
		t.Errorf("%q", got)
	}
}

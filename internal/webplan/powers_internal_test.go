package webplan

import (
	"fmt"
	"strings"
	"testing"
)

// powerOf is what mine takes for a power picked last for an aircraft.
func powerOf(name, registration, power string) string {
	return fmt.Sprintf(`{"distances":[],"runways":[],"rates":[],"prices":[],"powers":[`+
		`{"name":%q,"registration":%q,"power":%q}]}`, name, registration, power)
}

// takes has p know the pilot's own.
func takes(t *testing.T, p *Planner, mine string) {
	t.Helper()

	if got := problemOfCall(t, p, "mine", mine); got != nil {
		t.Fatalf("%s: %+v", mine, got)
	}
}

// powerSaid is the power a SimBrief plan is planned with, and the code and the
// text of its note.
func powerSaid(t *testing.T, f *opened) string {
	t.Helper()

	if len(f.Routes) != 1 {
		t.Fatalf("%d routes", len(f.Routes))
	}

	out := []string{f.Routes[0].Route.CruiseProfile}

	for _, one := range f.Routes[0].Notes {
		if one.Of == QuestionPower {
			out = append(out, string(one.Code), one.Text)
		}
	}

	return strings.Join(out, " | ")
}

const (
	closestPower = "65 % | cruise | Cruise profile: 65 %, 115 kt at 4,500 ft, " +
		"closest to SimBrief's 120 kt and 17.9 L/h."
	pickedPower = "75 % | power | Cruise profile: 75 %, 123 kt at 4,500 ft, " +
		"as you picked last for Diamond DA40D (D-EXXX)."
)

// The power picked last for an aircraft counts first for a SimBrief plan with
// just that one, as long as it has a profile of the name.
func TestPowerPickedLast(t *testing.T) {
	t.Parallel()

	for name, tc := range map[string]struct {
		mine string
		with []string
		want string
	}{
		"none":                {powerOf("", "", "75 %"), nil, closestPower},
		"its own":             {powerOf("Diamond DA40D", "d-exxx", "75 %"), nil, pickedPower},
		"another of the type": {powerOf("Diamond DA40D", "D-EXXA", "75 %"), nil, closestPower},
		"another name":        {powerOf("DA40", "D-EXXX", "75 %"), nil, closestPower},
		"no such profile":     {powerOf("Diamond DA40D", "D-EXXX", "75 % (25/2500)"), nil, closestPower},
		"the closest anyway": {
			powerOf("Diamond DA40D", "D-EXXX", "65 %"), nil,
			"65 % | cruise | Cruise profile: 65 %, 115 kt at 4,500 ft, " +
				"as you picked last for Diamond DA40D (D-EXXX).",
		},
		"without SimBrief's airspeed": {
			powerOf("Diamond DA40D", "D-EXXX", "75 %"),
			[]string{`"120"`, "{}"},
			pickedPower,
		},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			p := New("test")
			exampleOpen(t, p, exampleDA40)
			takes(t, p, tc.mine)

			if got := powerSaid(t, openAnswer(t, p, tc.with...)); got != tc.want {
				t.Errorf("%s\nwant\n%s", got, tc.want)
			}
		})
	}
}

// What is picked later counts for the plans opened after it, not for those
// open, nor for SkyDemon's routes, and at once where the aircraft is compared.
func TestPowerPickedLater(t *testing.T) {
	t.Parallel()

	p := openedPlanner(t, opening{Name: exampleFile, With: nil})
	own := p.files[0]
	before := own.Routes[0].Route.CruiseProfile
	plan := openAnswer(t, p)

	id := craftNamed(t, p, "D-EXXX").Head.ID
	compares := func(want string) {
		t.Helper()

		got, err := p.aircraft(&AircraftPageArg{Aircraft: id})
		if err != nil {
			t.Fatal(err)
		}

		if text := fmt.Sprint(
			*got.Performance.PlannedPower,
			" ",
			got.Performance.PowerOf,
		); text != want ||
			!strings.Contains(rowsText(got.Rows), "at "+want[:4]) {
			t.Errorf("%s, want %s:\n%s", text, want, rowsText(got.Rows))
		}
	}

	compares("65 % simbrief")
	takes(t, p, powerOf("Diamond DA40D", "D-EXXX", "75 %"))
	compares("75 % last")

	next := openAnswer(t, p, "1781958600", "1781958700")

	for _, tc := range []struct{ got, want string }{
		{powerSaid(t, plan), closestPower},
		{powerSaid(t, next), pickedPower},
		{own.Routes[0].Route.CruiseProfile, before},
	} {
		if tc.got != tc.want {
			t.Errorf("%s\nwant\n%s", tc.got, tc.want)
		}
	}
}

// An airspeed about SimBrief's doesn't count as different, what the pilot can
// set there does. For a burn see TestAircraftPage.
func TestAircraftAboutTheSame(t *testing.T) {
	t.Parallel()

	for name, tc := range map[string]struct {
		kt, burn string
		want     []string
	}{
		// SkyDemon has 114.5 kt and 14 kg/h, 16.7 L/h.
		"about": {"118", "14.4", []string{
			"about | cruise@4500 | 115 kt, true, at 65 % | 118 kt, true | 3 | ",
			// Within what SimBrief rounds.
			"same | burn@4500 | 16.7 L/h, 4.4 USG/h | 17.1 L/h, 4.5 USG/h | 0.4 | ",
		}},
		"the same": {"115", "14", []string{
			"same | cruise@4500 | 115 kt, true, at 65 % | 115 kt, true | 0 | ",
			"same | burn@4500 | 16.7 L/h, 4.4 USG/h | 16.7 L/h, 4.4 USG/h | 0 | ",
		}},
		"more": {"119", "14.6", []string{
			"different | cruise@4500 | 115 kt, true, at 65 % | 119 kt, true | 4 | " +
				"SimBrief's DA40 is faster",
			"different | burn@4500 | 16.7 L/h, 4.4 USG/h | 17.4 L/h, 4.6 USG/h | 0.7 | " +
				"SimBrief's DA40 burns more",
		}},
	} {
		p := New("test")
		exampleOpen(t, p, exampleDA40)

		f := openAnswer(t, p, `"120"`, `"`+tc.kt+`"`)

		_, err := fmt.Sscan(tc.burn, &f.SimBrief.BurnKg)
		if err != nil {
			t.Fatal(err)
		}

		// Within 3 %, but its field takes what SkyDemon has.
		f.SimBrief.MaxTakeoffKg = 1160

		got, err := p.aircraft(&AircraftPageArg{Aircraft: craftNamed(t, p, "D-EXXX").Head.ID})
		if err != nil {
			t.Fatal(err)
		}

		rows := rowsText(got.Rows)
		for _, want := range append(tc.want, "different | maximum-weight | 1150 kg | 1160 kg | 10 | ") {
			if !strings.Contains(rows, want+"\n") {
				t.Errorf("%s: no %s in\n%s", name, want, rows)
			}
		}
	}
}

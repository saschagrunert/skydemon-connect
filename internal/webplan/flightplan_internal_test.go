package webplan

import (
	"fmt"
	"net/url"
	"os"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/route"
	"github.com/saschagrunert/skydemon-connect/internal/simbrief"
)

// askPlan is the flight plan of p's flight at index as picked, in air.
func askPlan(p *Planner, index int, picks Picks, air *Air) (FlightPlan, error) {
	return p.flightPlan(SimBriefLinkArg{
		Flight: p.flights[index].Head.ID, Picks: picks, Air: air, Now: exampleNow().UnixMilli(),
	})
}

// testForm checks the fields of VATSIM's form in got's link.
func testForm(t *testing.T, got *FlightPlan, want map[string]string) {
	t.Helper()

	if got.VATSIM == nil {
		t.Fatal("no link")
	}

	link, err := url.Parse(*got.VATSIM)
	if err != nil || link.Scheme != "https" || link.Host != "my.vatsim.net" {
		t.Fatalf("%s, %v", *got.VATSIM, err)
	}

	for name, value := range want {
		if have := link.Query().Get(name); have != value {
			t.Errorf("%s is %q, want %q", name, have, value)
		}
	}
}

// The message and VATSIM's form have the flight as picked, with the time the
// page shows, and tell what isn't known.
func TestFlightPlan(t *testing.T) {
	t.Parallel()

	const (
		there = "DCT 5042N00719E DCT 5027N00748E DCT 5003N00833E"
		back  = "DCT 5003N00833E DCT 5027N00748E DCT 5042N00719E"
	)

	for _, tc := range []struct {
		why   string
		open  func(p *Planner)
		picks func(p *Planner) Picks
		// flight is which of p's.
		flight  int
		message string
		form    map[string]string
		// endurance and aboard, 0 for none.
		endurance, aboard int
	}{
		{
			why: "as planned",
			message: "(FPL-DEXXX-VG\n-DA40/L-SDGLOVY/S\n-EDKB1400\n-N0115VFR " + there +
				"\n-EDFE0041\n-DOF/260620 REG/DEXXX)",
			form:      map[string]string{"altitude": "4500", "speed": "115", "aircraft": "DA40", "route": there},
			endurance: 216, aboard: 2,
		},
		{
			why: "picked otherwise",
			picks: func(p *Planner) Picks {
				return Picks{Altitude: "6500", Aircraft: craftNamed(t, p, "D-EYYY").Head.ID}
			},
			message: "(FPL-DEYYY-VG\n-C172/L-SDGLOVY/S\n-EDKB1400\n-N0112VFR " + there +
				"\n-EDFE0042\n-DOF/260620 REG/DEYYY)",
			form:      map[string]string{"altitude": "6500", "aircraft": "C172"},
			endurance: 217, aboard: 2,
		},
		{
			why:    "a way back",
			open:   func(p *Planner) { addBack(t, p, 0, Picks{}) },
			flight: 1,
			message: "(FPL-DEXXX-VG\n-DA40/L-SDGLOVY/S\n-EDFE1515\n-N0115VFR " + back +
				"\n-EDKB0041\n-DOF/260620 REG/DEXXX)",
			form:      map[string]string{"altitude": "4500", "route": back},
			endurance: 216, aboard: 2,
		},
		{
			// Its radio aid by the code it names it by.
			why:    "a SimBrief plan",
			open:   func(p *Planner) { openAnswer(t, p) },
			flight: 1,
			message: "(FPL-DEXXX-VG\n-DA40/L-SDGLOVY/S\n-EDKB1400\n-N0115VFR DCT SGB" +
				"\n-EDFE0041 EDFM\n-DOF/260620 REG/DEXXX)",
			form:      map[string]string{"alternate": "EDFM"},
			endurance: 228, aboard: 2,
		},
	} {
		t.Run(tc.why, func(t *testing.T) {
			t.Parallel()

			p := openedPlanner(t, opening{Name: exampleFile}, opening{Name: exampleC172})
			if tc.open != nil {
				tc.open(p)
			}

			picks := Picks{}
			if tc.picks != nil {
				picks = tc.picks(p)
			}

			got, err := askPlan(p, tc.flight, picks, nil)
			if err != nil {
				t.Fatal(err)
			}

			if got.Message != tc.message || len(got.Missing) > 0 || got.WithoutAlternate {
				t.Errorf("%s\nmissing %q", got.Message, got.Missing)
			}

			if orZero(got.EnduranceMin) != tc.endurance || orZero(got.Aboard) != tc.aboard {
				t.Errorf("%d min, %d aboard", orZero(got.EnduranceMin), orZero(got.Aboard))
			}

			testForm(t, &got, tc.form)
		})
	}
}

// orZero is what n points to, 0 for nil.
func orZero(n *int) int {
	if n == nil {
		return 0
	}

	return *n
}

// With a forecast the flight leaves when that is for, also days ahead, with
// its date, and takes as long as the page shows in its wind.
func TestFlightPlanInWind(t *testing.T) {
	t.Parallel()

	p := openedPlanner(t, opening{Name: exampleFile})
	off := exampleAt(14, 0).AddDate(0, 0, 2)
	air := airIn(t, p, off, exampleAt(10, 42), fresh)

	got, err := askPlan(p, 0, Picks{}, &air)
	if err != nil {
		t.Fatal(err)
	}

	plan, err := p.plan(FlightArg{
		Flight: p.flights[0].Head.ID, Air: &air, Now: exampleNow().UnixMilli(),
	})
	if err != nil {
		t.Fatal(err)
	}

	eet := time.Duration(orZero(plan.Flown.Minutes)) * time.Minute
	want := "-EDFE" + time.Time{}.Add(eet).Format("1504") + "\n"

	if got.Departure != off.UnixMilli() || !strings.Contains(got.Message, "-EDKB1400\n") ||
		!strings.Contains(got.Message, "DOF/260622") || !strings.Contains(got.Message, want) ||
		plan.Still == nil {
		t.Errorf("%d, want %s in\n%s", got.Departure, want, got.Message)
	}
}

// Without a registration of at most seven characters there is no callsign,
// and so no flight plan.
func TestFlightPlanNoCallsign(t *testing.T) {
	t.Parallel()

	for _, registration := range []string{"", "D-EABCDEF"} {
		p := openedPlanner(t, opening{Name: exampleFile, With: []string{"D-EXXX", registration}})

		_, err := askPlan(p, 0, Picks{}, nil)

		if err == nil || problemOf(err).Code != ProblemNoCallsign {
			t.Errorf("%q: %v", registration, err)
		}
	}
}

// A route without its aircraft has placeholders in the message, which are
// told, and nothing that is only known of one.
func TestFlightPlanWithoutAircraft(t *testing.T) {
	t.Parallel()

	const text = `<DivelementsFlightPlanner><AircraftReference Name="Glider" Registration="D-EYYY" />` +
		`<PrimaryRoute Start="N505157.30 E0070833.90" Level="3000" CruiseProfile="Best">` +
		`<RhumbLineRoute To="N504921.60 E0063811.50" /></PrimaryRoute></DivelementsFlightPlanner>`

	p := New("test")
	testOpen(t, p, "local.flightplan", []byte(text))

	got, err := askPlan(p, 0, Picks{}, nil)
	if err != nil {
		t.Fatal(err)
	}

	want := []string{
		"aircraft type (ZZZZ)", "wake category (L)", "equipment (N)", "speed (N0000)",
		"flight time (0000)",
	}
	if !slices.Equal(got.Missing, want) || got.EnduranceMin != nil || got.Aboard != nil ||
		got.VATSIM == nil {
		t.Errorf("%+v", got)
	}
}

// A route SkyDemon has as VFR and IFR is IFR in the message, which is told:
// whether it is Y or Z, the route doesn't say.
func TestFlightPlanMixedRules(t *testing.T) {
	t.Parallel()

	for rules, want := range map[string][]string{
		"Mixed": {"flight rules Y or Z (I)"},
		"Vfr":   nil,
		"Ifr":   nil,
	} {
		p := openedPlanner(t, opening{
			Name: exampleFile, With: []string{`Rules="Vfr"`, `Rules="` + rules + `"`},
		})

		got, err := askPlan(p, 0, Picks{}, nil)
		if err != nil {
			t.Fatal(err)
		}

		if isVFR := strings.Contains(got.Message, "(FPL-DEXXX-VG\n"); isVFR != (rules == "Vfr") ||
			!slices.Equal(got.Missing, want) {
			t.Errorf("%s: missing %q, want %q, in\n%s", rules, got.Missing, want, got.Message)
		}
	}
}

// An IFR SimBrief plan lacks no flight rules, wherever its route comes from:
// the page and the app's import write it as VFR and IFR for SkyDemon, as a
// link, as a way back, as the file saved for SkyDemon, and as the one in its
// folder.
func TestFlightPlanRulesOfSimBrief(t *testing.T) {
	t.Parallel()

	ofp, err := os.ReadFile("../simbrief/testdata/ofp-ifr.json")
	if err != nil {
		t.Fatal(err)
	}

	p := openedPlanner(t, opening{Name: exampleC172})

	_, err = p.simbriefAnswer(SimBriefAnswerArg{Status: http200}, ofp)
	if err != nil {
		t.Fatal(err)
	}

	picks := Picks{Aircraft: craftNamed(t, p, "D-EYYY").Head.ID}
	_, there := sendFlight(t, p, 0, picks)
	back := addBack(t, p, 0, picks)

	saved, data, err := p.skydemon(FlightArg{Flight: p.flights[0].Head.ID, Picks: picks})
	if err != nil {
		t.Fatal(err)
	}

	taken := New("test")
	testOpen(t, taken, saved.Name, data)

	imported := openedPlanner(t, opening{Name: exampleC172})
	testOpen(t, imported, simbrief.FileName,
		simbrief.FlightPlan(p.flights[0].Routes[0].File.SimBrief, craftNamed(t, p, "D-EYYY").Plane))

	for _, tc := range []struct {
		why   string
		p     *Planner
		index int
		picks Picks
		// mixed is whether its file has it as VFR and IFR.
		mixed bool
	}{
		{"the plan", p, 0, picks, false},
		{"as a link", there, 0, Picks{}, true},
		{"its way back", p, slices.Index(p.flights, back), picks, true},
		{"saved for SkyDemon", taken, 0, Picks{}, true},
		{"the app's import", imported, 0, picks, true},
	} {
		got, err := askPlan(tc.p, tc.index, tc.picks, nil)
		if err != nil {
			t.Fatalf("%s: %v", tc.why, err)
		}

		r := tc.p.flights[tc.index].Routes[0]
		if isMixed := r.Head.Rules == RulesMixed; isMixed != tc.mixed {
			t.Errorf("%s: rules %s in %s", tc.why, r.Head.Rules, r.File.Head.Name)
		}

		if !strings.HasPrefix(got.Message, "(FPL-DEYYY-IG\n") || len(got.Missing) > 0 {
			t.Errorf("%s: missing %q in\n%s", tc.why, got.Missing, got.Message)
		}
	}
}

// The pilot's own route of both rules still lacks them at whoever gets it as a
// link, and as a way back.
func TestFlightPlanMixedRulesSent(t *testing.T) {
	t.Parallel()

	p := openedPlanner(t, opening{
		Name: exampleFile, With: []string{`Rules="Vfr"`, `Rules="Mixed"`},
	})

	_, there := sendFlight(t, p, 0, Picks{})
	back := addBack(t, p, 0, Picks{})

	for _, tc := range []struct {
		why   string
		p     *Planner
		index int
	}{
		{"as a link", there, 0},
		{"its way back", p, slices.Index(p.flights, back)},
	} {
		got, err := askPlan(tc.p, tc.index, Picks{}, nil)
		if err != nil {
			t.Fatalf("%s: %v", tc.why, err)
		}

		if want := []string{rulesNotTold}; !slices.Equal(got.Missing, want) {
			t.Errorf("%s: missing %q, want %q", tc.why, got.Missing, want)
		}
	}
}

// The numbers of reporting points for VFR, which SimBrief knows, are no codes
// of a flight plan.
func TestPlanCodes(t *testing.T) {
	t.Parallel()

	p := namedPlanner(t, true, planOver(over('C', 0, "VP205", route.TypeUnknown)), nil)

	r := p.files[0].Routes[0]
	if got := strings.Join(p.planCodes(r, r.Route), " "); got != "EDAA      EDBB" {
		t.Errorf("%q, SimBrief's %q", got, codesText(p))
	}
}

// A route too long for VATSIM's form goes without its alternate first, which
// is told, and then the message alone is left.
func TestFlightPlanLong(t *testing.T) {
	t.Parallel()

	const alternate = `<Alternate To="N505157.30 E0070833.90" />`

	var steps []string

	for points := 90; points < 130; points++ {
		var legs strings.Builder
		for i := range points {
			fmt.Fprintf(&legs, `<RhumbLineRoute To="N50%02d00.00 E008%02d00.00" />`, i%60, i/60)
		}

		p := New("test")
		testOpen(t, p, "long.flightplan", []byte(
			`<DivelementsFlightPlanner><AircraftReference Name="Glider" Registration="D-EYYY" />`+
				`<PrimaryRoute Start="N490000.00 E0070000.00" Level="3000">`+legs.String()+alternate+
				`</PrimaryRoute></DivelementsFlightPlanner>`))

		got, err := askPlan(p, 0, Picks{}, nil)
		if err != nil {
			t.Fatal(err)
		}

		if !strings.Contains(got.Message, "ALTN/5052N00709E") {
			t.Fatalf("no alternate in %s", got.Message)
		}

		step := "whole"

		switch {
		case got.VATSIM == nil && !got.WithoutAlternate:
			step = "none"
		case got.WithoutAlternate:
			step = "without alternate"

			if strings.Contains(*got.VATSIM, "ALTN") {
				t.Error(*got.VATSIM)
			}
		}

		if len(steps) == 0 || steps[len(steps)-1] != step {
			steps = append(steps, step)
		}
	}

	if want := []string{"whole", "without alternate", "none"}; !slices.Equal(steps, want) {
		t.Errorf("%q, want %q", steps, want)
	}
}

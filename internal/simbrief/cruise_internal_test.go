package simbrief

import (
	"bytes"
	"testing"
	"testing/fstest"

	"github.com/saschagrunert/skydemon-connect/internal/flightplan"
	"github.com/saschagrunert/skydemon-connect/internal/route"
)

// testProfile is a true cruise profile of the name, kt2000 at 2000 ft and
// kt6000 at 6000 ft.
func testProfile(name string, kt2000, kt6000 float64) flightplan.CruiseProfile {
	return flightplan.CruiseProfile{
		Name: name, TrueAirspeed: true,
		Entries: []route.CruiseEntry{{LevelFt: 2000, Kt: kt2000}, {LevelFt: 6000, Kt: kt6000}},
	}
}

// testProfiles are three true profiles, in SkyDemon's names.
func testProfiles() []flightplan.CruiseProfile {
	return []flightplan.CruiseProfile{
		testProfile("55 % (21/2100)", 110, 118),
		testProfile("65 % (23/2300)", 120, 130),
		testProfile("75 % (25/2500)", 130, 142),
	}
}

// The profile picked is the one whose true airspeed at the route's level,
// between its entries, or the nearest one's outside them, is closest to
// SimBrief's; an indicated one is made true by 2 % per 1000 ft; of two as
// close the first. Without SimBrief's airspeed, or a profile of one, none
// is, as before.
func TestPickCruise(t *testing.T) {
	t.Parallel()

	indicated := flightplan.CruiseProfile{
		Name: "IAS 100", Entries: []route.CruiseEntry{{LevelFt: 0, Kt: 100}},
	}
	still := flightplan.CruiseProfile{
		Name: "Stopped", TrueAirspeed: true, Entries: []route.CruiseEntry{{LevelFt: 0}},
	}
	nameless := testProfile("", 125, 125)

	for _, tc := range []struct {
		name     string
		profiles []flightplan.CruiseProfile
		levelFt  int
		fl       bool
		kt       float64
		want     string
		told     string
	}{
		{
			"at an entry", testProfiles(), 6000, false, 131, "65 % (23/2300)",
			"Cruise profile: 65 % (23/2300), 130 kt at 6,000 ft against SimBrief's 131 kt.",
		},
		// At 3000 ft 112, 122.5 and 133 kt: 65 % is closest to 126 kt,
		// though 75 % at 2000 ft; at 5000 ft 116, 127.5 and 139 kt: 75 %
		// is closest to 134 kt, though 65 % at 6000 ft.
		{
			"between entries", testProfiles(), 3000, false, 126, "65 % (23/2300)",
			"Cruise profile: 65 % (23/2300), 123 kt at 3,000 ft against SimBrief's 126 kt.",
		},
		{
			"between entries, higher", testProfiles(), 5000, false, 134, "75 % (25/2500)",
			"Cruise profile: 75 % (25/2500), 139 kt at 5,000 ft against SimBrief's 134 kt.",
		},
		{
			"below the entries", testProfiles(), 1000, false, 112, "55 % (21/2100)",
			"Cruise profile: 55 % (21/2100), 110 kt at 1,000 ft against SimBrief's 112 kt.",
		},
		{
			"above the entries", testProfiles(), 9500, true, 140, "75 % (25/2500)",
			"Cruise profile: 75 % (25/2500), 142 kt at FL95 against SimBrief's 140 kt.",
		},
		// 100 KIAS at 5000 ft are 110 KTAS, closer to 109 kt than 105.
		{
			"indicated",
			[]flightplan.CruiseProfile{testProfile("TAS 105", 105, 105), indicated},
			5000, false, 109, "IAS 100",
			"Cruise profile: IAS 100, 110 kt at 5,000 ft against SimBrief's 109 kt.",
		},
		{
			"tie",
			[]flightplan.CruiseProfile{
				testProfile("Slow", 100, 100), testProfile("Fast", 110, 110),
			},
			4000, false, 105, "Slow",
			"Cruise profile: Slow, 100 kt at 4,000 ft against SimBrief's 105 kt.",
		},
		{
			"same airspeed",
			[]flightplan.CruiseProfile{
				testProfile("First", 120, 120), testProfile("Second", 120, 120),
			},
			4000, false, 118, "First",
			"Cruise profile: First, 120 kt at 4,000 ft against SimBrief's 118 kt.",
		},
		// One without an airspeed, or a name, is none.
		{
			"no airspeed or name",
			[]flightplan.CruiseProfile{still, nameless, indicated},
			0, false, 125, "IAS 100",
			"Cruise profile: IAS 100, 100 kt at 0 ft against SimBrief's 125 kt.",
		},
		// Of a name twice, the first, as a route of it is planned with.
		{
			"name twice",
			[]flightplan.CruiseProfile{
				testProfile("Eco", 100, 100), testProfile("Eco", 120, 120),
				testProfile("Fast", 130, 130),
			},
			4000, false, 121, "Fast",
			"Cruise profile: Fast, 130 kt at 4,000 ft against SimBrief's 121 kt.",
		},
		{
			"name twice, the first of no airspeed",
			[]flightplan.CruiseProfile{
				{Name: "Eco", TrueAirspeed: true, Entries: []route.CruiseEntry{{}}},
				testProfile("Eco", 120, 120), testProfile("Fast", 130, 130),
			},
			4000, false, 121, "Fast",
			"Cruise profile: Fast, 130 kt at 4,000 ft against SimBrief's 121 kt.",
		},
		{"none of an airspeed", []flightplan.CruiseProfile{still}, 4000, false, 120, "", ""},
		{"no profiles", nil, 4000, false, 120, "", ""},
		// Without SimBrief's, the note only where there were two to pick
		// from, of a name and an airspeed.
		{
			"no SimBrief airspeed", testProfiles(), 4000, false, 0, "",
			"SimBrief's plan gives no cruise airspeed, so the route names no cruise profile: " +
				"SkyDemonConnect takes the aircraft's first.",
		},
		{
			"no SimBrief airspeed, two",
			[]flightplan.CruiseProfile{still, nameless, indicated, indicated},
			4000, false, 0, "",
			"SimBrief's plan gives no cruise airspeed, so the route names no cruise profile: " +
				"SkyDemonConnect takes the aircraft's first.",
		},
		{
			"no SimBrief airspeed, one",
			[]flightplan.CruiseProfile{still, nameless, indicated},
			4000, false, 0, "", "",
		},
		{"no SimBrief airspeed, none", []flightplan.CruiseProfile{still}, 4000, false, 0, "", ""},
	} {
		p := &Plan{LevelFt: tc.levelFt, FlightLevel: tc.fl, CruiseKt: tc.kt}
		// One picked before is replaced.
		p.Cruise.Profile = "old"

		told := PickCruise(p, &flightplan.Aircraft{Cruise: tc.profiles})
		if p.Cruise.Profile != tc.want || told != tc.told {
			t.Errorf("%s: %+v, %q", tc.name, p.Cruise, told)
		}
	}
}

// The alternate is flown at the route's profile, at its own level, a
// flight level or not, rather than at the one closest to SimBrief's
// airspeed there, of more power; only where the route's has no airspeed
// there, at the closest. None without the plan's, as before.
func TestPickCruiseAlternate(t *testing.T) {
	t.Parallel()

	a := &flightplan.Aircraft{Cruise: testProfiles()}
	p := &Plan{LevelFt: 6000, CruiseKt: 120, Alternate: &Alternate{LevelFt: 2000}}

	// At 2000 ft 65 % would be closest, 120 kt.
	told := PickCruise(p, a)
	if p.Cruise.Profile != "55 % (21/2100)" || p.Alternate.Cruise != (Cruise{
		Profile: "55 % (21/2100)", Kt: 110, LevelFt: 2000,
	}) || told != "Cruise profile: 55 % (21/2100), 118 kt at 6,000 ft against SimBrief's 120 kt." {
		t.Errorf("%+v, %+v, %q", p.Cruise, p.Alternate.Cruise, told)
	}

	// At a flight level, below the route's in feet.
	p.Alternate = &Alternate{LevelFt: 5500, FlightLevel: true}
	PickCruise(p, a)

	if p.Alternate.Cruise.String() != "55 % (21/2100), 117 kt at FL55" {
		t.Errorf("at a flight level: %+v", p.Alternate.Cruise)
	}

	// The route's profile of no airspeed at the alternate's level: the
	// closest there, the first of its name.
	high := flightplan.CruiseProfile{
		Name: "High", TrueAirspeed: true,
		Entries: []route.CruiseEntry{{LevelFt: 4000}, {LevelFt: 8000, Kt: 120}},
	}
	b := &flightplan.Aircraft{Cruise: []flightplan.CruiseProfile{
		high, testProfile("Low", 100, 100), testProfile("Low", 115, 115),
		testProfile("Lower", 90, 90),
	}}

	for _, atFL := range []bool{false, true} {
		p.LevelFt, p.FlightLevel = 8000, false
		p.Alternate = &Alternate{LevelFt: 4000, FlightLevel: atFL}
		PickCruise(p, b)

		if p.Cruise.Profile != "High" || p.Alternate.Cruise != (Cruise{
			Profile: "Low", Kt: 100, LevelFt: 4000, FlightLevel: atFL,
		}) {
			t.Errorf("no airspeed there, flight level %v: %+v, %+v", atFL, p.Cruise,
				p.Alternate.Cruise)
		}
	}

	p.CruiseKt = 0
	PickCruise(p, a)

	if p.Cruise.Profile != "" || p.Alternate.Cruise.Profile != "" {
		t.Errorf("without SimBrief's: %+v, %+v", p.Cruise, p.Alternate.Cruise)
	}

	p.CruiseKt = 120
	PickCruise(p, &flightplan.Aircraft{})

	if p.Cruise.Profile != "" || p.Alternate.Cruise.Profile != "" {
		t.Errorf("without profiles: %+v, %+v", p.Cruise, p.Alternate.Cruise)
	}
}

// The same profile is the first of the name; none of another name.
func TestSameCruise(t *testing.T) {
	t.Parallel()

	profiles := testProfiles()
	if c, ok := sameCruise(profiles, "65 % (23/2300)", 4000, false); !ok || c.Kt != 125 {
		t.Errorf("%+v, %v", c, ok)
	}

	if c, ok := sameCruise(profiles, "99 %", 4000, false); ok || c != (Cruise{}) {
		t.Errorf("another name: %+v, %v", c, ok)
	}
}

// The profiles picked are the routes' CruiseProfile, as SkyDemon writes
// it; without, none.
func TestFlightPlanCruise(t *testing.T) {
	t.Parallel()

	p, err := decodeOFP(readFixture(t, "ofp-ifr.json"))
	if err != nil || p.Alternate == nil {
		t.Fatalf("%+v, %v", p, err)
	}

	b := FlightPlan(p, nil, nil, nil)
	if bytes.Contains(b, []byte("CruiseProfile")) {
		t.Errorf("none\n%s", b)
	}

	p.Cruise.Profile, p.Alternate.Cruise.Profile = "75 % (25/2500)", "65 % (23/2300)"
	b = FlightPlan(p, nil, nil, nil)

	routes, _, err := flightplan.ParseRoutes(bytes.NewReader(b), fstest.MapFS{})
	if err != nil || len(routes) != 2 || routes[0].CruiseProfile != "75 % (25/2500)" ||
		routes[1].CruiseProfile != "65 % (23/2300)" ||
		!bytes.Contains(b, []byte(`Level="FL330" CruiseProfile="75 % (25/2500)" Rules="Mixed"`)) {
		t.Errorf("%+v, %v\n%s", routes, err, b)
	}
}

// Levels are told as SkyDemon shows them, in feet with thousands set
// apart, or as flight levels.
func TestLevelText(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		ft   int
		fl   bool
		want string
	}{
		{0, false, "0 ft"},
		{500, false, "500 ft"},
		{1000, false, "1,000 ft"},
		{12500, false, "12,500 ft"},
		{99900, false, "99,900 ft"},
		{-100, false, "-100 ft"},
		{-100000, false, "-100,000 ft"},
		{7500, true, "FL75"},
		{33000, true, "FL330"},
	} {
		if got := levelText(tc.ft, tc.fl); got != tc.want {
			t.Errorf("%d ft, %v: %q, want %q", tc.ft, tc.fl, got, tc.want)
		}
	}

	if got := (Cruise{}).String(); got != "" {
		t.Errorf("none: %q", got)
	}
}

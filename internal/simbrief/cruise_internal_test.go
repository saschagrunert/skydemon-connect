package simbrief

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"testing/fstest"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/flightplan"
	"github.com/saschagrunert/skydemon-connect/internal/route"
	"github.com/saschagrunert/skydemon-connect/internal/testutil"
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
			"Cruise profile: 65 % (23/2300), 130 kt at 6,000 ft, closest to SimBrief's 131 kt.",
		},
		// At 3000 ft 112, 122.5 and 133 kt: 65 % is closest to 126 kt,
		// though 75 % at 2000 ft; at 5000 ft 116, 127.5 and 139 kt: 75 %
		// is closest to 134 kt, though 65 % at 6000 ft.
		{
			"between entries", testProfiles(), 3000, false, 126, "65 % (23/2300)",
			"Cruise profile: 65 % (23/2300), 123 kt at 3,000 ft, closest to SimBrief's 126 kt.",
		},
		{
			"between entries, higher", testProfiles(), 5000, false, 134, "75 % (25/2500)",
			"Cruise profile: 75 % (25/2500), 139 kt at 5,000 ft, closest to SimBrief's 134 kt.",
		},
		{
			"below the entries", testProfiles(), 1000, false, 112, "55 % (21/2100)",
			"Cruise profile: 55 % (21/2100), 110 kt at 1,000 ft, closest to SimBrief's 112 kt.",
		},
		{
			"above the entries", testProfiles(), 9500, true, 140, "75 % (25/2500)",
			"Cruise profile: 75 % (25/2500), 142 kt at FL95, closest to SimBrief's 140 kt.",
		},
		// 100 KIAS at 5000 ft are 110 KTAS, closer to 109 kt than 105.
		{
			"indicated",
			[]flightplan.CruiseProfile{testProfile("TAS 105", 105, 105), indicated},
			5000, false, 109, "IAS 100",
			"Cruise profile: IAS 100, 110 kt at 5,000 ft, closest to SimBrief's 109 kt.",
		},
		{
			"tie",
			[]flightplan.CruiseProfile{
				testProfile("Slow", 100, 100), testProfile("Fast", 110, 110),
			},
			4000, false, 105, "Slow",
			"Cruise profile: Slow, 100 kt at 4,000 ft, closest to SimBrief's 105 kt.",
		},
		{
			"same airspeed",
			[]flightplan.CruiseProfile{
				testProfile("First", 120, 120), testProfile("Second", 120, 120),
			},
			4000, false, 118, "First",
			"Cruise profile: First, 120 kt at 4,000 ft, closest to SimBrief's 118 kt.",
		},
		// One without an airspeed, or a name, is none.
		{
			"no airspeed or name",
			[]flightplan.CruiseProfile{still, nameless, indicated},
			0, false, 125, "IAS 100",
			"Cruise profile: IAS 100, 100 kt at 0 ft, closest to SimBrief's 125 kt.",
		},
		// Of a name twice, the first, as a route of it is planned with.
		{
			"name twice",
			[]flightplan.CruiseProfile{
				testProfile("Eco", 100, 100), testProfile("Eco", 120, 120),
				testProfile("Fast", 130, 130),
			},
			4000, false, 121, "Fast",
			"Cruise profile: Fast, 130 kt at 4,000 ft, closest to SimBrief's 121 kt.",
		},
		{
			"name twice, the first of no airspeed",
			[]flightplan.CruiseProfile{
				{Name: "Eco", TrueAirspeed: true, Entries: []route.CruiseEntry{{}}},
				testProfile("Eco", 120, 120), testProfile("Fast", 130, 130),
			},
			4000, false, 121, "Fast",
			"Cruise profile: Fast, 130 kt at 4,000 ft, closest to SimBrief's 121 kt.",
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

		told := PickCruise(p, &flightplan.Aircraft{Cruise: tc.profiles}, RouteCruise{})
		if p.Cruise.Profile != tc.want || told != tc.told {
			t.Errorf("%s: %+v, %q", tc.name, p.Cruise, told)
		}
	}
}

// burning is a true cruise profile of the name at every level, kt and burn
// an hour as SkyDemon saves it.
func burning(name string, kt, burn float64) flightplan.CruiseProfile {
	return flightplan.CruiseProfile{
		Name: name, TrueAirspeed: true, Entries: []route.CruiseEntry{{Kt: kt, Burn: burn}},
	}
}

// Of the profiles about as fast as SimBrief's cruise, the one whose burn is
// closest to SimBrief's is picked, in the aircraft's unit, and the text says
// so. By the airspeed alone it is where a burn or the fuel's mass isn't
// known, where the burns tell nothing, or for those further off.
func TestPickCruiseBurn(t *testing.T) {
	t.Parallel()

	// 1 US gal is 3.785 L, and 1 L of avgas 0.72 kg.
	const gal, avgas = litresPerUSG, 0.72

	gallons := flightplan.Aircraft{
		FuelUnitKnown: true, FuelKgPerL: avgas, FuelShown: flightplan.FuelShownUSGallons,
	}
	litres := gallons
	litres.FuelShown = flightplan.FuelShownLitres
	pounds := flightplan.Aircraft{
		FuelUnitKnown: true, FuelMass: true, FuelShown: flightplan.FuelShownLb,
	}
	noMass, noUnit := gallons, gallons
	noMass.FuelKgPerL, noUnit.FuelUnitKnown = 0, false

	single := []flightplan.CruiseProfile{
		burning("55 %", 130, 9.5*gal), burning("65 %", 140, 11.2*gal),
		burning("75 %", 150, 13.4*gal),
	}
	byMass := []flightplan.CruiseProfile{
		burning("65 %", 140, 30.5), burning("75 %", 150, 36.5),
	}
	// Both of the airspeed and burn at 2000 ft and at 6000 ft.
	levels := func(name string, kt, burn, kt6000, burn6000 float64) flightplan.CruiseProfile {
		return flightplan.CruiseProfile{
			Name:         name,
			TrueAirspeed: true,
			Entries: []route.CruiseEntry{
				{LevelFt: 2000, Kt: kt, Burn: burn}, {LevelFt: 6000, Kt: kt6000, Burn: burn6000},
			},
		}
	}
	// The richer one burns more low, the leaner one high.
	crossing := []flightplan.CruiseProfile{
		levels("A", 120, 30, 130, 40), levels("B", 122, 40, 132, 30),
	}
	indicated := []flightplan.CruiseProfile{burning("IAS 95", 95, 24), burning("IAS 100", 100, 30)}
	indicated[0].TrueAirspeed, indicated[1].TrueAirspeed = false, false

	for _, tc := range []struct {
		name     string
		a        flightplan.Aircraft
		profiles []flightplan.CruiseProfile
		levelFt  int
		// kt and burn are SimBrief's, the burn in kg.
		kt, burn float64
		want     string
		because  string
	}{
		{
			"the burn's", gallons, single, 4000, 144, 14 * gal * avgas, "75 %",
			"150 kt at 4,000 ft, closest to SimBrief's 144 kt and 14 US gal/h.",
		},
		{
			"both the same", gallons, single, 4000, 144, 11.4 * gal * avgas, "65 %",
			"140 kt at 4,000 ft, closest to SimBrief's 144 kt and 11.4 US gal/h.",
		},
		{
			"shown in litres", litres, single, 4000, 144, 38, "75 %",
			"150 kt at 4,000 ft, closest to SimBrief's 144 kt and 52.8 L/h.",
		},
		{
			"by mass", pounds, byMass, 4000, 144, 84 * kgPerLb, "75 %",
			"150 kt at 4,000 ft, closest to SimBrief's 144 kt and 84 lb/h.",
		},
		{
			"no burn of SimBrief's", gallons, single, 4000, 144, 0, "65 %",
			"140 kt at 4,000 ft, closest to SimBrief's 144 kt.",
		},
		{
			"no burn of one", gallons,
			[]flightplan.CruiseProfile{burning("65 %", 140, 0), single[2]},
			4000, 144, 38, "65 %", "140 kt at 4,000 ft, closest to SimBrief's 144 kt.",
		},
		{
			"no burn of one at a level", litres,
			[]flightplan.CruiseProfile{levels("Gap", 120, 0, 130, 40), levels("Whole", 122, 30, 132, 36)},
			4000, 124, 20 * avgas, "Gap", "125 kt at 4,000 ft, closest to SimBrief's 124 kt.",
		},
		{
			"no known density", noMass, single, 4000, 144, 38, "65 %",
			"140 kt at 4,000 ft, closest to SimBrief's 144 kt.",
		},
		{
			"no known unit", noUnit, single, 4000, 144, 38, "65 %",
			"140 kt at 4,000 ft, closest to SimBrief's 144 kt.",
		},
		// 8 kt off is about as close, 9 kt isn't, however wrong the burn.
		{
			"a wrong burn, too much", gallons, single, 4000, 142, 500, "75 %",
			"150 kt at 4,000 ft, closest to SimBrief's 142 kt and 183.5 US gal/h.",
		},
		{
			"a wrong burn, the next too fast", gallons, single, 4000, 141, 500, "65 %",
			"140 kt at 4,000 ft, closest to SimBrief's 141 kt.",
		},
		{
			"none about as fast", gallons, single, 4000, 170, 10, "75 %",
			"150 kt at 4,000 ft, closest to SimBrief's 170 kt.",
		},
		{
			"one", gallons, single[:1], 4000, 130, 50, "55 %",
			"130 kt at 4,000 ft, closest to SimBrief's 130 kt.",
		},
		{
			"alike", gallons,
			[]flightplan.CruiseProfile{burning("First", 170, 60), burning("Second", 170, 60)},
			4000, 172, 50, "First", "170 kt at 4,000 ft, closest to SimBrief's 172 kt.",
		},
		{
			"alike but for the airspeed", gallons,
			[]flightplan.CruiseProfile{burning("Slow", 165, 60), burning("Fast", 170, 60)},
			4000, 172, 50, "Fast", "170 kt at 4,000 ft, closest to SimBrief's 172 kt.",
		},
		{
			"two of the burn", gallons,
			[]flightplan.CruiseProfile{
				burning("Lean", 170, 50), burning("Slow", 165, 60), burning("Fast", 169, 60),
			},
			4000, 170, 60 * avgas, "Fast",
			"169 kt at 4,000 ft, closest to SimBrief's 170 kt and 15.9 US gal/h.",
		},
		{
			"below the entries", litres, crossing, 500, 120, 39 * avgas, "B",
			"122 kt at 500 ft, closest to SimBrief's 120 kt and 39 L/h.",
		},
		{
			"above the entries", litres, crossing, 9000, 132, 39 * avgas, "A",
			"130 kt at 9,000 ft, closest to SimBrief's 132 kt and 39 L/h.",
		},
		// 104.5 and 110 KTAS at 5000 ft.
		{
			"indicated", litres, indicated, 5000, 109, 25 * avgas, "IAS 95",
			"105 kt at 5,000 ft, closest to SimBrief's 109 kt and 25 L/h.",
		},
	} {
		p := &Plan{LevelFt: tc.levelFt, CruiseKt: tc.kt, BurnKg: tc.burn}
		tc.a.Cruise = tc.profiles

		told := PickCruise(p, &tc.a, RouteCruise{})
		if want := "Cruise profile: " + tc.want + ", " + tc.because; p.Cruise.Profile != tc.want ||
			told != want {
			t.Errorf("%s: %+v, %q, want %q", tc.name, p.Cruise, told, want)
		}
	}

	// The newest route's still comes first.
	gallons.Cruise = single

	p := &Plan{LevelFt: 4000, CruiseKt: 144, BurnKg: 38}
	if told := PickCruise(p, &gallons, RouteCruise{Profile: "55 %"}); p.Cruise.Profile != "55 %" ||
		strings.Contains(told, "SimBrief") {
		t.Errorf("newest: %+v, %q", p.Cruise, told)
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

// The profile picked is the route's CruiseProfile, as SkyDemon writes
// it; without, none.
func TestFlightPlanCruise(t *testing.T) {
	t.Parallel()

	p, err := DecodePlan(readFixture(t, "ofp-ifr.json"))
	if err != nil {
		t.Fatal(err)
	}

	b := FlightPlan(p, nil)
	if bytes.Contains(b, []byte("CruiseProfile")) {
		t.Errorf("none\n%s", b)
	}

	p.Cruise.Profile = "75 % (25/2500)"
	b = FlightPlan(p, nil)

	routes, _, err := flightplan.ParseRoutes(bytes.NewReader(b), fstest.MapFS{})
	if err != nil || len(routes) != 1 || routes[0].CruiseProfile != "75 % (25/2500)" ||
		!bytes.Contains(b, []byte(`Level="FL330" CruiseProfile="75 % (25/2500)" Time=`)) {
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

// The profile the pilot's newest route with the aircraft names is the
// route's, also without SimBrief's airspeed, as the text says; one the
// aircraft has no airspeed of, or none, isn't: then the closest to
// SimBrief's.
func TestPickCruiseNewest(t *testing.T) {
	t.Parallel()

	a := &flightplan.Aircraft{
		Name: "Test Single", Registration: "D-EZZZ",
		Cruise: append(testProfiles(), flightplan.CruiseProfile{
			Name: "Stopped", TrueAirspeed: true, Entries: []route.CruiseEntry{{LevelFt: 0}},
		}),
	}

	for _, simbriefKt := range []float64{120, 0} {
		p := &Plan{LevelFt: 6000, CruiseKt: simbriefKt}

		told := PickCruise(p, a, RouteCruise{Profile: "75 % (25/2500)", File: "Trip.flightplan"})
		if p.Cruise.Profile != "75 % (25/2500)" ||
			told != "Cruise profile: 75 % (25/2500), 142 kt at 6,000 ft, as your newest "+
				"route with Test Single (D-EZZZ)." {
			t.Errorf("%v kt: %+v, %q", simbriefKt, p.Cruise, told)
		}
	}

	picked := RouteCruise{Profile: "75 % (25/2500)", ByHand: true}
	if told := PickCruise(&Plan{LevelFt: 6000, CruiseKt: 120}, a, picked); told !=
		"Cruise profile: 75 % (25/2500), 142 kt at 6,000 ft, as you picked last for "+
			"Test Single (D-EZZZ)." {
		t.Errorf("by hand: %q", told)
	}

	// Of an aircraft without a registration, its name.
	noReg := *a
	noReg.Registration = ""

	if told := PickCruise(
		&Plan{LevelFt: 6000},
		&noReg,
		RouteCruise{Profile: "75 % (25/2500)"},
	); told !=
		"Cruise profile: 75 % (25/2500), 142 kt at 6,000 ft, as your newest route with Test Single." {
		t.Errorf("no registration: %q", told)
	}

	for _, name := range []string{"Stopped", "99 %", ""} {
		p := &Plan{LevelFt: 6000, CruiseKt: 120}

		told := PickCruise(p, a, RouteCruise{Profile: name, File: "Trip.flightplan"})
		if p.Cruise.Profile != "55 % (21/2100)" || !strings.HasSuffix(told,
			", closest to SimBrief's 120 kt.") {
			t.Errorf("%q: %+v, %q", name, p.Cruise, told)
		}
	}
}

// writeRoute writes a route of the pilot's into dir, as name, planned
// with the aircraft of the name and registration, held or referred to,
// at the cruise profile, saved at saved.
func writeRoute(t *testing.T, dir, name, held, aircraft, cruise string, saved time.Time) string {
	t.Helper()

	ref := `<AircraftReference Name="Test Single" Registration="` + aircraft + `" />`
	if held != "" {
		ref = `<Aircraft Name="Test Single" Registration="` + aircraft + `">` + held + `</Aircraft>`
	}

	path := filepath.Join(dir, name)

	err := os.MkdirAll(filepath.Dir(path), 0o700)
	if err == nil {
		err = os.WriteFile(path, []byte(`<?xml version="1.0" encoding="utf-8"?>
<DivelementsFlightPlanner>`+ref+`<PrimaryRoute Start="N500000.00 E0080000.00" Level="3000" `+
			`CruiseProfile="`+cruise+`"><RhumbLineRoute To="N501000.00 E0080000.00" /></PrimaryRoute>`+
			`<Route CruiseProfile="55 % (21/2100)" /></DivelementsFlightPlanner>`), 0o600)
	}

	if err == nil {
		err = os.Chtimes(path, saved, saved)
	}

	if err != nil {
		t.Fatal(err)
	}

	return path
}

// NewestCruise is the profile of the newest route the pilot saved with
// the aircraft, held or referred to, of a profile it has of an airspeed,
// also in a folder below; not of another aircraft, nor a route dated
// after until, nor the import's own file as written, but as saved over
// since. None without one; a folder that isn't there is an error.
func TestNewestCruise(t *testing.T) {
	t.Parallel()

	dir, recordPath := t.TempDir(), filepath.Join(t.TempDir(), "simbrief-written.json")
	base := time.Date(2026, 12, 8, 12, 0, 0, 0, time.UTC)
	until := base.Add(10 * time.Hour)
	a := &flightplan.Aircraft{
		Name: "Test Single", Registration: "D-EZZZ",
		Cruise: append(testProfiles(), flightplan.CruiseProfile{
			Name: "Stopped", TrueAirspeed: true, Entries: []route.CruiseEntry{{LevelFt: 0}},
		}),
	}

	got, err := NewestCruise(t.Context(), dir, recordPath, a, until)
	if err != nil || got != (RouteCruise{}) {
		t.Fatalf("empty: %+v, %v", got, err)
	}

	writeRoute(t, dir, "Old.flightplan", "", "D-EZZZ", "55 % (21/2100)", base)

	held := writeRoute(t, dir, filepath.Join("Trips", "Held.flightplan"),
		`<CruiseProfiles><CruiseProfile Name="Own" /></CruiseProfiles>`, "D-EZZZ",
		"65 % (23/2300)", base.Add(time.Hour))

	writeRoute(t, dir, "Other aircraft.flightplan", "", "D-EYYY", "75 % (25/2500)",
		base.Add(2*time.Hour))
	writeRoute(t, dir, "No airspeed.flightplan", "", "D-EZZZ", "Stopped", base.Add(3*time.Hour))
	writeRoute(t, dir, "Unknown.flightplan", "", "D-EZZZ", "99 %", base.Add(4*time.Hour))
	writeRoute(t, dir, "Ahead.flightplan", "", "D-EZZZ", "75 % (25/2500)",
		base.Add(11*time.Hour))

	broken := filepath.Join(dir, "Broken.flightplan")

	err = os.WriteFile(broken, []byte("<DivelementsFlightPlanner"), 0o600)
	if err == nil {
		err = os.Chtimes(broken, base.Add(5*time.Hour), base.Add(5*time.Hour))
	}

	if err != nil {
		t.Fatal(err)
	}

	got, err = NewestCruise(t.Context(), dir, recordPath, a, until)
	if err != nil || got != (RouteCruise{Profile: "65 % (23/2300)", File: held}) {
		t.Errorf("newest: %+v, %v", got, err)
	}

	// The import's own file, as written, doesn't count.
	own := writeRoute(t, dir, FileName, "", "D-EZZZ", "75 % (25/2500)", base.Add(6*time.Hour))

	b, err := os.ReadFile(own)
	if err == nil {
		err = record{}.add(own, b).write(recordPath)
	}

	if err != nil {
		t.Fatal(err)
	}

	got, err = NewestCruise(t.Context(), dir, recordPath, a, until)
	if err != nil || got.Profile != "65 % (23/2300)" {
		t.Errorf("own: %+v, %v", got, err)
	}

	// Saved over in SkyDemon, it is the pilot's.
	err = os.WriteFile(own, append(b, '\n'), 0o600)
	if err == nil {
		err = os.Chtimes(own, base.Add(7*time.Hour), base.Add(7*time.Hour))
	}

	if err != nil {
		t.Fatal(err)
	}

	got, err = NewestCruise(t.Context(), dir, recordPath, a, until)
	if err != nil || got != (RouteCruise{Profile: "75 % (25/2500)", File: own}) {
		t.Errorf("saved over: %+v, %v", got, err)
	}

	// Without a record of it, e.g. one that couldn't be written, it may
	// be the import's own: left out.
	got, err = NewestCruise(t.Context(), dir, filepath.Join(dir, "none.json"), a, until)
	if err != nil || got.Profile != "65 % (23/2300)" {
		t.Errorf("no record: %+v, %v", got, err)
	}

	_, err = NewestCruise(t.Context(), filepath.Join(dir, "gone"), recordPath, a, until)
	if err == nil {
		t.Error("no folder: no error")
	}
}

// A route whose data is in the cloud, e.g. OneDrive's, isn't read: a
// read would download it. Once ctx is done, no route is read, which the
// error says.
func TestNewestCruiseCloudAndContext(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()
	base := time.Date(2026, 12, 8, 12, 0, 0, 0, time.UTC)
	a := &flightplan.Aircraft{Name: "Test Single", Registration: "D-EZZZ", Cruise: testProfiles()}

	writeRoute(t, dir, "Old.flightplan", "", "D-EZZZ", "55 % (21/2100)", base)
	writeRoute(t, dir, "Cloud.flightplan", "", "D-EZZZ", "75 % (25/2500)", base.Add(time.Hour))

	inCloud := func(info fs.FileInfo) bool { return info.Name() == "Cloud.flightplan" }

	got, err := newestCruise(t.Context(), dir, "", a, base.Add(2*time.Hour), inCloud)
	if err != nil || got.Profile != "55 % (21/2100)" {
		t.Errorf("cloud: %+v, %v", got, err)
	}

	ctx, cancel := context.WithCancel(t.Context())
	cancel()

	got, err = NewestCruise(ctx, dir, "", a, base.Add(2*time.Hour))
	if !errors.Is(err, context.Canceled) || got != (RouteCruise{}) {
		t.Errorf("done: %+v, %v", got, err)
	}
}

// Of the pilot's routes, only the maxRoutesRead newest are read.
func TestNewestCruiseBounded(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()
	base := time.Date(2026, 12, 8, 12, 0, 0, 0, time.UTC)
	a := &flightplan.Aircraft{
		Name: "Test Single", Registration: "D-EZZZ",
		Cruise: testProfiles(),
	}

	writeRoute(t, dir, "Oldest.flightplan", "", "D-EZZZ", "75 % (25/2500)", base)

	for i := range maxRoutesRead {
		writeRoute(t, dir, fmt.Sprintf("Other %d.flightplan", i), "", "D-EYYY", "75 % (25/2500)",
			base.Add(time.Duration(i+1)*time.Minute))
	}

	got, err := NewestCruise(t.Context(), dir, "", a, base.Add(time.Hour*2))
	if err != nil || got != (RouteCruise{}) {
		t.Errorf("%+v, %v", got, err)
	}
}

// The pilot's newest route is the last one saved, whatever it holds, but
// one dated ahead or the import's own as written; none is told while the
// record of those can't be read.
func TestNewestRoute(t *testing.T) {
	t.Parallel()

	dir, recordPath := t.TempDir(), filepath.Join(t.TempDir(), "simbrief-written.json")
	base := time.Date(2026, 12, 8, 12, 0, 0, 0, time.UTC)
	check := func(what string, want time.Time) {
		t.Helper()

		got, err := NewestRoute(dir, recordPath, base.Add(10*time.Hour))
		if err != nil || !got.Equal(want) {
			t.Errorf("%s: %s, %v, want %s", what, got, err, want)
		}
	}

	check("none", time.Time{})
	writeRoute(t, dir, filepath.Join("Trips", "New.flightplan"), "", "D-EZZZ", "", base)
	writeRoute(t, dir, "Old.flightplan", "", "D-EZZZ", "", base.Add(-time.Hour))
	writeRoute(t, dir, "Ahead.flightplan", "", "D-EZZZ", "", base.Add(11*time.Hour))
	check("newest", base)

	own := writeRoute(t, dir, FileName, "", "D-EZZZ", "", base.Add(time.Hour))

	b, err := os.ReadFile(own)
	if err == nil {
		err = record{}.add(own, b).write(recordPath)
	}

	if err != nil {
		t.Fatal(err)
	}

	check("the import's own", base)
	writeRoute(t, dir, FileName, "", "D-EYYY", "", base.Add(2*time.Hour))
	check("saved over", base.Add(2*time.Hour))

	defer testutil.Hold(t, recordPath)()

	_, err = NewestRoute(dir, recordPath, base)
	if !errors.Is(err, ErrRecord) {
		t.Errorf("not read: %v", err)
	}
}

// Of aircraft that match alike, the one the newest route has, by its name
// and registration, counts, whatever route that is: one with another
// aircraft doesn't, nor one dated ahead, but the import's own does, as
// written or not.
func TestNewestAircraft(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()
	base := time.Date(2026, 12, 8, 12, 0, 0, 0, time.UTC)
	until := base.Add(10 * time.Hour)
	alike := []flightplan.Aircraft{
		{Name: "First", Registration: "D-EZZZ"},
		{Name: "Second", Registration: "D-EZZZ"},
	}

	// save saves a route with the aircraft of name and registration.
	save := func(file, name, registration string, at time.Time) string {
		path := filepath.Join(dir, file)
		testutil.WriteFileAt(t, path, `<DivelementsFlightPlanner><AircraftReference Name="`+name+
			`" Registration="`+registration+`" /><Route /><PrimaryRoute />`+
			`</DivelementsFlightPlanner>`, at)

		return path
	}

	check := func(what string, want int, wantFile string) {
		t.Helper()

		got, file, err := NewestAircraft(t.Context(), dir, alike, until)
		if err != nil || got != want || file != wantFile {
			t.Errorf("%s: %d of %q, %v, want %d of %q", what, got, file, err, want, wantFile)
		}
	}

	check("no route", -1, "")

	save("Third.flightplan", "Third", "D-EZZZ", base.Add(4*time.Hour))
	save("Other registration.flightplan", "First", "D-EYYY", base.Add(5*time.Hour))
	check("none with one of them", -1, "")

	check("the second's", 1, save("Mine.flightplan", "Second", "D-EZZZ", base))
	check("the first's, newer", 0, save("Newer.flightplan", "First", "D-EZZZ", base.Add(time.Hour)))

	save("Ahead.flightplan", "Second", "D-EZZZ", base.Add(11*time.Hour))
	check("one dated ahead", 0, filepath.Join(dir, "Newer.flightplan"))

	check("the import's", 1, save(FileName, "Second", "D-EZZZ", base.Add(2*time.Hour)))

	ctx, cancel := context.WithCancel(t.Context())
	cancel()

	got, _, err := NewestAircraft(ctx, dir, alike, until)
	if !errors.Is(err, context.Canceled) || got != -1 {
		t.Errorf("done: %d, %v", got, err)
	}
}

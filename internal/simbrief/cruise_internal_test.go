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

// The alternate is flown at the route's profile, at its own level, a
// flight level or not, rather than at the one closest to SimBrief's
// airspeed there, of more power; only where the route's has no airspeed
// there, at the closest. None without the plan's, as before.
func TestPickCruiseAlternate(t *testing.T) {
	t.Parallel()

	a := &flightplan.Aircraft{Cruise: testProfiles()}
	p := &Plan{LevelFt: 6000, CruiseKt: 120, Alternate: &Alternate{LevelFt: 2000}}

	// At 2000 ft 65 % would be closest, 120 kt.
	told := PickCruise(p, a, RouteCruise{})
	if p.Cruise.Profile != "55 % (21/2100)" || p.Alternate.Cruise != (Cruise{
		Profile: "55 % (21/2100)", Kt: 110, LevelFt: 2000,
	}) || told != "Cruise profile: 55 % (21/2100), 118 kt at 6,000 ft, closest to SimBrief's 120 kt." {
		t.Errorf("%+v, %+v, %q", p.Cruise, p.Alternate.Cruise, told)
	}

	// At a flight level, below the route's in feet.
	p.Alternate = &Alternate{LevelFt: 5500, FlightLevel: true}
	PickCruise(p, a, RouteCruise{})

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
		PickCruise(p, b, RouteCruise{})

		if p.Cruise.Profile != "High" || p.Alternate.Cruise != (Cruise{
			Profile: "Low", Kt: 100, LevelFt: 4000, FlightLevel: atFL,
		}) {
			t.Errorf("no airspeed there, flight level %v: %+v, %+v", atFL, p.Cruise,
				p.Alternate.Cruise)
		}
	}

	p.CruiseKt = 0
	PickCruise(p, a, RouteCruise{})

	if p.Cruise.Profile != "" || p.Alternate.Cruise.Profile != "" {
		t.Errorf("without SimBrief's: %+v, %+v", p.Cruise, p.Alternate.Cruise)
	}

	p.CruiseKt = 120
	PickCruise(p, &flightplan.Aircraft{}, RouteCruise{})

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

	b := FlightPlan(p, nil)
	if bytes.Contains(b, []byte("CruiseProfile")) {
		t.Errorf("none\n%s", b)
	}

	p.Cruise.Profile, p.Alternate.Cruise.Profile = "75 % (25/2500)", "65 % (23/2300)"
	b = FlightPlan(p, nil)

	routes, _, err := flightplan.ParseRoutes(bytes.NewReader(b), fstest.MapFS{})
	if err != nil || len(routes) != 2 || routes[0].CruiseProfile != "75 % (25/2500)" ||
		routes[1].CruiseProfile != "65 % (23/2300)" ||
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
// route's, also without SimBrief's airspeed, and the alternate's, as the
// text says; one the aircraft has no airspeed of, or none, isn't: then
// the closest to SimBrief's.
func TestPickCruiseNewest(t *testing.T) {
	t.Parallel()

	a := &flightplan.Aircraft{
		Name: "Test Single", Registration: "D-EZZZ",
		Cruise: append(testProfiles(), flightplan.CruiseProfile{
			Name: "Stopped", TrueAirspeed: true, Entries: []route.CruiseEntry{{LevelFt: 0}},
		}),
	}

	for _, simbriefKt := range []float64{120, 0} {
		p := &Plan{LevelFt: 6000, CruiseKt: simbriefKt, Alternate: &Alternate{LevelFt: 2000}}

		told := PickCruise(p, a, RouteCruise{Profile: "75 % (25/2500)", File: "Trip.flightplan"})
		if p.Cruise.Profile != "75 % (25/2500)" || p.Alternate.Cruise != (Cruise{
			Profile: "75 % (25/2500)", Kt: 130, LevelFt: 2000,
		}) || told != "Cruise profile: 75 % (25/2500), 142 kt at 6,000 ft, as your newest "+
			"route with Test Single (D-EZZZ)." {
			t.Errorf("%v kt: %+v, %+v, %q", simbriefKt, p.Cruise, p.Alternate.Cruise, told)
		}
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
		err = record{}.add(own, b, nil).write(recordPath)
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

// Of the pilot's routes, only the maxCruiseRoutes newest are read.
func TestNewestCruiseBounded(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()
	base := time.Date(2026, 12, 8, 12, 0, 0, 0, time.UTC)
	a := &flightplan.Aircraft{
		Name: "Test Single", Registration: "D-EZZZ",
		Cruise: testProfiles(),
	}

	writeRoute(t, dir, "Oldest.flightplan", "", "D-EZZZ", "75 % (25/2500)", base)

	for i := range maxCruiseRoutes {
		writeRoute(t, dir, fmt.Sprintf("Other %d.flightplan", i), "", "D-EYYY", "75 % (25/2500)",
			base.Add(time.Duration(i+1)*time.Minute))
	}

	got, err := NewestCruise(t.Context(), dir, "", a, base.Add(time.Hour*2))
	if err != nil || got != (RouteCruise{}) {
		t.Errorf("%+v, %v", got, err)
	}
}

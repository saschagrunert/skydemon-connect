package simbriefimport

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/flightplan"
	"github.com/saschagrunert/skydemon-connect/internal/position"
	"github.com/saschagrunert/skydemon-connect/internal/route"
	"github.com/saschagrunert/skydemon-connect/internal/routeserver"
	"github.com/saschagrunert/skydemon-connect/internal/simbrief"
	"github.com/saschagrunert/skydemon-connect/internal/testutil"
	"github.com/saschagrunert/skydemon-connect/internal/tray"
	"github.com/saschagrunert/skydemon-connect/internal/userfolders"
)

// testSimBriefName is a SimBrief username, not a real one.
const testSimBriefName = "test.pilot"

// The user is the file's first line, also after Notepad's byte order mark
// and with Windows' line ends; anything but a username or pilot ID is
// an error.
func TestSimBriefUser(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		name, file string
		noFile     bool
		err        error
	}{
		{"no file", "", true, ErrNoUserFile},
		{"empty", "\r\n", false, ErrNoUserFile},
		{"username", "\uFEFF" + testSimBriefName + "\r\nnotes\r\n", false, nil},
		{"pilot ID", "424242\n", false, nil},
		{"bad", "my name\n", false, simbrief.ErrBadUser},
	} {
		dir := t.TempDir()
		path := filepath.Join(dir, UserFile)

		if !tc.noFile {
			err := os.WriteFile(path, []byte(tc.file), 0o600)
			if err != nil {
				t.Fatal(err)
			}
		}

		_, got, err := User(dir)
		if got != path || !errors.Is(err, tc.err) || tc.err == nil && err != nil {
			t.Errorf("%s: %q, %v, want %v", tc.name, got, err, tc.err)
		}
	}

	// Without %LOCALAPPDATA%, it says where the file would be.
	_, path, err := User("")
	if !errors.Is(err, userfolders.ErrNoAppDir) || !strings.Contains(path, `%LOCALAPPDATA%`) {
		t.Errorf("no folder: %q, %v", path, err)
	}
}

// testImport is an import with the user in appDir, SkyDemon's folders
// below docs, and latest's answer; the log goes to out.
func testImport(t *testing.T, user string, latest func() (*simbrief.Plan, error)) (
	*Import, string, *testutil.Buffer,
) {
	t.Helper()

	app, docs := t.TempDir(), t.TempDir()
	routes := filepath.Join(docs, "SkyDemon", "Routes")

	if user != "" {
		err := os.WriteFile(filepath.Join(app, UserFile), []byte(user+"\n"), 0o600)
		if err != nil {
			t.Fatal(err)
		}
	}

	l, out := testutil.Logger()

	s, err := New(Config{
		Log:    l,
		AppDir: app,
		Routes: func() (string, error) { return routes, nil },
		Latest: func(context.Context, simbrief.User) (*simbrief.Plan, error) { return latest() },
		Save:   simbrief.Save,
		Docs:   func() (string, error) { return docs, nil },
		Home:   os.UserHomeDir,
		Served: true,
		Show:   func(string) error { return errNoExplorer },
	})
	if err != nil {
		t.Fatal(err)
	}

	return s, routes, out
}

// testSimBriefPlan is a plan from EDDK to EDLN by the Noervenich VOR.
func testSimBriefPlan() *simbrief.Plan {
	return &simbrief.Plan{
		ID: "1", Origin: "EDDK", Destination: "EDLN", LevelFt: 3500, CruiseKt: 115, VFR: false,
		Registration: "DEXXX", Procedures: simbrief.Procedures{SID: "NVO1A", Runway: "14L"},
		Points: []simbrief.Point{
			{Ident: "EDDK", Lat: 50.865917, Lon: 7.142744, Type: "Aerodrome"},
			{Ident: "NVO", Lat: 50.822667, Lon: 6.636528, Type: "RadioAid"},
			{Ident: "EDLN", Lat: 51.230361, Lon: 6.5045, Type: "Aerodrome"},
		},
	}
}

var (
	errTestOffline  = errors.New("dial tcp: no route to host")
	errTestPosition = errors.New("no valid position")
)

// testDefaultsText tells of the loads of testSimBriefPlan, for SkyDemon's
// aircraft: its defaults, as the plan gives no fuel nor payload.
const testDefaultsText = " Fuel and payload: SkyDemon's defaults, as SimBrief's plan gives " +
	"neither."

// testNoAircraftText follows the saved text of testSimBriefPlan without
// SkyDemon's aircraft of its registration: its SID, and that it has none.
const testNoAircraftText = " SID NVO1A (runway 14L)." + noAircraftText

// What the tray tells, in plain words: where the user's file goes,
// SkyDemon's routes folder missing, SimBrief's refusals and a network
// error. None names the user, nor does the log.
func TestSimBriefImportFails(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		name, user string
		noRoutes   bool
		err        error
		want       string
	}{
		{"no user", "", false, nil, "No SimBrief user set up: type it in Settings… in the tray menu."},
		{"bad user", "a b", false, nil, "Couldn't read your SimBrief user: simbrief-user.txt: not a SimBrief"},
		{"no routes", testSimBriefName, true, nil, "SkyDemon's Routes folder isn't there: "},
		{
			"unknown", testSimBriefName, false, simbrief.ErrUnknownUser,
			"SimBrief doesn't know your SimBrief user: check the username or pilot ID in " +
				"Settings… in the tray menu.",
		},
		{
			"no plan", testSimBriefName, false, simbrief.ErrNoPlan,
			"SimBrief has no flight plan for your SimBrief user yet: generate one there first.",
		},
		{
			"refused", testSimBriefName, false, simbrief.ErrRefused,
			"SimBrief.",
		},
		{
			"other error", testSimBriefName, false, errTestOffline,
			"Couldn't get your latest plan from SimBrief: dial tcp: no route to host.",
		},
		{
			"offline", testSimBriefName, false,
			fmt.Errorf("%w: %w", simbrief.ErrUnreachable, errTestOffline),
			"Couldn't reach SimBrief: check the internet connection, then try again.",
		},
	} {
		s, routes, out := testImport(t, tc.user, func() (*simbrief.Plan, error) {
			if tc.err != nil {
				return nil, tc.err
			}

			return testSimBriefPlan(), nil
		})

		if !tc.noRoutes {
			err := os.MkdirAll(routes, 0o700)
			if err != nil {
				t.Fatal(err)
			}
		}

		text, isErr := s.now(t.Context())
		if !isErr || !strings.HasPrefix(text, tc.want) {
			t.Errorf("%s: %q, %v, want %q", tc.name, text, isErr, tc.want)
		}

		if strings.Contains(text+out.String(), testSimBriefName) {
			t.Errorf("%s: names the user: %q, log %q", tc.name, text, out.String())
		}
	}

	// Without a folder for the settings, the menu item to set the user up
	// is greyed out: the box doesn't send the pilot there.
	s, _, _ := testImport(t, "", func() (*simbrief.Plan, error) { return testSimBriefPlan(), nil })
	s.appDir = ""

	want := "No SimBrief user can be set up: Windows gives SkyDemonConnect no folder for its " +
		"settings (%LOCALAPPDATA%)."
	if text, isErr := s.now(t.Context()); !isErr || text != want {
		t.Errorf("no folder: %q, %v, want %q", text, isErr, want)
	}
}

// The plan goes into SkyDemon's routes, for SkyDemon's aircraft of its
// registration, its weight and balance the aircraft's defaults, as the
// plan gives no fuel nor payload, as SkyDemon loads it for a new route,
// and the tray says where.
func TestSimBriefImport(t *testing.T) {
	t.Parallel()

	s, routes, out := testImport(t, testSimBriefName, func() (*simbrief.Plan, error) {
		return testSimBriefPlan(), nil
	})

	aircraft := filepath.Join(filepath.Dir(routes), "Aircraft")

	err := os.MkdirAll(aircraft, 0o700)
	if err == nil {
		err = os.MkdirAll(routes, 0o700)
	}

	if err == nil {
		err = os.WriteFile(filepath.Join(aircraft, "Diamond DA40D (D-EXXX).aircraft"),
			[]byte(`<Aircraft Name="Diamond DA40D" Registration="D-EXXX" Type="DA40" `+
				`FuelType="MoDiesel" FuelMeasurementType="Volume"><LoadingPoints>`+
				`<FuelLoadingPoint Name="Main Fuel Tank" Capacity="77" DefaultValue="74" />`+
				`<LoadingPoint Name="Pilot" DefaultValue="80" />`+
				`<LoadingPoint Name="Front Passenger" />`+
				`<LoadingPoint Name="Baggage" DefaultValue="5" /></LoadingPoints>`+
				`<CruiseProfiles><CruiseProfile Name="55 %" AirspeedType="True" Airspeed="108" />`+
				`<CruiseProfile Name="65 %" AirspeedType="True"><Entry Level="2000" Airspeed="112" />`+
				`<Entry Level="5000" Airspeed="118" /></CruiseProfile></CruiseProfiles></Aircraft>`), 0o600)
	}

	if err != nil {
		t.Fatal(err)
	}

	// Its SID named, and the cruise profile closest to SimBrief's
	// airspeed.
	want := "Saved SimBrief's plan EDDK–EDLN as SimBrief.flightplan in SkyDemon's " +
		"Routes folder: open it in SkyDemon. SID NVO1A (runway 14L). " +
		"Cruise profile: 65 %, 115 kt at 3,500 ft, closest to SimBrief's 115 kt." +
		testDefaultsText + servedText

	text, isErr := s.now(t.Context())
	if isErr || text != want {
		t.Fatalf("%q, %v; log %s", text, isErr, out.String())
	}

	f, err := os.Open(filepath.Join(routes, "SimBrief.flightplan"))
	if err != nil {
		t.Fatal(err)
	}

	plans, _, err := flightplan.ParseRoutes(f, os.DirFS(aircraft))
	// Closed before the import again: Windows can't replace an open file.
	_ = f.Close()

	if err != nil {
		t.Fatal(err)
	}

	if r := plans[0]; len(r.Points) != 3 || r.VFR || r.Aircraft.Type != "DA40" ||
		r.AircraftFile == "" || r.CruiseProfile != "65 %" || !slices.Equal(r.Loads, []route.Load{
		{Name: "Main Fuel Tank", Fuel: true, Amount: 74},
		{Name: "Pilot", Amount: 80},
		{Name: "Front Passenger"},
		{Name: "Baggage", Amount: 5},
	}) {
		t.Errorf("route %+v", r)
	}

	if strings.Contains(out.String(), testSimBriefName) ||
		!strings.Contains(out.String(), `aircraft "Diamond DA40D" (D-EXXX)`) ||
		!strings.Contains(out.String(), " Cruise profile: 65 %, 115 kt at 3,500 ft, closest to") {
		t.Errorf("log %s", out.String())
	}

	// The record in SkyDemonConnect's folder has the file as the
	// import's, not the pilot's: its profile isn't taken again.
	_, err = os.Stat(filepath.Join(s.appDir, simbriefRecordFile))
	if err != nil {
		t.Error(err)
	}

	text, isErr = s.now(t.Context())
	if isErr || text != want {
		t.Errorf("again: %q, %v", text, isErr)
	}

	// A route the pilot saved with the aircraft: its cruise profile.
	mine := filepath.Join(routes, "Mine.flightplan")

	err = os.WriteFile(mine, []byte(`<DivelementsFlightPlanner><AircraftReference `+
		`Name="Diamond DA40D" Registration="D-EXXX" /><PrimaryRoute CruiseProfile="55 %" `+
		`Start="N500000.00 E0080000.00" /></DivelementsFlightPlanner>`), 0o600)
	if err != nil {
		t.Fatal(err)
	}

	text, isErr = s.now(t.Context())
	if want := "Cruise profile: 55 %, 108 kt at 3,500 ft, as your newest route with " +
		"Diamond DA40D (D-EXXX)." + testDefaultsText +
		servedText; isErr || !strings.HasSuffix(text, want) ||
		!strings.Contains(out.String(), "simbrief: the newest route with that aircraft, "+
			mine+`, names cruise profile "55 %"`+"\n") {
		t.Errorf("the pilot's: %q, want %q\n%s", text, want, out)
	}

	err = os.Remove(mine)
	if err != nil {
		t.Fatal(err)
	}

	// Of an aircraft without cruise profiles, none is told.
	err = os.WriteFile(filepath.Join(aircraft, "Diamond DA40D (D-EXXX).aircraft"),
		[]byte(`<Aircraft Name="Diamond DA40D" Registration="D-EXXX" FuelType="MoDiesel">`+
			`<LoadingPoints><FuelLoadingPoint Name="Main Fuel Tank" Capacity="150" />`+
			`<LoadingPoint Name="Pilot" DefaultValue="80" /><LoadingPoint Name="Front Passenger" />`+
			`<LoadingPoint Name="Baggage" /></LoadingPoints></Aircraft>`), 0o600)
	if err != nil {
		t.Fatal(err)
	}

	text, isErr = s.now(t.Context())
	if want := "open it in SkyDemon. SID NVO1A (runway 14L)." + testDefaultsText; isErr ||
		!strings.HasSuffix(text, want+servedText) {
		t.Errorf("no cruise profiles: %q, want %q", text, want)
	}
}

// SimBrief's fuel and payload go into the route's weight and balance, in
// litres by the fuel's density, its first passenger the pilot, as its
// empty weight is SkyDemon's, without the crew, and the tray and the log
// say so.
func TestSimBriefImportLoads(t *testing.T) {
	t.Parallel()

	var withAlternate atomic.Bool

	s, routes, out := testImport(t, testSimBriefName, func() (*simbrief.Plan, error) {
		p := testSimBriefPlan()
		p.Fuel = simbrief.Fuel{Kg: 50.4, Known: true}
		p.Payload = simbrief.Payload{
			Passengers: 2, PassengerKg: 80, CargoKg: 15, OEWKg: 760.4, Known: true,
			OEWKnown: true,
		}

		if withAlternate.Load() {
			p.Alternate = &simbrief.Alternate{
				Ident: "EDDL", LevelFt: 3000,
				Points: []simbrief.Point{
					p.Points[len(p.Points)-1],
					{Ident: "EDDL", Lat: 51.289453, Lon: 6.766775, Type: "Aerodrome"},
				},
			}
			p.LandingFuel = simbrief.Fuel{Kg: 42, Known: true}
		}

		return p, nil
	})

	aircraft := filepath.Join(filepath.Dir(routes), "Aircraft")

	err := os.MkdirAll(aircraft, 0o700)
	if err == nil {
		err = os.MkdirAll(routes, 0o700)
	}

	if err == nil {
		err = os.WriteFile(filepath.Join(aircraft, "Diamond DA40D (D-EXXX).aircraft"),
			[]byte(`<Aircraft Name="Diamond DA40D" Registration="D-EXXX" Type="DA40" `+
				`FuelType="MoDiesel" FuelMeasurementType="Volume" EmptyWeight="760">`+
				`<LoadingPoints>`+
				`<FuelLoadingPoint Name="Main Fuel Tank" Capacity="77" Unusable="3" `+
				`DefaultValue="74" />`+
				`<LoadingPoint Name="Pilot" DefaultValue="90" />`+
				`<LoadingPoint Name="Front Passenger" />`+
				`<LoadingPoint Name="Baggage" DefaultValue="5" /></LoadingPoints></Aircraft>`),
			0o600)
	}

	if err != nil {
		t.Fatal(err)
	}

	// 50.4 kg of diesel at 0.84 kg/L, and the tank's unusable fuel.
	want := " SID NVO1A (runway 14L). Fuel and payload from SimBrief: 50.4 kg (60 L) plus " +
		"its 3 L unusable, 2 passengers of 80 kg, the pilot among them, 15 kg of baggage."

	text, isErr := s.now(t.Context())
	if isErr || !strings.HasSuffix(text, want+servedText) ||
		!strings.Contains(out.String(), want+"\n") {
		t.Fatalf("%q, %v; log %s", text, isErr, out.String())
	}

	f, err := os.Open(filepath.Join(routes, "SimBrief.flightplan"))
	if err != nil {
		t.Fatal(err)
	}

	plans, _, err := flightplan.ParseRoutes(f, os.DirFS(aircraft))
	_ = f.Close()

	if err != nil || len(plans) != 1 || !slices.Equal(plans[0].Loads, []route.Load{
		{Name: "Main Fuel Tank", Fuel: true, Amount: 63},
		{Name: "Pilot", Amount: 80},
		{Name: "Front Passenger", Amount: 80},
		{Name: "Baggage", Amount: 15},
	}) || strings.Contains(out.String(), "PlannedFuel") {
		t.Errorf("routes %+v, %v", plans, err)
	}

	// Of tanks that hold different amounts, the log says PlannedFuel is
	// the first's, of the route and of its alternate, of 50 L; the box
	// doesn't.
	withAlternate.Store(true)

	err = os.WriteFile(filepath.Join(aircraft, "Diamond DA40D (D-EXXX).aircraft"),
		[]byte(`<Aircraft Name="Diamond DA40D" Registration="D-EXXX" Type="DA40" `+
			`FuelType="MoDiesel" FuelMeasurementType="Volume" EmptyWeight="760">`+
			`<LoadingPoints><FuelLoadingPoint Name="Main Tank" Capacity="40" />`+
			`<FuelLoadingPoint Name="Aux Tank" Capacity="40" />`+
			`<LoadingPoint Name="Pilot" DefaultValue="90" /></LoadingPoints></Aircraft>`), 0o600)
	if err != nil {
		t.Fatal(err)
	}

	text, isErr = s.now(t.Context())
	if isErr || strings.Contains(text, "PlannedFuel") || !strings.Contains(out.String(),
		"simbrief: the route's weight and balance: the tanks hold different amounts, so "+
			"PlannedFuel is the first tank's, 40: how SkyDemon takes that is UNCONFIRMED\n") ||
		!strings.Contains(out.String(), "simbrief: the alternate's weight and balance: the "+
			"tanks hold different amounts, so PlannedFuel is the first tank's, 40: how "+
			"SkyDemon takes that is UNCONFIRMED\n") {
		t.Errorf("tanks apart: %q; log %s", text, out)
	}

	// Of tanks alike, the alternate's, 25 L each, isn't logged; the
	// route's, 25 and 35 L, is.
	alternates := strings.Count(out.String(), "alternate's weight and balance")
	routesLogged := strings.Count(out.String(), "route's weight and balance")

	err = os.WriteFile(filepath.Join(aircraft, "Diamond DA40D (D-EXXX).aircraft"),
		[]byte(`<Aircraft Name="Diamond DA40D" Registration="D-EXXX" Type="DA40" `+
			`FuelType="MoDiesel" FuelMeasurementType="Volume" EmptyWeight="760">`+
			`<LoadingPoints><FuelLoadingPoint Name="Main Tank" Capacity="25" />`+
			`<FuelLoadingPoint Name="Aux Tank" Capacity="40" />`+
			`<LoadingPoint Name="Pilot" DefaultValue="90" /></LoadingPoints></Aircraft>`), 0o600)
	if err != nil {
		t.Fatal(err)
	}

	_, _ = s.now(t.Context())
	if strings.Count(out.String(), "alternate's weight and balance") != alternates ||
		strings.Count(out.String(), "route's weight and balance") != routesLogged+1 {
		t.Errorf("alternate alike: log %s", out)
	}
}

// typeImport is an import of plan, of SkyDemon's aircraft of D-EGRU, a
// Bonanza and a C182, and the pilot's newest route, with the Bonanza.
type typeImport struct {
	s                *Import
	routes, aircraft string
	out              *testutil.Buffer
	plan             *simbrief.Plan
}

// newTypeImport is a typeImport of testSimBriefPlan.
func newTypeImport(t *testing.T) *typeImport {
	t.Helper()

	imp := &typeImport{plan: testSimBriefPlan()}

	var routes string

	imp.s, routes, imp.out = testImport(t, testSimBriefName, func() (*simbrief.Plan, error) {
		p := *imp.plan

		return &p, nil
	})
	imp.routes, imp.aircraft = routes, filepath.Join(filepath.Dir(routes), "Aircraft")
	aircraft := imp.aircraft

	err := os.MkdirAll(aircraft, 0o700)
	if err == nil {
		err = os.MkdirAll(routes, 0o700)
	}

	for _, f := range []struct{ path, data string }{
		{
			filepath.Join(aircraft, "Beechcraft Bonanza (D-EGRU).aircraft"),
			`<Aircraft Name="Beechcraft Bonanza" Registration="D-EGRU" Type="BE36" ` +
				`FuelMeasurementType="Volume" FuelMeasurementVolumeType="USGallons">` +
				`<LoadingPoints><FuelLoadingPoint Name="Tanks" DefaultValue="280" />` +
				`<LoadingPoint Name="Pilot" DefaultValue="90" /></LoadingPoints>` +
				`<CruiseProfiles><CruiseProfile Name="Fast" AirspeedType="True" Airspeed="165" />` +
				`<CruiseProfile Name="Slow" AirspeedType="True" Airspeed="150" />` +
				`</CruiseProfiles></Aircraft>`,
		},
		{
			filepath.Join(aircraft, "Cessna 182 (D-EGRU).aircraft"),
			`<Aircraft Name="Cessna 182" Registration="D-EGRU" Type="C182" ` +
				`FuelMeasurementType="Volume" FuelMeasurementVolumeType="Litres">` +
				`<LoadingPoints><FuelLoadingPoint Name="Left" DefaultValue="100" />` +
				`<LoadingPoint Name="Front" DefaultValue="80" /></LoadingPoints>` +
				`<CruiseProfiles><CruiseProfile Name="Fast" AirspeedType="True" Airspeed="140" />` +
				`<CruiseProfile Name="Slow" AirspeedType="True" Airspeed="110" />` +
				`</CruiseProfiles></Aircraft>`,
		},
		// The pilot's newest route, with the Bonanza: not the Cessna's.
		{
			filepath.Join(routes, "Bonanza.flightplan"),
			`<DivelementsFlightPlanner><AircraftReference Name="Beechcraft Bonanza" ` +
				`Registration="D-EGRU" /><PrimaryRoute CruiseProfile="Slow" ` +
				`Start="N500000.00 E0080000.00" /></DivelementsFlightPlanner>`,
		},
	} {
		if err == nil {
			err = os.WriteFile(f.path, []byte(f.data), 0o600)
		}
	}

	if err != nil {
		t.Fatal(err)
	}

	return imp
}

// saved are the routes of the file the import saved, what for.
func (imp *typeImport) saved(t *testing.T, what string) []flightplan.Route {
	t.Helper()

	f, err := os.Open(filepath.Join(imp.routes, "SimBrief.flightplan"))
	if err != nil {
		t.Fatal(err)
	}

	plans, _, err := flightplan.ParseRoutes(f, os.DirFS(imp.aircraft))
	// Closed before the import again: Windows can't replace an open
	// file.
	_ = f.Close()

	if err != nil {
		t.Fatalf("%s: %v", what, err)
	}

	return plans
}

// Of SkyDemon's aircraft of the plan's registration, the one of its type
// is the route's, with its loading, fuel unit and cruise profiles, not
// another one's newest route's; without the type, the first by its
// file's name, and the tray says so. Of none of the registration, the
// only one of the type.
func TestSimBriefImportAircraftType(t *testing.T) {
	t.Parallel()

	imp := newTypeImport(t)
	plan, out, aircraft := imp.plan, imp.out, imp.aircraft
	plan.Registration, plan.AircraftType, plan.CruiseKt = "DEGRU", "C182", 135

	text, isErr := imp.s.now(t.Context())
	if want := " SID NVO1A (runway 14L). Cruise profile: Fast, 140 kt at 3,500 ft, closest " +
		"to SimBrief's 135 kt." + testDefaultsText + servedText; isErr || !strings.HasSuffix(text, want) {
		t.Errorf("the C182: %q, want %q", text, want)
	}

	if r := imp.saved(t, "the C182")[0]; r.Aircraft.Name != "Cessna 182" ||
		r.Aircraft.Type != "C182" || r.FuelShown != "L" || r.CruiseProfile != "Fast" ||
		!slices.Equal(r.Loads, []route.Load{
			{Name: "Left", Fuel: true, Amount: 100}, {Name: "Front", Amount: 80},
		}) {
		t.Errorf("the C182: route %+v", r)
	}

	if !strings.Contains(out.String(),
		`aircraft "Cessna 182" (D-EGRU), C182 as the plan's, of 2 with D-EGRU, saved as`) {
		t.Errorf("the C182: log %s", out)
	}

	// Without the plan's type, the first by its file's name, with its
	// newest route's profile.
	plan.AircraftType = ""

	text, isErr = imp.s.now(t.Context())
	if want := " SID NVO1A (runway 14L). The route has SkyDemon's Beechcraft Bonanza, the " +
		"first of its 2 aircraft of D-EGRU, as SimBrief's plan gives no type: pick yours in " +
		"SkyDemon if it isn't. Cruise profile: Slow, 150 kt at 3,500 ft, as your newest " +
		"route with Beechcraft Bonanza (D-EGRU)." + testDefaultsText + servedText; isErr ||
		!strings.HasSuffix(text, want) {
		t.Errorf("no type: %q, want %q", text, want)
	}

	if r := imp.saved(t, "no type")[0]; r.Aircraft.Name != "Beechcraft Bonanza" ||
		r.FuelShown != "USG" {
		t.Errorf("no type: route %+v", r)
	}

	if !strings.Contains(out.String(), `aircraft "Beechcraft Bonanza" (D-EGRU), the first by `+
		`its file's name of 2 with D-EGRU, the plan gives no type, saved as`) {
		t.Errorf("no type: log %s", out)
	}

	// Of another type, the same.
	plan.AircraftType = "PA28"

	text, isErr = imp.s.now(t.Context())
	if want := "the first of its 2 aircraft of D-EGRU, as none is of type PA28: pick yours"; isErr ||
		!strings.Contains(text, want) ||
		!strings.Contains(out.String(), "of 2 with D-EGRU, none of type PA28, saved as") {
		t.Errorf("another type: %q, want %q\n%s", text, want, out)
	}

	// SimBrief's default airframe: the only C182, whatever its
	// registration.
	plan.Registration, plan.AircraftType = "N182SB", "C182"

	text, isErr = imp.s.now(t.Context())
	if want := " SID NVO1A (runway 14L). The route has SkyDemon's only C182, Cessna 182 " +
		"(D-EGRU), as none has SimBrief's registration N182SB: pick yours in SkyDemon if it " +
		"isn't. Cruise profile: Fast"; isErr || !strings.Contains(text, want) ||
		!strings.Contains(out.String(), `aircraft "Cessna 182" (D-EGRU), the only C182, none `+
			`with N182SB, saved as`) {
		t.Errorf("by type alone: %q, want %q\n%s", text, want, out)
	}

	if r := imp.saved(t, "by type alone")[0]; r.Aircraft.Name != "Cessna 182" {
		t.Errorf("by type alone: route %+v", r)
	}

	// Of a plan without a registration, the same.
	plan.Registration = ""

	text, isErr = imp.s.now(t.Context())
	if want := "SkyDemon's only C182, Cessna 182 (D-EGRU), as SimBrief's plan gives no " +
		"registration: pick yours"; isErr || !strings.Contains(text, want) ||
		!strings.Contains(out.String(), `aircraft "Cessna 182" (D-EGRU), the only C182, the `+
			`plan gives no registration, saved as`) {
		t.Errorf("no registration: %q, want %q\n%s", text, want, out)
	}

	// Of a type none is, none.
	plan.Registration, plan.AircraftType = "N182SB", "PA28"

	text, isErr = imp.s.now(t.Context())
	if isErr || !strings.HasSuffix(text, testNoAircraftText+servedText) ||
		!strings.Contains(out.String(), "no aircraft of its registration in "+aircraft+
			", and none or several of type PA28, saved as") {
		t.Errorf("none: %q\n%s", text, out)
	}
}

// An aircraft without a registration is named without one; the
// alternate's route is of the aircraft picked; a file that can't be read
// may be the one of the type: the box says so, and the type alone picks
// none.
func TestSimBriefImportAircraftTypeMore(t *testing.T) {
	t.Parallel()

	imp := newTypeImport(t)
	plan, out, aircraft := imp.plan, imp.out, imp.aircraft

	// An aircraft without a registration is named without one.
	err := os.WriteFile(filepath.Join(aircraft, "Piper Arrow.aircraft"),
		[]byte(`<Aircraft Name="Piper Arrow" Type="P28R" />`), 0o600)
	if err != nil {
		t.Fatal(err)
	}

	plan.Registration, plan.AircraftType = "N182SB", "P28R"

	text, isErr := imp.s.now(t.Context())
	if want := "SkyDemon's only P28R, Piper Arrow, as none has SimBrief's registration " +
		"N182SB: pick yours"; isErr || !strings.Contains(text, want) ||
		!strings.Contains(out.String(), `aircraft "Piper Arrow", the only P28R, none with `+
			`N182SB, saved as`) {
		t.Errorf("no registration of SkyDemon's: %q, want %q\n%s", text, want, out)
	}

	// The alternate's route is of the aircraft picked too.
	plan.Registration, plan.AircraftType, plan.CruiseKt = "D-EGRU", "C182", 135
	plan.Alternate = &simbrief.Alternate{
		Ident: "EDDL", LevelFt: 3000,
		Points: []simbrief.Point{
			plan.Points[len(plan.Points)-1],
			{Ident: "EDDL", Lat: 51.289453, Lon: 6.766775, Type: "Aerodrome"},
		},
	}

	text, isErr = imp.s.now(t.Context())
	if want := "The alternate's cruise profile: Fast, 140 kt at 3,000 ft."; isErr ||
		!strings.Contains(text, want) {
		t.Errorf("alternate: %q, want %q", text, want)
	}

	if r := imp.saved(t, "alternate"); len(r) != 2 || r[1].Aircraft.Name != "Cessna 182" ||
		r[1].CruiseProfile != "Fast" || !slices.Equal(r[1].Loads, r[0].Loads) ||
		r[0].Aircraft.Name != "Cessna 182" {
		t.Errorf("alternate: routes %+v", r)
	}

	// With a file that can't be read, which may be the aircraft of the
	// type, the box says so, and the type alone picks none.
	plan.Alternate = nil

	err = os.WriteFile(filepath.Join(aircraft, "broken.aircraft"), []byte(`<Aircraft`), 0o600)
	if err != nil {
		t.Fatal(err)
	}

	plan.AircraftType = "PA28"

	text, isErr = imp.s.now(t.Context())
	if want := "the first of its 2 aircraft of D-EGRU, as none that could be read is of type " +
		"PA28: pick yours"; isErr || !strings.Contains(text, want) ||
		!strings.Contains(out.String(), "of 2 with D-EGRU, none of type PA28 of the files "+
			"read, saved as") {
		t.Errorf("unread, another type: %q, want %q\n%s", text, want, out)
	}

	plan.Registration, plan.AircraftType = "N182SB", "C182"

	text, isErr = imp.s.now(t.Context())
	if isErr || !strings.HasSuffix(text, testNoAircraftText+servedText) ||
		!strings.Contains(out.String(), "no aircraft of its registration in "+aircraft+
			", nor by type C182 alone, as some files couldn't be read, saved as") {
		t.Errorf("unread, by type alone: %q\n%s", text, out)
	}
}

// Of SkyDemon's aircraft of the plan's registration, none of its type, the
// only one of its model is the route's, a Cessna T182T, Type T182, for
// SimBrief's C182, and the box and the log say so.
func TestSimBriefImportAircraftModel(t *testing.T) {
	t.Parallel()

	imp := newTypeImport(t)
	plan, out := imp.plan, imp.out

	err := os.Remove(filepath.Join(imp.aircraft, "Cessna 182 (D-EGRU).aircraft"))
	if err == nil {
		err = os.WriteFile(filepath.Join(imp.aircraft, "Cessna T182T (D-EGRU).aircraft"),
			[]byte(`<Aircraft Name="Cessna T182T" Registration="D-EGRU" Type="T182" />`), 0o600)
	}

	if err != nil {
		t.Fatal(err)
	}

	// A C82T and a T182 start with other letters, as of other makers:
	// of one model by the name, a Cessna's, only.
	for typ, like := range map[string]string{"C182": "T182", "C82T": `named "Cessna T182T"`} {
		plan.Registration, plan.AircraftType = "D-EGRU", typ

		text, isErr := imp.s.now(t.Context())
		if want := " SID NVO1A (runway 14L). The route has SkyDemon's Cessna T182T, of its 2 " +
			"aircraft of D-EGRU the one like SimBrief's " + typ + ": pick yours in SkyDemon " +
			"if it isn't."; isErr || !strings.Contains(text, want) ||
			!strings.Contains(out.String(), `aircraft "Cessna T182T" (D-EGRU), `+like+` like `+
				`the plan's `+typ+`, of 2 with D-EGRU, saved as`) {
			t.Errorf("%s: %q, want %q\n%s", typ, text, want, out)
		}

		if r := imp.saved(t, typ)[0]; r.Aircraft.Name != "Cessna T182T" {
			t.Errorf("%s: route %+v", typ, r)
		}
	}

	// Of its name alone, the log says so.
	err = os.WriteFile(filepath.Join(imp.aircraft, "Cessna T182T (D-EGRU).aircraft"),
		[]byte(`<Aircraft Name="Cessna T182T" Registration="D-EGRU" />`), 0o600)
	if err != nil {
		t.Fatal(err)
	}

	plan.AircraftType = "C182"

	text, isErr := imp.s.now(t.Context())
	if isErr || !strings.Contains(out.String(), `aircraft "Cessna T182T" (D-EGRU), named `+
		`"Cessna T182T" like the plan's C182, of 2 with D-EGRU, saved as`) {
		t.Errorf("by its name: %q\n%s", text, out)
	}

	// The Bonanza is never of a C182's model: of another type, the first.
	plan.AircraftType = "PA28"

	text, isErr = imp.s.now(t.Context())
	if isErr || !strings.Contains(text, "SkyDemon's Beechcraft Bonanza, the first of its 2") {
		t.Errorf("another type: %q", text)
	}
}

// Of SkyDemon's aircraft of the plan's registration, several of its type,
// e.g. a profile for each of MSFS's variants of it, the first by its
// file's name is the route's, and the box and the log say so.
func TestSimBriefImportAircraftOfTypes(t *testing.T) {
	t.Parallel()

	imp := newTypeImport(t)
	plan, out := imp.plan, imp.out

	err := os.WriteFile(filepath.Join(imp.aircraft, "Cessna 182 G1000 (D-EGRU).aircraft"),
		[]byte(`<Aircraft Name="Cessna 182 G1000" Registration="D-EGRU" Type="C182" />`), 0o600)
	if err != nil {
		t.Fatal(err)
	}

	plan.Registration, plan.AircraftType = "D-EGRU", "C182"

	text, isErr := imp.s.now(t.Context())
	if want := " SID NVO1A (runway 14L). The route has SkyDemon's Cessna 182, the first of its " +
		"2 aircraft of D-EGRU of type C182: pick yours in SkyDemon if it isn't."; isErr ||
		!strings.Contains(text, want) ||
		!strings.Contains(out.String(), `aircraft "Cessna 182" (D-EGRU), the first by its `+
			`file's name of 2 of type C182, of 3 with D-EGRU, saved as`) {
		t.Errorf("%q, want %q\n%s", text, want, out)
	}

	if r := imp.saved(t, "two of the type")[0]; r.Aircraft.Name != "Cessna 182" {
		t.Errorf("route %+v", r)
	}
}

// A record that can't be written doesn't keep an import from replacing
// the file the import before wrote.
func TestSimBriefImportUnrecorded(t *testing.T) {
	t.Parallel()

	s, routes, _ := testImport(t, testSimBriefName, func() (*simbrief.Plan, error) {
		return testSimBriefPlan(), nil
	})

	err := os.MkdirAll(routes, 0o700)
	if err != nil {
		t.Fatal(err)
	}

	// The record can't be written: its name is a folder's.
	err = os.Mkdir(filepath.Join(s.appDir, simbriefRecordFile), 0o700)
	if err != nil {
		t.Fatal(err)
	}

	for range 2 {
		text, isErr := s.now(t.Context())
		if isErr || text != fmt.Sprintf(savedText, "EDDK–EDLN", "SimBrief.flightplan")+
			testNoAircraftText+servedText ||
			!slices.Equal(testutil.Files(t, routes), []string{"SimBrief.flightplan"}) {
			t.Errorf("%q, %v, %v", text, isErr, testutil.Files(t, routes))
		}
	}

	// An alternate is then handed out as any route: the text says so.
	s.latest = func(context.Context, simbrief.User) (*simbrief.Plan, error) {
		p := testSimBriefPlan()
		p.Alternate = &simbrief.Alternate{
			Ident: "EDDL", LevelFt: 3000,
			Points: []simbrief.Point{
				p.Points[len(p.Points)-1],
				{Ident: "EDDL", Lat: 51.289453, Lon: 6.766775, Type: "Aerodrome"},
			},
		}

		return p, nil
	}

	text, isErr := s.now(t.Context())
	if want := " The alternate EDDL is its second route, from EDLN." + unrecordedText +
		servedText; isErr || !strings.HasSuffix(text, want) {
		t.Errorf("alternate: %q, want …%q", text, want)
	}
}

// One import runs at a time; a click meanwhile is told so. Once closed,
// nothing more is imported, and close waits for the one running, which
// it ends, without telling the tray.
func TestSimBriefImportOnce(t *testing.T) {
	t.Parallel()

	started := make(chan struct{})

	s, _, out := testImport(t, testSimBriefName, nil)
	s.latest = func(ctx context.Context, _ simbrief.User) (*simbrief.Plan, error) {
		close(started)
		<-ctx.Done()

		return nil, ctx.Err()
	}

	var (
		toldMu sync.Mutex
		told   []string
	)

	report := func(text string, _ bool) {
		toldMu.Lock()
		defer toldMu.Unlock()

		told = append(told, text)
	}

	s.routes = func() (string, error) { return s.appDir, nil }

	s.start(report)
	<-started
	s.start(report)

	s.Close()
	s.start(report)

	toldMu.Lock()
	defer toldMu.Unlock()

	// The import close ended is only logged: the app is stopping.
	if len(told) != 1 || told[0] != importingText ||
		!strings.Contains(out.String(), "simbrief: not shown, stopping: "+
			"Couldn't get your latest plan from SimBrief: context canceled") {
		t.Errorf("told %q, log %s", told, out.String())
	}
}

// An import started from the tray tells what happened once it is done,
// and then lets the next one start.
func TestSimBriefImportStart(t *testing.T) {
	t.Parallel()

	s, routes, _ := testImport(t, testSimBriefName, func() (*simbrief.Plan, error) {
		return testSimBriefPlan(), nil
	})

	err := os.MkdirAll(routes, 0o700)
	if err != nil {
		t.Fatal(err)
	}

	type note struct {
		text  string
		isErr bool
	}

	told := make(chan note, 1)
	report := func(text string, isErr bool) { told <- note{text: text, isErr: isErr} }

	// With SkyDemon routes on, the plan saved is the route served; off,
	// it is only saved.
	for _, served := range []bool{true, false} {
		s.served = served
		s.start(report)

		want := fmt.Sprintf(
			savedText,
			"EDDK–EDLN",
			"SimBrief.flightplan",
		) + testNoAircraftText
		if served {
			want += servedText
		}

		if n := <-told; n.isErr || n.text != want {
			t.Errorf("told %+v, want %q", n, want)
		}

		// The import ended: the next isn't told one is running.
		s.work.Wait()

		s.mu.Lock()
		running := s.cancel != nil
		s.mu.Unlock()

		if running {
			t.Error("still running after it told")
		}
	}

	s.Close()
}

// trayImport is an import of the tray's of plan, whose files shown and
// boxes boxed are noted, see forTray.
type trayImport struct {
	s            *Import
	plan         *simbrief.Plan
	routes, file string
	shown, boxed []string
}

// newTrayImport is a trayImport of a plan made now, without SID and STAR,
// with SkyDemon routes off and MSFS running.
func newTrayImport(t *testing.T) *trayImport {
	t.Helper()

	imp := &trayImport{plan: planMade("7", time.Now())}
	imp.plan.Procedures = simbrief.Procedures{}

	s, routes, _ := testImport(t, testSimBriefName, func() (*simbrief.Plan, error) {
		p := *imp.plan

		return &p, nil
	})
	s.notices = newNoticeHub(func() bool { return true }, s.log)
	s.served = false
	s.show = func(path string) error {
		imp.shown = append(imp.shown, path)

		return nil
	}

	err := os.MkdirAll(routes, 0o700)
	if err != nil {
		t.Fatal(err)
	}

	imp.s, imp.routes, imp.file = s, routes, filepath.Join(routes, simbrief.FileName)

	return imp
}

// run runs the import, and waits for it.
func (imp *trayImport) run() {
	imp.s.ForTray(
		func(text string, isErr bool) { imp.boxed = append(imp.boxed, fmt.Sprint(text, isErr)) },
		func(text, folder string) { imp.boxed = append(imp.boxed, folder+": "+text) },
	)
	imp.s.work.Wait()
}

// Import latest SimBrief plan of the tray tells a plan saved, or the
// pilot's changes kept, in a balloon whose click shows the file in
// Explorer, a reply also while MSFS runs, where the text fits one whole
// and doesn't warn that the plan may not be the one wanted.
func TestSimBriefImportForTray(t *testing.T) {
	t.Parallel()

	imp := newTrayImport(t)
	imp.run()

	b := hubOf(imp.s).next()
	if b == nil || b.Title != importTitle || b.Warning || len(b.Text) >= tray.MaxBalloon ||
		!strings.HasPrefix(b.Text, "Saved SimBrief's plan EDDK–EDLN") ||
		strings.HasSuffix(b.Text, "…") || b.Show == nil || imp.boxed != nil {
		t.Fatalf("saved: %+v, boxed %q", b, imp.boxed)
	}

	err := b.Show()
	if err != nil || len(imp.shown) != 1 || imp.shown[0] != imp.file {
		t.Errorf("shown %q, %v", imp.shown, err)
	}

	// Changed in SkyDemon: kept, and the watch doesn't tell it again.
	err = os.WriteFile(imp.file, []byte("<DivelementsFlightPlanner />"), 0o600)
	if err != nil {
		t.Fatal(err)
	}

	imp.run()

	b = hubOf(imp.s).next()
	if seen, _ := imp.s.lastSeen(); b == nil || !strings.Contains(b.Text, "you changed it") ||
		b.Show == nil || !seen.Kept || imp.boxed != nil {
		t.Fatalf("kept: %+v, seen %+v, boxed %q", b, seen, imp.boxed)
	}

	imp.s.show = func(string) error { return errTestOffline }

	err = imp.s.showing(imp.file)()
	if !errors.Is(err, errTestOffline) || imp.s.showing("") != nil {
		t.Errorf("showing: %v", err)
	}
}

// What doesn't fit a balloon whole, or warns that the plan may not be
// the one wanted, is the box, which offers to open the folder; an error
// is a box too, through report.
func TestSimBriefImportForTrayBoxed(t *testing.T) {
	t.Parallel()

	imp := newTrayImport(t)

	for _, long := range []bool{true, false} {
		*imp.plan = *planMade("8", time.Now().Add(-13*time.Hour))
		imp.plan.Procedures = simbrief.Procedures{}
		imp.s.served = long

		if long {
			*imp.plan = *planMade("9", time.Now())
		}

		imp.boxed = nil
		imp.run()

		if b := hubOf(imp.s).next(); b != nil || len(imp.boxed) != 1 ||
			!strings.HasPrefix(imp.boxed[0], imp.routes+": ") ||
			strings.Contains(imp.boxed[0], "…") {
			t.Errorf("long %v: %+v, boxed %q", long, b, imp.boxed)
		}
	}

	err := os.Remove(filepath.Join(imp.s.appDir, UserFile))
	if err != nil {
		t.Fatal(err)
	}

	imp.boxed = nil
	imp.run()

	if b := hubOf(imp.s).next(); b != nil || len(imp.boxed) != 1 ||
		imp.boxed[0] != userErrText(ErrNoUserFile)+"true" {
		t.Errorf("error: %+v, boxed %q", b, imp.boxed)
	}
}

// A write denied in SkyDemon's Routes folder in Documents, as
// Controlled folder access does, says how to allow the app.
func TestSimBriefImportBlocked(t *testing.T) {
	t.Parallel()

	s, routes, _ := testImport(t, testSimBriefName, func() (*simbrief.Plan, error) {
		return testSimBriefPlan(), nil
	})

	err := os.MkdirAll(routes, 0o700)
	if err != nil {
		t.Fatal(err)
	}

	testutil.ReadOnly(t, routes)

	text, isErr := s.now(t.Context())
	if !isErr || !strings.HasPrefix(text, "Couldn't save the plan to SkyDemon's Routes folder: ") ||
		!strings.HasSuffix(text, "."+userfolders.BlockedHint) {
		t.Errorf("%q", text)
	}
}

// The EFB app's import saves as the tray's does, and says the same, as
// its answer; why not is the error, as the tray says it.
func TestSimBriefImportForEFB(t *testing.T) {
	t.Parallel()

	s, routes, out := testImport(t, testSimBriefName, func() (*simbrief.Plan, error) {
		return testSimBriefPlan(), nil
	})

	docs, _ := s.docs()
	inDocs := filepath.Join(userfolders.DocumentsName, "SkyDemon", "Routes")

	text, err := s.ForEFB(t.Context())
	if err == nil || text != "" ||
		!strings.HasPrefix(err.Error(), "SkyDemon's Routes folder isn't there: ") ||
		!strings.Contains(err.Error(), inDocs) || strings.Contains(err.Error(), docs) {
		t.Errorf("no folder: %q, %v", text, err)
	}

	err = os.MkdirAll(routes, 0o700)
	if err != nil {
		t.Fatal(err)
	}

	text, err = s.ForEFB(t.Context())
	if err != nil || text != fmt.Sprintf(savedText, "EDDK–EDLN", "SimBrief.flightplan")+
		testNoAircraftText+servedText {
		t.Errorf("saved: %q, %v", text, err)
	}

	if strings.Count(out.String(), "simbrief: the EFB app asked for the latest plan") != 2 ||
		strings.Contains(out.String(), testSimBriefName) {
		t.Errorf("log %s", out.String())
	}

	// Without a user, the tray's text, which sends the pilot to its
	// Settings.
	err = os.Remove(filepath.Join(s.appDir, UserFile))
	if err != nil {
		t.Fatal(err)
	}

	_, err = s.ForEFB(t.Context())
	if err == nil || err.Error() !=
		"No SimBrief user set up: type it in Settings… in the tray menu." {
		t.Errorf("no user: %v", err)
	}
}

// An import, the EFB app's or the tray's, of the plan SimBrief.flightplan
// holds already, which the pilot changed since, e.g. saved in SkyDemon
// with another level, keeps the pilot's file and says so; a newer plan
// replaces it, as ever.
func TestSimBriefImportKeepsEdited(t *testing.T) {
	t.Parallel()

	plan := testSimBriefPlan()
	plan.ID, plan.Generated = "196259292", time.Now().Add(-time.Hour)

	s, routes, out := testImport(t, testSimBriefName, func() (*simbrief.Plan, error) {
		p := *plan

		return &p, nil
	})

	err := os.MkdirAll(routes, 0o700)
	if err != nil {
		t.Fatal(err)
	}

	_, err = s.ForEFB(t.Context())
	if err != nil {
		t.Fatal(err)
	}

	path := filepath.Join(routes, simbrief.FileName)
	edited := []byte(`<DivelementsFlightPlanner><PrimaryRoute Level="11000" />` +
		`</DivelementsFlightPlanner>`)

	err = os.WriteFile(path, edited, 0o600)
	if err != nil {
		t.Fatal(err)
	}

	want := "SimBrief's plan EDDK–EDLN is already imported as SimBrief.flightplan, and you " +
		"changed it in SkyDemon since: yours is kept. A newer plan from SimBrief replaces it."

	text, err := s.ForEFB(t.Context())
	if err != nil || text != want {
		t.Errorf("EFB: %q, %v", text, err)
	}

	text, isErr := s.now(t.Context())
	if isErr || text != want {
		t.Errorf("tray: %q, %v", text, isErr)
	}

	b, err := os.ReadFile(path)
	if err != nil || !bytes.Equal(b, edited) ||
		strings.Count(out.String(), "simbrief: plan 196259292 EDDK–EDLN not saved again: "+
			"SimBrief.flightplan holds it, changed since it was written") != 2 {
		t.Fatalf("kept: %q, %v\n%s", b, err, out)
	}

	plan.Generated = time.Now()

	text, err = s.ForEFB(t.Context())
	if err != nil || !strings.HasPrefix(text, "Saved SimBrief's plan EDDK–EDLN") {
		t.Errorf("newer: %q, %v", text, err)
	}

	b, err = os.ReadFile(path)
	if err != nil || bytes.Equal(b, edited) {
		t.Errorf("newer, kept: %q, %v", b, err)
	}
}

// The EFB app is told no path that holds the Windows user name: the
// Documents folder, SkyDemonConnect's own and the profile, also as long
// paths, are named as Windows' variables name them.
func TestSimBriefImportEFBText(t *testing.T) {
	t.Parallel()

	s, _, _ := testImport(t, testSimBriefName, nil)
	home := filepath.Dir(s.appDir)
	docs, _ := s.docs()
	s.home = func() (string, error) { return home, nil }

	for _, tc := range []struct{ in, want string }{
		{"open " + filepath.Join(docs, "SkyDemon", "Routes", "x"), "open " +
			filepath.Join(userfolders.DocumentsName, "SkyDemon", "Routes", "x")},
		{`\\?\` + docs + ": denied", userfolders.DocumentsName + ": denied"},
		{"read " + filepath.Join(s.appDir, UserFile), "read " +
			filepath.Join(userfolders.LocalAppName, UserFile)},
		{`\\?\` + s.appDir, userfolders.LocalAppName},
		// Typed in another case, as Windows takes it.
		{"open " + strings.ToUpper(docs) + "x", "open " + userfolders.DocumentsName + "x"},
		{"stat " + filepath.Join(home, "Desktop"), "stat " + filepath.Join(userfolders.ProfileName, "Desktop")},
		{`\\?\` + home, userfolders.ProfileName},
		{"no path", "no path"},
	} {
		if got := s.efbText(tc.in); got != tc.want {
			t.Errorf("%q: %q, want %q", tc.in, got, tc.want)
		}
	}

	// Without the folders known, the text as it is.
	s.appDir = ""
	s.docs = func() (string, error) { return "", userfolders.ErrNoAppDir }
	s.home = s.docs

	if got := s.efbText("open " + docs); got != "open "+docs {
		t.Errorf("unknown folders: %q", got)
	}
}

// One import runs at a time, the tray's or the EFB app's: either asked
// for meanwhile is told so. Once closed, the EFB app's imports nothing,
// and close waits for the one running, which it ends.
func TestSimBriefImportEFBOnce(t *testing.T) {
	t.Parallel()

	started := make(chan struct{}, 1)

	// Each import, once ended, waits for release before it returns, which
	// close waits for.
	release := make(chan struct{}, 2)
	release <- struct{}{} // the tray's

	var returned atomic.Bool

	s, _, _ := testImport(t, testSimBriefName, nil)
	s.routes = func() (string, error) { return s.appDir, nil }
	s.latest = func(ctx context.Context, _ simbrief.User) (*simbrief.Plan, error) {
		returned.Store(false)

		started <- struct{}{}

		<-ctx.Done()
		<-release
		returned.Store(true)

		return nil, ctx.Err()
	}

	told := make(chan string, 2)
	report := func(text string, _ bool) { told <- text }

	// The tray's runs: the EFB app's is refused.
	s.start(report)
	<-started

	_, err := s.ForEFB(t.Context())
	if !errors.Is(err, routeserver.ErrImporting) {
		t.Errorf("during the tray's: %v", err)
	}

	s.mu.Lock()
	s.cancel()
	s.mu.Unlock()

	if text := <-told; !strings.Contains(text, "context canceled") {
		t.Errorf("tray: %q", text)
	}

	s.work.Wait()

	// The EFB app's runs: the tray is told one runs, and close ends it,
	// returning once it returned.
	ended := make(chan error, 1)

	go func() {
		_, err := s.ForEFB(t.Context())
		ended <- err
	}()

	<-started
	s.start(report)

	if text := <-told; text != importingText {
		t.Errorf("tray during the EFB app's: %q", text)
	}

	closed := make(chan struct{})

	go func() {
		s.Close()
		close(closed)
	}()

	select {
	case <-closed:
		t.Error("close returned before the EFB app's import")
	case err := <-ended:
		t.Fatalf("the EFB app's import returned before it was released: %v", err)
	default:
	}

	release <- struct{}{}

	<-closed

	if !returned.Load() {
		t.Error("close returned before the EFB app's import")
	}

	err = <-ended
	if err == nil || !strings.Contains(err.Error(), "context canceled") {
		t.Errorf("ended: %v", err)
	}

	_, err = s.ForEFB(t.Context())
	if !errors.Is(err, routeserver.ErrStopping) {
		t.Errorf("closed: %v", err)
	}

	// Closing, before close waits for the work: none starts, as close
	// wouldn't end it.
	s, _, _ = testImport(t, testSimBriefName, nil)
	s.latest = func(context.Context, simbrief.User) (*simbrief.Plan, error) {
		t.Error("imported while closing")

		return nil, errTestOffline
	}
	s.closed = true

	_, err = s.ForEFB(t.Context())
	if !errors.Is(err, routeserver.ErrStopping) {
		t.Errorf("closing: %v", err)
	}
}

// An import that panics, which net/http recovers from, doesn't keep the
// next one from running, nor close from returning.
func TestSimBriefImportEFBPanics(t *testing.T) {
	t.Parallel()

	panicked := false

	s, routes, _ := testImport(t, testSimBriefName, func() (*simbrief.Plan, error) {
		if !panicked {
			panicked = true

			panic("latest")
		}

		return testSimBriefPlan(), nil
	})

	err := os.MkdirAll(routes, 0o700)
	if err != nil {
		t.Fatal(err)
	}

	func() {
		defer func() { _ = recover() }()

		_, _ = s.ForEFB(t.Context())
	}()

	_, err = s.ForEFB(t.Context())
	if !panicked || err != nil {
		t.Errorf("after a panic: %v", err)
	}

	s.Close()
}

// testNow is the time of the tests of the plan's age.
func testNow() time.Time { return time.Date(2026, 11, 28, 12, 0, 0, 0, time.UTC) }

// How long ago a plan was made, in whole minutes, hours up to two days,
// then days: ahead of the clock it is just now.
func TestAgeText(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		d    time.Duration
		want string
	}{
		{-time.Hour, "just now"},
		{0, "just now"},
		{59 * time.Second, "just now"},
		{time.Minute, "1 minute ago"},
		{59*time.Minute + 59*time.Second, "59 minutes ago"},
		{time.Hour, "1 hour ago"},
		{2*time.Hour + 59*time.Minute, "2 hours ago"},
		{47*time.Hour + 59*time.Minute, "47 hours ago"},
		{48 * time.Hour, "2 days ago"},
		{24*time.Hour*3 + 23*time.Hour, "3 days ago"},
	} {
		if got := ageText(tc.d); got != tc.want {
			t.Errorf("%v: %q, want %q", tc.d, got, tc.want)
		}
	}
}

// testFlight is the sim's aircraft at lat, lon, on the ground or not, ok
// if there is a flight.
func testFlight(lat, lon float64, onGround, ok bool) func() (position.Flight, bool) {
	return func() (position.Flight, bool) {
		return position.Flight{
			Sample: position.Sample{Lat: lat, Lon: lon, OnGround: onGround},
			Live:   true,
		}, ok
	}
}

// The text names the plan and its age; a plan older than 12 hours, or
// one whose departure is more than 5 NM from the aircraft on the ground,
// is warned of, first, and saved all the same.
func TestSimBriefImportCheck(t *testing.T) {
	t.Parallel()

	const (
		saved = "SimBrief's plan EDDK–EDLN, made %s, as SimBrief.flightplan"
		old   = "Check it is the plan you want: it is more than 12 hours old"
		away  = "the aircraft is on the ground 15.1 NM from EDDK, its departure"
	)

	// Bonn-Hangelar, 6 NM from Cologne, the departure: 0.08° north of it
	// are 4.8 NM, 0.25° just over 15 NM.
	bonnLat, bonnLon := 50.7689, 7.1633

	for _, tc := range []struct {
		name   string
		age    time.Duration
		flight func() (position.Flight, bool)
		want   string
		check  string
	}{
		{"new, no flight", 3 * time.Hour, nil, "3 hours ago", ""},
		{"12 hours", 12 * time.Hour, nil, "12 hours ago", ""},
		{"old", 12*time.Hour + time.Second, nil, "12 hours ago", old + "."},
		{"days old", 72 * time.Hour, nil, "3 days ago", old + "."},
		{
			"at the departure", time.Hour,
			testFlight(50.8659+0.08, 7.1427, true, true), "1 hour ago", "",
		},
		{
			"away", time.Hour, testFlight(50.8659+0.25, 7.1427, true, true), "1 hour ago",
			"Check it is the plan you want: " + away + ".",
		},
		{
			"old and away", 13 * time.Hour, testFlight(50.8659+0.25, 7.1427, true, true),
			"13 hours ago", old + ", and " + away + ".",
		},
		{"in the air", time.Hour, testFlight(bonnLat, bonnLon, false, true), "1 hour ago", ""},
		{"no flight", time.Hour, testFlight(bonnLat, bonnLon, true, false), "1 hour ago", ""},
		{"no position", time.Hour, testFlight(0, 0, true, true), "1 hour ago", ""},
		{"bad position", time.Hour, testFlight(95, 0, true, true), "1 hour ago", ""},
	} {
		s, routes, out := testImport(t, testSimBriefName, func() (*simbrief.Plan, error) {
			p := testSimBriefPlan()
			p.Generated = testNow().Add(-tc.age)

			return p, nil
		})
		s.clock = testNow
		s.flight = tc.flight

		err := os.MkdirAll(routes, 0o700)
		if err != nil {
			t.Fatal(err)
		}

		text, isErr := s.now(t.Context())

		want := "Saved " + fmt.Sprintf(saved, tc.want)
		if tc.check != "" {
			want = tc.check + " " + want
		}

		if isErr || !strings.HasPrefix(text, want) || strings.Count(text, "Check it") > 1 {
			t.Errorf("%s: %q, want %q", tc.name, text, want)
		}

		if tc.check != "" && !strings.Contains(out.String(), "simbrief: "+tc.check) {
			t.Errorf("%s: log %s", tc.name, out.String())
		}

		_, err = os.Stat(filepath.Join(routes, "SimBrief.flightplan"))
		if err != nil {
			t.Errorf("%s: not saved: %v", tc.name, err)
		}
	}
}

// The alternate is told: its route from the destination, its procedures,
// and with SkyDemon's aircraft its cruise profile and fuel, left on
// landing; one left out says why.
func TestAlternateText(t *testing.T) {
	t.Parallel()

	alt := &simbrief.Alternate{
		Ident: "EDDL", LevelFt: 3000,
		Procedures: simbrief.Procedures{STAR: "DOM1A", Via: "DOM"},
	}

	for _, tc := range []struct {
		name  string
		plan  simbrief.Plan
		found bool
		want  string
	}{
		{"none", simbrief.Plan{}, true, ""},
		{"other error", simbrief.Plan{AlternateErr: errTestOffline}, true, ""},
		{
			"left out", simbrief.Plan{AlternateErr: &simbrief.AlternateError{
				Ident: "EDDL", Err: errTestPosition,
			}}, true, " The alternate EDDL is left out: no valid position.",
		},
		{
			"no aircraft",
			simbrief.Plan{Destination: "EDLN", Alternate: alt},
			false,
			" The alternate EDDL is its second route, from EDLN, STAR DOM1A via DOM.",
		},
		{
			"cruise profile",
			simbrief.Plan{
				Destination: "EDLN", Alternate: &simbrief.Alternate{
					Ident:  "EDDL",
					Cruise: simbrief.Cruise{Profile: "65 %", Kt: 112.4, LevelFt: 2000},
				},
			},
			true,
			" The alternate EDDL is its second route, from EDLN. The alternate's cruise " +
				"profile: 65 %, 112 kt at 2,000 ft.",
		},
		{
			"cruise profile, no aircraft",
			simbrief.Plan{
				Destination: "EDLN", Alternate: &simbrief.Alternate{
					Ident: "EDDL", Cruise: simbrief.Cruise{Profile: "65 %", Kt: 112, LevelFt: 2000},
				},
			},
			false,
			" The alternate EDDL is its second route, from EDLN.",
		},
		{
			"aircraft, no cruise profile",
			simbrief.Plan{
				Destination: "EDLN", Alternate: &simbrief.Alternate{Ident: "EDDL"},
			},
			true,
			" The alternate EDDL is its second route, from EDLN.",
		},
	} {
		if got := alternateText(&tc.plan, tc.found); got != tc.want {
			t.Errorf("%s: %q, want %q", tc.name, got, tc.want)
		}
	}
}

// A plan with an alternate is saved with it as its second route, which
// the text names, and the log has the OFP's fields as read once.
func TestSimBriefImportAlternate(t *testing.T) {
	t.Parallel()

	s, routes, out := testImport(t, testSimBriefName, func() (*simbrief.Plan, error) {
		p := testSimBriefPlan()
		p.Alternate = &simbrief.Alternate{
			Ident: "EDDL", LevelFt: 3000,
			Points: []simbrief.Point{
				p.Points[len(p.Points)-1],
				{Ident: "EDDL", Lat: 51.289453, Lon: 6.766775, Type: "Aerodrome"},
			},
		}
		p.Read = "units kgs; alternate EDDL"
		p.Fuel = simbrief.Fuel{Kg: 84, Known: true}
		p.LandingFuel = simbrief.Fuel{Kg: 42, Known: true}

		return p, nil
	})

	err := os.MkdirAll(routes, 0o700)
	if err != nil {
		t.Fatal(err)
	}

	text, isErr := s.now(t.Context())
	if want := " SID NVO1A (runway 14L)." + noAircraftText +
		" The alternate EDDL is its second route, from EDLN."; isErr ||
		!strings.Contains(text, want) {
		t.Errorf("%q, want %q", text, want)
	}

	if strings.Count(out.String(), "simbrief: plan 1 as read: units kgs; alternate EDDL\n") != 1 {
		t.Errorf("log %s", out.String())
	}

	f, err := os.Open(filepath.Join(routes, "SimBrief.flightplan"))
	if err != nil {
		t.Fatal(err)
	}

	plans, _, err := flightplan.ParseRoutes(f, nil)
	_ = f.Close()

	// Without SkyDemon's aircraft, no cruise profile, as SkyDemon's first.
	if err != nil || len(plans) != 2 || plans[1].LevelFt != 3000 || len(plans[1].Points) != 2 ||
		plans[0].CruiseProfile != "" || plans[1].CruiseProfile != "" ||
		strings.Contains(text, "ruise profile") {
		t.Errorf("routes %+v, %v", plans, err)
	}

	// With SkyDemon's aircraft, the alternate has its own cruise profile,
	// and SimBrief's fuel at the destination; both SkyDemon's payload, as
	// the plan gives none.
	aircraft := filepath.Join(filepath.Dir(routes), "Aircraft")

	err = os.MkdirAll(aircraft, 0o700)
	if err == nil {
		err = os.WriteFile(filepath.Join(aircraft, "DA40.aircraft"),
			[]byte(`<Aircraft Name="Diamond DA40D" Registration="D-EXXX" FuelType="MoDiesel" `+
				`FuelMeasurementType="Volume"><LoadingPoints>`+
				`<FuelLoadingPoint Name="Main Fuel Tank" Capacity="150" DefaultValue="74" />`+
				`<LoadingPoint Name="Pilot" DefaultValue="80" /></LoadingPoints>`+
				`<CruiseProfiles><CruiseProfile Name="Cruise" AirspeedType="Indicated" `+
				`Airspeed="110" /></CruiseProfiles></Aircraft>`), 0o600)
	}

	if err != nil {
		t.Fatal(err)
	}

	// Its cruise profile at its own level: 110 KIAS at 3000 ft are 117
	// KTAS.
	text, isErr = s.now(t.Context())
	if isErr || !strings.HasSuffix(text, " Fuel from SimBrief: 84 kg (100 L). Payload: "+
		"SkyDemon's defaults, as SimBrief's plan gives no payload. The alternate EDDL is its "+
		"second route, from EDLN. The alternate's cruise profile: Cruise, 117 kt at "+
		"3,000 ft. The alternate's route has SimBrief's fuel at the destination: 42 kg "+
		"(50 L)."+servedText) {
		t.Fatalf("with the aircraft: %q", text)
	}

	f, err = os.Open(filepath.Join(routes, "SimBrief.flightplan"))
	if err != nil {
		t.Fatal(err)
	}

	plans, _, err = flightplan.ParseRoutes(f, os.DirFS(aircraft))
	_ = f.Close()

	loads := []route.Load{
		{Name: "Main Fuel Tank", Fuel: true, Amount: 100}, {Name: "Pilot", Amount: 80},
	}
	if err != nil || len(plans) != 2 || !slices.Equal(plans[0].Loads, loads) ||
		!slices.Equal(plans[1].Loads, []route.Load{
			{Name: "Main Fuel Tank", Fuel: true, Amount: 50}, {Name: "Pilot", Amount: 80},
		}) || plans[0].CruiseProfile != "Cruise" ||
		plans[1].CruiseProfile != "Cruise" {
		t.Errorf("with the aircraft: %+v, %v", plans, err)
	}

	// The route server never hands out the alternate by itself while its
	// points are as written, but another file's route of them.
	path := filepath.Join(routes, "SimBrief.flightplan")

	withheld := Withheld(s.appDir)
	if got := withheld(path, plans); !slices.Equal(got, []int{2}) ||
		Withheld("") != nil {
		t.Errorf("withheld %v", got)
	}

	if got := withheld(path+".old", plans); got != nil {
		t.Errorf("another file: withheld %v", got)
	}

	// Its routes are named after the plan's airports, not the file.
	if got := Named(s.appDir)(path); got != "SimBrief EDDK-EDLN" ||
		Named("") != nil || Named(s.appDir)(path+".old") != "" {
		t.Errorf("named %q", got)
	}
}

// A distance is rounded up to a tenth, so that one more than 5 NM never
// reads 5 NM.
func TestNMText(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		nm   float64
		want string
	}{
		{5.01, "5.1 NM"},
		{5.3, "5.3 NM"},
		{5.34, "5.4 NM"},
		{42, "42.0 NM"},
	} {
		if got := nmText(tc.nm); got != tc.want {
			t.Errorf("%v: %q, want %q", tc.nm, got, tc.want)
		}
	}
}

// A Config without what an import needs is refused, naming what it
// misses, rather than failing once used.
func TestNewIncomplete(t *testing.T) {
	t.Parallel()

	s, err := New(Config{Log: testutil.Log(t), Served: true})
	if s != nil || !errors.Is(err, ErrConfig) ||
		!strings.HasSuffix(err.Error(), ": no Docs, Home, Latest, Routes, Save, Show") {
		t.Errorf("%v, %v", s, err)
	}
}

package simbriefimport

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"io/fs"
	"log"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"testing/synctest"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/background"
	"github.com/saschagrunert/skydemon-connect/internal/balloon"
	"github.com/saschagrunert/skydemon-connect/internal/flightplan"
	"github.com/saschagrunert/skydemon-connect/internal/forms"
	"github.com/saschagrunert/skydemon-connect/internal/position"
	"github.com/saschagrunert/skydemon-connect/internal/prose"
	"github.com/saschagrunert/skydemon-connect/internal/route"
	"github.com/saschagrunert/skydemon-connect/internal/routeserver"
	"github.com/saschagrunert/skydemon-connect/internal/simbrief"
	"github.com/saschagrunert/skydemon-connect/internal/testutil"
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
		Docs:   func() (string, error) { return docs, nil },
		Home:   os.UserHomeDir,
		Served: true,
		MSFS:   func() bool { return false },
		Tell:   func(*balloon.Balloon, func() bool) {},
	})
	if err != nil {
		t.Fatal(err)
	}

	return s, routes, out
}

// now imports, asking as the tray does, and returns what to tell, with
// whether it is an error: nowFile as the tests ask.
func (s *Import) now(ctx context.Context) (string, bool) {
	out := s.nowFile(ctx, askTray)

	return out.text, out.isErr
}

// start is the tray's import, in the background, without its texts, see
// trayTell: it tells report what happened, with whether it is an error.
func (s *Import) start(report func(text string, isErr bool)) {
	s.startWith(askTray, func(out outcome) { report(out.text, out.isErr) })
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
	errTestNoDocs   = errors.New("no Documents folder")
)

// testDefaultsText tells of the loads of testSimBriefPlan, for SkyDemon's
// aircraft: its defaults, as the plan gives no fuel nor payload.
const testDefaultsText = " Fuel and payload: SkyDemon's defaults, as SimBrief's plan gives " +
	"neither."

// testNoAircraftText follows the saved text of testSimBriefPlan without
// SkyDemon's aircraft of its registration: its SID, and that it has none.
const testNoAircraftText = " SID NVO1A (runway 14L)." + noAircraftText

// testNoAircraftLines is testNoAircraftText as the tray's box and the EFB
// app have it, a line for each, the first testProceduresLine.
const testNoAircraftLines = "\n\n" + testProceduresLine + "\nNo aircraft of its registration in " +
	"SkyDemon: pick the aircraft in SkyDemon."

// testProceduresLine is the line of testSimBriefPlan's SID.
const testProceduresLine = "SID NVO1A (runway 14L)."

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

	// A Routes folder that is there, but can't be read, here a file, isn't
	// made by saving a route: it says so.
	file, routes, _ := testImport(t, testSimBriefName, func() (*simbrief.Plan, error) {
		return testSimBriefPlan(), nil
	})

	err := os.MkdirAll(filepath.Dir(routes), 0o700)
	if err == nil {
		err = os.WriteFile(routes, nil, 0o600)
	}

	if err != nil {
		t.Fatal(err)
	}

	if text, isErr := file.now(t.Context()); !isErr ||
		!strings.HasPrefix(text, "SkyDemon's Routes folder can't be read: ") ||
		strings.Contains(text, "Save a route") {
		t.Errorf("a file: %q, %v", text, isErr)
	}

	// Without a Documents folder, there is no Routes folder to read: it
	// isn't there.
	file.routes = func() (string, error) { return "", errTestNoDocs }

	if text, isErr := file.now(t.Context()); !isErr ||
		!strings.HasPrefix(text, "SkyDemon's Routes folder isn't there: no Documents folder. ") {
		t.Errorf("no Documents folder: %q, %v", text, isErr)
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
	want := "Saved SimBrief's plan EDDK-EDLN as SimBrief.flightplan in SkyDemon's " +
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

	s, routes, out := testImport(t, testSimBriefName, func() (*simbrief.Plan, error) {
		p := testSimBriefPlan()
		p.Fuel = simbrief.Fuel{Kg: 50.4, Known: true}
		p.Payload = simbrief.Payload{
			Passengers: 2, PassengerKg: 80, CargoKg: 15, OEWKg: 760.4, Known: true,
			OEWKnown: true,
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
	// the first's; the box doesn't.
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
			"PlannedFuel is the first tank's, 40: how SkyDemon takes that is UNCONFIRMED\n") {
		t.Errorf("tanks apart: %q; log %s", text, out)
	}
}

// overweightAircraft is a made-up DA40 of SkyDemon's of 1,150 kg, 800 kg
// empty, its tank of 200 L of diesel.
const overweightAircraft = `<Aircraft Name="Diamond DA40D" Registration="D-EXXX" Type="DA40" ` +
	`FuelType="MoDiesel" FuelMeasurementType="Volume" EmptyWeight="800" ` +
	`MaximumWeight="1150"><LoadingPoints>` +
	`<FuelLoadingPoint Name="Main Fuel Tank" Capacity="200" />` +
	`<LoadingPoint Name="Pilot" DefaultValue="90" />` +
	`<LoadingPoint Name="Front Passenger" /><LoadingPoint Name="Row 1 Left" />` +
	`<LoadingPoint Name="Row 1 Right" /><LoadingPoint Name="Baggage" />` +
	`</LoadingPoints></Aircraft>`

// overweightText is told of overweightAircraft with four people of 100 kg,
// 50 kg of bags and 90 kg of fuel, see loadPlan, and guessedOverweightText
// where it is one of several alike, or differs from SimBrief's.
const (
	overweightText = " Takeoff weight 1,340 kg, your Diamond DA40D may have 1,150 kg: " +
		"change the load."
	guessedOverweightText = " Takeoff weight 1,340 kg, your Diamond DA40D may have 1,150 kg: " +
		"change the load or the aircraft."
)

// loadPlan has p plan n people of 100 kg, the pilot among them, 50 kg of
// bags and 90 kg of fuel, in an aircraft of 1,280 kg of SimBrief's own.
func loadPlan(p *simbrief.Plan, n int) {
	p.AircraftType, p.MaxTakeoffKg = "DA40", 1280
	p.Fuel = simbrief.Fuel{Kg: 90, Known: true}
	p.Payload = simbrief.Payload{
		Passengers: n, PassengerKg: 100, CargoKg: 50, OEWKg: 800, Known: true, OEWKnown: true,
	}
}

// A plan whose load is too much for SkyDemon's aircraft is saved all the
// same, and the tray, the EFB app and the log say so, below the load: not
// one of two people less.
func TestSimBriefImportOverweight(t *testing.T) {
	t.Parallel()

	plan := testSimBriefPlan()
	s, routes, out := testImport(t, testSimBriefName, func() (*simbrief.Plan, error) {
		return plan, nil
	})

	aircraft := flightplan.AircraftFolder(routes)

	err := errors.Join(os.MkdirAll(aircraft, 0o700), os.MkdirAll(routes, 0o700))
	if err != nil {
		t.Fatal(err)
	}

	testutil.WriteFile(t, filepath.Join(aircraft, "Diamond DA40D (D-EXXX).aircraft"),
		overweightAircraft)
	loadPlan(plan, 4)

	load := " 4 passengers of 100 kg, the pilot among them, 50 kg of baggage."

	text, isErr := s.now(t.Context())
	if isErr || !strings.HasSuffix(text, load+overweightText+servedText) ||
		!strings.Contains(out.String(), load+overweightText+"\n") {
		t.Errorf("tray: %q, %v; log %s", text, isErr, out)
	}

	done, err := s.ForEFB(t.Context())
	if err != nil || done.Warns ||
		!strings.HasSuffix(done.Text, load+"\n"+strings.TrimSpace(overweightText)) ||
		strings.Contains(done.Brief, load) ||
		!strings.HasSuffix(done.Brief, "\n"+strings.TrimSpace(overweightText)) {
		t.Errorf("EFB app: %+v, %v", done, err)
	}

	loadPlan(plan, 2)

	text, isErr = s.now(t.Context())
	if isErr || strings.Contains(text, "Takeoff weight") {
		t.Errorf("two people: %q, %v", text, isErr)
	}
}

// typeImport is an import of plan, of SkyDemon's aircraft of D-EXXA, a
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
			filepath.Join(aircraft, "Beechcraft Bonanza (D-EXXA).aircraft"),
			`<Aircraft Name="Beechcraft Bonanza" Registration="D-EXXA" Type="BE36" ` +
				`FuelMeasurementType="Volume" FuelMeasurementVolumeType="USGallons">` +
				`<LoadingPoints><FuelLoadingPoint Name="Tanks" DefaultValue="280" />` +
				`<LoadingPoint Name="Pilot" DefaultValue="90" /></LoadingPoints>` +
				`<CruiseProfiles><CruiseProfile Name="Fast" AirspeedType="True" Airspeed="165" />` +
				`<CruiseProfile Name="Slow" AirspeedType="True" Airspeed="150" />` +
				`</CruiseProfiles></Aircraft>`,
		},
		{
			filepath.Join(aircraft, "Cessna 182 (D-EXXA).aircraft"),
			`<Aircraft Name="Cessna 182" Registration="D-EXXA" Type="C182" ` +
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
				`Registration="D-EXXA" /><PrimaryRoute CruiseProfile="Slow" ` +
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
// another one's newest route's. Of none of the registration, the only one
// of the type.
func TestSimBriefImportAircraftType(t *testing.T) {
	t.Parallel()

	imp := newTypeImport(t)
	plan, out, aircraft := imp.plan, imp.out, imp.aircraft
	plan.Registration, plan.AircraftType, plan.CruiseKt = "DEXXA", "C182", 135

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
		`aircraft "Cessna 182" (D-EXXA), C182 as the plan's, of 2 with D-EXXA, saved as`) {
		t.Errorf("the C182: log %s", out)
	}

	// SimBrief's default airframe: the only C182, whatever its
	// registration.
	plan.Registration, plan.AircraftType = "N182SB", "C182"

	text, isErr = imp.s.now(t.Context())
	if want := " SID NVO1A (runway 14L). The route has SkyDemon's only C182, Cessna 182 " +
		"(D-EXXA), as none has SimBrief's registration N182SB: pick yours in SkyDemon if it " +
		"isn't. Cruise profile: Fast"; isErr || !strings.Contains(text, want) ||
		!strings.Contains(out.String(), `aircraft "Cessna 182" (D-EXXA), the only C182, none `+
			`with N182SB, saved as`) {
		t.Errorf("by type alone: %q, want %q\n%s", text, want, out)
	}

	if r := imp.saved(t, "by type alone")[0]; r.Aircraft.Name != "Cessna 182" {
		t.Errorf("by type alone: route %+v", r)
	}

	// Of a plan without a registration, the same.
	plan.Registration = ""

	text, isErr = imp.s.now(t.Context())
	if want := "SkyDemon's only C182, Cessna 182 (D-EXXA), as SimBrief's plan gives no " +
		"registration: pick yours"; isErr || !strings.Contains(text, want) ||
		!strings.Contains(out.String(), `aircraft "Cessna 182" (D-EXXA), the only C182, the `+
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

// Without the plan's type, or with one none of its registration's aircraft
// has, the route's aircraft is the newest route's, also the last import's,
// else the first by its file's name, and the tray says so.
func TestSimBriefImportAircraftNewest(t *testing.T) {
	t.Parallel()

	imp := newTypeImport(t)
	plan, out := imp.plan, imp.out
	plan.Registration, plan.AircraftType, plan.CruiseKt = "DEXXA", "C182", 135

	imp.s.now(t.Context())

	// Without the plan's type, the one of the newest route: the import
	// before.
	plan.AircraftType = ""

	text, isErr := imp.s.now(t.Context())
	if want := " The route has SkyDemon's Cessna 182, of its 2 aircraft of D-EXXA the one " +
		"your newest route has, as SimBrief's plan gives no type: pick yours in SkyDemon if it " +
		"isn't. Cruise profile: Fast, 140 kt"; isErr || !strings.Contains(text, want) {
		t.Errorf("no type, the import's aircraft: %q, want %q", text, want)
	}

	if want := `aircraft "Cessna 182" (D-EXXA), the newest route's of 2 with D-EXXA, the plan ` +
		`gives no type, saved as`; !strings.Contains(out.String(), want) {
		t.Errorf("no type, the import's aircraft: log %s", out)
	}

	// Then the pilot's, with its cruise profile.
	pilots := filepath.Join(imp.routes, "Bonanza.flightplan")
	testutil.WriteFileAt(t, pilots, testutil.ReadFile(t, pilots), time.Now().Add(2*time.Second))

	text, isErr = imp.s.now(t.Context())
	if want := " SID NVO1A (runway 14L). The route has SkyDemon's Beechcraft Bonanza, of " +
		"its 2 aircraft of D-EXXA the one your newest route has, as SimBrief's plan gives no " +
		"type: pick yours in SkyDemon if it isn't. Cruise profile: Slow, 150 kt at 3,500 ft, " +
		"as your newest route with Beechcraft Bonanza (D-EXXA)." + testDefaultsText +
		servedText; isErr || !strings.HasSuffix(text, want) {
		t.Errorf("no type: %q, want %q", text, want)
	}

	if r := imp.saved(t, "no type")[0]; r.Aircraft.Name != "Beechcraft Bonanza" ||
		r.FuelShown != "USG" {
		t.Errorf("no type: route %+v", r)
	}

	if want := `the newest route with one of the 2 aircraft, ` + pilots +
		`, has "Beechcraft Bonanza (D-EXXA)"`; !strings.Contains(out.String(), want) {
		t.Errorf("no type: log %s", out)
	}

	// Without a route with one of them, the first by its file's name.
	for _, path := range []string{pilots, filepath.Join(imp.routes, simbrief.FileName)} {
		err := os.Remove(path)
		if err != nil {
			t.Fatal(err)
		}
	}

	text, isErr = imp.s.now(t.Context())
	if want := "Beechcraft Bonanza, the first of its 2 aircraft of D-EXXA, as SimBrief's plan " +
		"gives no type: pick yours"; isErr || !strings.Contains(text, want) ||
		!strings.Contains(out.String(), `aircraft "Beechcraft Bonanza" (D-EXXA), the first by `+
			`its file's name of 2 with D-EXXA, the plan gives no type, saved as`) {
		t.Errorf("no route: %q, want %q\n%s", text, want, out)
	}

	// Of another type, the same.
	plan.AircraftType = "PA28"

	err := os.Remove(filepath.Join(imp.routes, simbrief.FileName))
	if err != nil {
		t.Fatal(err)
	}

	text, isErr = imp.s.now(t.Context())
	if want := "the first of its 2 aircraft of D-EXXA, as none is of type PA28: pick yours"; isErr ||
		!strings.Contains(text, want) ||
		!strings.Contains(out.String(), "of 2 with D-EXXA, none of type PA28, saved as") {
		t.Errorf("another type: %q, want %q\n%s", text, want, out)
	}
}

// SkyDemon's only aircraft of the plan's registration is the route's,
// but the box and the log say so where it is of another type: not one of
// its model, nor where the plan or SkyDemon gives no type.
func TestSimBriefImportAircraftOtherType(t *testing.T) {
	t.Parallel()

	imp := newTypeImport(t)
	plan, out := imp.plan, imp.out
	path := filepath.Join(imp.aircraft, "Cessna 182 (D-EXXA).aircraft")

	err := os.Remove(filepath.Join(imp.aircraft, "Beechcraft Bonanza (D-EXXA).aircraft"))
	if err != nil {
		t.Fatal(err)
	}

	for _, tc := range []struct{ planned, aircraft, name, text, log string }{
		{
			"TBM9", "C182", "Cessna 182",
			" SID NVO1A (runway 14L). The route has SkyDemon's Cessna 182, its only aircraft of " +
				"D-EXXA, of type C182, not SimBrief's TBM9: pick yours in SkyDemon if it isn't.",
			`aircraft "Cessna 182" (D-EXXA), of type C182, not the plan's TBM9, saved as`,
		},
		{"T182", "C182", "Cessna 182", "", ""},
		{"", "C182", "Cessna 182", "", ""},
		{"TBM9", "", "Cessna 182", "", ""},
		{"C182", "C182", "", "", ""},
	} {
		what := fmt.Sprintf("%q for %q", tc.aircraft, tc.planned)
		plan.Registration, plan.AircraftType = "DEXXA", tc.planned

		err := os.WriteFile(path, fmt.Appendf(nil, `<Aircraft Name="%s" Registration="D-EXXA" `+
			`Type="%s" />`, tc.name, tc.aircraft), 0o600)
		if err != nil {
			t.Fatal(err)
		}

		before := len(out.String())
		text, isErr := imp.s.now(t.Context())
		logged := out.String()[before:]

		if isErr || !strings.Contains(text, tc.text) || !strings.Contains(logged, tc.log) {
			t.Errorf("%s: %q, want %q\n%s", what, text, tc.text, logged)
		}

		if tc.text == "" && (strings.Contains(text, "The route has") ||
			!strings.Contains(logged, "(D-EXXA), saved as")) {
			t.Errorf("%s: %q\n%s", what, text, logged)
		}

		if r := imp.saved(t, what)[0]; r.Aircraft.Registration != "D-EXXA" {
			t.Errorf("%s: route %+v", what, r)
		}
	}
}

// An aircraft without a registration is named without one; a file that
// can't be read may be the one of the type: the box says so, and the type
// alone picks none.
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

	// With a file that can't be read, which may be the aircraft of the
	// type, the box says so, and the type alone picks none.
	err = os.WriteFile(filepath.Join(aircraft, "broken.aircraft"), []byte(`<Aircraft`), 0o600)
	if err != nil {
		t.Fatal(err)
	}

	plan.Registration, plan.AircraftType, plan.CruiseKt = "D-EXXA", "PA28", 135

	text, isErr = imp.s.now(t.Context())
	if want := "of its 2 aircraft of D-EXXA the one your newest route has, as none that could " +
		"be read is of type PA28: pick yours"; isErr || !strings.Contains(text, want) ||
		!strings.Contains(out.String(), "of 2 with D-EXXA, none of type PA28 of the files "+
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

	err := os.Remove(filepath.Join(imp.aircraft, "Cessna 182 (D-EXXA).aircraft"))
	if err == nil {
		err = os.WriteFile(filepath.Join(imp.aircraft, "Cessna T182T (D-EXXA).aircraft"),
			[]byte(`<Aircraft Name="Cessna T182T" Registration="D-EXXA" Type="T182" />`), 0o600)
	}

	if err != nil {
		t.Fatal(err)
	}

	// A C82T and a T182 start with other letters, as of other makers:
	// of one model by the name, a Cessna's, only.
	for typ, like := range map[string]string{"C182": "T182", "C82T": `named "Cessna T182T"`} {
		plan.Registration, plan.AircraftType = "D-EXXA", typ

		text, isErr := imp.s.now(t.Context())
		if want := " SID NVO1A (runway 14L). The route has SkyDemon's Cessna T182T, of its 2 " +
			"aircraft of D-EXXA the one like SimBrief's " + typ + ": pick yours in SkyDemon " +
			"if it isn't."; isErr || !strings.Contains(text, want) ||
			!strings.Contains(out.String(), `aircraft "Cessna T182T" (D-EXXA), `+like+` like `+
				`the plan's `+typ+`, of 2 with D-EXXA, saved as`) {
			t.Errorf("%s: %q, want %q\n%s", typ, text, want, out)
		}

		if r := imp.saved(t, typ)[0]; r.Aircraft.Name != "Cessna T182T" {
			t.Errorf("%s: route %+v", typ, r)
		}
	}

	// Of its name alone, the log says so.
	err = os.WriteFile(filepath.Join(imp.aircraft, "Cessna T182T (D-EXXA).aircraft"),
		[]byte(`<Aircraft Name="Cessna T182T" Registration="D-EXXA" />`), 0o600)
	if err != nil {
		t.Fatal(err)
	}

	plan.AircraftType = "C182"

	text, isErr := imp.s.now(t.Context())
	if isErr || !strings.Contains(out.String(), `aircraft "Cessna T182T" (D-EXXA), named `+
		`"Cessna T182T" like the plan's C182, of 2 with D-EXXA, saved as`) {
		t.Errorf("by its name: %q\n%s", text, out)
	}

	// The Bonanza is never of a C182's model: of another type, the first,
	// without a route with one of them.
	plan.AircraftType = "PA28"

	for _, name := range []string{"Bonanza.flightplan", simbrief.FileName} {
		err = os.Remove(filepath.Join(imp.routes, name))
		if err != nil {
			t.Fatal(err)
		}
	}

	text, isErr = imp.s.now(t.Context())
	if isErr || !strings.Contains(text, "SkyDemon's Beechcraft Bonanza, the first of its 2") {
		t.Errorf("another type: %q", text)
	}
}

// Of SkyDemon's aircraft of the plan's registration, several of its type,
// e.g. a profile for each of MSFS's variants of it, the first by its
// file's name is the route's, and the box and the log say so, until the
// newest route has another: the last import's, corrected in SkyDemon, and
// so the next ones', too.
func TestSimBriefImportAircraftOfTypes(t *testing.T) {
	t.Parallel()

	imp := newTypeImport(t)
	plan, out := imp.plan, imp.out

	err := os.WriteFile(filepath.Join(imp.aircraft, "Cessna 182 G1000 (D-EXXA).aircraft"),
		[]byte(`<Aircraft Name="Cessna 182 G1000" Registration="D-EXXA" Type="C182" />`), 0o600)
	if err != nil {
		t.Fatal(err)
	}

	plan.Registration, plan.AircraftType = "D-EXXA", "C182"

	text, isErr := imp.s.now(t.Context())
	if want := " SID NVO1A (runway 14L). The route has SkyDemon's Cessna 182, the first of its " +
		"2 aircraft of D-EXXA of type C182: pick yours in SkyDemon if it isn't."; isErr ||
		!strings.Contains(text, want) ||
		!strings.Contains(out.String(), `aircraft "Cessna 182" (D-EXXA), the first by its `+
			`file's name of 2 of type C182, of 3 with D-EXXA, saved as`) {
		t.Errorf("%q, want %q\n%s", text, want, out)
	}

	if r := imp.saved(t, "two of the type")[0]; r.Aircraft.Name != "Cessna 182" {
		t.Errorf("route %+v", r)
	}

	path := filepath.Join(imp.routes, simbrief.FileName)
	mine := strings.ReplaceAll(testutil.ReadFile(t, path), "Cessna 182", "Cessna 182 G1000")
	testutil.WriteFile(t, path, mine)

	for _, id := range []string{"2", "3"} {
		// Another plan, not the one the pilot corrected.
		plan.ID, plan.Destination = id, "EDDP"

		text, isErr = imp.s.now(t.Context())
		if want := " The route has SkyDemon's Cessna 182 G1000, of its 2 aircraft of D-EXXA of " +
			"type C182 the one your newest route has: pick yours in SkyDemon if it isn't."; isErr ||
			!strings.Contains(text, want) ||
			!strings.Contains(out.String(), `aircraft "Cessna 182 G1000" (D-EXXA), the newest `+
				`route's of 2 of type C182, of 3 with D-EXXA, saved as`) {
			t.Errorf("plan %s: %q, want %q\n%s", id, text, want, out)
		}

		if r := imp.saved(t, "plan "+id)[0]; r.Aircraft.Name != "Cessna 182 G1000" {
			t.Errorf("plan %s: route %+v", id, r)
		}
	}
}

// Of several that match alike, those of the maximum takeoff weight of the
// pilot's SimBrief airframe go before the newest route's: the box doesn't
// say to pick another where one is left, unless it is of another type. By
// SimBrief's own airframe it is the newest route's; where none fits too, and
// the box says how it differs.
func TestSimBriefImportAircraftWeight(t *testing.T) {
	t.Parallel()

	imp := newTypeImport(t)
	plan, out := imp.plan, imp.out

	for name, kg := range map[string]int{"Heavy": 1300, "Light": 1200, "Light 2": 1210} {
		testutil.WriteFile(t, filepath.Join(imp.aircraft, name+" (D-EXXX).aircraft"),
			fmt.Sprintf(`<Aircraft Name="%s" Registration="D-EXXX" Type="DA40" `+
				`MaximumWeight="%d" EmptyWeight="800" />`, name, kg))
	}

	// The newest route has Heavy, the one before Light 2.
	for name, age := range map[string]time.Duration{"Heavy": time.Hour, "Light 2": 2 * time.Hour} {
		path, saved := filepath.Join(imp.routes, name+".flightplan"), time.Now().Add(-age)
		testutil.WriteFile(t, path,
			`<DivelementsFlightPlanner><AircraftReference Name="`+name+`" Registration="D-EXXX" />`+
				`<PrimaryRoute Start="N500000.00 E0080000.00" /></DivelementsFlightPlanner>`)

		err := os.Chtimes(path, saved, saved)
		if err != nil {
			t.Fatal(err)
		}
	}

	for _, tc := range []struct {
		airframe, typ        string
		planned              float64
		aircraft, text, log  string
		plannedText, ownText string
	}{
		{
			"", "DA40", 1200, "Heavy",
			"Heavy, of its 3 aircraft of D-EXXX of type DA40 the one your newest route has: pick " +
				"yours in SkyDemon if it isn't. It is now",
			"the newest route's of 3 of type DA40, of 3 with D-EXXX, saved as ",
			"1,200 kg", "1,300 kg",
		},
		{
			"123456_1", "DA40", 1400, "Heavy",
			"Heavy, of its 3 aircraft of D-EXXX of type DA40 the one your newest route has: pick " +
				"yours in SkyDemon if it isn't. SimBrief plans with 1,400 kg maximum takeoff " +
				"weight, your Heavy in SkyDemon has 1,300 kg: check the aircraft. It is now",
			"the newest route's of 3 of type DA40, of 3 with D-EXXX, saved as ",
			"1,400 kg", "1,300 kg",
		},
		{
			"123456_1", "DA40", 1200, "Light 2",
			"Light 2, of its 2 aircraft of D-EXXX of type DA40 whose maximum takeoff weight fits " +
				"SimBrief's the one your newest route has: pick yours in SkyDemon if it isn't. It " +
				"is now",
			"the newest route's whose maximum takeoff weight fits, of 3 of type DA40, of 3 with " +
				"D-EXXX, saved as ",
			"1,200 kg", "1,210 kg",
		},
		{
			"123456_1", "DA40", 1290, "Heavy",
			"Heavy, its only aircraft of D-EXXX of type DA40 whose maximum takeoff weight fits " +
				"SimBrief's. It is now",
			"the only one whose maximum takeoff weight fits, of 3 of type DA40, of 3 with D-EXXX, " +
				"saved as ",
			"1,290 kg", "1,300 kg",
		},
		{
			"123456_1", "PA28", 1290, "Heavy",
			"Heavy, its only aircraft of D-EXXX whose maximum takeoff weight fits SimBrief's, as " +
				"none is of type PA28: pick yours in SkyDemon if it isn't. It is now",
			"the only one whose maximum takeoff weight fits, of 3 with D-EXXX, none of type PA28, " +
				"saved as ",
			"1,290 kg", "1,300 kg",
		},
	} {
		plan.AirframeID, plan.AircraftType, plan.MaxTakeoffKg = tc.airframe, tc.typ, tc.planned
		before := len(out.String())
		text, isErr := imp.s.now(t.Context())
		logged := out.String()[before:]

		if isErr || !strings.Contains(text, " The route has SkyDemon's "+tc.text) {
			t.Errorf("%s: %q, want %q", tc.log, text, tc.text)
		}

		for _, want := range []string{
			`that match alike: "Heavy (D-EXXX)" 1,300 kg, "Light (D-EXXX)" 1,200 kg, ` +
				`"Light 2 (D-EXXX)" 1,210 kg, `,
			tc.log + filepath.Join(imp.routes, simbrief.FileName) + "; SimBrief's aircraft and " +
				"SkyDemon's: maximum takeoff weight " + tc.plannedText + " and " + tc.ownText + ", ",
		} {
			if !strings.Contains(logged, want) {
				t.Errorf("no %q in %s", want, logged)
			}
		}

		if r := imp.saved(t, tc.log)[0]; r.Aircraft.Name != tc.aircraft {
			t.Errorf("%s: route %+v", tc.log, r)
		}

		// Not the newest route for the next one.
		err := os.Remove(filepath.Join(imp.routes, simbrief.FileName))
		if err != nil {
			t.Fatal(err)
		}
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

	for range 4 {
		text, isErr := s.now(t.Context())
		want := fmt.Sprintf(savedText, testSimBriefPlan().Name(), simbrief.FileName) +
			testNoAircraftText + servedText

		if isErr || text != want ||
			!slices.Equal(testutil.Files(t, routes), []string{simbrief.FileName}) {
			t.Errorf("%q, %v, %v", text, isErr, testutil.Files(t, routes))
		}
	}
}

// With no record path the last import is still known until the app
// exits. Only an edit needs a copy, including one made before startup.
func TestSimBriefImportNoRecordPath(t *testing.T) {
	t.Parallel()

	s, dir, _ := testImport(t, testSimBriefName, nil)
	s.appDir = ""

	err := os.MkdirAll(dir, 0o700)
	if err != nil {
		t.Fatal(err)
	}

	path := filepath.Join(dir, simbrief.FileName)
	testutil.WriteFile(t, path, "before startup")

	save := func(want string) {
		t.Helper()

		plan := testSimBriefPlan()

		kept := ""
		if want != "" {
			kept = fmt.Sprintf(keptCopyText, want)
		}

		out := s.save(t.Context(), dir, plan)
		if out.isErr || !strings.HasSuffix(out.text, kept) ||
			!strings.HasSuffix(out.box, strings.TrimSpace(kept)) ||
			strings.Contains(out.text, "is kept as") != (want != "") {
			t.Fatalf("%+v, want kept as %q", out, want)
		}
	}

	save(simbrief.KeptName)

	for range 3 {
		save("")
	}

	testutil.WriteFile(t, path, "edited")

	const second = "SimBrief (your changes 2).flightplan"

	save(second)
	save("")

	if testutil.ReadFile(t, dir, simbrief.KeptName) != "before startup" ||
		testutil.ReadFile(t, dir, second) != "edited" || len(testutil.Files(t, dir)) != 3 {
		t.Errorf("copies: %v", testutil.Files(t, dir))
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
			"EDDK-EDLN",
			"SimBrief.flightplan",
		) + testNoAircraftText
		if served {
			want += servedText
		}

		if n := <-told; n.isErr || n.text != want {
			t.Errorf("told %+v, want %q", n, want)
		}

		// The import ended: the next isn't told one is running.
		settle(s)

		s.mu.Lock()
		running := s.cancel != nil
		s.mu.Unlock()

		if running {
			t.Error("still running after it told")
		}
	}

	s.Close()
}

// trayImport is an import of the tray's of plan, whose balloons, boxes
// boxed and questions asked are noted, see run, each answered replace.
type trayImport struct {
	s            *Import
	plan         *simbrief.Plan
	routes, file string
	balloons     []*balloon.Balloon
	boxed, asked []string
	// warned are the boxes with a warning.
	warned []string
	// replace is each answer, and answered whether the pilot gave it.
	replace, answered bool
	// later, unless 0, is how much later than the question it is
	// answered, by the import's clock.
	later time.Duration
}

// newTrayImport is a trayImport of a plan made now, without SID and STAR,
// with SkyDemon routes off.
func newTrayImport(t *testing.T) (*trayImport, *testutil.Buffer) {
	t.Helper()

	imp := &trayImport{plan: planMade("7", time.Now())}
	imp.plan.Procedures = simbrief.Procedures{}

	s, routes, out := testImport(t, testSimBriefName, func() (*simbrief.Plan, error) {
		p := *imp.plan

		return &p, nil
	})
	s.reply = func(b *balloon.Balloon) { imp.balloons = append(imp.balloons, b) }
	s.served = false

	err := os.MkdirAll(routes, 0o700)
	if err != nil {
		t.Fatal(err)
	}

	imp.s, imp.routes, imp.file = s, routes, filepath.Join(routes, simbrief.FileName)

	return imp, out
}

// settle returns once s' work in the background is done, and has s run
// more then, which Close alone wouldn't. That work must start none itself:
// a test answers a question once it settled.
func settle(s *Import) {
	s.work.Close()
	s.work = background.Work{}
}

// run runs the import, and waits for it, and for what an answer did.
func (imp *trayImport) run() {
	var answer func(replace, answered bool)

	imp.s.ForTray(
		func(text string, isErr bool) { imp.boxed = append(imp.boxed, fmt.Sprint(text, isErr)) },
		func(text string) { imp.warned = append(imp.warned, text) },
		func(text string, a func(bool, bool)) {
			imp.asked = append(imp.asked, text)

			if imp.later != 0 {
				at := time.Now().Add(imp.later)
				imp.s.clock = func() time.Time { return at }
			}

			answer = a
		},
	)
	settle(imp.s)

	// The answer may have the import ask again.
	for answer != nil {
		given := answer
		answer = nil

		given(imp.replace, imp.answered)
		settle(imp.s)
	}
}

// balloon takes the oldest balloon noted, nil for none.
func (imp *trayImport) balloon() *balloon.Balloon {
	if len(imp.balloons) == 0 {
		return nil
	}

	b := imp.balloons[0]
	imp.balloons = imp.balloons[1:]

	return b
}

// planMade is testSimBriefPlan of the ID, made at made.
func planMade(id string, made time.Time) *simbrief.Plan {
	p := testSimBriefPlan()
	p.ID, p.Generated = id, made

	return p
}

// Import latest SimBrief plan of the tray tells a plan saved in a
// balloon, without a click to show the file in Explorer, where the text
// fits one whole and doesn't warn that the plan may not be the one wanted.
func TestSimBriefImportForTray(t *testing.T) {
	t.Parallel()

	imp, _ := newTrayImport(t)
	imp.run()

	b := imp.balloon()
	if b == nil || b.Title != importTitle || b.Warning || len(b.Text) >= balloon.MaxText ||
		!strings.HasPrefix(b.Text, "Saved SimBrief's plan EDDK-EDLN") ||
		strings.HasSuffix(b.Text, "…") || b.Show != nil || imp.boxed != nil ||
		imp.asked != nil {
		t.Fatalf("saved: %+v, boxed %q, asked %q", b, imp.boxed, imp.asked)
	}
}

// The tray's import of the plan SimBrief.flightplan holds already, which
// the pilot changed since, asks in a box whether to replace it: No, or a
// box never shown, keeps the pilot's file, saying nothing more, which the
// log tells apart; Yes saves SimBrief's plan as an import does, the
// pilot's kept first as a copy, told as an import, and the log says it
// was the pilot's answer, also long after it was asked: the tray's box
// waits.
func TestSimBriefImportForTrayAsks(t *testing.T) {
	t.Parallel()

	imp, out := newTrayImport(t)
	imp.answered = true
	imp.run()
	imp.balloon()

	edited := []byte("<DivelementsFlightPlanner />")

	err := os.WriteFile(imp.file, edited, 0o600)
	if err != nil {
		t.Fatal(err)
	}

	want := "SimBrief's plan EDDK-EDLN is already imported as SimBrief.flightplan, and you " +
		"changed it in SkyDemon since (e.g. fuel or payload). Replace it with SimBrief's plan?"

	imp.run()

	b, err := os.ReadFile(imp.file)
	if len(imp.asked) != 1 || imp.asked[0] != want ||
		imp.boxed != nil || imp.balloon() != nil || err != nil ||
		!bytes.Equal(b, edited) || !strings.Contains(out.String(),
		"simbrief: plan 7 EDDK-EDLN not replaced, as the pilot answered: SimBrief.flightplan "+
			"keeps the pilot's changes") {
		t.Fatalf("kept: asked %q, boxed %q, %q, %v\n%s", imp.asked, imp.boxed, b, err, out)
	}

	imp.answered = false
	imp.run()

	if !strings.Contains(out.String(), "simbrief: plan 7 EDDK-EDLN not replaced: the question "+
		"wasn't shown, or the app quits, so SimBrief.flightplan keeps the pilot's changes") ||
		strings.Contains(out.String(), "no longer open") || imp.boxed != nil {
		t.Fatalf("not shown: boxed %q\n%s", imp.boxed, out)
	}

	imp.replace, imp.answered, imp.later = true, true, routeserver.AnswerWait+time.Hour
	imp.run()

	b, err = os.ReadFile(imp.file)
	if len(imp.asked) != 3 || len(imp.boxed) != 1 || !strings.HasPrefix(imp.boxed[0],
		"Saved SimBrief's plan EDDK-EDLN") || !strings.HasSuffix(imp.boxed[0],
		"\nYour changed route is kept as SimBrief (your changes).flightplan.false") ||
		err != nil || bytes.Equal(b, edited) ||
		testutil.ReadFile(t, imp.routes, simbrief.KeptName) != string(edited) ||
		!strings.Contains(out.String(),
			"simbrief: plan 7 EDDK-EDLN replaced SimBrief.flightplan, as the pilot answered") {
		t.Fatalf("replaced: asked %q, boxed %q, %q, %v\n%s", imp.asked, imp.boxed, b, err, out)
	}
}

// A question answered after another plan was saved, its user changed, or
// asked anew replaces nothing, and says so; the tray's is answered at any
// time.
func TestSimBriefImportAnswerNoLongerOpen(t *testing.T) {
	t.Parallel()

	imp, out := newTrayImport(t)
	imp.run()
	imp.balloon()

	edited := []byte("<DivelementsFlightPlanner />")

	ask := func() func(bool, bool) {
		t.Helper()

		err := os.WriteFile(imp.file, edited, 0o600)
		if err != nil {
			t.Fatal(err)
		}

		var answer func(bool, bool)

		imp.s.ForTray(func(text string, isErr bool) {
			imp.boxed = append(imp.boxed, fmt.Sprint(text, isErr))
		}, nil, func(_ string, a func(bool, bool)) { answer = a })
		settle(imp.s)

		if answer == nil {
			t.Fatal("not asked")
		}

		return answer
	}

	tell := func(answer func(bool, bool)) {
		t.Helper()

		answer(true, true)
		settle(imp.s)

		b, err := os.ReadFile(imp.file)
		if err != nil || !bytes.Equal(b, edited) {
			t.Errorf("replaced: %q, %v", b, err)
		}
	}

	// A newer plan saved meanwhile, e.g. from the EFB app.
	answer := ask()
	imp.plan = planMade("8", time.Now().Add(time.Minute))

	_, err := imp.s.ForEFB(t.Context())
	if err != nil {
		t.Fatal(err)
	}

	newer := testutil.ReadFile(t, imp.routes, simbrief.FileName)

	answer(true, true)
	settle(imp.s)

	if len(imp.boxed) != 1 || imp.boxed[0] != noQuestionText+"true" ||
		testutil.ReadFile(t, imp.routes, simbrief.FileName) != newer {
		t.Errorf("newer saved: boxed %q\n%s", imp.boxed, out)
	}

	// Asked anew: the first box answers nothing.
	imp.boxed = nil
	first, second := ask(), ask()

	tell(first)

	if len(imp.boxed) != 1 || imp.boxed[0] != noQuestionText+"true" {
		t.Errorf("asked anew: boxed %q", imp.boxed)
	}

	// The user changed.
	imp.boxed = nil

	err = os.WriteFile(filepath.Join(imp.s.appDir, UserFile), []byte("other\n"), 0o600)
	if err != nil {
		t.Fatal(err)
	}

	tell(second)

	if len(imp.boxed) != 1 || imp.boxed[0] != noQuestionText+"true" ||
		!strings.Contains(out.String(), "the SimBrief user changed since it was asked") {
		t.Errorf("user changed: boxed %q\n%s", imp.boxed, out)
	}
}

// Yes in the tray's box while another import runs replaces nothing: the
// question goes, as no box is left to answer it again, the log says so,
// and the pilot is told to import again; Yes once it ended is a question
// no longer open. Another import taken as the answer's starts is told
// alike.
func TestSimBriefImportAnswerWhileImporting(t *testing.T) {
	t.Parallel()

	imp, out := newTrayImport(t)
	imp.run()
	imp.balloon()

	edited := []byte("<DivelementsFlightPlanner />")

	err := os.WriteFile(imp.file, edited, 0o600)
	if err != nil {
		t.Fatal(err)
	}

	var answer func(bool, bool)

	imp.s.ForTray(func(text string, isErr bool) {
		imp.boxed = append(imp.boxed, fmt.Sprint(text, isErr))
	}, nil, func(_ string, a func(bool, bool)) { answer = a })
	settle(imp.s)

	if answer == nil {
		t.Fatal("not asked")
	}

	started, ended := make(chan struct{}), make(chan string, 1)
	imp.s.latest = func(ctx context.Context, _ simbrief.User) (*simbrief.Plan, error) {
		close(started)
		<-ctx.Done()

		return nil, ctx.Err()
	}

	imp.s.start(func(text string, _ bool) { ended <- text })
	<-started

	answer(true, true)

	imp.s.mu.Lock()
	open := imp.s.question
	imp.s.cancel()
	imp.s.mu.Unlock()
	<-ended
	settle(imp.s)

	b, err := os.ReadFile(imp.file)
	if len(imp.boxed) != 1 || imp.boxed[0] != answerBusyText+"true" || open != nil ||
		err != nil || !bytes.Equal(b, edited) || !strings.Contains(out.String(),
		"simbrief: plan 7 EDDK-EDLN not replaced: another import ran as the pilot answered, "+
			"so SimBrief.flightplan keeps the pilot's changes") {
		t.Fatalf("while importing: boxed %q, open %+v, %q, %v\n%s", imp.boxed, open, b, err, out)
	}

	answer(true, true)
	settle(imp.s)

	if len(imp.boxed) != 2 || imp.boxed[1] != noQuestionText+"true" {
		t.Errorf("again: boxed %q", imp.boxed)
	}

	// Taken by another as the answer's starts: told alike.
	err = imp.s.take(func() {})
	if err != nil {
		t.Fatal(err)
	}

	got := imp.s.runAlone(func(context.Context) outcome {
		t.Error("ran while another import runs")

		return outcome{}
	}, func() outcome { return failed(answerBusyText) })
	imp.s.release()

	if got != failed(answerBusyText) {
		t.Errorf("taken meanwhile: %+v", got)
	}
}

// What doesn't fit a balloon whole, or warns that the plan may not be
// the one wanted, is a box, without an offer to open the folder: what was
// saved below the warning, then a line for each note; an error is a box
// too.
func TestSimBriefImportForTrayBoxed(t *testing.T) {
	t.Parallel()

	imp, _ := newTrayImport(t)

	const (
		saved = "Saved SimBrief's plan EDDK-EDLN, made %s, as SimBrief.flightplan in " +
			"SkyDemon's Routes folder: open it in SkyDemon."
		noAircraft = "No aircraft of its registration in SkyDemon: pick the aircraft in SkyDemon."
	)

	*imp.plan = *planMade("9", time.Now())
	imp.s.served = true
	imp.run()

	want := fmt.Sprintf(saved, "just now") + " It is now the route the avionics and the EFB " +
		"app get.\n\nSID NVO1A (runway 14L).\n" + noAircraft
	if b := imp.balloon(); b != nil || !slices.Equal(imp.boxed, []string{want + "false"}) ||
		imp.warned != nil {
		t.Errorf("long: %+v, boxed %q, warned %q", b, imp.boxed, imp.warned)
	}

	*imp.plan = *planMade("8", time.Now().Add(-13*time.Hour))
	imp.plan.Procedures = simbrief.Procedures{}
	imp.s.served, imp.boxed = false, nil
	imp.run()

	want = checkText + "it is more than 12 hours old.\n\n" +
		fmt.Sprintf(saved, "13 hours ago") + "\n\n" + noAircraft
	if b := imp.balloon(); b != nil || imp.boxed != nil ||
		!slices.Equal(imp.warned, []string{want}) {
		t.Errorf("old: %+v, boxed %q, warned %q", b, imp.boxed, imp.warned)
	}

	err := os.Remove(filepath.Join(imp.s.appDir, UserFile))
	if err != nil {
		t.Fatal(err)
	}

	imp.boxed = nil
	imp.run()

	if b := imp.balloon(); b != nil || len(imp.boxed) != 1 ||
		imp.boxed[0] != userErrText(ErrNoUserFile)+"true" {
		t.Errorf("error: %+v, boxed %q", b, imp.boxed)
	}
}

// A write denied in SkyDemon's Routes folder in Documents, as
// Controlled folder access does, says how to allow the app, without the
// error, which would cut that off in a balloon.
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
	if !isErr || text != saveFailedText+"."+userfolders.BlockedHint {
		t.Errorf("%q", text)
	}
}

// A SimBrief.flightplan that can't be replaced, as it is read-only or open
// in another program, is told as the error, not as Controlled folder
// access, which blocks the new file already.
func TestSimBriefImportHeld(t *testing.T) {
	t.Parallel()

	s, routes, _ := testImport(t, testSimBriefName, func() (*simbrief.Plan, error) {
		return testSimBriefPlan(), nil
	})

	err := os.MkdirAll(routes, 0o700)
	if err != nil {
		t.Fatal(err)
	}

	path := filepath.Join(routes, simbrief.FileName)
	held := &os.LinkError{Op: "rename", Old: path + ".1.tmp", New: path, Err: fs.ErrPermission}
	s.saveFile = func(
		string, *simbrief.Plan, *flightplan.Aircraft, string, *log.Logger,
	) error {
		return held
	}

	text, isErr := s.now(t.Context())
	if want := saveFailedText + " to SkyDemon's Routes folder: " + held.Error() +
		"."; !isErr || text != want {
		t.Errorf("%q, want %q", text, want)
	}
}

// The EFB app's import saves as the tray's does, and says the same, as
// its answer, a line for each note, as the tray's box has it, with which of
// them is the SID's, for the page to leave out; why not is the error, as the
// tray says it.
func TestSimBriefImportForEFB(t *testing.T) {
	t.Parallel()

	s, routes, out := testImport(t, testSimBriefName, func() (*simbrief.Plan, error) {
		return testSimBriefPlan(), nil
	})

	docs, _ := s.docs()
	inDocs := filepath.Join(userfolders.DocumentsName, "SkyDemon", "Routes")

	done, err := s.ForEFB(t.Context())
	if err == nil || done.Text != "" ||
		!strings.HasPrefix(err.Error(), "SkyDemon's Routes folder isn't there: ") ||
		!strings.Contains(err.Error(), inDocs) || strings.Contains(err.Error(), docs) {
		t.Errorf("no folder: %+v, %v", done, err)
	}

	err = os.MkdirAll(routes, 0o700)
	if err != nil {
		t.Fatal(err)
	}

	done, err = s.ForEFB(t.Context())
	if err != nil || done.Ask != "" || done.Text != fmt.Sprintf(savedText, "EDDK-EDLN",
		"SimBrief.flightplan")+servedText+testNoAircraftLines ||
		done.Brief != "SimBrief EDDK-EDLN imported.\n"+strings.TrimSpace(
			noAircraftText,
		) || done.Warns {
		t.Errorf("saved: %+v, %v", done, err)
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

// The EFB app's import of the plan SimBrief.flightplan holds already,
// which the pilot changed since, e.g. saved in SkyDemon with another
// level, asks whether to replace it, by the question's ID: keep keeps the
// pilot's file, and says so, replace saves SimBrief's plan, as an import
// does, each once; not answered within routeserver.AnswerWait, the
// pilot's is kept.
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

	edit := func() {
		t.Helper()

		err := os.WriteFile(path, edited, 0o600)
		if err != nil {
			t.Fatal(err)
		}
	}

	kept := func(what string) {
		t.Helper()

		b, err := os.ReadFile(path)
		if err != nil || !bytes.Equal(b, edited) {
			t.Fatalf("%s: replaced: %q, %v\n%s", what, b, err, out)
		}
	}

	question := "SimBrief's plan EDDK-EDLN is already imported as SimBrief.flightplan, and you " +
		"changed it in SkyDemon since (e.g. fuel or payload). Replace it with SimBrief's plan?"

	ask := func() string {
		t.Helper()

		done, err := s.ForEFB(t.Context())
		if err != nil || done.Text != question ||
			done.Brief != askBriefText || len(done.Ask) < 20 {
			t.Fatalf("asked: %+v, %v", done, err)
		}

		return done.Ask
	}

	edit()

	// Keep.
	id := ask()

	const keptText = "SimBrief.flightplan keeps your changes: SimBrief's plan EDDK-EDLN isn't " +
		"imported again, only a new one you generate there."

	done, err := s.AnswerEFB(t.Context(), id, false)
	if err != nil || done.Warns || done.Text != keptText || done.Brief != keptBriefText {
		t.Errorf("keep: %+v, %v", done, err)
	}

	kept("keep")

	_, err = s.AnswerEFB(t.Context(), id, true)
	if !errors.Is(err, routeserver.ErrNoQuestion) {
		t.Errorf("answered again: %v", err)
	}

	kept("answered again")

	// Not answered in time; another question's ID answers nothing.
	id = ask()

	_, err = s.AnswerEFB(t.Context(), "x"+id, true)
	if !errors.Is(err, routeserver.ErrNoQuestion) {
		t.Errorf("another ID: %v", err)
	}

	s.clock = func() time.Time { return time.Now().Add(routeserver.AnswerWait + time.Second) }

	_, err = s.AnswerEFB(t.Context(), id, true)
	if !errors.Is(err, routeserver.ErrNoQuestion) || !strings.Contains(out.String(),
		"simbrief: plan 196259292 EDDK-EDLN not replaced: the question wasn't answered in time") {
		t.Errorf("late: %v\n%s", err, out)
	}

	kept("late")

	s.clock = time.Now

	// Replace, the pilot's kept first as a copy, so that it can be undone.
	id = ask()

	done, err = s.AnswerEFB(t.Context(), id, true)
	if err != nil || done.Warns || done.Text != fmt.Sprintf(savedText,
		"EDDK-EDLN, made 1 hour ago,", "SimBrief.flightplan")+servedText+
		testNoAircraftLines+
		"\nYour changed route is kept as SimBrief (your changes).flightplan." ||
		done.Brief != "SimBrief EDDK-EDLN imported, made 1 hour ago. Your changed route is kept "+
			"as SimBrief (your changes).flightplan.\n"+strings.TrimSpace(noAircraftText) ||
		testutil.ReadFile(t, routes, simbrief.KeptName) != string(edited) ||
		!strings.Contains(out.String(), "simbrief: plan 196259292 EDDK-EDLN replaced "+
			"SimBrief.flightplan, as the pilot answered") {
		t.Errorf("replace: %+v, %v\n%s", done, err, out)
	}

	b, err := os.ReadFile(path)
	if err != nil || bytes.Equal(b, edited) {
		t.Errorf("replace, kept: %q, %v", b, err)
	}

	if strings.Count(out.String(), "simbrief: plan 196259292 EDDK-EDLN not saved again yet: "+
		"SimBrief.flightplan holds it, changed since it was written") != 3 {
		t.Errorf("log %s", out)
	}
}

// Another plan imported while SkyDemon has the file open, the changed route
// of the one before saved over it again isn't asked about, as its copy is
// kept: the plan is there again, and the copy, once. Changed since, it is.
func TestSimBriefImportOverOldRoute(t *testing.T) {
	t.Parallel()

	plan := testSimBriefPlan()
	plan.Generated = time.Now().Add(-time.Hour)

	s, routes, out := testImport(t, testSimBriefName, func() (*simbrief.Plan, error) {
		p := *plan

		return &p, nil
	})

	err := os.MkdirAll(routes, 0o700)
	if err != nil {
		t.Fatal(err)
	}

	path := filepath.Join(routes, simbrief.FileName)

	imports := func(want string, asks bool) {
		t.Helper()

		done, err := s.ForEFB(t.Context())
		if err != nil || !strings.Contains(done.Text, want) || (done.Ask != "") != asks {
			t.Fatalf("%+v, %v, want %q\n%s", done, err, want, out)
		}
	}

	imports("Saved SimBrief's plan EDDK-EDLN", false)

	old := strings.ReplaceAll(testutil.ReadFile(t, path), "3500", "4500")
	testutil.WriteFile(t, path, old)

	plan.ID, plan.Origin, plan.Destination = "2", "EDXA", "EDXB"
	plan.Points = []simbrief.Point{
		{Ident: "EDXA", Lat: 48, Lon: 11, Type: "Aerodrome"},
		{Ident: "EDXB", Lat: 49, Lon: 12, Type: "Aerodrome"},
	}

	const kept = "Your changed route is kept as SimBrief (your changes).flightplan."

	imports(kept, false)

	imported := testutil.ReadFile(t, path)

	if over := s.SavedOver(path); over != "" {
		t.Errorf("as imported, saved over %q", over)
	}

	testutil.WriteFile(t, path, old)

	if over := s.SavedOver(path); over != "EDXA-EDXB" {
		t.Errorf("saved over %q", over)
	}

	imports(kept, false)

	copies, err := filepath.Glob(filepath.Join(routes, "SimBrief (*"))
	if err != nil || len(copies) != 1 || testutil.ReadFile(t, copies[0]) != old ||
		testutil.ReadFile(t, path) != imported ||
		!strings.Contains(out.String(), "simbrief: plan 2 EDXA-EDXB replaces the older route "+
			"saved over it in SimBrief.flightplan, of which a copy is kept") {
		t.Errorf("copies %q, %v\n%s", copies, err, out)
	}

	testutil.WriteFile(t, path, strings.ReplaceAll(old, "4500", "5500"))
	imports("SimBrief.flightplan holds an older route", true)
}

// The route server gets the SID and the STAR SimBrief planned, and the plan
// that says who sits where, from the import, and from the one of the next run of the app, by the record in its
// folder.
func TestSimBriefImportPlanned(t *testing.T) {
	t.Parallel()

	plan := testSimBriefPlan()
	plan.Procedures = simbrief.Procedures{
		SID: "NVO1A", SIDVia: "ABCDE", SIDTo: "NVO", Runway: "14L",
		STAR: "UVWXY2B", Via: "UVWXY", STARTo: "KLMNO", ArrivalRunway: "31",
	}

	latest := func() (*simbrief.Plan, error) { return plan, nil }
	s, routes, out := testImport(t, testSimBriefName, latest)

	err := os.MkdirAll(routes, 0o700)
	if err != nil {
		t.Fatal(err)
	}

	text, isErr := s.now(t.Context())
	if isErr {
		t.Fatalf("%q\n%s", text, out)
	}

	next, _, _ := testImport(t, testSimBriefName, latest)
	next.appDir = s.appDir

	path := filepath.Join(routes, simbrief.FileName)
	file := testutil.ReadFile(t, path)

	imported, _, err := flightplan.ParseRoutes(strings.NewReader(file), nil)
	if err != nil || len(imported) != 1 {
		t.Fatalf("%d routes, %v", len(imported), err)
	}

	for run, s := range map[string]*Import{"this": s, "the next": next} {
		if got := s.Planned(path)(&imported[0]); got != plan.Procedures {
			t.Errorf("in %s run: %+v, want %+v", run, got, plan.Procedures)
		}

		if got, ok := s.Seated(path)(&imported[0]); !ok || got.Payload != plan.Payload {
			t.Errorf("in %s run: %+v, %v, want %+v", run, got, ok, plan.Payload)
		}
	}
}

// SimBrief's plan before the last, saved over the last in SkyDemon, of
// which no copy is kept as the pilot never changed it: importing again asks
// whether to replace it, for what it is, not as the pilot's changes, in the
// EFB app and the tray alike, and keeping it says so too.
func TestSimBriefImportAsksOfOldRoute(t *testing.T) {
	t.Parallel()

	plan := testSimBriefPlan()
	plan.Generated = time.Now().Add(-time.Hour)

	s, routes, out := testImport(t, testSimBriefName, func() (*simbrief.Plan, error) {
		p := *plan

		return &p, nil
	})

	err := os.MkdirAll(routes, 0o700)
	if err != nil {
		t.Fatal(err)
	}

	path := filepath.Join(routes, simbrief.FileName)

	if text, isErr := s.now(t.Context()); isErr {
		t.Fatal(text)
	}

	old := testutil.ReadFile(t, path)

	plan.ID, plan.Origin, plan.Destination = "2", "EDXA", "EDXB"
	plan.Points = []simbrief.Point{
		{Ident: "EDXA", Lat: 48, Lon: 11, Type: "Aerodrome"},
		{Ident: "EDXB", Lat: 49, Lon: 12, Type: "Aerodrome"},
	}

	if text, isErr := s.now(t.Context()); isErr {
		t.Fatal(text)
	}

	imported := testutil.ReadFile(t, path)
	testutil.WriteFile(t, path, old)

	const question = "SimBrief.flightplan holds an older route, which SkyDemon saved over your " +
		"SimBrief plan EDXA-EDXB. Replace it with SimBrief's plan?"

	if text, _ := s.now(t.Context()); text != question {
		t.Errorf("the tray asks %q", text)
	}

	asked, err := s.ForEFB(t.Context())
	if err != nil || asked.Text != question ||
		asked.Brief != askOlderBriefText || asked.Ask == "" {
		t.Fatalf("asked %+v, %v", asked, err)
	}

	done, err := s.AnswerEFB(t.Context(), asked.Ask, false)
	if err != nil || done.Text != "SimBrief.flightplan keeps the older route: SimBrief's plan "+
		"EDXA-EDXB isn't imported again, only a new one you generate there." ||
		testutil.ReadFile(t, path) != old {
		t.Errorf("kept %+v, %v", done, err)
	}

	for _, line := range []string{
		"simbrief: plan 2 EDXA-EDXB not saved again yet: SimBrief.flightplan holds an older " +
			"route, saved over it in SkyDemon; the pilot is asked whether to replace it",
		"simbrief: plan 2 EDXA-EDXB not replaced, as the pilot answered: SimBrief.flightplan " +
			"keeps the older route",
	} {
		if !strings.Contains(out.String(), line+"\n") {
			t.Errorf("not in the log: %s\n%s", line, out)
		}
	}

	asked, err = s.ForEFB(t.Context())
	if err != nil {
		t.Fatal(err)
	}

	_, err = s.AnswerEFB(t.Context(), asked.Ask, true)
	if err != nil || testutil.ReadFile(t, path) != imported {
		t.Errorf("replaced: %v\n%s", err, out)
	}
}

// The EFB app is told, with Warns, that a plan imported may not be the one
// wanted, first and on a line of its own, also of one that replaced the
// pilot's changes as they answered: it is saved all the same.
func TestSimBriefImportForEFBWarns(t *testing.T) {
	t.Parallel()

	plan := planMade("5", time.Now().Add(-3*24*time.Hour))

	s, routes, _ := testImport(t, testSimBriefName, func() (*simbrief.Plan, error) {
		p := *plan

		return &p, nil
	})

	err := os.MkdirAll(routes, 0o700)
	if err != nil {
		t.Fatal(err)
	}

	warned := func(what string, done routeserver.Imported, err error) {
		t.Helper()

		if err != nil || done.Ask != "" || !done.Warns || !strings.HasPrefix(done.Text,
			checkText+"it is more than 12 hours old.\n\nSaved SimBrief's plan ") {
			t.Errorf("%s: %+v, %v", what, done, err)
		}
	}

	done, err := s.ForEFB(t.Context())
	warned("import", done, err)

	err = os.WriteFile(filepath.Join(routes, simbrief.FileName),
		[]byte("<DivelementsFlightPlanner />"), 0o600)
	if err != nil {
		t.Fatal(err)
	}

	done, err = s.ForEFB(t.Context())
	if err != nil || done.Ask == "" || done.Warns {
		t.Fatalf("asked: %+v, %v", done, err)
	}

	done, err = s.AnswerEFB(t.Context(), done.Ask, true)
	warned("replaced", done, err)
}

// An EFB question left unanswered, e.g. as the EFB app closed, is
// forgotten once it may no longer be answered, which the log says: the
// pilot's file is kept.
func TestSimBriefImportQuestionExpires(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		plan := planMade("5", time.Now().Add(-time.Hour))

		s, routes, out := testImport(t, testSimBriefName, func() (*simbrief.Plan, error) {
			p := *plan

			return &p, nil
		})

		err := os.MkdirAll(routes, 0o700)
		if err == nil {
			_, err = s.ForEFB(t.Context())
		}

		if err == nil {
			err = os.WriteFile(filepath.Join(routes, simbrief.FileName),
				[]byte("<DivelementsFlightPlanner />"), 0o600)
		}

		if err != nil {
			t.Fatal(err)
		}

		done, err := s.ForEFB(t.Context())
		if err != nil || done.Ask == "" {
			t.Fatalf("not asked: %+v, %v", done, err)
		}

		time.Sleep(routeserver.AnswerWait - time.Second)
		synctest.Wait()

		if strings.Contains(out.String(), "wasn't answered in time") {
			t.Fatalf("too soon\n%s", out)
		}

		time.Sleep(time.Second)
		synctest.Wait()

		if !strings.Contains(out.String(), "simbrief: plan 5 EDDK-EDLN not replaced: the "+
			"question wasn't answered in time, so SimBrief.flightplan keeps the pilot's changes") {
			t.Errorf("expired\n%s", out)
		}

		s.mu.Lock()
		open := s.question != nil
		s.mu.Unlock()

		if open {
			t.Error("still open")
		}
	})
}

// The EFB app's import of a newer plan than SimBrief.flightplan holds,
// which the pilot changed since, replaces it without asking, the pilot's
// kept first as SimBrief (your changes).flightplan, which it says; one
// that can't be kept saves nothing, and says why.
func TestSimBriefImportKeepsCopy(t *testing.T) {
	t.Parallel()

	plan := testSimBriefPlan()
	plan.ID, plan.Generated = "196259292", time.Now().Add(-time.Hour)

	s, routes, _ := testImport(t, testSimBriefName, func() (*simbrief.Plan, error) {
		p := *plan

		return &p, nil
	})

	err := os.MkdirAll(routes, 0o700)
	if err == nil {
		_, err = s.ForEFB(t.Context())
	}

	if err != nil {
		t.Fatal(err)
	}

	path := filepath.Join(routes, simbrief.FileName)
	edited := []byte("<DivelementsFlightPlanner />")

	edit := func() {
		t.Helper()

		err := os.WriteFile(path, edited, 0o600)
		if err != nil {
			t.Fatal(err)
		}
	}

	edit()

	plan.Generated = time.Now()

	done, err := s.ForEFB(t.Context())
	if err != nil || done.Ask != "" || !strings.HasPrefix(done.Text,
		"Saved SimBrief's plan EDDK-EDLN") || !strings.HasSuffix(done.Text,
		"\nYour changed route is kept as SimBrief (your changes).flightplan.") {
		t.Errorf("newer: %+v, %v", done, err)
	}

	b, err := os.ReadFile(path)
	if err != nil || bytes.Equal(b, edited) ||
		testutil.ReadFile(t, routes, simbrief.KeptName) != string(edited) {
		t.Errorf("newer, kept: %q, %v", b, err)
	}

	edit()

	plan.Generated = time.Now().Add(time.Minute)
	s.keepFile = func(string, string) (string, error) { return "", errTestOffline }

	_, err = s.ForEFB(t.Context())
	if err == nil || err.Error() != "Couldn't keep your changes, so SimBrief's plan isn't "+
		"saved: "+prose.FullStop(errTestOffline) {
		t.Errorf("not kept: %v", err)
	}

	b, err = os.ReadFile(path)
	if err != nil || !bytes.Equal(b, edited) {
		t.Errorf("not kept, replaced: %q, %v", b, err)
	}
}

// Where the pilot's changes can't be kept, as Controlled folder access may
// have blocked the copy, the hint alone is told, whole within what a
// balloon holds; the log has the error. A copy whose record couldn't be
// written is kept all the same. While the record of the routes written
// can't be read, it isn't known whether the pilot changed the file:
// nothing is saved, without that hint, and once it can be read the plan
// is, their file kept.
func TestSimBriefImportKeepsCopyFails(t *testing.T) {
	t.Parallel()

	imp, out := newTrayImport(t)
	imp.run()
	imp.balloon()

	const edited = "<DivelementsFlightPlanner />"

	testutil.WriteFile(t, imp.file, edited)

	*imp.plan = *planMade("8", time.Now().Add(time.Minute))
	keep := imp.s.keepFile
	denied := filepath.Join(imp.routes, simbrief.KeptName+".4294967295.tmp")

	imp.s.keepFile = func(string, string) (string, error) {
		return "", &fs.PathError{Op: "open", Path: denied, Err: fs.ErrPermission}
	}

	text, isErr := imp.s.now(t.Context())
	if !isErr || text != keptFailedText+"."+userfolders.BlockedHint ||
		len(text) >= balloon.MaxText || testutil.ReadFile(t, imp.routes, simbrief.FileName) !=
		edited || !strings.Contains(out.String(), denied) {
		t.Errorf("blocked: %q\n%s", text, out)
	}

	imp.s.keepFile = keep
	letGo := testutil.Hold(t, RecordFile(imp.s.appDir))

	text, isErr = imp.s.now(t.Context())
	if !isErr || !strings.HasPrefix(text, keptFailedText+notSavedText+
		simbrief.ErrRecord.Error()) ||
		testutil.ReadFile(t, imp.routes, simbrief.FileName) != edited {
		t.Errorf("record held: %q\n%s", text, out)
	}

	letGo()

	text, isErr = imp.s.now(t.Context())
	if isErr || !strings.HasSuffix(text, fmt.Sprintf(keptCopyText, simbrief.KeptName)) ||
		testutil.ReadFile(t, imp.routes, simbrief.KeptName) != edited {
		t.Errorf("let go: %q\n%s", text, out)
	}

	imp.s.keepFile = func(string, string) (string, error) {
		return simbrief.KeptName, fmt.Errorf("%w: %w", simbrief.ErrNotRecorded, errTestOffline)
	}

	text, isErr = imp.s.now(t.Context())
	if isErr || !strings.HasSuffix(text, fmt.Sprintf(keptCopyText, simbrief.KeptName)) ||
		!strings.Contains(out.String(), "simbrief: "+simbrief.KeptName+": "+
			simbrief.ErrNotRecorded.Error()) {
		t.Errorf("not recorded: %q\n%s", text, out)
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
		{"open " + filepath.Join(strings.ToUpper(docs), "x"), "open " +
			filepath.Join(userfolders.DocumentsName, "x")},
		// Not a folder in it, but another beside it.
		{"open " + docs + "2", "open " + filepath.Join(userfolders.ProfileName, filepath.Base(docs)+"2")},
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

	settle(s)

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
			Live:   true, Placed: true,
		}, ok
	}
}

// The text names the plan and its age; a plan older than 12 hours, or
// one whose departure is more than 5 NM from the aircraft on the ground,
// is warned of, first, and saved all the same.
func TestSimBriefImportCheck(t *testing.T) {
	t.Parallel()

	const (
		saved = "SimBrief's plan EDDK-EDLN, made %s, as SimBrief.flightplan"
		old   = "Check it is the plan you want: it is more than 12 hours old"
		away  = "the aircraft is on the ground 15 NM from EDDK, its departure"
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

// A plan more than 12 hours old, at most 36, isn't warned of while its
// off-block time is ahead within 36 hours, or passed within 2 hours, e.g.
// planned the evening before.
func TestSimBriefImportCheckOffBlocks(t *testing.T) {
	t.Parallel()

	s, _, _ := testImport(t, testSimBriefName, nil)
	s.clock = testNow

	for _, tc := range []struct {
		age, off time.Duration
		warned   bool
	}{
		{13 * time.Hour, 10 * time.Hour, false},
		{13 * time.Hour, -time.Hour, false},
		{13 * time.Hour, -3 * time.Hour, true},
		{13 * time.Hour, 37 * time.Hour, true},
		{37 * time.Hour, time.Hour, true},
		{72 * time.Hour, time.Hour, true},
	} {
		p := testSimBriefPlan()
		p.Generated, p.Departure = testNow().Add(-tc.age), testNow().Add(tc.off)

		if got := s.check(p); (got != "") != tc.warned {
			t.Errorf("made %v ago, off blocks in %v: %q", tc.age, tc.off, got)
		}
	}
}

// The alternate set as the route's is told, by its code, if it has one;
// one left out says why.
func TestAlternateText(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		name string
		plan simbrief.Plan
		want string
	}{
		{"none", simbrief.Plan{}, ""},
		{"other error", simbrief.Plan{AlternateErr: errTestOffline}, ""},
		{
			"left out", simbrief.Plan{AlternateErr: &simbrief.AlternateError{
				Ident: "EDDL", Err: errTestPosition,
			}}, " The alternate EDDL is left out: no valid position.",
		},
		{
			"set",
			simbrief.Plan{Alternate: testAlternate()},
			" SimBrief's alternate EDDL is set as the route's alternate.",
		},
		{
			"without a code",
			simbrief.Plan{Alternate: &simbrief.Alternate{}},
			" SimBrief's alternate ZZZZ is set as the route's alternate.",
		},
	} {
		if got := alternateText(&tc.plan); got != tc.want {
			t.Errorf("%s: %q, want %q", tc.name, got, tc.want)
		}
	}
}

// testAlternate is Duesseldorf, as SimBrief's alternate.
func testAlternate() *simbrief.Alternate {
	return &simbrief.Alternate{
		Ident: "EDDL", Lat: 51.289453, Lon: 6.766775, Type: "Aerodrome", LevelFt: 3000,
	}
}

// A plan with an alternate is saved as one route with it as the route's,
// which the text says, the block fuel, which has the alternate's, all the
// route's; the log has the OFP's fields as read once. Planned again in
// SimBrief, the route keeps its alternate.
func TestSimBriefImportAlternate(t *testing.T) {
	t.Parallel()

	s, routes, out := testImport(t, testSimBriefName, func() (*simbrief.Plan, error) {
		p := testSimBriefPlan()
		p.Alternate = testAlternate()
		p.Read = "units kgs; alternate EDDL"
		p.Fuel = simbrief.Fuel{Kg: 84, Known: true}

		return p, nil
	})

	aircraft := filepath.Join(filepath.Dir(routes), "Aircraft")

	err := os.MkdirAll(aircraft, 0o700)
	if err == nil {
		err = os.MkdirAll(routes, 0o700)
	}

	if err == nil {
		err = os.WriteFile(filepath.Join(aircraft, "DA40.aircraft"),
			[]byte(`<Aircraft Name="Diamond DA40D" Registration="D-EXXX" FuelType="MoDiesel" `+
				`FuelMeasurementType="Volume"><LoadingPoints>`+
				`<FuelLoadingPoint Name="Main Fuel Tank" Capacity="150" DefaultValue="74" />`+
				`<LoadingPoint Name="Pilot" DefaultValue="80" /></LoadingPoints></Aircraft>`), 0o600)
	}

	if err != nil {
		t.Fatal(err)
	}

	text, isErr := s.now(t.Context())
	if isErr || !strings.HasSuffix(text, " Fuel from SimBrief: 84 kg (100 L). Payload: "+
		"SkyDemon's defaults, as SimBrief's plan gives no payload. SimBrief's alternate EDDL "+
		"is set as the route's alternate."+servedText) {
		t.Errorf("text %q", text)
	}

	if strings.Count(out.String(), "simbrief: plan 1 as read: units kgs; alternate EDDL\n") != 1 {
		t.Errorf("log %s", out.String())
	}

	f, err := os.Open(filepath.Join(routes, simbrief.FileName))
	if err != nil {
		t.Fatal(err)
	}

	plans, _, err := flightplan.ParseRoutes(f, os.DirFS(aircraft))
	_ = f.Close()

	if err != nil || len(plans) != 1 || len(plans[0].Alternates) != 1 ||
		len(plans[0].Points) != len(testSimBriefPlan().Points) ||
		!slices.Equal(plans[0].Loads, []route.Load{
			{Name: "Main Fuel Tank", Fuel: true, Amount: 100}, {Name: "Pilot", Amount: 80},
		}) {
		t.Fatalf("routes %+v, %v", plans, err)
	}

	again, err := forms.Draft(&plans[0], []position.Airport{
		{Ident: "EDDL", Lat: 51.2894, Lon: 6.7667},
	}, nil, testNow())
	if err != nil {
		t.Fatal(err)
	}

	u, err := again.SimBrief()
	if err != nil || !strings.Contains(u, "?altn=EDDL&") {
		t.Errorf("planned again %s, %v", u, err)
	}
}

// A distance is given as the MFD and the EFB app give it: to a tenth
// below 10 NM, rounded up just beyond 5 NM, so that one more than 5 NM
// never reads 5 NM; whole from 10 NM.
func TestNMText(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		nm   float64
		want string
	}{
		// 5 NM itself, as a distance just beyond it might be rounded to:
		// never told as the 5 NM it is more than.
		{routeserver.NearStartNM, "5.1 NM"},
		{5.01, "5.1 NM"},
		{5.04, "5.1 NM"},
		{5.3, "5.3 NM"},
		{5.34, "5.3 NM"},
		{5.36, "5.4 NM"},
		{9.94, "9.9 NM"},
		{9.96, "10 NM"},
		{15.04, "15 NM"},
		{42, "42 NM"},
		{42.26, "42 NM"},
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
		!strings.HasSuffix(err.Error(), ": no Docs, Home, Latest, MSFS, Routes, Tell") {
		t.Errorf("%v, %v", s, err)
	}
}

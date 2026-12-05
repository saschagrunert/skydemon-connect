package main

import (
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
	"github.com/saschagrunert/skydemon-connect/internal/route"
	"github.com/saschagrunert/skydemon-connect/internal/routeserver"
	"github.com/saschagrunert/skydemon-connect/internal/simbrief"
	"github.com/saschagrunert/skydemon-connect/internal/testutil"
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
		{"no file", "", true, errNoUserFile},
		{"empty", "\r\n", false, errNoUserFile},
		{"username", "\uFEFF" + testSimBriefName + "\r\nnotes\r\n", false, nil},
		{"pilot ID", "424242\n", false, nil},
		{"bad", "my name\n", false, simbrief.ErrBadUser},
	} {
		dir := t.TempDir()
		path := filepath.Join(dir, simbriefUserFile)

		if !tc.noFile {
			err := os.WriteFile(path, []byte(tc.file), 0o600)
			if err != nil {
				t.Fatal(err)
			}
		}

		_, got, err := simbriefUser(dir)
		if got != path || !errors.Is(err, tc.err) || tc.err == nil && err != nil {
			t.Errorf("%s: %q, %v, want %v", tc.name, got, err, tc.err)
		}
	}

	// Without %LOCALAPPDATA%, it says where the file would be.
	_, path, err := simbriefUser("")
	if !errors.Is(err, errNoAppDir) || !strings.Contains(path, `%LOCALAPPDATA%`) {
		t.Errorf("no folder: %q, %v", path, err)
	}
}

// testImport is an import with the user in appDir, SkyDemon's folders
// below docs, and latest's answer; the log goes to out.
func testImport(t *testing.T, user string, latest func() (*simbrief.Plan, error)) (
	*simbriefImport, string, *testutil.Buffer,
) {
	t.Helper()

	app, docs := t.TempDir(), t.TempDir()
	routes := filepath.Join(docs, "SkyDemon", "Routes")

	if user != "" {
		err := os.WriteFile(filepath.Join(app, simbriefUserFile), []byte(user+"\n"), 0o600)
		if err != nil {
			t.Fatal(err)
		}
	}

	l, out := testutil.Logger()
	s := newSimBriefImport(&config{routes: routes}, l)
	s.appDir = app
	s.latest = func(context.Context, simbrief.User) (*simbrief.Plan, error) { return latest() }
	s.docs = func() (string, error) { return docs, nil }

	return s, routes, out
}

// testSimBriefPlan is a plan from EDDK to EDLN by the Noervenich VOR.
func testSimBriefPlan() *simbrief.Plan {
	return &simbrief.Plan{
		ID: "1", Origin: "EDDK", Destination: "EDLN", LevelFt: 3500, VFR: false,
		Registration: "DEXXX", Procedures: simbrief.Procedures{SID: "NVO1A", Runway: "14L"},
		FuelKg: 100, FuelKnown: true, Passengers: 1, PassengerKg: 80, CargoKg: 10,
		PayloadKnown: true,
		Points: []simbrief.Point{
			{Ident: "EDDK", Lat: 50.865917, Lon: 7.142744, Type: "Aerodrome"},
			{Ident: "NVO", Lat: 50.822667, Lon: 6.636528, Type: "RadioAid"},
			{Ident: "EDLN", Lat: 51.230361, Lon: 6.5045, Type: "Aerodrome"},
		},
	}
}

var errTestOffline = errors.New("dial tcp: no route to host")

// testNoAircraftText follows the saved text of testSimBriefPlan without
// SkyDemon's aircraft of its registration: its SID, and no fuel and
// payload.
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
		{"no user", "", false, nil, "No SimBrief user set up: choose Settings → SimBrief user… in the tray menu."},
		{"bad user", "a b", false, nil, "Couldn't read your SimBrief user: simbrief-user.txt: not a SimBrief"},
		{"no routes", testSimBriefName, true, nil, "SkyDemon's Routes folder isn't there: "},
		{
			"unknown", testSimBriefName, false, simbrief.ErrUnknownUser,
			"SimBrief doesn't know your SimBrief user: check the username or pilot ID in " +
				"Settings → SimBrief user… in the tray menu.",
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
// registration, and the tray says where.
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
				`<LoadingPoint Name="Baggage" DefaultValue="5" /></LoadingPoints></Aircraft>`), 0o600)
	}

	if err != nil {
		t.Fatal(err)
	}

	// Its SID named, its fuel and payload loaded, what doesn't fit told.
	want := "Saved SimBrief EDDK-EDLN.flightplan to SkyDemon's Routes folder: open it in " +
		"SkyDemon. SID NVO1A (runway 14L). Fuel: SimBrief's 100 kg as 119 L at 0.84 kg/L, of " +
		"which 42 L don't fit in the tanks. Payload: SimBrief's 1 passenger of 80 kg, 10 kg of cargo." + servedText

	text, isErr := s.now(t.Context())
	if isErr || text != want {
		t.Fatalf("%q, %v; log %s", text, isErr, out.String())
	}

	f, err := os.Open(filepath.Join(routes, "SimBrief EDDK-EDLN.flightplan"))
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
		r.AircraftFile == "" || !slices.Equal(r.Loads, []route.Load{
		{Name: "Main Fuel Tank", Fuel: true, Amount: 77},
		{Name: "Pilot", Amount: 80},
		{Name: "Front Passenger", Amount: 80},
		{Name: "Baggage", Amount: 10},
	}) {
		t.Errorf("route %+v", r)
	}

	if strings.Contains(out.String(), testSimBriefName) ||
		!strings.Contains(out.String(), `aircraft "Diamond DA40D" (D-EXXX)`) {
		t.Errorf("log %s", out.String())
	}

	// The record in SkyDemonConnect's folder lets the import again
	// replace the file, unchanged since.
	_, err = os.Stat(filepath.Join(s.appDir, simbriefRecordFile))
	if err != nil {
		t.Error(err)
	}

	text, isErr = s.now(t.Context())
	if isErr || text != want {
		t.Errorf("again: %q, %v", text, isErr)
	}
}

// A record that can't be written leaves each import's file alone: the
// next one takes the next name.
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

	for _, want := range []string{"SimBrief EDDK-EDLN.flightplan", "SimBrief EDDK-EDLN (2).flightplan"} {
		text, isErr := s.now(t.Context())
		if isErr || text != "Saved "+want+" to SkyDemon's Routes folder: open it in SkyDemon."+
			testNoAircraftText+servedText {
			t.Errorf("%q, %v, want %s", text, isErr, want)
		}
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

	s.close()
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

		want := fmt.Sprintf(savedText, "SimBrief EDDK-EDLN.flightplan") + testNoAircraftText
		if served {
			want += servedText
		}

		if n := <-told; n.isErr || n.text != want {
			t.Errorf("told %+v, want %q", n, want)
		}

		// The import ended: the next isn't told one is running.
		s.work.work.Wait()

		s.mu.Lock()
		running := s.cancel != nil
		s.mu.Unlock()

		if running {
			t.Error("still running after it told")
		}
	}

	s.close()
}

// -routes is the routes folder, else SkyDemon's own in Documents.
func TestRoutesFolder(t *testing.T) {
	t.Parallel()

	dir, err := routesFolder(&config{routes: `D:\Routes`})
	if err != nil || dir != `D:\Routes` {
		t.Errorf("-routes: %q, %v", dir, err)
	}

	dir, err = routesFolder(&config{})
	if err == nil && !strings.HasSuffix(dir, filepath.Join("SkyDemon", "Routes")) {
		t.Errorf("default: %q", dir)
	}
}

// A write denied in SkyDemon's Routes folder in Documents, as
// Controlled folder access does, says how to allow the app.
func TestSimBriefImportBlocked(t *testing.T) {
	t.Parallel()

	if newSimBriefImport(&config{}, testutil.Log(t)).docs == nil {
		t.Fatal("no Documents folder to tell")
	}

	s, routes, _ := testImport(t, testSimBriefName, func() (*simbrief.Plan, error) {
		return testSimBriefPlan(), nil
	})

	err := os.MkdirAll(routes, 0o700)
	if err != nil {
		t.Fatal(err)
	}

	readOnly(t, routes)

	text, isErr := s.now(t.Context())
	if !isErr || !strings.HasPrefix(text, "Couldn't save the plan to SkyDemon's Routes folder: ") ||
		!strings.HasSuffix(text, "."+blockedHint) {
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

	text, err := s.forEFB(t.Context())
	if err == nil || text != "" ||
		!strings.HasPrefix(err.Error(), "SkyDemon's Routes folder isn't there: ") ||
		!strings.Contains(err.Error(), filepath.Join(documentsName, "SkyDemon", "Routes")) ||
		strings.Contains(err.Error(), docs) {
		t.Errorf("no folder: %q, %v", text, err)
	}

	err = os.MkdirAll(routes, 0o700)
	if err != nil {
		t.Fatal(err)
	}

	text, err = s.forEFB(t.Context())
	if err != nil || text != fmt.Sprintf(savedText, "SimBrief EDDK-EDLN.flightplan")+
		testNoAircraftText+servedText {
		t.Errorf("saved: %q, %v", text, err)
	}

	if strings.Count(out.String(), "simbrief: the EFB app asked for the latest plan") != 2 ||
		strings.Contains(out.String(), testSimBriefName) {
		t.Errorf("log %s", out.String())
	}

	// Without a user, the tray's text, which sends the pilot to its
	// Settings.
	err = os.Remove(filepath.Join(s.appDir, simbriefUserFile))
	if err != nil {
		t.Fatal(err)
	}

	_, err = s.forEFB(t.Context())
	if err == nil || err.Error() !=
		"No SimBrief user set up: choose Settings → SimBrief user… in the tray menu." {
		t.Errorf("no user: %v", err)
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
			filepath.Join(documentsName, "SkyDemon", "Routes", "x")},
		{`\\?\` + docs + ": denied", documentsName + ": denied"},
		{"read " + filepath.Join(s.appDir, simbriefUserFile), "read " +
			filepath.Join(localAppName, simbriefUserFile)},
		{`\\?\` + s.appDir, localAppName},
		// Typed in another case, as Windows takes it.
		{"open " + strings.ToUpper(docs) + "x", "open " + documentsName + "x"},
		{"stat " + filepath.Join(home, "Desktop"), "stat " + filepath.Join(profileName, "Desktop")},
		{`\\?\` + home, profileName},
		{"no path", "no path"},
	} {
		if got := s.efbText(tc.in); got != tc.want {
			t.Errorf("%q: %q, want %q", tc.in, got, tc.want)
		}
	}

	// Without the folders known, the text as it is.
	s.appDir = ""
	s.docs = func() (string, error) { return "", errNoAppDir }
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

	var returned atomic.Bool

	s, _, _ := testImport(t, testSimBriefName, nil)
	s.routes = func() (string, error) { return s.appDir, nil }
	s.latest = func(ctx context.Context, _ simbrief.User) (*simbrief.Plan, error) {
		returned.Store(false)

		started <- struct{}{}

		<-ctx.Done()
		// Ending takes a moment: close waits for it.
		time.Sleep(50 * time.Millisecond)
		returned.Store(true)

		return nil, ctx.Err()
	}

	told := make(chan string, 2)
	report := func(text string, _ bool) { told <- text }

	// The tray's runs: the EFB app's is refused.
	s.start(report)
	<-started

	_, err := s.forEFB(t.Context())
	if !errors.Is(err, routeserver.ErrImporting) {
		t.Errorf("during the tray's: %v", err)
	}

	s.mu.Lock()
	s.cancel()
	s.mu.Unlock()

	if text := <-told; !strings.Contains(text, "context canceled") {
		t.Errorf("tray: %q", text)
	}

	s.work.work.Wait()

	// The EFB app's runs: the tray is told one runs, and close ends it,
	// returning once it returned.
	ended := make(chan error, 1)

	go func() {
		_, err := s.forEFB(t.Context())
		ended <- err
	}()

	<-started
	s.start(report)

	if text := <-told; text != importingText {
		t.Errorf("tray during the EFB app's: %q", text)
	}

	s.close()

	if !returned.Load() {
		t.Error("close returned before the EFB app's import")
	}

	err = <-ended
	if err == nil || !strings.Contains(err.Error(), "context canceled") {
		t.Errorf("ended: %v", err)
	}

	_, err = s.forEFB(t.Context())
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

	_, err = s.forEFB(t.Context())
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

		_, _ = s.forEFB(t.Context())
	}()

	_, err = s.forEFB(t.Context())
	if !panicked || err != nil {
		t.Errorf("after a panic: %v", err)
	}

	s.close()
}

// Once closed, runNow runs nothing; before, close waits for what it runs.
func TestBackgroundRunNow(t *testing.T) {
	t.Parallel()

	var b background

	ran := false
	if !b.runNow(func() { ran = true }) || !ran {
		t.Error("not run")
	}

	b.close()

	if b.runNow(func() { t.Error("run once closed") }) {
		t.Error("ran once closed")
	}
}

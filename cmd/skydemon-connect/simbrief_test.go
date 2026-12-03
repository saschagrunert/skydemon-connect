package main

import (
	"context"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"

	"github.com/saschagrunert/skydemon-connect/internal/flightplan"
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
		Registration: "DEXXX",
		Points: []simbrief.Point{
			{Ident: "EDDK", Lat: 50.865917, Lon: 7.142744, Type: "Aerodrome"},
			{Ident: "NVO", Lat: 50.822667, Lon: 6.636528, Type: "RadioAid"},
			{Ident: "EDLN", Lat: 51.230361, Lon: 6.5045, Type: "Aerodrome"},
		},
	}
}

var errTestOffline = errors.New("dial tcp: no route to host")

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
			[]byte(`<Aircraft Name="Diamond DA40D" Registration="D-EXXX" Type="DA40" />`), 0o600)
	}

	if err != nil {
		t.Fatal(err)
	}

	text, isErr := s.now(t.Context())
	if isErr ||
		text != "Saved SimBrief EDDK-EDLN.flightplan to SkyDemon's Routes folder: open it in SkyDemon."+
			servedText {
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
		r.AircraftFile == "" {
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
	if isErr ||
		text != "Saved SimBrief EDDK-EDLN.flightplan to SkyDemon's Routes folder: open it in SkyDemon."+
			servedText {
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
			servedText {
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

		want := fmt.Sprintf(savedText, "SimBrief EDDK-EDLN.flightplan")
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

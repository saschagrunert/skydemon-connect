package main

import (
	"errors"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"runtime"
	"slices"
	"strings"
	"testing"

	"github.com/saschagrunert/skydemon-connect/internal/aircraft"
	"github.com/saschagrunert/skydemon-connect/internal/plugin"
	"github.com/saschagrunert/skydemon-connect/internal/routeserver"
	"github.com/saschagrunert/skydemon-connect/internal/testutil"
)

// testCruise is a cruise measured of title, at altFt.
func testCruise(title string, altFt float64) *aircraft.Measured {
	return &aircraft.Measured{Title: title, Levels: []aircraft.Level{
		{AltFt: altFt, Kt: 118, GPH: 8.2, Minutes: 12},
	}}
}

// The cruise measured is kept in the app's folder, by the aircraft, across
// starts, and logged.
func TestMeasuredCruiseKept(t *testing.T) {
	t.Parallel()

	l, out := testutil.Logger()
	c := &measuredCruise{log: l, dir: filepath.Join(t.TempDir(), "app")}

	told, err := c.tell("Test Trainer")
	if told != nil || err != nil {
		t.Errorf("told before: %v, %v", told, err)
	}

	if got := c.levels("Test Trainer"); got != nil {
		t.Errorf("before: %+v", got)
	}

	for _, m := range []*aircraft.Measured{
		testCruise("Test Trainer", 5500), testCruise("Other", 3000), testCruise("Test Trainer", 7500),
	} {
		err := c.keep(m)
		if err != nil {
			t.Fatal(err)
		}
	}

	again := &measuredCruise{log: l, dir: c.dir}

	got := again.levels("Test Trainer")
	if len(got) != 2 || got[0].AltFt != 7500 || got[1].AltFt != 5500 ||
		len(again.levels("Other")) != 1 || again.levels("Unknown") != nil {
		t.Errorf("%+v", got)
	}

	told, err = again.tell("Test Trainer")
	if err != nil || !slices.Equal(told, got) {
		t.Errorf("told %+v, %v", told, err)
	}

	if want := `aircraft: measured the cruise of "Test Trainer": 5,500 ft: 118 kt true, ` +
		`31.0 L/h (8.2 gal/h), over 12 min`; !strings.Contains(out.String(), want) {
		t.Errorf("log: %s", out.String())
	}
}

// A file that is no list of the app's is written anew; one that can't be
// read, or no folder, keeps nothing and says so without the path.
func TestMeasuredCruiseNotKept(t *testing.T) {
	t.Parallel()

	l, out := testutil.Logger()
	c := &measuredCruise{log: l, dir: t.TempDir()}
	path := filepath.Join(c.dir, measuredFile)

	for i, text := range []string{"not JSON", strings.Repeat("x", aircraft.MaxMeasured+1)} {
		err := os.WriteFile(path, []byte(text), 0o600)
		if err != nil {
			t.Fatal(err)
		}

		// The EFB app's question logs nothing.
		told, err := c.tell("Test Trainer")
		if told != nil || err != nil || strings.Count(out.String(), "none of") != i {
			t.Errorf("%.10s: told %v, %v, log %s", text, told, err, out.String())
		}

		err = c.keep(testCruise("Test Trainer", 5500))
		if err != nil || len(c.levels("Test Trainer")) != 1 ||
			!strings.Contains(out.String(), "measured.json is none of SkyDemonConnect's") {
			t.Errorf("%.10s: %v, log %s", text, err, out.String())
		}
	}

	err := os.Remove(path)
	if err == nil {
		err = os.Mkdir(path, 0o700)
	}

	if err != nil {
		t.Fatal(err)
	}

	err = c.keep(testCruise("Test Trainer", 5500))
	if !errors.Is(err, errMeasuredNotKept) || strings.Contains(err.Error(), c.dir) ||
		c.levels("Test Trainer") != nil ||
		!strings.Contains(out.String(), "aircraft: without the cruise measured: ") {
		t.Errorf("a folder: %v, log %s", err, out.String())
	}

	before := out.String()

	_, err = c.tell("Test Trainer")
	if !errors.Is(err, errMeasuredNotRead) || out.String() != before {
		t.Errorf("a folder: told %v, log %s", err, out.String())
	}

	none := &measuredCruise{log: l}

	told, err := none.tell("T")
	if told != nil || err != nil {
		t.Errorf("no folder: told %v, %v", told, err)
	}

	err = none.keep(testCruise("T", 1000))
	if !errors.Is(err, errNoAppDir) ||
		none.levels("T") != nil {
		t.Errorf("no folder: %v", err)
	}
}

// The aircraft made has the cruise measured of its title.
func TestAircraftMakerWithMeasured(t *testing.T) {
	t.Parallel()

	maker, folder, _, _ := testMaker(t, "", nil)
	maker.measured = func(title string) []aircraft.Level {
		if title != "Test Trainer" {
			t.Errorf("asked for %q", title)
		}

		return testCruise(title, 5500).Levels
	}

	r, err := maker.make(t.Context(), testSim(t))
	if err != nil || len(r.Measured) != 1 || !strings.HasPrefix(r.Measured[0], "5,500 ft: 118 kt") {
		t.Fatalf("%+v, %v", r, err)
	}

	b, err := os.ReadFile(filepath.Join(folder, r.File))
	if err != nil || !strings.Contains(string(b), `Name="MSFS measured"`) {
		t.Errorf("%s, %v", b, err)
	}
}

// The route server as the app sets it up keeps the cruise the EFB app
// measured in the app's folder, and makes the next aircraft with it.
//
//nolint:paralleltest // the user's folders are the test's, by t.Setenv
func TestMeasuredCruiseWired(t *testing.T) {
	home := t.TempDir()
	for _, env := range []string{"HOME", "XDG_CACHE_HOME", "LOCALAPPDATA"} {
		t.Setenv(env, home)
	}

	if !strings.HasPrefix(appDir(), home) {
		t.Fatalf("the app's folder %s isn't the test's", appDir())
	}

	routes := t.TempDir()
	srv := newRouteServer(routes, &config{routes: routes}, testLinks(t, nil),
		testEnv(nil, notRunning), plugin.Summary{}, new(plugin.Upkeep), testutil.Log(t))

	post := func(path, body string) *httptest.ResponseRecorder {
		req := httptest.NewRequestWithContext(t.Context(), http.MethodPost,
			"http://"+routeserver.Addr+path, strings.NewReader(body))
		req.Header.Set("Origin", "coui://html_ui")
		req.Header.Set(routeserver.FileHeader, "1")

		rec := httptest.NewRecorder()
		srv.ServeHTTP(rec, req)

		return rec
	}

	rec := post(routeserver.MeasuredPath, `{"title":"Test Trainer","levels":[`+
		`{"altFt":5500,"kt":118,"gph":8.2,"minutes":12}]}`)

	_, err := os.Stat(filepath.Join(appDir(), measuredFile))
	if rec.Code != http.StatusNoContent || err != nil {
		t.Fatalf("measured: %d %s, %v", rec.Code, rec.Body, err)
	}

	if runtime.GOOS == "windows" {
		// It would go into the user's own Documents folder.
		return
	}

	err = os.Mkdir(filepath.Join(home, "Documents"), 0o700)
	if err != nil {
		t.Fatal(err)
	}

	rec = post(routeserver.AircraftPath, testSimJSON)
	made, err := filepath.Glob(filepath.Join(home, "Documents", aircraftFolder(), "*"))

	if rec.Code != http.StatusOK || err != nil || len(made) != 1 {
		t.Fatalf("aircraft: %d %s, %q, %v", rec.Code, rec.Body, made, err)
	}

	b, err := os.ReadFile(made[0])
	if err != nil || !strings.Contains(string(b), `Name="MSFS measured"`) {
		t.Errorf("%s, %v", b, err)
	}
}

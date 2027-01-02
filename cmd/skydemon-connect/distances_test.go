package main

import (
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/plugin"
	"github.com/saschagrunert/skydemon-connect/internal/routeserver"
	"github.com/saschagrunert/skydemon-connect/internal/testutil"
)

// ownOf are own figures of the aircraft name, D-EXXX.
func ownOf(name string, takeoffM, landingM int) *routeserver.OwnFigures {
	return &routeserver.OwnFigures{
		Name: name, Registration: "D-EXXX", TakeoffM: takeoffM, LandingM: landingM,
		CrossLimitKt: 0,
	}
}

// keepAll keeps own by keeper, in place of all the aircraft has.
func keepAll(keeper *ownDistances, own *routeserver.OwnFigures) error {
	return keeper.Keep(own.Name, own.Registration, func(kept *routeserver.OwnFigures) {
		*kept = *own
	})
}

// The pilot's own figures are kept in the app's folder, by the aircraft,
// across starts, and logged; both 0 lets go of them.
func TestOwnDistancesKept(t *testing.T) {
	t.Parallel()

	l, out := testutil.Logger()
	dir := filepath.Join(t.TempDir(), "app")
	keeper := &ownDistances{log: l, dir: dir}

	if got := keeper.Of("DA40D", "D-EXXX"); !got.IsNone() {
		t.Errorf("before: %+v", got)
	}

	keep := func(own *routeserver.OwnFigures) {
		t.Helper()

		err := keepAll(keeper, own)
		if err != nil {
			t.Fatal(err)
		}
	}

	keep(ownOf("DA40D", 650, 0))
	keep(ownOf("Other", 500, 400))
	keep(ownOf("DA40D", 660, 0))

	if got := keeper.Of("DA40D", "d-exxx"); got.TakeoffM != 660 {
		t.Errorf("kept: %+v", got)
	}

	keeper = &ownDistances{log: l, dir: dir}
	if got := keeper.Of("DA40D", "D-EXXX"); got != *ownOf("DA40D", 660, 0) ||
		keeper.Of(
			"Other",
			"D-EXXX",
		).LandingM != 400 || keeper.Of("DA40D", "D-EXXA") != (routeserver.OwnFigures{}) {
		t.Errorf("after a restart: %+v", got)
	}

	// A change leaves what it doesn't touch.
	err := keeper.Keep("DA40D", "D-EXXX", func(own *routeserver.OwnFigures) {
		own.CrossLimitKt = 15
	})
	if got := keeper.Of("DA40D", "D-EXXX"); err != nil || got.TakeoffM != 660 ||
		got.CrossLimitKt != 15 {
		t.Errorf("the limit beside them: %+v, %v", got, err)
	}

	// The most crosswind alone is kept, too.
	limit := ownOf("DA40D", 0, 0)
	limit.CrossLimitKt = 12
	keep(limit)

	keeper = &ownDistances{log: l, dir: dir}
	if got := keeper.Of("DA40D", "D-EXXX"); got != *limit {
		t.Errorf("the limit alone: %+v", got)
	}

	keep(ownOf("DA40D", 0, 0))

	keeper = &ownDistances{log: l, dir: dir}
	if keeper.Of("DA40D", "D-EXXX") != (routeserver.OwnFigures{}) ||
		keeper.Of("Other", "D-EXXX").TakeoffM != 500 {
		t.Errorf("let go of: %+v", keeper.kept)
	}

	for _, line := range []string{
		`distances: your own for "DA40D": takeoff 660 m, landing the handbook's`,
		`distances: your own for "DA40D": takeoff the handbook's, landing the handbook's, at most 12 kt of crosswind`,
		`distances: your own for "DA40D": takeoff the handbook's, landing the handbook's` + "\n",
	} {
		if !strings.Contains(out.String(), line) {
			t.Errorf("log lacks %q:\n%s", line, out.String())
		}
	}
}

// Of more aircraft than maxOwn the one changed longest ago goes.
func TestOwnDistancesMany(t *testing.T) {
	t.Parallel()

	keeper := &ownDistances{log: testutil.Log(t), dir: t.TempDir()}
	for i := range maxOwn {
		keeper.kept = append(keeper.kept, *ownOf(strconv.Itoa(i), 500, 500))
	}

	keeper.read = true

	for _, own := range []*routeserver.OwnFigures{ownOf("0", 600, 0), ownOf("new", 500, 0)} {
		err := keepAll(keeper, own)
		if err != nil {
			t.Fatal(err)
		}
	}

	keeper = &ownDistances{log: testutil.Log(t), dir: keeper.dir}
	if keeper.Of("0", "D-EXXX").TakeoffM != 600 || keeper.Of("1", "D-EXXX").TakeoffM != 0 ||
		keeper.Of("2", "D-EXXX").TakeoffM != 500 || len(keeper.kept) != maxOwn {
		t.Errorf("%d kept", len(keeper.kept))
	}
}

// A file that is no list of the app's is written anew, without what can't be
// an aircraft's; one that can't be read, or no folder, keeps nothing and says
// so without the path, logged once.
func TestOwnDistancesNotKept(t *testing.T) {
	t.Parallel()

	l, out := testutil.Logger()
	dir := t.TempDir()
	path := filepath.Join(dir, distancesFile)

	for _, text := range []string{"not JSON", strings.Repeat("x", maxDistances+1)} {
		err := os.WriteFile(path, []byte(text), 0o600)
		if err != nil {
			t.Fatal(err)
		}

		keeper := &ownDistances{log: l, dir: dir}

		err = keepAll(keeper, ownOf("DA40D", 650, 0))
		if err != nil || !strings.Contains(out.String(),
			"distances.json is none of SkyDemonConnect's") {
			t.Errorf("%.10s: %v, log %s", text, err, out.String())
		}
	}

	err := os.WriteFile(
		path,
		[]byte(
			`[{"name":"A","takeoffM":3},{"name":"A","crossLimitKt":100},{"name":"B","takeoffM":300}]`,
		),
		0o600,
	)
	if err != nil {
		t.Fatal(err)
	}

	keeper := &ownDistances{log: l, dir: dir}
	if a := keeper.Of("A", ""); !a.IsNone() || keeper.Of("B", "").TakeoffM != 300 {
		t.Errorf("edited by hand: %+v", keeper.kept)
	}

	err = os.Remove(path)
	if err == nil {
		err = os.Mkdir(path, 0o700)
	}

	if err != nil {
		t.Fatal(err)
	}

	keeper = &ownDistances{log: l, dir: dir}
	keeper.Of("DA40D", "D-EXXX")

	err = keepAll(keeper, ownOf("DA40D", 650, 0))
	if !errors.Is(err, errOwnNotKept) || strings.Contains(err.Error(), dir) ||
		strings.Count(out.String(), "distances: without your own: ") != 1 {
		t.Errorf("a folder: %v, log %s", err, out.String())
	}

	none := &ownDistances{log: l}

	err = keepAll(none, ownOf("DA40D", 650, 0))
	if !errors.Is(err, errNoAppDir) || none.Of("DA40D", "D-EXXX").TakeoffM != 0 {
		t.Errorf("no folder: %v", err)
	}
}

// The route server as the app sets it up answers the EFB app's distances, and
// keeps the own ones in the app's folder.
//
//nolint:paralleltest // the user's folders are the test's, by t.Setenv
func TestOwnDistancesWired(t *testing.T) {
	home := t.TempDir()
	for _, env := range []string{"HOME", "XDG_CACHE_HOME", "LOCALAPPDATA"} {
		t.Setenv(env, home)
	}

	if !strings.HasPrefix(appDir(), home) {
		t.Fatalf("the app's folder %s isn't the test's", appDir())
	}

	routes := t.TempDir()
	testutil.CopyFile(t, filepath.Join("..", "..", "internal", "flightplan", "testdata",
		"LeipzigHalle - Karlovy Vary.flightplan"), filepath.Join(routes, "a.flightplan"),
		time.Now().Add(-time.Hour))

	srv := newRouteServer(routes, &config{routes: routes}, testLinks(t, nil),
		testEnv(nil, notRunning), plugin.Summary{}, new(plugin.Upkeep), testutil.Log(t))

	ask := func(method, path, body string) string {
		t.Helper()

		req := httptest.NewRequestWithContext(t.Context(), method,
			"http://"+routeserver.Addr+path, strings.NewReader(body))
		req.Header.Set("Origin", "coui://html_ui")
		req.Header.Set(routeserver.FileHeader, "1")

		rec := httptest.NewRecorder()
		srv.ServeHTTP(rec, req)

		if rec.Code != http.StatusOK {
			t.Fatalf("%s: %d %s", path, rec.Code, rec.Body)
		}

		return rec.Body.String()
	}

	var route struct {
		ID string `json:"id"`
	}

	err := json.Unmarshal([]byte(ask(http.MethodGet, "/route", "")), &route)
	if err != nil {
		t.Fatal(err)
	}

	answer := ask(http.MethodPost, routeserver.DistancesPath,
		`{"route":"`+route.ID+`","own":{"takeoffM":650,"landingM":0}}`)
	if !strings.Contains(answer, `"own":{"takeoffM":650,"landingM":0}`) {
		t.Errorf("answer: %s", answer)
	}

	b, err := os.ReadFile(filepath.Join(appDir(), distancesFile))
	if err != nil || !strings.Contains(string(b), `"name":"Diamond DA40D"`) {
		t.Errorf("%s, %v", b, err)
	}
}

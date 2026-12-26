package routeserver_test

import (
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/balance"
	"github.com/saschagrunert/skydemon-connect/internal/flightplan"
	"github.com/saschagrunert/skydemon-connect/internal/routeserver"
	"github.com/saschagrunert/skydemon-connect/internal/simbrief"
	"github.com/saschagrunert/skydemon-connect/internal/testutil"
)

// exampleDir has the planner's example, whose aircraft have an envelope.
const exampleDir = "../webplan/testdata/example/"

// noBalance is the answer where there is nothing to show.
const noBalance = `{"balance":null,"missing":""}`

// balanceServer serves the example's route EDKB-EDFE, changed by with, a text
// and the one instead.
func balanceServer(
	t *testing.T,
	cfg *routeserver.Config,
	with ...string,
) (*routeserver.Server, *testutil.Buffer) {
	t.Helper()

	s, out := aircraftServerOf(t, cfg)
	routeserver.SetNow(s, pastFiles)
	routeserver.SetCacheFor(s, 0)
	testutil.WriteFileAt(t, filepath.Join(cfg.Dir, "EDKB-EDFE.flightplan"),
		strings.NewReplacer(with...).Replace(
			testutil.ReadFile(t, exampleDir+"EDKB-EDFE.flightplan")), time.Now().Add(-time.Hour))

	return s, out
}

// getBalance is the answer to a GET of BalancePath with query.
func getBalance(t *testing.T, s http.Handler, query string) *httptest.ResponseRecorder {
	t.Helper()

	return requestTo(t, s, routeserver.BalancePath+"?"+query, http.MethodGet, coui, nil)
}

// balanceOf is the balance answered to query.
func balanceOf(t *testing.T, s http.Handler, query string) *balance.Answer {
	t.Helper()

	rec := getBalance(t, s, query)
	if rec.Code != http.StatusOK {
		t.Fatalf("%s: %d %s", query, rec.Code, rec.Body)
	}

	var got balance.Answer

	err := json.Unmarshal(rec.Body.Bytes(), &got)
	if err != nil {
		t.Fatal(err)
	}

	return &got
}

// The EFB app gets the balance of the route served, between the elevations it
// gives, and nothing is logged of it.
func TestBalance(t *testing.T) {
	t.Parallel()

	s, out := balanceServer(t, &routeserver.Config{Token: token})
	id := served(t, s).ID
	before := out.String()

	got := balanceOf(t, s, "route="+id+"&from=194&to=384")
	if b := got.Balance; b == nil || got.Missing != "" || b.State != balance.Inside ||
		b.Says != "20 mm inside" || b.Limit != balance.TooForward || len(b.Way) != 1 {
		t.Errorf("%+v, %q", b, got.Missing)
	}

	// Without elevations it is between fields at sea level.
	low := balanceOf(t, s, "route="+id).Balance
	high := balanceOf(t, s, "route="+id+"&from=2000.4&to=2000").Balance

	if low.Landing == high.Landing || low.Takeoff != high.Takeoff {
		t.Errorf("from 0 ft %+v, from 2000 ft %+v", low.Landing, high.Landing)
	}

	// Up to the destination, not from there.
	up := balanceOf(t, s, "route="+id+"&from=0&to=5000").Balance
	down := balanceOf(t, s, "route="+id+"&from=5000&to=0").Balance

	if up.Landing.Kg >= down.Landing.Kg {
		t.Errorf("up to 5000 ft %+v, down from there %+v", up.Landing, down.Landing)
	}

	path := "?route=" + id + "&nonce=" + nonce

	rec := getBalance(t, s, path[1:])
	if h := rec.Header(); h.Get("Cache-Control") != "no-store" ||
		h.Get("Access-Control-Allow-Origin") != coui ||
		h.Get(routeserver.ProofHeader) !=
			proofOf(rec, http.MethodGet, routeserver.BalancePath+path) {
		t.Errorf("%v", h)
	}

	if after := out.String(); after != before {
		t.Errorf("logged %q", strings.TrimPrefix(after, before))
	}
}

// Without a balance there is nothing to show, but the reason where the pilot
// can do something about it.
func TestBalanceMissing(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		name string
		with []string
		want string
	}{
		{"no envelope", []string{
			`Envelope="2400.00,780.000000,2400.00,980.000000,2460.00,1150.000000,` +
				`2550.00,1150.000000,2550.00,780.000000"`, `Envelope=""`,
		}, noBalance},
		{"nobody aboard", []string{
			`Weight="80.00"`, `Weight="0.00"`, `Weight="78.00"`, `Weight="0.00"`,
			`Weight="12.00"`, `Weight="0.00"`,
		}, noBalance},
		{
			"no arm",
			[]string{`EmptyArmLon="2443.10"`, `EmptyArmLon="0.00"`},
			`{"balance":null,"missing":"Balance not checked: no arm for the empty aircraft."}`,
		},
	} {
		s, _ := balanceServer(t, &routeserver.Config{}, tc.with...)

		rec := getBalance(t, s, "route="+served(t, s).ID)
		if got := strings.TrimSpace(
			rec.Body.String(),
		); rec.Code != http.StatusOK ||
			got != tc.want {
			t.Errorf("%s: %d %s", tc.name, rec.Code, got)
		}
	}
}

// Only the sim gets an answer, only to numbers, and only of a route that is or
// was served.
func TestBalanceRefused(t *testing.T) {
	t.Parallel()

	s, _ := balanceServer(t, &routeserver.Config{})
	path := routeserver.BalancePath + "?route=" + served(t, s).ID

	for _, tc := range []struct {
		method, path, origin string
		code                 int
	}{
		{http.MethodGet, path, "https://example.com", http.StatusForbidden},
		{http.MethodGet, path, "", http.StatusForbidden},
		{http.MethodPost, path, coui, http.StatusMethodNotAllowed},
		{http.MethodGet, path + "&from=x", coui, http.StatusBadRequest},
		{http.MethodGet, path + "&from=", coui, http.StatusBadRequest},
		{http.MethodGet, path + "&from=NaN", coui, http.StatusBadRequest},
		{http.MethodGet, path + "&to=Inf", coui, http.StatusBadRequest},
		{http.MethodGet, path + "&to=1e9", coui, http.StatusBadRequest},
		{http.MethodGet, routeserver.BalancePath, coui, http.StatusConflict},
		{http.MethodGet, routeserver.BalancePath + "?route=0123", coui, http.StatusConflict},
	} {
		rec := requestTo(t, s, tc.path, tc.method, tc.origin, nil)
		if rec.Code != tc.code || tc.code == http.StatusConflict &&
			strings.TrimSpace(rec.Body.String()) != routeserver.ErrRouteGone.Error() {
			t.Errorf("%s %s from %q: %d %s", tc.method, tc.path, tc.origin, rec.Code, rec.Body)
		}
	}

	off, _ := aircraftServerOf(t, &routeserver.Config{Off: true})
	if rec := getBalance(t, off, "route=0123"); rec.Code != http.StatusServiceUnavailable {
		t.Errorf("with routes off: %d %s", rec.Code, rec.Body)
	}
}

// The route flown keeps its balance once the next one is served, and one saved
// again with other loads has theirs, though its ID stays.
func TestBalanceFlown(t *testing.T) {
	t.Parallel()

	cfg := routeserver.Config{}
	s, _ := balanceServer(t, &cfg)
	flown := served(t, s).ID
	path := filepath.Join(cfg.Dir, "EDKB-EDFE.flightplan")
	was := balanceOf(t, s, "route="+flown).Balance

	testutil.WriteFileAt(t, path, strings.Replace(testutil.ReadFile(t, path),
		`Weight="78.00"`, `Weight="70.00"`, 1), time.Now().Add(-time.Minute))

	if id := served(t, s).ID; id != flown {
		t.Fatalf("the ID is %s, was %s", id, flown)
	}

	lighter := balanceOf(t, s, "route="+flown).Balance
	if lighter.Takeoff.Kg != was.Takeoff.Kg-8 {
		t.Errorf("%+v, was %+v", lighter.Takeoff, was.Takeoff)
	}

	testutil.CopyFile(t, exampleDir+"EDFE-EDKB.flightplan",
		filepath.Join(cfg.Dir, "EDFE-EDKB.flightplan"), time.Now())

	if id := served(t, s).ID; id == flown {
		t.Fatal("no next route")
	}

	if got := balanceOf(t, s, "route="+flown).Balance; got.Takeoff != lighter.Takeoff {
		t.Errorf("%+v, was %+v", got.Takeoff, lighter.Takeoff)
	}
}

// An aircraft the route only refers to, changed in SkyDemon while the route
// stays as it was saved, gives the route another key, for the EFB app to ask
// again, and another balance; with the same it has the same.
func TestBalanceAircraftChanged(t *testing.T) {
	t.Parallel()

	cfg := routeserver.Config{Plugin: plugin, Log: testutil.Log(t)}
	cfg.Dir = filepath.Join(t.TempDir(), "Routes")
	plane := filepath.Join(flightplan.AircraftFolder(cfg.Dir), "Diamond DA40D (D-EXXX).aircraft")

	for _, folder := range []string{cfg.Dir, filepath.Dir(plane)} {
		err := os.Mkdir(folder, 0o700)
		if err != nil {
			t.Fatal(err)
		}
	}

	s := routeserver.New(&cfg)
	routeserver.SetNow(s, pastFiles)
	routeserver.SetCacheFor(s, 0)

	text := testutil.ReadFile(t, exampleDir+"EDKB-EDFE.flightplan")
	from, until := strings.Index(text, "<Aircraft "), strings.Index(text, "</Aircraft>")
	testutil.WriteFileAt(t, filepath.Join(cfg.Dir, "EDKB-EDFE.flightplan"),
		text[:from]+`<AircraftReference Name="Diamond DA40D" Registration="D-EXXX" />`+
			text[until+len("</Aircraft>"):], time.Now().Add(-time.Hour))

	// Served, but its balance isn't known: no aircraft, no key.
	if r := served(t, s); r.AircraftKey != "" {
		t.Errorf("key %q without the aircraft", r.AircraftKey)
	}

	was := testutil.ReadFile(t, exampleDir+filepath.Base(plane))
	keys := map[string]bool{}

	for n, tc := range []struct {
		from, to string
		kg, mm   int
		same     bool
	}{
		{"", "", 1050, 2445, false},
		// Its arm and its envelope are in no other field of the route.
		{`EmptyArmLon="2443.10"`, `EmptyArmLon="2360.00"`, 1050, 2380, false},
		{`Envelope="2400.00,`, `Envelope="2401.00,`, 1050, 2445, false},
		{"", "", 1050, 2445, true},
	} {
		if !strings.Contains(was, tc.from) {
			t.Fatalf("no %s", tc.from)
		}

		testutil.WriteFileAt(t, plane, strings.Replace(was, tc.from, tc.to, 1),
			time.Now().Add(time.Duration(n-10)*time.Minute))

		r := served(t, s)
		if r.AircraftKey == "" || keys[r.AircraftKey] != tc.same {
			t.Errorf("%s: key %q of %v", tc.to, r.AircraftKey, keys)
		}

		keys[r.AircraftKey] = true

		at := balanceOf(t, s, "route="+r.ID).Balance.Takeoff
		if at.Kg != tc.kg || at.MM != tc.mm {
			t.Errorf("%s: %+v, want %d kg at %d mm", tc.to, at, tc.kg, tc.mm)
		}
	}
}

// Of the routes asked for only the last few are kept.
func TestBalanceAsked(t *testing.T) {
	t.Parallel()

	cfg := routeserver.Config{}
	s, _ := balanceServer(t, &cfg)
	path := filepath.Join(cfg.Dir, "EDKB-EDFE.flightplan")
	text := testutil.ReadFile(t, path)

	ids := make([]string, 0, routeserver.MaxAsked+1)

	for n := range routeserver.MaxAsked + 1 {
		testutil.WriteFileAt(t, path, strings.Replace(text, `To="N502703`,
			fmt.Sprintf(`To="N50%d03`, 27+n), 1),
			time.Now().Add(time.Duration(n-20)*time.Minute))

		id := served(t, s).ID
		if slices.Contains(ids, id) {
			t.Fatalf("no route %d", n)
		}

		ids = append(ids, id)
		balanceOf(t, s, "route="+id)
	}

	for n, id := range ids {
		want := http.StatusOK
		if n == 0 {
			want = http.StatusConflict
		}

		if rec := getBalance(t, s, "route="+id); rec.Code != want {
			t.Errorf("route %d: %d, want %d", n, rec.Code, want)
		}
	}
}

// Of a route imported from SimBrief the plan says who sits where, as in the
// planner, until the pilot says otherwise; without its word there is nothing.
func TestBalanceImported(t *testing.T) {
	t.Parallel()

	const (
		inside  = "inside"
		outside = "outside"
		placed  = "Balance not checked: SimBrief doesn't say where people and baggage are."
		nothing = ""
	)

	name := "Diamond DA40D (D-EXXX).aircraft"

	f, err := os.Open(exampleDir + name)
	if err != nil {
		t.Fatal(err)
	}

	plane, err := flightplan.ParseAircraft(f)
	if err != nil {
		t.Fatal(err)
	}

	_ = f.Close()

	for _, tc := range []struct {
		name string
		// aboard is how many are in the plan.
		aboard int
		// changed is a text of the file and the one the pilot saved instead.
		changed []string
		without bool
		want    string
	}{
		{"as planned", 1, nil, false, inside},
		{"too many", 6, nil, false, placed},
		{"loaded otherwise", 6, []string{`Weight="240`, `Weight="80`}, false, outside},
		{"without the import", 1, nil, true, nothing},
	} {
		var writer simbrief.Writer

		record := filepath.Join(t.TempDir(), "simbrief-written.json")
		dir := filepath.Join(t.TempDir(), "Routes")
		cfg := routeserver.Config{
			Dir: dir, Plugin: plugin, Log: testutil.Log(t), SimBriefRecord: record,
		}

		for _, folder := range []string{dir, flightplan.AircraftFolder(dir)} {
			err = os.Mkdir(folder, 0o700)
			if err != nil {
				t.Fatal(err)
			}
		}

		if !tc.without {
			cfg.SimBriefSeated = func(
				path string,
			) func(r *flightplan.Route) (*simbrief.Plan, bool) {
				return writer.Seated(path, record)
			}
		}

		s := routeserver.New(&cfg)
		routeserver.SetNow(s, pastFiles)
		testutil.WriteFile(t, filepath.Join(flightplan.AircraftFolder(dir), name),
			testutil.ReadFile(t, exampleDir+name))

		plan := planToBautzen()
		plan.Fuel = simbrief.Fuel{Kg: 60, Known: true}
		plan.Payload = simbrief.Payload{Passengers: tc.aboard, PassengerKg: 80, Known: true}

		err := writer.Save(dir, plan, plane, record, testutil.Log(t))
		if err != nil {
			t.Fatal(err)
		}

		path := filepath.Join(dir, simbrief.FileName)
		text := testutil.ReadFile(t, path)

		if len(tc.changed) > 0 && !strings.Contains(text, tc.changed[0]) {
			t.Fatalf("%s: no %s in %s", tc.name, tc.changed[0], text)
		}

		testutil.WriteFileAt(t, path, strings.NewReplacer(tc.changed...).Replace(text), time.Now())

		answer := balanceOf(t, s, "route="+served(t, s).ID)

		got := answer.Missing
		if answer.Balance != nil {
			got = string(answer.Balance.State)
		}

		if got != tc.want {
			t.Errorf("%s: %q, want %q\n%s", tc.name, got, tc.want, text)
		}
	}
}

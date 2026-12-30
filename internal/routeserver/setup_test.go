package routeserver_test

import (
	"encoding/json"
	"errors"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"sync"
	"testing"
	"testing/synctest"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/routeserver"
	"github.com/saschagrunert/skydemon-connect/internal/testutil"
)

// setupSwitch is a Setup that keeps the switch in memory, counting its
// saves, of a change only, which fail with err, if not nil.
type setupSwitch struct {
	mu    sync.Mutex
	on    bool
	saves int
	err   error
}

func (s *setupSwitch) On() bool {
	s.mu.Lock()
	defer s.mu.Unlock()

	return s.on
}

func (s *setupSwitch) SetOn(turnOn bool) (bool, error) {
	s.mu.Lock()
	defer s.mu.Unlock()

	if s.err != nil {
		return false, s.err
	}

	if s.on == turnOn {
		return false, nil
	}

	s.saves++
	s.on = turnOn

	return true, nil
}

// errTestSave is a save that failed, made up.
var errTestSave = errors.New("couldn't save it")

// setupServer serves the test route with sw, unless nil, and logs to the
// buffer it returns.
func setupServer(t *testing.T, sw *setupSwitch, off bool) (*routeserver.Server, *testutil.Buffer) {
	t.Helper()

	cfg := routeserver.Config{Off: off}
	if sw != nil {
		cfg.Setup = sw
	}

	s, out := aircraftServerOf(t, &cfg)
	copyRoute(t, cfg.Dir, "Padova - TrevisoS.Angelo.flightplan", time.Now())

	return s, out
}

// postSetup is the sim's POST to SetupPath with the query on, and header.
func postSetup(t *testing.T, s http.Handler, on string, header map[string]string) *httpResult {
	t.Helper()

	return postSwitch(t, s, routeserver.SetupParam+"="+on, header)
}

// postSwitch is the sim's POST to SetupPath with query, and header.
func postSwitch(
	t *testing.T,
	s http.Handler,
	query string,
	header map[string]string,
) *httpResult {
	t.Helper()

	rec := requestTo(t, s, routeserver.SetupPath+"?"+query, http.MethodPost, coui, header)

	return &httpResult{code: rec.Code, body: rec.Body.String(), header: rec.Header()}
}

// httpResult is what a request was answered.
type httpResult struct {
	code   int
	body   string
	header http.Header
}

// The answers to the plugins tell whether the cockpit set-up is on, also
// without a route, and while the routes are off, as the app's server
// then has the Setup too; without a Setup it is on.
func TestSetupTold(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		name string
		sw   *setupSwitch
		want bool
	}{
		{"none", nil, true},
		{"on", &setupSwitch{on: true}, true},
		{"off", &setupSwitch{on: false}, false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()

			s, _ := setupServer(t, tc.sw, false)

			for _, path := range []string{
				"/route?plugin=" + plugin,
				"/route?client=efb&plugin=" + plugin,
			} {
				if got := decode(
					t,
					get(t, s, routeserver.Addr, path, coui),
				); got.CockpitSetup != tc.want ||
					got.CockpitSetupDone != "" {
					t.Errorf("%s: %v %q", path, got.CockpitSetup, got.CockpitSetupDone)
				}
			}

			for _, off := range []bool{false, true} {
				cfg := routeserver.Config{Off: off}
				if tc.sw != nil {
					cfg.Setup = tc.sw
				}

				none, _ := aircraftServerOf(t, &cfg)

				rec := get(t, none, routeserver.Addr, "/route?plugin="+plugin, coui)

				var why struct {
					Reason       string `json:"reason"`
					CockpitSetup *bool  `json:"cockpitSetup"`
				}

				err := json.Unmarshal(rec.Body.Bytes(), &why)
				if rec.Code != http.StatusNotFound || err != nil || why.CockpitSetup == nil ||
					*why.CockpitSetup != tc.want {
					t.Errorf("no route, off %v: %d %s", off, rec.Code, rec.Body)
				}
			}
		})
	}
}

// The EFB app's POST turns the cockpit set-up on and off, saved only as it
// changes and logged then, and answers how it is now, which the answers
// to the plugins tell from then on.
func TestSetupSwitched(t *testing.T) {
	t.Parallel()

	switched := &setupSwitch{on: true}
	s, out := setupServer(t, switched, false)

	synctest.Test(t, func(t *testing.T) { switchSteps(t, s, switched) })

	for _, logged := range []string{"turned the cockpit set-up off", "turned the cockpit set-up on"} {
		if n := strings.Count(out.String(), logged); n != 1 {
			t.Errorf("logged %q %d times:\n%s", logged, n, out)
		}
	}
}

// switchSteps turns switched, s's Setup, off, off again and on, a second
// apart, and checks each answer.
func switchSteps(t *testing.T, s http.Handler, switched *setupSwitch) {
	t.Helper()

	for _, step := range []struct {
		on    string
		want  bool
		saves int
	}{
		{"0", false, 1},
		{"0", false, 1},
		{"1", true, 2},
	} {
		got := postSetup(t, s, step.on, file())

		var state routeserver.SetupState

		err := json.Unmarshal([]byte(got.body), &state)
		if got.code != http.StatusOK || err != nil || state.On != step.want ||
			got.header.Get("Content-Type") != "application/json" ||
			got.header.Get("Access-Control-Allow-Origin") != coui {
			t.Fatalf("%s: %d %v %s", step.on, got.code, got.header, got.body)
		}

		if switched.saves != step.saves {
			t.Errorf("%s: %d saves, want %d", step.on, switched.saves, step.saves)
		}

		if told := decode(
			t,
			get(t, s, routeserver.Addr, "/route?plugin="+plugin, coui),
		); told.CockpitSetup != step.want {
			t.Errorf("%s: told %v", step.on, told.CockpitSetup)
		}

		time.Sleep(time.Second)
	}
}

// The fuel and payload in the set-up have a switch of their own, turned
// with SetupLoadsParam, on without one: each answer tells it, with a
// route, without and with the routes off, and turning it leaves the
// set-up's alone.
func TestSetupLoadsSwitched(t *testing.T) {
	t.Parallel()

	setup, loads := &setupSwitch{on: true}, &setupSwitch{on: true}
	cfg := routeserver.Config{Setup: setup, SetupLoads: loads}
	s, out := aircraftServerOf(t, &cfg)
	tells := func(s http.Handler, code int, want string) {
		t.Helper()

		rec := get(t, s, routeserver.Addr, "/route?plugin="+plugin, coui)
		if rec.Code != code || !strings.Contains(rec.Body.String(), want) {
			t.Errorf("%d %s, want %s", rec.Code, rec.Body, want)
		}
	}

	const rest = `,"cockpitNext":true,"cockpitBug":true,"cockpitRefuel":true`

	const loaded, left = `"cockpitSetup":true,"cockpitLoads":true` + rest,
		`"cockpitSetup":true,"cockpitLoads":false` + rest

	tells(s, http.StatusNotFound, loaded)

	got := postSwitch(t, s, routeserver.SetupLoadsParam+"=0", file())
	if got.code != http.StatusOK || strings.TrimSpace(got.body) != "{"+left+"}" ||
		loads.saves != 1 || setup.saves != 0 {
		t.Errorf("turned off: %d %s", got.code, got.body)
	}

	tells(s, http.StatusNotFound, left)

	routed, _ := aircraftServerOf(t, &cfg)
	copyRoute(t, cfg.Dir, "Padova - TrevisoS.Angelo.flightplan", time.Now())
	tells(routed, http.StatusOK, left)

	routesOff, _ := aircraftServerOf(t, &routeserver.Config{Off: true, SetupLoads: loads})
	tells(routesOff, http.StatusNotFound, left)

	without, _ := aircraftServerOf(t, &routeserver.Config{Setup: setup})
	tells(without, http.StatusNotFound, loaded)

	const logged = "the EFB turned the fuel and payload in the cockpit set-up off"
	if strings.Count(out.String(), logged) != 1 {
		t.Errorf("logged:\n%s", out)
	}
}

// The next frequency on standby has a switch of its own too, turned with
// SetupNextParam: turning it leaves the others alone, and without one it is
// on, the parameter then none known, as of an older version.
func TestSetupNextSwitched(t *testing.T) {
	t.Parallel()

	setup, next := &setupSwitch{on: true}, &setupSwitch{on: true}
	s, out := aircraftServerOf(t, &routeserver.Config{Setup: setup, SetupNext: next})

	const off = `"cockpitSetup":true,"cockpitLoads":true,"cockpitNext":false,"cockpitBug":true,` +
		`"cockpitRefuel":true`

	got := postSwitch(t, s, routeserver.SetupNextParam+"=0", file())
	if got.code != http.StatusOK || strings.TrimSpace(got.body) != "{"+off+"}" ||
		next.saves != 1 || setup.saves != 0 {
		t.Errorf("turned off: %d %s", got.code, got.body)
	}

	rec := get(t, s, routeserver.Addr, "/route?plugin="+plugin, coui)
	if !strings.Contains(rec.Body.String(), off) {
		t.Errorf("%s, want %s", rec.Body, off)
	}

	if !strings.Contains(out.String(), "the EFB turned the next frequency on standby off") {
		t.Errorf("logged:\n%s", out)
	}

	without, _ := aircraftServerOf(t, &routeserver.Config{Setup: setup})

	got = postSwitch(t, without, routeserver.SetupNextParam+"=0", file())
	if got.code != http.StatusBadRequest || setup.saves != 0 {
		t.Errorf("without one: %d %s", got.code, got.body)
	}
}

// The heading bug and course, and the fuel at a stop, have one alike each,
// turned with SetupBugParam and SetupRefuelParam.
func TestSetupOthersSwitched(t *testing.T) {
	t.Parallel()

	for param, test := range map[string]struct {
		config func(*routeserver.Config, routeserver.Setup)
		off    string
		what   string
	}{
		routeserver.SetupBugParam: {
			config: func(c *routeserver.Config, s routeserver.Setup) { c.SetupBug = s },
			off:    `"cockpitBug":false,"cockpitRefuel":true`,
			what:   "the heading bug and course",
		},
		routeserver.SetupRefuelParam: {
			config: func(c *routeserver.Config, s routeserver.Setup) { c.SetupRefuel = s },
			off:    `"cockpitBug":true,"cockpitRefuel":false`,
			what:   "refuel at stops",
		},
	} {
		t.Run(param, func(t *testing.T) {
			t.Parallel()

			setup, other := &setupSwitch{on: true}, &setupSwitch{on: true}
			config := &routeserver.Config{Setup: setup}
			test.config(config, other)
			s, out := aircraftServerOf(t, config)

			off := `"cockpitSetup":true,"cockpitLoads":true,"cockpitNext":true,` + test.off

			got := postSwitch(t, s, param+"=0", file())
			if got.code != http.StatusOK || strings.TrimSpace(got.body) != "{"+off+"}" ||
				other.saves != 1 || setup.saves != 0 {
				t.Errorf("turned off: %d %s", got.code, got.body)
			}

			rec := get(t, s, routeserver.Addr, "/route?plugin="+plugin, coui)
			if !strings.Contains(rec.Body.String(), off) {
				t.Errorf("%s, want %s", rec.Body, off)
			}

			if !strings.Contains(out.String(), "the EFB turned "+test.what+" off") {
				t.Errorf("logged:\n%s", out)
			}
		})
	}
}

// The EFB app gets what the route plugin set the heading bug to, as one line
// of MaxBugSet bytes at most, and nothing once the plugin tells of none.
func TestBugSetForEFB(t *testing.T) {
	t.Parallel()

	s, _ := setupServer(t, &setupSwitch{on: true}, false)
	avionics := "/route?plugin=" + plugin
	told := func(bug string) string {
		t.Helper()
		get(t, s, routeserver.Addr, avionics+bug, coui)

		return decode(t, get(t, s, routeserver.Addr, efbAsks(""), coui)).CockpitBugDone
	}
	asks := func(line string) string {
		return "&" + routeserver.BugSetParam + "=" + url.QueryEscape(line)
	}

	const line = "Heading bug 247°, runway 25"

	if got := told(asks(line + "\x07")); got != line {
		t.Errorf("to the EFB: %q", got)
	}

	long := strings.Repeat("x", 2*routeserver.MaxBugSet)
	if got := told(asks(long)); len(got) != routeserver.MaxBugSet {
		t.Errorf("a long one: %d bytes", len(got))
	}

	if got := told(""); got != "" {
		t.Errorf("without one: %q", got)
	}
}

// The switch turns with each request, also one right after the other, but
// however many come, e.g. of another MSFS package, 60 times an hour at
// most: the others get 429, saving nothing.
func TestSetupLimits(t *testing.T) {
	t.Parallel()

	switched := &setupSwitch{on: true}
	s, _ := setupServer(t, switched, false)

	synctest.Test(t, func(t *testing.T) {
		done := 0

		for i := range 80 {
			got := postSetup(t, s, []string{"0", "1"}[i%2], file())
			if got.code == http.StatusOK {
				done++
			} else if strings.TrimSpace(got.body) != routeserver.ErrTooManySetups.Error() {
				t.Errorf("%d: %d %s", i, got.code, got.body)
			}
		}

		if done != 60 || switched.saves != 60 {
			t.Errorf("in an hour: %d switched, %d saved", done, switched.saves)
		}

		// An hour on, it is turned again.
		time.Sleep(time.Hour)

		if got := postSetup(t, s, "1", file()); got.code != http.StatusOK {
			t.Errorf("an hour later: %d %s", got.code, got.body)
		}
	})
}

// Only the sim's pages, with the header and without a body, may turn the
// set-up on or off, by 1 or 0; a save that fails is the answer, logged,
// and leaves it as it was; without a Setup there is nothing to turn,
// and with the routes off the POST is refused as the others are.
func TestSetupRefused(t *testing.T) {
	t.Parallel()

	switched := &setupSwitch{on: true}
	s, _ := setupServer(t, switched, false)

	preflight := map[string]string{
		"Access-Control-Request-Method":  http.MethodPost,
		"Access-Control-Request-Headers": routeserver.FileHeader,
	}

	rec := requestTo(t, s, routeserver.SetupPath, http.MethodOptions, coui, preflight)
	if rec.Code != http.StatusNoContent ||
		rec.Header().Get("Access-Control-Allow-Headers") != routeserver.FileHeader {
		t.Errorf("sim's preflight: %d %v", rec.Code, rec.Header())
	}

	for _, tc := range []struct {
		name, method, origin, on string
		header                   map[string]string
		code                     int
	}{
		{"web page's preflight", http.MethodOptions, "https://example.com", "0", preflight, http.StatusForbidden},
		{"web page's POST", http.MethodPost, "https://example.com", "0", file(), http.StatusForbidden},
		{"without the header", http.MethodPost, coui, "0", nil, http.StatusForbidden},
		{"GET", http.MethodGet, coui, "0", file(), http.StatusMethodNotAllowed},
		{"neither 1 nor 0", http.MethodPost, coui, "off", file(), http.StatusBadRequest},
		{"none", http.MethodPost, coui, "", file(), http.StatusBadRequest},
	} {
		rec := requestTo(t, s, routeserver.SetupPath+"?"+routeserver.SetupParam+"="+tc.on,
			tc.method, tc.origin, tc.header)
		if rec.Code != tc.code {
			t.Errorf("%s: %d %s", tc.name, rec.Code, rec.Body)
		}
	}

	if !switched.On() || switched.saves != 0 {
		t.Errorf("switched: %v, %d saves", switched.On(), switched.saves)
	}

	failing := &setupSwitch{on: true, err: errTestSave}
	fs, out := setupServer(t, failing, false)

	if got := postSetup(t, fs, "0", file()); got.code != http.StatusInternalServerError ||
		!strings.Contains(got.body, "couldn't save it") || !failing.On() ||
		!strings.Contains(out.String(), "cockpit set-up not turned off: couldn't save it") {
		t.Errorf("failing save: %d %s, %v\n%s", got.code, got.body, failing.On(), out)
	}

	none, _ := setupServer(t, nil, false)
	if got := postSetup(t, none, "0", file()); got.code != http.StatusNotFound {
		t.Errorf("without a Setup: %d", got.code)
	}

	off, _ := setupServer(t, &setupSwitch{on: true}, true)
	if got := postSetup(t, off, "0", file()); got.code != http.StatusServiceUnavailable ||
		!strings.Contains(got.body, routeserver.RoutesOffReason) {
		t.Errorf("routes off: %d %s", got.code, got.body)
	}
}

// What the route plugin's cockpit set-up did, by its query parameter, goes
// to the EFB app with the route while the plugin asks, cleaned of control
// characters but line breaks, logged as it comes; not to the plugin, nor
// once it no longer says it, e.g. in a new flight.
func TestSetupDoneForEFB(t *testing.T) {
	t.Parallel()

	s, out := setupServer(t, &setupSwitch{on: true}, false)
	avionics := "/route?plugin=" + plugin + "&client=" + routeserver.ClientG3000
	efb := "/route?client=efb&plugin=" + plugin
	done := "Cockpit set: ALT 5500\nAutopilot altitude 5,500 ft: the route's first leg"
	query := "&" + routeserver.SetupDoneParam + "=" + url.QueryEscape(done+"\x07\r")

	for range 2 {
		if got := decode(
			t,
			get(t, s, routeserver.Addr, avionics+query, coui),
		); got.CockpitSetupDone != "" {
			t.Errorf("to the plugin: %q", got.CockpitSetupDone)
		}

		if got := decode(t, get(t, s, routeserver.Addr, efb, coui)); got.CockpitSetupDone != done {
			t.Errorf("to the EFB: %q", got.CockpitSetupDone)
		}
	}

	if n := strings.Count(out.String(), "the G3000 set up the cockpit"); n != 1 {
		t.Errorf("logged %d times:\n%s", n, out)
	}

	// Changed without a request without it between, as the set-up read
	// its values again: logged as checked again, not as a second set-up.
	again := done + " (set again after it changed to 6,000 ft)"
	againQuery := "&" + routeserver.SetupDoneParam + "=" + url.QueryEscape(again)
	get(t, s, routeserver.Addr, avionics+againQuery, coui)

	if n := strings.Count(out.String(), "the G3000 set up the cockpit"); n != 1 {
		t.Errorf("checked again, logged as set up:\n%s", out)
	}

	checked := "route: the G3000's cockpit set-up, checked again: Cockpit set: ALT 5500 | "
	if !strings.Contains(out.String(), checked) {
		t.Errorf("checked again, not logged:\n%s", out)
	}

	// The route saved again, the set-up set again what it changed: logged
	// as such, its own read again as checked again.
	run2 := "&" + routeserver.SetupRunParam + "=2"
	setAgain := "Cockpit set again: ALT 6500\nAutopilot altitude 6,500 ft: the route's first " +
		"leg, changed with the route"
	get(t, s, routeserver.Addr,
		avionics+run2+"&"+routeserver.SetupDoneParam+"="+url.QueryEscape(setAgain), coui)
	get(t, s, routeserver.Addr, avionics+run2+"&"+routeserver.SetupDoneParam+"="+
		url.QueryEscape(setAgain+" (set again after it changed to 4,500 ft)"), coui)

	if !strings.Contains(out.String(), "route: the G3000 set the cockpit again, as the route "+
		"changed: Cockpit set again: ALT 6500 | ") ||
		strings.Count(out.String(), "set the cockpit again") != 1 ||
		strings.Count(out.String(), "checked again") != 2 {
		t.Errorf("set again:\n%s", out)
	}

	// The arrival presets after it, in flight: logged as such, also a
	// later one in place of the first.
	for _, line := range []string{
		"Arrival EDDP: COM1 standby Approach 120.855",
		"Arrival EDDC: COM1 standby Tower 124.805",
	} {
		get(t, s, routeserver.Addr, avionics+run2+"&"+routeserver.SetupDoneParam+"="+
			url.QueryEscape(setAgain+" (set again after it changed to 4,500 ft)\n"+
				line), coui)

		if !strings.Contains(out.String(), "route: the G3000 preset the COM radios' "+
			"standby for the arrival: "+line+"\n") {
			t.Errorf("arrival %q:\n%s", line, out)
		}
	}

	if strings.Count(out.String(), "checked again") != 2 {
		t.Errorf("arrival, logged as checked again:\n%s", out)
	}

	get(t, s, routeserver.Addr, avionics, coui)

	// A new set-up after a request without one is one again.
	get(t, s, routeserver.Addr, avionics+query, coui)

	if n := strings.Count(out.String(), "the G3000 set up the cockpit"); n != 2 {
		t.Errorf("a new set-up, logged %d times:\n%s", n, out)
	}

	get(t, s, routeserver.Addr, avionics, coui)

	if got := decode(t, get(t, s, routeserver.Addr, efb, coui)); got.CockpitSetupDone != "" {
		t.Errorf("once no longer said: %q", got.CockpitSetupDone)
	}

	// Without a route too, as the EFB app keeps it for the flight.
	none, _ := aircraftServerOf(t, &routeserver.Config{Setup: &setupSwitch{on: true}})
	get(t, none, routeserver.Addr, avionics+query, coui)

	rec := get(t, none, routeserver.Addr, efb, coui)

	var why struct {
		CockpitSetupDone string `json:"cockpitSetupDone"`
	}

	err := json.Unmarshal(rec.Body.Bytes(), &why)
	if rec.Code != http.StatusNotFound || err != nil || why.CockpitSetupDone != done {
		t.Errorf("no route: %d %s", rec.Code, rec.Body)
	}

	rec = get(t, none, routeserver.Addr, avionics, coui)
	if strings.Contains(rec.Body.String(), "cockpitSetupDone") {
		t.Errorf("no route, to the plugin: %s", rec.Body)
	}
}

// What the route plugin's set-up did is logged by its number: another is
// another set-up, also where it did the same, e.g. of the airport alone
// after the landing, which may start and end between two requests, or
// set the cockpit again; the same is that set-up's still, whatever of it
// changed, its values read again. The EFB app gets the number, and the one
// of the fuel and payload it was to load.
func TestSetupRunLogged(t *testing.T) {
	t.Parallel()

	const (
		setUp   = "the G1000 set up the cockpit; the EFB app shows what it did: "
		checked = "the G1000's cockpit set-up, checked again: "
		again   = "the G1000 set the cockpit again, as the route changed: "
		alone   = "Cockpit set: QNH 1013\nAltimeter 1013 hPa"
	)

	s, out := setupServer(t, &setupSwitch{on: true}, false)
	logged := 0

	for _, tc := range []struct{ run, done, want string }{
		{"1766400000000", alone, setUp},
		{"1766400000000", alone, ""},
		{"1766400000000", "Cockpit set: QNH 1012\nAltimeter 1012 hPa", checked},
		{"1766400000000", "Cockpit set: QNH 1012\nHeading bug 303°", checked},
		{"1766400000001", "Cockpit set: QNH 1012\nHeading bug 303°", setUp},
		{"1766400000002", "Cockpit set again: ALT 6500\nAltitude 6,500 ft", again},
		{"1766400000002", "Cockpit set again: ALT 6500\nAltitude 6,500 ft (set again)", checked},
		{"1766400000003", "Cockpit set again: ALT 6500\nAltitude 6,500 ft (set again)", again},
		// A number that isn't one is none.
		{"x", alone, setUp},
		{"-1", alone, ""},
		// An older plugin tells none: another by its first line.
		{"0", alone + " (set again)", checked},
		{"0", "Cockpit set: ALT 6500\nAltitude 6,500 ft", setUp},
		{"0", "Cockpit set again: ALT 5500\nAltitude 5,500 ft", again},
	} {
		get(t, s, routeserver.Addr, "/route?plugin="+plugin+"&"+routeserver.SetupDoneParam+
			"="+url.QueryEscape(tc.done)+"&"+routeserver.SetupRunParam+"="+tc.run+
			"&"+routeserver.SetupPlanParam+"="+tc.run, coui)

		log := out.String()[logged:]

		if tc.want == "" && strings.Contains(log, "cockpit") ||
			tc.want != "" && !strings.Contains(log,
				"route: "+tc.want+strings.ReplaceAll(tc.done, "\n", " | ")+"\n") {
			t.Errorf("%s %q: logged %q, want %q", tc.run, tc.done, log, tc.want)
		}

		run, _ := strconv.ParseInt(tc.run, 10, 64)
		got := decode(t, get(t, s, routeserver.Addr, efbAsks(""), coui))

		if got.CockpitSetupRun != max(run, 0) || got.CockpitSetupPlan != max(run, 0) ||
			got.CockpitSetupDone != tc.done {
			t.Errorf("%s: told %d, %d, %q",
				tc.run, got.CockpitSetupRun, got.CockpitSetupPlan, got.CockpitSetupDone)
		}

		logged = len(out.String())
	}
}

// While the route plugin says it failed to load the route for good, which
// the EFB app may then send, the EFB app gets neither the plugin's header
// nor what its set-up did, as it may set up itself.
func TestSetupDoneWithheld(t *testing.T) {
	t.Parallel()

	s, _ := setupServer(t, &setupSwitch{on: true}, false)
	avionics := "/route?plugin=" + plugin
	efb := "/route?client=efb&plugin=" + plugin
	id := decode(t, get(t, s, routeserver.Addr, avionics, coui)).ID

	get(t, s, routeserver.Addr, avionics+"&"+routeserver.FailedParam+"="+id+
		"&"+routeserver.SetupDoneParam+"=Cockpit+set%3A+HDG+090", coui)

	rec := get(t, s, routeserver.Addr, efb, coui)
	if got := decode(t, rec); got.CockpitSetupDone != "" ||
		rec.Header().Get(routeserver.G1000Header) != "" {
		t.Errorf("failed: %q, header %q", got.CockpitSetupDone,
			rec.Header().Get(routeserver.G1000Header))
	}
}

// What the set-up did is taken up to MaxSetupDone bytes, cut at a line's
// end, else within a character, valid UTF-8 as it is.
func TestSetupDoneCut(t *testing.T) {
	t.Parallel()

	line := strings.Repeat("°", 100) // 200 bytes
	long := strings.Repeat(line+"\n", 30)
	oneLine := "a" + strings.Repeat("°", routeserver.MaxSetupDone)

	for _, tc := range []struct {
		name, in, want string
	}{
		{"short", "Cockpit set: HDG 090\nok", "Cockpit set: HDG 090\nok"},
		{"by lines", long, strings.TrimSuffix(strings.Repeat(line+"\n", routeserver.MaxSetupDone/201), "\n")},
		{"one line", oneLine, "a" + strings.Repeat("°", routeserver.MaxSetupDone/2-1)},
		{"invalid", "a\xffb\tc", "abc"},
		// Format characters, e.g. a right-to-left override.
		{"format", "ALT \u202e0055\u200b TLA", "ALT 0055 TLA"},
		// Line and paragraph separators, which would start a line of the
		// log.
		{"separators", "ALT 5500\u2028route: forged\u2029", "ALT 5500route: forged"},
	} {
		if got := routeserver.SetupDone(tc.in); got != tc.want {
			t.Errorf("%s: %d bytes %q, want %d bytes", tc.name, len(got), got, len(tc.want))
		}
	}
}

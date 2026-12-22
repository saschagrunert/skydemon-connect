package routeserver_test

import (
	"encoding/json"
	"errors"
	"net/http"
	"net/url"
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

	const loaded, left = `"cockpitSetup":true,"cockpitLoads":true`,
		`"cockpitSetup":true,"cockpitLoads":false`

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

// However many requests come, e.g. of another MSFS package, the switch is
// turned once a second, and 60 times an hour, at most: the others get
// 429, saving nothing.
func TestSetupLimits(t *testing.T) {
	t.Parallel()

	switched := &setupSwitch{on: true}
	s, _ := setupServer(t, switched, false)

	synctest.Test(t, func(t *testing.T) {
		if got := postSetup(t, s, "0", file()); got.code != http.StatusOK {
			t.Fatalf("first: %d %s", got.code, got.body)
		}

		if got := postSetup(t, s, "1", file()); got.code != http.StatusTooManyRequests ||
			strings.TrimSpace(got.body) != routeserver.ErrTooSoon.Error() || switched.On() {
			t.Errorf("at once: %d %s", got.code, got.body)
		}

		done := 1

		for i := range 80 {
			time.Sleep(time.Second)

			got := postSetup(t, s, []string{"1", "0"}[i%2], file())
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
	setAgain := "Cockpit set again: ALT 6500\nAutopilot altitude 6,500 ft: the route's first " +
		"leg, changed with the route"
	get(t, s, routeserver.Addr,
		avionics+"&"+routeserver.SetupDoneParam+"="+url.QueryEscape(setAgain), coui)
	get(t, s, routeserver.Addr, avionics+"&"+routeserver.SetupDoneParam+"="+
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
		get(t, s, routeserver.Addr, avionics+"&"+routeserver.SetupDoneParam+"="+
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

// What the route plugin's set-up did, its first line changed as it reads
// its values again, is logged as checked again: then it says or said that
// the aircraft didn't take a value, and only within SetupReadAgain of the
// set-up. Else it is another set-up, e.g. of the airport alone after the
// landing, which may start and end between two requests. Another line
// changed later, e.g. the fuel totalizer's, is the same set-up's.
func TestSetupDoneLaterLogged(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		s, out := setupServer(t, &setupSwitch{on: true}, false)
		told := func(done string) {
			get(t, s, routeserver.Addr, "/route?plugin="+plugin+"&"+routeserver.SetupDoneParam+
				"="+url.QueryEscape(done), coui)
		}
		set := "Cockpit set: ALT 3000, COM GND\nCOM1 Ground 121.900: EDAA's"

		told("Cockpit set: ALT 3000; not taken: COM\nCOM1 Ground 121.900 not taken")
		time.Sleep(20 * time.Second)
		told(set + " (set again after the aircraft didn't take it at first)")
		time.Sleep(routeserver.SetupReadAgain)
		told(set + "\nG1000 fuel totalizer set to 75.7 L (20.0 gal): the fuel on board changed")
		// After the landing, the airport alone, its read again, and a route
		// saved soon after.
		told("Cockpit set: QNH 1013; not taken: COM\nCOM1 Unicom 122.500 not taken")
		time.Sleep(30 * time.Second)
		told("Cockpit set: QNH 1013, COM UNICOM\nCOM1 Unicom 122.500: EDBB's (set again)")
		time.Sleep(10 * time.Second)
		told("Cockpit set: ALT 3000, HDG/CRS 303, QNH 1013\nHeading bug 303°")

		log := out.String()
		if strings.Count(log, "set up the cockpit") != 3 ||
			strings.Count(log, "checked again") != 3 ||
			!strings.Contains(log, "route: the G1000 set up the cockpit; the EFB app shows what "+
				"it did: Cockpit set: QNH 1013; not taken: COM | ") ||
			!strings.Contains(log, "route: the G1000 set up the cockpit; the EFB app shows what "+
				"it did: Cockpit set: ALT 3000, HDG/CRS 303, QNH 1013 | ") {
			t.Errorf("logged:\n%s", log)
		}
	})
}

// What the route plugin's set-up did, its first line changed as a read
// again set a value again that the aircraft changed meanwhile or put
// back, and the aircraft took then, is logged as checked again.
func TestSetupDoneReadAgainLogged(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		s, out := setupServer(t, &setupSwitch{on: true}, false)
		told := func(done string) {
			get(t, s, routeserver.Addr, "/route?plugin="+plugin+"&"+routeserver.SetupDoneParam+
				"="+url.QueryEscape(done), coui)
			time.Sleep(10 * time.Second)
		}

		told("Cockpit set: QNH 1013, COM ATIS\n" +
			"COM1 Ground 121.900: changed to 124.000 meanwhile")
		told("Cockpit set: QNH 1013, COM GND/ATIS\n" +
			"COM1 Ground 121.900 (set again after the aircraft didn't take it at first)")
		told("Cockpit set: QNH 1012; not taken: COM\n" +
			"COM1 Ground went back to 124.000 after it was set, not set again: the set-up is off")
		told("Cockpit set: QNH 1012, COM GND/ATIS\n" +
			"Altimeter 1012 hPa (set again after it changed to 1009 hPa)")

		log := out.String()
		if strings.Count(log, "set up the cockpit") != 1 ||
			strings.Count(log, "checked again") != 3 {
			t.Errorf("logged:\n%s", log)
		}
	})
}

// Set up with a tap on the EFB app's Set up the cockpit now, the route
// plugin's set-up is logged as another one though it set the same, and
// its read again as checked again.
func TestSetupTappedLogged(t *testing.T) {
	t.Parallel()

	s, out := setupServer(t, &setupSwitch{on: true}, false)

	for _, done := range []string{
		"Cockpit set: QNH 1013\nAltimeter 1013 hPa",
		"Cockpit set: QNH 1013\nFor A - B: " + routeserver.SetupTapped + "10:00:00Z\nAltimeter 1013 hPa",
		"Cockpit set: QNH 1013\nFor A - B: " + routeserver.SetupTapped + "10:00:00Z\nAltimeter 1013 hPa (set again)",
		"Cockpit set: QNH 1013\nFor A - B: " + routeserver.SetupTapped + "10:01:00Z\nAltimeter 1013 hPa",
	} {
		get(t, s, routeserver.Addr, "/route?plugin="+plugin+"&"+routeserver.SetupDoneParam+
			"="+url.QueryEscape(done), coui)
	}

	log := out.String()
	if strings.Count(log, "set up the cockpit;") != 3 || strings.Count(log, "checked again") != 1 {
		t.Errorf("logged:\n%s", log)
	}
}

// In an aircraft that never takes a value, each set-up of the route
// plugin's says so: one after the other, e.g. of the airport alone after
// the landing and of a route saved soon after, is logged as set up all
// the same, as its other lines changed.
func TestSetupDoneNotTakenLogged(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		s, out := setupServer(t, &setupSwitch{on: true}, false)
		told := func(done string) {
			get(t, s, routeserver.Addr, "/route?plugin="+plugin+"&"+routeserver.SetupDoneParam+
				"="+url.QueryEscape(done), coui)
			time.Sleep(10 * time.Second)
		}

		told("Cockpit set: QNH 1013, COM UNICOM; not taken: COM2\n" +
			"For EDBB, without a route: after the landing\n" +
			"COM2 guard 121.500 not taken by this aircraft")
		told("Cockpit set: ALT 3000, HDG/CRS, QNH, COM; not taken: COM2\n" +
			"Heading bug 303°\n" +
			"COM2 guard 121.500 not taken by this aircraft")

		log := out.String()
		if strings.Count(log, "set up the cockpit") != 2 ||
			strings.Count(log, "checked again") != 0 {
			t.Errorf("logged:\n%s", log)
		}
	})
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

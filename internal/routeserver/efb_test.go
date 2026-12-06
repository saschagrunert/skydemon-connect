package routeserver_test

import (
	"net/url"
	"strconv"
	"strings"
	"testing"

	"github.com/saschagrunert/skydemon-connect/internal/routeserver"
)

// efbAsks is the EFB app's request for the route, with query.
func efbAsks(query string) string {
	return "/route?" + routeserver.ClientParam + "=" + routeserver.ClientEFB +
		"&" + routeserver.PluginParam + "=" + plugin + query
}

// What the EFB app's own cockpit set-up does, by its query parameter, is
// logged as it changes, its lines on one, cleaned as the route plugin's;
// again after a request without it, e.g. in the next flight; not from a
// request outside the sim, nor the route plugin's as the EFB's.
func TestEFBSetupLogged(t *testing.T) {
	t.Parallel()

	s, out := setupServer(t, &setupSwitch{on: true}, false)
	waits := "waits for the avionics' power"
	done := "Cockpit set: COM ATIS/DEL\nCOM1 standby not set: no COM1"
	query := func(text string) string {
		return "&" + routeserver.SetupDoneParam + "=" + url.QueryEscape(text)
	}

	for _, path := range []string{
		efbAsks(query(waits + "\x07")),
		efbAsks(query(waits)),
		efbAsks(query(done)),
		efbAsks(query(done)),
		efbAsks(""),
		efbAsks(query(done)),
	} {
		get(t, s, routeserver.Addr, path, coui)
	}

	get(t, s, routeserver.Addr, efbAsks(query("from a browser")), "")
	get(t, s, routeserver.Addr, "/route?plugin="+plugin+query("the G1000's"), coui)

	log := out.String()
	for text, n := range map[string]int{
		"route: the EFB's cockpit set-up: " + waits + "\n": 1,
		"route: the EFB's cockpit set-up: Cockpit set: COM ATIS/DEL | " +
			"COM1 standby not set: no COM1\n": 2,
		"from a browser":                        0,
		"the EFB's cockpit set-up: the G1000's": 0,
	} {
		if got := strings.Count(log, text); got != n {
			t.Errorf("%q logged %d times, not %d:\n%s", text, got, n, log)
		}
	}
}

// The EFB app's page's width is logged as it changes, a number of 1 to
// MaxWidth as the app writes it, measured by what it names, else not.
func TestEFBWidthLogged(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		width, by, want string
	}{
		{"935", "area", "the EFB app's page is 935 px wide, measured by its area"},
		{"1", "container", "page is 1 px wide, measured by its container"},
		{strconv.Itoa(routeserver.MaxWidth), "panel", "page is 20000 px wide"},
		{"1100", "window", "page is 1100 px wide, measured by its window"},
		{"0", "area", ""},
		{"20001", "area", ""},
		{"-5", "area", ""},
		{"+5", "area", ""},
		{"0935", "area", ""},
		{"9.5", "area", ""},
		{"935", "", ""},
		{"935", "eye", ""},
		{"", "area", ""},
	} {
		s, out := setupServer(t, nil, false)
		get(t, s, routeserver.Addr, efbAsks("&"+routeserver.WidthParam+"="+
			url.QueryEscape(tc.width)+"&"+routeserver.WidthByParam+"="+tc.by), coui)

		log := out.String()
		if tc.want == "" && strings.Contains(log, "px wide") ||
			tc.want != "" && strings.Count(log, tc.want) != 1 {
			t.Errorf("%q by %q: want %q, logged:\n%s", tc.width, tc.by, tc.want, log)
		}
	}
}

// Each is logged once while it stays, again after another, and up to
// MaxEFBWidths and MaxSetupStates times, as any package could send others
// with each request.
func TestEFBLoggedAtMost(t *testing.T) {
	t.Parallel()

	s, out := setupServer(t, nil, false)
	width := func(w int) string {
		return "&" + routeserver.WidthParam + "=" + strconv.Itoa(w) +
			"&" + routeserver.WidthByParam + "=area"
	}

	get(t, s, routeserver.Addr, efbAsks(width(500)), coui)
	get(t, s, routeserver.Addr, efbAsks(width(500)), coui)

	for w := range routeserver.MaxEFBWidths + 5 {
		get(t, s, routeserver.Addr, efbAsks(width(501+w)), coui)
	}

	for i := range routeserver.MaxSetupStates + 5 {
		get(t, s, routeserver.Addr, efbAsks("&"+routeserver.SetupDoneParam+
			"=waits+"+strconv.Itoa(i)), coui)
	}

	log := out.String()
	if n := strings.Count(log, " 500 px wide"); n != 1 {
		t.Errorf("the same width logged %d times", n)
	}

	if n := strings.Count(log, "px wide"); n != routeserver.MaxEFBWidths {
		t.Errorf("%d widths logged", n)
	}

	if n := strings.Count(log, "the EFB's cockpit set-up"); n != routeserver.MaxSetupStates {
		t.Errorf("%d set-ups logged", n)
	}

	// The route plugin's, what it does and what it did, each so too.
	avionics := "/route?plugin=" + plugin + "&client=" + routeserver.ClientG3000

	for i := range routeserver.MaxSetupStates + 5 {
		n := strconv.Itoa(i)
		get(t, s, routeserver.Addr, avionics+"&"+routeserver.SetupStateParam+"=waits+"+n, coui)
		get(t, s, routeserver.Addr, avionics+"&"+routeserver.SetupDoneParam+"=set+"+n, coui)
	}

	log = out.String()
	for text, n := range map[string]int{
		"the G3000's cockpit set-up: waits":     routeserver.MaxSetupStates,
		"the G3000 set up the cockpit; the EFB": routeserver.MaxSetupStates,
	} {
		if got := strings.Count(log, text); got != n {
			t.Errorf("%q logged %d times, not %d", text, got, n)
		}
	}
}

// With SkyDemon routes off, what the EFB app tells of itself is logged
// too, from the sim only.
func TestEFBLoggedRoutesOff(t *testing.T) {
	t.Parallel()

	s, out := setupServer(t, nil, true)
	query := "&" + routeserver.WidthParam + "=935&" + routeserver.WidthByParam + "=area&" +
		routeserver.SetupDoneParam + "=" + url.QueryEscape("Cockpit not set up: it is off")

	get(t, s, routeserver.Addr, efbAsks(query+"+x"), "")

	rec := get(t, s, routeserver.Addr, efbAsks(query), coui)
	if !strings.Contains(rec.Body.String(), routeserver.RoutesOffReason) {
		t.Errorf("not off: %s", rec.Body)
	}

	log := out.String()
	for text, n := range map[string]int{
		"the EFB app's page is 935 px wide, measured by its area":          1,
		"route: the EFB's cockpit set-up: Cockpit not set up: it is off\n": 1,
		"it is off x": 0,
	} {
		if got := strings.Count(log, text); got != n {
			t.Errorf("%q logged %d times, not %d:\n%s", text, got, n, log)
		}
	}
}

// What the route plugin's cockpit set-up does, by its query parameter,
// e.g. that it waits for the avionics' power, goes to the EFB app with
// what it did while the plugin asks, as that does, logged as it changes;
// what it did is logged in full.
func TestSetupStateForEFB(t *testing.T) {
	t.Parallel()

	s, out := setupServer(t, &setupSwitch{on: true}, false)
	avionics := "/route?plugin=" + plugin + "&client=" + routeserver.ClientG3000
	waits := "Cockpit set-up waits for the avionics' power\nPower after 30 s: none"
	state := "&" + routeserver.SetupStateParam + "=" + url.QueryEscape(waits+"\x07")

	for range 2 {
		get(t, s, routeserver.Addr, avionics+state, coui)

		if got := decode(
			t,
			get(t, s, routeserver.Addr, efbAsks(""), coui),
		); got.CockpitSetupState != waits ||
			got.CockpitSetupDone != "" {
			t.Errorf("to the EFB: %q, %q", got.CockpitSetupState, got.CockpitSetupDone)
		}
	}

	done := "Cockpit set: HDG 090\nHeading bug 090°"
	get(
		t,
		s,
		routeserver.Addr,
		avionics+"&"+routeserver.SetupDoneParam+"="+url.QueryEscape(done),
		coui,
	)

	if got := decode(
		t,
		get(t, s, routeserver.Addr, efbAsks(""), coui),
	); got.CockpitSetupState != "" ||
		got.CockpitSetupDone != done {
		t.Errorf("once done: %q, %q", got.CockpitSetupState, got.CockpitSetupDone)
	}

	log := out.String()
	for text, n := range map[string]int{
		"route: the G3000's cockpit set-up: Cockpit set-up waits for the avionics' power | " +
			"Power after 30 s: none\n": 1,
		"route: the G3000 set up the cockpit; the EFB app shows what it did: " +
			"Cockpit set: HDG 090 | Heading bug 090°\n": 1,
	} {
		if got := strings.Count(log, text); got != n {
			t.Errorf("%q logged %d times, not %d:\n%s", text, got, n, log)
		}
	}

	// Without a route too.
	none, _ := aircraftServerOf(t, &routeserver.Config{Setup: &setupSwitch{on: true}})
	get(t, none, routeserver.Addr, avionics+state, coui)

	if rec := get(
		t,
		none,
		routeserver.Addr,
		efbAsks(""),
		coui,
	); !strings.Contains(
		rec.Body.String(),
		`"cockpitSetupState":"Cockpit set-up waits`,
	) {
		t.Errorf("no route: %s", rec.Body)
	}
}

package routeserver_test

import (
	"context"
	"net"
	"net/http"
	"net/url"
	"slices"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"testing/synctest"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/position"
	"github.com/saschagrunert/skydemon-connect/internal/route"
	"github.com/saschagrunert/skydemon-connect/internal/routeserver"
	"github.com/saschagrunert/skydemon-connect/internal/testutil"
)

// efbAsks is the EFB app's request for the route, with query.
func efbAsks(query string) string {
	return "/route?" + routeserver.ClientParam + "=" + routeserver.ClientEFB +
		"&" + routeserver.PluginParam + "=" + plugin + query
}

// What the EFB app's own cockpit set-up does, by its query parameter, is
// logged as it changes, its lines on one, cleaned as the route plugin's;
// again after a request without it, or in another flight, which is
// logged too; not from a request outside the sim, nor the route plugin's
// as the EFB's.
func TestEFBSetupLogged(t *testing.T) {
	t.Parallel()

	s, out := setupServer(t, &setupSwitch{on: true}, false)
	waits := "waits for the avionics' power"
	done := "Cockpit set: COM DEL/ATIS\nCOM1 standby not set: no COM1"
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
		// The same in the next flight, as SkyDemonConnect may not have
		// heard of the one in between, and again in it.
		efbAsks(query(waits) + "&" + routeserver.FlightParam + "=1"),
		efbAsks(query(waits) + "&" + routeserver.FlightParam + "=2"),
		efbAsks(query(waits) + "&" + routeserver.FlightParam + "=2"),
	} {
		get(t, s, routeserver.Addr, path, coui)
	}

	get(t, s, routeserver.Addr, efbAsks(query("from a browser")), "")
	get(t, s, routeserver.Addr, "/route?plugin="+plugin+query("the G1000's"), coui)

	log := out.String()
	for text, n := range map[string]int{
		"route: the EFB's cockpit set-up: " + waits + "\n":                       3,
		"route: the EFB is in its flight 1, counted since the EFB app started\n": 1,
		"route: the EFB is in its flight 2,":                                     1,
		"route: the EFB's cockpit set-up: Cockpit set: COM DEL/ATIS | " +
			"COM1 standby not set: no COM1\n": 2,
		"from a browser":                        0,
		"the EFB's cockpit set-up: the G1000's": 0,
	} {
		if got := strings.Count(log, text); got != n {
			t.Errorf("%q logged %d times, not %d:\n%s", text, got, n, log)
		}
	}
}

// The leg the EFB app's pilot log flies and the GPS's waypoints it reads,
// by their query parameters, are logged as they change, on one line,
// cleaned and cut short, the waypoints "none" where it reads none; again
// after a request without them, or in another flight; not from a request
// without them, as from an older EFB app.
func TestEFBLegLogged(t *testing.T) {
	t.Parallel()

	s, out := setupServer(t, nil, false)
	leg := func(text string) string {
		return "&" + routeserver.LegParam + "=" + url.QueryEscape(text)
	}
	gps := func(prev, next string) string {
		return "&" + routeserver.GPSPrevParam + "=" + url.QueryEscape(prev) +
			"&" + routeserver.GPSNextParam + "=" + url.QueryEscape(next)
	}
	onward := "on the leg to OSMOX (passed LOMED at 08:02Z)"
	long := "on the leg to " + strings.Repeat("x", routeserver.MaxLeg)

	for _, path := range []string{
		efbAsks(""),
		efbAsks(leg("on the first leg, to LOMED, until the takeoff") + gps("", "")),
		efbAsks(leg("on the first leg, to LOMED, until the takeoff") + gps("", "")),
		efbAsks(leg(onward+"\n\u202e") + gps(" lomed\x07", "OSMOX")),
		efbAsks(leg(onward) + gps(" lomed", "OSMOX")),
		efbAsks(gps("", "OSMOX")),
		efbAsks(leg(onward) + gps("", "OSMOX")),
		efbAsks(leg(long) + gps(strings.Repeat("Y", 100), "")),
		// The same in the next flight.
		efbAsks(leg(onward) + gps("", "OSMOX") + "&" + routeserver.FlightParam + "=2"),
	} {
		get(t, s, routeserver.Addr, path, coui)
	}

	log := out.String()
	for text, n := range map[string]int{
		"route: the EFB's pilot log: on the first leg, to LOMED, until the takeoff\n": 1,
		"route: the EFB reads the GPS's waypoints: from none to none\n":               1,
		"route: the EFB's pilot log: " + onward + "\n":                                3,
		"route: the EFB reads the GPS's waypoints: from lomed to OSMOX\n":             1,
		"route: the EFB reads the GPS's waypoints: from none to OSMOX\n":              2,
		"route: the EFB's pilot log: on the leg to " +
			strings.Repeat("x", routeserver.MaxLeg-len("on the leg to ")) + "\n": 1,
		"route: the EFB reads the GPS's waypoints: from " +
			strings.Repeat("Y", routeserver.MaxGPSIdent) + " to none\n": 1,
		"\u202e": 0,
		" | ":    0,
	} {
		if got := strings.Count(log, text); got != n {
			t.Errorf("%q logged %d times, not %d:\n%s", text, got, n, log)
		}
	}
}

// The departure's frequencies in the sim, which the cockpit set-up of the
// EFB app or of the route plugin looked up, by their query parameter,
// are logged as they change, each client's, on one line, cleaned and cut
// short; again after a request without them; not from a request outside
// the sim.
func TestFreqsLogged(t *testing.T) {
	t.Parallel()

	s, out := setupServer(t, nil, false)
	freqs := func(text string) string {
		return "&" + routeserver.FreqsParam + "=" + url.QueryEscape(text)
	}
	eddm := "EDDM's frequencies in the sim: Clearance DELIVERY 121.730, Ground APRON 121.705"
	long := "EDDF's frequencies in the sim: " + strings.Repeat("x", routeserver.MaxFreqs)

	for _, path := range []string{
		efbAsks(""),
		efbAsks(freqs(eddm + "\x07")),
		efbAsks(freqs(eddm)),
		efbAsks(""),
		efbAsks(freqs(eddm)),
		efbAsks(freqs(long)),
		// The route plugin's, the same: its own.
		"/route?" + routeserver.PluginParam + "=" + plugin + freqs(eddm),
		"/route?" + routeserver.PluginParam + "=" + plugin + freqs(eddm),
	} {
		get(t, s, routeserver.Addr, path, coui)
	}

	get(t, s, routeserver.Addr, efbAsks(freqs("from a browser")), "")

	log := out.String()
	for text, n := range map[string]int{
		"route: the EFB's cockpit set-up: " + eddm + "\n":   2,
		"route: the G1000's cockpit set-up: " + eddm + "\n": 1,
		"route: the EFB's cockpit set-up: " +
			long[:routeserver.MaxFreqs] + "\n": 1,
		"from a browser": 0,
		"\x07":           0,
	} {
		if got := strings.Count(log, text); got != n {
			t.Errorf("%q logged %d times, not %d:\n%s", text, got, n, log)
		}
	}
}

// What a cockpit set-up logged of how it set the cockpit, by its query
// parameter, is logged a line each, every line of every request, also
// one the same as before, cleaned and cut short, each client's as its
// own; not from a request outside the sim. Of each client, up to
// MaxNoteLines within an hour, then once that they are no longer, and
// again an hour after the first.
func TestNotesLogged(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		s, out := setupServer(t, nil, false)
		notes := func(text string) string {
			return "&" + routeserver.NotesParam + "=" + url.QueryEscape(text)
		}
		alt := "ALT 700 stepped by K:AP_ALT_VAR_SET_ENGLISH: 11 x, ALT now 4500"
		fuel := "fuel totalizer set to 40.0 gal: the fuel on board changed on the ground"
		g1000 := "/route?" + routeserver.PluginParam + "=" + plugin
		long := strings.Repeat("x", routeserver.MaxNotes+10)

		for _, path := range []string{
			g1000 + notes(alt+"\n\n "+fuel+"\x07\u202e"),
			g1000 + notes(alt),
			g1000,
			efbAsks(notes(alt)),
			efbAsks(notes(long)),
		} {
			get(t, s, routeserver.Addr, path, coui)
		}

		get(t, s, routeserver.Addr, g1000+notes("from a browser"), "")

		log := out.String()
		for text, n := range map[string]int{
			"route: the G1000's cockpit set-up: " + alt + "\n":                       2,
			"route: the G1000's cockpit set-up: " + fuel + "\n":                      1,
			"route: the EFB's cockpit set-up: " + alt + "\n":                         1,
			"route: the EFB's cockpit set-up: " + long[:routeserver.MaxNotes] + "\n": 1,
			"from a browser": 0,
			"\x07":           0,
			"\u202e":         0,
		} {
			if got := strings.Count(log, text); got != n {
				t.Errorf("%q logged %d times, not %d:\n%s", text, got, n, log)
			}
		}

		g3x := "/route?" + routeserver.PluginParam + "=" + plugin + "&" +
			routeserver.ClientParam + "=" + routeserver.ClientG3X
		for i := range routeserver.MaxNoteLines {
			get(t, s, routeserver.Addr, g3x+notes("a\nb "+strconv.Itoa(i)), coui)
		}

		log = out.String()
		capped := "route: the G3X Touch sent " +
			strconv.Itoa(routeserver.MaxNoteLines) +
			" lines of its cockpit set-up and hooks within an hour: not logged again until "

		for text, n := range map[string]int{
			"route: the G3X Touch's cockpit set-up: a\n": routeserver.MaxNoteLines / 2,
			"route: the G3X Touch's cockpit set-up: b ":  routeserver.MaxNoteLines / 2,
			"route: the G1000 sent ":                     0,
			capped:                                       1,
		} {
			if got := strings.Count(log, text); got != n {
				t.Errorf("%q logged %d times, not %d", text, got, n)
			}
		}

		// The G1000's still are.
		get(t, s, routeserver.Addr, g1000+notes("still"), coui)

		// An hour after the first, again.
		time.Sleep(time.Hour)
		get(t, s, routeserver.Addr, g3x+notes("again"), coui)

		log = out.String()
		for _, text := range []string{
			"route: the G1000's cockpit set-up: still\n",
			"route: the G3X Touch's cockpit set-up: again\n",
		} {
			if !strings.Contains(log, text) {
				t.Errorf("%q not logged:\n%s", text, log)
			}
		}
	})
}

// A note of the hooks a script found, see HooksNote, and one of its pilot
// log, see FlownNote, are logged as these, not as what its cockpit set-up
// did, among the lines of the set-up's notes, each client's as its own.
func TestHooksNoteLogged(t *testing.T) {
	t.Parallel()

	s, out := setupServer(t, nil, false)
	notes := func(text string) string {
		return "&" + routeserver.NotesParam + "=" + url.QueryEscape(text)
	}
	hooks := "dialog open (openPopup): found; pane wanted (desiredDisplayPane): " +
		"not found, with no pane selected, one dialog for both panes"
	g3000 := "/route?" + routeserver.PluginParam + "=" + plugin + "&" +
		routeserver.ClientParam + "=" + routeserver.ClientG3000

	get(t, s, routeserver.Addr, g3000+notes(routeserver.HooksNote+hooks+"\nALT 700 stepped"), coui)
	get(t, s, routeserver.Addr, efbAsks(notes(routeserver.HooksNote+"notifications: found\n"+
		routeserver.FlownNote+"has SimBrief's SID TESTA1N again")), coui)

	log := out.String()
	for text, n := range map[string]int{
		"route: the G3000's hooks: " + hooks + "\n":                      1,
		"route: the G3000's cockpit set-up: ALT 700 stepped\n":           1,
		"route: the EFB's hooks: notifications: found\n":                 1,
		"route: the EFB's pilot log: has SimBrief's SID TESTA1N again\n": 1,
		"cockpit set-up: " + routeserver.HooksNote:                       0,
		"cockpit set-up: " + routeserver.FlownNote:                       0,
	} {
		if got := strings.Count(log, text); got != n {
			t.Errorf("%q logged %d times, not %d:\n%s", text, got, n, log)
		}
	}
}

// The width of its page that an older EFB app sends is ignored: answered
// as without it, and not logged.
func TestEFBWidthIgnored(t *testing.T) {
	t.Parallel()

	s, out := setupServer(t, nil, false)
	want := get(t, s, routeserver.Addr, efbAsks(""), coui)
	rec := get(t, s, routeserver.Addr, efbAsks("&width=936&by=area"), coui)

	if rec.Code != want.Code || rec.Body.String() != want.Body.String() {
		t.Errorf("%d %s, want %d %s", rec.Code, rec.Body, want.Code, want.Body)
	}

	if log := out.String(); strings.Contains(log, "wide") {
		t.Errorf("logged:\n%s", log)
	}
}

// Each is logged up to MaxSetupStates times within an hour, as any
// package could send others with each request, then once that they are
// no longer, and again an hour after the first, so that a copy that runs
// for many flights logs them all.
func TestEFBLoggedAtMost(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		s, out := setupServer(t, nil, false)

		for i := range routeserver.MaxSetupStates + 5 {
			get(t, s, routeserver.Addr, efbAsks("&"+routeserver.SetupDoneParam+
				"=waits+"+strconv.Itoa(i)), coui)
		}

		log := out.String()
		if n := strings.Count(log, "the EFB's cockpit set-up: "); n != routeserver.MaxSetupStates {
			t.Errorf("%d set-ups logged", n)
		}

		capped := "the EFB's cockpit set-up changed " + strconv.Itoa(routeserver.MaxSetupStates) +
			" times within an hour: not logged again until "
		if n := strings.Count(log, capped); n != 1 {
			t.Errorf("logged %d times that they stop\n%s", n, log)
		}

		// The route plugin's, what it does, what it did and the route it
		// failed to load, each so too.
		avionics := "/route?plugin=" + plugin + "&client=" + routeserver.ClientG3000

		for i := range routeserver.MaxSetupStates + 5 {
			n := strconv.Itoa(i)
			get(t, s, routeserver.Addr, avionics+"&"+routeserver.SetupStateParam+"=waits+"+n, coui)
			get(t, s, routeserver.Addr, avionics+"&"+routeserver.SetupDoneParam+"=set+"+n+
				"&"+routeserver.SetupRunParam+"="+strconv.Itoa(i+1), coui)
			get(t, s, routeserver.Addr, avionics+"&"+routeserver.FailedParam+"=r"+n, coui)
		}

		log = out.String()
		for text, n := range map[string]int{
			"the G3000's cockpit set-up: waits":                        routeserver.MaxSetupStates,
			"the G3000 set up the cockpit; the EFB":                    routeserver.MaxSetupStates,
			"the G3000 failed to load the route; the EFB app may send": routeserver.MaxSetupStates,
			"the G3000's cockpit set-up changed ":                      1,
			"what the G3000 set up changed ":                           1,
			"the route the G3000 failed to load changed ":              1,
		} {
			if got := strings.Count(log, text); got != n {
				t.Errorf("%q logged %d times, not %d", text, got, n)
			}
		}

		// An hour after the first, again.
		time.Sleep(time.Hour)

		before := len(out.String())

		get(t, s, routeserver.Addr, efbAsks("&"+routeserver.SetupDoneParam+"=waits+again"), coui)

		if log := out.String()[before:]; !strings.Contains(log,
			"the EFB's cockpit set-up: waits again") {
			t.Errorf("not logged again an hour later:\n%s", log)
		}
	})
}

// With SkyDemon routes off, what the EFB app tells of itself is logged
// too, from the sim only.
func TestEFBLoggedRoutesOff(t *testing.T) {
	t.Parallel()

	s, out := setupServer(t, nil, true)
	query := "&" + routeserver.SetupDoneParam + "=" +
		url.QueryEscape("Cockpit not set up: the set-up is off") +
		"&" + routeserver.LegParam + "=" + url.QueryEscape("on the leg to OSMOX (joined it)") +
		"&" + routeserver.GPSPrevParam + "=&" + routeserver.GPSNextParam + "=OSMOX"

	get(t, s, routeserver.Addr, efbAsks(query+"+x"), "")

	rec := get(t, s, routeserver.Addr, efbAsks(query), coui)
	if !strings.Contains(rec.Body.String(), routeserver.RoutesOffReason) {
		t.Errorf("not off: %s", rec.Body)
	}

	log := out.String()
	for text, n := range map[string]int{
		"route: the EFB's cockpit set-up: Cockpit not set up: the set-up is off\n": 1,
		"route: the EFB's pilot log: on the leg to OSMOX (joined it)\n":            1,
		"route: the EFB reads the GPS's waypoints: from none to OSMOX\n":           1,
		"the set-up is off x": 0,
	} {
		if got := strings.Count(log, text); got != n {
			t.Errorf("%q logged %d times, not %d:\n%s", text, got, n, log)
		}
	}
}

// The avionics' flight plan, as the route plugin tells it, goes to the EFB
// app as it is, while the plugin asks and tells it, and to no one else; the
// log says once that it differs from the route, not each change of it, and
// as it no longer does. One too long is dropped, not cut, as is one of more
// than a line of clean text.
func TestAvionicsPlanForEFB(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		s, out := setupServer(t, &setupSwitch{on: true}, false)
		tells := func(client, plan string) string {
			t.Helper()

			asks := "/route?plugin=" + plugin + client
			if plan != "" {
				asks += "&" + routeserver.PlanParam + "=" + url.QueryEscape(plan)
			}

			own := decode(t, get(t, s, routeserver.Addr, asks, coui))
			if own.AvionicsPlan != "" {
				t.Errorf("told back to the route plugin: %q", own.AvionicsPlan)
			}

			return decode(t, get(t, s, routeserver.Addr, efbAsks(""), coui)).AvionicsPlan
		}

		longest := strings.Repeat("x", routeserver.MaxPlan)
		for _, plan := range []string{"3F2A~1~~3_ILS 23~0-3", "3F2A~2~~3_ILS 23~0-3", longest} {
			if got := tells("", plan); got != plan {
				t.Errorf("%q told as %q", plan, got)
			}
		}

		for _, odd := range []string{longest + "x", "3F2A~1\n0-3", "3F2A~1\x07", "3F2A~1\u202e", ""} {
			if got := tells("", odd); got != "" {
				t.Errorf("%q told as %q", odd, got)
			}
		}

		// In another aircraft: of no request but the last.
		if got := tells("&client="+routeserver.ClientG3000, "3F2A~1~~~0~2"); got != "3F2A~1~~~0~2" {
			t.Errorf("from the G3000: %q", got)
		}

		if got := decode(
			t, get(t, s, routeserver.Addr, "/route", ""),
		).AvionicsPlan; got != "" {
			t.Errorf("to a browser: %q", got)
		}

		// Once the plugin no longer asks, it is gone.
		time.Sleep(routeserver.G1000Fresh)

		if got := decode(
			t, get(t, s, routeserver.Addr, efbAsks(""), coui),
		).AvionicsPlan; got != "" {
			t.Errorf("without the plugin: %q", got)
		}

		log := out.String()
		for text, n := range map[string]int{
			"route: the G1000's flight plan differs from the route: the pilot log follows it\n": 1,
			"route: the pilot log no longer follows the G1000's flight plan\n":                  1,
			"route: the G3000's flight plan differs from the route: the pilot log follows it\n": 1,
			"ILS 23": 0,
		} {
			if got := strings.Count(log, text); got != n {
				t.Errorf("%q logged %d times, not %d:\n%s", text, got, n, log)
			}
		}
	})
}

// The SID and the STAR loaded in the avionics go to the EFB app with their
// flight plan, also where that couldn't be told, and as that does.
func TestAvionicsProceduresForEFB(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		s, _ := setupServer(t, &setupSwitch{on: true}, false)
		shows := func() string {
			t.Helper()

			return decode(t, get(t, s, routeserver.Addr, efbAsks(""), coui)).AvionicsProcedures
		}

		const (
			both   = "3F2A~1_3_LAVAA5_BBBBB_10R~5_7_HELNS5_SEA_16L"
			limits = both + "~1o100_2bF120-900ku250_3ka210_8a250"
			// Behind them the approach, also without a route sent.
			approach = "~nf_50.0000_8.0000_ILS_110.30_IFSW_257_3.0_80_FRANK_TAGIL.079.L.10m.400_EDFE_ILS 26"
		)

		for text, want := range map[string]string{
			both:              both,
			limits:            limits,
			limits + approach: limits + approach,
			"~~~" + approach:  "~~~" + approach,
			strings.Repeat("x", routeserver.MaxProcedures):   strings.Repeat("x", routeserver.MaxProcedures),
			strings.Repeat("x", routeserver.MaxProcedures+1): "",
			"3F2A~1\n~": "",
			"":          "",
		} {
			own := decode(t, get(t, s, routeserver.Addr, "/route?plugin="+plugin+
				"&"+routeserver.ProceduresParam+"="+url.QueryEscape(text), coui))
			if own.AvionicsProcedures != "" {
				t.Errorf("told back to the route plugin: %q", own.AvionicsProcedures)
			}

			if got := shows(); got != want {
				t.Errorf("%q told as %q", text, got)
			}
		}

		get(t, s, routeserver.Addr, "/route?plugin="+plugin+
			"&"+routeserver.ProceduresParam+"="+url.QueryEscape(both), coui)

		if got := decode(
			t, get(t, s, routeserver.Addr, "/route", ""),
		).AvionicsProcedures; got != "" {
			t.Errorf("to a browser: %q", got)
		}

		// Once the plugin no longer asks, they are gone.
		time.Sleep(routeserver.G1000Fresh)

		if got := shows(); got != "" {
			t.Errorf("without the plugin: %q", got)
		}
	})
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

	// What it has yet to do goes beside what it did, e.g. as it waits to
	// start over with a tap.
	get(
		t,
		s,
		routeserver.Addr,
		avionics+state+"&"+routeserver.SetupDoneParam+"="+url.QueryEscape(done),
		coui,
	)

	if got := decode(
		t,
		get(t, s, routeserver.Addr, efbAsks(""), coui),
	); got.CockpitSetupState != waits ||
		got.CockpitSetupDone != done {
		t.Errorf("done, yet to do: %q, %q", got.CockpitSetupState, got.CockpitSetupDone)
	}

	log := out.String()
	for text, n := range map[string]int{
		"route: the G3000's cockpit set-up: Cockpit set-up waits for the avionics' power | " +
			"Power after 30 s: none\n": 2,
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

// The EFB app's flight is a number of 1 to MaxFlight as it writes it,
// logged as it changes, else not.
func TestEFBFlightLogged(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		flight string
		logged bool
	}{
		{"1", true},
		{strconv.Itoa(routeserver.MaxFlight), true},
		{"0", false},
		{strconv.Itoa(routeserver.MaxFlight + 1), false},
		{"-1", false},
		{"+1", false},
		{"01", false},
		{"1.5", false},
		{"x", false},
		{"", false},
	} {
		s, out := setupServer(t, nil, false)
		get(t, s, routeserver.Addr, efbAsks("&"+routeserver.FlightParam+"="+
			url.QueryEscape(tc.flight)), coui)

		want := 0
		if tc.logged {
			want = 1
		}

		if n := strings.Count(out.String(), "route: the EFB is in its flight "+tc.flight+
			","); n != want {
			t.Errorf("%q logged %d times:\n%s", tc.flight, n, out)
		}
	}
}

// That the EFB app hasn't asked for the route for EFBQuietFor is logged
// once, as Serve looks, and that it asks again after so long, also
// where no look saw it, up to MaxEFBPauses times within an hour, but
// always after a line that it hasn't; a shorter pause not. After two
// minutes without, its flight, set-up and departure's frequencies are
// logged again, as after a restart of MSFS.
func TestEFBQuietLogged(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		s, out := setupServer(t, nil, false)
		query := "&" + routeserver.FlightParam + "=1&" + routeserver.SetupDoneParam + "=waits&" +
			routeserver.FreqsParam + "=EDDM"
		ask := func() { get(t, s, routeserver.Addr, efbAsks(query), coui) }

		routeserver.CheckEFB(s, time.Now().Add(time.Hour))

		if strings.Contains(out.String(), "hasn't asked") {
			t.Fatalf("before it asked:\n%s", out)
		}

		ask()
		time.Sleep(routeserver.EFBQuietFor - time.Second)
		routeserver.CheckEFB(s, time.Now())
		ask()
		time.Sleep(routeserver.EFBQuietFor + 6*time.Second)
		routeserver.CheckEFB(s, time.Now())
		routeserver.CheckEFB(s, time.Now().Add(time.Minute))
		time.Sleep(time.Minute)
		ask()
		time.Sleep(routeserver.EFBQuietFor)
		ask()
		time.Sleep(2 * time.Minute)
		ask()

		log := out.String()
		for text, n := range map[string]int{
			"route: the EFB hasn't asked for the route for 36s\n": 1,
			"hasn't asked": 1,
			"route: the EFB asks again, after 1m36s without\n": 1,
			"route: the EFB asks again, after 30s without\n":   1,
			"route: the EFB asks again, after 2m0s without\n":  1,
			"asks again":                               3,
			"route: the EFB is in its flight 1,":       2,
			"route: the EFB's cockpit set-up: waits\n": 2,
			"route: the EFB's cockpit set-up: EDDM\n":  2,
		} {
			if got := strings.Count(log, text); got != n {
				t.Errorf("%q logged %d times, not %d:\n%s", text, got, n, log)
			}
		}

		for range routeserver.MaxEFBPauses {
			time.Sleep(routeserver.EFBQuietFor)
			routeserver.CheckEFB(s, time.Now())
			ask()
		}

		log = out.String()

		quiet, again := strings.Count(log, "hasn't asked"), strings.Count(log, "asks again")

		// Each line that it hasn't counts, and each that it asks again
		// without one before it, here two; each that it hasn't is
		// followed by one that it asks again.
		if quiet+2 != routeserver.MaxEFBPauses || again != quiet+2 ||
			strings.LastIndex(log, "hasn't asked") > strings.LastIndex(log, "asks again") {
			t.Errorf("%d lines that it hasn't asked, %d that it asks again:\n%s",
				quiet, again, log)
		}

		// An hour on, logged again.
		time.Sleep(time.Hour)
		routeserver.CheckEFB(s, time.Now())
		ask()

		log = out.String()
		if n := strings.Count(log, "hasn't asked"); n != quiet+1 {
			t.Errorf("an hour on: %d lines that it hasn't asked, not %d:\n%s", n, quiet+1, log)
		}
	})
}

// That the EFB app asks again after pauses no look saw is capped as the
// lines that it hasn't asked are, and the line past the cap says so.
func TestEFBAsksAgainCapped(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		s, out := setupServer(t, nil, false)
		ask := func() { get(t, s, routeserver.Addr, efbAsks(""), coui) }

		ask()

		for range routeserver.MaxEFBPauses + 1 {
			time.Sleep(routeserver.EFBQuietFor)
			ask()
		}

		log := out.String()
		if strings.Count(log, "asks again") != routeserver.MaxEFBPauses ||
			strings.Count(log, "route: the EFB's pauses changed "+
				strconv.Itoa(routeserver.MaxEFBPauses)+" times within an hour: ") != 1 {
			t.Errorf("logged:\n%s", log)
		}
	})
}

// Serve looks every few seconds whether the EFB app stopped asking, until
// it stops.
func TestServeChecksEFB(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		s, out := setupServer(t, nil, false)
		get(t, s, routeserver.Addr, efbAsks(""), coui)

		ctx, cancel := context.WithCancel(t.Context())
		listener := newIdleListener()
		done := make(chan error, 1)

		go func() { done <- s.Serve(ctx, listener) }()

		time.Sleep(routeserver.EFBQuietFor + 10*time.Second)
		synctest.Wait()
		cancel()

		err := <-done
		if err != nil {
			t.Errorf("serve: %v", err)
		}

		if n := strings.Count(
			out.String(),
			"route: the EFB hasn't asked for the route for ",
		); n != 1 {
			t.Errorf("logged %d times:\n%s", n, out)
		}
	})
}

// idleListener is a net.Listener no connection comes to, until closed.
type idleListener struct {
	closed chan struct{}
	once   sync.Once
}

func newIdleListener() *idleListener { return &idleListener{closed: make(chan struct{})} }

func (l *idleListener) Accept() (net.Conn, error) {
	<-l.closed

	return nil, net.ErrClosed
}

func (l *idleListener) Close() error {
	l.once.Do(func() { close(l.closed) })

	return nil
}

func (*idleListener) Addr() net.Addr {
	return &net.TCPAddr{IP: net.IPv4(127, 0, 0, 1), Port: 49080}
}

// Each answer to the EFB app, with a route or without, also while
// SkyDemon routes are off, carries the notices Notices gives for the
// highest ID it showed, by SeenParam, 0 for none or one that isn't a
// whole number as the app writes it; another client's, or a request
// from outside the sim, gets none, nor asks.
func TestNoticesAnswered(t *testing.T) {
	t.Parallel()

	var seen []int64

	notices := func(n int64) []route.Notice {
		seen = append(seen, n)

		return []route.Notice{{ID: 7, Text: "Updated to v1.1.0 (Releases).", Warning: false}}
	}

	cfg := routeserver.Config{Notices: notices}
	s, _ := aircraftServerOf(t, &cfg)

	rec := get(t, s, routeserver.Addr, efbAsks("&"+routeserver.SeenParam+"=6"), coui)
	if rec.Code != http.StatusNotFound || !strings.Contains(rec.Body.String(),
		`"notices":[{"id":7,"text":"Updated to v1.1.0 (Releases).","warning":false}]`) {
		t.Errorf("no route: %d %s", rec.Code, rec.Body)
	}

	for _, param := range []string{
		"", "&seen=", "&seen=06", "&seen=-1", "&seen=0", "&seen=x", "&seen=99999999999999999999",
	} {
		get(t, s, routeserver.Addr, efbAsks(param), coui)
	}

	copyRoute(t, cfg.Dir, "Padova - TrevisoS.Angelo.flightplan", time.Now())

	r := decode(t, get(t, s, routeserver.Addr, efbAsks("&seen=1764500000001"), coui))
	if len(r.Notices) != 1 || r.Notices[0].ID != 7 {
		t.Errorf("route: %+v", r.Notices)
	}

	for _, path := range []string{"/route?" + routeserver.PluginParam + "=" + plugin, efbAsks("")} {
		origin := coui
		if path == efbAsks("") {
			origin = ""
		}

		if rec := get(t, s, routeserver.Addr, path, origin); strings.Contains(rec.Body.String(),
			"notices") {
			t.Errorf("%s from %q: %s", path, origin, rec.Body)
		}
	}

	if want := []int64{6, 0, 0, 0, 0, 0, 0, 0, 1764500000001}; !slices.Equal(seen, want) {
		t.Errorf("seen %v, want %v", seen, want)
	}

	off := routeserver.New(&routeserver.Config{Log: testutil.Log(t), Off: true, Notices: notices})

	if rec := get(t, off, routeserver.Addr, efbAsks("&seen=8"), coui); !strings.Contains(
		rec.Body.String(), `"notices":[{"id":7,`) || seen[len(seen)-1] != 8 {
		t.Errorf("off: %s, seen %v", rec.Body, seen)
	}
}

// Each answer, with a route or without, also while SkyDemon routes are
// off, to the EFB app and the route plugin alike, carries the sim's
// flight as SimFlight tells it, see route.Route.SimFlight: left out while
// none runs, or without SimFlight.
func TestSimFlightAnswered(t *testing.T) {
	t.Parallel()

	var simFlight atomic.Int64

	flight := func() int { return int(simFlight.Load()) }

	cfg := routeserver.Config{SimFlight: flight}
	s, _ := aircraftServerOf(t, &cfg)
	routePlugin := "/route?" + routeserver.PluginParam + "=" + plugin

	if rec := get(t, s, routeserver.Addr, efbAsks(""), coui); rec.Code != http.StatusNotFound ||
		strings.Contains(rec.Body.String(), "simFlight") {
		t.Errorf("none runs: %d %s", rec.Code, rec.Body)
	}

	simFlight.Store(2)

	for _, path := range []string{efbAsks(""), routePlugin} {
		if rec := get(t, s, routeserver.Addr, path, coui); rec.Code != http.StatusNotFound ||
			!strings.Contains(rec.Body.String(), `"simFlight":2`) {
			t.Errorf("no route, %s: %d %s", path, rec.Code, rec.Body)
		}
	}

	copyRoute(t, cfg.Dir, "Padova - TrevisoS.Angelo.flightplan", time.Now())

	for _, path := range []string{efbAsks(""), routePlugin} {
		if r := decode(t, get(t, s, routeserver.Addr, path, coui)); r.SimFlight != 2 {
			t.Errorf("route, %s: simFlight %d", path, r.SimFlight)
		}
	}

	simFlight.Store(3)

	if r := decode(t, get(t, s, routeserver.Addr, efbAsks(""), coui)); r.SimFlight != 3 {
		t.Errorf("restarted: simFlight %d", r.SimFlight)
	}

	off := routeserver.New(&routeserver.Config{Log: testutil.Log(t), Off: true, SimFlight: flight})

	if rec := get(t, off, routeserver.Addr, efbAsks(""), coui); !strings.Contains(
		rec.Body.String(), `"simFlight":3`) {
		t.Errorf("off: %s", rec.Body)
	}

	without := routeserver.New(&routeserver.Config{Log: testutil.Log(t), Off: true})

	if rec := get(t, without, routeserver.Addr, efbAsks(""), coui); strings.Contains(
		rec.Body.String(), "simFlight") {
		t.Errorf("without SimFlight: %s", rec.Body)
	}
}

// Each answer to the EFB app tells the takeoff of the flight in the air, as
// Takeoff gives it: left out without one, and for the route plugin.
func TestTakeoffAnswered(t *testing.T) {
	t.Parallel()

	var flies atomic.Bool

	s := routeserver.New(&routeserver.Config{
		Log: testutil.Log(t), Off: true,
		Takeoff: func() (position.Takeoff, bool) {
			return position.Takeoff{
				Lat: 50.5, Lon: 8.25, Ago: 90*time.Second + 400*time.Millisecond, Landings: 1,
			}, flies.Load()
		},
	})
	routePlugin := "/route?" + routeserver.PluginParam + "=" + plugin

	tells := func(path, want string) {
		t.Helper()

		body := get(t, s, routeserver.Addr, path, coui).Body.String()
		if got := strings.Contains(body, "takeoff"); got != (want != "") ||
			!strings.Contains(body, want) {
			t.Errorf("%s: %s, want %q", path, body, want)
		}
	}

	tells(efbAsks(""), "")
	flies.Store(true)
	tells(efbAsks(""), `"takeoff":{"agoSec":90,"lat":50.5,"lon":8.25,"landings":1}`)
	tells(routePlugin, "")
}

// Each answer, with a route or without, also while SkyDemon routes are
// off, carries SkyDemonConnect's version as Version gives it, see
// route.Route.Version: left out without.
func TestVersionAnswered(t *testing.T) {
	t.Parallel()

	const version = "v0.9.1-31-gbcaddc6"

	cfg := routeserver.Config{Version: version}
	s, _ := aircraftServerOf(t, &cfg)

	if rec := get(t, s, routeserver.Addr, efbAsks(""), coui); rec.Code != http.StatusNotFound ||
		!strings.Contains(rec.Body.String(), `"version":"`+version+`"`) {
		t.Errorf("no route: %d %s", rec.Code, rec.Body)
	}

	copyRoute(t, cfg.Dir, "Padova - TrevisoS.Angelo.flightplan", time.Now())

	if r := decode(t, get(t, s, routeserver.Addr, efbAsks(""), coui)); r.Version != version {
		t.Errorf("route: version %q", r.Version)
	}

	off := routeserver.New(&routeserver.Config{Log: testutil.Log(t), Off: true, Version: version})

	if rec := get(t, off, routeserver.Addr, efbAsks(""), coui); !strings.Contains(
		rec.Body.String(), `"version":"`+version+`"`) {
		t.Errorf("off: %s", rec.Body)
	}

	without := routeserver.New(&routeserver.Config{Log: testutil.Log(t), Off: true})

	if rec := get(t, without, routeserver.Addr, efbAsks(""), coui); strings.Contains(
		rec.Body.String(), `"version"`) {
		t.Errorf("without Version: %s", rec.Body)
	}
}

// The plugins' answers alone tell of a SkyDemon that isn't connected, with
// a route or without, and while SkyDemon routes are off.
func TestNotConnectedAnswered(t *testing.T) {
	t.Parallel()

	routes, _ := writeRoutes(t, routeXML("PrimaryRoute", kamenzXML, bautzenXML))

	for _, cfg := range []routeserver.Config{
		{Dir: routes}, {Dir: t.TempDir()}, {Dir: t.TempDir(), Off: true},
	} {
		cfg.Log = testutil.Log(t)
		without := routeserver.New(&cfg)
		cfg.NotConnected = func() string { return "it isn't" }
		s := routeserver.New(&cfg)

		told := func(s *routeserver.Server, origin string) bool {
			return strings.Contains(get(t, s, routeserver.Addr, efbAsks(""), origin).Body.String(),
				`"notConnected":"it isn't"`)
		}
		if !told(s, coui) || told(s, "") || told(without, coui) {
			t.Errorf("off %t, in %s: told %t, outside the sim %t, without one %t",
				cfg.Off, cfg.Dir, told(s, coui), told(s, ""), told(without, coui))
		}
	}
}

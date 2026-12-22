package routeserver_test

import (
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"testing"

	"github.com/saschagrunert/skydemon-connect/internal/routeserver"
	"github.com/saschagrunert/skydemon-connect/internal/testutil"
)

// startFailed is the request of a script that didn't start in the sim, see
// routeserver.ScriptErrorPath.
func startFailed(script, why string) string {
	return routeserver.ScriptErrorPath + "?" + routeserver.ScriptParam + "=" + script + "&" +
		routeserver.ErrorParam + "=" + url.QueryEscape(why)
}

// A script that didn't start is logged with why, once until that changes,
// also with SkyDemon routes off, and under a name the server doesn't know
// too: it never counts as the G1000 asking for routes, for which the EFB
// app would leave the route to a plugin that doesn't run.
func TestScriptNotStarted(t *testing.T) {
	t.Parallel()

	for _, off := range []bool{false, true} {
		l, out := testutil.Logger()
		s := routeserver.New(&routeserver.Config{Dir: t.TempDir(), Log: l, Off: off})

		for _, target := range []string{
			startFailed(routeserver.ScriptEFB, "no EFB, app not loaded"),
			startFailed(routeserver.ScriptEFB, "no EFB, app not loaded"),
			startFailed(routeserver.ScriptRoutePlugin, "no avionics framework"),
			startFailed("g5000", "no route loader"),
			startFailed(routeserver.ScriptEFB, ""),
		} {
			if rec := get(t, s, routeserver.Addr, target, coui); rec.Code != http.StatusNoContent ||
				rec.Header().Get("Access-Control-Allow-Origin") != coui {
				t.Errorf("%s: %d %v", target, rec.Code, rec.Header())
			}
		}

		if got, want := logged(out.String()), []string{
			"route: the EFB app didn't start in MSFS: no EFB, app not loaded",
			"route: the route plugin didn't start in MSFS: no avionics framework",
			"route: the route plugin didn't start in MSFS: no route loader",
		}; strings.Join(got, "\n") != strings.Join(want, "\n") {
			t.Errorf("off %v: logged:\n%s", off, strings.Join(got, "\n"))
		}

		// Nor does a web page fill the log, whose image's request has no
		// origin.
		for _, origin := range []string{"", "https://example.com"} {
			rec := get(t, s, routeserver.Addr, startFailed(routeserver.ScriptEFB, "x"), origin)
			if rec.Code != http.StatusForbidden || strings.Contains(out.String(), "MSFS: x") {
				t.Errorf("from %q: %d, logged:\n%s", origin, rec.Code, out)
			}
		}

		if off {
			continue
		}

		rec := get(t, s, routeserver.Addr, efbAsks(""), coui)
		if got := rec.Header().Get(routeserver.G1000Header); got != "" {
			t.Errorf("the EFB told that avionics load the routes: %q", got)
		}
	}
}

// logged are the lines of log without their times.
func logged(log string) []string {
	var lines []string

	for line := range strings.Lines(log) {
		if i := strings.Index(line, "route: "); i >= 0 {
			lines = append(lines, strings.TrimSpace(line[i:]))
		}
	}

	return lines
}

// An error among the notes is logged as the client's, on one line of a
// bounded length, without what must not be in a log that a pilot sends
// along: the token, the user's name in a path, and what a URL asks.
func TestScriptErrorLogged(t *testing.T) {
	t.Parallel()

	const token = "c0ffee5ec7e7c0ffee5ec7e7"

	l, out := testutil.Logger()
	s := routeserver.New(&routeserver.Config{Dir: t.TempDir(), Log: l, Token: token})

	for _, tc := range []struct{ text, want string }{
		{"Cannot read properties of undefined (reading 'Airport')", ""},
		{"key " + token + ".", "key [redacted]."},
		{
			`C:\Users\Jane Doe\AppData\x.js: no file`,
			`C:\Users\[redacted]\AppData\x.js: no file`,
		},
		{
			`"C:\\users\\jane\\x" at file:///C:/Users/jane/x.js`,
			`"C:\\users\\[redacted]\\x" at file:///C:/Users/[redacted]/x.js`,
		},
		{"no C:/Users/jane", "no C:/Users/[redacted]"},
		{
			"https://simbrief.com/api?username=jane&json=1 failed",
			"https://simbrief.com/api?[redacted] failed",
		},
		{"a\u202eb\u2028c\td", "abcd"},
		{strings.Repeat("x", 2*routeserver.MaxScriptError), strings.Repeat("x",
			routeserver.MaxScriptError)},
	} {
		before := len(out.String())
		note := url.QueryEscape(routeserver.ErrorNote + tc.text + "\nALT 700 stepped")

		get(t, s, routeserver.Addr, "/route?plugin="+plugin+"&"+routeserver.NotesParam+
			"="+note, coui)

		want := tc.want
		if want == "" {
			want = tc.text
		}

		got := out.String()[before:]
		if !strings.Contains(got, "route: the G1000's error: "+want+"\n") ||
			!strings.Contains(got, "route: the G1000's cockpit set-up: ALT 700 stepped\n") {
			t.Errorf("%q: logged:\n%s", tc.text, got)
		}
	}
}

// The errors logged of each client within an hour are bounded, apart from
// its other notes: neither keeps the other out of the log.
func TestScriptErrorsCapped(t *testing.T) {
	t.Parallel()

	s, out := setupServer(t, &setupSwitch{on: true}, false)

	for i := range routeserver.MaxScriptErrors + 5 {
		get(t, s, routeserver.Addr, efbAsks("&"+routeserver.NotesParam+"="+
			url.QueryEscape(routeserver.ErrorNote+strconv.Itoa(i))), coui)
	}

	get(t, s, routeserver.Addr, efbAsks("&"+routeserver.NotesParam+"=a+note"), coui)

	for text, n := range map[string]int{
		"route: the EFB's error: ": routeserver.MaxScriptErrors,
		"route: the EFB sent " + strconv.Itoa(routeserver.MaxScriptErrors) +
			" errors within an hour: not logged again until ": 1,
		"route: the EFB's cockpit set-up: a note\n": 1,
	} {
		if got := strings.Count(out.String(), text); got != n {
			t.Errorf("%q logged %d times, not %d:\n%s", text, got, n, out)
		}
	}
}

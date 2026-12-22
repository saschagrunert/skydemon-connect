package routeserver_test

import (
	"net/url"
	"strings"
	"testing"
	"testing/synctest"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/routeserver"
	"github.com/saschagrunert/skydemon-connect/internal/testutil"
)

// routeStateServer serves a route of the testdata, with its ID, and logs
// to out.
func routeStateServer(t *testing.T) (*routeserver.Server, string, *testutil.Buffer) {
	t.Helper()

	l, out := testutil.Logger()

	dir := t.TempDir()
	copyRoute(t, dir, "Padova - TrevisoS.Angelo.flightplan", time.Now())

	s := routeserver.New(&routeserver.Config{Dir: dir, Plugin: plugin, Log: l})
	routeserver.SetServing(s, true)

	return s, served(t, s).ID, out
}

// tellRoute is the G3000's request for the route, which tells what it did
// with the route of ID id.
func tellRoute(t *testing.T, s *routeserver.Server, id, state, text string) {
	t.Helper()

	get(t, s, routeserver.Addr, "/route?plugin="+plugin+
		"&"+routeserver.ClientParam+"="+routeserver.ClientG3000+
		"&"+routeserver.RouteStateParam+"="+url.QueryEscape(state)+
		"&"+routeserver.RouteOfParam+"="+url.QueryEscape(id)+
		"&"+routeserver.RouteTextParam+"="+url.QueryEscape(text), coui)
}

// routeStateToEFB is what the EFB app is answered of the route plugin's
// doing with the route.
func routeStateToEFB(t *testing.T, s *routeserver.Server) (string, string) {
	t.Helper()

	got := decode(t, get(t, s, routeserver.Addr, efbAsks(""), coui))

	return got.RouteState, got.RouteText
}

// What the route plugin did with the route goes to the EFB app and onto
// the tray's line, and is logged as it changes, each once.
func TestRouteState(t *testing.T) {
	t.Parallel()

	const (
		name   = "Padova - TrevisoS.Angelo"
		loaded = "LIPU-LIPH loaded without 3 altitudes"
	)

	s, id, out := routeStateServer(t)

	for _, tc := range []struct{ state, text, tray, log string }{
		{"busy", "", ", not loaded", "asks once its own question is closed"},
		{"asked", "", ", asks LOAD or KEEP", "asks LOAD or KEEP"},
		{
			"unasked", name + " not offered (G3000 error)", ", not loaded",
			"not loaded, LOAD or KEEP not asked: " + name + " not offered (G3000 error)",
		},
		{"kept", "", ", not loaded", "not loaded, answered with KEEP or the question closed"},
		{"closed", "", ", not loaded", "not loaded, the question closed"},
		{"old", "", ", not loaded", "not loaded, saved before the flight"},
		{"none", "", "", "no route for this flight"},
		{
			"emptied", "", ", not loaded",
			"no longer loaded, the avionics emptied their flight plan as their power went off",
		},
		{"tooMany", "", ", not loaded", "not loaded, too many points"},
		{
			"failed", name + " not loaded (G3000 refused it)", "",
			"not loaded: " + name + " not loaded (G3000 refused it)",
		},
		{"loaded", loaded, ", loaded", "loaded: " + loaded},
	} {
		for range 2 {
			tellRoute(t, s, id, tc.state, tc.text)

			if state, text := routeStateToEFB(t, s); state != tc.state || text != tc.text {
				t.Errorf("%s: to the EFB: %q, %q", tc.state, state, text)
			}
		}

		if got, want := s.Status(), "Route: "+name+tc.tray; got != want {
			t.Errorf("%s: tray %q, want %q", tc.state, got, want)
		}

		line := `route: the G3000 on "` + name + `": ` + tc.log + "\n"
		if n := strings.Count(out.String(), line); n != 1 {
			t.Errorf("%s: logged %d times:\n%s", tc.state, n, out)
		}
	}

	if got := len(routeserver.RouteStates()); got != 11 {
		t.Errorf("%d states, not each tested", got)
	}

	// The plugin itself isn't told.
	if got := served(t, s); got.RouteState != "" || got.RouteText != "" {
		t.Errorf("to the plugin: %q, %q", got.RouteState, got.RouteText)
	}
}

// That the pilot had the plugin load the route goes to the EFB app, with
// what it did with it.
func TestRouteChosen(t *testing.T) {
	t.Parallel()

	s, id, _ := routeStateServer(t)

	for _, tc := range []struct {
		query string
		want  bool
	}{{"", false}, {"&routeChosen=1", true}, {"&routeChosen=0", false}} {
		get(t, s, routeserver.Addr, "/route?plugin="+plugin+
			"&routeState=loaded&routeOf="+url.QueryEscape(id)+tc.query, coui)

		got := decode(t, get(t, s, routeserver.Addr, efbAsks(""), coui))
		if got.RouteChosen != tc.want {
			t.Errorf("%q: %t to the EFB", tc.query, got.RouteChosen)
		}

		if served(t, s).RouteChosen {
			t.Errorf("%q: told to the plugin", tc.query)
		}
	}
}

// Any MSFS package can send what the route plugin did: a state not known,
// or of another route than the newest, tells nothing, as an older plugin,
// which sends none; the text is cleaned, on one line, and cut.
func TestRouteStateBounded(t *testing.T) {
	t.Parallel()

	s, id, out := routeStateServer(t)

	told := func(id, state, text string) {
		t.Helper()

		tellRoute(t, s, "", "", "")
		tellRoute(t, s, id, state, text)

		if state, text := routeStateToEFB(t, s); state != "" || text != "" {
			t.Errorf("to the EFB: %q, %q", state, text)
		}

		if got := s.Status(); got != "Route: Padova - TrevisoS.Angelo" {
			t.Errorf("tray %q", got)
		}
	}

	told(id, "Loaded", "x")
	told(id, "<b>", "x")
	told(id, "", "x")
	told("", "loaded", "x")

	if strings.Contains(out.String(), "route: the G3000 on ") {
		t.Errorf("logged:\n%s", out)
	}

	told("another", "loaded", "x")

	if !strings.Contains(out.String(), "route: the G3000 on the route: loaded: x\n") {
		t.Errorf("another's not logged:\n%s", out)
	}

	for _, tc := range []struct{ sent, want string }{
		{"a\nb\x07\u202e ", "a b"},
		{strings.Repeat("€", 10000), strings.Repeat("€", routeserver.MaxRouteText/3)},
	} {
		tellRoute(t, s, id, "loaded", tc.sent)

		if _, text := routeStateToEFB(t, s); text != tc.want {
			t.Errorf("%d bytes: %q", len(text), text)
		}
	}
}

// A route the plugin failed to load for good, or of too many points, is
// logged as such alone; the EFB app, which may send the one, learns why.
func TestRouteStateFailed(t *testing.T) {
	t.Parallel()

	s, id, out := routeStateServer(t)
	tell := func(param, state string) {
		get(t, s, routeserver.Addr, "/route?plugin="+plugin+"&"+param+"="+id+
			"&"+routeserver.RouteStateParam+"="+state+
			"&"+routeserver.RouteOfParam+"="+id+
			"&"+routeserver.RouteTextParam+"=not+loaded", coui)
	}

	tell(routeserver.TooManyParam, "tooMany")
	tell(routeserver.FailedParam, "failed")

	rec := get(t, s, routeserver.Addr, efbAsks(""), coui)
	if h := rec.Header().Get(routeserver.G1000Header); h != "" {
		t.Errorf("header %q", h)
	}

	if got := decode(t, rec); got.RouteState != "failed" || got.RouteText != "not loaded" {
		t.Errorf("to the EFB: %q, %q", got.RouteState, got.RouteText)
	}

	if strings.Contains(out.String(), "route: the G1000 on ") {
		t.Errorf("logged twice:\n%s", out)
	}

	// Nor does the tray say of one whose avionics can't ask about it that
	// it isn't loaded: the EFB app may have sent it since.
	for param, want := range map[string]string{
		routeserver.HoldsParam:  ", not loaded",
		routeserver.FailedParam: "",
	} {
		tell(param, "unasked")

		if got := s.Status(); got != "Route: Padova - TrevisoS.Angelo"+want {
			t.Errorf("%s: tray %q", param, got)
		}
	}
}

// What the route plugin did counts while it asks, for G1000Fresh.
func TestRouteStateExpires(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		s, id, _ := routeStateServer(t)
		tellRoute(t, s, id, "loaded", "")

		time.Sleep(routeserver.G1000Fresh - time.Second)

		if state, _ := routeStateToEFB(t, s); state != "loaded" {
			t.Errorf("fresh: %q", state)
		}

		if got := s.Status(); !strings.HasSuffix(got, ", loaded") {
			t.Errorf("fresh: tray %q", got)
		}

		time.Sleep(2 * time.Second)

		if state, _ := routeStateToEFB(t, s); state != "" {
			t.Errorf("gone: %q", state)
		}

		if got := s.Status(); strings.HasSuffix(got, ", loaded") {
			t.Errorf("gone: tray %q", got)
		}

		synctest.Wait()
	})
}

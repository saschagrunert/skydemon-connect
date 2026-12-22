package routeserver_test

import (
	"encoding/json"
	"net/http"
	"strings"
	"testing"
	"testing/synctest"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/route"
	"github.com/saschagrunert/skydemon-connect/internal/routeserver"
)

// askLoad and askSetup are the POSTs that have the route plugin load the
// route of ID id, and set up the cockpit.
func askLoad(id string) string {
	return routeserver.AskPluginPath + "?" + routeserver.DoParam + "=" + routeserver.DoLoad +
		"&" + routeserver.WantedIDParam + "=" + id
}

const askSetup = routeserver.AskPluginPath + "?" + routeserver.DoParam + "=" + routeserver.DoSetup

// asks posts path, as the EFB app does, and wants its status, and in its
// text.
func asks(t *testing.T, s *routeserver.Server, path string, status int, in string) {
	t.Helper()

	rec := requestTo(t, s, path, http.MethodPost, coui, file())
	if rec.Code != status || !strings.Contains(rec.Body.String(), in) {
		t.Errorf("%s: %d %q, want %d %q", path, rec.Code, rec.Body, status, in)
	}
}

// wantedBy is what the request of a plugin at path is told to do, nil
// for nothing, with a route or without.
func wantedBy(t *testing.T, s *routeserver.Server, path string) *route.Wanted {
	t.Helper()

	var got struct {
		Wanted *route.Wanted `json:"wanted"`
	}

	err := json.Unmarshal(get(t, s, routeserver.Addr, path, coui).Body.Bytes(), &got)
	if err != nil {
		t.Fatal(err)
	}

	return got.Wanted
}

// A tap on the EFB app's page reaches the route plugin with its next
// request, once, and neither the EFB app nor a request outside the sim.
func TestAskPlugin(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		s, id, out := routeStateServer(t)
		asking := "/route?plugin=" + plugin

		if got := wantedBy(t, s, asking); got != nil {
			t.Errorf("without a tap: %+v", got)
		}

		asks(t, s, askLoad(id), http.StatusNoContent, "")

		if got := wantedBy(t, s, efbAsks("")); got != nil {
			t.Errorf("to the EFB: %+v", got)
		}

		rec := get(t, s, routeserver.Addr, asking, "")
		if strings.Contains(rec.Body.String(), "wanted") {
			t.Errorf("outside the sim: %s", rec.Body)
		}

		got := wantedBy(t, s, asking)
		if got == nil || got.Do != routeserver.DoLoad || got.Route != id {
			t.Errorf("load: %+v", got)
		}

		if got := wantedBy(t, s, asking); got != nil {
			t.Errorf("again: %+v", got)
		}

		want := `route: the EFB asked the G1000 to load "Padova - TrevisoS.Angelo"` + "\n"
		if !strings.Contains(out.String(), want) {
			t.Errorf("no %q in the log:\n%s", want, out.String())
		}
	})
}

// Both tapped before the route plugin's next request, in either order:
// none is lost, the load goes first, the set-up with the request after.
func TestAskPluginBoth(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		s, id, out := routeStateServer(t)
		asking := "/route?plugin=" + plugin

		for _, taps := range [][]string{{askLoad(id), askSetup}, {askSetup, askLoad(id)}} {
			for _, tap := range taps {
				time.Sleep(2 * time.Second)
				asks(t, s, tap, http.StatusNoContent, "")
			}

			got := wantedBy(t, s, asking)
			if got == nil || got.Do != routeserver.DoLoad || got.Route != id {
				t.Errorf("%v: %+v, want the load first", taps, got)
			}

			got = wantedBy(t, s, asking)
			if got == nil || got.Do != routeserver.DoSetup || got.Route != "" {
				t.Errorf("%v: %+v, want the set-up next", taps, got)
			}

			if got = wantedBy(t, s, asking); got != nil {
				t.Errorf("%v, both taken: %+v", taps, got)
			}
		}

		want := "route: the EFB asked the G1000 to set up the cockpit\n"
		if !strings.Contains(out.String(), want) {
			t.Errorf("no %q in the log:\n%s", want, out.String())
		}
	})
}

// A tap waits a minute at most for the plugin, also without a route.
func TestAskPluginWaits(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		s, _ := setupServer(t, &setupSwitch{on: true}, false)
		asking := "/route?" + routeserver.ClientParam + "=" + routeserver.ClientG3000 + "&plugin=" + plugin

		wantedBy(t, s, asking)
		asks(t, s, askSetup, http.StatusNoContent, "")
		time.Sleep(59 * time.Second)

		if got := wantedBy(t, s, asking); got == nil || got.Do != routeserver.DoSetup {
			t.Errorf("within a minute: %+v", got)
		}

		asks(t, s, askSetup, http.StatusNoContent, "")
		time.Sleep(time.Minute)

		if got := wantedBy(t, s, asking); got != nil {
			t.Errorf("after a minute: %+v", got)
		}
	})
}

// What the route plugin isn't asked: anything else, for another route
// than the one handed out, while none asks for routes, and too often.
func TestAskPluginRefused(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		s, id, _ := routeStateServer(t)
		asking := "/route?plugin=" + plugin

		asks(t, s, routeserver.AskPluginPath, http.StatusBadRequest, "do must be")
		asks(t, s, askLoad("other"), http.StatusConflict, "tap again")
		asks(t, s, askLoad(id), http.StatusTooManyRequests, "")
		time.Sleep(routeserver.G1000Fresh)
		asks(t, s, askLoad(id), http.StatusConflict, "no avionics ask")

		if got := wantedBy(t, s, asking); got != nil {
			t.Errorf("refused, told: %+v", got)
		}

		for range 70 {
			time.Sleep(2 * time.Second)
			wantedBy(t, s, asking)
			requestTo(t, s, askSetup, http.MethodPost, coui, file())
		}

		time.Sleep(2 * time.Second)
		asks(t, s, askSetup, http.StatusTooManyRequests, "in the last hour")
	})
}

// A tap on Load after the pilot picked another route of the file loads
// that one, told with its pick, and is refused for the one before it,
// which the page showed until then. One that waits as a route is picked
// names the one it was for, which the plugin leaves then.
func TestAskPluginPicked(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		s, _, _ := pickServer(t, &fakeFlight{})
		asking := "/route?plugin=" + plugin

		wantedBy(t, s, asking)

		first := served(t, s)

		asks(t, s, askLoad(first.ID), http.StatusNoContent, "")
		pickNow(t, s, 2)

		got := served(t, s)
		if !got.Picked || got.ID == first.ID || got.Wanted == nil || got.Wanted.Route != first.ID {
			t.Errorf("picked after the tap: %+v, wanted %+v", got, got.Wanted)
		}

		time.Sleep(2 * time.Second)
		asks(t, s, askLoad(first.ID), http.StatusConflict, "tap again")
		time.Sleep(2 * time.Second)
		asks(t, s, askLoad(got.ID), http.StatusNoContent, "")

		again := served(t, s)
		if !again.Picked || again.ID != got.ID || again.Wanted == nil ||
			again.Wanted.Route != got.ID {
			t.Errorf("picked, then tapped: %+v, wanted %+v", again, again.Wanted)
		}
	})
}

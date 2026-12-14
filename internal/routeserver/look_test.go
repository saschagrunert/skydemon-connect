package routeserver_test

import (
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"sync/atomic"
	"testing"
	"testing/synctest"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/route"
	"github.com/saschagrunert/skydemon-connect/internal/routeserver"
	"github.com/saschagrunert/skydemon-connect/internal/testutil"
)

// The route of a file that is gone between two requests, as for a moment
// while the SimBrief import replaces it, stays for 3 seconds from the
// request that found it gone, while the newest file is one saved before
// it: the route saved anew in that time is served next, never the one
// saved before. Gone for longer, as deleted, the one saved before is the
// route.
func TestRouteReplaced(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		dir := t.TempDir()
		mod := time.Date(2026, 5, 1, 10, 0, 0, 0, time.UTC)
		copyRoute(t, dir, "LeipzigHalle - Holzdorf.flightplan", mod)
		path := copyRoute(t, dir, "Padova - TrevisoS.Angelo.flightplan", mod.Add(time.Minute))

		s := routeserver.New(&routeserver.Config{Dir: dir, Plugin: plugin, Log: testutil.Log(t)})
		routeserver.SetNow(s, pastFiles)

		ask := func() *httptest.ResponseRecorder {
			return get(t, s, routeserver.Addr, "/route?client=efb&plugin="+plugin, coui)
		}

		first := decode(t, ask())
		if first.Name != "Padova - TrevisoS.Angelo" {
			t.Fatalf("route %+v", first)
		}

		// Moved aside, then replaced by a route saved anew.
		b, err := os.ReadFile(path)
		if err != nil {
			t.Fatal(err)
		}

		err = os.Rename(path, path+".a1b2c3d4.old")
		if err != nil {
			t.Fatal(err)
		}

		if got := decode(t, ask()); got.ID != first.ID {
			t.Errorf("while replaced: %+v", got)
		}

		edited := strings.Replace(string(b), `Level="2000"`, `Level="2500"`, 1)

		err = os.WriteFile(path, []byte(edited), 0o600)
		if err != nil {
			t.Fatal(err)
		}

		touch(t, path, mod.Add(2*time.Minute))

		again := decode(t, ask())
		if again.Name != first.Name || again.ID == first.ID || again.LevelFt != 2500 {
			t.Errorf("replaced: %+v", again)
		}

		// Deleted: the one saved before, 3 seconds after it was found gone.
		err = os.Remove(path)
		if err != nil {
			t.Fatal(err)
		}

		if got := decode(t, ask()); got.ID != again.ID {
			t.Errorf("deleted: %+v", got)
		}

		time.Sleep(2 * time.Second)

		if got := decode(t, ask()); got.ID != again.ID {
			t.Errorf("2 s after it was deleted: %+v", got)
		}

		time.Sleep(time.Second)

		if got := decode(t, ask()); got.Name != "LeipzigHalle - Holzdorf" {
			t.Errorf("3 s after it was deleted: %+v", got)
		}
	})
}

// The route of a file deleted, with another saved after it, or still
// there but no longer the newest, its time set back, is followed by the
// newest at once; with none left, none is the route 3 seconds later.
func TestRouteGone(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		dir := t.TempDir()
		mod := time.Date(2026, 5, 1, 10, 0, 0, 0, time.UTC)
		leipzig := copyRoute(t, dir, "LeipzigHalle - Holzdorf.flightplan", mod)

		s := routeserver.New(&routeserver.Config{Dir: dir, Plugin: plugin, Log: testutil.Log(t)})
		routeserver.SetNow(s, pastFiles)

		ask := func() *httptest.ResponseRecorder {
			return get(t, s, routeserver.Addr, "/route?client=efb&plugin="+plugin, coui)
		}

		if got := decode(t, ask()); got.Name != "LeipzigHalle - Holzdorf" {
			t.Fatalf("route %+v", got)
		}

		remove(t, leipzig)

		kamenz := copyRoute(t, dir, "Kamenz - Rothenburg.flightplan", mod.Add(5*time.Minute))

		if got := decode(t, ask()); got.Name != "Kamenz - Rothenburg" {
			t.Errorf("deleted, another saved after it: %+v", got)
		}

		copyRoute(t, dir, "LeipzigHalle - Holzdorf.flightplan", mod.Add(time.Minute))
		touch(t, kamenz, mod)

		if got := decode(t, ask()); got.Name != "LeipzigHalle - Holzdorf" {
			t.Errorf("set back: %+v", got)
		}

		remove(t, leipzig)
		remove(t, kamenz)

		if rec := ask(); rec.Code != http.StatusOK {
			t.Errorf("the last ones deleted: status %d", rec.Code)
		}

		time.Sleep(3 * time.Second)

		if rec := ask(); rec.Code != http.StatusNotFound || reason(t, rec) != "" {
			t.Errorf("3 s after the last ones were deleted: status %d: %s", rec.Code, rec.Body)
		}
	})
}

// remove removes the file at path.
func remove(t *testing.T, path string) {
	t.Helper()

	err := os.Remove(path)
	if err != nil {
		t.Fatal(err)
	}
}

// hanger is a local namer whose names hang while it is armed, as a read
// of a file OneDrive is still downloading: hung gets a value as one
// hangs, and let lets it go.
type hanger struct {
	armed   atomic.Bool
	hung    chan struct{}
	release chan struct{}
}

func newHanger() *hanger {
	return &hanger{hung: make(chan struct{}, 1), release: make(chan struct{})}
}

func (h *hanger) namer() routeserver.LocalNamer {
	return funcLocal(func(points []route.Point) []route.Name {
		if h.armed.Load() {
			h.hung <- struct{}{}

			<-h.release
		}

		return make([]route.Name, len(points))
	})
}

// let disarms h and lets the names that hang go.
func (h *hanger) let() {
	h.armed.Store(false)

	h.release <- struct{}{}
}

// askAsync asks s for the route as the EFB app does, and hands on the
// answer once it came.
func askAsync(t *testing.T, s *routeserver.Server) <-chan *httptest.ResponseRecorder {
	t.Helper()

	answer := make(chan *httptest.ResponseRecorder, 1)

	go func() {
		req := httptest.NewRequestWithContext(t.Context(), http.MethodGet,
			"http://"+routeserver.Addr+"/route?client=efb&plugin="+plugin, nil)
		req.Header.Set("Origin", coui)

		rec := httptest.NewRecorder()
		s.ServeHTTP(rec, req)

		answer <- rec
	}()

	return answer
}

// answered is the route of askAsync's answer, failing what without one
// within 10 seconds.
func answered(t *testing.T, what string, answer <-chan *httptest.ResponseRecorder) route.Route {
	t.Helper()

	select {
	case rec := <-answer:
		return decode(t, rec)
	case <-time.After(10 * time.Second):
		t.Fatalf("%s: no answer while the read hangs", what)
	}

	return route.Route{}
}

// waitLog waits up to 10 seconds for out to hold want.
func waitLog(t *testing.T, out *testutil.Buffer, want string) {
	t.Helper()

	logged := func() bool { return strings.Contains(out.String(), want) }
	if !testutil.WaitFor(10*time.Second, logged) {
		t.Fatalf("log without %q:\n%s", want, out)
	}
}

// A read that hangs, e.g. of a file OneDrive is still downloading, here
// a local namer's, holds up no request for longer than they wait for a
// look: they get the route read before meanwhile, and the new one once
// the read ends. The log says what hangs, once, and when it ended.
func TestReadHangs(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		dir := t.TempDir()
		now := time.Now()
		copyRoute(t, dir, "LeipzigHalle - Holzdorf.flightplan", now.Add(-time.Hour))

		h := newHanger()
		l, out := testutil.Logger()
		s := routeserver.New(&routeserver.Config{
			Dir: dir, Plugin: plugin, Log: l, Locals: []routeserver.LocalNamer{h.namer()},
		})
		ms := time.Millisecond
		routeserver.SetLookTimes(s, 100*ms, 100*ms, 200*ms)

		before := answered(t, "before", askAsync(t, s))

		h.armed.Store(true)

		padova := copyRoute(t, dir, "Padova - TrevisoS.Angelo.flightplan", now)
		first := askAsync(t, s)

		<-h.hung

		if got := answered(t, "the request reading", first); got.ID != before.ID {
			t.Errorf("the request reading: %+v", got)
		}

		if got := answered(t, "another request", askAsync(t, s)); got.ID != before.ID {
			t.Errorf("another request: %+v", got)
		}

		waitLog(t, out, "route: still reading the files of the local names of "+padova+" after ")

		h.let()

		var got route.Route
		if !testutil.WaitFor(10*time.Second, func() bool {
			got = answered(t, "after the read", askAsync(t, s))

			return got.Name == "Padova - TrevisoS.Angelo"
		}) {
			t.Fatalf("after the read: %+v", got)
		}

		waitLog(t, out, "route: reading the files of the local names of "+padova+" ended after ")

		if n := strings.Count(out.String(), "still reading"); n != 1 {
			t.Errorf("logged %d times:\n%s", n, out)
		}
	})
}

// A request that comes while a look runs waits for it, and then looks
// itself, as the look running may have looked before the change it asks
// about.
func TestLookWaitsForRunning(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		dir := t.TempDir()
		now := time.Now()
		copyRoute(t, dir, "LeipzigHalle - Holzdorf.flightplan", now.Add(-time.Hour))

		h := newHanger()
		s := routeserver.New(
			&routeserver.Config{
				Dir:    dir,
				Plugin: plugin,
				Log:    testutil.Log(t),
				Locals: []routeserver.LocalNamer{h.namer()},
			},
		)
		routeserver.SetLookTimes(s, 5*time.Second, 5*time.Second, time.Minute)

		answered(t, "before", askAsync(t, s))

		h.armed.Store(true)
		copyRoute(t, dir, "Padova - TrevisoS.Angelo.flightplan", now.Add(-30*time.Minute))

		first := askAsync(t, s)

		<-h.hung

		copyRoute(t, dir, "Kamenz - Rothenburg.flightplan", now)

		second := askAsync(t, s)

		// The second request waits for the look running.
		synctest.Wait()
		h.let()

		// The first may itself have waited for a look started before it, and
		// then gets the route saved meanwhile: never one older than Padova.
		if got := answered(t, "the first", first); got.Name != "Padova - TrevisoS.Angelo" &&
			got.Name != "Kamenz - Rothenburg" {
			t.Errorf("the first: %+v", got)
		}

		if got := answered(t, "the second", second); got.Name != "Kamenz - Rothenburg" {
			t.Errorf("the second: %+v", got)
		}
	})
}

// Until a look ended, requests wait for one longer, firstLookFor, as
// there is no route to hand out instead; after, lookFor only.
func TestFirstLook(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		dir := t.TempDir()
		now := time.Now()
		copyRoute(t, dir, "LeipzigHalle - Holzdorf.flightplan", now.Add(-time.Hour))

		h := newHanger()
		s := routeserver.New(
			&routeserver.Config{
				Dir:    dir,
				Plugin: plugin,
				Log:    testutil.Log(t),
				Locals: []routeserver.LocalNamer{h.namer()},
			},
		)
		routeserver.SetLookTimes(s, 50*time.Millisecond, time.Second, time.Minute)
		h.armed.Store(true)

		start := time.Now()
		rec := get(t, s, routeserver.Addr, "/route?client=efb&plugin="+plugin, coui)

		// Said, so that the plugins wait, not taking it for none saved.
		if took := time.Since(start); took < time.Second || rec.Code != http.StatusNotFound ||
			reason(t, rec) != "SkyDemon's routes are still being read" {
			t.Errorf("first: after %s, status %d: %s", took, rec.Code, rec.Body)
		}

		<-h.hung
		h.let()

		if !testutil.WaitFor(10*time.Second, func() bool {
			rec = get(t, s, routeserver.Addr, "/route?client=efb&plugin="+plugin, coui)

			return rec.Code == http.StatusOK
		}) {
			t.Fatalf("after the first look: status %d: %s", rec.Code, rec.Body)
		}

		h.armed.Store(true)
		copyRoute(t, dir, "Padova - TrevisoS.Angelo.flightplan", now)

		start = time.Now()
		got := decode(t, get(t, s, routeserver.Addr, "/route?client=efb&plugin="+plugin, coui))

		if took := time.Since(start); took >= time.Second || got.Name != "LeipzigHalle - Holzdorf" {
			t.Errorf("later: after %s, %+v", took, got)
		}

		<-h.hung
		h.let()

		// The look ended, before the test does.
		if !testutil.WaitFor(10*time.Second, func() bool {
			got = decode(t, get(t, s, routeserver.Addr, "/route?client=efb&plugin="+plugin, coui))

			return got.Name == "Padova - TrevisoS.Angelo"
		}) {
			t.Fatalf("after the later look: %+v", got)
		}
	})
}

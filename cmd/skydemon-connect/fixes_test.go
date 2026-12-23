package main

import (
	"context"
	"encoding/json"
	"log"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/gtn"
	"github.com/saschagrunert/skydemon-connect/internal/position"
	"github.com/saschagrunert/skydemon-connect/internal/route"
	"github.com/saschagrunert/skydemon-connect/internal/routeserver"
	"github.com/saschagrunert/skydemon-connect/internal/simfixes"
	"github.com/saschagrunert/skydemon-connect/internal/testutil"
)

// keptNames is a route.Namer and a route.Keeper whose names, the same
// kept, name the points of indexes by name.
type keptNames struct {
	name    string
	indexes []int
}

// keptNamer is a namer whose kept names name the points of indexes by
// name.
func keptNamer(name string, indexes ...int) *keptNames {
	return &keptNames{name: name, indexes: indexes}
}

func (n *keptNames) Names(
	_, _ context.Context,
	points []route.Point,
) ([]route.Name, time.Duration) {
	return n.Kept(points), 0
}

func (n *keptNames) Kept(points []route.Point) []route.Name {
	out := make([]route.Name, len(points))
	for _, i := range n.indexes {
		out[i] = route.Name{Name: n.name, Ident: n.name}
	}

	return out
}

// openAIP's names go before the sim's fixes', which go where openAIP has
// none.
func TestNamersOrder(t *testing.T) {
	t.Parallel()

	routes := filepath.Join(t.TempDir(), "Routes")

	err := os.Mkdir(routes, 0o700)
	if err != nil {
		t.Fatal(err)
	}

	copyRoute(t, "Bonn-Hangelar round.flightplan", routes, time.Now())

	l := testutil.Log(t)
	cfg := routeserver.Config{Dir: routes, Log: l}
	setNamers(&cfg, routeEnv{
		namer: func(*log.Logger) route.Namer { return keptNamer("OPENAIP", 2) },
	}, keptNamer("SIM", 2, 3), l)

	srv := routeserver.New(&cfg)

	req := httptest.NewRequestWithContext(t.Context(), http.MethodGet,
		"http://"+routeserver.Addr+routeserver.RoutePath+"?"+routeserver.PluginParam+"=x", nil)
	req.Host = routeserver.Addr
	req.Header.Set("Origin", "coui://html_ui")

	rec := httptest.NewRecorder()
	srv.ServeHTTP(rec, req)

	var r route.Route

	err = json.Unmarshal(rec.Body.Bytes(), &r)
	if err != nil || len(r.Points) < 4 || r.Points[2].Ident != "OPENAIP" ||
		r.Points[3].Ident != "SIM" {
		t.Errorf("%v: %s", err, rec.Body.String())
	}
}

// Without a store there is no namer; with one, it says so.
func TestFixesNamer(t *testing.T) {
	t.Parallel()

	l, out := testutil.Logger()
	if fixesNamer(nil, nil, l) != nil || out.String() != "" {
		t.Error("namer without a store")
	}

	fixes := fixesNamer(simfixes.NewStore("", l), nil, l)

	var n route.Namer = fixes

	_, keeps := n.(route.Keeper)
	_, nears := n.(route.Nearer)

	if fixes == nil || !keeps || !nears ||
		!strings.Contains(out.String(), "route: names from the sim's waypoints, VORs and NDBs on") {
		t.Errorf("namer %+v, log %q", n, out.String())
	}
}

// wholeLists are a whole list of each kind.
func wholeLists(t *testing.T) [simfixes.Kinds][]simfixes.Fix {
	t.Helper()

	var lists [simfixes.Kinds][]simfixes.Fix

	for kind, n := range [simfixes.Kinds]int{20000, 1000, 1000} {
		lists[kind] = make([]simfixes.Fix, n)

		for i := range lists[kind] {
			f, ok := simfixes.New(simfixes.Kind(kind), "TST", "XX", 50, 7+0.0001*float64(i))
			if !ok {
				t.Fatal("no fix")
			}

			lists[kind][i] = f
		}
	}

	return lists
}

// Each kind's list reaches the store, also when they come at once, and
// the session's end makes them a session's before; so too of lists that
// came before it, but reach the store after it. A later session's are
// its own.
func TestSendFixes(t *testing.T) {
	t.Parallel()

	if send, ended := sendFixes(t.Context(), &sync.WaitGroup{}, nil); send != nil ||
		ended != nil {
		t.Error("a send without a store")
	}

	ctx, cancel := context.WithCancel(t.Context())

	var work sync.WaitGroup

	store := simfixes.NewStore("", testutil.Log(t))
	send, ended := sendFixes(ctx, &work, store)

	lists := wholeLists(t)

	for kind, fixes := range lists {
		send(simfixes.Kind(kind), fixes)
	}

	send(simfixes.Kinds, nil)

	if !testutil.WaitFor(5*time.Second, func() bool {
		_, _, sims := store.Lists()

		return sims
	}) {
		t.Error("not all came")
	}

	ended()

	if _, whole, sims := store.Lists(); !whole || sims {
		t.Errorf("ended: whole %v, sims %v", whole, sims)
	}

	late := simfixes.NewStore("", testutil.Log(t))
	send, ended = sendFixes(ctx, &work, late)

	for kind, fixes := range wholeLists(t) {
		send(simfixes.Kind(kind), fixes)
	}

	ended()

	if !testutil.WaitFor(5*time.Second, func() bool {
		_, whole, _ := late.Lists()

		return whole
	}) {
		t.Error("late: not all came")
	}

	if _, _, sims := late.Lists(); sims {
		t.Error("lists of a session ended count as the next one's")
	}

	// In a later session, they are its own.
	later := simfixes.NewStore("", testutil.Log(t))
	later.Ended()

	send, _ = sendFixes(ctx, &work, later)

	for kind, fixes := range wholeLists(t) {
		send(simfixes.Kind(kind), fixes)
	}

	if !testutil.WaitFor(5*time.Second, func() bool {
		_, _, sims := later.Lists()

		return sims
	}) {
		t.Error("a later session's lists aren't its own")
	}

	cancel()
	work.Wait()
}

// A session's end tells ended, after set; without ended, set alone is
// the handler.
func TestConnectedTo(t *testing.T) {
	t.Parallel()

	var calls []string

	set := func(c bool) { calls = append(calls, "set "+strconv.FormatBool(c)) }
	h := connectedTo(set, func() { calls = append(calls, "ended") })

	h(true)
	h(false)

	if want := []string{"set true", "set false", "ended"}; !slices.Equal(calls, want) {
		t.Errorf("%q, want %q", calls, want)
	}

	calls = nil

	connectedTo(set, nil)(false)

	if want := []string{"set false"}; !slices.Equal(calls, want) {
		t.Errorf("without ended: %q", calls)
	}
}

// The routes get the sim's fixes, and are told as their session ends.
func TestStartRoutesFixes(t *testing.T) {
	t.Parallel()

	l := testutil.Log(t)
	ctx, cancel := context.WithCancel(t.Context())

	var work sync.WaitGroup

	src := input{routes: func(context.Context, *config, routeLinks, *log.Logger) {}}
	links := &routeLinks{
		server: testLink(l), fixes: simfixes.NewStore("", l),
	}

	sinks := startRoutes(ctx, &work, flags(t), src, links, l)

	if sinks.airports == nil || sinks.fixes == nil || sinks.fixesEnded == nil {
		t.Errorf("airports %v, fixes %v, ended %v", sinks.airports != nil, sinks.fixes != nil,
			sinks.fixesEnded != nil)
	}

	cancel()
	work.Wait()
}

// The GTN gets the airports kept from a session before at the start, then
// the sim's whole list; a short one, as in its main menu, loses none of
// their codes. An airport those kept lack is no user waypoint before the
// sim's list came, which has it: the GTN would keep it for good.
func TestStartRoutesGTNAirports(t *testing.T) {
	t.Parallel()

	programData := t.TempDir()
	fpl := filepath.Join(programData, "TDS", "GTNXi", "FPL")

	err := os.MkdirAll(fpl, 0o700)
	if err != nil {
		t.Fatal(err)
	}

	kept := position.Airport{Ident: "EDDP", Lat: 51.4239, Lon: 12.2364}
	added := position.Airport{Ident: "EDAC", Lat: 50.9817, Lon: 12.5061}
	l := testutil.Log(t)
	cache := filepath.Join(t.TempDir(), airportsName)
	newAirportStore(cache, l).set(slices.Repeat([]position.Airport{kept}, position.WholeWorld))

	ctx, cancel := context.WithCancel(t.Context())

	var work sync.WaitGroup

	src := input{
		programData: programData,
		routes:      func(context.Context, *config, routeLinks, *log.Logger) {},
	}
	links := &routeLinks{server: keepingLink(cache, l), fixes: simfixes.NewStore("", l)}
	sinks := startRoutes(ctx, &work, flags(t), src, links, l)

	links.gtn.SetFileRoute(&route.Route{ID: "1", Points: []route.Point{
		{Lat: kept.Lat, Lon: kept.Lon, Aerodrome: true},
		{Lat: added.Lat, Lon: added.Lon, Aerodrome: true},
	}}, true, nil)

	wantPlan := func(what, want string) {
		t.Helper()

		var got []byte

		// Longer than internal/gtn waits to write again, its retryAfter:
		// on Windows this read may hold the file as it is replaced.
		if !testutil.WaitFor(30*time.Second, func() bool {
			got, _ = os.ReadFile(filepath.Join(fpl, gtn.Name+".gfp"))

			return string(got) == want
		}) {
			t.Errorf("%s: %s", what, got)
		}
	}

	noWaypoints := func(what string) {
		t.Helper()

		b, err := os.ReadFile(filepath.Join(filepath.Dir(fpl), gtn.WaypointsName))
		if !os.IsNotExist(err) {
			t.Errorf("%s: user waypoints %q, %v", what, b, err)
		}
	}

	const first = "FPN/RI:F:EDDP,N51254E012142:F:"

	wantPlan("kept", first+"N50589E012304")
	links.gtn.Failing() // Waits for the write.
	noWaypoints("kept")
	sinks.airports(slices.Repeat([]position.Airport{kept, added}, position.WholeWorld))
	wantPlan("the sim's", first+"EDAC,N50589E012304")
	sinks.airports([]position.Airport{kept})
	cancel()
	work.Wait()
	wantPlan("a short list after", first+"EDAC,N50589E012304")
	noWaypoints("a short list after")
}

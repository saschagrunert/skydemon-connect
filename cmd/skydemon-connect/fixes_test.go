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

	"github.com/saschagrunert/skydemon-connect/internal/route"
	"github.com/saschagrunert/skydemon-connect/internal/routeserver"
	"github.com/saschagrunert/skydemon-connect/internal/simfixes"
	"github.com/saschagrunert/skydemon-connect/internal/testutil"
)

// keptNamer is a namer whose kept names name the points of indexes by
// name.
func keptNamer(name string, indexes ...int) *route.Namer {
	names := func(points []route.Point) []route.Name {
		out := make([]route.Name, len(points))
		for _, i := range indexes {
			out[i] = route.Name{Name: name, Ident: name}
		}

		return out
	}

	return &route.Namer{
		Names: func(_, _ context.Context, points []route.Point) ([]route.Name, time.Duration) {
			return names(points), 0
		},
		Kept: names,
	}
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
	srv := routeserver.New(routes, "", l)
	setNamers(srv, routes, routeEnv{
		namer: func(*log.Logger) *route.Namer { return keptNamer("OPENAIP", 2) },
	}, keptNamer("SIM", 2, 3), l)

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

	n := fixesNamer(simfixes.NewStore("", l), nil, l)
	if n == nil || n.Names == nil || n.Kept == nil || n.Near == nil ||
		!strings.Contains(out.String(), "route: names from the sim's waypoints, VORs and NDBs on") {
		t.Errorf("namer %+v, log %q", n, out.String())
	}
}

// Each kind's list reaches the store, also when they come at once, and
// the session's end makes them a session's before.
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

	for kind, n := range [simfixes.Kinds]int{20000, 1000, 1000} {
		fixes := make([]simfixes.Fix, n)

		for i := range fixes {
			f, ok := simfixes.New(simfixes.Kind(kind), "TST", "XX", 50, 7+0.0001*float64(i))
			if !ok {
				t.Fatal("no fix")
			}

			fixes[i] = f
		}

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

	src := &input{routes: func(context.Context, *config, routeLinks, *log.Logger) {}}
	links := &routeLinks{forms: newForms("", l), fixes: simfixes.NewStore("", l)}

	startRoutes(ctx, &work, flags(t), src, links, l)

	if src.airports == nil || src.fixes == nil || src.fixesEnded == nil {
		t.Errorf("airports %v, fixes %v, ended %v", src.airports != nil, src.fixes != nil,
			src.fixesEnded != nil)
	}

	cancel()
	work.Wait()
}

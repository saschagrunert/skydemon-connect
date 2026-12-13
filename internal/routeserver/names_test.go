package routeserver_test

import (
	"context"
	"fmt"
	"net/http/httptest"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"testing/synctest"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/route"
	"github.com/saschagrunert/skydemon-connect/internal/routeserver"
	"github.com/saschagrunert/skydemon-connect/internal/testutil"
)

// slowNamer names a route's third point once released, counting the
// routes it was asked for.
type slowNamer struct {
	release chan struct{}
	calls   atomic.Int32
}

func (n *slowNamer) names(
	_, ctx context.Context,
	points []route.Point,
) ([]route.Name, time.Duration) {
	n.calls.Add(1)

	select {
	case <-n.release:
	case <-ctx.Done():
		return nil, 0
	}

	return echo(len(points)), 0
}

// echo is names for n points, the third named ECHO.
func echo(n int) []route.Name {
	names := make([]route.Name, n)
	names[2] = route.Name{Name: "ECHO (QQTA)", Ident: "E"}

	return names
}

// startNaming runs the NameRoutes of a server of cfg, with names, and
// nothing kept, after cfg's namers, until the test ends, and returns the
// server.
func startNaming(t *testing.T, cfg *routeserver.Config, names namesFunc) *routeserver.Server {
	t.Helper()

	cfg.Namers = append(cfg.Namers, &funcNamer{names: names})
	s := routeserver.New(cfg)
	routeserver.SetNow(s, pastFiles)
	startNamer(t, s)

	return s
}

// namesFunc is a Namer's Names.
type namesFunc = func(
	app, ctx context.Context,
	points []route.Point,
) ([]route.Name, time.Duration)

// funcNamer is a route.Namer of names.
type funcNamer struct {
	names namesFunc
}

func (n *funcNamer) Names(app, ctx context.Context, points []route.Point) (
	[]route.Name, time.Duration,
) {
	return n.names(app, ctx, points)
}

// keptNamer is a funcNamer that is a route.Keeper by kept.
type keptNamer struct {
	funcNamer

	kept func(points []route.Point) []route.Name
}

func (n *keptNamer) Kept(points []route.Point) []route.Name { return n.kept(points) }

// nearNamer is a funcNamer that is a route.Nearer by near.
type nearNamer struct {
	funcNamer

	near func(points []route.Point) []string
}

func (n *nearNamer) Near(points []route.Point) []string { return n.near(points) }

// funcLocal is a routeserver.LocalNamer of a func, of no state.
type funcLocal func(points []route.Point) []route.Name

func (f funcLocal) Local(points []route.Point) []route.Name { return f(points) }

// stateLocal is a funcLocal with a state, state's.
type stateLocal struct {
	funcLocal

	state func() string
}

func (l *stateLocal) State() string { return l.state() }

// startNamer runs s.NameRoutes until the test ends.
func startNamer(t *testing.T, s *routeserver.Server) {
	t.Helper()

	ctx, cancel := context.WithCancel(t.Context())
	done := make(chan struct{})

	go func() {
		s.NameRoutes(ctx)
		close(done)
	}()

	t.Cleanup(func() {
		cancel()
		<-done
	})
}

// Names come after the route, which doesn't wait for them, and leave its
// ID as it was: the avionics don't take it for a new one.
func TestNames(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		dir := t.TempDir()
		now := time.Now()
		path := copyRoute(t, dir, "Bonn-Hangelar round.flightplan", now)

		namer := &slowNamer{release: make(chan struct{}), calls: atomic.Int32{}}
		s := routeserver.New(
			&routeserver.Config{
				Dir:    dir,
				Plugin: plugin,
				Log:    testutil.Log(t),
				Namers: []route.Namer{&funcNamer{
					names: namer.names,
				}},
			},
		)
		routeserver.SetNow(s, pastFiles)

		ctx, cancel := context.WithCancel(t.Context())
		done := make(chan struct{})

		go func() {
			s.NameRoutes(ctx)
			close(done)
		}()

		target := "/route?plugin=" + plugin

		before := decode(t, get(t, s, routeserver.Addr, target, coui))

		synctest.Wait()

		if before.Points[2].Name != "" || namer.calls.Load() != 1 {
			t.Fatalf("named before the names came: %+v", before.Points[2])
		}

		// Read again while being named, the route isn't named anew.
		touch(t, path, now.Add(time.Second/2))
		_ = get(t, s, routeserver.Addr, target, coui)

		synctest.Wait()

		if namer.calls.Load() != 1 {
			t.Fatalf("read again while named: %d calls", namer.calls.Load())
		}

		close(namer.release)
		synctest.Wait()

		rec := get(t, s, routeserver.Addr, target, coui)
		named := decode(t, rec)

		if named.ID != before.ID ||
			named.Points[2].Name != "ECHO (QQTA)" || named.Points[2].Ident != "E" ||
			named.Points[1].Name != "" || named.Points[3].Ident != "" {
			t.Errorf("named %+v, ID %s, was %s", named.Points, named.ID, before.ID)
		}

		// Points without a name have none in the JSON.
		if body := rec.Body.String(); strings.Count(body, `"ident":`) != 1 ||
			!strings.Contains(body, `"name":"ECHO (QQTA)","ident":"E"`) {
			t.Errorf("JSON %s", body)
		}

		// Read again, unchanged, the route keeps its names without
		// asking for them again.
		touch(t, path, now.Add(time.Second))
		synctest.Wait()

		again := decode(t, get(t, s, routeserver.Addr, target, coui))
		if again.Points[2].Name != "ECHO (QQTA)" || namer.calls.Load() != 1 {
			t.Errorf("read again: %+v, %d calls", again.Points[2], namer.calls.Load())
		}

		// Another route is named anew.
		copyRoute(t, dir, "LeipzigHalle - Holzdorf.flightplan", now.Add(time.Minute))

		other := decode(t, get(t, s, routeserver.Addr, target, coui))

		synctest.Wait()

		if other.ID == before.ID || namer.calls.Load() != 2 {
			t.Errorf("another route: %d calls", namer.calls.Load())
		}

		cancel()
		<-done
	})
}

// Names that didn't all come, e.g. offline, go with the route as far as
// they came, and are asked for again after the namer's wait, until they
// did.
func TestNamesAgain(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		dir := t.TempDir()
		copyRoute(t, dir, "Bonn-Hangelar round.flightplan", time.Now())

		var calls atomic.Int32

		s := startNaming(
			t,
			&routeserver.Config{Dir: dir, Plugin: plugin, Log: testutil.Log(t)},
			func(_, _ context.Context, points []route.Point) (
				[]route.Name, time.Duration,
			) {
				names := echo(len(points))
				if calls.Add(1) < 3 {
					names[3] = route.Name{Name: "", Ident: ""}

					return names[:3], time.Minute
				}

				names[3] = route.Name{Name: "NOVEMBER 1", Ident: "N1"}

				return names, 0
			},
		)

		target := "/route?plugin=" + plugin
		_ = get(t, s, routeserver.Addr, target, coui)

		synctest.Wait()

		partial := decode(t, get(t, s, routeserver.Addr, target, coui))
		if partial.Points[2].Ident != "E" || partial.Points[3].Ident != "" || calls.Load() != 1 {
			t.Errorf("partly named %+v, %d calls", partial.Points[2:4], calls.Load())
		}

		time.Sleep(2*time.Minute + time.Second)
		synctest.Wait()

		named := decode(t, get(t, s, routeserver.Addr, target, coui))
		if named.Points[3].Ident != "N1" || named.ID != partial.ID || calls.Load() != 3 {
			t.Errorf("named %+v, %d calls", named.Points[2:4], calls.Load())
		}

		// All came: not asked again.
		time.Sleep(time.Hour)
		synctest.Wait()

		if calls.Load() != 3 {
			t.Errorf("%d calls", calls.Load())
		}
	})
}

// A newer route stops the naming of the one before from asking for more,
// but lets the fetch in flight end, which the newer one likely needs
// too; its names are thrown away.
func TestNamesNewer(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		dir := t.TempDir()
		now := time.Now()
		copyRoute(t, dir, "Bonn-Hangelar round.flightplan", now)

		release := make(chan struct{})

		var stopped, calls atomic.Int32

		s := startNaming(
			t,
			&routeserver.Config{Dir: dir, Plugin: plugin, Log: testutil.Log(t)},
			func(app, ctx context.Context, points []route.Point) (
				[]route.Name, time.Duration,
			) {
				// The first route's naming takes until released, with its
				// fetch in flight: the newer route stops it from starting
				// others, but lets that one end.
				if calls.Add(1) == 1 {
					<-release

					if ctx.Err() != nil && app.Err() == nil {
						stopped.Add(1)
					}

					names := echo(len(points))
					names[2] = route.Name{Name: "OLD", Ident: "OLD"}

					return names, 0
				}

				return echo(len(points)), 0
			},
		)

		target := "/route?plugin=" + plugin
		first := decode(t, get(t, s, routeserver.Addr, target, coui))

		synctest.Wait()

		copyRoute(t, dir, "LeipzigHalle - Holzdorf.flightplan", now.Add(time.Minute))
		_ = get(t, s, routeserver.Addr, target, coui)

		synctest.Wait()

		if calls.Load() != 1 {
			t.Errorf("%d calls before the first naming ended", calls.Load())
		}

		close(release)
		synctest.Wait()

		newer := decode(t, get(t, s, routeserver.Addr, target, coui))
		if stopped.Load() != 1 || calls.Load() != 2 || newer.ID == first.ID ||
			newer.Points[2].Ident != "E" {
			t.Errorf("stopped %d, %d calls, %+v", stopped.Load(), calls.Load(), newer.Points)
		}
	})
}

// The names kept go with a new route's first answer, while the others
// are asked for.
func TestNamesKept(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		dir := t.TempDir()
		copyRoute(t, dir, "Bonn-Hangelar round.flightplan", time.Now())

		release := make(chan struct{})

		// The VATSIM form reads the names kept too: only the first Kept
		// asks for it.
		var inKept atomic.Bool

		// Kept asks s.
		var s *routeserver.Server

		s = routeserver.New(
			&routeserver.Config{
				Dir:    dir,
				Plugin: plugin,
				Log:    testutil.Log(t),
				Namers: []route.Namer{&keptNamer{
					names: func(_, ctx context.Context, points []route.Point) (
						[]route.Name, time.Duration,
					) {
						select {
						case <-release:
						case <-ctx.Done():
						}

						names := echo(len(points))
						names[3] = route.Name{Name: "NOVEMBER 1", Ident: "N1"}

						return names, 0
					},
					// Without the server's lock held: a request meanwhile, here the
					// VATSIM form's, isn't held up.
					kept: func(points []route.Point) []route.Name {
						if !inKept.Swap(true) {
							_, _ = s.VATSIM(time.Now())

							inKept.Store(false)
						}

						return keptEcho(points)
					},
				}},
			},
		)
		startNamer(t, s)

		// Set before serving, the namer's kept names go with the first
		// answer, also before NameRoutes runs.
		target := "/route?plugin=" + plugin

		first := decode(t, get(t, s, routeserver.Addr, target, coui))
		if first.Points[2].Ident != "E" || first.Points[3].Ident != "" {
			t.Errorf("first answer %+v", first.Points[2:4])
		}

		close(release)
		synctest.Wait()

		all := decode(t, get(t, s, routeserver.Addr, target, coui))
		if all.Points[3].Ident != "N1" || all.ID != first.ID {
			t.Errorf("named %+v", all.Points[2:4])
		}
	})
}

// Each namer's names go with the route as they came, the first's first
// where both name a point: one's slow fetch holds up neither the other's
// names, nor those of a newer route.
func TestNamersApart(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		dir := t.TempDir()
		now := time.Now()
		copyRoute(t, dir, "Bonn-Hangelar round.flightplan", now)

		release := make(chan struct{})

		var slowCalls atomic.Int32

		quick := &funcNamer{
			names: func(_, _ context.Context, points []route.Point) (
				[]route.Name, time.Duration,
			) {
				return echo(len(points)), 0
			},
		}
		// As GeoNames' with a download in flight: blocked until released,
		// also once a newer route stops it.
		slow := &funcNamer{
			names: func(_, _ context.Context, points []route.Point) (
				[]route.Name, time.Duration,
			) {
				slowCalls.Add(1)
				<-release

				names := make([]route.Name, len(points))
				names[2] = route.Name{Name: "SLOW", Ident: "S"}
				names[3] = route.Name{Name: "TOWN", Ident: "T"}

				return names, 0
			},
		}

		s := routeserver.New(
			&routeserver.Config{
				Dir:    dir,
				Plugin: plugin,
				Log:    testutil.Log(t),
				Namers: []route.Namer{quick, nil, slow},
			},
		)
		routeserver.SetNow(s, pastFiles)

		ctx, cancel := context.WithCancel(t.Context())
		done := make(chan struct{})

		go func() {
			s.NameRoutes(ctx)
			close(done)
		}()

		target := "/route?plugin=" + plugin
		_ = get(t, s, routeserver.Addr, target, coui)

		synctest.Wait()

		first := decode(t, get(t, s, routeserver.Addr, target, coui))
		if first.Points[2].Ident != "E" || first.Points[3].Ident != "" {
			t.Errorf("while the other fetches %+v", first.Points[2:4])
		}

		// A newer route gets the quick names while the slow one's fetch
		// for the route before still runs.
		copyRoute(t, dir, "LeipzigHalle - Holzdorf.flightplan", now.Add(time.Minute))
		_ = get(t, s, routeserver.Addr, target, coui)

		synctest.Wait()

		newer := decode(t, get(t, s, routeserver.Addr, target, coui))
		if newer.ID == first.ID || newer.Points[2].Ident != "E" || slowCalls.Load() != 1 {
			t.Errorf("newer %+v, %d slow calls", newer.Points[2:4], slowCalls.Load())
		}

		close(release)
		synctest.Wait()

		all := decode(t, get(t, s, routeserver.Addr, target, coui))
		if all.ID != newer.ID || all.Points[2].Ident != "E" || all.Points[3].Ident != "T" ||
			slowCalls.Load() != 2 {
			t.Errorf("all %+v, %d slow calls", all.Points[2:4], slowCalls.Load())
		}

		cancel()
		<-done
	})
}

// A namer's names of the route before go with no newer route, also while
// the other namer's do: the newer one's come from its own naming.
func TestNamersStale(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		dir := t.TempDir()
		now := time.Now()
		copyRoute(t, dir, "Bonn-Hangelar round.flightplan", now)

		release := make(chan struct{}, 1)
		quick := &funcNamer{
			names: func(_, _ context.Context, points []route.Point) (
				[]route.Name, time.Duration,
			) {
				return echo(len(points)), 0
			},
		}
		// Names the first route at once, the newer one once released.
		slow := &funcNamer{
			names: func(_, _ context.Context, points []route.Point) (
				[]route.Name, time.Duration,
			) {
				<-release

				names := make([]route.Name, len(points))
				names[3] = route.Name{Name: "TOWN", Ident: "T"}

				return names, 0
			},
		}

		release <- struct{}{}

		s := routeserver.New(
			&routeserver.Config{
				Dir:    dir,
				Plugin: plugin,
				Log:    testutil.Log(t),
				Namers: []route.Namer{quick, slow},
			},
		)
		routeserver.SetNow(s, pastFiles)

		ctx, cancel := context.WithCancel(t.Context())
		done := make(chan struct{})

		go func() {
			s.NameRoutes(ctx)
			close(done)
		}()

		target := "/route?plugin=" + plugin
		_ = get(t, s, routeserver.Addr, target, coui)

		synctest.Wait()

		first := decode(t, get(t, s, routeserver.Addr, target, coui))
		if first.Points[2].Ident != "E" || first.Points[3].Ident != "T" {
			t.Fatalf("first %+v", first.Points[2:4])
		}

		copyRoute(t, dir, "LeipzigHalle - Holzdorf.flightplan", now.Add(time.Minute))
		_ = get(t, s, routeserver.Addr, target, coui)

		synctest.Wait()

		newer := decode(t, get(t, s, routeserver.Addr, target, coui))
		if newer.ID == first.ID || newer.Points[2].Ident != "E" || newer.Points[3].Ident == "T" {
			t.Errorf("newer %+v", newer.Points[2:4])
		}

		close(release)
		cancel()
		<-done
	})
}

// A route the namer got all names of, read again while the namer names
// another, isn't named again, and the names of the other, which come
// later, don't go with it.
func TestNamesBack(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		dir := t.TempDir()
		now := time.Now()
		path := copyRoute(t, dir, "Bonn-Hangelar round.flightplan", now)

		release := make(chan struct{})

		var calls atomic.Int32

		s := startNaming(
			t,
			&routeserver.Config{Dir: dir, Plugin: plugin, Log: testutil.Log(t)},
			func(_, _ context.Context, points []route.Point) (
				[]route.Name, time.Duration,
			) {
				names := echo(len(points))

				if calls.Add(1) == 2 {
					<-release

					names[2] = route.Name{Name: "OLD", Ident: "OLD"}
				}

				return names, 0
			},
		)

		target := "/route?plugin=" + plugin
		_ = get(t, s, routeserver.Addr, target, coui)

		synctest.Wait()

		first := decode(t, get(t, s, routeserver.Addr, target, coui))

		copyRoute(t, dir, "LeipzigHalle - Holzdorf.flightplan", now.Add(time.Minute))
		_ = get(t, s, routeserver.Addr, target, coui)

		synctest.Wait()

		touch(t, path, now.Add(2*time.Minute))
		_ = get(t, s, routeserver.Addr, target, coui)

		synctest.Wait()
		close(release)
		synctest.Wait()

		back := decode(t, get(t, s, routeserver.Addr, target, coui))
		if back.ID != first.ID || back.Points[2].Ident != "E" || calls.Load() != 2 {
			t.Errorf("back %+v, %d calls", back.Points[2:4], calls.Load())
		}
	})
}

// The names kept, read while the others came, don't take their place.
func TestNamesKeptLate(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		dir := t.TempDir()
		copyRoute(t, dir, "Bonn-Hangelar round.flightplan", time.Now())

		inKept, release := make(chan struct{}), make(chan struct{})

		var once sync.Once

		s := routeserver.New(
			&routeserver.Config{
				Dir:    dir,
				Plugin: plugin,
				Log:    testutil.Log(t),
				Namers: []route.Namer{&keptNamer{
					names: func(_, ctx context.Context, points []route.Point) (
						[]route.Name, time.Duration,
					) {
						select {
						case <-inKept:
						case <-ctx.Done():
							return nil, 0
						}

						names := echo(len(points))
						names[3] = route.Name{Name: "NOVEMBER 1", Ident: "N1"}

						return names, 0
					},
					// Reads until released, while the names come.
					kept: func(points []route.Point) []route.Name {
						once.Do(func() { close(inKept) })
						<-release

						return keptEcho(points)
					},
				}},
			},
		)
		startNamer(t, s)

		target := "/route?plugin=" + plugin
		got := make(chan *httptest.ResponseRecorder)

		go func() { got <- get(t, s, routeserver.Addr, target, coui) }()

		synctest.Wait()
		close(release)

		first := decode(t, <-got)
		again := decode(t, get(t, s, routeserver.Addr, target, coui))

		if first.Points[3].Ident != "N1" || again.Points[3].Ident != "N1" {
			t.Errorf("first %+v, again %+v", first.Points[2:4], again.Points[2:4])
		}
	})
}

// The names of the route before, which came after a newer route was read,
// are dropped: the newer one keeps its kept names, read once.
func TestNamesNewerKept(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		dir := t.TempDir()
		now := time.Now()
		copyRoute(t, dir, "Bonn-Hangelar round.flightplan", now)

		release := make(chan struct{})

		var calls, kept atomic.Int32

		s := routeserver.New(
			&routeserver.Config{
				Dir:    dir,
				Plugin: plugin,
				Log:    testutil.Log(t),
				Namers: []route.Namer{&keptNamer{
					// The first route's fetch ends once released, the newer
					// one's never.
					names: func(_, ctx context.Context, points []route.Point) (
						[]route.Name, time.Duration,
					) {
						if calls.Add(1) == 1 {
							<-release
						} else {
							<-ctx.Done()
						}

						names := echo(len(points))
						names[2] = route.Name{Name: "OLD", Ident: "OLD"}

						return names, 0
					},
					kept: func(points []route.Point) []route.Name {
						kept.Add(1)

						return keptEcho(points)
					},
				}},
			},
		)
		routeserver.SetNow(s, pastFiles)
		startNamer(t, s)

		target := "/route?plugin=" + plugin
		_ = get(t, s, routeserver.Addr, target, coui)

		synctest.Wait()

		copyRoute(t, dir, "LeipzigHalle - Holzdorf.flightplan", now.Add(time.Minute))
		_ = get(t, s, routeserver.Addr, target, coui)

		synctest.Wait()
		close(release)
		synctest.Wait()

		newer := decode(t, get(t, s, routeserver.Addr, target, coui))
		if newer.Points[2].Ident != "E" || calls.Load() != 2 || kept.Load() != 2 {
			t.Errorf("newer %+v, %d calls, %d kept", newer.Points[2:4], calls.Load(), kept.Load())
		}
	})
}

// keptEcho is echo for points, as kept.
func keptEcho(points []route.Point) []route.Name { return echo(len(points)) }

// Without a namer, nil left out, NameRoutes has nothing to do: it
// returns at once, logs nothing, and the route goes without names.
func TestNameRoutesWithout(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()
	copyRoute(t, dir, "LeipzigHalle - Karlovy Vary.flightplan", time.Now())

	l, out := testutil.Logger()
	s := routeserver.New(
		&routeserver.Config{Dir: dir, Plugin: plugin, Log: l, Namers: []route.Namer{nil}},
	)

	done := make(chan struct{})

	go func() {
		s.NameRoutes(t.Context())
		close(done)
	}()

	select {
	case <-done:
	case <-time.After(5 * time.Second):
		t.Fatal("NameRoutes didn't return")
	}

	if out.String() != "" {
		t.Errorf("logged %q", out.String())
	}

	for i, p := range decode(t, get(t, s, routeserver.Addr, "/route", "")).Points {
		if p.Name != "" || p.Ident != "" || p.NameFrom != "" {
			t.Errorf("point %d named: %+v", i, p)
		}
	}
}

// townNames names a route's towns, as from GeoNames, counting the calls.
type townNames struct{ calls atomic.Int32 }

func (n *townNames) names(points []route.Point) []route.Name {
	n.calls.Add(1)

	names := make([]route.Name, len(points))
	for i, p := range points {
		if p.Type == "Town" {
			names[i] = route.Name{
				Name: "Testhausen", Ident: "TESTH", Code: "", From: route.FromGeoNames,
			}
		}
	}

	return names
}

// The local names, e.g. of towns, go with the route's first answer, as it
// is read, also without a namer, and leave its ID as it was. A namer's
// names come on top of them, and go first where both name a point.
func TestLocalNames(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		dir := t.TempDir()
		copyRoute(t, dir, "Plauen - Zwickau.flightplan", time.Now())

		target := "/route?plugin=" + plugin
		plain := decode(
			t,
			get(
				t,
				routeserver.New(
					&routeserver.Config{Dir: dir, Plugin: plugin, Log: testutil.Log(t)},
				),
				routeserver.Addr,
				target,
				coui,
			),
		)

		towns := &townNames{calls: atomic.Int32{}}
		s := routeserver.New(
			&routeserver.Config{
				Dir:      dir,
				Plugin:   plugin,
				Log:      testutil.Log(t),
				Locals:   []routeserver.LocalNamer{funcLocal(towns.names)},
				Airports: nil,
				Open:     (&opener{}).open,
			},
		)

		rec := get(t, s, routeserver.Addr, target, coui)
		first := decode(t, rec)

		if first.ID != plain.ID || first.Points[1].Ident != "TESTH" ||
			first.Points[1].NameFrom != route.FromGeoNames ||
			first.Points[3].Name != "Testhausen" || first.Points[2].Name != "" {
			t.Errorf("first answer %+v, ID %s, was %s", first.Points, first.ID, plain.ID)
		}

		if body := rec.Body.String(); strings.Count(body, `"nameFrom":"geonames"`) != 2 {
			t.Errorf("JSON %s", body)
		}

		// A town's ident is no code: VATSIM's form has its position.
		form, err := s.VATSIM(time.Now())
		if err != nil || !strings.Contains(formRoute(t, form), "DCT 5037N01218E DCT") ||
			strings.Contains(form, "TESTH") {
			t.Errorf("VATSIM: %v, %s", err, form)
		}

		// Asked again, the route isn't read nor named again.
		_ = get(t, s, routeserver.Addr, target, coui)
		if towns.calls.Load() != 1 {
			t.Errorf("%d calls", towns.calls.Load())
		}

		// With openAIP's names too: its reporting point's, and one for a
		// town, which goes first.
		s = startNaming(
			t,
			&routeserver.Config{
				Dir:    dir,
				Plugin: plugin,
				Log:    testutil.Log(t),
				Locals: []routeserver.LocalNamer{funcLocal(towns.names)},
			},
			func(_, _ context.Context, points []route.Point) (
				[]route.Name, time.Duration,
			) {
				names := make([]route.Name, len(points))
				names[2] = route.Name{Name: "ECHO", Ident: "E", From: route.FromOpenAIP}
				names[3] = route.Name{Name: "NORD", Ident: "N", From: route.FromOpenAIP}

				return names, 0
			},
		)

		_ = get(t, s, routeserver.Addr, target, coui)

		synctest.Wait()

		both := decode(t, get(t, s, routeserver.Addr, target, coui))
		if both.ID != plain.ID || both.Points[1].Ident != "TESTH" || both.Points[2].Ident != "E" ||
			both.Points[2].NameFrom != route.FromOpenAIP || both.Points[3].Ident != "N" ||
			both.Points[0].Name != "" {
			t.Errorf("named %+v", both.Points)
		}
	})
}

// nearOf is a Near that tells "<who> <i>" of each point but the first.
func nearOf(who string) func([]route.Point) []string {
	return func(points []route.Point) []string {
		out := make([]string, len(points))
		for i := 1; i < len(out); i++ {
			out[i] = who + " " + strconv.Itoa(i)
		}

		return out
	}
}

// Once every namer answered for a route, its points without a name are
// logged with what the namers' Near tell, once a route: not while one
// still names it, nor for a point named or one they tell nothing of.
func TestNamesMissed(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		dir := t.TempDir()
		now := time.Now()
		path := copyRoute(t, dir, "Bonn-Hangelar round.flightplan", now)

		l, out := testutil.Logger()
		release := make(chan struct{})

		var calls atomic.Int32

		first := &nearNamer{
			names: func(_, _ context.Context, points []route.Point) (
				[]route.Name, time.Duration,
			) {
				return echo(len(points)), 0
			},
			near: nearOf("openAIP"),
		}
		second := &nearNamer{
			// Asked again in a minute.
			names: func(_, _ context.Context, points []route.Point) (
				[]route.Name, time.Duration,
			) {
				if calls.Add(1) == 1 {
					<-release
				}

				return make([]route.Name, len(points)), time.Minute
			},
			near: nearOf("sim"),
		}
		withoutNear := &funcNamer{
			names: func(_, _ context.Context, points []route.Point) (
				[]route.Name, time.Duration,
			) {
				return make([]route.Name, len(points)), 0
			},
		}

		s := routeserver.New(
			&routeserver.Config{
				Dir:    dir,
				Plugin: plugin,
				Log:    l,
				Namers: []route.Namer{first, second, withoutNear},
			},
		)
		startNamer(t, s)

		target := "/route?plugin=" + plugin
		r := decode(t, get(t, s, routeserver.Addr, target, coui))

		synctest.Wait()

		if strings.Contains(out.String(), "has no name") {
			t.Fatalf("logged before all answered:\n%s", out.String())
		}

		close(release)
		synctest.Wait()

		var want strings.Builder

		for i, p := range r.Points {
			if i == 0 || i == 2 {
				continue
			}

			fmt.Fprintf(&want, "route: point %d (%s) has no name: openAIP %d, sim %d\n",
				i+1, p.Type, i, i)
		}

		got := missLines(out.String())
		if got != want.String() {
			t.Errorf("log\n%s\nwant\n%s", got, want.String())
		}

		// Asked again, and read again: not logged again.
		time.Sleep(3 * time.Minute)
		synctest.Wait()

		if calls.Load() < 3 {
			t.Errorf("asked %d times", calls.Load())
		}

		touch(t, path, now.Add(time.Second))
		_ = get(t, s, routeserver.Addr, target, coui)

		synctest.Wait()

		if again := missLines(out.String()); again != want.String() {
			t.Errorf("logged again:\n%s", again)
		}
	})
}

// A radio aid that only the sim's VOR or NDB names, by its ident, is
// logged too, with what the namers that didn't name it tell, in one line;
// another point the sim names isn't, nor a radio aid openAIP names that
// the sim lacks.
func TestNamesMissedRadioAid(t *testing.T) {
	t.Parallel()

	echoed := route.Name{Name: "ECHO (QQTA)", Ident: "E"}
	umveg := route.Name{Name: "UMVEG", Ident: "UMVEG", From: route.FromSim}

	for _, c := range []struct {
		name         string
		openAIP, sim map[int]route.Name
		// radioAid is the line of point 7, the radio aid, "" for none.
		radioAid string
	}{
		{
			name:    "sim",
			openAIP: map[int]route.Name{2: echoed},
			sim: map[int]route.Name{
				3: umveg, 6: {Name: "BAM", Ident: "BAM", From: route.FromSim},
			},
			radioAid: "has no name from openAIP: openAIP 6",
		},
		{
			name: "openAIP",
			openAIP: map[int]route.Name{
				2: echoed, 6: {Name: "BAMBERG", Ident: "BAM", From: route.FromOpenAIP},
			},
			sim:      map[int]route.Name{3: umveg},
			radioAid: "",
		},
	} {
		t.Run(c.name, func(t *testing.T) {
			t.Parallel()

			synctest.Test(t, func(t *testing.T) {
				points, log := missedOf(t, c.openAIP, c.sim)

				var want strings.Builder

				for i, p := range points {
					switch {
					case i == 0 || c.openAIP[i].Name != "" || (c.sim[i].Name != "" && i != 6):
					case i == 6:
						if c.radioAid != "" {
							fmt.Fprintf(&want, "route: point 7 (%s) %s\n", p.Type, c.radioAid)
						}
					default:
						fmt.Fprintf(&want, "route: point %d (%s) has no name: openAIP %d, sim %d\n",
							i+1, p.Type, i, i)
					}
				}

				if got := missLines(log); got != want.String() {
					t.Errorf("log\n%s\nwant\n%s", got, want.String())
				}
			})
		})
	}
}

// missedOf is the points of Bonn-Hangelar round, named by two namers of
// openAIP's and the sim's names by index, each telling nearOf, and the
// log once both answered.
func missedOf(t *testing.T, openAIP, sim map[int]route.Name) ([]route.Point, string) {
	t.Helper()

	dir := t.TempDir()
	copyRoute(t, dir, "Bonn-Hangelar round.flightplan", time.Now())

	l, out := testutil.Logger()

	s := routeserver.New(&routeserver.Config{
		Dir: dir, Plugin: plugin, Log: l, Namers: []route.Namer{
			&nearNamer{names: namesAt(openAIP), near: nearOf("openAIP")},
			&nearNamer{names: namesAt(sim), near: nearOf("sim")},
		},
	})
	startNamer(t, s)

	r := decode(t, get(t, s, routeserver.Addr, "/route?plugin="+plugin, coui))

	synctest.Wait()

	if r.Points[6].Type != route.TypeRadioAid {
		t.Fatalf("point 7: %+v", r.Points[6])
	}

	return r.Points, out.String()
}

// namesAt names the points of named by their index, all at once.
func namesAt(named map[int]route.Name) namesFunc {
	return func(_, _ context.Context, points []route.Point) ([]route.Name, time.Duration) {
		names := make([]route.Name, len(points))
		for i, name := range named {
			names[i] = name
		}

		return names, 0
	}
}

// missLines are the lines of log that tell a point without a name.
func missLines(log string) string {
	var b strings.Builder

	for line := range strings.Lines(log) {
		if strings.Contains(line, "has no name") {
			b.WriteString(line)
		}
	}

	return b.String()
}

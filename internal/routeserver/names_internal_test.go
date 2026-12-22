package routeserver

import (
	"context"
	"encoding/json"
	"hash/fnv"
	"io"
	"log"
	"os"
	"path/filepath"
	"slices"
	"strconv"
	"testing"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/route"
)

// noNamer names nothing, and keeps nothing.
type noNamer struct{}

func (noNamer) Names(_, _ context.Context, _ []route.Point) ([]route.Name, time.Duration) {
	return nil, 0
}

func (noNamer) Kept([]route.Point) []route.Name { return nil }

// A route's ID leaves the names out, also a sim fix's position, which
// the points get with the name: one that came late doesn't make it
// another. Without names it is what it was before points had any, so
// that an update doesn't offer the route anew either.
func TestRouteIDWithoutNames(t *testing.T) {
	t.Parallel()

	r := &loaded{
		Points: []route.Point{
			{Lat: 50.1, Lon: 8.6, LevelFt: 0, Aerodrome: true, Type: "Aerodrome"},
			{Lat: 50.12, Lon: 8.62, LevelFt: 2500, FlightLevel: true, Type: "ReportingPoint"},
		},
		LevelFt: 2500,
		VFR:     true,
	}

	named := withNames(r, []route.Name{
		{Name: "TESTHAUSEN", Ident: "QQTA"},
		{
			Name: "TESTA", Ident: "TESTA", From: route.FromSim,
			Fix: route.Fix{Ident: "TESTA", Lat: 50.1201, Lon: 8.6199},
		},
	})
	if routeID(&named.Route, 1) != routeID(&r.Route, 1) || named.Points[1].Ident != "TESTA" ||
		fixOf(&named.Points[1]) != (route.Fix{Ident: "TESTA", Lat: 50.1201, Lon: 8.6199}) ||
		r.Points[1].Ident != "" || r.Points[1].Fix != nil {
		t.Errorf(
			"ID %s with names, %s without; %+v",
			routeID(&named.Route, 1),
			routeID(&r.Route, 1),
			r.Points,
		)
	}

	b, err := json.Marshal(struct {
		Points      []route.Point `json:"points"`
		LevelFt     int           `json:"levelFt"`
		FlightLevel bool          `json:"flightLevel"`
		VFR         bool          `json:"vfr"`
	}{r.Points, r.LevelFt, r.FlightLevel, r.VFR})
	if err != nil {
		t.Fatal(err)
	}

	h := fnv.New64a()
	_, _ = h.Write(b)

	if want := strconv.FormatUint(h.Sum64(), 16); routeID(&r.Route, 1) != want {
		t.Errorf("ID %s, was %s", routeID(&r.Route, 1), want)
	}

	// Fewer names than points, e.g. from a namer that gave up, name the
	// first ones only.
	if short := withNames(r, []route.Name{{Name: "A", Ident: "A"}}); short.Points[1].Name != "" {
		t.Errorf("points %+v", short.Points)
	}
}

// A route's local names stay where names give none, also with none at
// all, and give way where they give one.
func TestWithLocalNames(t *testing.T) {
	t.Parallel()

	town := route.Name{Name: "Testhausen", Ident: "TESTH", Code: "", From: route.FromGeoNames}
	r := &loaded{
		Points: []route.Point{{Type: "Town"}, {Type: "Town"}, {Type: "ReportingPoint"}},
		local:  []route.Name{town, town, {}},
	}

	if got := withNames(
		r,
		nil,
	); got.Points[0].Ident != "TESTH" || got.Points[1].Name != "Testhausen" ||
		got.Points[0].NameFrom != route.FromGeoNames || got.Points[2].Name != "" ||
		r.Points[0].Name != "" {
		t.Errorf("local only %+v", got.Points)
	}

	echo := route.Name{Name: "ECHO", Ident: "E", Code: "", From: route.FromOpenAIP}

	got := withNames(r, []route.Name{{}, echo, echo})
	if got.Points[0].Ident != "TESTH" || got.Points[1].Ident != "E" ||
		got.Points[1].NameFrom != route.FromOpenAIP || got.Points[2].Ident != "E" {
		t.Errorf("both %+v", got.Points)
	}
}

// A route told named has the names of the answers it was told named by,
// also as they come while it is taken: before its look, after, or after
// it was taken, when it isn't told named yet.
func TestNewestNamedAtOnce(t *testing.T) {
	t.Parallel()

	b, err := os.ReadFile(filepath.Join("..", "flightplan", "testdata",
		"LeipzigHalle - Holzdorf.flightplan"))
	if err != nil {
		t.Fatal(err)
	}

	dir := t.TempDir()

	err = os.WriteFile(filepath.Join(dir, "route.flightplan"), b, 0o600)
	if err != nil {
		t.Fatal(err)
	}

	s := New(&Config{Dir: dir, Log: log.New(io.Discard, "", 0)})
	n := &naming{namer: noNamer{}, toName: make(chan toName, 1)}

	s.mu.Lock()
	s.namings = []*naming{n}
	s.mu.Unlock()

	r, _ := s.newestNamed()
	if r == nil {
		t.Fatal("no route")
	}

	names := make([]route.Name, len(r.Points))
	names[1] = route.Name{Name: "ECHO", Ident: "E"}
	answer := func() { s.setNames(n, r.ID, names, true) }

	for _, tc := range []struct {
		name                string
		before, after, then func()
		named               bool
	}{
		{name: "before the look", before: answer, named: true},
		{name: "after the look", after: answer, named: true},
		{name: "once taken", then: answer},
	} {
		s.mu.Lock()
		n.named = namedRoute{}
		s.src.route = withNames(s.src.route, make([]route.Name, len(names)))
		s.mu.Unlock()

		for _, step := range []func(){tc.before, s.look, tc.after} {
			if step != nil {
				step()
			}
		}

		got, named := s.namedNow()
		if named != tc.named || (named && got.Points[1].Ident != "E") {
			t.Errorf("%s: named %v, %+v", tc.name, named, got.Points[1])
		}

		if tc.then == nil {
			continue
		}

		tc.then()

		if got.Points[1].Ident != "" {
			t.Errorf("%s: the route taken changed: %+v", tc.name, got.Points[1])
		}

		if got, named = s.namedNow(); !named || got.Points[1].Ident != "E" {
			t.Errorf("%s: then named %v, %+v", tc.name, named, got.Points[1])
		}
	}
}

// The sim's fix a point is goes with it whoever's name goes first, e.g.
// openAIP's, and changes with the sim namer's answers, e.g. from the
// lists kept to this session's, which Watch hands on anew for the GTN's
// plan; a local name keeps it too.
func TestNamesWithFixes(t *testing.T) {
	t.Parallel()

	b, err := os.ReadFile(filepath.Join("..", "flightplan", "testdata",
		"LeipzigHalle - Holzdorf.flightplan"))
	if err != nil {
		t.Fatal(err)
	}

	dir := t.TempDir()

	err = os.WriteFile(filepath.Join(dir, "route.flightplan"), b, 0o600)
	if err != nil {
		t.Fatal(err)
	}

	s := New(&Config{Dir: dir, Log: log.New(io.Discard, "", 0)})
	openAIP := &naming{namer: noNamer{}, toName: make(chan toName, 1)}
	sim := &naming{namer: noNamer{}, toName: make(chan toName, 1)}
	geoNames := &naming{namer: noNamer{}, toName: make(chan toName, 1)}

	s.mu.Lock()
	s.namings = []*naming{openAIP, sim, geoNames}
	s.mu.Unlock()

	r, _ := s.newestNamed()
	if r == nil {
		t.Fatal("no route")
	}

	fix := func(id string, lat float64) route.Name {
		return route.Name{
			Name: id, Ident: id, From: route.FromSim,
			Fix: route.Fix{Ident: id, Lat: lat, Lon: 12.2},
		}
	}

	names := make([]route.Name, len(r.Points))
	names[1] = route.Name{Name: "MIKE 3 (TEST)", Ident: "M3", From: route.FromOpenAIP}
	s.setNames(openAIP, r.ID, names, true)

	kept := make([]route.Name, len(r.Points))
	kept[1], kept[2] = fix("TESTA", 51.5), fix("TESTB", 51.6)
	s.setNames(sim, r.ID, kept, false)

	// A later namer's name, without a fix or with another, leaves the
	// first namer's fix.
	towns := make([]route.Name, len(r.Points))
	towns[1] = route.Name{Name: "Testhausen", Ident: "TESTH", From: route.FromGeoNames}
	towns[2] = route.Name{Fix: route.Fix{Ident: "TESTZ", Lat: 51.6, Lon: 12.2}}
	s.setNames(geoNames, r.ID, towns, true)

	got, named := s.newestNamed()
	if p := got.Points[1]; p.Name != "MIKE 3 (TEST)" || p.Ident != "M3" ||
		p.NameFrom != route.FromOpenAIP || fixOf(&p) != (route.Fix{Ident: "TESTA", Lat: 51.5, Lon: 12.2}) ||
		got.Points[2].Ident != "TESTB" || fixOf(&got.Points[2]).Ident != "TESTB" || !named {
		t.Errorf("kept %+v, named %v", got.Points, named)
	}

	before := watched(&got.Route, named, nil)

	session := make([]route.Name, len(r.Points))
	session[1] = fix("TESTC", 51.501)
	s.setNames(sim, r.ID, session, true)

	got, named = s.newestNamed()
	if p := got.Points[1]; p.Ident != "M3" || fixOf(&p).Ident != "TESTC" ||
		fixOf(&p).Lat != 51.501 || got.Points[2].Name != "" ||
		fixOf(&got.Points[2]).Ident != "TESTZ" {
		t.Errorf("this session's %+v", got.Points)
	}

	if watched(&got.Route, named, nil) == before {
		t.Error("another fix not handed on")
	}

	moved := *got
	moved.Points = slices.Clone(got.Points)
	moved.Points[1].Fix = &route.Fix{Ident: "TESTC", Lat: 51.502, Lon: 12.2}

	if watched(&moved.Route, named, nil) == watched(&got.Route, named, nil) {
		t.Error("the fix moved not handed on")
	}

	// So for another route of the file, whose names the GTN reads as it
	// starts, before that route is served.
	next := moved.Route
	next.Points = slices.Clone(moved.Points)
	file := []*route.Route{&got.Route, &next}
	before = watched(&got.Route, named, file)
	next.Points[1].Fix = nil

	if watched(&got.Route, named, file) == before {
		t.Error("the next route's fix not handed on")
	}

	before = watched(&got.Route, named, file)
	next.Points[1].Name = "Other"

	if watched(&got.Route, named, file) == before {
		t.Error("the next route's name not handed on")
	}

	// A local name, e.g. a town's, keeps the fix names give.
	local := &loaded{
		Points: []route.Point{{Type: "Town"}},
		local:  []route.Name{{Name: "Testhausen", Ident: "TESTH", From: route.FromGeoNames}},
	}

	only := fix("TESTD", 51.7)
	only.Name = ""

	if p := withNames(local, []route.Name{only}).Points[0]; p.Ident != "TESTH" ||
		fixOf(&p) != (route.Fix{Ident: "TESTD", Lat: 51.7, Lon: 12.2}) {
		t.Errorf("local %+v", p)
	}
}

// A point openAIP names without a code, e.g. a reporting point, takes
// the sim's code of the waypoint it is, for the forms; openAIP's code,
// where it has one, goes first.
func TestFirstNamesCode(t *testing.T) {
	t.Parallel()

	vpbrt := route.Name{
		Name: "VPBRT", Ident: "VPBRT", Code: "VPBRT", From: route.FromSim,
		Fix: route.Fix{Ident: "VPBRT", Lat: 51.5, Lon: 12.2},
	}

	for _, tc := range []struct {
		openAIP, want route.Name
	}{
		{
			openAIP: route.Name{Name: "BRAVO", Ident: "BRAVO", From: route.FromOpenAIP},
			want: route.Name{
				Name: "BRAVO", Ident: "BRAVO", Code: "VPBRT", From: route.FromOpenAIP,
				Fix: vpbrt.Fix,
			},
		},
		{
			openAIP: route.Name{Name: "KAMENZ", Ident: "EDCM", Code: "EDCM", From: route.FromOpenAIP},
			want: route.Name{
				Name: "KAMENZ", Ident: "EDCM", Code: "EDCM", From: route.FromOpenAIP,
				Fix: vpbrt.Fix,
			},
		},
	} {
		got := firstNames([][]route.Name{{tc.openAIP}, {vpbrt}})
		if len(got) != 1 || got[0] != tc.want {
			t.Errorf("%+v: %+v", tc.openAIP, got)
		}
	}
}

// fixOf is p's fix, of Ident "" for none.
func fixOf(p *route.Point) route.Fix {
	if p.Fix == nil {
		return route.Fix{}
	}

	return *p.Fix
}

// A naming that ends leaves the naming of the same route handed again
// since, e.g. after another route in between, as it is: else the route
// would be handed once more, and named twice.
func TestDoneNamingHandedAgain(t *testing.T) {
	t.Parallel()

	b, err := os.ReadFile(filepath.Join("..", "flightplan", "testdata",
		"LeipzigHalle - Holzdorf.flightplan"))
	if err != nil {
		t.Fatal(err)
	}

	dir := t.TempDir()

	err = os.WriteFile(filepath.Join(dir, "route.flightplan"), b, 0o600)
	if err != nil {
		t.Fatal(err)
	}

	s := New(&Config{Dir: dir, Log: log.New(io.Discard, "", 0)})
	n := &naming{namer: noNamer{}, toName: make(chan toName, 1)}

	s.mu.Lock()
	s.namings = []*naming{n}
	s.mu.Unlock()

	r, _ := s.newestNamed()
	if r == nil {
		t.Fatal("no route")
	}

	s.mu.Lock()
	s.nameLocked()
	s.mu.Unlock()

	first := <-n.toName

	// Another route handed in between, then this one again.
	s.mu.Lock()
	n.naming, n.handed = "other", n.handed+1

	s.nameLocked()
	s.mu.Unlock()

	s.doneNaming(n, first.nth)

	s.mu.Lock()
	s.nameLocked()

	naming, handed := n.naming, n.handed

	s.mu.Unlock()

	if naming != r.ID || handed != first.nth+2 || len(n.toName) != 1 {
		t.Errorf("naming %q, handed %d, waiting %d", naming, handed, len(n.toName))
	}

	s.doneNaming(n, (<-n.toName).nth)

	s.mu.Lock()
	naming = n.naming
	s.mu.Unlock()

	if naming != "" {
		t.Errorf("still naming %q", naming)
	}
}

package routeserver

import (
	"encoding/json"
	"hash/fnv"
	"io"
	"log"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"testing"

	"github.com/saschagrunert/skydemon-connect/internal/route"
)

// A route's ID leaves the names out: one that came late doesn't make it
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

	named := withNames(
		r,
		[]route.Name{{Name: "TESTHAUSEN", Ident: "QQTA"}, {Name: "ECHO", Ident: "E"}},
	)
	if routeID(&named.Route, 1) != routeID(&r.Route, 1) || named.Points[1].Ident != "E" ||
		r.Points[1].Ident != "" {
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

// The form's key changes with the points' codes, which come later, but
// not with names and idents without codes, which the form leaves out.
func TestFormKeyCodes(t *testing.T) {
	t.Parallel()

	path := filepath.Join("..", "flightplan", "testdata", "Bonn-Hangelar round.flightplan")

	routes, _, err := load(path, "")
	if err != nil {
		t.Fatal(err)
	}

	r := routes[0]
	names := make([]route.Name, len(r.Points))
	names[3] = route.Name{Name: "ECHO (EDKB)", Ident: "E", Code: ""}

	key := formVATSIM.key(r, nil)
	if key == "" || formVATSIM.key(withNames(r, names), nil) != key {
		t.Errorf("key %q, with a made-up ident %q", key, formVATSIM.key(withNames(r, names), nil))
	}

	names[6] = route.Name{Name: "NOERVENICH", Ident: "NVO", Code: "NVO"}
	if coded := formVATSIM.key(withNames(r, names), nil); coded == key ||
		!strings.Contains(coded, "+DCT+NVO") {
		t.Errorf("key with a code %q, without %q", coded, key)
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
// also as they come while it is taken.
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

	s := New(dir, "", log.New(io.Discard, "", 0))
	n := &naming{namer: &route.Namer{}, toName: make(chan *loaded, 1)}

	s.mu.Lock()
	s.namings = []*naming{n}
	s.mu.Unlock()

	r, _ := s.newestNamed()
	if r == nil {
		t.Fatal("no route")
	}

	names := make([]route.Name, len(r.Points))
	names[1] = route.Name{Name: "ECHO", Ident: "E"}

	// Many times: with two locks, only some tries let an answer in
	// between.
	for range 5000 {
		s.mu.Lock()
		n.named = namedRoute{}
		s.src.route = withNames(s.src.route, make([]route.Name, len(names)))
		s.mu.Unlock()

		answered := make(chan struct{})

		go func() {
			s.setNames(n, r.ID, names, true)
			close(answered)
		}()

		for named := false; !named; {
			var got *loaded

			got, named = s.newestNamed()
			if named && got.Points[1].Ident != "E" {
				t.Fatalf("named without the names: %+v", got.Points[1])
			}
		}

		<-answered
	}
}

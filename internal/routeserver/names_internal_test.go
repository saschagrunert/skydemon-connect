package routeserver

import (
	"encoding/json"
	"hash/fnv"
	"path/filepath"
	"strconv"
	"strings"
	"testing"
)

// A route's ID leaves the names out: one that came late doesn't make it
// another. Without names it is what it was before points had any, so
// that an update doesn't offer the route anew either.
func TestRouteIDWithoutNames(t *testing.T) {
	t.Parallel()

	r := &Route{
		Points: []Point{
			{Lat: 50.1, Lon: 8.6, LevelFt: 0, Aerodrome: true, Type: "Aerodrome"},
			{Lat: 50.12, Lon: 8.62, LevelFt: 2500, FlightLevel: true, Type: "ReportingPoint"},
		},
		LevelFt: 2500,
		VFR:     true,
	}

	named := withNames(r, []Name{{Name: "TESTHAUSEN", Ident: "QQTA"}, {Name: "ECHO", Ident: "E"}})
	if routeID(named) != routeID(r) || named.Points[1].Ident != "E" || r.Points[1].Ident != "" {
		t.Errorf("ID %s with names, %s without; %+v", routeID(named), routeID(r), r.Points)
	}

	b, err := json.Marshal(struct {
		Points      []Point `json:"points"`
		LevelFt     int     `json:"levelFt"`
		FlightLevel bool    `json:"flightLevel"`
		VFR         bool    `json:"vfr"`
	}{r.Points, r.LevelFt, r.FlightLevel, r.VFR})
	if err != nil {
		t.Fatal(err)
	}

	h := fnv.New64a()
	_, _ = h.Write(b)

	if want := strconv.FormatUint(h.Sum64(), 16); routeID(r) != want {
		t.Errorf("ID %s, was %s", routeID(r), want)
	}

	// Fewer names than points, e.g. from a namer that gave up, name the
	// first ones only.
	if short := withNames(r, []Name{{Name: "A", Ident: "A"}}); short.Points[1].Name != "" {
		t.Errorf("points %+v", short.Points)
	}
}

// The form's key changes with the points' codes, which come later, but
// not with names and idents without codes, which the form leaves out.
func TestFormKeyCodes(t *testing.T) {
	t.Parallel()

	path := filepath.Join("..", "flightplan", "testdata", "Bonn-Hangelar round.flightplan")

	r, err := load(path, "")
	if err != nil {
		t.Fatal(err)
	}

	names := make([]Name, len(r.Points))
	names[3] = Name{Name: "ECHO (EDKB)", Ident: "E", Code: ""}

	key := formVATSIM.key(r, nil)
	if key == "" || formVATSIM.key(withNames(r, names), nil) != key {
		t.Errorf("key %q, with a made-up ident %q", key, formVATSIM.key(withNames(r, names), nil))
	}

	names[6] = Name{Name: "NOERVENICH", Ident: "NVO", Code: "NVO"}
	if coded := formVATSIM.key(withNames(r, names), nil); coded == key ||
		!strings.Contains(coded, "+DCT+NVO") {
		t.Errorf("key with a code %q, without %q", coded, key)
	}
}

// A route's local names stay where names give none, also with none at
// all, and give way where they give one.
func TestWithLocalNames(t *testing.T) {
	t.Parallel()

	town := Name{Name: "Testhausen", Ident: "TESTH", Code: "", From: FromGeoNames}
	r := &Route{
		Points: []Point{{Type: "Town"}, {Type: "Town"}, {Type: "ReportingPoint"}},
		local:  []Name{town, town, {}},
	}

	if got := withNames(
		r,
		nil,
	); got.Points[0].Ident != "TESTH" || got.Points[1].Name != "Testhausen" ||
		got.Points[0].NameFrom != FromGeoNames || got.Points[2].Name != "" ||
		r.Points[0].Name != "" {
		t.Errorf("local only %+v", got.Points)
	}

	echo := Name{Name: "ECHO", Ident: "E", Code: "", From: FromOpenAIP}

	got := withNames(r, []Name{{}, echo, echo})
	if got.Points[0].Ident != "TESTH" || got.Points[1].Ident != "E" ||
		got.Points[1].NameFrom != FromOpenAIP || got.Points[2].Ident != "E" {
		t.Errorf("both %+v", got.Points)
	}
}

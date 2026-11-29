package routeserver

import (
	"encoding/json"
	"hash/fnv"
	"strconv"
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

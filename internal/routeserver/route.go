package routeserver

import (
	"encoding/json"
	"hash/fnv"
	"strconv"

	"github.com/saschagrunert/skydemon-connect/internal/flightplan"
	"github.com/saschagrunert/skydemon-connect/internal/route"
)

// Fuel units of route.Route.FuelUnit.
const (
	fuelLitres = "L"
	fuelKg     = "kg"
)

// loaded is a route as read: what the plugins get, and what the server
// keeps of it besides.
type loaded struct {
	route.Route

	// plan is the route as read, for VATSIM's form and SimBrief's page.
	plan flightplan.Route
	// local are the names of Config's Locals, nil without.
	local []route.Name
	// withheld: it is never chosen by the aircraft's position, see
	// Config.SimBriefRecord and choose.
	withheld bool
	// alternate are the points of the routes of its file withheld, nil
	// for none: see route.Route.Alternates.
	alternate []route.Point
}

// loadedOf is plan, a route of the given name, as the plugins take it.
func loadedOf(name string, plan *flightplan.Route) *loaded {
	// The slices are never nil: the plugins get [] for none.
	out := &loaded{
		Name:            name,
		RouteNumber:     plan.Number,
		RouteCount:      plan.FileRoutes,
		Points:          make([]route.Point, 0, len(plan.Points)),
		LevelFt:         plan.LevelFt,
		FlightLevel:     plan.FlightLevel,
		VFR:             plan.VFR,
		Aircraft:        plan.Aircraft,
		Loads:           append([]route.Load{}, plan.Loads...),
		FuelUnit:        fuelLitres,
		FuelShown:       plan.FuelShown,
		FuelUnitAssumed: !plan.FuelUnitKnown,
		Performance:     performance(plan.Performance),
		Profile:         profile(plan.Profile),
		plan:            *plan,
	}

	if plan.FuelMass {
		out.FuelUnit = fuelKg
	}

	// The plan's points stay without names: the route served gets them.
	out.Points = append(out.Points, plan.Points...)

	out.ID = routeID(&out.Route, 1)

	return out
}

// performance is the route's, nil without: a copy, but for CruiseMissing,
// which the server logs.
func performance(p *flightplan.Performance) *route.Performance {
	if p == nil {
		return nil
	}

	out := p.Performance
	out.Entries = append([]route.CruiseEntry{}, p.Entries...)

	return &out
}

// profile is a copy of the route's, nil without.
func profile(p *route.Profile) *route.Profile {
	if p == nil {
		return nil
	}

	out := *p

	return &out
}

// idPoint is a route.Point without its names, which come later: they don't
// make a route another.
type idPoint struct {
	Lat         float64 `json:"lat"`
	Lon         float64 `json:"lon"`
	LevelFt     int     `json:"levelFt"`
	FlightLevel bool    `json:"flightLevel"`
	LevelAtEnd  bool    `json:"levelAtEnd"`
	Aerodrome   bool    `json:"aerodrome"`
	Type        string  `json:"type"`
}

// routeID hashes what the avionics get of a route, but the points' names,
// and, from the second, which of the identical routes of its file it is,
// nth: so a route keeps its ID, as with older versions, also with routes
// added to its file or removed, but two the same are two for the
// avionics.
func routeID(r *route.Route, nth int) string {
	points := make([]idPoint, 0, len(r.Points))
	for _, p := range r.Points {
		points = append(points, idPoint{
			Lat: p.Lat, Lon: p.Lon, LevelFt: p.LevelFt, FlightLevel: p.FlightLevel,
			LevelAtEnd: p.LevelAtEnd, Aerodrome: p.Aerodrome, Type: p.Type,
		})
	}

	// 0, left out, for the first.
	same := 0
	if nth > 1 {
		same = nth
	}

	b, _ := json.Marshal(struct { //nolint:errchkjson // plain values
		Points      []idPoint `json:"points"`
		LevelFt     int       `json:"levelFt"`
		FlightLevel bool      `json:"flightLevel"`
		VFR         bool      `json:"vfr"`
		Same        int       `json:"same,omitempty"`
	}{points, r.LevelFt, r.FlightLevel, r.VFR, same})

	h := fnv.New64a()
	_, _ = h.Write(b) // a hash doesn't fail

	return strconv.FormatUint(h.Sum64(), 16)
}

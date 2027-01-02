package plugin

import (
	"encoding/json"
	"flag"
	"fmt"
	"os"
	"reflect"
	"slices"
	"strings"
	"testing"

	"github.com/saschagrunert/skydemon-connect/internal/position"
	"github.com/saschagrunert/skydemon-connect/internal/route"
	"github.com/saschagrunert/skydemon-connect/internal/routeserver"
)

// update writes the golden files anew: go test ./internal/plugin -update.
//
//nolint:gochecknoglobals // a test's flag
var update = flag.Bool("update", false, "write the golden files anew")

// routeGolden is the route's JSON with every key, which jstest's
// contract.test.js checks the scripts against.
const routeGolden = "jstest/testdata/route.golden.json"

// fullRoute is a route with every field set, none zero, so that its JSON
// has every key the route server sends.
func fullRoute() route.Route {
	return route.Route{
		ID:          "4f2a9c1e7b3d5a60",
		Name:        "Padova - TrevisoS.Angelo",
		RouteNumber: 2,
		RouteCount:  3,
		Follows:     "9d0b6e2f4a8c1357",
		Points: []route.Point{
			{
				Lat:         45.395,
				Lon:         11.849,
				LevelFt:     2500,
				FlightLevel: true,
				LevelAtEnd:  true,
				Aerodrome:   true,
				Type:        "Aerodrome",
				Name:        "PADOVA",
				Ident:       "LIPU",
				NameFrom:    "openaip",
				Code:        "LIPU",
				Fix:         &route.Fix{Ident: "LIPU", Lat: 45.3951, Lon: 11.8491},
			},
		},
		Airports:    []string{"LIPU"},
		SavedAt:     1764500000000,
		LevelFt:     3500,
		FlightLevel: true,
		VFR:         true,
		Aircraft: route.Aircraft{
			Name: "Diamond DA40D", Registration: "D-EXXX", Type: "DA40",
		},
		Loads:    []route.Load{{Name: "Main Fuel Tank", Fuel: true, Amount: 74}},
		FuelUnit: "L",
		// Assumed litres: shown in litres.
		FuelShown: "L",
		Performance: &route.Performance{
			Cruise:           "55 %",
			TrueAirspeed:     true,
			Entries:          []route.CruiseEntry{{LevelFt: 2000, Kt: 108, Burn: 13.8}},
			ClimbFpm:         700,
			ClimbFpmCeiling:  200,
			ClimbKIAS:        75,
			ClimbBurn:        20,
			ClimbBurnCeiling: 15,
			DescentFpm:       500,
			DescentKIAS:      110,
			DescentBurn:      10,
			CeilingFt:        16400,
			TaxiFuel:         2,
			Others: []route.CruiseProfile{{
				Cruise: "75 %", TrueAirspeed: true,
				Entries: []route.CruiseEntry{{LevelFt: 2000, Kt: 125, Burn: 18.7}},
			}},
		},
		FuelUnitAssumed: true,
		Profile: &route.Profile{
			EmptyKg:       824.6,
			MaxKg:         1150,
			EnvelopeMaxKg: 1150,
			FuelCapacity:  154,
			FuelUnusable:  6,
			FuelKgPerL:    0.84,
			ReserveMin:    45,
		},
		AircraftKey:        "9b1f04c2d7e6a835",
		Picked:             true,
		CockpitSetup:       true,
		CockpitLoads:       true,
		CockpitNext:        true,
		CockpitBug:         true,
		CockpitRefuel:      true,
		CockpitSetupDone:   "Cockpit set: ALT 5500\nAutopilot altitude 5,500 ft: the route's first leg",
		CockpitSetupRun:    1766400000000,
		CockpitSetupPlan:   3735928559,
		CockpitSetupState:  "Cockpit set-up waits for the avionics' power",
		CockpitBugDone:     "Heading bug 247°, runway 25",
		AvionicsPlan:       "3F2A~2~d~3_ILS 23~0-2~.KRESO_51.0500_7.1000_h~3",
		AvionicsProcedures: "3F2A~1_1_COLA1A_KRESO_13L~~3o250ku210",
		RouteState:         "loaded",
		RouteText:          "EDDK-EDLN loaded without 1 altitude",
		RouteChosen:        true,
		Notices: []route.Notice{{
			ID: 1764500000001, Text: "openAIP refused the API key, …4f2a.", Warning: true,
		}},
		SimFlight:    2,
		Takeoff:      &route.Takeoff{AgoSec: 754, Lat: 50.866, Lon: 7.1427, Landings: 1},
		GDL90Weather: 3,
		Wanted:       &route.Wanted{Do: "load", Route: "3F2A"},
		Alternate: &route.Alternate{
			Code: "EDLN", Lat: 51.2303, Lon: 6.5044, LevelFt: 3500, FlightLevel: true,
		},
		Alternates: []string{"EDLN", "EDDL"},
		NoAirfield: "MSFS has no airfield at the destination, the nearest is EDLN, 4.2 NM",
		SavedOver: "SkyDemon saved EDDK-EDLN over your SimBrief plan EDDK-EDLE. " +
			"Close it in SkyDemon, then import again.",
		Procedures: &route.Procedures{
			SID: "LAVAA5", SIDVia: "AAAAA", SIDTo: "BBBBB", Runway: "10R",
			SIDPoints: ".AAAAA_50.9000_7.2000~.BBBBB_51.0000_7.1000",
			STAR:      "HELNS5", Via: "SEA", STARTo: "CCCCC", ArrivalRunway: "16L",
			STARPoints: ".SEA_51.1000_6.9000~.CCCCC_51.2000_6.6000",
		},
		FormRoutes: []route.FormRoute{
			{Number: 1, Name: "EDDK-EDLN"},
			{Number: 2, Name: "EDLN-EDDL"},
			{Number: 3, Name: "EDDL-EDDK"},
		},
		FormRevision: "ABC123",
		Version:      "v0.9.1-31-gbcaddc6",
		Window:       "c0ffee",
		NotConnected: "SkyDemon isn't connected: Go Flying, Connect to X-Plane",
	}
}

// The route's JSON is what the scripts read: a key renamed, added or
// dropped changes it, and go test -update writes the golden file anew,
// which contract.test.js then checks the scripts against.
func TestRouteGolden(t *testing.T) {
	t.Parallel()

	r := fullRoute()
	nonZero(t, reflect.ValueOf(r), "route")

	got, err := json.MarshalIndent(r, "", "  ")
	if err != nil {
		t.Fatal(err)
	}

	if *update {
		err := os.WriteFile(routeGolden, append(got, '\n'), 0o600)
		if err != nil {
			t.Fatal(err)
		}
	}

	b, err := os.ReadFile(routeGolden)
	if err != nil {
		t.Fatal(err)
	}

	// By value, not by text: Prettier may format the file otherwise.
	var gotJSON, wantJSON any

	err = json.Unmarshal(got, &gotJSON)
	if err == nil {
		err = json.Unmarshal(b, &wantJSON)
	}

	if err != nil {
		t.Fatal(err)
	}

	if !reflect.DeepEqual(gotJSON, wantJSON) {
		t.Errorf("the route's JSON changed, see go test ./internal/plugin -update, then "+
			"make format:\n%s", got)
	}
}

// nonZero fails for each field of v that is zero, also in structs,
// slices' elements and what pointers point to, by its path: a field added
// to the route is to be set in fullRoute too.
func nonZero(t *testing.T, v reflect.Value, path string) {
	t.Helper()

	switch v.Kind() { //nolint:exhaustive // the rest are values
	case reflect.Struct:
		for i := range v.NumField() {
			nonZero(t, v.Field(i), path+"."+v.Type().Field(i).Name)
		}
	case reflect.Slice:
		if v.Len() == 0 {
			t.Errorf("%s is empty", path)
		}

		for i := range v.Len() {
			nonZero(t, v.Index(i), fmt.Sprintf("%s[%d]", path, i))
		}
	case reflect.Pointer:
		if v.IsNil() {
			t.Errorf("%s is nil", path)

			return
		}

		nonZero(t, v.Elem(), path)
	default:
		if v.IsZero() {
			t.Errorf("%s is zero", path)
		}
	}
}

// A route far longer than any planned, of 500 points named in 40
// characters beyond ASCII, each at an airport of a 9 character code,
// sends well within what the plugins read of an answer,
// routeserver.MaxProven, so that the cap never cuts off a route; so does
// one of a file of as many routes as the forms are offered,
// routeserver.MaxRoute, each named by two codes of position.MaxIdent,
// and still within it, if less well, one of both.
func TestRouteFitsProof(t *testing.T) {
	t.Parallel()

	long := func(r *route.Route) {
		p := r.Points[0]
		p.Name, p.Ident = strings.Repeat("Ä", 40), "ABCDE"
		r.Points = slices.Repeat([]route.Point{p}, 500)
		r.Airports = slices.Repeat([]string{"ABCDEFGHI"}, 500)
	}
	many := func(r *route.Route) {
		code := strings.Repeat("A", position.MaxIdent)
		r.FormRoutes = make([]route.FormRoute, 0, routeserver.MaxRoute)

		for i := range routeserver.MaxRoute {
			r.FormRoutes = append(r.FormRoutes,
				route.FormRoute{Number: i + 1, Name: code + "-" + code})
		}
	}

	for _, tc := range []struct {
		name string
		make []func(*route.Route)
		most int
	}{
		{"points", []func(*route.Route){long}, routeserver.MaxProven / 2},
		{"form routes", []func(*route.Route){many}, routeserver.MaxProven / 2},
		{"both", []func(*route.Route){long, many}, routeserver.MaxProven * 3 / 4},
	} {
		r := fullRoute()
		for _, change := range tc.make {
			change(&r)
		}

		got, err := json.Marshal(r)
		if err != nil {
			t.Fatal(err)
		}

		if len(got) > tc.most {
			t.Errorf("%s: %d bytes, of %d", tc.name, len(got), routeserver.MaxProven)
		}
	}
}

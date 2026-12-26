package routeserver_test

import (
	"bytes"
	"errors"
	"log"
	"os"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/position"
	"github.com/saschagrunert/skydemon-connect/internal/route"
	"github.com/saschagrunert/skydemon-connect/internal/routeserver"
	"github.com/saschagrunert/skydemon-connect/internal/testutil"
)

// bonnAirports are the sim's airports with Bonn-Hangelar's.
func bonnAirports() []position.Airport {
	return append(airports(), position.Airport{Ident: "EDKB", Lat: 50.7688, Lon: 7.1631})
}

// The newest route's flight plan for MSFS has the names the namer kept,
// at once, as the forms do: an aerodrome the sim has by its code, also en
// route at the leg's altitude, the other points as user waypoints by
// their names' idents, else by their kinds, at the legs' altitudes and
// the route's level. Without a route there is none.
func TestMSFSPlan(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()
	s := routeserver.New(
		&routeserver.Config{
			Dir:      dir,
			Plugin:   plugin,
			Log:      log.New(&testutil.Buffer{}, "", 0),
			Airports: bonnAirports,
			Open:     (&opener{}).open,
			Namers:   []route.Namer{keptBonnNamer(t)},
		},
	)

	_, err := s.MSFSPlan()
	if !errors.Is(err, routeserver.ErrNoRoute) {
		t.Errorf("no route: %v", err)
	}

	copyRoute(t, dir, "Bonn-Hangelar round.flightplan", time.Now())

	plan, err := s.MSFSPlan()
	if err != nil {
		t.Fatal(err)
	}

	ids := make([]string, 0, len(plan.Waypoints))
	for _, wp := range plan.Waypoints {
		ids = append(ids, wp.ID)
	}

	want := []string{"AD01", "EDKB", "VRP01", "E", "VRP02", "DUERE", "NVO", "AD02"}
	if plan.Name != "Bonn-Hangelar round" || !slices.Equal(ids, want) {
		t.Errorf("%q: %q, want %q", plan.Name, ids, want)
	}

	for _, part := range []string{
		"<CruisingAlt>2000</CruisingAlt>",
		"<DepartureID>AD01</DepartureID>",
		"<DestinationName>AD02</DestinationName>",
		`<ATCWaypoint id="VRP01">`,
		`N50° 46' 7.55",E7° 9' 50.15",+002000.00`,
		`N50° 36' 30.00",E6° 45' 9.20",+002000.00`,
		`N50° 40' 50.00",E6° 35' 47.00",+002300.00`,
		"<DepartureName>AD01</DepartureName>",
	} {
		if !bytes.Contains(plan.Data, []byte(part)) {
			t.Errorf("no %q in\n%s", part, plan.Data)
		}
	}
}

// A route without a level, or at one none of its legs is at, cruises at its
// highest leg's.
func TestMSFSPlanHighestLeg(t *testing.T) {
	t.Parallel()

	for name, with := range map[string][]string{
		"without a level": {`StartType="Aerodrome" Level="2000"`, `StartType="Aerodrome"`},
		"at none of its legs'": {
			`StartType="Aerodrome" Level="2000"`, `StartType="Aerodrome" Level="4500"`,
			`Level="MSL"`, `Level="2000"`,
		},
	} {
		dir := t.TempDir()
		path := copyRoute(t, dir, "Bonn-Hangelar round.flightplan", time.Now())

		b, err := os.ReadFile(path)
		if err != nil {
			t.Fatal(err)
		}

		err = os.WriteFile(path, []byte(strings.NewReplacer(with...).Replace(string(b))), 0o600)
		if err != nil {
			t.Fatal(err)
		}

		s := routeserver.New(
			&routeserver.Config{Dir: dir, Plugin: plugin, Log: log.New(&testutil.Buffer{}, "", 0)},
		)

		plan, err := s.MSFSPlan()
		if err != nil || !bytes.Contains(plan.Data, []byte("<CruisingAlt>2300</CruisingAlt>")) {
			t.Errorf("%s: %v, %+v", name, err, plan)
		}
	}
}

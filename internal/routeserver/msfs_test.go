package routeserver_test

import (
	"bytes"
	"context"
	"errors"
	"log"
	"os"
	"slices"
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
	s := routeserver.New(dir, plugin, log.New(&testutil.Buffer{}, "", 0))
	s.SetForms(bonnAirports, (&opener{}).open)

	_, err := s.MSFSPlan()
	if !errors.Is(err, routeserver.ErrNoRoute) {
		t.Errorf("no route: %v", err)
	}

	copyRoute(t, dir, "Bonn-Hangelar round.flightplan", time.Now())
	s.SetNamer(&route.Namer{
		Names: func(_, _ context.Context, _ []route.Point) ([]route.Name, time.Duration) {
			t.Error("named, not kept")

			return nil, 0
		},
		Kept: func(points []route.Point) []route.Name {
			names := bonnNames(len(points))
			names[0].Code = "EDKA"

			return names
		},
	})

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

// A route without a level cruises at its highest leg's.
func TestMSFSPlanHighestLeg(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()
	path := copyRoute(t, dir, "Bonn-Hangelar round.flightplan", time.Now())

	b, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}

	b = bytes.Replace(b, []byte(`StartType="Aerodrome" Level="2000"`),
		[]byte(`StartType="Aerodrome"`), 1)

	err = os.WriteFile(path, b, 0o600)
	if err != nil {
		t.Fatal(err)
	}

	s := routeserver.New(dir, plugin, log.New(&testutil.Buffer{}, "", 0))

	plan, err := s.MSFSPlan()
	if err != nil || !bytes.Contains(plan.Data, []byte("<CruisingAlt>2300</CruisingAlt>")) {
		t.Errorf("%v, %s", err, plan.Data)
	}
}

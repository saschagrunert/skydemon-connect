package routeserver_test

import (
	"context"
	"log"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"testing/synctest"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/gtn"
	"github.com/saschagrunert/skydemon-connect/internal/route"
	"github.com/saschagrunert/skydemon-connect/internal/routeserver"
	"github.com/saschagrunert/skydemon-connect/internal/simfixes"
	"github.com/saschagrunert/skydemon-connect/internal/testutil"
)

// fixesRoute is a route of two reporting points openAIP names, the first
// 150 m from the sim's waypoint VP047, the second 0.2 NM from VP046, and
// a town 10 m from the sim's waypoint TESTT.
const fixesRoute = `<?xml version="1.0" encoding="utf-8"?>
<DivelementsFlightPlanner>
  <PrimaryRoute CourseType="GreatCircle" Start="N504928.00 E0122745.00" StartType="Aerodrome"
      Level="2500" CruiseProfile="55 %" Rules="Vfr" PlannedFuel="0.000000">
    <RhumbLineRoute To="N505000.00 E0122500.00" ToType="ReportingPoint" Level="MSL" LevelChange="B" />
    <RhumbLineRoute To="N505200.00 E0122500.00" ToType="ReportingPoint" Level="MSL" LevelChange="B" />
    <RhumbLineRoute To="N505400.00 E0122500.00" ToType="Town" Level="MSL" LevelChange="B" />
    <RhumbLineRoute To="N505855.00 E0122823.00" ToType="Aerodrome" Level="MSL" LevelChange="B" />
  </PrimaryRoute>
</DivelementsFlightPlanner>
`

// A reporting point that is the sim's waypoint by the route plugin's
// rules goes in the GTN's plan by the waypoint's ident and position, and
// has no user waypoint, though openAIP's name goes first everywhere else
// but in SimBrief's route, which has its ident too; one 0.2 NM from the
// sim's waypoint, and a town next to one, are user waypoints.
func TestGTNSimFixesUnderOpenAIPNames(t *testing.T) {
	t.Parallel()

	l := log.New(&testutil.Buffer{}, "", 0)
	store := simfixes.NewStore("", l)

	fix := func(id string, lat, lon, north float64) simfixes.Fix {
		f, ok := simfixes.New(simfixes.Waypoint, id, "XX", lat+testutil.MetresNorth(north), lon)
		if !ok {
			t.Fatalf("no fix %s", id)
		}

		return f
	}

	lon := 12 + 25/60.0
	store.SetFor(store.Session(), simfixes.Waypoint, []simfixes.Fix{
		fix("VP047", 50+50/60.0, lon, 150),
		fix("VP046", 50+52/60.0, lon, 0.2*1852),
		fix("TESTT", 50+54/60.0, lon, 10),
	})

	sim := simfixes.NewNamer(store, nil, l)
	// openAIP names both reporting points, and goes first.
	reporting := map[int]route.Name{
		1: {Name: "MIKE 3 (TEST)", Ident: "M3", From: route.FromOpenAIP},
		2: {Name: "OSCAR (TEST)", Ident: "O", From: route.FromOpenAIP},
	}
	openAIP := func(_, _ context.Context, points []route.Point) ([]route.Name, time.Duration) {
		names := make([]route.Name, len(points))
		for i, name := range reporting {
			names[i] = name
		}

		return names, 0
	}

	synctest.Test(t, func(t *testing.T) {
		dir := t.TempDir()

		err := os.WriteFile(filepath.Join(dir, "Test - Fixes.flightplan"), []byte(fixesRoute),
			0o600)
		if err != nil {
			t.Fatal(err)
		}

		s := routeserver.New(
			&routeserver.Config{
				Dir:    dir,
				Plugin: plugin,
				Log:    l,
				Namers: []route.Namer{&funcNamer{names: openAIP}, sim},
			},
		)
		startNamer(t, s)

		var (
			last  *route.Route
			named bool
		)

		ctx, cancel := context.WithCancel(t.Context())
		done := make(chan struct{})

		go func() {
			s.Watch(ctx, time.Second, func() bool { return true },
				func(r *route.Route, n bool, _ []*route.Route) { last, named = r, n })
			close(done)
		}()

		_ = get(t, s, routeserver.Addr, "/route?plugin="+plugin, coui)

		time.Sleep(3 * time.Second)
		synctest.Wait()
		cancel()
		<-done

		if last == nil || !named {
			t.Fatalf("not named: %+v", last)
		}

		if p := last.Points[1]; p.Name != "MIKE 3 (TEST)" || p.Ident != "M3" ||
			p.NameFrom != route.FromOpenAIP || p.Fix == nil || p.Fix.Ident != "VP047" {
			t.Errorf("point %+v", p)
		}

		// SimBrief takes the sim's number of it, too, not openAIP's M3.
		form, err := s.SimBrief(time.Now())
		if got := formRoute(t, form); err != nil || !strings.HasPrefix(got, "VP047 DCT 5052") ||
			strings.Contains(got, "TESTT") {
			t.Errorf("SimBrief: %v, %s", err, got)
		}

		plan, _ := gtn.GFP(last, nil)
		if !strings.Contains(plan, ":F:VP047,N50501E012250:F:N50520E012250:F:N50540E012250:") ||
			strings.Contains(plan, "VP046") || strings.Contains(plan, "TESTT") {
			t.Errorf("plan %s", plan)
		}

		want := "O,SDC OSCAR TEST,50.8666667,12.4166667\r\n" +
			"TWN01,SDC TWN01,50.9000000,12.4166667\r\n"
		if got := gtn.FileWaypoints([]*route.Route{last}, nil, false, ""); got != want {
			t.Errorf("user waypoints %q, want %q", got, want)
		}
	})
}

// The routes of the file not served yet are handed on with the names the
// namers have kept for them, as the GTN reads the user waypoints only as
// it starts; without what Kept does for a route about to be served.
func TestWatchFileNames(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		s, _, namer := formsOfSeveral(t, func(text string) string { return text }, &opener{})
		startNamer(t, s)

		var last []*route.Route

		ctx, cancel := context.WithCancel(t.Context())
		done := make(chan struct{})

		go func() {
			s.Watch(ctx, time.Second, func() bool { return true },
				func(_ *route.Route, _ bool, file []*route.Route) { last = file })
			close(done)
		}()

		_ = get(t, s, routeserver.Addr, "/route?plugin="+plugin, coui)

		time.Sleep(3 * time.Second)
		synctest.Wait()
		cancel()
		<-done

		if len(last) != 3 {
			t.Fatalf("%d routes", len(last))
		}

		data := gtn.FileWaypoints(last, nil, false, "")
		if !strings.Contains(data, "XYZ,SDC XYZ,") {
			t.Errorf("user waypoints %q", data)
		}

		for _, p := range namer.keptStarts() {
			if p.Lat != last[0].Points[0].Lat {
				t.Errorf("kept for the route from %v", p)
			}
		}
	})
}

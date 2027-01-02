package routeserver_test

import (
	"archive/zip"
	"bytes"
	"context"
	"encoding/base64"
	"errors"
	"io"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/flightplan"
	"github.com/saschagrunert/skydemon-connect/internal/route"
	"github.com/saschagrunert/skydemon-connect/internal/routeserver"
	"github.com/saschagrunert/skydemon-connect/internal/testutil"
	"github.com/saschagrunert/skydemon-connect/internal/userwaypoints"
)

// inLink is all a link to the planner holds, unpacked: the zip's comment and
// its files.
func inLink(t *testing.T, link string) string {
	t.Helper()

	_, text, _ := strings.Cut(link, "#open=")

	data, err := base64.RawURLEncoding.DecodeString(text)
	if err != nil {
		t.Fatal(err)
	}

	r, err := zip.NewReader(bytes.NewReader(data), int64(len(data)))
	if err != nil {
		t.Fatal(err)
	}

	var all strings.Builder
	all.WriteString(r.Comment)

	for _, f := range r.File {
		body, err := f.Open()
		if err != nil {
			t.Fatal(err)
		}

		text, err := io.ReadAll(io.LimitReader(body, 1<<20))
		if err != nil {
			t.Fatal(err)
		}

		all.Write(text)
	}

	return all.String()
}

// The planner gets the route as its file is now, with the aircraft it only
// names and the pilot's own waypoints, neither of which it can know.
func TestPlannerLink(t *testing.T) {
	t.Parallel()

	skyDemon := t.TempDir()
	dir, wpts := filepath.Join(skyDemon, "Routes"), filepath.Join(skyDemon, "Waypoints")

	for _, d := range []string{dir, wpts, flightplan.AircraftFolder(dir)} {
		err := os.Mkdir(d, 0o700)
		if err != nil {
			t.Fatal(err)
		}
	}

	s := routeserver.New(&routeserver.Config{
		Dir:    dir,
		Plugin: plugin,
		Log:    testutil.Log(t),
		Locals: []routeserver.LocalNamer{
			userwaypoints.NewNamer(flightplan.WaypointsFolder(dir), testutil.Log(t)),
		},
	})

	_, _, err := s.PlannerLink()
	if !errors.Is(err, routeserver.ErrNoRoute) {
		t.Errorf("without a route: %v", err)
	}

	now := time.Now()
	copyRoute(t, flightplan.AircraftFolder(dir), "Diamond DA40D (D-EXXX).aircraft", now)
	writeWaypoints(t, wpts, now,
		`<wpt lat="50.82444444" lon="12.46250000"><name>Old mill</name></wpt>`)
	copyRoute(t, dir, "Meerane - Altenburg.flightplan", now)

	link, title, err := s.PlannerLink()
	if err != nil {
		t.Fatal(err)
	}

	if title == "" || !strings.HasPrefix(link, "https://saschagrunert.de/skydemon-connect/#open=") {
		t.Errorf("%q: %.80s", title, link)
	}

	all := inLink(t, link)
	for _, want := range []string{"D-EXXX", "EmptyWeight=", "Old mill"} {
		if !strings.Contains(all, want) {
			t.Errorf("no %s in %.3000s", want, all)
		}
	}
}

// simNamer names points by the sim, also as names kept: reporting points TESTA,
// those of no type TAU and radio aids SKZ.
type simNamer struct{}

func (n simNamer) Names(_, _ context.Context, points []route.Point) (
	[]route.Name, time.Duration,
) {
	return n.Peek(points), 0
}

func (n simNamer) Kept(points []route.Point) []route.Name { return n.Peek(points) }

func (simNamer) Peek(points []route.Point) []route.Name {
	names := make([]route.Name, len(points))
	ids := map[string]string{
		route.TypeReporting: "TESTA", route.TypeUnknown: "TAU", route.TypeRadioAid: "SKZ",
	}

	for i := range points {
		if id := ids[points[i].Type]; id != "" {
			names[i] = route.Name{Name: id, Ident: id, Code: id, From: route.FromSim}
		} else if points[i].Aerodrome {
			names[i] = route.Name{Code: "EDXX"}
		}
	}

	return names
}

// A trip goes with the names of all its flights, not only of the one handed
// out: the pilot's own waypoints and the fixes the sim names.
func TestPlannerLinkOfATrip(t *testing.T) {
	t.Parallel()

	skyDemon := t.TempDir()
	dir, wpts := filepath.Join(skyDemon, "Routes"), filepath.Join(skyDemon, "Waypoints")

	for _, d := range []string{dir, wpts} {
		err := os.Mkdir(d, 0o700)
		if err != nil {
			t.Fatal(err)
		}
	}

	const name = "Kamenz - Rothenburg.flightplan"

	text, err := os.ReadFile(filepath.Join("..", "flightplan", "testdata", name))
	if err != nil {
		t.Fatal(err)
	}

	// Other points on the third route, which has none.
	const last = `<RhumbLineRoute To="N511748.00 E0140742.00"`

	text = bytes.ReplaceAll(text, []byte(`ToType="Town"`), []byte(`ToType="UserWaypoint"`))
	text = bytes.Replace(text, []byte(last), []byte(
		`<RhumbLineRoute To="N512100.00 E0144500.00" ToType="Unknown" Level="3000" />`+
			`<RhumbLineRoute To="N512000.00 E0143000.00" ToType="UserWaypoint" Level="3000" />`+
			`<RhumbLineRoute To="N511900.00 E0142000.00" ToType="RadioAid" Level="3000" />`+
			last), 1)

	now := time.Now()
	writeWaypoints(t, wpts, now,
		`<wpt lat="51.25" lon="14.31666667"><name>Mill one</name></wpt>`,
		`<wpt lat="51.33333333" lon="14.5"><name>Mill two</name></wpt>`)

	err = os.WriteFile(filepath.Join(dir, name), text, 0o600)
	if err != nil {
		t.Fatal(err)
	}

	s := routeserver.New(&routeserver.Config{
		Dir:    dir,
		Plugin: plugin,
		Log:    testutil.Log(t),
		Namers: []route.Namer{simNamer{}},
		Locals: []routeserver.LocalNamer{
			userwaypoints.NewNamer(flightplan.WaypointsFolder(dir), testutil.Log(t)),
		},
	})

	link, _, err := s.PlannerLink()
	if err != nil {
		t.Fatal(err)
	}

	all := inLink(t, link)
	for _, want := range []string{"Mill one", "Mill two", "<sym>TESTA</sym>", "<name>TAU</name>"} {
		if !strings.Contains(all, want) {
			t.Errorf("no %s in %s", want, all)
		}
	}

	// The planner names these itself.
	for _, not := range []string{"EDXX", "SKZ"} {
		if strings.Contains(all, not) {
			t.Errorf("%s in %s", not, all)
		}
	}
}

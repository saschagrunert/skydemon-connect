package routeserver_test

import (
	"archive/zip"
	"bytes"
	"encoding/base64"
	"errors"
	"io"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/flightplan"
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

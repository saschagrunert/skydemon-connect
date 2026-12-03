//go:build windows

package routeserver_test

import (
	"os"
	"os/exec"
	"path/filepath"
	"testing"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/routeserver"
	"github.com/saschagrunert/skydemon-connect/internal/testutil"
)

// A Routes folder that is a junction is followed, as one that is a
// symbolic link, though Go takes a junction for no folder; junctions in
// it aren't.
func TestRoutesFolderJunction(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()
	routes := filepath.Join(dir, "Routes")
	other := filepath.Join(dir, "Other")
	now := time.Now()

	for _, folder := range []string{routes, other} {
		err := os.Mkdir(folder, 0o700)
		if err != nil {
			t.Fatal(err)
		}
	}

	copyRoute(t, routes, "LeipzigHalle - Holzdorf.flightplan", now.Add(-time.Hour))
	copyRoute(t, other, "Padova - TrevisoS.Angelo.flightplan", now)

	link := filepath.Join(dir, "Junction")

	for _, j := range [][2]string{{link, routes}, {filepath.Join(routes, "Other"), other}} {
		//nolint:gosec // the test's own folders
		out, err := exec.CommandContext(t.Context(), "cmd", "/c", "mklink", "/J", j[0], j[1]).
			CombinedOutput()
		if err != nil {
			t.Skipf("junctions can't be made: %v: %s", err, out)
		}
	}

	s := routeserver.New(&routeserver.Config{Dir: link, Plugin: plugin, Log: testutil.Log(t)})

	r := decode(t, get(t, s, routeserver.Addr, "/route", coui))
	if r.Name != "LeipzigHalle - Holzdorf" {
		t.Errorf("route %+v", r)
	}
}

//go:build !windows

package simbrief

import (
	"os"
	"path/filepath"
	"syscall"
	"testing"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/flightplan"
)

// NewestRoute reads no route but those the record names: a named pipe,
// which a read would hang on, as on a file OneDrive keeps in the cloud,
// counts by its time alone, also of a Routes folder that is a link; nor
// does NewestCruise.
func TestNewestRouteReadsNone(t *testing.T) {
	t.Parallel()

	dir, recordPath := t.TempDir(), filepath.Join(t.TempDir(), "simbrief-written.json")
	routes := filepath.Join(dir, "Routes")
	saved := time.Date(2026, 11, 18, 12, 0, 0, 0, time.UTC)
	pipe := filepath.Join(routes, "Cloud.flightplan")

	err := os.Mkdir(routes, 0o700)
	if err == nil {
		err = syscall.Mkfifo(pipe, 0o600)
	}

	if err == nil {
		err = os.Chtimes(pipe, saved, saved)
	}

	if err == nil {
		err = os.Symlink(routes, filepath.Join(dir, "Link"))
	}

	if err != nil {
		t.Skip("no named pipe or link:", err)
	}

	err = record{}.add(filepath.Join(routes, "SimBrief EDDK-EDLN.flightplan"), []byte("x"), nil).
		write(recordPath)
	if err != nil {
		t.Fatal(err)
	}

	for _, folder := range []string{routes, filepath.Join(dir, "Link")} {
		newest, err := NewestRoute(folder, recordPath, time.Now())
		if err != nil || !newest.Equal(saved) {
			t.Errorf("%s: %v, %v", folder, newest, err)
		}

		// Nor does NewestCruise read the pipe, of no cruise profile.
		cruise, err := NewestCruise(
			t.Context(),
			folder,
			recordPath,
			&flightplan.Aircraft{},
			time.Now(),
		)
		if err != nil || cruise != (RouteCruise{}) {
			t.Errorf("%s: cruise %+v, %v", folder, cruise, err)
		}
	}
}

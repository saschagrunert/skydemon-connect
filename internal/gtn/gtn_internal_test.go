package gtn

import (
	"os"
	"path/filepath"
	"testing"
	"testing/synctest"

	"github.com/saschagrunert/skydemon-connect/internal/routeserver"
	"github.com/saschagrunert/skydemon-connect/internal/testutil"
)

// A retry stopped after it fired, as a write settled the failure while it
// waited for the lock, does nothing once it runs: the newer retry, of a
// later failure, stays pending, due as it was, and no third one is set.
func TestStaleRetry(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		dir := t.TempDir()
		path := filepath.Join(dir, Name+".gfp")

		// A folder in the plan's place: writing fails.
		block := func() {
			t.Helper()

			_ = os.Remove(path)

			err := os.Mkdir(path, 0o700)
			if err != nil {
				t.Fatal(err)
			}
		}

		route := func(lat float64) *routeserver.Route {
			return &routeserver.Route{
				Name:   "Test",
				Points: []routeserver.Point{{Lat: lat, Lon: 12}, {Lat: 52, Lon: 13}},
			}
		}

		w := New(dir, testutil.Log(t))
		defer w.Close()

		block()
		w.SetRoute(route(51))

		stale := w.retries

		// Written: the failure settled, its retry stopped, as if too late.
		err := os.Remove(path)
		if err != nil {
			t.Fatal(err)
		}

		w.SetRoute(route(50))

		block()
		w.SetRoute(route(49))

		w.mu.Lock()
		pending, retries, retryIn := w.retry, w.retries, w.retryIn
		w.mu.Unlock()

		if pending == nil || retries == stale {
			t.Fatalf("no newer retry pending: %v, %d", pending, retries)
		}

		w.again(stale)

		w.mu.Lock()
		defer w.mu.Unlock()

		if w.retry != pending || w.retries != retries || w.retryIn != retryIn {
			t.Errorf("after the stale retry: %p, %d, %v; want %p, %d, %v",
				w.retry, w.retries, w.retryIn, pending, retries, retryIn)
		}
	})
}

//go:build windows

package openaip

import (
	"testing"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/testutil"
)

// A cache file another program has open for a moment, e.g. a virus
// scanner, is read all the same: its items are kept, not fetched again.
func TestCacheWhileInUse(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()
	c := NewCache(dir)

	err := c.Put(Airports, testCountry, []Item{{ID: "1", Name: "A", Lat: 50.1, Lon: 8.6}})
	if err != nil {
		t.Fatal(err)
	}

	// Read anew, as after a start.
	c = NewCache(dir)

	letGo := testutil.Hold(t, c.path(Airports, testCountry))
	timer := time.AfterFunc(200*time.Millisecond, letGo)

	defer timer.Stop()

	if items, _, ok := c.Get(Airports, testCountry); !ok || len(items) != 1 {
		t.Errorf("%+v, kept %v", items, ok)
	}
}

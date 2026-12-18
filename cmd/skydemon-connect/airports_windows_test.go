package main

import (
	"path/filepath"
	"testing"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/position"
	"github.com/saschagrunert/skydemon-connect/internal/testutil"
)

// Airports kept that another program has open for a moment, e.g. a virus
// scanner as Windows starts, are read all the same.
func TestReadAirportsWhileInUse(t *testing.T) {
	t.Parallel()

	path := filepath.Join(t.TempDir(), airportsName)

	err := writeAirports(path, []position.Airport{{Ident: "EDDP", Lat: 51.4, Lon: 12.2}})
	if err != nil {
		t.Fatal(err)
	}

	letGo := testutil.Hold(t, path)
	timer := time.AfterFunc(200*time.Millisecond, letGo)

	defer timer.Stop()

	a, err := readAirports(path)
	if len(a) != 1 || err != nil {
		t.Errorf("%d airports, %v", len(a), err)
	}
}

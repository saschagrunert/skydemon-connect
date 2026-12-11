package aircraft_test

import (
	"encoding/json"
	"testing"

	"github.com/saschagrunert/skydemon-connect/internal/aircraft"
)

// The seeds of the fuzz tests run with go test as any test; go test
// -fuzz runs them further, which CI doesn't.

// Whatever the EFB app sends is a Sim within the bounds, or an error: a
// Sim read reads again as it is, as cleaning and cutting it is done.
func FuzzParse(f *testing.F) {
	for _, seed := range []string{
		pistonJSON, dieselJSON, turbineJSON, `{}`, `null`, `{"title":"`, `{"tanks":[{"gal":-1}]}`,
		`{"emptyLbs":1e400}`, `{"title":"a\u0000b","atcId":"D-E X"}`,
	} {
		f.Add([]byte(seed))
	}

	f.Fuzz(func(t *testing.T, b []byte) {
		s, err := aircraft.Parse(b)
		if err != nil {
			return
		}

		if len(s.Tanks) > aircraft.MaxTanks || len(s.Stations) > aircraft.MaxStations {
			t.Fatalf("%s: %d tanks, %d stations", b, len(s.Tanks), len(s.Stations))
		}

		again, err := json.Marshal(s)
		if err != nil {
			t.Fatal(err)
		}

		_, err = aircraft.Parse(again)
		if err != nil {
			t.Errorf("%s read, as %s, not again: %v", b, again, err)
		}
	})
}

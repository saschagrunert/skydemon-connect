package position_test

import (
	"bytes"
	"testing"

	"github.com/saschagrunert/skydemon-connect/internal/position"
	"github.com/saschagrunert/skydemon-connect/internal/testutil"
)

// ReadAirports never panics, also of a file another program wrote, or a
// damaged one, and every airport it reads has a code as the sim gives
// them and a position on the globe.
func FuzzReadAirports(f *testing.F) {
	var written bytes.Buffer

	err := position.WriteAirports(&written, []position.Airport{
		{Ident: "EDDP", Lat: 51.4239, Lon: 12.2364},
		{Ident: "SCEL", Lat: -33.3930, Lon: -70.7858},
		{Ident: "DE0123", Lat: 50.123456789, Lon: 7.5},
	})
	if err != nil {
		f.Fatal(err)
	}

	f.Add(written.Bytes())
	f.Add(testutil.Gzip(f, []byte("EDDP 51.42390 12.23640\nde-01 1 2\nEDDK 91 0\nEDDL NaN 6\n")))
	f.Add(testutil.Gzip(f, []byte("")))
	f.Add([]byte("EDDP 51.42390 12.23640\n"))

	f.Fuzz(func(t *testing.T, b []byte) {
		airports, err := position.ReadAirports(bytes.NewReader(b))
		if err == nil && len(airports) == 0 {
			t.Error("no airports, no error")
		}

		for i, a := range airports {
			if !position.IsSimIdent(a.Ident) || !position.ValidLatLon(a.Lat, a.Lon) {
				t.Errorf("airport %d: %+v", i, a)
			}
		}
	})
}

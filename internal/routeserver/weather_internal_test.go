package routeserver

import (
	"encoding/json"
	"strings"
	"testing"

	"github.com/saschagrunert/skydemon-connect/internal/fisb"
)

// The seeds of the fuzz test run with go test as any test; go test -fuzz
// runs them further, which CI doesn't.

// Whatever the EFB app sends is of a flight, MaxMETARs METARs at most,
// those taken each of a station, as fisb.NewMETAR has them, its record in DLAC's characters,
// or an error: METARs taken, posted as they were, are taken again as
// they are.
func FuzzParseWeather(f *testing.F) {
	for _, seed := range []string{
		`{"metars":[{"ident":"EDDP","text":"METAR EDDP 121850Z 24010KT 9999 FEW040 08/02 Q1018="}],` +
			`"simFlight":1}`,
		`{"metars":[{"ident":"K2W6","text":"speci k2w6 121853Z  AUTO_X"}],"simFlight":2}`,
		`{"metars":[],"simFlight":1}`, `{}`, `null`,
		`{"metars":[{"ident":"EDDP","text":"EDDP\u0000"}],"simFlight":1}`,
		`{"metars":[{"ident":"EDDP","text":"EDDP é"},{"ident":"1234","text":"1234"}],"simFlight":1}`,
		`{"metars":[{"ident":"EDDP"`,
	} {
		f.Add([]byte(seed))
	}

	f.Fuzz(func(t *testing.T, b []byte) {
		flight, metars, skipped, err := parseWeather(b)
		if err != nil {
			return
		}

		if len(metars)+len(skipped) > MaxMETARs || flight < 1 {
			t.Fatalf("%s: %d METARs, %d left out, flight %d", b, len(metars), len(skipped),
				flight)
		}

		post := WeatherPost{METARs: []PostedMETAR{}, SimFlight: flight}

		for _, metar := range metars {
			record := metar.Record()
			if len(record) > fisb.MaxText+len("SPECI \n") || strings.Contains(record, "  ") ||
				strings.HasSuffix(record, "=\n") ||
				strings.ContainsFunc(record, func(r rune) bool { return r > '~' }) {
				t.Fatalf("%s: record %q", b, record)
			}

			post.METARs = append(post.METARs,
				PostedMETAR{Ident: metar.Station, Text: metar.Kind + " " + metar.Text})
		}

		again, err := json.Marshal(post)
		if err != nil {
			t.Fatal(err)
		}

		gotFlight, got, leftOut, err := parseWeather(again)
		if err != nil || len(got) != len(metars) || len(leftOut) != 0 || gotFlight != flight {
			t.Fatalf("%s read, as %s, not again: %v", b, again, err)
		}

		for i := range got {
			if got[i] != metars[i] {
				t.Errorf("%s: %+v taken again as %+v", b, metars[i], got[i])
			}
		}
	})
}

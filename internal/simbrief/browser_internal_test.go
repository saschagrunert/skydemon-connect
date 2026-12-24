package simbrief

import (
	"math"
	"net/url"
	"testing"
)

// A web page asks where the Client does, by the same query.
func TestLatestURL(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct{ line, key string }{{"test.pilot_1", "username"}, {"424242", "userid"}} {
		u, err := ParseUser(tc.line)
		if err != nil {
			t.Fatal(err)
		}

		want := defaultBaseURL + "?" + url.Values{
			"json": {"1"}, tc.key: {tc.line}, "client": {"SkyDemonConnect-0.9.0"},
		}.Encode()
		if got := LatestURL(u, "SkyDemonConnect-0.9.0"); got != want {
			t.Errorf("%s: %s, want %s", tc.line, got, want)
		}
	}
}

// What the airframe's tanks hold, and the burn in cruise: of the fixes in
// cruise at the plan's altitude the most, in kg.
func TestDecodePlanTanksAndBurn(t *testing.T) {
	t.Parallel()

	// fix is one of the navlog's, of a stage at an altitude with a fuel flow.
	fix := func(ident, stage, altitude, flow string) string {
		return `{"ident":"` + ident + `","type":"wpt","pos_lat":"51.0","pos_long":"6.9",` +
			`"stage":"` + stage + `","altitude_feet":"` + altitude + `","fuel_flow":` + flow + `}`
	}
	climb := fix("ALPHA", "CLB", "5000", `"30"`)
	cruise := fix("BRAVO", "CRZ", "5000", `"22"`)
	early := fix("CHRLY", "CRZ", "5000", `23`)
	lower := fix("DELTA", "CRZ", "4000", `"25"`)
	nothing := fix("ECHOO", "CRZ", "5000", `{}`)

	for _, tc := range []struct {
		name, units, tanks, fixes string
		wantTanks, wantBurn       float64
	}{
		{"kg", "kgs", `"152"`, climb + "," + cruise + "," + early + "," + lower, 152, 23},
		{"pounds", "lbs", `336`, cruise, 336 * kgPerLb, 22 * kgPerLb},
		{"neither", "kgs", `{}`, climb + "," + lower + "," + nothing, 0, 0},
		{"no units", "", `"152"`, cruise, 0, 0},
	} {
		body := `{"fetch":{"status":"Success"},"params":{"units":"` + tc.units + `"},` +
			`"origin":{"icao_code":"EDKB","pos_lat":50.8659,"pos_long":7.1427},` +
			`"destination":` + testDestination + `,"general":` + testGeneral +
			`,"fuel":{"max_tanks":` + tc.tanks + `},"navlog":{"fix":[` + tc.fixes + `]}}`

		p, err := DecodePlan([]byte(body))
		if err != nil || math.Abs(p.TanksKg-tc.wantTanks) > 1e-9 ||
			math.Abs(p.BurnKg-tc.wantBurn) > 1e-9 {
			t.Errorf(
				"%s: %+v, %v, want tanks %v, burn %v",
				tc.name,
				p,
				err,
				tc.wantTanks,
				tc.wantBurn,
			)
		}
	}
}

package forms_test

import (
	"testing"

	"github.com/saschagrunert/skydemon-connect/internal/flightplan"
	"github.com/saschagrunert/skydemon-connect/internal/forms"
)

// Charts gets the route from airfield to airfield, its points to the second or
// by their codes, each once. An end without an ICAO code is its position,
// which is told.
func TestCharts(t *testing.T) {
	t.Parallel()

	const (
		bonn      = `Start="N504607.99 E0070946.99"`
		egelsbach = `<RhumbLineRoute To="N495739.01 E0083828.99" />`
		between   = `<RhumbLineRoute To="N503337.60 W0071029.40" />`
	)

	for _, tc := range []struct {
		why, start, legs string
		codes            []string
		want             string
		coded            bool
	}{
		{
			why: "over a position", start: bonn, legs: between + egelsbach,
			codes: []string{"EDKB", "", "EDFE"},
			want:  "EDKB DCT 503338N0071029W DCT EDFE", coded: true,
		},
		{
			why: "over a radio aid", start: bonn, legs: between + egelsbach,
			codes: []string{"EDKB", "NVO", "EDFE"},
			want:  "EDKB DCT NVO DCT EDFE", coded: true,
		},
		{
			why: "direct", start: bonn, legs: egelsbach,
			codes: []string{"EDKB", "EDFE"},
			want:  "EDKB DCT EDFE", coded: true,
		},
		{
			why: "an airfield listed twice", start: bonn, legs: egelsbach + egelsbach,
			codes: []string{"EDKB", "EDFE", "EDFE"},
			want:  "EDKB DCT EDFE", coded: true,
		},
		{
			why: "to an airfield of a country's own code", start: bonn, legs: egelsbach,
			codes: []string{"EDKB", "DE-0123"},
			want:  "EDKB DCT 495739N0083829E", coded: false,
		},
		{
			why: "from a field without a code", start: bonn, legs: between + egelsbach,
			codes: []string{"", "", "EDFE"},
			want:  "504608N0070947E DCT 503338N0071029W DCT EDFE", coded: false,
		},
	} {
		t.Run(tc.why, func(t *testing.T) {
			t.Parallel()

			r := parse(t, `<AircraftReference Registration="" />`,
				`<PrimaryRoute `+tc.start+` Rules="Vfr">`+tc.legs+`</PrimaryRoute>`)
			// Which points are airfields is the caller's to tell.
			r.Points[0].Aerodrome, r.Points[len(r.Points)-1].Aerodrome = true, true

			got, coded, err := forms.Charts(&r, tc.codes)
			if err != nil || got != tc.want || coded != tc.coded {
				t.Errorf("%q, %t, %v, want %q, %t", got, coded, err, tc.want, tc.coded)
			}
		})
	}

	_, _, err := forms.Charts(&flightplan.Route{}, nil) //nolint:exhaustruct // it has no points
	if err == nil {
		t.Error("a route without points")
	}
}

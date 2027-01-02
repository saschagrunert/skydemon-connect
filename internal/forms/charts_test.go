package forms_test

import (
	"net/url"
	"slices"
	"testing"

	"github.com/saschagrunert/skydemon-connect/internal/flightplan"
	"github.com/saschagrunert/skydemon-connect/internal/forms"
	"github.com/saschagrunert/skydemon-connect/internal/position"
)

// Charts gets the route from end to end, its points to the second or by their
// codes, each once. An end without a code is its position, which is told.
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
		toFix            bool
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
		{
			why: "to a fix", start: bonn, legs: egelsbach,
			codes: []string{"EDKB", "TOGRO"}, toFix: true,
			want: "EDKB DCT TOGRO", coded: true,
		},
		{
			why: "to a point without a name", start: bonn, legs: egelsbach,
			codes: []string{"EDKB", ""}, toFix: true,
			want: "EDKB DCT 495739N0083829E", coded: false,
		},
	} {
		t.Run(tc.why, func(t *testing.T) {
			t.Parallel()

			r := parse(t, `<AircraftReference Registration="" />`,
				`<PrimaryRoute `+tc.start+` Rules="Vfr">`+tc.legs+`</PrimaryRoute>`)
			// Which points are airfields is the caller's to tell.
			r.Points[0].Aerodrome, r.Points[len(r.Points)-1].Aerodrome = true, !tc.toFix

			got, err := forms.Charts(&r, tc.codes)
			if err != nil || routeIn(t, got.URL) != tc.want || got.Coded != tc.coded {
				t.Errorf("%+v, %v, want %q, %t", got, err, tc.want, tc.coded)
			}
		})
	}

	_, err := forms.Charts(&flightplan.Route{}, nil) //nolint:exhaustruct // it has no points
	if err == nil {
		t.Error("a route without points")
	}
}

// An aerodrome without an ICAO code of its own goes by the sim's airport there,
// the alternate's after the points'; one that has a code, and a point that is no
// aerodrome, keep theirs.
func TestChartsCodes(t *testing.T) {
	t.Parallel()

	r := parse(t, `<AircraftReference Registration="" />`,
		`<PrimaryRoute Start="N504607.99 E0070946.99" Rules="Vfr">`+
			`<RhumbLineRoute To="N503337.60 W0071029.40" />`+
			`<RhumbLineRoute To="N495739.01 E0083828.99" /></PrimaryRoute>`)
	r.Points[0].Aerodrome, r.Points[2].Aerodrome = true, true
	r.Alternates = []flightplan.Point{r.Points[2]}
	r.Alternates[0].Lat, r.Alternates[0].Lon = 50.03, 8.57

	airports := []position.Airport{
		{Ident: "EDKB", Lat: r.Points[0].Lat, Lon: r.Points[0].Lon},
		{Ident: "EDKK", Lat: r.Points[1].Lat, Lon: r.Points[1].Lon},
		{Ident: "EDFE", Lat: r.Points[2].Lat, Lon: r.Points[2].Lon},
		{Ident: "EDDF", Lat: 50.03, Lon: 8.57},
	}

	for _, tc := range []struct{ codes, want []string }{
		{nil, []string{"EDKB", "", "EDFE", "EDDF"}},
		{[]string{"EDKX", "NVO", "", ""}, []string{"EDKX", "NVO", "EDFE", "EDDF"}},
	} {
		if got := forms.ChartsCodes(&r, tc.codes, airports); !slices.Equal(got, tc.want) {
			t.Errorf("%q: %q, want %q", tc.codes, got, tc.want)
		}
	}

	if got := forms.ChartsCodes(&r, []string{"EDKB"}, nil); !slices.Equal(got,
		[]string{"EDKB", "", "", ""}) {
		t.Errorf("without the sim's airports: %q", got)
	}
}

// routeIn is the route in an address of Charts'.
func routeIn(t *testing.T, address string) string {
	t.Helper()

	u, err := url.Parse(address)
	if err != nil {
		t.Fatal(err)
	}

	return u.Query().Get("route")
}

// Charts' page and its app get what is known of the route beside it.
func TestChartsURL(t *testing.T) {
	t.Parallel()

	const (
		page   = "https://charts.navigraph.com/"
		app    = "navigraph-charts://"
		flight = "flights/import?route=EDKB%20DCT%20EDFE&"
	)

	for _, tc := range []struct {
		why, route string
		alternate  string
		want       string
	}{
		{
			why: "VFR, with an alternate", route: `Rules="Vfr" Level="4500"`, alternate: "EDDF",
			want: "alternates=EDDF&cruisingAltitude=4500&rules=VFR",
		},
		{
			why: "IFR at a flight level", route: `Rules="Ifr" Level="FL80"`,
			want: "cruisingAltitude=8000&rules=IFR",
		},
		{
			why: "without a level, its alternate without an ICAO code", route: `Rules="Vfr"`,
			alternate: "DE-0123", want: "rules=VFR",
		},
	} {
		r := parse(t, `<AircraftReference Registration="" />`,
			`<PrimaryRoute Start="N504607.99 E0070946.99" `+tc.route+`>`+
				`<RhumbLineRoute To="N495739.01 E0083828.99" /></PrimaryRoute>`)
		r.Points[0].Aerodrome, r.Points[1].Aerodrome = true, true

		got, err := forms.Charts(&r, []string{"EDKB", "EDFE", tc.alternate})
		if err != nil || got.URL != page+flight+tc.want || got.App != app+flight+tc.want {
			t.Errorf("%s: %+v, %v, want %q", tc.why, got, err, flight+tc.want)
		}
	}
}

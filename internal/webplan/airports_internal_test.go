package webplan

import (
	"errors"
	"os"
	"testing"
)

// examplePlaces are the example's airports and points.
func examplePlaces(t *testing.T) *places {
	t.Helper()

	b, err := os.ReadFile(exampleDir + "airports.txt")
	if err != nil {
		t.Fatal(err)
	}

	a, err := readPlaces(b)
	if err != nil {
		t.Fatal(err)
	}

	return a
}

// The points of the example's routes have the names of its airports' file:
// an airfield within 2 NM, another point within half a NM, each only of its
// own kind.
func TestPlacesAt(t *testing.T) {
	t.Parallel()

	a := examplePlaces(t)
	r := exampleRoute(t, "EDKB-EDFE.flightplan")

	for i, want := range []struct {
		code string
		kind PointKind
	}{
		{"EDKB", PointAerodrome},
		{"ECHO", PointReportingPoint},
		{"SGB", PointRadioAid},
		{"NOVEM", PointReportingPoint},
		{"EDFE", PointAerodrome},
	} {
		if got := a.at(r.Points[i].Lat, r.Points[i].Lon, want.kind); got == nil ||
			got.Code != want.code {
			t.Errorf("point %d: %+v, want %s", i, got, want.code)
		}
	}

	edkb := r.Points[0]

	for _, tc := range []struct {
		why  string
		lat  float64
		kind PointKind
		want bool
	}{
		{"1.8 NM south", edkb.Lat - 0.03, PointAerodrome, true},
		{"1.8 NM north", edkb.Lat + 0.03, PointAerodrome, true},
		{"2.4 NM south", edkb.Lat - 0.04, PointAerodrome, false},
		{"2.4 NM north", edkb.Lat + 0.04, PointAerodrome, false},
		{"another kind", edkb.Lat, PointRadioAid, false},
	} {
		if got := a.at(tc.lat, edkb.Lon, tc.kind); (got != nil) != tc.want {
			t.Errorf("%s: %+v, want one: %t", tc.why, got, tc.want)
		}
	}

	if got := (*places)(nil).at(edkb.Lat, edkb.Lon, PointAerodrome); got != nil {
		t.Errorf("before any are read: %+v", got)
	}
}

// The nearest airfield is taken, one with runways before a heliport beside
// it, which is one only from nearer by.
func TestPlacesNearest(t *testing.T) {
	t.Parallel()

	// A minute of latitude is a mile.
	a, err := readPlaces([]byte("airports\t2026-06-20\n" +
		"H\tEDXH\tRoof\t50.000\t7.000\t\n" +
		"A\tEDXA\tField\t50.005\t7.000\t\n" +
		"A\tEDXB\tStrip\t50.030\t7.000\t\n" +
		"H\tEDXI\tHospital\t50.100\t7.000\t\n"))
	if err != nil {
		t.Fatal(err)
	}

	for _, tc := range []struct {
		lat  float64
		want string
	}{
		{50.000, "EDXA"},
		{49.980, "EDXA"},
		{50.017, "EDXA"},
		{50.018, "EDXB"},
		{50.120, "EDXI"},
		{50.130, ""},
	} {
		got := ""
		if one := a.at(tc.lat, 7, PointAerodrome); one != nil {
			got = one.Code
		}

		if got != tc.want {
			t.Errorf("%v: %q, want %q", tc.lat, got, tc.want)
		}
	}
}

// A file of airports that isn't one, or was cut, is damaged: none of it is
// taken.
func TestReadPlacesDamaged(t *testing.T) {
	t.Parallel()

	for _, text := range []string{
		"",
		"airports",
		"airports\tyesterday\n",
		"other\t2026-06-20\n",
		"airports\t2026-06-20\nA\tEDKB\tBonn-Hangelar\t50.7",
		"airports\t2026-06-20\nX\tEDKB\t\t50.7\t7.1\t\n",
		"airports\t2026-06-20\nA\tEDKB\t\t95\t7.1\t\n",
		"airports\t2026-06-20\nA\tEDKB\t\t50.7\t7.1\thigh\n",
		"airports\t2026-06-20\nA\tEDKB\t\t50.7\t7.1\t\t\t\t\t\t\t\t\n",
		"airports\t2026-06-20\nS\tProbe\t123.450\t0\t10000\t50 7,51 7\n",
		"airports\t2026-06-20\nS\tProbe\t123.450\t0\t10000\t50 7,51 7,95 8\n",
		"airports\t2026-06-20\nS\tProbe\t123.450\tGND\t10000\t50 7,51 7,51 8\n",
		"airports\t2026-06-20\nS\tProbe\t\t0\t10000\t50 7,51 7,51 8\n",
		"airports\t2026-06-20\nS\tProbe\t123.450\n",
		"airports\t2026-06-20\nA\tEDKB\t\t50.7\t7.1\t\nA\tEDFE\t\t49.9\t8.6\t\n",
	} {
		_, err := readPlaces([]byte(text))

		problem, ok := errors.AsType[*problemError](err)
		if !ok || problem.Code != ProblemDamaged {
			t.Errorf("%q: %v", text, err)
		}
	}
}

// A file a browser has kept from before has no runways: it is read all the
// same.
func TestReadPlacesWithoutRunways(t *testing.T) {
	t.Parallel()

	got, err := readPlaces([]byte("airports\t2026-06-20\nA\tEDFE\t\t49.9\t8.6\t384\n" +
		"A\tEDKB\t\t50.7\t7.1\t197\t11 800\n"))
	if err != nil || len(got.All) != 2 ||
		got.All[0].Runways != "" || *got.All[0].ElevationFt != 384 ||
		got.All[1].Runways != "11 800" {
		t.Errorf("%+v, %v", got, err)
	}
}

// The call airports tells how many airfields there are.
func TestAirportsCall(t *testing.T) {
	t.Parallel()

	b, err := os.ReadFile(exampleDir + "airports.txt")
	if err != nil {
		t.Fatal(err)
	}

	got, err := New("dev").airports(None{}, b)
	if err != nil || got.Count != 4 {
		t.Errorf("%+v, %v", got, err)
	}
}

package forms_test

import (
	"slices"
	"strconv"
	"strings"
	"testing"

	"github.com/saschagrunert/skydemon-connect/internal/flightplan"
	"github.com/saschagrunert/skydemon-connect/internal/forms"
)

// stepsRoute is a route from EDDK to EDDK over the points of codes, each leg
// at a level, those of 5,000 ft and more flight levels.
func stepsRoute(t *testing.T, codes []string, vfr bool, levels ...int) forms.Plan {
	t.Helper()

	r := parse(t, `<AircraftReference Registration="D-EXXX" />`,
		`<PrimaryRoute Start="N505157.30 E0070833.88" Rules="Ifr">`+
			`<RhumbLineRoute To="N500000.00 E0070000.00" /></PrimaryRoute>`)
	r.Points = r.Points[:1]
	r.LevelFt, r.FlightLevel, r.VFR = 6000, true, vfr

	for i, ft := range levels {
		r.Points = append(r.Points, flightplan.Point{
			Lat: 50 + float64(i)/10, Lon: 7, LevelFt: ft, FlightLevel: ft >= 5000,
		})
	}

	last := &r.Points[len(r.Points)-1]
	last.Lat, last.Lon = r.Points[0].Lat, r.Points[0].Lon

	p, err := forms.New(&r, airports(), codes, now())
	if err != nil {
		t.Fatal(err)
	}

	return p
}

// SimBrief gets a route's changes to flight levels at the points they are
// at, and the route's own altitude, else its highest leg's where none is at
// that: only where it gets all of them, and not where the first leg is lower,
// only on the way up to that, which is told. VATSIM's form takes none.
func TestSimBriefSteps(t *testing.T) {
	t.Parallel()

	codes := []string{"EDDK", "AAAAA", "", "CCCCC", "EDDK"}

	for _, tc := range []struct {
		name      string
		codes     []string
		vfr       bool
		levels    []int
		route, fl string
		left      bool
	}{
		{
			"up, by code and position", codes, false,
			[]int{6000, 7000, 8000, 8000},
			"AAAAA/F070 DCT 500600N0070000E/F080 DCT CCCCC", "6000", false,
		},
		{
			"VFR, up and down", codes, true,
			[]int{6000, 6000, 10000, 7000},
			"AAAAA DCT 500600N0070000E/F100 DCT CCCCC/F070", "6000", false,
		},
		{
			"none, at another than the route's", codes, false,
			[]int{7000, 7000, 7000, 7000},
			"AAAAA DCT 500600N0070000E DCT CCCCC", "7000", false,
		},
		{
			"none known", codes, false,
			[]int{0, 0, 7000, 0},
			"AAAAA DCT 500600N0070000E DCT CCCCC", "7000", false,
		},
		{
			"none at the route's, the first leg the highest", codes, false,
			[]int{8000, 7000, 7000, 5000},
			"AAAAA/F070 DCT 500600N0070000E DCT CCCCC/F050", "8000", false,
		},
		{
			"down to an altitude", codes, false,
			[]int{6000, 7000, 7000, 4500},
			"AAAAA DCT 500600N0070000E DCT CCCCC", "6000", true,
		},
		{
			"between two flight levels", codes, false,
			[]int{6000, 7050, 7000, 7000},
			"AAAAA DCT 500600N0070000E DCT CCCCC", "6000", true,
		},
		{
			"one without", codes, false,
			[]int{6000, 0, 7000, 7000},
			"AAAAA DCT 500600N0070000E DCT CCCCC", "6000", true,
		},
		{
			"at a point that is left out",
			[]string{"EDDK", "EDDK", "", "CCCCC", "EDDK"},
			false,
			[]int{6000, 7000, 7000, 8000},
			"500600N0070000E DCT CCCCC", "6000", true,
		},
		{
			"IFR, the first leg lower", codes, false,
			[]int{4000, 6000, 6000, 6000},
			"AAAAA DCT 500600N0070000E DCT CCCCC", "6000", true,
		},
		{
			"VFR, a low first leg", codes, true,
			[]int{2500, 6500, 6500, 6500},
			"AAAAA DCT 500600N0070000E DCT CCCCC", "6500", true,
		},
	} {
		p := stepsRoute(t, tc.codes, tc.vfr, tc.levels...)

		q := simbrief(t, &p)
		if q.Get("route") != tc.route || q.Get("fl") != tc.fl {
			t.Errorf("%s: route %q at %s, want %q at %s", tc.name, q.Get("route"), q.Get("fl"),
				tc.route, tc.fl)
		}

		_, left, err := p.SimBriefLink()
		if err != nil || left != (forms.SimBriefLeftOut{Levels: tc.left}) {
			t.Errorf("%s: left out %+v, %v", tc.name, left, err)
		}

		if strings.Contains(p.Route, "/") || strconv.Itoa(p.LevelFt) != tc.fl {
			t.Errorf("%s: VATSIM's route %q at %d ft", tc.name, p.Route, p.LevelFt)
		}
	}
}

// Where the changes of altitude would make SimBrief's URL too long, they are
// left out before the fuel and baggage are.
func TestSimBriefStepsLength(t *testing.T) {
	t.Parallel()

	levels := []int{6000, 7000, 7000}
	seen := []string{}

	for range 200 {
		levels = slices.Insert(levels, 1, 6000+1000*(len(levels)%2))

		p := stepsRoute(t, nil, false, levels...)
		p.BaggageKg = 12

		u, leftOut, err := p.SimBriefLink()
		if err != nil {
			break
		}

		state := ""
		if strings.Contains(u, "%2FF0") {
			state = "steps"
		}

		if strings.Contains(u, "&cargo=") {
			state += " baggage"
		}

		want := forms.SimBriefLeftOut{
			Levels:  !strings.HasPrefix(state, "steps"),
			Weights: !strings.HasSuffix(state, "baggage"),
		}
		if leftOut != want || len(u) > forms.MaxURL ||
			!strings.Contains(u, "&fl=6000&") {
			t.Errorf("%d legs, left out %+v: %s", len(levels), leftOut, u)
		}

		if len(seen) == 0 || seen[len(seen)-1] != state {
			seen = append(seen, state)
		}
	}

	want := []string{"steps baggage", " baggage", ""}
	if !slices.Equal(seen, want) {
		t.Errorf("one after the other: %q", seen)
	}
}

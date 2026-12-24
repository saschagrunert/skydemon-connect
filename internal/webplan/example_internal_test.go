package webplan

import (
	"bytes"
	"encoding/json/v2"
	"math"
	"os"
	"slices"
	"testing"

	"github.com/saschagrunert/skydemon-connect/internal/flightplan"
	"github.com/saschagrunert/skydemon-connect/internal/position"
)

// exampleDir has the page's example, see the package's doc.
const exampleDir = "testdata/example/"

// goldenRoute is a route of testdata/golden.json: its fields' elevations in
// ft, the length of each leg in NM, what the aircraft can use at the start,
// in litres, by registration, and the flights along it.
type goldenRoute struct {
	Name       string             `json:"name"`
	Elevations [2]int             `json:"elevations"`
	NM         []float64          `json:"nm"`
	Usable     map[string]float64 `json:"usable"`
	Flights    []goldenFlight     `json:"flights"`
}

// goldenFlight is a flight of testdata/golden.json by the altitude of each
// leg, a power and an aircraft of testdata/example, with its figures as
// they are shown: see Choice, whose they are, but for those said here.
type goldenFlight struct {
	Levels   []int  `json:"levels"`
	Power    string `json:"power"`
	Aircraft string `json:"aircraft"`

	Minutes int     `json:"minutes"`
	Trip    float64 `json:"trip"`
	Left    float64 `json:"left"`
	LeftMin int     `json:"leftMin"`
	Kt      int     `json:"kt"`
	Top     int     `json:"top"`
	Reached bool    `json:"reached"`
	// ClimbEnd is after how many NM and minutes, null for a climb that
	// goes over into the descent, and Descent how many NM before the end,
	// and after how many minutes.
	ClimbEnd *[2]float64 `json:"climbEnd"`
	Descent  [2]float64  `json:"descent"`
	// Parts are the NM, minutes and litres of each phase, each rounded by
	// itself, to a tenth: they may not add up to the whole.
	Parts map[Phase][3]float64 `json:"parts"`
	// Over is what is over each point, the start among them: the
	// altitude, the minutes and the fuel left.
	Over struct {
		Ft   []int     `json:"ft"`
		Min  []int     `json:"min"`
		Left []float64 `json:"left"`
	} `json:"over"`
}

// goldens are the routes of testdata/golden.json.
func goldens(t *testing.T) []goldenRoute {
	t.Helper()

	b, err := os.ReadFile("testdata/golden.json")
	if err != nil {
		t.Fatal(err)
	}

	var out []goldenRoute

	err = json.Unmarshal(b, &out, json.RejectUnknownMembers(true))
	if err != nil {
		t.Fatal(err)
	}

	return out
}

// The golden figures are whole: a value for each leg and each point, and
// what is left is what was there less what was burned.
func TestGoldens(t *testing.T) {
	t.Parallel()

	for _, r := range goldens(t) {
		for i, f := range r.Flights {
			legs, points := len(r.NM), len(r.NM)+1

			if len(f.Levels) != legs || len(f.Over.Ft) != points ||
				len(f.Over.Min) != points || len(f.Over.Left) != points {
				t.Errorf("%s, flight %d: not a value for each of %d legs", r.Name, i, legs)
			}

			usable, ok := r.Usable[f.Aircraft]
			if !ok || math.Abs(usable-f.Trip-f.Left) > 0.11 || f.Over.Left[legs] != f.Left ||
				f.Over.Min[legs] != f.Minutes {
				t.Errorf("%s, flight %d: %+v, of %v", r.Name, i, f, usable)
			}
		}
	}
}

// exampleRoute is the one route of an example's file.
func exampleRoute(t *testing.T, name string) *flightplan.Route {
	t.Helper()

	b, err := os.ReadFile(exampleDir + name)
	if err != nil {
		t.Fatal(err)
	}

	all, skipped, err := flightplan.ParseRoutes(bytes.NewReader(b), nil)
	if err != nil || len(all) != 1 || len(skipped) != 0 {
		t.Fatalf("%s: %d routes, %v, %v", name, len(all), skipped, err)
	}

	return &all[0]
}

// exampleAircraft is the aircraft of an example's file.
func exampleAircraft(t *testing.T, name string) *flightplan.Aircraft {
	t.Helper()

	b, err := os.ReadFile(exampleDir + name)
	if err != nil {
		t.Fatal(err)
	}

	a, err := flightplan.ParseAircraft(bytes.NewReader(b))
	if err != nil {
		t.Fatalf("%s: %v", name, err)
	}

	return a
}

// The example's routes are those of the golden figures, leg by leg, with
// their altitudes, and planned with the D-EXXX, whole, and its 71 L usable.
func TestExampleRoutes(t *testing.T) {
	t.Parallel()

	byName := map[string]goldenRoute{}
	for _, r := range goldens(t) {
		byName[r.Name] = r
	}

	for _, tc := range []struct {
		file, golden string
		levels       []int
		tracks       []int
	}{
		{
			"EDKB-EDFE.flightplan", "EDKB-EDFE",
			[]int{4500, 4500, 4500, 4500},
			[]int{128, 128, 130, 146},
		},
		{
			"EDKB-EDFE Rhine.flightplan", "EDKB-EDFE via KOBLN",
			[]int{1500, 2500, 2500, 3500, 3500},
			[]int{171, 149, 132, 72, 146},
		},
		{
			"EDKB-EDFE north.flightplan", "EDKB-EDFE via GIESN",
			[]int{3500, 5500, 5500, 4500, 4500},
			[]int{106, 118, 121, 161, 187},
		},
		{
			"EDFE-EDKB.flightplan", "EDFE-EDKB",
			[]int{5500, 5500, 5500, 5500},
			[]int{326, 310, 308, 308},
		},
	} {
		r, want := exampleRoute(t, tc.file), byName[tc.golden]

		if !slices.ContainsFunc(want.Flights, func(f goldenFlight) bool {
			return slices.Equal(f.Levels, tc.levels)
		}) {
			t.Errorf("%s: no golden figures", tc.file)
		}

		if len(r.Points) != len(tc.levels)+1 {
			t.Fatalf("%s: %d points", tc.file, len(r.Points))
		}

		for i, levelFt := range tc.levels {
			from, to := &r.Points[i], &r.Points[i+1]
			m, track := position.RhumbLine(from.Lat, from.Lon, to.Lat, to.Lon)
			nm := m / position.MetersPerNM

			if math.Abs(nm-want.NM[i]) > 0.001 || int(math.Round(track)) != tc.tracks[i] ||
				r.Points[i+1].LevelFt != levelFt {
				t.Errorf("%s, leg %d: %.4f NM, %.1f°, %d ft; want %v NM, %d°, %d ft", tc.file, i+1,
					nm, track, r.Points[i+1].LevelFt, want.NM[i], tc.tracks[i], levelFt)
			}
		}

		if a := r.Profile; a == nil || r.Aircraft.Registration != "D-EXXX" ||
			r.FuelShown != flightplan.FuelShownLitres || a.EmptyKg != 824.6 || a.MaxKg != 1150 {
			t.Errorf("%s: aircraft %+v", tc.file, a)
		}

		if r.Fuel() != 74 || r.CruiseProfile != "65 %" || !r.VFR || r.Departure.IsZero() {
			t.Errorf("%s: fuel %v, %s, VFR %t, %v", tc.file, r.Fuel(), r.CruiseProfile, r.VFR,
				r.Departure)
		}
	}
}

// The example's aircraft are those of the golden figures: what each can use
// of its usual fuel is what they start with.
func TestExampleAircraft(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		file   string
		usable float64
	}{
		{"Cessna 172 (D-EYYY).aircraft", 110},
		// 74 L in each of two tanks: its routes leave one empty.
		{"Diamond DA40D (D-EXXX).aircraft", 142},
	} {
		a := exampleAircraft(t, tc.file)
		usable := -a.FuelUnusable

		for _, l := range a.Defaults {
			if l.Fuel {
				usable += l.Amount
			}
		}

		if usable != tc.usable || len(a.Cruise) != 3 || a.Flown.ClimbFpm == 0 || a.FuelKgPerL == 0 {
			t.Errorf(
				"%s: usable %v, want %v, %d profiles",
				tc.file,
				usable,
				tc.usable,
				len(a.Cruise),
			)
		}
	}
}

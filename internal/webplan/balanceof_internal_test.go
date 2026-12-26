package webplan

import (
	"math"
	"os"
	"path/filepath"
	"reflect"
	"testing"

	"github.com/saschagrunert/skydemon-connect/internal/balance"
	"github.com/saschagrunert/skydemon-connect/internal/balance/balancetest"
	"github.com/saschagrunert/skydemon-connect/internal/flightplan"
	"github.com/saschagrunert/skydemon-connect/internal/simbrief"
)

// testRoutes are the .flightplan files of flightplan's tests and of the
// example.
func testRoutes(t *testing.T) []string {
	t.Helper()

	var out []string

	for _, dir := range []string{exampleDir, "../flightplan/testdata/"} {
		some, err := filepath.Glob(dir + "*.flightplan")
		if err != nil || len(some) == 0 {
			t.Fatalf("%s: %v, %v", dir, some, err)
		}

		out = append(out, some...)
	}

	return out
}

// The EFB app is told the balance the page has of the same file, of every
// route there is a file of, between the same elevations.
func TestBalanceOf(t *testing.T) {
	t.Parallel()

	known := 0

	for _, path := range testRoutes(t) {
		p := openedPlanner(t, opening{Name: exampleDA40}, opening{Name: exampleC172})

		data, err := os.ReadFile(path)
		if err != nil {
			t.Fatal(err)
		}

		_, err = p.openData(filepath.Base(path), data)
		if err != nil {
			t.Fatalf("%s: %v", path, err)
		}

		for n, f := range p.flights {
			for _, r := range f.Routes {
				page := planOf(t, p, n, Picks{Route: r.Head.ID}).Balance
				from, dest := elevations(f)

				if toldLike(t, path, r.Route, from, dest, page) {
					known++
				}
			}
		}
	}

	if known == 0 {
		t.Error("no route with a balance")
	}
}

// toldLike checks the balance told of r, of the file at path, by the page's,
// and is whether there is one.
func toldLike(
	t *testing.T, path string, r *flightplan.Route, from, dest int, page *Balance,
) bool {
	t.Helper()

	alone := aloneIn(r, nil, from, dest)
	if alone == nil {
		if page != nil {
			t.Errorf("%s: none, but %s", path, balancetest.Said(page))
		}

		return false
	}

	if !reflect.DeepEqual(alone.Balance, page) {
		t.Errorf("%s: %s, want %s", path, balancetest.Said(alone.Balance), balancetest.Said(page))
	}

	got := BalanceOf(r, nil, from, dest).Balance
	if got == nil {
		return false
	}

	if got.State != page.State || got.Takeoff.Point != *page.Takeoff {
		t.Errorf("%s: %+v, want %s", path, got, balancetest.Said(page))
	}

	return true
}

// A SimBrief plan says who has a place in the route made of it, as for the
// page.
func TestBalanceOfSimBrief(t *testing.T) {
	t.Parallel()

	many := []string{
		`"pax_count": "1"`, `"pax_count": "5"`, `"payload": "90"`, `"payload": "410"`,
	}

	for _, tc := range []struct {
		name  string
		with  []string
		plan  bool
		shown bool
		want  string
	}{
		{"as planned", nil, true, true, ""},
		{
			"too many", many, true, false,
			"Balance not checked: SimBrief doesn't say where people and baggage are.",
		},
		// The route alone doesn't say that they sit on each other.
		{"too many, unsaid", many, false, true, ""},
	} {
		p := openedPlanner(t, opening{Name: exampleDA40})
		openAnswer(t, p, tc.with...)

		r := p.flights[0].Routes[0]

		var plan *simbrief.Plan
		if tc.plan {
			plan = r.File.SimBrief
		}

		got := BalanceOf(r.Route, plan, 0, 0)
		if (got.Balance != nil) != tc.shown || got.Missing != tc.want {
			t.Errorf("%s: %+v, %q", tc.name, got.Balance, got.Missing)
		}
	}
}

// Nothing is told of a route whose fuel or people the EFB app doesn't load,
// nor of one without an aircraft that flies.
func TestBalanceOfNothing(t *testing.T) {
	t.Parallel()

	none := balance.Answer{}
	open := func() *planned {
		p := openedPlanner(t, opening{Name: exampleFile})

		return p.flights[0].Routes[0]
	}

	if got := BalanceOf(open().Route, nil, 0, 0); got.Balance == nil {
		t.Fatalf("nothing of the example: %+v", got)
	}

	for name, change := range map[string]func(r *planned){
		"no fuel": func(r *planned) {
			for i := range r.Route.Loads {
				if r.Route.Loads[i].Fuel {
					r.Route.Loads[i].Amount = 0
				}
			}
		},
		"nobody": func(r *planned) {
			for i := range r.Route.Loads {
				if !r.Route.Loads[i].Fuel {
					r.Route.Loads[i].Amount = 0
				}
			}
		},
		"no aircraft": func(r *planned) { r.Route.Plane = nil },
		"no cruise":   func(r *planned) { r.Route.Plane.Cruise = nil },
		"no leg":      func(r *planned) { r.Route.Points = r.Route.Points[:1] },
	} {
		r := open()
		change(r)

		if got := BalanceOf(r.Route, nil, 0, 0); *got != none {
			t.Errorf("%s: %+v", name, got)
		}
	}
}

// The elevations count, and any number is one.
func TestBalanceOfElevations(t *testing.T) {
	t.Parallel()

	r := openedPlanner(t, opening{Name: exampleFile}).flights[0].Routes[0]
	burned := func(from, dest int) int {
		b := BalanceOf(r.Route, nil, from, dest).Balance

		return b.Takeoff.Kg - b.Landing.Kg
	}

	if low, high := burned(0, 0), burned(4000, 4000); high >= low {
		t.Errorf("%d kg burned from 4000 ft, %d kg from 0 ft", high, low)
	}

	for _, ft := range []int{math.MinInt, math.MaxInt} {
		if burned(ft, ft) <= 0 {
			t.Errorf("nothing burned from %d ft", ft)
		}
	}
}

// A limit passed as the flight ends is passed at the landing: here a step in
// the envelope, less than a minute of fuel above the mass there and what
// still counts as on its edge.
func TestBalanceOfLanding(t *testing.T) {
	t.Parallel()

	r := openedPlanner(t, opening{Name: exampleFile}).flights[0].Routes[0]
	f := aloneIn(r.Route, nil, 0, 0).balanced()
	step := f.TakeoffKg - f.BurnedKg + 0.55

	r.Route.Plane.Limits = []flightplan.Limit{
		{ArmMM: 2500, Kg: 780},
		{ArmMM: 2500, Kg: step},
		{ArmMM: 2300, Kg: step},
		{ArmMM: 2300, Kg: 1150},
		{ArmMM: 2550, Kg: 1150},
		{ArmMM: 2550, Kg: 780},
	}

	got := BalanceOf(r.Route, nil, 0, 0).Balance
	if got.State != balance.Outside || got.Where != "At landing" {
		t.Errorf("%s: %s, %s", got.State, got.Where, got.Says)
	}
}

// The fuel left is told in the unit the pilot sees it in, as on the page.
func TestBalanceOfUnit(t *testing.T) {
	t.Parallel()

	for unit, want := range map[string]string{
		"Litres":          "With less than 32 L usable left",
		"USGallons":       "With less than 9 gal usable left",
		"ImperialGallons": "With less than 7 imp gal usable left",
	} {
		r := openedPlanner(t, opening{Name: exampleFile, With: []string{
			`FuelMeasurementVolumeType="Litres"`, `FuelMeasurementVolumeType="` + unit + `"`,
			`Envelope="2400.00,780.000000,2400.00,980.000000,2460.00,1150.000000,` +
				`2550.00,1150.000000,2550.00,780.000000"`,
			`Envelope="2441,780,2441,1150,2550,1150,2550,780"`,
		}}).flights[0].Routes[0]

		got := BalanceOf(r.Route, nil, 0, 0).Balance
		if got.State != balance.Later || got.Where != want {
			t.Errorf("%s: %s: %s, want %s", unit, got.State, got.Where, want)
		}
	}
}

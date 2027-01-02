package webplan

import (
	"math"
	"path"
	"strings"
	"testing"

	"github.com/saschagrunert/skydemon-connect/internal/balance"
	"github.com/saschagrunert/skydemon-connect/internal/flightplan"
)

const (
	lbKg = 0.45359237
	galL = 3.785411784
	inMM = 25.4
)

// handbook is what one says of a ready-made aircraft, looked up by hand, apart
// from its file.
type handbook struct {
	typ string
	// by is whose takeoff and landing distances count.
	by string
	// maxKg, and usableL of all tanks.
	maxKg, usableL float64
	// forwardMM and aftMM are the limits at the maximum weight.
	forwardMM, aftMM float64
	ceilingFt        int
	glideKt, ratio   float64
	cruise           []handbookCruise
	// climbMin is the time of a climb from sea level to climbFt.
	climbFt, climbMin float64
}

// handbookCruise is a cell of its cruise table, litres an hour.
type handbookCruise struct {
	power  string
	ft     int
	kt, lh float64
}

// handbooks are those of the ready-made aircraft, by name.
//
//nolint:dupl // two handbooks say as much
func handbooks() map[string]handbook {
	return map[string]handbook{
		// Figures 2-4, 3-1, 4-3, 5-7, 5-8 and 6-7 of 172SPHBUS-00.
		"Cessna 172S": {
			"C172", "Cessna 172S", 2550 * lbKg, 53 * galL, 41 * inMM, 47.3 * inMM, 14000,
			68, 9.1,
			[]handbookCruise{
				{"75 %", 0, 114, 10.2 * galL},
				{"75 %", 8000, 124, 10.2 * galL},
				{"65 %", 4000, 112, 9 * galL},
				{"55 %", 8000, 107, 7.9 * galL},
				{"75 %", 12000, 119, 8.9 * galL},
			},
			12000, 28,
		},
		// Of 182TPHBUS-03.
		"Cessna 182T": {
			"C182", "Cessna 182T", 3100 * lbKg, 87 * galL, 40.9 * inMM, 46 * inMM, 18100,
			76, 8.8,
			[]handbookCruise{
				{"75 %", 4000, 138, 13 * galL},
				{"75 %", 8000, 142, 12.9 * galL},
				{"65 %", 6000, 131, 11.5 * galL},
				{"55 %", 10000, 124, 10.1 * galL},
				{"75 %", 14000, 125, 9.8 * galL},
			},
			10000, 19,
		},
		// Of DA202-D, its climb by the chart.
		"Diamond DA20-A1": {
			"DV20", "DA20-A1", 730, 74, 250, 390, 13120, 72, 14,
			[]handbookCruise{
				{"75 %", 8000, 114, 16.6}, {"65 %", 10000, 110, 14.5}, {"55 %", 0, 81.5, 12.3},
			},
			2000, 3.2,
		},
		// Of 6.01.05, its climb by the chart.
		"Diamond DA40 D": {
			"DA40", "DA40 D", 1150, 28 * galL, 2460, 2590, 16400, 73, 8.8,
			[]handbookCruise{
				{"80 %", 10000, 132, 21.4}, {"70 %", 16000, 132, 18.2}, {"60 %", 0, 106, 15},
			},
			4000, 7.9,
		},
		// Of 6.01.01-E, its climb by the chart.
		"Diamond DA40-180": {
			"DA40", "DA40-180", 1200, 40 * galL, 2480, 2590, 14000, 76, 8.8,
			[]handbookCruise{
				{"75 %", 5000, 136, 9.5 * galL},
				{"65 %", 8000, 131, 8.5 * galL},
				{"55 %", 6000, 118, 7.5 * galL},
			},
			4000, 5.8,
		},
		// Of 36-590003-3, its climb by the worked example.
		"Beechcraft A36TC": {
			"BE36", "A36TC", 3650 * lbKg, 74 * galL, 81 * inMM, 87.7 * inMM, 25000, 110, 10.3,
			[]handbookCruise{
				{"31 in 2400", 10000, 180, 18.1 * galL},
				{"28 in 2300", 0, 150, 14.4 * galL},
				{"24 in 2300", 20000, 168, 12.5 * galL},
			},
			11500, 13.5,
		},
	}
}

// readyNames are those of the files.
func readyNames(t *testing.T) []string {
	t.Helper()

	files, err := readyFiles.ReadDir("ready")
	if err != nil {
		t.Fatal(err)
	}

	names := make([]string, 0, len(files))
	for _, f := range files {
		names = append(names, strings.TrimSuffix(f.Name(), path.Ext(f.Name())))
	}

	return names
}

// Each ready-made aircraft is as its handbook has it, and named as its file is.
func TestReadyByHandbook(t *testing.T) {
	t.Parallel()

	books := handbooks()

	for _, name := range readyNames(t) {
		book, ok := books[name]

		c, err := readyCraft(name + " " + readyOnly)
		if err != nil || !ok {
			t.Errorf("%s: %v", name, err)

			continue
		}

		a := c.Plane
		if c.Head.Name != name+" "+readyOnly || c.Head.Registration != "" ||
			!c.Head.SimulatorOnly || !c.Head.Flies || a.Type != book.typ ||
			a.Flown.CeilingFt != book.ceilingFt || a.GlideKIAS != book.glideKt ||
			a.GlideRatio != book.ratio || a.Lateral {
			t.Errorf("%s: %+v, %+v", name, c.Head, a)
		}

		usable := 0.0

		for i, load := range a.Defaults {
			if load.Fuel {
				usable += a.Capacities[i]
			}
		}

		isNear(t, name+"'s maximum", a.MaxKg, book.maxKg, 0.1)
		isNear(t, name+"'s usable fuel", usable-a.FuelUnusable, book.usableL, 0.1)

		at := atMaximum(a)
		isNear(t, name+"'s forward limit", at[0], book.forwardMM, 0.1)
		isNear(t, name+"'s aft limit", at[1], book.aftMM, 0.1)

		for _, want := range book.cruise {
			got, ok := cruiseOf(a, want.power).CruiseAt(want.ft)
			if !ok || cruiseOf(a, want.power).Name != want.power {
				t.Errorf("%s has no %s", name, want.power)
			}

			// The handbooks' own tables and figures differ by as much.
			isNear(t, name+" at "+want.power, got.Kt, want.kt, 1.01)
			isNear(t, name+"'s burn at "+want.power, got.Burn, want.lh, 0.4)
		}

		// The rate falls evenly, see doc.go.
		climb := a.Flown
		slope := (climb.ClimbFpm - climb.ClimbFpmCeiling) / float64(book.ceilingFt)
		took := math.Log(climb.ClimbFpm/(climb.ClimbFpm-slope*book.climbFt)) / slope
		isNear(t, name+"'s climb", took, book.climbMin, 0.5)
	}

	if len(books) != len(readyNames(t)) {
		t.Errorf("%d handbooks of %q", len(books), readyNames(t))
	}
}

func isNear(t *testing.T, what string, got, want, within float64) {
	t.Helper()

	if math.Abs(got-want) > within {
		t.Errorf("%s: %.2f, not %.2f", what, got, want)
	}
}

// atMaximum are the least and the most arm of a's limits at its maximum weight.
func atMaximum(a *flightplan.Aircraft) [2]float64 {
	out := [2]float64{math.Inf(1), math.Inf(-1)}

	for _, l := range a.Limits {
		if math.Abs(l.Kg-a.MaxKg) < 1 {
			out[0], out[1] = min(out[0], l.ArmMM), max(out[1], l.ArmMM)
		}
	}

	return out
}

// A route as text is a flight in each: with full tanks within its limits from
// the takeoff until they are empty, with its handbook's runways, and for the
// simulator only, as the name of each file made of it says.
func TestReadyFlies(t *testing.T) {
	t.Parallel()

	for name, book := range handbooks() {
		p := openedPlanner(t, opening{Name: exampleFile})
		p.files = nil
		p.regroup()

		made, data, err := p.paste(PasteArg{
			Text: "EDKB EDFE", Aircraft: "", Ready: name + " " + readyOnly,
		})
		if err != nil {
			t.Fatal(name, err)
		}

		f := testOpen(t, p, made.Name, data)
		flight := p.flights[0].Head
		plan := planOf(t, p, 0, Picks{})

		if made.Name != "EDKB-EDFE direct (sim only).flightplan" || flight.Title != "EDKB-EDFE" ||
			!flight.Known || !flight.SimulatorOnly || !f.Head.SimulatorOnly ||
			f.Craft.Head.Name != name+" "+readyOnly {
			t.Errorf("%s: %+v, %+v", name, made, flight)
		}

		if plan.Balance == nil || plan.Balance.State != balance.Inside || plan.Flown.Limit != nil ||
			!strings.Contains(plan.Known.By, "the "+book.by+"'s handbook") ||
			plan.Known.Book.TakeoffM == 0 || plan.Known.Book.LandingM == 0 && name != "Cessna 182T" {
			t.Errorf("%s: %+v, %+v, %+v", name, plan.Balance, plan.Known, plan.Flown.Limit)
		}

		note := ""

		for _, n := range plan.Notes {
			if n.Code == NoteFuel {
				note = n.Text
			}
		}

		if !strings.HasPrefix(note, "Counted with full tanks, ") {
			t.Errorf("%s: %q", name, note)
		}

		readyHandover(t, p, flight.ID)
	}
}

// readyHandover checks the names of what is made of a flight in a ready-made
// aircraft, and that SimBrief and Navigraph Charts take it.
func readyHandover(t *testing.T, p *Planner, flight string) {
	t.Helper()

	got, _, err := p.skydemon(FlightArg{Flight: flight, Picks: Picks{Altitude: "6500"}})
	if err != nil || got.Name != "EDKB-EDFE direct 6,500 ft (sim only).flightplan" ||
		!got.SimulatorOnly {
		t.Errorf("%+v, %v", got, err)
	}

	link, err := p.simbriefLink(SimBriefLinkArg{Flight: flight, Now: 1_800_000_000_000})
	if err != nil || !strings.Contains(link.URL, "&type="+p.files[0].Craft.Plane.Type+"&") {
		t.Errorf("%+v, %v", link, err)
	}

	charts, err := p.chartsRoute(GroundArg{Flight: flight})
	if err != nil || !strings.Contains(charts.URL, "route=EDKB%20DCT%20EDFE") {
		t.Errorf("%+v, %v", charts, err)
	}

	back := (&pick{Route: p.flights[0].Routes[0], Flight: p.flights[0]}).backName()
	if back != "EDFE-EDKB direct (sim only).flightplan" &&
		back != "EDFE-EDKB back (sim only).flightplan" {
		t.Errorf("%q", back)
	}
}

// No other name is one of them, e.g. one of a path.
func TestReadyUnknown(t *testing.T) {
	t.Parallel()

	p := quickPlanner(t)

	for _, name := range []string{
		"Cessna 172S", "Cessna 152 (sim only)", "../ready/Cessna 172S (sim only)", " (sim only)",
	} {
		_, _, err := p.paste(PasteArg{Text: "EDKB EDFE", Aircraft: "", Ready: name})
		if got := problemOf(err); err == nil || got.Code != ProblemBadCall {
			t.Errorf("%q: %v", name, err)
		}
	}
}

// What a file's name says of the simulator is SimBrief's only where the route
// is, or where nothing is ready-made.
func TestSimMark(t *testing.T) {
	t.Parallel()

	ready, err := readyCraft("Cessna 172S " + readyOnly)
	if err != nil {
		t.Fatal(err)
	}

	starter := &craft{
		Head:  Aircraft{SimulatorOnly: true},
		Plane: &flightplan.Aircraft{},
	}
	starter.Plane.Name = "DA40 " + simOnly

	for _, tc := range []struct {
		file  string
		craft *craft
		want  string
	}{
		{"A-B.flightplan", nil, ""},
		{"A-B.flightplan", ready, readyOnly},
		{"A-B.flightplan", starter, simOnly},
		{"A-B (sim only).flightplan", nil, readyOnly},
		{"A-B (SimBrief, sim only).flightplan", ready, simOnly},
	} {
		r := &planned{File: &opened{Head: OpenFile{Name: tc.file}}, Craft: tc.craft}
		if got := r.simMark(); got != tc.want {
			t.Errorf("%s: %q, not %q", tc.file, got, tc.want)
		}
	}

	if got := withoutSimOnly("A-B (sim only) 5,500 ft"); got != "A-B 5,500 ft" {
		t.Errorf("%q", got)
	}
}

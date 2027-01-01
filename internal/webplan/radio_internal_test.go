package webplan

import (
	"fmt"
	"strings"
	"testing"
)

// radioPlan is the plan of the example, EDKB to EDFE by ECHO, SGB and NOVEM
// with 7, 24, 37 and 6 NM between them, with these sectors of a FIS: each a name,
// its limits in feet and the latitudes it is between.
func radioPlan(tb testing.TB, p *Planner, picks Picks, sectors ...string) *Plan {
	tb.Helper()

	p.places = radioPlaces(tb, 49.97192, sectors...)

	return planOf(tb, p, 0, picks)
}

// radioPlaces are EDKB, EDFE at that latitude, and the sectors, see radioPlan.
func radioPlaces(tb testing.TB, edfe float64, sectors ...string) *places {
	tb.Helper()

	var file strings.Builder

	fmt.Fprintf(&file, "airports\t2026-06-20\n"+
		"A\tEDFE\tFrankfurt-Egelsbach\t%.5f\t8.63034\t384\t\tDE\tA131.330 G121.805 G121.905 I118.405\n"+
		"A\tEDKB\tBonn-Hangelar\t50.76876\t7.16393\t197\t\t\tW118.025 G121.700 R129.475\n", edfe)

	for _, sector := range sectors {
		var (
			name         string
			lower, upper int
			south, north float64
		)

		_, err := fmt.Sscan(sector, &name, &lower, &upper, &south, &north)
		if err != nil {
			tb.Fatal(err)
		}

		fmt.Fprintf(&file, "S\t%s\t12%d.000\t%d\t%d\t%v 6,%v 6,%v 10,%v 10\n",
			name, len(name), lower, upper, south, north, north, south)
	}

	read, err := readPlaces([]byte(file.String()))
	if err != nil {
		tb.Fatal(err)
	}

	return read
}

// fisText is whom to call on the legs, by the point each goes to, e.g. "1: Aa,
// 3: none 12".
func fisText(plan *Plan) string {
	var out []string

	for i := range plan.Points {
		if plan.Points[i].Leg == nil {
			continue
		}

		for _, one := range plan.Points[i].Leg.FIS {
			text := fmt.Sprintf("%d: %s", i, one.Name)
			if one.Name == "" {
				text += "none"
			}

			if one.After > 0 {
				text += fmt.Sprintf(" %d", one.After)
			}

			out = append(out, text)
		}
	}

	return strings.Join(out, ", ")
}

// The FIS to call stands where another one begins, by where the flight is and
// how high.
func TestPlanFIS(t *testing.T) {
	t.Parallel()

	for name, tc := range map[string]struct {
		sectors []string
		want    string
	}{
		"none known":      {nil, ""},
		"none of these":   {[]string{"North 0 10000 52 53"}, ""},
		"one":             {[]string{"All 0 10000 49 52"}, "1: All"},
		"on a leg":        {[]string{"North 0 10000 50.3 52", "South 0 10000 49 50.3"}, "1: North, 3: South 14"},
		"two sectors":     {[]string{"Same 0 10000 50.3 52", "Same 0 10000 49 50.3"}, "1: Same"},
		"the smaller":     {[]string{"All 0 10000 49 52", "In 0 10000 50.2 50.45"}, "1: All, 3: In, 3: All 23"},
		"too short":       {[]string{"All 0 10000 49 52", "In 0 10000 50.3 50.32"}, "1: All"},
		"too short first": {[]string{"Most 0 10000 49 50.75", "In 0 10000 50.75 52"}, "1: Most"},
		"above it":        {[]string{"Low 0 4000 49 52", "High 4000 10000 49 52"}, "1: High"},
		"none further on": {[]string{"North 0 10000 50.3 52"}, "1: North, 3: none 14"},
		"none for a bit":  {[]string{"North 0 10000 50.3 52", "South 0 10000 49 50.25"}, "1: North, 3: South 19"},
		"none at first":   {[]string{"South 0 10000 49 50.3"}, "1: none, 3: South 14"},
	} {
		got := fisText(radioPlan(t, examplePlanner(t), Picks{}, tc.sectors...))
		if got != tc.want {
			t.Errorf("%s: %q, want %q", name, got, tc.want)
		}
	}

	// At another altitude.
	got := fisText(radioPlan(t, examplePlanner(t), Picks{Altitude: "2500"},
		"Low 0 4000 49 52", "High 4000 10000 49 52"))
	if got != "1: Low" {
		t.Errorf("at 2,500 ft: %q", got)
	}

	// An IFR flight is told whom to call.
	p := examplePlanner(t)
	p.flights[0].Routes[0].Head.Rules = RulesIFR

	if got := fisText(radioPlan(t, p, Picks{}, "All 0 10000 49 52")); got != "" {
		t.Errorf("IFR: %q", got)
	}
}

// In a hole of a sector another one answers, or none.
func TestSectorHole(t *testing.T) {
	t.Parallel()

	one, ok := sectorOf("S\tProbe\t123.450\t1000\t5000\t50 7,51 7,51 8,50 8;" +
		"50.4 7.4,50.6 7.4,50.6 7.6,50.4 7.6")
	if !ok || !one.has(50.2, 7.5, 1000) || one.has(50.5, 7.5, 3000) || one.has(50.2, 7.5, 900) ||
		one.has(50.2, 7.5, 5100) || one.has(51.1, 7.5, 3000) {
		t.Errorf("%+v", one)
	}
}

// The airfields' frequencies stand in the order they are of use in.
func TestPlanRadio(t *testing.T) {
	t.Parallel()

	points := radioPlan(t, examplePlanner(t), Picks{}).Points

	for i, want := range []string{
		"[{Weather [118.025]} {Ground [121.700]} {Radio [129.475]}]", "[]", "[]", "[]",
		"[{ATIS [131.330]} {Information [118.405]} {Ground [121.805 121.905]}]",
	} {
		if got := fmt.Sprint(points[i].Radio); got != want {
			t.Errorf("point %d: %s, want %s", i, got, want)
		}
	}

	// A mile off it is the next one of a strip that isn't known.
	p := examplePlanner(t)
	p.places = radioPlaces(t, 49.955)

	points = planOf(t, p, 0, Picks{}).Points
	if last := points[len(points)-1]; last.ID != "EDFE" || len(last.Radio) != 0 {
		t.Errorf("a mile off: %+v", last)
	}
}

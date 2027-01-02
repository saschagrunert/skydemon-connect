package webplan

import (
	"fmt"
	"strings"
	"testing"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/flightplan"
)

// The facts of an airfield for an aircraft by day and in the dark: made up, as
// openAIP's data isn't in here.
func TestFacts(t *testing.T) {
	t.Parallel()

	day := time.Date(2027, 7, 1, 12, 0, 0, 0, time.UTC)
	dark := time.Date(2027, 7, 1, 22, 0, 0, 0, time.UTC)

	for _, tc := range []struct {
		facts, hours, page string
		burns              flightplan.FuelKind
		at                 *time.Time
		want               string
	}{
		{"", "", "", "", &day, "none"},
		{"X1 Y", "", "", "", &day, "none"},
		{"", "", "", "", &dark, "unlit"},
		{"", "", "", "", nil, "none"},
		{"L", "", "", "", &dark, "none"},
		{"L S", "", "", "", &dark, "lit skydive"},
		{"P S W", "", "", "", nil, "ppr skydive winch"},
		// Its hours say when.
		{"P", "- * 0800/1600;?", "", "", &day, "open"},
		{"P", "- * 0800/1600;?", "", "", nil, "hours"},
		// Hours that can't be read are none.
		{"P", "- 0800/1600", "", "", &day, "ppr"},
		{"", "", "C0FFEE", "", &day, "https://aip.dfs.de/BasicVFR/pages/C0FFEE.html"},
		{"F136", "", "", flightplan.FuelAvgas, &day, "Avgas of [Avgas UL91 Jet A-1]"},
		{"F136", "", "", flightplan.FuelMogas, &day, "Avgas of [Avgas UL91 Jet A-1]"},
		{"F06", "", "", flightplan.FuelMogas, &day, "UL91 of [UL91 Super Plus]"},
		{"F06", "", "", flightplan.FuelAvgas, &day, "no avgas of [UL91 Super Plus]"},
		{"F23", "", "", flightplan.FuelJet, &day, "Jet A of [Jet A Jet A-1]"},
		{"F35", "", "", flightplan.FuelDiesel, &day, "Jet A-1 of [Jet A-1 Diesel]"},
		{"F1", "", "", flightplan.FuelDiesel, &day, "no diesel of [Avgas]"},
		{"F1", "", "", "", &day, "no  of [Avgas]"},
		{"F9", "", "", flightplan.FuelAvgas, &day, "none"},
		{"R08 R26L", "", "", "", nil, "[08 26L]"},
	} {
		field := Airfield{Runways: "08 800", Known: &place{
			Lat: 50, Lon: 8, Facts: tc.facts, Hours: tc.hours, Page: tc.page,
		}}
		plane := &craft{Plane: &flightplan.Aircraft{Fuel: tc.burns}}

		if got := shownFacts(field.factsAt(plane, tc.at, day)); got != tc.want {
			t.Errorf("%q %q %q: %q, want %q", tc.facts, tc.hours, tc.page, got, tc.want)
		}
	}

	// Without a runway, e.g. a heliport, nobody knows of lights.
	if got := (&Airfield{Known: &place{Lat: 50, Lon: 8}}).factsAt(nil, &dark, day); got != nil {
		t.Errorf("without a runway: %+v", got)
	}

	// Of an aircraft that isn't known, and a place that isn't.
	known := Airfield{Known: &place{Facts: "F1"}}
	if got := shownFacts(known.factsAt(nil, &day, day)); got != "no  of [Avgas]" {
		t.Errorf("without an aircraft: %q", got)
	}

	if got := (&Airfield{}).factsAt(nil, &day, day); got != nil {
		t.Errorf("nowhere: %+v", got)
	}
}

// shownFacts are f in short, "none" for nil.
func shownFacts(f *FieldFacts) string {
	if f == nil {
		return "none"
	}

	var out []string

	for _, one := range []struct {
		is   bool
		text string
	}{
		{f.Unlit, "unlit"},
		{f.Lit, "lit"},
		{f.PPR, "ppr"},
		{f.Skydive, "skydive"},
		{f.Winch, "winch"},
		{f.Page != "", f.Page},
	} {
		if one.is {
			out = append(out, one.text)
		}
	}

	if f.Hours != nil {
		out = append(out, string(f.Hours.State))
		if f.Hours.State == "" {
			out = []string{"hours"}
		}
	}

	if f.Fuel != nil {
		of := f.Fuel.For
		if of == "" {
			of = "no " + string(f.Burns)
		}

		out = append(out, fmt.Sprintf("%s of %v", of, f.Fuel.All))
	}

	if len(f.Right) > 0 {
		out = append(out, fmt.Sprint(f.Right))
	}

	return strings.Join(out, " ")
}

// A plan has the facts of its airfields, each when the flight is there, and of
// those nearby, and what is declared of a runway is all there is of it.
func TestPlanFacts(t *testing.T) {
	t.Parallel()

	places := strings.NewReplacer(
		"\t384\t08 1400 asphalt\nA\tBESIDE",
		"\t384\t08 1400 asphalt\tDE\t\tP N08:900 N26:950 T26:10\t- * 0000/2400\nA\tBESIDE",
		"\t197\t11 800 asphalt\n",
		"\t197\t11 800 asphalt\tDE\t\tT11:700 T29:700\t- * 0000/0001\tC0FFEE\n",
		"FIRST\tFirst\t50.272\t8.630\t384\t08 1500 asphalt\n",
		"FIRST\tFirst\t50.272\t8.630\t384\t08 1500 asphalt\t\t\tF3 N08:800 N26:800\n",
		"SECOND\tBoth Airport / Air Base\t50.372\t8.630\t384\t08 2500 asphalt\n",
		"SECOND\tBoth Airport / Air Base\t50.372\t8.630\t384\t08 2500 asphalt\t\t\tF3\n",
	).Replace(aroundEDFE)
	plan := nearbyPlan(t, places)

	from, dest := &plan.Fields[0], &plan.Fields[1]
	if from.Facts == nil || from.Facts.Hours == nil || !from.Facts.Hours.Look ||
		from.Facts.Hours.Words != "Closed from 00:01Z" || from.Facts.Page == "" {
		t.Errorf("departure: %+v", from.Facts)
	}

	// Also in still air the flight has a time, by its route.
	if dest.Facts == nil || dest.Facts.Hours.State != HoursOpen || dest.Facts.PPR ||
		dest.Facts.Hours.At == nil || *dest.Facts.Hours.At <= *from.Facts.Hours.At {
		t.Errorf("destination: %+v", dest.Facts)
	}

	if got := from.Sums.Ends[0]; got.AvailableM != 700 || got.LengthM != 800 {
		t.Errorf("takeoff: %+v", got)
	}

	for _, end := range dest.Sums.Ends {
		if want := map[string]int{"08": 900, "26": 950}[end.Name]; end.AvailableM != want {
			t.Errorf("landing on %s: %d, want %d", end.Name, end.AvailableM, want)
		}
	}

	// One with less declared is a tight one, and so only where others lack.
	if got := codesOf(plan.Nearby); got != "SECOND THIRD FOURTH" {
		t.Errorf("nearby %s", got)
	}

	if one := plan.Nearby[0].Facts; one == nil || one.Fuel == nil || plan.Nearby[1].Facts != nil {
		t.Errorf("facts of SECOND: %+v", one)
	}
}

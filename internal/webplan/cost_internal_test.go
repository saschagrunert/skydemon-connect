package webplan

import (
	"fmt"
	"strings"
	"testing"
)

// costText is a cost as a test shows it, "-" for none.
func costText(cost *float64) string {
	if cost == nil {
		return "-"
	}

	return fmt.Sprint(*cost)
}

// costsOf are those of p's first flight: as planned, each altitude, each
// aircraft, and its trip.
func costsOf(t *testing.T, p *Planner) string {
	t.Helper()

	out := []string{costText(planOf(t, p, 0, Picks{}).Flown.Cost)}

	for _, question := range []Question{QuestionAltitude, QuestionAircraft} {
		texts := make([]string, 0, 1)

		rows := rowsFor(t, p, 0, question, Picks{})
		for i := range rows {
			texts = append(texts, costText(rows[i].Cost))
		}

		out = append(out, strings.Join(texts, " "))
	}

	trip, err := p.trip(TripArg{Trip: p.trips[0].Head.ID})
	if err != nil {
		t.Fatal(err)
	}

	return strings.Join(append(out, costText(trip.Cost)), ", ")
}

// rate is what mine takes for a rate of the example's DA40 and the prices.
func rate(hourly float64, withFuel bool, prices string) string {
	return fmt.Sprintf(`{"distances":[],"runways":[],"rates":[{"name":"Diamond DA40D",`+
		`"registration":"d-exxx","hourly":%v,"withFuel":%t}],"prices":[%s]}`,
		hourly, withFuel, prices)
}

// A flight costs its aircraft's rate for the time shown, and without the fuel
// in that what it burns and taxies away, by the price of its own kind.
func TestCost(t *testing.T) {
	t.Parallel()

	p := examplePlanner(t)

	// 41 to 43 min at 240 an hour, and 42 at 195.
	const skydemon = "164, 164 164 164 168 168 172, 164 136.5, 332"

	if got := costsOf(t, p); got != skydemon {
		t.Error(got)
	}

	for _, tc := range []struct{ name, mine, want string }{
		{
			"the pilot's own", rate(300, true, ""),
			"205, 205 205 205 210 210 215, 205 136.5, 415",
		},
		// 41 min at 120 an hour are 82, and 21.1 L with 8 of them to taxi at 2
		// each 42.2.
		{
			"without fuel", rate(120, false, `{"fuel":"diesel","price":2,"per":"L"}`),
			"124.2, 122.4 123.2 124.2 127.2 128.4 131.6, 124.2 136.5, 251.2",
		},
		{
			"by the gallon", rate(120, false, `{"fuel":"diesel","price":7.570823568,"per":"USG"}`),
			"124.2, 122.4 123.2 124.2 127.2 128.4 131.6, 124.2 136.5, 251.2",
		},
		{
			"without a price", rate(120, false, `{"fuel":"avgas","price":2,"per":"L"}`),
			"-, - - - - - -, - 136.5, -",
		},
		{"SkyDemon's again", `{}`, skydemon},
	} {
		takeMine(t, p, tc.mine)

		if got := costsOf(t, p); got != tc.want {
			t.Errorf("%s: %s", tc.name, got)
		}
	}
}

// Fuel measured by mass is paid by what it fills: 21.1 kg of diesel at 0.84 kg
// a litre.
func TestCostByMass(t *testing.T) {
	t.Parallel()

	p := openedPlanner(t, opening{Name: exampleFile, With: []string{
		`FuelMeasurementType="Volume"`, `FuelMeasurementType="Mass"`,
	}})
	takeMine(t, p, rate(120, false, `{"fuel":"diesel","price":2,"per":"L"}`))

	// 82 for 41 min, and 50.24 for the fuel.
	if got := costText(planOf(t, p, 0, Picks{}).Flown.Cost); got != "132.24" {
		t.Error(got)
	}
}

// An aircraft SkyDemon has no rate of costs nothing known, and the plan is
// compared with what it costs itself.
func TestCostNone(t *testing.T) {
	t.Parallel()

	const own = `HourlyCost="240"`

	p := openedPlanner(t,
		opening{Name: exampleFile, With: []string{own, `HourlyCost="0"`}},
		opening{Name: exampleBack, With: []string{own, `HourlyCost="0"`}},
		opening{Name: exampleC172})

	if got := costsOf(t, p); got != "-, - - - - - -, - 136.5, -" {
		t.Error(got)
	}

	other := craftNamed(t, p, "D-EYYY").Head.ID

	plan := planOf(t, p, 0, Picks{Aircraft: other})
	if costText(plan.Flown.Cost) != "136.5" || plan.Planned.Cost != nil {
		t.Errorf("%v, planned %+v", *plan.Flown.Cost, plan.Planned)
	}

	want := Rate{
		Hourly: 195, WithFuel: true, SkyDemon: 195, SkyDemonWithFuel: true, Fuel: "avgas", Per: "L",
	}
	if *plan.Rate != want {
		t.Errorf("%+v", *plan.Rate)
	}

	page, err := p.aircraft(&AircraftPageArg{Aircraft: other})
	if err != nil || *page.Rate != want {
		t.Errorf("%+v, %v", page.Rate, err)
	}

	// The file handed over has SkyDemon's own rate, whatever counts here.
	takeMine(t, p, `{"rates":[{"name":"Cessna 172","registration":"D-EYYY",`+
		`"hourly":123.25,"withFuel":false}]}`)

	_, file, err := p.skydemon(FlightArg{
		Flight: p.flights[0].Head.ID, Picks: Picks{Aircraft: other},
	})
	if err != nil || !strings.Contains(string(file), `HourlyCost="195"`) ||
		strings.Contains(string(file), "123.25") {
		t.Errorf("%v: %s", err, file)
	}
}

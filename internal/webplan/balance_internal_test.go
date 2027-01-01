package webplan

import (
	"fmt"
	"slices"
	"strings"
	"testing"

	"github.com/saschagrunert/skydemon-connect/internal/balance"
	"github.com/saschagrunert/skydemon-connect/internal/balance/balancetest"
	"github.com/saschagrunert/skydemon-connect/internal/flightplan"
	"github.com/saschagrunert/skydemon-connect/internal/route"
)

// Who sits where, and what has a place, is told by the names of the places and
// of the loads.
func TestBalancePlaces(t *testing.T) {
	t.Parallel()

	// Nobody on the pilot's seat, but 12 kg on a place of the name.
	pilotless := func(name string) func(k *pick) {
		return func(k *pick) {
			k.Craft.Plane.Defaults[1].Name = name
			k.Loads[0].Amount, k.Loads[1] = 0, route.Load{Name: name, Amount: 12}
		}
	}

	for _, tc := range []struct {
		name   string
		change func(k *pick)
		want   balance.Flight
	}{
		{"a pilot", func(*pick) {}, balance.Flight{Piloted: true, Placed: true}},
		{
			"a load without a place",
			func(k *pick) {
				k.Loads = append(k.Loads, route.Load{Name: "Dog", Amount: 20},
					route.Load{Name: "Cat"}, route.Load{Amount: 5})
			},
			balance.Flight{Piloted: true, Placed: true, Homeless: []string{"Dog", ""}, Unplaced: true},
		},
		{
			"too few places",
			func(k *pick) { k.Crowd.Names = []string{"Row 1 Left"} },
			balance.Flight{
				Piloted: true, Placed: true, Homeless: []string{"Row 1 Left"}, Unplaced: true,
			},
		},
		{
			"a place that may be for something else",
			func(k *pick) { k.Crowd.Guessed = []string{"Row 1 Left"} },
			balance.Flight{
				Piloted: true, Placed: true, Homeless: []string{"Row 1 Left"}, Unplaced: true,
			},
		},
		{
			"nobody aboard", func(k *pick) { k.Loads[0].Amount = 0 }, balance.Flight{Placed: true},
		},
		{"only baggage", pilotless("Baggage"), balance.Flight{Placed: true}},
		{"something of no kind", pilotless("Oxygen"), balance.Flight{Placed: true}},
		{
			// Of a seat in other words, somebody may sit there.
			"a pilot's seat that doesn't say so",
			func(k *pick) { k.Loads[0].Name = "Vorne links" },
			balance.Flight{Piloted: true, Placed: true},
		},
	} {
		places := []route.Load{{Name: "Pilot", Amount: 80}, {Name: "Rear Seats"}}
		picked := &pick{
			Route: &planned{File: &opened{}},
			Craft: &craft{Plane: &flightplan.Aircraft{Defaults: slices.Clone(places)}},
			Loads: places,
		}
		tc.change(picked)

		got := (&sums{Pick: picked}).balanced()
		if got.Piloted != tc.want.Piloted || got.Placed != tc.want.Placed ||
			got.Unplaced != tc.want.Unplaced || !slices.Equal(got.Homeless, tc.want.Homeless) {
			t.Errorf("%s: %+v", tc.name, got)
		}
	}
}

// The balance goes with every pick, and a row is marked as its flight is.
func TestPlanBalance(t *testing.T) {
	t.Parallel()

	const envelope = `Envelope="2400.00,780.000000,2400.00,980.000000,2460.00,1150.000000,` +
		`2550.00,1150.000000,2550.00,780.000000"`

	// It takes off at 2,445.2 mm with 55.4 kg of fuel, and is at 2,444 mm
	// with 48.5 kg left of it, 8.25 L less.
	narrow := []string{envelope, `Envelope="2444,900,2444,1150,2550,1150,2550,900"`}

	const rearRight = `<LoadingPoint Name="Rear Right" LeverArm="1850.00" ` +
		`LeverArmLat="0.00" DefaultValue="0.00" />`

	const pilot, front, nobody = `Weight="80.00"`, `Weight="78.00"`, `Weight="0.00"`

	rows := []string{
		`Name="Row 1 Left" Weight="0.00"`, `Name="Row 1 Left" Weight="60.00"`,
		`Name="Row 1 Right" Weight="0.00"`, `Name="Row 1 Right" Weight="60.00"`,
	}

	for _, tc := range []struct {
		name  string
		files []opening
		picks Picks
		want  string
	}{
		{"as planned", []opening{{Name: exampleFile}}, Picks{}, "inside; forward 20@0"},
		{
			"beyond a limit",
			[]opening{{Name: exampleFile, With: narrow}},
			Picks{},
			"outside, forward 1@23 51.7",
		},
		{
			"with more power",
			[]opening{{Name: exampleFile, With: narrow}},
			Picks{Power: "75 %"},
			"outside, forward 1@21 51.7",
		},
		{
			"another aircraft",
			[]opening{{Name: exampleFile}, {Name: exampleC172}},
			Picks{Aircraft: "D-EYYY"},
			"inside; heavy 85@0",
		},
		{
			"with two more",
			[]opening{{Name: exampleFile, With: rows}, {Name: exampleC172}},
			Picks{},
			"outside, heavy 20@0 60",
		},
		{
			"with two more in another aircraft",
			[]opening{{Name: exampleFile, With: rows}, {Name: exampleC172}},
			Picks{Aircraft: "D-EYYY"},
			"outside, heavy 35@0 105",
		},
		{
			"in another aircraft of fewer places",
			[]opening{{Name: exampleFile, With: rows}, {Name: exampleC172, With: []string{
				rearRight, "",
			}}},
			Picks{Aircraft: "D-EYYY"},
			`unknown, places ["Row 1 Right"]`,
		},
		{
			"in another aircraft with a place that may not be a seat",
			[]opening{{Name: exampleFile, With: rows}, {Name: exampleC172, With: []string{
				`Name="Rear Right"`, `Name="Kofferraum"`,
			}}},
			Picks{Aircraft: "D-EYYY"},
			`unknown, places ["Row 1 Right"]`,
		},
		{
			// Neither the route nor the aircraft has anybody.
			"without weights",
			[]opening{{Name: exampleFile, With: []string{
				pilot, nobody, front, nobody, `Weight="12.00"`, `Weight="0.00"`,
				`DefaultValue="80.00"`, `DefaultValue="0.00"`,
			}}},
			Picks{},
			"unknown, pilot",
		},
		{
			"with baggage only",
			[]opening{{Name: exampleFile, With: []string{pilot, nobody, front, nobody}}},
			Picks{},
			"unknown, pilot",
		},
		{
			"another aircraft without arms",
			[]opening{{Name: exampleFile}, {Name: exampleC172, With: []string{
				`LeverArm="940.00"`, `LeverArm="0.00"`,
			}}},
			Picks{Aircraft: "D-EYYY"},
			`unknown, arms ["Pilot" "Front Passenger"]`,
		},
	} {
		p := openedPlanner(t, tc.files...)
		if tc.picks.Aircraft != "" {
			tc.picks.Aircraft = craftNamed(t, p, tc.picks.Aircraft).Head.ID
		}

		got := planOf(t, p, 0, tc.picks)
		if said := balancetest.Said(got.Balance); said != tc.want {
			t.Errorf("%s: %s, want %s", tc.name, said, tc.want)
		}

		outside := got.Balance.State == balance.Outside
		if (len(got.Flown.Outside) > 0) != outside || *got.Flown.Balance != got.Balance.State {
			t.Errorf("%s: the row is %s, outside of %+v",
				tc.name, *got.Flown.Balance, got.Flown.Outside)
		}
	}
}

// The rows of a question tell how each flight stands to its limits, and which
// it is outside of, but not where that depends on the tanks.
func TestChoicesOutside(t *testing.T) {
	t.Parallel()

	const arm = `Name="Auxiliary Fuel Tank" LeverArm="2630.00"`

	outside := func(with ...string) string {
		var out []string

		p := openedPlanner(t, opening{Name: exampleFile, With: with}, opening{Name: exampleC172})
		for _, row := range rowsFor(t, p, 0, QuestionAircraft, Picks{}) {
			out = append(out, row.Name+" "+string(*row.Balance))
			for _, one := range row.Outside {
				out = append(out, fmt.Sprintf("%s %d@%d", one.Limit, one.By, *one.Min))
			}
		}

		return strings.Join(out, ", ")
	}

	if got := outside(); got != "D-EXXX inside, D-EYYY inside" {
		t.Errorf("inside: %s", got)
	}

	const across = `Envelope="2400.00,780.000000,2600.00,`
	if got := outside(`Envelope="2400.00,780.000000,2400.00,`, across); got !=
		"D-EXXX unknown, D-EYYY inside" {
		t.Errorf("of lines that cross: %s", got)
	}

	const heavy = `MaximumWeight="1150.000000"`
	if got := outside(
		heavy,
		`MaximumWeight="1045"`,
	); got != "D-EXXX outside, heavy 5@0, D-EYYY inside" {
		t.Errorf("too heavy: %s", got)
	}

	if got := outside(
		arm,
		`Name="Auxiliary Fuel Tank" LeverArm="0.00"`,
	); got != "D-EXXX inside, D-EYYY inside" {
		t.Errorf("an empty tank without an arm: %s", got)
	}

	// 1,112 kg at 2,487.3 mm, and after 11 kg from both tanks at 2,482.9 mm,
	// but at 2,478 mm where those and what the taxiing took are from the rear
	// one.
	tanks := []string{
		arm, `Name="Auxiliary Fuel Tank" LeverArm="3230.00"`,
		`Name="Auxiliary Fuel Tank" Weight="0.00"`, `Name="Auxiliary Fuel Tank" Weight="74.00"`,
		`Envelope="2400.00,780.000000,2400.00,980.000000,2460.00,1150.000000,`,
		`Envelope="2481,780,2481,1150,`,
	}
	if got := outside(tanks...); got != "D-EXXX tanks, D-EYYY inside" {
		t.Errorf("by the tanks: %s", got)
	}

	p := openedPlanner(t, opening{Name: exampleFile, With: tanks})
	if got := planOf(t, p, 0, Picks{}).Balance; got.State != balance.Tanks ||
		len(got.Outside) != 1 || got.Outside[0].Limit != balance.TooForward ||
		got.Outside[0].By != 3 {
		t.Errorf("by the tanks: %s", balancetest.Said(got))
	}
}

// Who sits where is worked out once for each aircraft a route is counted with,
// not again for each altitude and power, as it takes longer than all else.
func TestSeatingKept(t *testing.T) {
	t.Parallel()

	p := openedPlanner(t, opening{Name: exampleFile}, opening{Name: exampleC172})
	for _, question := range []Question{QuestionAltitude, QuestionPower, QuestionAircraft} {
		rowsFor(t, p, 0, question, Picks{})
	}

	from := p.flights[0].Routes[0]
	if len(from.Seatings) != 2 {
		t.Fatalf("kept %d, want one for each of 2 aircraft", len(from.Seatings))
	}

	// What is kept is what is told.
	from.Seatings[sitting{Craft: from.Craft}] = seating{Piloted: false, Placed: true}

	if got := balancetest.Said(planOf(t, p, 0, Picks{}).Balance); !strings.Contains(got, "pilot") {
		t.Errorf("without a pilot by what is kept: %s", got)
	}
}

// People and baggage of a SimBrief plan that have no place in SkyDemon's
// aircraft are put elsewhere, or are others where the plan's own aircraft
// isn't here: its mass goes by them, but no balance. Nor is there one without
// the weight of the pilot, who isn't among the plan's passengers.
func TestSimBriefBalance(t *testing.T) {
	t.Parallel()

	da40, c172 := opening{Name: exampleDA40}, opening{Name: exampleC172}
	empty := opening{Name: exampleDA40, With: []string{
		`DefaultValue="80.00"`, `DefaultValue="0.00"`,
	}}
	four := []string{
		`"pax_count": "1"`, `"pax_count": "3"`, `"payload": "90"`, `"payload": "250"`,
	}

	for _, tc := range []struct {
		name  string
		here  []opening
		other bool
		with  []string
		want  string
	}{
		{"as planned", []opening{da40}, false, nil, "inside; forward 17@0"},
		{
			"too many",
			[]opening{da40},
			false,
			[]string{`"pax_count": "1"`, `"pax_count": "5"`, `"payload": "90"`, `"payload": "410"`},
			"unknown, places",
		},
		{
			"in another aircraft",
			[]opening{da40, c172},
			true, four,
			"outside, heavy 75@0 105",
		},
		{"in another without its own", []opening{c172}, true, four, "unknown, places"},
		{
			// SkyDemon's usual loads are all there is then.
			"without a payload",
			[]opening{c172},
			true,
			[]string{`"pax_count": "1"`, `"pax_count": ""`},
			"inside; forward 112@0",
		},
		{"without the pilot", []opening{empty}, false, nil, "unknown, pilot"},
		{"in another without the pilot", []opening{empty, c172}, true, nil, "unknown, pilot"},
	} {
		p := openedPlanner(t, tc.here...)
		openAnswer(t, p, tc.with...)

		picks := Picks{}
		if tc.other {
			picks.Aircraft = craftNamed(t, p, "D-EYYY").Head.ID
		}

		got := planOf(t, p, 0, picks)
		if said := balancetest.Said(got.Balance); said != tc.want || got.Weight == nil {
			t.Errorf("%s: %s, want %s", tc.name, said, tc.want)
		}
	}
}

// The aircraft's page has the envelope with the empty aircraft in it, each
// also without the other.
func TestAircraftBalance(t *testing.T) {
	t.Parallel()

	const (
		envelope = `EnvelopeType="DatumDistance"`
		empty    = `EmptyArmLon="1010.00"`
	)

	for _, tc := range []struct {
		name     string
		with     []string
		missing  string
		envelope bool
		empty    *BalancePoint
	}{
		{"all of it", nil, "[]", true, &BalancePoint{MM: 1010, Kg: 779}},
		{
			"no envelope of arms",
			[]string{envelope, `EnvelopeType="Moment"`},
			"[{envelope-type []}]", false, &BalancePoint{MM: 1010, Kg: 779},
		},
		{
			"a maximum below the envelope",
			[]string{`MaximumWeight="1111.000000"`, `MaximumWeight="680"`},
			"[{maximum []}]", false, &BalancePoint{MM: 1010, Kg: 779},
		},
		{"no empty arm", []string{empty, `EmptyArmLon="0.00"`}, "[{empty-arm []}]", true, nil},
		{
			"a fuel of no known density",
			[]string{`FuelType="Avgas"`, `FuelType="UL91"`},
			"[{fuel-weight []}]", true, &BalancePoint{MM: 1010, Kg: 779},
		},
		{
			"a place without an arm",
			[]string{`LeverArm="1850.00"`, `LeverArm="0.00"`},
			"[{arms [Rear Left Rear Right]}]", true, &BalancePoint{MM: 1010, Kg: 779},
		},
	} {
		plane := exampleCraft(t, exampleC172, tc.with...).Plane

		got := balance.OfAircraft(plane, kgPerSaved(plane))
		if fmt.Sprint(got.Missing) != tc.missing || (got.Envelope != nil) != tc.envelope ||
			(got.Empty == nil) != (tc.empty == nil) || got.Empty != nil && *got.Empty != *tc.empty {
			t.Errorf(
				"%s: %+v, envelope %+v, empty %+v",
				tc.name,
				got.Missing,
				got.Envelope,
				got.Empty,
			)
		}
	}
}

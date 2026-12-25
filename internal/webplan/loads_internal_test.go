package webplan

import (
	"slices"
	"strconv"
	"strings"
	"testing"

	"github.com/saschagrunert/skydemon-connect/internal/flightplan"
	"github.com/saschagrunert/skydemon-connect/internal/route"
)

// madeLoads are loads of a text like "Pilot 80, Tank* 74", a tank's with a
// star.
func madeLoads(t *testing.T, text string) []route.Load {
	t.Helper()

	var out []route.Load

	for one := range strings.SplitSeq(text, ", ") {
		space := strings.LastIndex(one, " ")

		amount, err := strconv.ParseFloat(one[space+1:], 64)
		if err != nil {
			t.Fatal(err)
		}

		name, fuel := strings.CutSuffix(one[:space], "*")
		out = append(out, route.Load{Name: name, Fuel: fuel, Amount: amount})
	}

	return out
}

// loadsText are loads as madeLoads reads them, those of 0 left out.
func loadsText(loads []route.Load) string {
	var out []string

	for _, l := range loads {
		if l.Amount == 0 {
			continue
		}

		star := ""
		if l.Fuel {
			star = "*"
		}

		out = append(out, l.Name+star+" "+strconv.FormatFloat(l.Amount, 'f', -1, 64))
	}

	return strings.Join(out, ", ")
}

// Everybody sits in another aircraft where they would there: on a seat of
// the name or of the kind first, the baggage in the hold. Those without any
// place are on the last seat, never the pilot's while there is another, and
// told.
func TestSeated(t *testing.T) {
	t.Parallel()

	const da40 = "Main Tank* 74, Pilot 80, Front Passenger 78, Row 1 Left 60, Row 1 Right 50, Baggage 12"

	for _, tc := range []struct {
		name, loads, places string
		want                string
		// over are those without a place, and on where they are.
		over, on string
		// guessed are those on a place that may not be for them.
		guessed string
	}{
		{
			"the same places in another order", da40,
			"Baggage 9, Row 1 Right 9, Row 1 Left 9, Front Passenger 9, Pilot 9, Main Tank* 9",
			"Baggage 12, Row 1 Right 50, Row 1 Left 60, Front Passenger 78, Pilot 80", "", "", "",
		},
		{
			"the sides behind", da40,
			"Tank* 0, Pilot 0, Front Passenger 0, Rear Right 0, Rear Left 0, Baggage 0",
			"Pilot 80, Front Passenger 78, Rear Right 50, Rear Left 60, Baggage 12", "", "", "",
		},
		{
			"rows", da40, "Front Seats 0, Rear Seats 0, Baggage 0",
			"Front Seats 158, Rear Seats 110, Baggage 12", "", "", "",
		},
		{
			"two seats", da40, "Pilot 0, Passenger 0, Hold 0",
			"Pilot 80, Passenger 188, Hold 12", "Row 1 Left, Row 1 Right", "Passenger", "",
		},
		{
			"one seat", da40, "Pilot 0, Hold 0",
			"Pilot 268, Hold 12", "Front Passenger, Row 1 Left, Row 1 Right", "Pilot", "",
		},
		{
			"no hold", "Pilot 80, Baggage 12", "Pilot 0, Passenger 0",
			"Pilot 80, Passenger 12", "Baggage", "Passenger", "",
		},
		{
			"two holds", "Pilot 80, Baggage 12, Baggage aft 5", "Pilot 0, Baggage aft 0, Hold 0",
			"Pilot 80, Baggage aft 5, Hold 12", "", "", "",
		},
		{
			"more baggage than holds", "Pilot 80, Baggage 12, Baggage aft 5", "Pilot 0, Hold 0",
			"Pilot 80, Hold 17", "", "", "",
		},
		{
			"places of names that say nothing", "Pilot 80, Passenger 78, Rear 60", "A 0, Pilot 0, B 0",
			"A 78, Pilot 80, B 60", "", "", "Passenger, Rear",
		},
		{
			"only one of those left", "Pilot 80, Passenger 78, Rear 60", "A 0, Tank* 5",
			"A 218", "Passenger, Rear", "A", "Pilot",
		},
		{
			"loads of names that say nothing", "Pilot 80, Oxygen 12, Oil 5",
			"Pilot 0, Rear Left 0, Oxygen 0", "Pilot 80, Rear Left 5, Oxygen 12", "", "", "Oil",
		},
		{"no places", "Pilot 80, Baggage 12", "Tank* 5", "Pilot 80, Baggage 12", "", "", ""},
	} {
		plane := &flightplan.Aircraft{Defaults: madeLoads(t, tc.places)}

		got, over := seated(madeLoads(t, tc.loads), plane)
		if text := loadsText(got); text != tc.want ||
			strings.Join(over.Names, ", ") != tc.over || over.On != tc.on ||
			strings.Join(over.Guessed, ", ") != tc.guessed {
			t.Errorf("%s: %s, %+v, want %s, %s on %s, guessed %s",
				tc.name, text, over, tc.want, tc.over, tc.on, tc.guessed)
		}
	}
}

// Who has no place in another aircraft is told, in its row and in the plan,
// and its weight counts.
func TestTooFewSeats(t *testing.T) {
	t.Parallel()

	const rear = `    <LoadingPoint Name="Rear %" LeverArm="1850.00" LeverArmLat="0.00" DefaultValue="0.00" />`

	p := openedPlanner(t,
		opening{Name: exampleFile, With: []string{
			`Name="Row 1 Left" Weight="0.00"`, `Name="Row 1 Left" Weight="60.00"`,
			`Name="Row 1 Right" Weight="0.00"`, `Name="Row 1 Right" Weight="50.00"`,
		}},
		opening{Name: exampleC172, With: []string{
			strings.Replace(rear, "%", "Left", 1), "", strings.Replace(rear, "%", "Right", 1), "",
			`MaximumWeight="1111`, `MaximumWeight="1311`,
		}})

	picks := Picks{Aircraft: craftNamed(t, p, "D-EYYY").Head.ID}

	got := planOf(t, p, 0, picks)
	if want := (Note{
		NoteFuel, "This aircraft has no place for Row 1 Left and Row 1 Right: " +
			"their weight is on Front Passenger.", true,
	}); !slices.Contains(got.Notes, want) {
		t.Errorf("%+v", got.Notes)
	}

	if !slices.Equal(got.Weight.Loads, []Load{
		{"Pilot", 80}, {"Front Passenger", 188}, {"Baggage", 12},
	}) {
		t.Errorf("%+v", got.Weight)
	}

	row := rowOf(t, rowsFor(t, p, 0, QuestionAircraft, Picks{}), "D-EYYY")
	if !slices.Contains(row.Note[len(row.Note)-1], "too few places") {
		t.Errorf("%v", row.Note)
	}

	// One is in the singular.
	picked, err := p.pickOf(p.flights[0].Head.ID, picks, nil)
	if err != nil {
		t.Fatal(err)
	}

	picked.Crowd.Names = picked.Crowd.Names[:1]

	s, err := sumsOf(picked)
	if err != nil {
		t.Fatal(err)
	}

	if notes := notesOf(s, exampleNow()); notes[0].Text != "This aircraft has no place for "+
		"Row 1 Left: its weight is on Front Passenger." {
		t.Errorf("%+v", notes)
	}
}

package balance

import (
	"slices"
	"strconv"
	"strings"
	"testing"

	"github.com/saschagrunert/skydemon-connect/internal/flightplan"
)

// Box is an envelope from 2,300 to 2,500 mm and from 700 to 1,100 kg, as
// SkyDemon has it.
const Box = "2300,700,2300,1100,2500,1100,2500,700"

// LimitsOf are the corners of an envelope as SkyDemon has it.
func LimitsOf(t *testing.T, envelope string) []flightplan.Limit {
	t.Helper()

	var out []flightplan.Limit

	for corner := range slices.Chunk(strings.Split(envelope, ","), 2) {
		arm, err := strconv.ParseFloat(corner[0], 64)
		if err != nil {
			t.Fatal(err)
		}

		kg, err := strconv.ParseFloat(corner[1], 64)
		if err != nil {
			t.Fatal(err)
		}

		out = append(out, flightplan.Limit{ArmMM: arm, Kg: kg})
	}

	return out
}

// An envelope is the same in either direction, from any corner on, closed or
// not, and with corners on its sides.
func TestEnvelopeOf(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		name, corners string
		want          MissingWhat
	}{
		{"open", Box, ""},
		{"closed", Box + ",2300,700", ""},
		{"closed twice", Box + ",2300,700,2300,700", ""},
		{"the other way", "2500,700,2500,1100,2300,1100,2300,700", ""},
		{"from another corner", "2500,1100,2500,700,2300,700,2300,1100", ""},
		{"a corner twice", "2300,700,2300,700,2300,1100,2500,1100,2500,700", ""},
		{"a corner on a side", "2300,700,2300,900,2300,1100,2500,1100,2500,700", ""},
		{"nothing", "", MissingCorners},
		{"two corners", "2300,700,2500,1100", MissingCorners},
		{"two, closed", "2300,700,2500,1100,2300,700", MissingCorners},
		{"one corner", "2300,700,2300,700,2300,700", MissingCorners},
		{"all on a line", "2300,700,2300,800,2300,900,2300,750", MissingCorners},
		{"far too many", Box + strings.Repeat(",2400,700,2401,700", 100), MissingCorners},
		{"crossed", "2300,700,2500,1100,2300,1100,2500,700", MissingCrossing},
		{"crossed by the last side", "2300,700,2300,1100,2500,1100,2200,900", MissingCrossing},
		{"back on a side", "2300,700,2300,1100,2300,900,2500,900", MissingCrossing},
		{"a spike", Box + ",2400,700,2400,600,2400,700", MissingCrossing},
		{"a corner touching a side", "2300,700,2300,1100,2500,1100,2300,900,2500,700", MissingCrossing},
		{"two sides on each other", "2300,700,2300,1100,2500,1100,2500,900,2300,900,2300,800", MissingCrossing},
	} {
		a := &flightplan.Aircraft{LimitsType: flightplan.LimitsByArm}
		if tc.corners != "" {
			a.Limits = LimitsOf(t, tc.corners)
		}

		got, what := envelopeOf(a)
		if what != tc.want || (got == nil) != (tc.want != "") {
			t.Errorf("%s: %+v, %q", tc.name, got, what)
		}

		if got == nil {
			continue
		}

		// A maximum weight that leaves nothing of it is of another unit.
		for maxKg, want := range map[float64]MissingWhat{
			600: MissingMaximum, 700: MissingMaximum, 700.04: MissingMaximum, 700.1: "", 1200: "",
		} {
			limited := *a
			limited.MaxKg = maxKg

			envelope, what := envelopeOf(&limited)
			if what != want || (envelope == nil) != (want != "") {
				t.Errorf("%s, at most %v kg: %+v, %q", tc.name, maxKg, envelope, what)
			}
		}

		if got.LowestKg != 700 || got.HighestKg != 1100 || got.MostKg != 1100 ||
			got.WidthMM != 200 {
			t.Errorf("%s: %+v", tc.name, *got)
		}

		for _, kg := range []float64{0, 700, 800, 900, 1100, 2000} {
			if slices.ContainsFunc(
				got.spans(kg),
				func(s span) bool { return s != span{2300, 2500} },
			) {
				t.Errorf("%s: at %v kg %v", tc.name, kg, got.spans(kg))
			}
		}
	}
}

// What is on the edge is inside: half a mm, and at a step half a kg. Above
// and below, whole kg are compared, as beside the weights.
func TestEnvelopeEdges(t *testing.T) {
	t.Parallel()

	// Wider from 900 kg up, and slanted aft: up to 2,525 mm at 800 kg, and
	// to 2,525.1 mm half a kg above.
	limits, _ := envelopeOf(&flightplan.Aircraft{
		LimitsType: flightplan.LimitsByArm, MaxKg: 1090.4,
		Limits: LimitsOf(t, "2300,700,2300,900,2200,900,2200,1100,2600,1100,2500,700"),
	})

	for _, tc := range []struct {
		at   spot
		want [sides]int
	}{
		{spot{2400, 800}, [sides]int{-100, -125, -290, -100}},
		{spot{2299.5, 800}, [sides]int{0, -225, -290, -100}},
		{spot{2299.4, 800}, [sides]int{1, -226, -290, -100}},
		{spot{2525.5, 800}, [sides]int{-226, 0, -290, -100}},
		{spot{2525.7, 800}, [sides]int{-226, 1, -290, -100}},
		{spot{2250, 899.5}, [sides]int{-50, -300, -190, -200}},
		{spot{2250, 899.4}, [sides]int{50, -300, -191, -199}},
		{spot{2400, 1090.49}, [sides]int{-200, -198, 0, -390}},
		{spot{2400, 1090.5}, [sides]int{-200, -198, 1, -391}},
		{spot{2400, 699.5}, [sides]int{-100, -100, -390, 0}},
		{spot{2400, 699.4}, [sides]int{-100, -100, -391, 1}},
		{spot{2650, 1200}, [sides]int{-450, 50, 110, -500}},
	} {
		var got [sides]int
		for side, one := range limits.stand(tc.at) {
			got[side] = one.Shown
		}

		if got != tc.want {
			t.Errorf("%+v: %v, want %v", tc.at, got, tc.want)
		}
	}
}

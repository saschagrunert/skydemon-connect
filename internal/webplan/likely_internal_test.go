package webplan

import (
	"slices"
	"strings"
	"testing"
)

// likelyPlanner has airfields, radio aids and a waypoint made up, near the way
// from EDKB to EDFE and hundreds of miles off it.
func likelyPlanner(t *testing.T) *Planner {
	t.Helper()

	p := New("v1")

	_, err := p.airports(None{}, []byte(strings.Join([]string{
		"airports\t2026-06-20",
		"A\tLQMH\tProbe Heath\t47.00000\t8.50000\t1000\t",
		"I\tPROBX\t\t47.20000\t8.90000\t\t",
		"A\tEDQW\tSouth Probeck\t48.50000\t8.50000\t1000\t",
		"A\tEDFE\tFrankfurt-Egelsbach\t49.96000\t8.64500\t384\t",
		"V\tOGB\tMuster\t50.10000\t8.30000\t\t",
		"A\tEDQE\tNorth-Muster\t50.10000\t8.30000\t700\t",
		"A\tEDQF\tUpper Probe Valley\t50.30000\t8.20000\t700\t",
		"H\tEDQH\tProbe Hospital\t50.31000\t8.20000\t700\t",
		"N\tNLD\tHillfield\t50.49900\t8.00100\t\t",
		"A\tEDQL\tHillfield\t50.50000\t8.01000\t700\t",
		"V\tOLD\tProbe\t50.50000\t7.90000\t\t",
		"A\tEDKB\tBonn-Hangelar\t50.76900\t7.16300\t197\t",
		"V\tLKW\tLakewood West\t50.80000\t7.40000\t\t",
		"A\tEDQK\tLakewood\t51.00000\t7.60000\t700\t",
		"",
	}, "\n")))
	if err != nil {
		t.Fatal(err)
	}

	return p
}

// Of what only begins with what is typed a point near the way comes before one
// hundreds of miles off that matches better, and an airfield before the radio
// aid beside it and before one that may be no more.
func TestLikely(t *testing.T) {
	t.Parallel()

	p := likelyPlanner(t)
	points := p.readText("EDKB EDFE").Points

	for _, tc := range []struct{ text, found, suggested string }{
		{"prob", "EDQF OLD PROBX LQMH EDQW", "EDQF OLD PROBX LQMH"},
		// The radio aid on an airfield doesn't hide it.
		{"muster", "EDQE", "EDQE"},
		{"OGB", "OGB", ""},
		{"OG", "OGB", "OGB"},
		{"hillfield", "EDQL NLD", "EDQL NLD"},
		{"hill", "EDQL NLD", "EDQL NLD"},
		{"NL", "NLD", "NLD"},
		{"lakewood", "EDQK LKW", "EDQK LKW"},
		{"ED", "EDQE EDQF EDQL EDQK EDQW", "EDQL EDQK EDQF EDQE"},
		{"hangelar", "EDKB", ""},
		// Airfields without runways come behind all others.
		{"probe h", "LQMH EDQH", ""},
	} {
		got, err := p.find(FindPointsArg{Text: tc.text, Points: points})
		if err != nil {
			t.Fatal(err)
		}

		var all []string
		for _, one := range got.Found {
			all = append(all, one.Point.ID)
		}

		if said := strings.Join(all, " "); said != tc.found {
			t.Errorf("%q: %q, not %q", tc.text, said, tc.found)
		}

		suggested, err := p.suggest(SuggestArg{Before: "EDKB " + tc.text, After: " EDFE"})
		if err != nil {
			t.Fatal(err)
		}

		all = nil
		for _, one := range suggested.Found {
			all = append(all, one.Point.ID)
		}

		if said := strings.Join(all, " "); said != tc.suggested {
			t.Errorf("%q while typed: %q, not %q", tc.text, said, tc.suggested)
		}
	}
}

// Without a point near the way what counts as near goes by the nearest of them.
func TestLikelyFarOff(t *testing.T) {
	t.Parallel()

	p := likelyPlanner(t)

	if got := suggestedOf(t, p, "EDKB south", ""); got != "EDKB EDQW 146" {
		t.Errorf("%q", got)
	}

	if got := suggestedOf(t, p, "EDFE prob", ""); got !=
		"EDFE EDQF 27, EDFE OLD 43, EDFE PROBX 166, EDFE LQMH 178" {
		t.Errorf("%q", got)
	}
}

// As the first point airfields come before the others, so what is near goes by
// them alone, and not by a radio aid nearer than any.
func TestLikelyFirst(t *testing.T) {
	t.Parallel()

	p := New("v1")

	_, err := p.airports(None{}, []byte(strings.Join([]string{
		"airports\t2026-06-20",
		"A\tLQMH\tProbe Heath\t47.00000\t8.50000\t1000\t",
		"A\tEDQW\tSouth Probeck\t48.50000\t8.50000\t1000\t",
		"A\tEDFE\tFrankfurt-Egelsbach\t49.96000\t8.64500\t384\t",
		"N\tPRX\tProbing\t50.00000\t8.60000\t\t",
		"",
	}, "\n")))
	if err != nil {
		t.Fatal(err)
	}

	if got := suggestedOf(t, p, "prob", " EDFE"); got != "EDQW 0, LQMH 0, PRX 0" {
		t.Errorf("%q", got)
	}
}

// What is near goes by none that isn't meant: not by the point before the word, and
// not by one behind that, which adds too much to the way to the next.
func TestLikelyNotMeant(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		places              []string
		before, after, want string
	}{
		{
			[]string{
				"A\tLQMH\tProbe Heath\t47.00000\t8.50000\t1000\t",
				"A\tEDQF\tUpper Probe Valley\t49.50000\t8.50000\t700\t",
				"A\tEDKX\tProbe Field\t50.76900\t8.50000\t197\t",
			},
			"EDKX prob", "", "EDKX EDQF 76, EDKX LQMH 226",
		},
		{
			[]string{
				"A\tPROB\tBehind\t0.00000\t-4.40000\t\t",
				"A\tAAAA\tOne\t0.00000\t0.00000\t\t",
				"A\tCCCC\tUpper Probe\t0.00000\t15.00000\t\t",
				"A\tDDDD\tProbe Two\t0.00000\t25.00000\t\t",
				"A\tBBBB\tOther\t0.00000\t40.00000\t\t",
			},
			"AAAA pro", " BBBB", "AAAA CCCC 901, AAAA DDDD 1501",
		},
	} {
		p := New("v1")

		_, err := p.airports(None{}, []byte(strings.Join(
			slices.Concat([]string{"airports\t2026-06-20"}, tc.places, []string{""}), "\n")))
		if err != nil {
			t.Fatal(err)
		}

		if got := suggestedOf(t, p, tc.before, tc.after); got != tc.want {
			t.Errorf("%q: %q, not %q", tc.before, got, tc.want)
		}
	}
}

// The name of a place in a text is its airfield, also where only the radio aid
// there has that name alone, and its code is the radio aid.
func TestRouteTextAirfields(t *testing.T) {
	t.Parallel()

	p := likelyPlanner(t)

	for text, want := range map[string]string{
		"EDKB hillfield":      "Aerodrome EDKB, Aerodrome EDQL",
		"hillfield EDKB":      "Aerodrome EDQL, Aerodrome EDKB",
		"EDKB hillfield EDFE": "Aerodrome EDKB, Aerodrome EDQL, Aerodrome EDFE",
		"EDKB muster":         "Aerodrome EDKB, Aerodrome EDQE",
		"EDKB NLD EDFE":       "Aerodrome EDKB, Radio aid NLD, Aerodrome EDFE",
		"EDKB OGB":            "Aerodrome EDKB, Radio aid OGB",
		"EDKB probe EDFE":     "Aerodrome EDKB, Radio aid OLD, Aerodrome EDFE",
		// An airfield behind the radio aid on it is the one that stays.
		"EDKB OGB EDQE": "Aerodrome EDKB, Aerodrome EDQE",
		"EDQE OGB EDKB": "Aerodrome EDQE, Aerodrome EDKB",
	} {
		read := p.readText(text)

		all := make([]string, len(read.Points))
		for i, one := range read.Points {
			all[i] = string(one.Kind) + " " + one.ID
		}

		if said := strings.Join(all, ", "); said != want || len(read.Unknown) > 0 {
			t.Errorf("%q: %q, not %q, unknown %q", text, said, want, read.Unknown)
		}
	}
}

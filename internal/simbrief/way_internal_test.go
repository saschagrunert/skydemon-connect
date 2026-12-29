package simbrief

import (
	"slices"
	"strings"
	"testing"
)

// A plan's whole way has the points of its SID and STAR that its Points leave
// out, each once: with none told, or none that join these, it says so.
func TestWay(t *testing.T) {
	t.Parallel()

	const steps = "EDXX > SID XX261 left > SID ABCDE > FGHIJ > KLMNO > PQRST > UVWXY > " +
		"STAR YY401 left > STAR EDYY"

	for name, tc := range map[string]struct {
		file    string
		change  func(*Plan)
		want    string
		without []string
	}{
		"both": {"ofp-steps.json", func(*Plan) {}, steps, []string{}},
		"several points": {
			"ofp-ifr.json",
			func(*Plan) {},
			"KAAA > SID ALPHA left > SID BRAVO > CHRLY > DELTA > STAR ECHOO left > " +
				"STAR FOXXY left > STAR KBBB",
			[]string{},
		},
		"a SID of one point, which stays": {
			"ofp-steps.json",
			func(p *Plan) { p.SIDFixes = p.SIDFixes[1:] },
			strings.Replace(steps, "SID XX261 left > ", "", 1),
			[]string{},
		},
		"up to the airfields": {
			"ofp-steps.json",
			func(p *Plan) {
				p.SIDFixes = slices.Insert(p.SIDFixes, 0, p.Points[0])
				p.STARFixes = append(p.STARFixes, p.Points[len(p.Points)-1])
			},
			steps,
			[]string{},
		},
		"over an airfield, and back": {
			"ofp-steps.json",
			func(p *Plan) {
				last := len(p.Points) - 1
				p.SIDFixes = slices.Insert(p.SIDFixes, 1, p.SIDFixes[1], p.Points[0])
				p.STARFixes = slices.Insert(p.STARFixes, 1, p.Points[last])
			},
			"EDXX > SID XX261 left > SID ABCDE left > SID EDXX left > SID ABCDE > FGHIJ > KLMNO" +
				" > PQRST > UVWXY > STAR EDYY left > STAR YY401 left > STAR EDYY",
			[]string{},
		},
		"a SID that isn't told": {
			"ofp-steps.json",
			func(p *Plan) { p.SIDFixes = nil },
			"EDXX > ABCDE > FGHIJ > KLMNO > PQRST > UVWXY > STAR YY401 left > STAR EDYY",
			[]string{SID},
		},
		"none that joins": {
			"ofp-steps.json",
			func(p *Plan) { p.SIDFixes, p.STARFixes = p.STARFixes, p.SIDFixes },
			"EDXX > ABCDE > FGHIJ > KLMNO > PQRST > UVWXY > EDYY",
			[]string{SID, STAR},
		},
		"no point between": {
			"ofp-steps.json",
			func(p *Plan) { p.Points = []Point{p.Points[0], p.Points[len(p.Points)-1]} },
			"EDXX > EDYY",
			[]string{SID, STAR},
		},
		"no procedure": {
			"ofp-steps.json",
			func(p *Plan) { p.Procedures, p.SIDFixes, p.STARFixes = Procedures{}, nil, nil },
			"EDXX > ABCDE > FGHIJ > KLMNO > PQRST > UVWXY > EDYY",
			[]string{},
		},
	} {
		p, err := DecodePlan(readFixture(t, tc.file))
		if err != nil {
			t.Fatal(err)
		}

		tc.change(p)

		way, without := p.Way()
		words := make([]string, 0, len(way))
		next := 0

		for _, one := range way {
			word := strings.TrimSpace(one.Procedure + " " + one.Ident)
			if one.Left {
				word += " left"
			}

			words = append(words, word)

			if one.Leg != next {
				t.Errorf("%s: %s is on the way to the point %d, not %d", name, word, one.Leg, next)
			}

			if !one.Left {
				next++
			}
		}

		if got := strings.Join(words, " > "); got != tc.want ||
			!slices.Equal(without, tc.without) {
			t.Errorf("%s: %s without %q", name, got, without)
		}

		whole, route := p.WholeNM()
		if left := strings.Contains(tc.want, "left"); left != (whole > route) {
			t.Errorf("%s: %g and %g NM", name, whole, route)
		}
	}
}

// SimBrief's own way is told beside the route's only where the SID and the
// STAR, which the route leaves out, make it clearly longer, and as far as
// they may.
func TestLonger(t *testing.T) {
	t.Parallel()

	const both = "SimBrief plans 176 NM with the SID and STAR, the route has 151 NM."

	for _, tc := range []struct {
		name       string
		nm         float64
		procedures Procedures
		way, route int
		text       string
	}{
		{"both", 176, Procedures{SID: "ABCDE3N", STAR: "UVWXY2B"}, 176, 151, both},
		{
			"a SID", 156.7,
			Procedures{SID: "ABCDE3N"},
			157, 151,
			"SimBrief plans 157 NM with the SID, the route has 151 NM.",
		},
		{"no procedure", 176, Procedures{}, 0, 0, ""},
		{"only runways", 176, Procedures{Runway: "26R", ArrivalRunway: "08"}, 0, 0, ""},
		{"none", 0, Procedures{SID: "ABCDE3N"}, 0, 0, ""},
		{"the same but for the rounding", 151, Procedures{SID: "ABCDE3N"}, 0, 0, ""},
		{"shorter", 100, Procedures{SID: "ABCDE3N"}, 0, 0, ""},
		{"far more", 1760, Procedures{STAR: "UVWXY2B"}, 0, 0, ""},
	} {
		p, err := DecodePlan(readFixture(t, "ofp-steps.json"))
		if err != nil {
			t.Fatal(err)
		}

		p.WayNM, p.Procedures = tc.nm, tc.procedures

		way, route := p.Longer()
		if way != tc.way || route != tc.route || p.WayText() != tc.text {
			t.Errorf("%s: %d and %d NM, %q", tc.name, way, route, p.WayText())
		}
	}

	if way, _ := (&Plan{WayNM: 100, Procedures: Procedures{SID: "ABCDE3N"}}).Longer(); way != 0 {
		t.Errorf("without points: %d NM", way)
	}

	p, err := DecodePlan(readFixture(t, "ofp-steps.json"))
	if err != nil || p.WayNM != 176 ||
		!slices.Equal(p.Procedures.Names(), []string{"SID", "STAR"}) {
		t.Errorf("%g NM, %v, %v", p.WayNM, p.Procedures.Names(), err)
	}
}

package simbrief

import (
	"slices"
	"testing"
)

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

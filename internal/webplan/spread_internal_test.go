package webplan

import (
	"fmt"
	"strings"
	"testing"

	"github.com/saschagrunert/skydemon-connect/internal/distances"
)

// spreadText is a spread in short, e.g. "0-11 GFS favours 06".
func spreadText(s *Spread) string {
	words := strings.Join(s.Words, "; ")
	if len(s.Across) == 0 {
		return words
	}

	return strings.TrimSpace(fmt.Sprintf("%d-%d %s", s.Across[0], s.Across[1], words))
}

// Where the models disagree at EDFE, whose 26 has a course of 264: only the first
// counts, and nothing is told of the others where they make no difference.
func TestSpread(t *testing.T) {
	t.Parallel()

	// Those of the models in their order, and the gusts of the last one.
	type blowing struct{ deg, kt int }

	for name, tc := range map[string]struct {
		winds   []blowing
		gust    float64
		limitKt int
		pick    string
		metar   string
		want    string
	}{
		"alone":          {[]blowing{{264, 10}}, 0, 15, "", "", ""},
		"about the same": {[]blowing{{264, 10}, {284, 12}, {244, 11}}, 0, 15, "", "", ""},
		// From the left and from the right are the same to the pilot.
		"either side": {[]blowing{{294, 12}, {234, 12}}, 0, 15, "", "", ""},
		"across":      {[]blowing{{274, 10}, {314, 14}}, 0, 15, "", "", "2-11"},
		"over the limit": {
			[]blowing{{274, 10}, {264, 12}, {204, 20}},
			0, 15, "", "",
			"0-17 ECMWF IFS: 17" + nbsp + "kt from the left, over your 15" + nbsp + "kt",
		},
		"in gusts": {
			[]blowing{{264, 10}, {314, 14}},
			22, 15, "", "",
			"0-11 ICON-EU: 11" + nbsp + "kt from the right, 17 in gusts, over your 15" + nbsp + "kt",
		},
		"without a limit": {[]blowing{{274, 10}, {204, 20}}, 0, 0, "", "", "2-17"},
		// That is said of the wind that counts.
		"over it already": {[]blowing{{204, 20}, {204, 30}}, 0, 15, "", "", "17-26"},
		"another runway": {
			[]blowing{{274, 10}, {94, 8}, {94, 9}, {84, 10}},
			0, 15, "", "",
			"ICON-EU, ECMWF IFS and GFS favour 08",
		},
		"one of them": {
			[]blowing{{274, 10}, {264, 8}, {94, 9}}, 0, 15, "", "", "ECMWF IFS favours 08",
		},
		"the one picked": {[]blowing{{274, 10}, {94, 9}}, 0, 15, "08", "", ""},
		// Nobody lands by such a wind.
		"hardly any wind": {[]blowing{{274, 3}, {94, 2}}, 0, 15, "", "", ""},
		"with a METAR": {
			[]blowing{{274, 10}, {94, 20}, {204, 20}}, 0, 15, "", "27010KT 17/ Q1017", "",
		},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			p := limited(t, tc.limitKt)
			when := june20(14, 0)

			var all []*airfieldAir

			for i, one := range tc.winds {
				air := airOf(one.deg, one.kt, 15, 1018)
				air.Of = models()[i]
				all = append(all, air)
			}

			if tc.gust > 0 {
				all[len(all)-1].Gust = &tc.gust
			}

			all[0].Others = all[1:]

			var pick *FieldPick
			if tc.pick != "" {
				pick = &FieldPick{End: tc.pick}
			}

			got := fieldIn(t, p, RoleTo, pick, all[0],
				reportsOf(t, when, "201350Z", tc.metar, ""))
			if s := spreadText(&got.Spread); s != tc.want {
				t.Errorf("%q, want %q", s, tc.want)
			}
		})
	}
}

// Without a runway, or its wind, there is nothing to tell.
func TestSpreadWithout(t *testing.T) {
	t.Parallel()

	p := openedPlanner(t, opening{Name: exampleFile, With: nil})
	when := june20(14, 0)

	air := airOf(264, 10, 15, 1018)
	air.Others = []*airfieldAir{airOf(174, 20, 15, 1018)}

	got := fieldIn(t, p, RoleTo, &FieldPick{End: "26"}, air, reportsOf(t, when, "", "", ""))
	if s := spreadText(&got.Spread); s != "0-20" {
		t.Fatal(s)
	}

	p.mine.Runways = []MyRunway{
		{Code: "EDFE", Name: "", LengthM: 900, Surface: distances.Paved},
	}

	got = fieldIn(t, p, RoleTo, nil, air, reportsOf(t, when, "", "", ""))
	if got.Sums.Ends[0].CrossKt != nil || spreadText(&got.Spread) != "" ||
		got.Spread.Across == nil {
		t.Errorf("%+v", got.Spread)
	}

	still := fieldIn(t, p, RoleTo, nil, nil, reportsOf(t, when, "", "", ""))
	if still.Spread.Across == nil || still.Spread.Words == nil || still.Day != nil {
		t.Errorf("%+v", still.Spread)
	}
}

// A runway that is too short in a model's wind isn't told, as the forecast's
// isn't by the compass.
func TestSpreadShort(t *testing.T) {
	t.Parallel()

	for runways, want := range map[string]string{
		"08 1400 asphalt,17 1400 asphalt": "ICON-EU favours 17",
		"08 1400 asphalt,17 400 asphalt":  "",
	} {
		p := openedPlanner(t, opening{Name: exampleFile, With: nil})
		p.flights[0].Head.To.Runways = runways

		air := airOf(264, 10, 15, 1018)
		air.Others = []*airfieldAir{airOf(174, 12, 15, 1018)}
		air.Others[0].Of = models()[1]

		got := fieldIn(t, p, RoleTo, nil, air, reportsOf(t, june20(14, 0), "", "", ""))
		if s := strings.Join(got.Spread.Words, "; "); s != want || got.Sums.Ends[0].Name != "26" {
			t.Errorf("%s: %q, want %q", runways, s, want)
		}
	}
}

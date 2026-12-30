package webplan

import (
	"fmt"
	"strings"
	"testing"
)

// crossedText is which runways of a field are over the limit.
func crossedText(f *PlanField) string {
	out := make([]string, 0, len(f.OverCross))

	for i, over := range f.OverCross {
		if over != nil {
			out = append(out, f.Sums.Ends[i].Name)
		}
	}

	return strings.Join(out, " ")
}

// The crosswind, or that in gusts, is over the pilot's own limit by the figures
// shown, and at the limit it is within it. Without one all is as before.
func TestCrossLimit(t *testing.T) {
	t.Parallel()

	for name, tc := range map[string]struct {
		deg, kt, gust any
		limitKt       int
		picks         *FieldPicks
		from, to      string
		note          string
	}{
		// From 320 with 12, gusts 20, it is 6 and 10 from the right on runway 29
		// of EDKB, and 10 and 17 on the 26 of EDFE.
		"no limit": {320, 12, 20, 0, nil, "", "", ""},
		"at it":    {320, 12, 20, 17, nil, "", "", ""},
		"one, in gusts": {
			320, 12, 20, 16, nil, "", "26 08", "Crosswind at EDFE is over your 16 kt.",
		},
		"at one, in gusts": {
			320, 12, 20, 10, nil, "", "26 08 08R 26L", "Crosswind at EDFE is over your 10 kt.",
		},
		"both": {
			320, 12, 20, 9, nil, "29 11", "26 08 08R 26L",
			"Crosswind at EDKB and EDFE is over your 9 kt.",
		},
		"without gusts": {
			320, 12, nil, 9, nil, "", "26 08 08R 26L", "Crosswind at EDFE is over your 9 kt.",
		},
		"calm": {280, 0, 30, 1, nil, "", "", ""},
	} {
		p, air := windPlanner(t, tc.deg, tc.kt, tc.gust)
		takeMine(t, p, fmt.Sprintf(`{"distances":[{"name":"Diamond DA40D","registration":"D-EXXX",`+
			`"takeoffM":0,"landingM":0,"crossLimitKt":%d}]}`, tc.limitKt))

		got, err := p.plan(FlightArg{Flight: p.flights[0].Head.ID, Air: air, Fields: tc.picks})
		if err != nil {
			t.Fatal(err)
		}

		if from, to := crossedText(&got.Fields[0]), crossedText(&got.Fields[1]); from != tc.from ||
			to != tc.to || got.CrossLimitKt != tc.limitKt ||
			(len(got.Fields[0].OverCross) == 0) != (tc.limitKt == 0) {
			t.Errorf("%s: %q, %q of %d", name, from, to, got.CrossLimitKt)
		}

		if text := textOf(got.Notes, "Crosswind"); text != tc.note {
			t.Errorf("%s: %q", name, text)
		}

		// In still air there is no wind to be over it.
		still := planOf(t, p, 0, Picks{})
		if crossedText(&still.Fields[0])+crossedText(&still.Fields[1]) != "" {
			t.Errorf("%s: %v in still air", name, still.Fields[0].OverCross)
		}
	}
}

// limited is the example's planner with a limit for the crosswind.
func limited(tb testing.TB, limitKt int) *Planner {
	tb.Helper()

	p := openedPlanner(tb, opening{Name: exampleFile, With: nil})
	takeMine(tb, p, fmt.Sprintf(`{"distances":[{"name":"Diamond DA40D","registration":"D-EXXX",`+
		`"takeoffM":0,"landingM":0,"crossLimitKt":%d}]}`, limitKt))

	return p
}

// Whatever wind counts for the length, one of another source that is more across
// is told, and that it is only for a time.
func TestCrossLimitOfEach(t *testing.T) {
	t.Parallel()

	const forATime = "For a time crosswind may be over your 12 kt, by the TAF"

	p, when := limited(t, 12), june20(14, 0)

	for _, tc := range []struct {
		why        string
		air        *airfieldAir
		metar, taf string
		// over is what is said of runway 29 of EDKB, "-" for nothing.
		over, forATime string
	}{
		{"within", airOf(270, 10, 15, 1018), "29008KT", "28007KT", "-", ""},
		{
			"a stronger METAR, with more from ahead", airOf(270, 10, 15, 1018), "34018G28KT", "28007KT",
			"METAR EDXA: 14 kt from the right, 21 in gusts", "",
		},
		{
			"beside a calm", airOf(0, 0, 15, 1018), "20015KT", "",
			"METAR EDXA: 15 kt from the left", "",
		},
		{
			"the most of several", airOf(230, 20, 15, 1018), "29003KT", "35030KT",
			"TAF EDXA: 26 kt from the right", "",
		},
		{"the one that counts", airOf(290, 20, 15, 1018), "20015KT", "35030KT", "", ""},
		{
			"from any side beside a tailwind", airOf(110, 5, 15, 1018), "VRB08G15KT", "",
			"METAR EDXA: 8 kt from any side, 15 in gusts", "",
		},
		{
			"as it turns", airOf(290, 8, 15, 1018), "29010G20KT 250V330", "",
			"METAR EDXA: up to 13 kt across, as it turns 250° to 330°", "",
		},
		{
			"as it turns through north, all across", airOf(290, 8, 15, 1018), "32014KT 280V030", "",
			"METAR EDXA: up to 14 kt across, as it turns 280° to 030°", "",
		},
		{
			"as it turns, but within", airOf(290, 8, 15, 1018), "29010KT 250V330", "", "-", "",
		},
		{
			"for a time", airOf(290, 8, 15, 1018), "29008KT", "28007KT TEMPO 2013/2018 01025G40KT",
			"-", forATime,
		},
		{
			"for a time in gusts, from any side", airOf(290, 8, 15, 1018), "",
			"28007KT PROB30 2013/2018 VRB05G20KT", "-", forATime,
		},
		{
			"for a time, but within", airOf(290, 8, 15, 1018), "", "28007KT TEMPO 2013/2018 29040KT",
			"-", "",
		},
		{
			"for a time, and else, too", airOf(290, 8, 15, 1018), "",
			"01018KT TEMPO 2013/2018 01025G40KT", "", "",
		},
	} {
		got := fieldIn(t, p, RoleFrom, &FieldPick{End: "29"}, tc.air,
			reportsOf(t, when, "201350Z", tc.metar, tc.taf))

		over := "-"
		if one := got.OverCross[0]; one != nil {
			over = spaced(*one)
		}

		said := ""
		if one := got.CrossForATime; one != nil {
			said = spaced(one.Words)
		}

		if over != tc.over || said != tc.forATime {
			t.Errorf("%s: %q, %q", tc.why, over, said)
		}
	}
}

// Of a wind from any side all of it may be across.
func TestCrossLimitOfAnySide(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		metar   string
		limitKt int
		want    bool
	}{
		{"VRB03KT", 3, false},
		{"VRB04KT", 3, true},
		{"VRB03G12KT", 11, true},
		{"VRB03G12KT", 12, false},
	} {
		got := fieldIn(t, limited(t, tc.limitKt), RoleFrom, &FieldPick{End: "29"},
			airOf(290, 5, 15, 1018), reportsOf(t, june20(14, 0), "201350Z", tc.metar, ""))
		if one := got.OverCross[0]; (one != nil && *one == "") != tc.want {
			t.Errorf("%+v: %t", tc, !tc.want)
		}
	}
}

// What the page stored before there was a limit is read as before, and one that
// can't be is left out as other figures are.
func TestCrossLimitOfMine(t *testing.T) {
	t.Parallel()

	p := New("test")
	takeMine(t, p, `{"distances":[
		{"name":"A","registration":"","takeoffM":600,"landingM":0},
		{"name":"B","registration":"","takeoffM":0,"landingM":0,"crossLimitKt":1},
		{"name":"C","registration":"","takeoffM":0,"landingM":0,"crossLimitKt":99},
		{"name":"D","registration":"","takeoffM":0,"landingM":0,"crossLimitKt":100},
		{"name":"E","registration":"","takeoffM":0,"landingM":0,"crossLimitKt":-1},
		{"name":"F","registration":"","takeoffM":0,"landingM":0,"crossLimitKt":15.5}
	]}`)

	if got := fmt.Sprint(p.mine.Distances); got != "[{A  600 0 0} {B  0 0 1} {C  0 0 99}]" {
		t.Error(got)
	}
}

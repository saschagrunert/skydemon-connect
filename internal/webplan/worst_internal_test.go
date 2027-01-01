package webplan

import (
	"fmt"
	"math/rand/v2"
	"reflect"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/distances"
)

// reportsOf are a METAR and a TAF of EDXA, "" for none, that count at an
// airfield at a time, by the groups behind their times.
func reportsOf(
	tb testing.TB,
	when time.Time,
	observed, metarGroups, tafGroups string,
) *fieldReports {
	tb.Helper()

	out := &fieldReports{At: &when}
	from := station{Code: "EDXA", Name: "Testing", AwayM: 1852 * 5, Known: true}

	if metarGroups != "" {
		one := readMETAR("EDXA", "EDXA "+observed+" "+metarGroups, when)
		if one == nil {
			tb.Fatalf("no METAR: %s", metarGroups)
		}

		out.METAR = &shownReport{report: &report{METAR: one}, Of: from, Counts: true}
	}

	if tafGroups != "" {
		one, ok := readTAF("EDXA", tafText("2012/2118 "+tafGroups), when)
		if !ok {
			tb.Fatalf("no TAF: %s", tafGroups)
		}

		out.TAF = &shownReport{report: &report{TAF: one}, Of: from, Counts: true}
	}

	return out
}

// airOf is a model's air at the ground.
func airOf(deg, kt int, tempC, qnh float64) *airfieldAir {
	return &airfieldAir{
		TempC: &tempC,
		QNH:   &qnh,
		Wind:  &distances.Wind{Deg: deg, Kt: kt},
		Of:    models()[0],
		Near:  true,
	}
}

// The example's DA40 D takes off at EDKB, 800 m, and lands at EDFE.
const (
	takeoffKg = 1050
	landingKg = 1040
)

// fieldIn is the takeoff or the landing of the example's flight in an air.
func fieldIn(
	tb testing.TB,
	p *Planner,
	role FieldRole,
	pick *FieldPick,
	air *airfieldAir,
	reports *fieldReports,
) PlanField {
	tb.Helper()

	picked := p.flights[0].pick(Picks{})
	figures := p.figuresOf(picked)

	if role == RoleFrom {
		return p.fieldOf(role, &picked.Flight.Head.From, pick, "", takeoffKg, figures, air, reports)
	}

	return p.fieldOf(role, &picked.Flight.Head.To, pick, "", landingKg, figures, air, reports)
}

// Which weather counts, what is needed in it, and what is said.
func TestWorst(t *testing.T) {
	t.Parallel()

	p := openedPlanner(t, opening{Name: exampleFile, With: nil})
	when := june20(14, 0)
	isa := func(deg, kt int) *airfieldAir { return airOf(deg, kt, 15, 1018) }

	for _, tc := range []struct {
		why        string
		role       FieldRole
		pick       string
		air        *airfieldAir
		metar, taf string
		// want is the runway, whose wind, head and cross, need and left, then
		// what is said, each behind a "|".
		want string
	}{
		{
			"both are better", RoleFrom, "", isa(290, 5), "29006KT 15/ Q1018", "28007KT",
			"29 ICON-D2 5/0 510 290|29",
		},
		{
			"a little worse, for nothing", RoleFrom, "", isa(290, 10), "", "28007KT",
			"29 TAF EDXA 7/-1 500 300|29",
		},
		{
			"warmer", RoleFrom, "", airOf(290, 10, 20, 1018), "28007KT 22/ Q1016", "",
			"29 METAR EDXA 7/-1 530 270|29|Worse than ICON-D2's 290° 10 kt|22 °C by METAR",
		},
		{
			"from any side", RoleFrom, "", isa(290, 10), "", "VRB03KT",
			"29 TAF EDXA 0/0 520 280||! Worse than ICON-D2's 290° 10 kt",
		},
		{
			"across", RoleTo, "26", airOf(270, 12, 16, 1018), "26008KT 17/ Q1017", "19014G25KT",
			"26 TAF EDXA 4/-13 660 500|26|! Worse than ICON-D2's 270° 12 kt|17 °C by METAR",
		},
		{
			"the other way", RoleTo, "08", airOf(270, 12, 16, 1018), "26008KT 17/ Q1017",
			"19014G25KT", "08 ICON-D2 -12/-1 0 0|26|17 °C by METAR",
		},
		{
			"for a time", RoleTo, "26", airOf(270, 12, 16, 1018), "26008KT 17/ Q1017",
			"19014G25KT TEMPO 2013/2015 17012KT",
			"26 TAF EDXA 4/-13 660 500|26|! Worse than ICON-D2's 270° 12 kt|17 °C by METAR|" +
				"For a time it may need 740 m, by the TAF",
		},
		{
			"for a time, more than there is", RoleFrom, "29", airOf(290, 5, 35, 995), "",
			"28007KT PROB40 TEMPO 2013/2015 11006KT",
			"29 ICON-D2 5/0 630 170|29|! For a time it may need 850 m, more than there is, by the TAF",
		},
		{
			"for a time, beyond the handbook", RoleFrom, "29", isa(290, 5), "",
			"28007KT TEMPO 2013/2015 11015KT",
			"29 ICON-D2 5/0 510 290|29|! For a time tailwind beyond the handbook, by the TAF",
		},
		{
			"for a time, but better", RoleFrom, "29", isa(290, 5), "",
			"28007KT TEMPO 2013/2015 29025KT", "29 ICON-D2 5/0 510 290|29",
		},
		{
			"against each other, a little", RoleFrom, "", isa(290, 5), "", "11006KT",
			"11 ICON-D2 -5/0 670 130||! Opposite to the TAF's 110° 6 kt",
		},
		{
			"against each other, picked", RoleFrom, "29", isa(290, 5), "", "11006KT",
			"29 TAF EDXA -6/0 700 100||! Opposite to ICON-D2's 290° 5 kt",
		},
		{
			"against each other, but straight across", RoleFrom, "", isa(30, 8), "21008KT", "",
			"11 METAR EDXA -1/8 570 230||Opposite to ICON-D2's 030° 8 kt",
		},
		{
			"almost straight across, by both", RoleFrom, "", isa(30, 8), "01008KT", "",
			"11 METAR EDXA -1/-8 570 230||Worse than ICON-D2's 030° 8 kt",
		},
		{
			"almost straight across, the other end", RoleFrom, "29", isa(30, 8), "01008KT", "",
			"29 ICON-D2 -1/8 570 230|",
		},
		{
			"far from the same, but not against each other", RoleFrom, "", isa(50, 10), "35010KT", "",
			"11 METAR EDXA -5/-9 670 130||! Headwind in ICON-D2's 050° 10 kt",
		},
		{
			"becoming worse", RoleFrom, "", isa(290, 10), "", "29010KT BECMG 2013/2015 29002KT",
			"29 TAF EDXA 2/0 520 280||! Worse than ICON-D2's 290° 10 kt",
		},
		{
			"was worse, becoming better", RoleFrom, "", isa(290, 10), "",
			"29002KT BECMG 2013/2015 29010KT",
			"29 TAF EDXA 2/0 520 280||! Worse than ICON-D2's 290° 10 kt",
		},
		{
			"a wind not known", RoleFrom, "", isa(290, 10), "/////KT 15/ Q1018", "///02KT",
			"29 ICON-D2 10/0 500 300|29",
		},
		{
			"too much to say", RoleFrom, "", isa(290, 10), "240P49MPS 15/ Q1018", "",
			"29 ICON-D2 10/0 500 300|29",
		},
		{
			"cooler, and with more pressure", RoleFrom, "", isa(290, 10), "29010KT 05/ Q1030", "",
			"29 ICON-D2 10/0 500 300|29",
		},
		{
			"worse than a calm", RoleFrom, "29", isa(0, 0), "11004KT 15/ Q1018", "",
			"29 METAR EDXA -4/0 640 160||! Worse than the calm of ICON-D2",
		},
	} {
		got := fieldIn(t, p, tc.role, &FieldPick{End: tc.pick}, tc.air,
			reportsOf(t, when, "201350Z", tc.metar, tc.taf))
		if text := countedText(&got); text != tc.want {
			t.Errorf("%s:\n %s, not\n %s", tc.why, text, tc.want)
		}
	}
}

// While the TAF's wind changes, the runways may not count the same one of it.
func TestWorstChanges(t *testing.T) {
	t.Parallel()

	const turning = "14014KT BECMG 2013/2016 26020G30KT"

	p := openedPlanner(t, opening{Name: exampleFile, With: nil})
	when := june20(14, 0)
	isa := func(deg, kt int) *airfieldAir { return airOf(deg, kt, 15, 1018) }

	for _, tc := range []struct {
		why, pick string
		air       *airfieldAir
		metar     string
		taf       string
		want      string
	}{
		{
			"turning around", "11", isa(200, 5), "", turning,
			"Changes from 140° 14 kt to 260° 20 kt by 16:00Z",
		},
		{
			"turning around, the other runway", "29", isa(200, 5), "", turning,
			"Changes from 140° 14 kt to 260° 20 kt by 16:00Z",
		},
		{
			"from any side", "29", isa(290, 10), "", "VRB03KT BECMG 2013/2016 26020KT",
			"Changes from 3 kt from any side to 260° 20 kt by 16:00Z",
		},
		{
			"from a calm", "29", isa(290, 10), "", "00000KT BECMG 2013/2016 26020KT",
			"Changes from calm to 260° 20 kt by 16:00Z",
		},
		{"the same for both", "29", isa(20, 30), "", "29010KT BECMG 2013/2016 20010KT", ""},
		{"not yet", "29", isa(200, 5), "", "14014KT BECMG 2015/2016 26020KT", ""},
		{"only for a time", "29", isa(200, 5), "", "14014KT TEMPO 2013/2016 26020KT", ""},
		{"of two sources", "29", isa(260, 20), "14014KT 15/ Q1018", "", ""},
		{"without any wind", "29", nil, "", turning, ""},
	} {
		got := fieldIn(t, p, RoleFrom, &FieldPick{End: tc.pick}, tc.air,
			reportsOf(t, when, "201350Z", tc.metar, tc.taf))
		if text := spaced(got.Changes); text != tc.want {
			t.Errorf("%s: %q, not %q", tc.why, text, tc.want)
		}
	}
}

// countedText is what a field tells of its runway, see TestWorst.
func countedText(f *PlanField) string {
	end := &f.Sums.Ends[0]
	out := fmt.Sprintf("%s %s %d/%d %d %d|%s", end.Name, f.Counted[0].By, *end.HeadKt,
		*end.CrossKt, end.NeedM, end.LeftM, f.Best)

	said := func(one *WorseWind) string {
		switch {
		case one == nil:
			return ""
		case one.Clear:
			return "|! " + spaced(one.Words)
		}

		return "|" + spaced(one.Words)
	}

	out += said(f.Worse)
	if f.TempBy != "" {
		out += fmt.Sprintf("|%d °C by %s", *f.TempC, f.TempBy)
	}

	return out + said(f.ForATime)
}

// Whatever the winds, no runway has a better figure than by any source alone,
// and without a report all is as the model has it.
func TestWorstNeverBetter(t *testing.T) {
	t.Parallel()

	p := openedPlanner(t, opening{Name: exampleFile, With: nil})
	when := june20(14, 0)
	r := rand.New(rand.NewPCG(1, 2)) //nolint:gosec // the same made-up winds each time

	needs := func(f *PlanField) map[string]int {
		out := map[string]int{}

		for _, end := range f.Sums.Ends {
			out[end.Name] = end.NeedM
			// Without a figure, as if it needed the most.
			if end.Verdict == distances.None {
				out[end.Name] = 1 << 20
			}
		}

		return out
	}

	for range 300 {
		wind := func() (int, int) { return 10 + r.IntN(36)*10, r.IntN(20) }
		deg, kt := wind()
		air := airOf(deg, kt, float64(r.IntN(35)), float64(990+r.IntN(45)))
		mDeg, mKt := wind()
		tDeg, tKt := wind()
		tempC, qnh := r.IntN(35), 990+r.IntN(45)
		metarText := fmt.Sprintf("%03d%02dKT %02d/ Q%04d", mDeg, max(mKt, 1), tempC, qnh)
		tafWind := fmt.Sprintf("%03d%02dKT", tDeg, max(tKt, 1))

		for _, role := range []FieldRole{RoleFrom, RoleTo} {
			all := fieldIn(t, p, role, nil, air, reportsOf(t, when, "201350Z", metarText, tafWind))
			counted := needs(&all)

			for _, alone := range []*airfieldAir{
				air,
				airOf(mDeg, max(mKt, 1), float64(tempC), float64(qnh)),
				airOf(tDeg, max(tKt, 1), *air.TempC, *air.QNH),
			} {
				one := fieldIn(t, p, role, nil, alone, &fieldReports{})
				for name, need := range needs(&one) {
					if counted[name] < need {
						t.Fatalf("%s %s: %d, but %d in %v (%s, %s)", role, name, counted[name],
							need, *alone.Wind, metarText, tafWind)
					}
				}
			}

			if all.Best != "" && *endNamed(&all, all.Best).HeadKt <= 0 {
				t.Errorf("%s: best with a tailwind", all.Best)
			}
		}
	}
}

func endNamed(f *PlanField, name string) *distances.EndSums {
	for i := range f.Sums.Ends {
		if f.Sums.Ends[i].Name == name {
			return &f.Sums.Ends[i]
		}
	}

	return nil
}

// A report that doesn't count changes nothing: too far away, too much higher,
// or observed too long before.
func TestWorstNotCounted(t *testing.T) {
	t.Parallel()

	p := openedPlanner(t, opening{Name: exampleFile, With: nil})
	when, air := june20(14, 0), airOf(290, 10, 15, 1013)
	air.Rain = new(1.0)
	alone := fieldIn(t, p, RoleFrom, nil, air, &fieldReports{At: &when})

	field := &p.flights[0].Head.From

	for _, tc := range []struct {
		why    string
		of     station
		counts bool
	}{
		{"its own", station{Own: true}, true},
		{"15 NM", station{AwayM: 15 * 1852, ElevationFt: field.ElevationFt}, true},
		{"more", station{AwayM: 15*1852 + 1, ElevationFt: field.ElevationFt}, false},
		{"500 ft higher", station{ElevationFt: new(*field.ElevationFt + 500)}, true},
		{"501 ft higher", station{ElevationFt: new(*field.ElevationFt + 501)}, false},
		{"501 ft lower", station{ElevationFt: new(*field.ElevationFt - 501)}, false},
		{"not known how high", station{}, false},
	} {
		if got := tc.of.near(field); got != tc.counts {
			t.Errorf("%s: %v", tc.why, got)
		}
	}

	far := reportsOf(t, when, "201350Z", "11008KT SN 30/ Q0990", "11008KT SN")
	far.METAR.Counts, far.TAF.Counts = false, false

	for why, reports := range map[string]*fieldReports{
		"far away": far,
		"long ago": reportsOf(t, when, "201229Z", "11008KT SN 30/ Q0990", ""),
		"later":    reportsOf(t, when, "201531Z", "11008KT SN 30/ Q0990", ""),
	} {
		got := fieldIn(t, p, RoleFrom, nil, air, reports)
		got.METAR, got.TAF = nil, nil

		if !reflect.DeepEqual(got, alone) {
			t.Errorf("%s: %+v", why, got)
		}
	}

	if got := fieldIn(t, p, RoleFrom, nil, air,
		reportsOf(t, when, "201230Z", "11008KT 30/ Q0990", "")); got.TempBy != "METAR" {
		t.Errorf("90 min: %+v", got)
	}

	// Without the model's wind there is nothing to compare.
	air.Wind = nil

	got := fieldIn(t, p, RoleFrom, nil, air, reportsOf(t, when, "201350Z", "11008KT", "11008KT"))
	if len(got.Counted) != 0 || got.Sums.Ends[0].HeadKt != nil || got.TAF == nil {
		t.Errorf("no wind of the model's: %+v", got)
	}
}

// What falls is told by whoever has it.
func TestWorstHints(t *testing.T) {
	t.Parallel()

	p := openedPlanner(t, opening{Name: exampleFile, With: nil})
	when := june20(14, 0)

	for _, tc := range []struct {
		rain       float64
		metar, taf string
		want       string
	}{
		{0, "29006KT", "29006KT", ""},
		{1, "", "", "Rain is forecast."},
		{0, "29006KT -SHRA", "29006KT", "Rain is reported."},
		{0, "29006KT RERA", "", "Rain is reported."},
		{0, "29006KT VCSH VCTS BLSN FG", "29006KT TS", ""},
		{0, "", "29006KT TEMPO 2013/2015 TSRA", "Rain is forecast."},
		{0, "", "29006KT TEMPO 2015/2016 TSRA", ""},
		{0, "", "29006KT BECMG 2013/2015 SN", "Snow is forecast."},
		{1, "29006KT RASN", "", "Snow is reported."},
		{0, "29006KT GR", "29006KT RA", "Rain is forecast."},
	} {
		air := airOf(290, 10, 15, 1013)
		air.Rain = &tc.rain

		got := fieldIn(t, p, RoleFrom, nil, air, reportsOf(t, when, "201350Z", tc.metar, tc.taf))
		if got.Hint != tc.want {
			t.Errorf("%v, %s, %s: %q, not %q", tc.rain, tc.metar, tc.taf, got.Hint, tc.want)
		}
	}
}

// The winds of all runways, with their gusts, and what isn't said twice.
func TestWorstWinds(t *testing.T) {
	t.Parallel()

	p := openedPlanner(t, opening{Name: exampleFile, With: nil})
	when := june20(14, 0)
	air := airOf(270, 12, 16, 1018)
	air.Gust = new(18.2)

	text := func(f *PlanField) string {
		out := make([]string, 0, len(f.Counted))

		for i, one := range f.Counted {
			from, gust, across := "any", "-", "-"
			if one.From != nil {
				from = strconv.Itoa(*one.From)
			}

			if one.GustKt != nil {
				gust = strconv.Itoa(*one.GustKt)
			}

			if len(f.CrossGustKt) > 0 && f.CrossGustKt[i] != nil {
				across = strconv.Itoa(*f.CrossGustKt[i])
			}

			out = append(out, fmt.Sprintf("%s %s/%d %s %s %s", f.Sums.Ends[i].Name, from, one.Kt,
				gust, across, one.By))
		}

		return strings.Join(out, ", ")
	}

	got := fieldIn(t, p, RoleTo, &FieldPick{End: "26"}, air, &fieldReports{})
	if s := text(&got); s != "26 270/12 18 2 ICON-D2, 08 270/12 18 -2 ICON-D2, "+
		"08R 270/12 18 -1 ICON-D2, 26L 270/12 18 1 ICON-D2" {
		t.Error(s)
	}

	got = fieldIn(t, p, RoleTo, &FieldPick{End: "26"}, air,
		reportsOf(t, when, "201350Z", "26008KT", "19014G25KT CAVOK"))
	if s := text(&got); s != "26 190/14 25 -24 TAF EDXA, 08 270/12 18 -2 ICON-D2, "+
		"08R 270/12 18 -1 ICON-D2, 26L 190/14 25 -24 TAF EDXA" {
		t.Error(s)
	}

	if s := got.TAF.Said; s != "wind as above, CAVOK" {
		t.Errorf("TAF: %s", s)
	}

	got = fieldIn(t, p, RoleTo, &FieldPick{End: "26"}, air,
		reportsOf(t, when, "201350Z", "VRB03KT CAVOK", "27014G18KT CAVOK"))
	if s := text(&got); s != "26 any/3 3 - METAR EDXA, 08 270/14 18 -2 TAF EDXA, "+
		"08R 270/14 18 -1 TAF EDXA, 26L any/3 3 - METAR EDXA" {
		t.Error(s)
	}

	if s := spaced(got.METAR.Said + "; " + got.TAF.Said); s !=
		"wind as above, CAVOK; 270° 14 kt, gusts 18, CAVOK" {
		t.Errorf("said: %s", s)
	}

	// Gusts of little more than the wind aren't beside the compass, so the
	// line has them.
	got = fieldIn(t, p, RoleTo, &FieldPick{End: "08"}, air,
		reportsOf(t, when, "201350Z", "", "27014G18KT CAVOK"))
	if s := spaced(got.TAF.Said); s != "270° 14 kt, gusts 18, CAVOK" {
		t.Errorf("little gusts: %s", s)
	}

	// The wind that counts is the one it becomes, not the one it says first.
	got = fieldIn(t, p, RoleTo, &FieldPick{End: "26"}, air,
		reportsOf(t, when, "201350Z", "", "27014KT CAVOK BECMG 2013/2015 27004KT"))
	if s := spaced(got.TAF.Said); s != "270° 14 kt, CAVOK. By 15:00Z 270° 4 kt" ||
		got.Counted[0].Kt != 4 {
		t.Errorf("becoming: %s, %d kt", s, got.Counted[0].Kt)
	}
}

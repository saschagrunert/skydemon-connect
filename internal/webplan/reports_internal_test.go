package webplan

import (
	"errors"
	"fmt"
	"reflect"
	"slices"
	"strconv"
	"strings"
	"testing"
	"time"
)

// answerOfReport is what metars.eu answers with a report: more than its text,
// which is all that is read.
func answerOfReport(station, text string) []byte {
	return fmt.Appendf(nil, `[{"station":%q,"rawText":%q,"windSpeedKt":99,"clouds":[{"base":1}]}]`,
		station, text)
}

// takeReport has p read what came for a station: "" is a 404.
func takeReport(
	tb testing.TB,
	p *Planner,
	kind ReportKind,
	code, text string,
	got time.Time,
) {
	tb.Helper()

	arg := ReportArg{Kind: kind, Station: code, Status: http200, Got: got.UnixMilli()}
	data := answerOfReport(code, text)

	if text == "" {
		arg.Status, data = http404, []byte(`{"error":"none"}`)
	}

	_, err := p.report(arg, data)
	if err != nil {
		tb.Fatal(err)
	}
}

// askedText are the asks of a plan that its airfields may take, e.g. "metar EDKB, taf EDFE".
func askedText(plan *Plan) string {
	var out []string

	for _, one := range plan.Asks {
		if one.For == ForField {
			out = append(out, string(one.Kind)+" "+one.Station)
		}
	}

	return strings.Join(out, ", ")
}

// planAt is the example's flight planned at now, leaving at off: it lands 38
// min later or so.
func planAt(tb testing.TB, p *Planner, off, now time.Time) Plan {
	tb.Helper()

	got, err := p.plan(FlightArg{
		Flight: p.flights[0].Head.ID, Now: now.UnixMilli(),
		Air: &Air{Winds: p.forecasts[0].Head.ID, Departure: off.UnixMilli()},
	})
	if err != nil {
		tb.Fatal(err)
	}

	return got
}

// reportedPlanner has the example's flight and a forecast for it.
func reportedPlanner(tb testing.TB) *Planner {
	tb.Helper()

	p := openedPlanner(tb, opening{Name: exampleFile, With: nil})
	airIn(tb, p, exampleAt(14, 0), exampleAt(10, 42), turning)

	return p
}

const (
	fairMETAR = " 201320Z 29006KT 9999 FEW042 15/08 Q1018 NOSIG"
	fairTAF   = " 201100Z 2012/2118 28007KT 9999 SCT040"
)

// What is asked for step by step, with what is known by then: a small airfield
// without reports costs one request, and then has the nearest station's.
func TestReportSteps(t *testing.T) {
	t.Parallel()

	p := reportedPlanner(t)
	now, off := exampleAt(13, 42), exampleAt(14, 0)

	step := func(want string) Plan {
		t.Helper()

		got := planAt(t, p, off, now)
		if s := askedText(&got); s != want {
			t.Errorf("asks %q, not %q", s, want)
		}

		return got
	}

	// EDDF is the alternate nearby, which EDFE has the reports of, too, where it
	// has none.
	got := step("metar EDKB, metar EDFE, taf EDFE, metar EDDF, taf EDDF")
	if want := "https://metars.eu/api/metars/EDKB"; got.Asks[0].URL != want {
		t.Errorf("%s, not %s", got.Asks[0].URL, want)
	}

	if want := "https://metars.eu/api/tafs/EDFE"; got.Asks[2].URL != want {
		t.Errorf("%s, not %s", got.Asks[2].URL, want)
	}

	takeReport(t, p, KindMETAR, "EDKB", "", now)

	got = step("metar EDDK, taf EDDK, metar EDFE, taf EDFE, metar EDDF, taf EDDF")
	if one := got.Fields[0]; one.METAR != nil || one.TAF != nil {
		t.Errorf("shown before it is there: %+v", one)
	}

	takeReport(t, p, KindMETAR, "EDDK", "METAR EDDK"+fairMETAR, now)
	takeReport(t, p, KindTAF, "EDDK", "TAF EDDK"+fairTAF, now)
	takeReport(t, p, KindMETAR, "EDFE", "METAR EDFE"+fairMETAR, now)
	takeReport(t, p, KindTAF, "EDFE", "", now)

	step("taf EDDF")

	takeReport(t, p, KindTAF, "EDDF", "TAF EDDF"+fairTAF, now)

	got = step("")

	text := func(one *FieldReport) string {
		nm := "own"
		if one.NM != nil {
			nm = strconv.Itoa(*one.NM)
		}

		return fmt.Sprintf("%s (%s) %s %v %s: %s", one.Name, one.Station, nm, one.Counts, one.Head,
			spaced(one.Said))
	}

	for _, tc := range []struct {
		got  *FieldReport
		want string
	}{
		{got.Fields[0].METAR, "Cologne Bonn (EDDK) 6 true METAR 13:20Z: 290° 6 kt, " +
			"10 km or more, few clouds 4,200 ft, 15 °C, 1018 hPa"},
		{got.Fields[0].TAF, "Cologne Bonn (EDDK) 6 true TAF: 280° 7 kt, 10 km or more, " +
			"scattered clouds 4,000 ft"},
		{got.Fields[1].METAR, "Frankfurt-Egelsbach (EDFE) own true METAR 13:20Z: 290° 6 kt, " +
			"10 km or more, few clouds 4,200 ft, 15 °C, 1018 hPa"},
		{got.Fields[1].TAF, "Frankfurt Main (EDDF) 4 true TAF: 280° 7 kt, 10 km or more, " +
			"scattered clouds 4,000 ft"},
	} {
		// The turning wind of the forecast is from the east.
		want := strings.ReplaceAll(tc.want, "290° 6 kt", "wind as above")
		if s := text(tc.got); s != tc.want && s != want &&
			s != strings.ReplaceAll(tc.want, "280° 7 kt", "wind as above") {
			t.Errorf("%s, not %s", s, tc.want)
		}
	}

	if want := []SentPart{{Text: "METAR EDDK" + fairMETAR, Now: false}}; !slices.Equal(
		got.Fields[0].METAR.Sent, want) {
		t.Errorf("sent %+v", got.Fields[0].METAR.Sent)
	}

	if want := []SentPart{{Text: "TAF EDDK" + fairTAF, Now: true}}; !slices.Equal(
		got.Fields[0].TAF.Sent, want) {
		t.Errorf("sent %+v", got.Fields[0].TAF.Sent)
	}

	if at := got.Fields[0].At; at == nil || *at != off.UnixMilli() {
		t.Errorf("at %v", at)
	}

	// Each is old after its own time, and stays shown while a new one is
	// asked for.
	for _, tc := range []struct {
		minutes int
		want    string
	}{
		{9, ""},
		{10, "metar EDDK, metar EDFE"},
		{29, "metar EDDK, metar EDFE"},
		{30, "metar EDDK, taf EDDK, metar EDFE, taf EDDF"},
		{60, "metar EDKB, metar EDDK, taf EDDK, metar EDFE, taf EDFE, taf EDDF"},
	} {
		now, off = exampleAt(13, 42+tc.minutes), exampleAt(14, tc.minutes)
		if got = step(tc.want); got.Fields[0].METAR == nil || got.Fields[1].TAF == nil {
			t.Errorf("after %d min nothing is shown", tc.minutes)
		}
	}
}

// When what is asked for and shown: by the time of the flight, not by a
// request, so that a takeoff that is moved needs none.
func TestReportHours(t *testing.T) {
	t.Parallel()

	p := reportedPlanner(t)
	off := exampleAt(14, 0)
	plan := planAt(t, p, off, off)

	// It lands the minutes shown later, as the page says above the drawing.
	lands := time.UnixMilli(*plan.Fields[1].At).Sub(off)
	if shown := time.Duration(*plan.Flown.Minutes) * time.Minute; lands != shown {
		t.Errorf("lands after %s, not %s", lands, shown)
	}

	// Of the alternate nearby, which EDFE may come to take.
	const there = ", metar EDDF, taf EDDF"

	for _, tc := range []struct {
		why  string
		now  time.Time
		want string
	}{
		{"30 h before the first is there", off.Add(-30 * time.Hour), "taf EDKB"},
		{"earlier", off.Add(-30*time.Hour - time.Minute), ""},
		{"30 h before both are", off.Add(lands - 30*time.Hour), "taf EDKB, taf EDFE"},
		{"3 h before", off.Add(-3 * time.Hour), "metar EDKB, metar EDFE, taf EDFE" + there},
		{"a little more", off.Add(-3*time.Hour - time.Minute), "taf EDKB, taf EDFE, taf EDDF"},
		{"30 min after the takeoff", off.Add(30 * time.Minute), "metar EDKB, metar EDFE, taf EDFE" + there},
		{"later", off.Add(31 * time.Minute), "metar EDFE, taf EDFE" + there},
		{
			"30 min after the landing", off.Add(lands + 30*time.Minute - time.Second),
			"metar EDFE, taf EDFE" + there,
		},
		{"long after", off.Add(lands + 31*time.Minute), ""},
	} {
		got := planAt(t, p, off, tc.now)
		if s := askedText(&got); s != tc.want {
			t.Errorf("%s: %q, not %q", tc.why, s, tc.want)
		}
	}

	// Once a small airfield is known to have no METAR, it has no TAF either,
	// also for a takeoff that no METAR is asked for.
	early := reportedPlanner(t)
	takeReport(t, early, KindMETAR, "EDKB", "", off.Add(-5*time.Hour))

	again := planAt(t, early, off, off.Add(-5*time.Hour))
	if s := askedText(&again); s != "taf EDDK, taf EDFE, taf EDDF" {
		t.Errorf("without a METAR: %q", s)
	}

	// In still air nothing is asked for, and nothing shown.
	still, err := p.plan(FlightArg{Flight: p.flights[0].Head.ID, Now: off.UnixMilli()})
	if err != nil || still.Asks == nil || len(still.Asks) > 0 || still.Fields[0].At != nil {
		t.Errorf("still air: %+v, %v", still.Asks, err)
	}

	// A TAF that ends before is none: the next station's is looked for.
	now := exampleAt(10, 42)
	takeReport(t, p, KindTAF, "EDFE", "TAF EDFE 200800Z 2009/2014 28007KT CAVOK", now)

	got := planAt(t, p, off, now.Add(time.Minute))
	if s := askedText(&got); s != "taf EDKB, taf EDDF" || got.Fields[1].TAF != nil {
		t.Errorf("a short TAF: %q", s)
	}

	got = planAt(t, p, off.Add(-50*time.Minute), now.Add(time.Minute))
	if got.Fields[1].TAF == nil {
		t.Error("the same one for an earlier takeoff isn't shown")
	}

	// A METAR of long ago is none, also one that got as old here.
	takeReport(
		t,
		p,
		KindMETAR,
		"EDFE",
		"METAR EDFE 201200Z 28007KT CAVOK 15/ Q1018",
		exampleAt(13, 55),
	)

	// By its day alone one of the month before is ahead.
	takeReport(t, p, KindMETAR, "EDKB", "METAR EDKB 010650Z 28007KT CAVOK 15/ Q1018",
		exampleAt(13, 55))

	got = planAt(t, p, off, exampleAt(14, 0))
	if one := got.Fields[0].METAR; one != nil {
		t.Errorf("of another day: %+v", one)
	}

	for minute, want := range map[int]bool{0: true, 1: false} {
		got = planAt(t, p, off, exampleAt(14, minute))
		if (got.Fields[1].METAR != nil) != want {
			t.Errorf("a METAR 2 h %d min old: %v", minute, got.Fields[1].METAR)
		}
	}
}

// Which stations are tried: its own, then the nearest that may have reports,
// three at most, within 30 NM, also over 180°.
func TestReportStations(t *testing.T) {
	t.Parallel()

	const head = "airports\t2026-06-20\n"

	for _, tc := range []struct {
		why, file string
		field     Airfield
		lat, lon  float64
		want      string
	}{
		{
			"the nearest first", "M\tEDXC\tC\t49.8\t7.0\t\nA\tEDXA\tA\t50.0\t7.0\t\n" +
				"M\tEDXB\tB\t50.1\t7.0\t\nM\tEDXD\tD\t50.3\t7.0\t\nM\tEDXE\tE\t50.4\t7.0\t\n",
			Airfield{ID: "EDXA", Coded: true},
			50, 7, "EDXA? EDXB EDXC",
		},
		{
			"it is one itself", "M\tEDXA\tA\t50.0\t7.0\t\nM\tEDXB\tB\t50.1\t7.0\t\n",
			Airfield{ID: "EDXA", Coded: true},
			50, 7, "EDXA EDXB",
		},
		{
			"without a code", "M\tEDXB\tB\t50.1\t7.0\t\n",
			Airfield{ID: "Strip", Coded: false},
			50, 7, "EDXB",
		},
		{
			"a code of another kind", "M\tEDXB\tB\t50.1\t7.0\t\n",
			Airfield{ID: "X1", Coded: true},
			50, 7, "EDXB",
		},
		{
			"30 NM", "M\tEDXB\tB\t50.4990\t7.0\t\nM\tEDXC\tC\t50.5010\t7.0\t\n",
			Airfield{ID: "EDXA", Coded: true},
			50, 7, "EDXA? EDXB",
		},
		{
			"over 180°", "M\tNFXB\tB\t-17.0\t-179.9\t\n",
			Airfield{ID: "NFXA", Coded: true},
			-17, 179.9, "NFXA? NFXB",
		},
		{"none before the airports are read", "", Airfield{ID: "EDXA", Coded: true}, 50, 7, "EDXA?"},
	} {
		p := New("test")

		if tc.file != "" {
			read, err := readPlaces([]byte(head + tc.file))
			if err != nil {
				t.Fatal(err)
			}

			p.places = read
		}

		var got []string

		for _, one := range p.stationsOf(&tc.field, tc.lat, tc.lon) {
			code := one.Code
			if !one.Known {
				code += "?"
			}

			got = append(got, code)
		}

		if s := strings.Join(got, " "); s != tc.want {
			t.Errorf("%s: %s, not %s", tc.why, s, tc.want)
		}
	}
}

// What an answer may be, and that what is kept of one reads the same again.
func TestReportAnswers(t *testing.T) {
	t.Parallel()

	const good = "METAR EDXA 201320Z 29006KT CAVOK 15/08 Q1018"

	for _, tc := range []struct {
		why    string
		status int
		data   []byte
		// want is "read", "none" or the problem.
		want string
	}{
		{"a METAR", 200, answerOfReport("EDXA", good), "read"},
		{"a SPECI", 200, answerOfReport("EDXA", "SPECI EDXA 201320Z 29006KT"), "read"},
		{"without its kind", 200, answerOfReport("EDXA", "EDXA 201320Z 29006KT="), "read"},
		{"a corrected one", 200, answerOfReport("EDXA", "METAR COR EDXA 201320Z 29006KT"), "read"},
		{"more than one", 200, []byte(`[{"station":"EDXA","rawText":"` + good + `"},{}]`), "read"},
		{"404", 404, []byte(`{"error":"none"}`), "none"},
		{"an empty list", 200, []byte("[]"), "none"},
		{"NIL", 200, answerOfReport("EDXA", "METAR EDXA 201320Z NIL"), "none"},
		{"no time", 200, answerOfReport("EDXA", "METAR EDXA 29006KT CAVOK 15/08"), "none"},
		{"no such time", 200, answerOfReport("EDXA", "METAR EDXA 201360Z 29006KT"), "none"},
		{"no text", 200, []byte(`[{"station":"EDXA"}]`), "none"},
		{"another's text", 200, answerOfReport("EDXA", "METAR EDXB 201320Z 29006KT"), "none"},
		{"markup", 200, answerOfReport("EDXA", "<img src=x onerror=alert(1)>"), "none"},
		{"too long", 200, answerOfReport("EDXA", good+strings.Repeat(" RA", 200)), "none"},
		{"control characters", 200, []byte(`[{"station":"EDXA","rawText":"` + good + `\u0007"}]`), "none"},
		{"another's", 200, answerOfReport("EDXB", good), "report-answer"},
		{"no list", 200, []byte(`{"station":"EDXA"}`), "report-answer"},
		{"HTML", 200, []byte("<!doctype html>"), "report-answer"},
		{"nothing", 200, nil, "report-answer"},
		{"cut", 200, answerOfReport("EDXA", good)[:40], "report-answer"},
		{"too deep", 200, []byte(strings.Repeat("[", 200)), "report-answer"},
		{"too large", 200, make([]byte, mostReport+1), "too-large"},
		{"429", 429, nil, "report-answer"},
		{"500", 500, nil, "report-answer"},
		{"no status", 0, nil, "report-answer"},
	} {
		p, got := New("test"), exampleAt(13, 42)
		arg := ReportArg{Kind: KindMETAR, Station: "EDXA", Status: tc.status, Got: got.UnixMilli()}

		read, err := p.report(arg, tc.data)
		have := p.reports[reportKey{KindMETAR, "EDXA"}]

		said := "none"
		if problem, ok := errors.AsType[*problemError](err); ok {
			said = string(problem.Code)

			if have != nil {
				t.Errorf("%s: kept", tc.why)
			}
		} else if have.METAR != nil {
			said = "read"
		}

		if said != tc.want || (read.Kept != "") != (tc.want == "read") {
			t.Errorf("%s: %s, not %s, keeps %q", tc.why, said, tc.want, read.Kept)
		}

		if tc.want != "read" {
			continue
		}

		again := New("test")

		twice, err := again.report(arg, []byte(read.Kept))
		if err != nil || twice != read ||
			!reflect.DeepEqual(again.reports[reportKey{KindMETAR, "EDXA"}], have) {
			t.Errorf("%s: read again %+v, %v", tc.why, twice, err)
		}
	}

	for _, arg := range []ReportArg{
		{Kind: "sigmet", Station: "EDXA"},
		{Kind: KindTAF, Station: "edxa"},
		{Kind: KindTAF, Station: "ED/A"},
		{Kind: KindTAF, Station: "1234"},
		{Kind: KindTAF, Station: "EDXAB"},
		{Kind: KindTAF, Station: ""},
	} {
		_, err := New("test").report(arg, nil)

		problem, ok := errors.AsType[*problemError](err)
		if !ok || problem.Code != ProblemBadCall {
			t.Errorf("%+v: %v", arg, err)
		}
	}
}

// Only so many are kept: the oldest go.
func TestReportsKept(t *testing.T) {
	t.Parallel()

	p := New("test")

	for i := range mostReports + 2 {
		code := fmt.Sprintf("ED%02d", i)
		takeReport(t, p, KindMETAR, code, "METAR "+code+fairMETAR, exampleAt(13, i))
	}

	if n := len(p.reports); n != mostReports {
		t.Errorf("%d kept", n)
	}

	for code, want := range map[string]bool{"ED01": false, "ED02": true, "ED49": true} {
		if _, got := p.reports[reportKey{KindMETAR, code}]; got != want {
			t.Errorf("%s: %v", code, got)
		}
	}
}

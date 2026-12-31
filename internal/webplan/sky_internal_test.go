package webplan

import (
	"fmt"
	"strconv"
	"strings"
	"testing"
)

// skyText is what a sky has, e.g. "look 900 5000: ceiling 900 ft (below 1,500 ft
// for VFR)", with "-" for not known, or none.
func skyText(sky *FieldSky) string {
	figure := func(v *int) string {
		if v == nil {
			return "-"
		}

		return strconv.Itoa(*v)
	}

	out := string(sky.State) + " " + figure(sky.CeilingFt) + " " + figure(sky.VisibilityM)

	marks := make([]string, len(sky.Marks))
	for i, one := range sky.Marks {
		marks[i] = one.Words
		if one.Than != "" {
			marks[i] += " (" + one.Than + ")"
		}
	}

	if len(marks) > 0 {
		out += ": " + strings.Join(marks, "; ")
	}

	return strings.ReplaceAll(out, nbsp, " ")
}

// What is marked of the reports that count, at 14:00Z.
func TestSky(t *testing.T) {
	t.Parallel()

	const (
		vfr   = "ceiling 900 ft (below 1,500 ft for VFR)"
		storm = "thunderstorm"
	)

	for _, tc := range []struct{ why, metar, taf, want string }{
		{"no report", "", "", "unknown - -"},
		{"fine", "29006KT 9999 FEW042 15/08 Q1018", "28007KT 9999 SCT040", "fine - 10000"},
		{"CAVOK", "", "28007KT CAVOK", "fine - 10000"},
		{"just at the minima", "29006KT 5000 BKN015", "", "fine 1500 5000"},
		{
			"below both", "29006KT 3000 FEW004 BKN009 OVC020", "",
			"look 900 3000: " + vfr + "; visibility 3 km (below 5 km for VFR)",
		},
		{"the worse of both", "29006KT 9999 BKN030", "28007KT 6000 OVC009", "look 900 6000: " + vfr},
		{
			"less to a side", "29006KT 9999 1500SW FEW030", "",
			"look - 1500: visibility 1.5 km (below 5 km for VFR)",
		},
		{"miles", "29006KT 2SM OVC030", "", "look 3000 3218: visibility 3.2 km (below 5 km for VFR)"},
		// As roughly as the report's line has them, never to the metre.
		{
			"under a part of a mile", "29006KT M1/4SM OVC030", "",
			"look 3000 401: visibility 400 m (below 5 km for VFR)",
		},
		{"a part of a mile", "", "28007KT 1/2SM OVC030", "look 3000 804: visibility 800 m (below 5 km for VFR)"},
		{
			"fog", "00000KT 0000 FG VV001", "",
			"look 100 0: ceiling 100 ft (below 1,500 ft for VFR); " +
				"visibility under 50 m (below 5 km for VFR)",
		},
		{
			"on the ground", "00000KT 9999 OVC000", "",
			"look 0 10000: ceiling under 100 ft (below 1,500 ft for VFR)",
		},
		{"it becomes so", "", "28007KT 9999 SCT040 BECMG 2013/2015 BKN009", "look 900 10000: " + vfr},
		{
			"for a time", "", "28007KT 9999 SCT040 TEMPO 2012/2016 3000 TSRA BKN009",
			"look - 10000: ceiling 900 ft for a time (below 1,500 ft for VFR); " +
				"visibility 3 km for a time (below 5 km for VFR); " + storm + " for a time",
		},
		{
			"less for a time", "", "28007KT 9999 BKN009 TEMPO 2012/2016 BKN004",
			"look 900 10000: ceiling 900 ft, 400 ft for a time (below 1,500 ft for VFR)",
		},
		{"more for a time", "", "28007KT 9999 BKN009 TEMPO 2012/2016 BKN012", "look 900 10000: " + vfr},
		{"at another time", "", "28007KT 9999 SCT040 TEMPO 2016/2018 3000 TSRA BKN009", "fine - 10000"},
		{
			"there and for a time", "29006KT 9999 TS FEW030CB", "28007KT 9999 SCT040 PROB40 2012/2016 TSRA",
			"look - 10000: " + storm,
		},
		{"nearby", "29006KT 9999 VCTS FEW030CB", "", "look - 10000: " + storm + " nearby"},
		// Words that aren't ICAO's pairs still tell of one.
		{"nearby, with rain", "29006KT 9999 VCTSRA BKN030CB", "", "look 3000 10000: " + storm + " nearby"},
		{"with drizzle", "29006KT 9999 TSDZ BKN030CB", "", "look 3000 10000: " + storm},
		{"with rain and drizzle", "29006KT 9999 +TSRADZ BKN030CB", "", "look 3000 10000: " + storm},
		{"with fog", "29006KT 9999 TSFG BKN030CB", "", "look 3000 10000: " + storm},
		{"with rain and mist", "29006KT 9999 -TSRABR BKN030CB", "", "look 3000 10000: " + storm},
		{"with what a station left out", "29006KT 9999 TS// BKN030CB", "", "look 3000 10000: " + storm},
		// Other words that begin as one: a station that sees none, and what a
		// remark has of when one began and ended.
		{"no sensor", "29006KT 10SM TSNO CLR", "", "fine - 10000"},
		{"a word of its own", "29006KT 9999 TSTM BKN030", "", "fine 3000 10000"},
		{"when it began", "29006KT 9999 TSB12 BKN030", "", "fine 3000 10000"},
		{"when it ended", "29006KT 9999 TSE12 BKN030", "", "fine 3000 10000"},
		{
			"at times, in a TAF whose times aren't sure", "",
			"28007KT 9999 SCT040 PROB40 TEMPO 2014/2016 3000 TSRA BKN008CB TEMPO 2016/2020 FM1700 4000",
			"look - -: " + storm + " for a time",
		},
		{
			"all the time, in a TAF whose times aren't sure", "",
			"28007KT 9999 TSRA SCT040CB TEMPO 2016/2020 FM1700 4000", "look - -: " + storm,
		},
		{"a TAF whose times aren't sure", "", "28007KT 9999 SCT040 TEMPO 2016/2020 FM1700 4000", "unknown - -"},
		{"nothing measured", "29006KT //// //////", "", "unknown - -"},
		{"a ceiling of unknown height", "29006KT 9999 OVC///", "", "unknown - 10000"},
		{"and a TAF that has none", "29006KT 9999 OVC///", "28007KT 9999 SCT040", "unknown - 10000"},
		{"not measured, but a TAF", "29006KT 9999 //////", "28007KT 9999 SCT040", "fine - 10000"},
		{"only a cumulonimbus", "29006KT 9999 //////CB", "", "unknown - 10000"},
		{"a cumulonimbus beside others", "29006KT 9999 SCT040 //////CB", "", "fine - 10000"},
		{"nothing said of clouds", "29006KT 9999 15/08 Q1018", "", "unknown - 10000"},
	} {
		reports := reportsOf(t, june20(14, 0), "201320Z", tc.metar, tc.taf)

		p := New("test")
		minima := p.minimaOf(RulesVFR)

		sky := reports.sky(&Airfield{}, &minima)
		if got := skyText(&sky); got != tc.want {
			t.Errorf("%s: %q, not %q", tc.why, got, tc.want)
		}
	}
}

// A report has to name only the clouds below 5,000 ft: with a higher minimum
// the ceiling is known only of one that names it, or a clear sky.
func TestSkyAboveWhatIsTold(t *testing.T) {
	t.Parallel()

	const high, told = 8000, 5000

	for _, tc := range []struct {
		minimum     int
		metar, want string
	}{
		{high, "9999 BKN060", "look 6000 10000: ceiling 6,000 ft (below your 8,000 ft)"},
		{high, "9999 FEW030 BKN090", "fine 9000 10000"},
		{high, "CAVOK", "unknown - 10000"},
		{high, "9999 NSC", "unknown - 10000"},
		{high, "9999 FEW030", "unknown - 10000"},
		{high, "9999 SKC", "fine - 10000"},
		{high, "9999 NCD", "fine - 10000"},
		{high, "10SM CLR", "fine - 10000"},
		{told, "CAVOK", "fine - 10000"},
		{told, "9999 NSC", "fine - 10000"},
		{told, "9999 FEW030", "fine - 10000"},
	} {
		reports := reportsOf(t, june20(14, 0), "201320Z", "29006KT "+tc.metar, "")

		sky := reports.sky(&Airfield{}, &PlanMinima{CeilingFt: tc.minimum, OwnCeiling: true})
		if got := skyText(&sky); got != tc.want {
			t.Errorf("%s over %d ft: %q, not %q", tc.metar, tc.minimum, got, tc.want)
		}
	}
}

// What a report has to name ends 5,000 ft above its station: above an airfield
// that lies higher than that, so much lower.
func TestSkyAboveWhatIsToldAtStation(t *testing.T) {
	t.Parallel()

	const (
		minimum = 4800
		unknown = "unknown - 10000"
		fine    = "fine - 10000"
	)

	for _, tc := range []struct {
		field, station int
		metar, want    string
	}{
		{800, 300, "CAVOK", unknown},
		{800, 300, "9999 NSC", unknown},
		{800, 300, "9999 FEW030", unknown},
		{800, 300, "9999 BKN049", "look 4400 10000: ceiling 4,400 ft (below your 4,800 ft)"},
		{800, 300, "9999 BKN053", "fine 4800 10000"},
		{800, 300, "9999 SKC", fine},
		// 5,000 ft above the station are just the minimum above the airfield.
		{500, 300, "CAVOK", fine},
		{501, 300, "CAVOK", unknown},
		// A station above the airfield names what is still higher.
		{300, 800, "CAVOK", fine},
	} {
		reports := reportsOf(t, june20(14, 0), "201320Z", "29006KT "+tc.metar, "")
		field := &Airfield{ElevationFt: &tc.field}

		one := reports.METAR
		one.Of.ElevationFt, one.Of.AwayM = &tc.station, 5*1852
		one.Counts = one.Of.near(field)

		sky := reports.sky(field, &PlanMinima{CeilingFt: minimum, OwnCeiling: true})
		if got := skyText(&sky); got != tc.want {
			t.Errorf("%s at %d ft, station at %d ft: %q, not %q", tc.metar, tc.field,
				tc.station, got, tc.want)
		}
	}
}

// A METAR of long before says nothing of then, not even of a thunderstorm.
func TestSkyOfOldMETAR(t *testing.T) {
	t.Parallel()

	reports := reportsOf(t, june20(14, 0), "201220Z", "29006KT 3000 TSRA BKN009", "")

	sky := reports.sky(&Airfield{}, &PlanMinima{CeilingFt: 1500, VisibilityM: 5000})
	if got := skyText(&sky); got != "unknown - -" {
		t.Error(got)
	}
}

// The clouds of a station are nearer to an airfield above it, and never told as
// farther from one below it. Of one too far away only a thunderstorm counts.
func TestSkyOfStation(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		why             string
		field, station  int
		away            float64
		metar, wantText string
	}{
		{"higher", 750, 300, 5, "29006KT 9999 BKN019", "look 1400 10000: ceiling 1,400 ft"},
		{"lower", 300, 750, 5, "29006KT 9999 BKN014", "look 1400 10000: ceiling 1,400 ft"},
		{"in the clouds", 750, 300, 5, "29006KT 9999 BKN003", "look 0 10000: ceiling under 100 ft"},
		{"too high", 900, 300, 5, "29006KT 0900 BKN003", "unknown - -"},
		{"far", 300, 300, 22, "29006KT 0900 TSRA BKN003", "look - -: thunderstorm at EDXA, 22 NM away"},
	} {
		reports := reportsOf(t, june20(14, 0), "201320Z", tc.metar, "")
		field := &Airfield{ElevationFt: &tc.field}

		one := reports.METAR
		one.Of.ElevationFt, one.Of.AwayM = &tc.station, tc.away*1852
		one.Counts = one.Of.near(field)

		sky := reports.sky(field, &PlanMinima{CeilingFt: 1500, VisibilityM: 5000})
		if got, _, _ := strings.Cut(skyText(&sky), " ("); got != tc.wantText {
			t.Errorf("%s: %q, not %q", tc.why, got, tc.wantText)
		}
	}
}

// The pilot's own minima count for all rules, those of VFR only for that.
func TestMinima(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		mine  string
		rules Rules
		want  PlanMinima
	}{
		{"", RulesVFR, PlanMinima{1500, 5000, false, false}},
		{"", RulesIFR, PlanMinima{}},
		{"", RulesMixed, PlanMinima{}},
		{`{"ceilingFt":2000,"visibilityM":8000}`, RulesVFR, PlanMinima{2000, 8000, true, true}},
		{`{"ceilingFt":600,"visibilityM":0}`, RulesVFR, PlanMinima{600, 5000, true, false}},
		{`{"ceilingFt":600,"visibilityM":0}`, RulesIFR, PlanMinima{600, 0, true, false}},
		{
			`{"ceilingFt":10001,"visibilityM":0},{"ceilingFt":-1,"visibilityM":0},` +
				`{"ceilingFt":0,"visibilityM":10001},{"ceilingFt":0,"visibilityM":-1},7`,
			RulesIFR,
			PlanMinima{},
		},
	} {
		p := New("test")
		takeMine(t, p, `{"minima":[`+tc.mine+`]}`)

		if got := p.minimaOf(tc.rules); got != tc.want {
			t.Errorf("%s for %s: %+v, not %+v", tc.mine, tc.rules, got, tc.want)
		}
	}

	// Nobody reports more than 10 km, or 6 miles.
	for _, one := range []string{"CAVOK", "9999 SCT040", "P6SM SKC", "10SM SKC"} {
		reports := reportsOf(t, june20(14, 0), "201320Z", "29006KT "+one, "")

		sky := reports.sky(&Airfield{}, &PlanMinima{VisibilityM: 10000})
		if got := skyText(&sky); got != "fine - 10000" {
			t.Errorf("%s: %q", one, got)
		}
	}

	// Without a figure below it nothing is marked.
	reports := reportsOf(t, june20(14, 0), "201320Z", "29006KT 0900 BKN003", "")

	sky := reports.sky(&Airfield{}, &PlanMinima{})
	if got := skyText(&sky); got != "fine 300 900" {
		t.Error(got)
	}
}

// The note has each airfield once, first of what to look at, and the plan has
// the pilot's minima.
func TestNoteOfWeather(t *testing.T) {
	t.Parallel()

	p := reportedPlanner(t)
	takeMine(t, p, `{"minima":[{"ceilingFt":1000,"visibilityM":0}]}`)

	now, off := exampleAt(13, 42), exampleAt(14, 0)
	sayAll := func(from, to string) Plan {
		t.Helper()

		takeReport(t, p, KindMETAR, "EDKB", "EDKB 201320Z "+from, now)
		takeReport(t, p, KindTAF, "EDKB", "", now)
		takeReport(t, p, KindMETAR, "EDFE", "EDFE 201320Z "+to, now)
		takeReport(t, p, KindTAF, "EDFE", "", now)

		return planAt(t, p, off, now)
	}

	got := sayAll("29006KT 9999 FEW042 15/08 Q1018", "29006KT 9999 FEW042 15/08 Q1018")
	if text := noteOf(got.Notes, NoteWeather); text != "" || got.Minima.CeilingFt != 1000 {
		t.Errorf("%q, %+v", text, got.Minima)
	}

	got = sayAll("29006KT 9999 TSRA BKN012 15/08 Q1018", "29006KT 3000 BKN009 15/08 Q1018")

	const want = "EDKB: thunderstorm. EDFE: ceiling 900 ft, visibility 3 km."

	text := strings.ReplaceAll(noteOf(got.Notes, NoteWeather), nbsp, " ")
	if text != want {
		t.Errorf("%q", text)
	}

	if one := got.Fields[1].Sky.Marks[0]; one.Than != "below your 1,000"+nbsp+"ft" {
		t.Errorf("%+v", one)
	}
}

// noteOf is the text of the note of a code, "" for none.
func noteOf(notes []Note, code NoteCode) string {
	for _, one := range notes {
		if one.Code == code {
			return one.Text
		}
	}

	return ""
}

// One airfield that a flight starts and ends at is told once where the weather
// is the same, and one without a name as in any sentence.
func TestNoteOfWeatherOnce(t *testing.T) {
	t.Parallel()

	field := func(role FieldRole, code, words string) PlanField {
		return PlanField{
			Role: role, Airfield: Airfield{ID: code, Coded: code != ""},
			Sky: FieldSky{State: SkyLook, Marks: []SkyMark{{Words: words}}},
		}
	}

	var got string

	weatherNote([]PlanField{
		field(RoleFrom, "EDKB", "thunderstorm"), field(RoleTo, "EDKB", "thunderstorm"),
		field(RoleAlternate, "", "ceiling 900 ft"),
	}, func(_ NoteCode, _ bool, format string, args ...any) { got = fmt.Sprintf(format, args...) })

	if got != "EDKB: thunderstorm. The alternate: ceiling 900 ft." {
		t.Error(got)
	}
}

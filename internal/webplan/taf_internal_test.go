package webplan

import (
	"strings"
	"testing"
	"time"
)

// tafText is a TAF of EDXA with the words behind its time.
func tafText(rest string) string { return "TAF EDXA 201100Z " + rest }

// june20 is a time of the tests' day, more hours for the next ones.
func june20(hour, minute int) time.Time {
	return time.Date(2026, 6, 20, hour, minute, 0, 0, time.UTC)
}

// markedOf are the parts of a TAF as sent, a "*" before each that applies.
func markedOf(one *taf, at time.Time) string {
	out := make([]string, 0, len(one.Parts))

	now := one.at(at)
	for i := range one.Parts {
		mark := ""
		if now.Marked[i] {
			mark = "*"
		}

		out = append(out, mark+one.Parts[i].Text)
	}

	return strings.Join(out, "|")
}

func TestTAFs(t *testing.T) {
	t.Parallel()

	const (
		fair   = "2012/2118 28007KT 9999 SCT040 BECMG 2018/2020 25008KT"
		fog    = "2006/2112 05004KT 0400 FG VV001 BECMG 2008/2010 3000 BR BKN006 BECMG 2011/2013 9999 NSW SCT020"
		stormy = "2012/2118 19014G25KT 9999 SCT045 TEMPO 2014/2018 25025G40KT " +
			"3000 TSRA BKN025CB PROB30 TEMPO 2015/2017 1500 +TSRAGR"
		american = "2012/2118 21012G20KT P6SM BKN040 FM201500 26015G28KT 3SM +TSRA " +
			"OVC020CB WS020/24045KT FM201900 30008KT P6SM SKC"
	)

	for _, tc := range []struct {
		text         string
		hour, minute int
		want         string
	}{
		{fair, 14, 36, "280° 7 kt, 10 km or more, scattered clouds 4,000 ft"},
		{fair, 17, 59, "280° 7 kt, 10 km or more, scattered clouds 4,000 ft"},
		{fair, 18, 0, "280° 7 kt, 10 km or more, scattered clouds 4,000 ft. By 20:00Z 250° 8 kt"},
		{fair, 19, 59, "280° 7 kt, 10 km or more, scattered clouds 4,000 ft. By 20:00Z 250° 8 kt"},
		{fair, 20, 0, "250° 8 kt, 10 km or more, scattered clouds 4,000 ft"},
		// A little before it starts, its first part counts.
		{fair, 10, 0, "280° 7 kt, 10 km or more, scattered clouds 4,000 ft"},

		{fog, 7, 0, "050° 4 kt, 400 m, fog, vertical visibility 100 ft"},
		{fog, 10, 30, "050° 4 kt, 3 km, mist, broken clouds 600 ft"},
		{
			fog, 12, 0, "050° 4 kt, 3 km, mist, broken clouds 600 ft. " +
				"By 13:00Z 10 km or more, weather ends, scattered clouds 2,000 ft",
		},
		{fog, 14, 0, "050° 4 kt, 10 km or more, scattered clouds 2,000 ft"},

		{
			stormy, 15, 30, "190° 14 kt, gusts 25, 10 km or more, scattered clouds 4,500 ft. " +
				"At times 250° 25 kt, gusts 40, 3 km, thunderstorm with rain, broken CB 2,500 ft. " +
				"30 % chance at times 1.5 km, thunderstorm with heavy rain and hail",
		},
		{stormy, 18, 0, "190° 14 kt, gusts 25, 10 km or more, scattered clouds 4,500 ft"},

		{american, 14, 59, "210° 12 kt, gusts 20, over 9.6 km, broken clouds 4,000 ft"},
		{
			american, 15, 0, "260° 15 kt, gusts 28, 4.8 km, thunderstorm with heavy rain, " +
				"overcast CB 2,000 ft, wind shear",
		},
		{american, 20, 0, "300° 8 kt, over 9.6 km, clear sky"},

		// What CAVOK leaves, and what replaces it.
		{
			"2012/2118 VRB02KT CAVOK BECMG 2013/2014 3000 BR", 15, 0,
			"variable 2 kt, 3 km, mist, no significant clouds",
		},
		{
			"2012/2118 VRB02KT CAVOK BECMG 2013/2014 -RA", 15, 0,
			"variable 2 kt, 10 km or more, light rain, no significant clouds",
		},
		{
			"2012/2118 VRB02KT CAVOK BECMG 2013/2014 BKN020", 15, 0,
			"variable 2 kt, 10 km or more, broken clouds 2,000 ft",
		},
		{
			"2012/2118 VRB02KT 3000 RA BKN010 BECMG 2013/2014 CAVOK", 15, 0,
			"variable 2 kt, CAVOK",
		},
		{
			"2012/2118 VRB02KT 3000 RA BKN010 BECMG 2013/2014 6000", 15, 0,
			"variable 2 kt, 6 km, rain, broken clouds 1,000 ft",
		},
		{
			"2012/2118 28007KT 9999 NSC PROB30 2014/2016 TSRA PROB40 2014/2016 3000 BR " +
				"INTER 2014/2016 SHRA RMK 300101", 15, 0,
			"280° 7 kt, 10 km or more, no significant clouds. " +
				"30 % chance of thunderstorm with rain. 40 % chance: 3 km, mist. " +
				"At times rain showers. More: remarks",
		},
		{
			"2012/2118 28007KT 9999 XYZ TEMPO 2014/2016 ABC DEF GHI", 15, 0,
			"280° 7 kt, 10 km or more, clouds not read. More: words not read",
		},
		{
			"2012/2118 28007KT 9999 NSC TX25/2014Z TNM01/2104Z TEMPO 2014/2016 ABC", 15, 0,
			"280° 7 kt, 10 km or more, no significant clouds. At times “ABC”",
		},
		// Times nobody can be sure of.
		{fair + " TEMPO 4000", 15, 0, "not all of its times read, see the text"},
		{"2012/2118 28007KT CAVOK TEMP0 2014/2016 TSRA", 15, 0, "not all of its times read, see the text"},
		{"2012/2118 28007KT CAVOK FM1500 TSRA", 15, 0, "not all of its times read, see the text"},
		{"2012/2118 28007KT CAVOK FM202500 TSRA", 15, 0, "not all of its times read, see the text"},
		{"2012/2118 28007KT CAVOK FM201560 TSRA", 15, 0, "not all of its times read, see the text"},
		{"2012/2118 28007KT CAVOK PROB20 2014/2016 TSRA", 15, 0, "not all of its times read, see the text"},
		{"2012/2118 28007KT CAVOK BECMG 2414/2416 TSRA", 15, 0, "not all of its times read, see the text"},
		{"2012/2118 28007KT CAVOK TEMPO 2016/2014 TSRA", 15, 0, "not all of its times read, see the text"},
		{"2012/2118 28007KT CAVOK TEMPO", 15, 0, "not all of its times read, see the text"},
	} {
		one, ok := readTAF("EDXA", tafText(tc.text), june20(11, 10))
		if !ok {
			t.Errorf("%s: none", tc.text)

			continue
		}

		if got := spaced(one.at(june20(tc.hour, tc.minute)).words(false)); got != tc.want {
			t.Errorf("%s at %d:%02d:\n %s, not\n %s", tc.text, tc.hour, tc.minute, got, tc.want)
		}
	}
}

// The parts, and which of them apply when.
func TestTAFMarks(t *testing.T) {
	t.Parallel()

	const text = "2012/2118 28007KT CAVOK BECMG 2014/2016 25008KT TEMPO 2015/2017 RA " +
		"FM201800 31010KT CAVOK PROB30 TEMPO 2019/2021 SHRA RMK FM202000"

	one, ok := readTAF("EDXA", tafText(text), june20(11, 10))
	if !ok {
		t.Fatal("none")
	}

	marks := func(at time.Time) string {
		out := []byte(strings.Repeat(".", len(one.Parts)))

		for i, marked := range one.at(at).Marked {
			if marked {
				out[i] = '*'
			}
		}

		return string(out)
	}

	for minute, want := range map[int]string{
		12 * 60: "*.....", 14*60 - 1: "*.....", 14 * 60: "**....", 15 * 60: "***...",
		17*60 - 1: "***...", 17 * 60: "**....", 18*60 - 1: "**....", 18 * 60: "...*..",
		19 * 60: "...**.", 21*60 - 1: "...**.", 21 * 60: "...*..",
	} {
		if got := marks(june20(0, minute)); got != want {
			t.Errorf("at %d min: %s, not %s", minute, got, want)
		}
	}

	if got, want := markedOf(one, june20(19, 0)), "TAF EDXA 201100Z 2012/2118 28007KT CAVOK|"+
		"BECMG 2014/2016 25008KT|TEMPO 2015/2017 RA|*FM201800 31010KT CAVOK|"+
		"*PROB30 TEMPO 2019/2021 SHRA|RMK FM202000"; got != want {
		t.Errorf("%s, not %s", got, want)
	}
}

// The days of a TAF are the nearest ones, over the end of a month and a year.
func TestTAFDays(t *testing.T) {
	t.Parallel()

	const layout = "2006-01-02 15Z"

	for _, tc := range []struct{ got, hours, from, to string }{
		{"2026-12-31 22Z", "3118/0124", "2026-12-31 18Z", "2027-01-02 00Z"},
		{"2027-01-01 01Z", "3118/0124", "2026-12-31 18Z", "2027-01-02 00Z"},
		{"2026-12-31 23Z", "0100/0206", "2027-01-01 00Z", "2027-01-02 06Z"},
		{"2028-02-28 17Z", "2818/2924", "2028-02-28 18Z", "2028-03-01 00Z"},
		{"2026-02-28 17Z", "2818/0124", "2026-02-28 18Z", "2026-03-02 00Z"},
		{"2026-06-20 11Z", "2012/2024", "2026-06-20 12Z", "2026-06-21 00Z"},
		{"2026-06-20 11Z", "3024/3124", "", ""},
		{"2026-02-10 11Z", "3112/3118", "2026-01-31 12Z", "2026-01-31 18Z"},
		{"2026-06-20 11Z", "9999/9999", "", ""},
		{"2026-06-20 11Z", "2025/2118", "", ""},
		{"2026-06-20 11Z", "2012/2012", "", ""},
		{"2026-06-20 11Z", "2012/2313", "", ""},
	} {
		got, err := time.Parse(layout, tc.got)
		if err != nil {
			t.Fatal(err)
		}

		start, end := "", ""
		if one, ok := readTAF("EDXA", tafText(tc.hours+" CAVOK"), got); ok {
			start, end = one.From.Format(layout), one.To.Format(layout)
		}

		if start != tc.from || end != tc.to {
			t.Errorf("%s got %s: %q to %q, not %q to %q", tc.hours, tc.got, start, end,
				tc.from, tc.to)
		}
	}
}

// What is a TAF at all.
func TestTAFRead(t *testing.T) {
	t.Parallel()

	many := "TAF EDXA 201100Z 2012/2118 CAVOK" + strings.Repeat(" TEMPO 2014/2016 RA", mostParts)

	for text, want := range map[string]bool{
		"TAF EDXA 201100Z 2012/2118 CAVOK":               true,
		"TAF " + "TAF AMD EDXA 201100Z 2012/2118 CAVOK=": true,
		"TAF COR EDXA 201100Z\n 2012/2118 CAVOK":         true,
		"taf edxa 201100z 2012/2118 cavok":               true,
		"EDXA 201100Z 2012/2118 CAVOK":                   true,
		"TAF EDXB 201100Z 2012/2118 CAVOK":               false,
		"TAF EDXA 201100Z NIL":                           false,
		"TAF EDXA 201100Z 2012/2118 CNL":                 false,
		"TAF EDXA 201100Z 2012/2118":                     false,
		"TAF EDXA 2012/2118 CAVOK":                       false,
		"TAF EDXA 201100Z CAVOK 9999":                    false,
		"TAF EDXA 201100Z 2012/2118 CAV\x00OK":           false,
		"TAF EDXA 201100Z 2012/2118 CAVÖK":               false,
		"TAF":                                            false,
		"":                                               false,
		many:                                             false,
		strings.TrimSuffix(many, " TEMPO 2014/2016 RA"):  true,
		"TAF EDXA 201100Z 2012/2118" + strings.Repeat(" RA", mostTAF/3): false,
	} {
		if _, got := readTAF("EDXA", text, june20(11, 10)); got != want {
			t.Errorf("%.60q: %v", text, got)
		}
	}
}

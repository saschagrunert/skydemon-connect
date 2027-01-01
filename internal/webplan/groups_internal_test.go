package webplan

import (
	"strings"
	"testing"
	"time"
)

// spaced is a line of the page's with plain spaces and minuses, as these tests
// have them.
func spaced(s string) string {
	return strings.NewReplacer(nbsp, " ", minus, "-").Replace(s)
}

// metarGot is when the made-up METARs of the tests came.
func metarGot() time.Time { return time.Date(2026, 6, 20, 14, 0, 0, 0, time.UTC) }

// metarSaid is what is said of a METAR of EDXA behind its time.
func metarSaid(tb testing.TB, groups string) string {
	tb.Helper()

	one := readMETAR("EDXA", "METAR EDXA 201320Z "+groups, metarGot())
	if one == nil {
		tb.Fatalf("%s: no METAR", groups)
	}

	return spaced(lineOf([]spoken{{Of: one.Says, How: telling{All: true}}}))
}

func TestMETARs(t *testing.T) {
	t.Parallel()

	for groups, want := range map[string]string{
		"29006KT 9999 FEW042 15/08 Q1018 NOSIG": "290° 6 kt, 10 km or more, few clouds 4,200 ft, " +
			"15 °C, 1018 hPa",
		"AUTO VRB02KT CAVOK M01/M04 Q1031": "variable 2 kt, CAVOK, -1 °C, 1031 hPa",
		"05004KT 0300 R25/0450N FZFG VV001 M02/M03 Q1029 RESN BECMG 1500 BR": "050° 4 kt, 300 m, " +
			"freezing fog, recently snow, vertical visibility 100 ft, -2 °C, 1029 hPa. " +
			"More: RVR, trend",
		"AUTO 29006KT 9999 // BKN040/// 15/08 Q1018 RMK": "290° 6 kt, 10 km or more, broken clouds " +
			"4,000 ft, 15 °C, 1018 hPa. Not measured: weather, CB. More: remarks",
		"24018G35KT 210V280 2000 +TSRAGR SQ SCT012 BKN025CB 14/13 Q1006 TEMPO 26030G50KT": "240° " +
			"18 kt, gusts 35, 210° to 280°, 2 km, thunderstorm with heavy rain and hail, " +
			"squalls, scattered clouds 1,200 ft, broken CB 2,500 ft, 14 °C, 1006 hPa. " +
			"More: trend",
		"AUTO /////KT //// // ////// 12/09 Q////": "wind not known, visibility not known, " +
			"clouds not known, 12 °C, pressure not known. Not measured: weather",
		"22012G21KT 1 1/2SM -RA BR BKN009 OVC015 12/11 A2992 RMK AO2 SLP132 TSB05": "220° 12 kt, " +
			"gusts 21, 2.4 km, light rain, mist, broken clouds 900 ft, 12 °C, 1013 hPa. " +
			"More: remarks",
		"36004KT M1/4SM R04/1200FT FG VV002 08/08 A2999": "360° 4 kt, under 400 m, fog, " +
			"vertical visibility 200 ft, 8 °C, 1015 hPa. More: RVR",
		"270//KT 8000 4000W -XZ SCTO20 BKN030 ///// Q1013": "wind not read, “270//KT”, 8 km, " +
			"4 km in the west, “-XZ”, “SCTO20”, broken clouds 3,000 ft, " +
			"temperature not known, 1013 hPa",
		// The present weather ends where the trend begins, also with remarks.
		"29006KT 9999 NSC 15/08 Q1018 BECMG FM1500 TSRA RMK QFE998": "290° 6 kt, 10 km or more, " +
			"no significant clouds, 15 °C, 1018 hPa. More: trend, remarks",
		"RMK 29006KT 9999 NSC":      "wind not read, visibility not read, clouds not read. More: remarks",
		"29006KT 9999 FEWO42 //// ": "290° 6 kt, 10 km or more, “FEWO42”, “////”, clouds not read",
		"29006KT 9999 NSC W A B C": "290° 6 kt, 10 km or more, no significant clouds. " +
			"More: words not read",
		"29006KT 9999 NSC " + strings.Repeat("X", 13): "290° 6 kt, 10 km or more, " +
			"no significant clouds. More: words not read",
	} {
		if got := metarSaid(t, groups); got != want {
			t.Errorf("%s:\n %s, not\n %s", groups, got, want)
		}
	}
}

// Each group alone: "" is one that isn't told, and a word as sent is in “ ”.
func TestGroups(t *testing.T) {
	t.Parallel()

	for word, want := range map[string]string{
		"29006KT": "290° 6 kt", "VRB03KT": "variable 3 kt", "00000KT": "calm",
		"24018G35KT": "240° 18 kt, gusts 35", "24005MPS": "240° 10 kt",
		"240P49MPS": "240° over 95 kt", "/////KT": "wind not known", "03005KT": "030° 5 kt",
		"///05KT": "5 kt, direction not known", "24018GP99KT": "240° 18 kt, gusts over 99",
		"270//KT": "“270//KT”", "37006KT": "“37006KT”", "00006KT": "“00006KT”",
		"24018G12KT": "“24018G12KT”", "2406KT": "“2406KT”", "24006": "“24006”",
		"///P//KT": "“///P//KT”",

		"9999": "10 km or more", "0000": "under 50 m", "0300": "300 m", "0050": "50 m",
		"3500": "3.5 km", "8000": "8 km", "////": "visibility not known",
		"9999NDV": "10 km or more", "4000W": "“4000W”", "1500": "1.5 km",
		"2401": "“2401”", "0325": "“0325”", "7500": "“7500”",
		"10SM": "16 km", "P6SM": "over 9.6 km", "M1/4SM": "under 400 m", "1/2SM": "800 m",
		"3SM": "4.8 km", "3/0SM": "“3/0SM”", "5/2SM": "“5/2SM”", "0SM": "“0SM”",
		"CAVOK": "CAVOK", "CAVOKS": "“CAVOKS”",

		"NSC": "no significant clouds", "NCD": "no clouds detected", "CLR": "no clouds detected",
		"SKC": "clear sky", "FEW042": "few clouds 4,200 ft", "SCT005": "scattered clouds 500 ft",
		"BKN012": "broken clouds 1,200 ft", "OVC000": "overcast below 100 ft",
		"FEW030CB": "few CB 3,000 ft", "SCT020TCU": "scattered TCU 2,000 ft",
		"OVC020CB": "overcast CB 2,000 ft", "BKN///": "broken clouds, height not known",
		"//////CB": "CB, height not known", "//////": "clouds not known",
		"///015":    "clouds 1,500 ft, amount not known",
		"FEW013///": "few clouds 1,300 ft. Not measured: CB", "VV001": "vertical visibility 100 ft",
		"VV///": "vertical visibility not known", "VV001CB": "“VV001CB”", "FEW42": "“FEW42”",

		"15/08": "15 °C", "M05/M07": "-5 °C", "M00/": "0 °C", "15///": "15 °C",
		"/////": "temperature not known", "///": "“///”", "M//08": "“M//08”", "75/08": "“75/08”", "1/08": "“1/08”",
		"Q1018": "1018 hPa", "Q0998": "998 hPa", "A2992": "1013 hPa",
		"Q////": "pressure not known", "Q2992": "“Q2992”", "A1018": "“A1018”", "Q998": "“Q998”",

		"WS020/24045KT": "wind shear", "WS": "“WS”", "//": "Not measured: weather",
		"RERA": "recently rain", "RETSRA": "recently thunderstorm with rain",
		"REVA": "recently volcanic ash", "REVCSH": "“REVCSH”",
		"RE-RA": "“RE-RA”", "RE": "“RE”", "NSW": "weather ends",

		"RA": "rain", "-RA": "light rain", "+SHSN": "heavy snow showers", "RASN": "rain and snow",
		"-SHRA": "light rain showers", "TS": "thunderstorm", "VCTS": "thunderstorm nearby",
		"+TSRAGR": "thunderstorm with heavy rain and hail", "VCSH": "showers nearby",
		"-TSRA": "thunderstorm with light rain", "-DZ": "light drizzle", "SG": "snow grains",
		"PL": "ice pellets", "SHGS": "small hail showers", "UP": "unknown precipitation",
		"IC": "ice crystals", "BR": "mist", "FG": "fog", "FU": "smoke", "VA": "volcanic ash",
		"DU": "dust", "SA": "sand", "HZ": "haze", "BLPY": "blowing spray", "PO": "dust whirls",
		"SQ": "squalls", "FC": "funnel cloud", "+FC": "tornado or waterspout", "SS": "sandstorm",
		"DS": "duststorm", "MIFG": "shallow fog", "BCFG": "fog patches", "PRFG": "fog in part",
		"FZFG": "freezing fog", "-FZRA": "light freezing rain", "BLSN": "blowing snow",
		"DRSN": "low drifting snow", "VCBLSN": "blowing snow nearby",
		"-FZRASN": "light freezing rain and snow", "FZDZ": "freezing drizzle",

		"-BR": "“-BR”", "+TS": "“+TS”", "SH": "“SH”", "VCRA": "“VCRA”", "RARA": "“RARA”",
		"FZSN": "“FZSN”", "SHDZ": "“SHDZ”", "PY": "“PY”", "BLRA": "“BLRA”", "TSSHRA": "“TSSHRA”",
		"RASNGRGS": "“RASNGRGS”", "MIBR": "“MIBR”", "--RA": "“--RA”",

		"NOSIG": "", "AUTO": "", "COR": "", "AMD": "", "BLU": "", "TX25/2014Z": "",
		"TNM02/2104Z": "", "R25/0450N": "More: RVR", "R25L/P2000": "More: RVR",
		"R04/1200V2000FT/U": "More: RVR", "R25/////": "More: RVR",
		"R25/290050": "More: runway state", "R25/CLRD70": "More: runway state",
		"R/SNOCLO": "More: runway state", "RMK": "More: remarks", "TEMPO": "More: trend",
		"FM1530": "More: trend", "<B>": "“<B>”",
	} {
		got := spaced(lineOf([]spoken{{Of: readGroups([]string{word})}}))
		if got != want {
			t.Errorf("%s: %q, not %q", word, got, want)
		}
	}
}

// Of several words the first ones count, and what is twice is as sent.
func TestGroupsTogether(t *testing.T) {
	t.Parallel()

	for text, want := range map[string]string{
		"1 1/2SM":                "2.4 km",
		"2 3SM":                  "“2”, 4.8 km",
		"WS R25L":                "wind shear",
		"WS ALL RWY":             "wind shear",
		"WS ALL RWYS":            "“WS”, “ALL”, “RWYS”",
		"8000 4000W 1500SE":      "8 km, 4 km in the west, 1.5 km in the southeast",
		"8000 4000":              "8 km, “4000”",
		"CAVOK FEW020":           "CAVOK, “FEW020”",
		"CAVOK RA":               "CAVOK, “RA”",
		"9999 CAVOK":             "10 km or more, “CAVOK”",
		"NSC FEW020":             "no significant clouds, “FEW020”",
		"RA" + " RA":             "rain, “RA”",
		"RA NSW":                 "rain, “NSW”",
		"29006KT 30010KT":        "290° 6 kt, “30010KT”",
		"VRB03KT 210V280":        "variable 3 kt, 210° to 280°",
		"210V280":                "“210V280”",
		"29006KT 210V380":        "290° 6 kt, “210V380”",
		"Q1018 A3006":            "1018 hPa, “A3006”",
		"FEW010 BKN020 OVC030":   "few clouds 1,000 ft, broken clouds 2,000 ft",
		"BKN020 SCT035CB OVC080": "broken clouds 2,000 ft, scattered CB 3,500 ft",
		"BKN/// OVC030 OVC050":   "broken clouds, height not known, overcast 3,000 ft",
		"FEW010/// BKN020///":    "few clouds 1,000 ft, broken clouds 2,000 ft. Not measured: CB",
		"R25/0450N R07/0500N":    "More: RVR",
		"R25/0450N XX ABCD EFGH": "“XX”, “ABCD”, “EFGH”. More: RVR",
		"OVC010 FG 0300 29006KT": "290° 6 kt, 300 m, fog, overcast 1,000 ft",
	} {
		got := spaced(lineOf([]spoken{{Of: readGroups(strings.Fields(text))}}))
		if got != want {
			t.Errorf("%s: %q, not %q", text, got, want)
		}
	}
}

// A word that is cut, or has a letter changed, is never taken for another
// figure: it is told as sent, or it is a group of its own.
func TestGroupsDamaged(t *testing.T) {
	t.Parallel()

	for _, word := range []string{
		"29006KT", "24018G35KT", "24005MPS", "CAVOK", "M1/4SM", "P6SM", "FEW042", "BKN025CB",
		"VV001", "+TSRAGR", "Q1018", "A2992", "TEMPO",
	} {
		for i := range len(word) {
			cut, changed := word[:i], word[:i]+"X"+word[i+1:]

			for _, one := range []string{cut, changed, word + word} {
				got := readGroups([]string{one})
				if one != "" && len(got.Unread) == 0 && !groupsOf()[one] {
					t.Errorf("%s of %s is read: %s", one, word, got.words(telling{}))
				}
			}
		}
	}
}

// groupsOf are the parts of the words of TestGroupsDamaged that are groups of
// their own.
func groupsOf() map[string]bool {
	return map[string]bool{"2900": true, "2400": true, "BKN025": true, "+TSRA": true}
}

// FuzzReports reads any text as a METAR and as a TAF: without a panic, within
// the limits, and with every word of it still there.
func FuzzReports(f *testing.F) {
	for _, text := range []string{
		"METAR EDXA 201320Z 29006KT 9999 FEW042 15/08 Q1018 NOSIG",
		"METAR COR EDXA 201320Z AUTO /////KT //// // ////// 12/09 Q//// RMK X",
		"TAF AMD EDXA 201100Z 2012/2118 28007KT 9999 SCT040 BECMG 2018/2020 25008KT",
		"TAF EDXA 201100Z 2012/2118 28007KT P6SM FM201500 26015G28KT 1 1/2SM +TSRA OVC020CB",
		"TAF EDXA 201100Z 2012/2118 VRB02KT CAVOK PROB30 TEMPO 2015/2017 1500 +TSRAGR RMK A B",
	} {
		f.Add(text)
	}

	f.Fuzz(func(t *testing.T, text string) {
		got := metarGot()
		words := strings.Join(
			strings.Fields(strings.TrimRight(strings.ToUpper(text), "= \r\n")),
			" ",
		)

		if one := readMETAR("EDXA", text, got); one != nil {
			if one.Sent != words {
				t.Errorf("sent %q of %q", one.Sent, words)
			}

			testUnread(t, lineOf([]spoken{{Of: one.Says, How: telling{All: true}}}), one.Says)
		}

		one, ok := readTAF("EDXA", text, got)
		if !ok {
			return
		}

		parts := make([]string, 0, len(one.Parts))
		for i := range one.Parts {
			parts = append(parts, one.Parts[i].Text)
		}

		if sent := strings.Join(parts, " "); sent != words || len(parts) > mostParts {
			t.Errorf("parts %q of %q", sent, words)
		}

		for at := one.From.Add(-tafEarly); !at.After(one.To); at = at.Add(time.Hour) {
			now := one.at(at)
			if now.Steady != nil {
				testUnread(t, now.words(false), now.Steady)
			}
		}
	})
}

// testUnread checks that a line has the words nobody knows, or says that there
// are some.
func testUnread(t *testing.T, line string, says *reading) {
	t.Helper()

	for _, one := range says.Unread {
		if !strings.Contains(line, "“"+one.Word+"”") && !strings.Contains(line, "words not read") {
			t.Errorf("%q isn't in %q", one.Word, line)
		}
	}
}

package ident

import (
	"strings"
	"testing"
	"unicode"
)

func TestIdentOf(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct{ name, want string }{
		{"ECHO", "E"},
		{"NOVEMBER 1", "N1"},
		{"Sierra 2", "S2"},
		// The number may be written to the word.
		{"NOVEMBER1", "N1"},
		{"NOVEMBER2 (EDXY)", "N2"},
		{"NOVEMBER12B", "N12B"},
		{"AUTOBAHN3", "AUTO3"},
		{"AUTOBAHN2A", "AUT2A"},
		{"VP205", "VP205"},
		{"DLH4AL", "DLH4A"},
		{"KREUZUNG12345", "KREUZ"},
		{"WHISKY-1", "W1"},
		{"X-RAY", "X"},
		{"ALFA BRAVO", "AB"},
		{"Lima", "L"},
		{"ECHO 1", "E1"},
		{"1 ECHO", "1E"},
		{"Kilo 12 (EDXY)", "K12"},
		{"ECHO 2A", "E2A"},
		{"NOVEMBER 12B", "N12B"},
		{"Golf 1234A", "GOLF1"},
		{"Sierra A2", "SIERR"},
		// A word of the spelling alphabet in a name of others is a word.
		{"Victor Harbor", "VICTO"},
		{"Lima Ost", "LIMAO"},
		{"Hotel Golf 3", "HG3"},
		{"Bad Hotel", "BADHO"},
		{"AUTOKINO", "AUTOK"},
		{"KREUZUNG", "KREUZ"},
		{"D", "D"},
		{"Mühlwiese", "MUHLW"},
		{"ÄÖÜ ß", "AOUSS"},
		{"Žatec", "ZATEC"},
		// Romanian's comma below, Icelandic's eth, the Baltic languages'
		// macrons, dots, ogoneks and cedillas, Maltese's dots and h.
		{"Brașov", "BRASO"},
		{"ȘȚ șț", "STST"},
		{"Ðð", "DD"},
		{"Āā Ēē Īī Ūū", "AAEEI"},
		{"Ėė Įį Ųų", "EEIIU"},
		{"Ģģ Ķķ Ļļ Ņņ", "GGKKL"},
		{"Ħħ Ġġ Ċċ", "HHGGC"},
		{"Ķekava", "KEKAV"},
		{"Ħamrun", "HAMRU"},
		// Japanese's macrons, Vietnamese's, Esperanto's, Sami's, Welsh's
		// and Azerbaijani's letters.
		{"Ōsaka", "OSAKA"},
		{"Hà Nội", "HANOI"},
		{"Đà Nẵng", "DANAN"},
		{"ĉĝĥĵŝŭ", "CGHJS"},
		{"Ŋŧ Ŵŷ", "NTWY"},
		{"Gəncə", "GANCA"},
		// Transliterations' dots and lines below, e.g. of Arabic names.
		{"Ḩalab", "HALAB"},
		{"Ṣūr", "SUR"},
		{"Ẕẖ", "ZH"},
		{"AUTOBAHNKREUZ 3", "AUTO3"},
		{"TOWER 12", "TOW12"},
		// A number with a letter after it is kept alike, but not a
		// longer one, nor a word that isn't one.
		{"AUTOBAHN 2A", "AUT2A"},
		{"AUTOBAHN 12B", "AU12B"},
		{"AUTOBAHN 123", "AU123"},
		{"AUTOBAHN 123A", "AUTOB"},
		{"AUTOBAHN 1234", "AUTOB"},
		{"AUTOBAHN A2", "AUTOB"},
		{"AUTOBAHN AB", "AUTOB"},
		{"ECHO (EDQD)", "E"},
		{"(ONLY)", ""},
		{"---", ""},
		{"", ""},
	} {
		if got := identOf(tc.name, true); got != tc.want {
			t.Errorf("identOf(%q) = %q, want %q", tc.name, got, tc.want)
		}

		if got := identOf(tc.name, true); got != "" && !Valid(got) {
			t.Errorf("identOf(%q) = %q, not an ident", tc.name, got)
		}
	}
}

// Only spelled letters, with a number behind them, are spelled, of any length,
// and no other name has anything.
func TestSpelled(t *testing.T) {
	t.Parallel()

	for name, want := range map[string]string{
		"NOVEMBER 1":     "N1",
		"Echo2 (EDXY)":   "E2",
		"Echo Sierra":    "ES",
		"SIERRA 10A":     "S10A",
		"Kilo X-Ray 123": "KX123",
		"E":              "",
		"Victor Harbor":  "",
		"ECHO 1/2":       "",
		"SIERRA 1-2":     "",
		"1 ECHO":         "",
		"3":              "",
		"ΑΛΦΑ 1":         "",
		"ECHO Точка":     "",
		"Made Up Town":   "",
		"(EDXY)":         "",
		"":               "",
	} {
		if got, ok := Spelled(name); got != want || ok != (want != "") {
			t.Errorf("Spelled(%q) = %q, %t, want %q", name, got, ok, want)
		}
	}
}

// A place's name is never spelled: Lima is a town, not L, while what
// isn't spelled is as Of has it.
func TestOfPlace(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct{ name, want string }{
		{"Lima", "LIMA"},
		{"Québec", "QUEBE"},
		{"Pápa", "PAPA"},
		{"Delta", "DELTA"},
		{"Victor Harbor", "VICTO"},
		{"Mühlwiese", "MUHLW"},
		{"AUTOBAHN 2A", "AUT2A"},
		{"Kolkhoz3", "KOLK3"},
		{"Kilo 12 (EDXY)", "KIL12"},
		{"", ""},
	} {
		if got := OfPlace(tc.name); got != tc.want {
			t.Errorf("OfPlace(%q) = %q, want %q", tc.name, got, tc.want)
		}
	}
}

// Each letter of Latin alphabets, U+00C0 to U+024F and U+1E00 to U+1EFF,
// folds to A-Z once upper case, as identOf has it, but those listed:
// letters that are none of A-Z, which an ident leaves out.
func TestFoldLatin(t *testing.T) {
	t.Parallel()

	// By the capital where there is one, e.g. Ƣ for ƣ.
	unfolded := "ĸƄƍƔƛƜƢƧƩƪƱƷƸƺƻƼƾǶǷǀǁǂǃǮȜȸȹɁɅẟ"

	for _, block := range [][2]rune{{0x00C0, 0x024F}, {0x1E00, 0x1EFF}} {
		for r := block[0]; r <= block[1]; r++ {
			if !unicode.IsLetter(r) {
				continue
			}

			upper := strings.ToUpper(string(r))
			got := fold(upper)
			azOnly := strings.IndexFunc(got, func(c rune) bool { return c < 'A' || c > 'Z' }) < 0
			listed := strings.Contains(unfolded, upper) || strings.ContainsRune(unfolded, r)

			if azOnly == listed {
				t.Errorf("%U %c: folds to %q, listed as unfolded: %v", r, r, got, listed)
			}
		}
	}
}

// A letter an ident leaves out is one that folds to none of A-Z, outside
// brackets; digits and marks are no letters.
func TestDropsLetter(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		name string
		want bool
	}{
		{"Bühl", false},
		{"Ærø 2", false},
		{"Ḩalab", false},
		{"Ɣana", true},
		{"Тестово", true},
		{"ĸ", true},
		{"Bühl (Ɣ)", false},
		{"A-1 ·", false},
		{"", false},
	} {
		if got := DropsLetter(tc.name); got != tc.want {
			t.Errorf("DropsLetter(%q) = %v", tc.name, got)
		}
	}
}

func TestClean(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct{ name, want string }{
		{"  ECHO\t\n 1 ", "ECHO 1"},
		{"Kreuz\nNord", "Kreuz Nord"},
		{"Kreuz\r\nNord\tWest\u0085Ost", "Kreuz Nord West Ost"},
		{"A\x00B\u200bC", "ABC"},
		{strings.Repeat("A", 50), strings.Repeat("A", MaxName)},
	} {
		if got := Clean(tc.name); got != tc.want {
			t.Errorf("Clean(%q) = %q, want %q", tc.name, got, tc.want)
		}
	}
}

// Plain is capitals A-Z, digits, slashes and single spaces only, cut to
// n, without words of slashes only.
func TestPlain(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		name string
		n    int
		want string
	}{
		{"Mühlwiese (EDXY)", 40, "MUHLWIESE EDXY"},
		{"Saint-Rémy, de Provence", 40, "SAINT REMY DE PROVENCE"},
		{"Saint-Rémy, de Provence", 11, "SAINT REMY"},
		{"  a\tb\r\nc ", 40, "A B C"},
		{"Straße 2a", 40, "STRASSE 2A"},
		{"\u6771\u4eac \u13e3 ,;", 40, ""},
		{"Test 1", 3, "TES"},
		{"Mike 1 (LOWI/ARR RWY26)", 40, "MIKE 1 LOWI/ARR RWY26"},
		{"A / B // C/ /D", 40, "A B C/ /D"},
		{"//", 40, ""},
		{"a\\b-c", 40, "A B C"},
		{"AB/CD", 3, "AB/"},
		{"", 5, ""},
	} {
		if got := Plain(tc.name, tc.n); got != tc.want {
			t.Errorf("%q, %d: %q, want %q", tc.name, tc.n, got, tc.want)
		}
	}
}

func TestVFR(t *testing.T) {
	t.Parallel()

	for id, want := range map[string]bool{
		"VP205": true, "VP047": true, "VPBRT": false, "VP20": false, "VP2051": false,
		"XVP205": false, "VP20A": false, "": false,
	} {
		if VFR(id) != want {
			t.Errorf("VFR(%q) = %v", id, !want)
		}
	}
}

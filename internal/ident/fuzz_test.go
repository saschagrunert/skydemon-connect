package ident_test

import (
	"strings"
	"testing"
	"unicode"
	"unicode/utf8"

	"github.com/saschagrunert/skydemon-connect/internal/ident"
)

// Any name, e.g. openAIP's or GeoNames', is a clean one: valid UTF-8 on
// one line, without control characters, of at most ident.MaxName
// characters, the same when cleaned again; and its ident is none or one
// the avionics take.
func FuzzOf(f *testing.F) {
	for _, seed := range []string{
		"", "ECHO", "NOVEMBER 1", "Kilo 12 (EDXY)", "Golf 1234A", "Victor Harbor", "X-RAY",
		"Ärgersheim", "Ɣ", "Москва", "\u6771\u4eac", "(EDXY)", "((", ")", "1 2 3 4 5 6",
		"\x00\t\r\n\u0085\u2028", "\xff\xfe", "\uFEFF\uFFFE\uFFFF",
		strings.Repeat("A", 100), strings.Repeat("ß", 50), strings.Repeat("Ö ", 30) + "12B",
	} {
		f.Add(seed)
	}

	f.Fuzz(func(t *testing.T, name string) {
		if id := ident.Of(name); id != "" && !ident.Valid(id) {
			t.Errorf("Of(%q) = %q", name, id)
		}

		clean := ident.Clean(name)
		if !utf8.ValidString(clean) || utf8.RuneCountInString(clean) > ident.MaxName ||
			strings.ContainsFunc(clean, func(r rune) bool {
				return unicode.IsControl(r) || !unicode.IsPrint(r)
			}) || strings.TrimSpace(clean) != clean || ident.Clean(clean) != clean {
			t.Errorf("Clean(%q) = %q", name, clean)
		}
	})
}

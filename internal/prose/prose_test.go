package prose_test

import (
	"testing"
	"unicode/utf8"

	"github.com/saschagrunert/skydemon-connect/internal/prose"
)

// textError is an error of its text, e.g. Windows' messages, which start
// with a capital.
type textError string

func (e textError) Error() string { return string(e) }

// A cut never splits a character, and keeps what fits as it is.
func TestCut(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		name, got, want string
	}{
		{"bytes, fits", prose.CutBytes("Köln", 5), "Köln"},
		{"bytes, at a character", prose.CutBytes("Köln", 2), "K"},
		{"bytes, after it", prose.CutBytes("Köln", 3), "Kö"},
		{"bytes, not UTF-8", prose.CutBytes("K\xF6ln", 2), "K\xF6"},
		{"bytes, none", prose.CutBytes("Köln", -1), ""},
		{"runes, fits", prose.CutRunes("Köln", 4), "Köln"},
		{"runes, cut", prose.CutRunes("Kö ln", 3), "Kö"},
		{"runes, none", prose.CutRunes("Köln", 0), ""},
		{"ellipsis, fits", prose.CutEllipsis("Köln", 5), "Köln"},
		{"ellipsis, cut", prose.CutEllipsis("Mönchengladbach", 6), "Mö…"},
		{"ellipsis, no room", prose.CutEllipsis("Köln", 2), "K"},
	} {
		if tc.got != tc.want || !utf8.ValidString(tc.got) && tc.name != "bytes, not UTF-8" {
			t.Errorf("%s: %q, want %q", tc.name, tc.got, tc.want)
		}
	}
}

// An error is a sentence, capitalised, also of a character that isn't
// ASCII, with one full stop.
func TestSentence(t *testing.T) {
	t.Parallel()

	for msg, want := range map[string]string{
		"no route":     "No route.",
		"no route...":  "No route.",
		"über alles.":  "Über alles.",
		"":             ".",
		"v1.2.0: gone": "V1.2.0: gone.",
	} {
		if got := prose.Sentence(textError(msg)); got != want {
			t.Errorf("%q: %q, want %q", msg, got, want)
		}
	}

	if got := prose.FullStop(textError("The system cannot find the file specified.")); got !=
		"The system cannot find the file specified." {
		t.Errorf("full stop: %q", got)
	}
}

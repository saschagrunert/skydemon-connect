package prose_test

import (
	"errors"
	"testing"
	"unicode/utf8"

	"github.com/saschagrunert/skydemon-connect/internal/prose"
)

// textError is an error of its text, e.g. Windows' messages, which start
// with a capital.
type textError string

func (e textError) Error() string { return string(e) }

// Names are listed as in a sentence.
func TestListed(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		texts []string
		want  string
	}{
		{nil, ""},
		{[]string{"Pilot"}, "Pilot"},
		{[]string{"Pilot", "Baggage"}, "Pilot and Baggage"},
		{[]string{"Pilot", "Copilot", "Baggage"}, "Pilot, Copilot and Baggage"},
	} {
		if got := prose.Listed(tc.texts); got != tc.want {
			t.Errorf("%q: %q, want %q", tc.texts, got, tc.want)
		}
	}
}

// Only one is without an s.
func TestCount(t *testing.T) {
	t.Parallel()

	for n, want := range map[int]string{0: "0 days", 1: "1 day", 2: "2 days"} {
		if got := prose.Count(n, "day"); got != want {
			t.Errorf("%d: %q, want %q", n, got, want)
		}
	}
}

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

// The errors errors.Join joins are one line in a log entry, kept apart.
func TestOneLineErr(t *testing.T) {
	t.Parallel()

	err := errors.Join(textError(`C:\a\exe.xml: denied`), textError(`D:\b\exe.xml: denied`))
	if got := prose.OneLineErr(err); got != `C:\a\exe.xml: denied; D:\b\exe.xml: denied` {
		t.Errorf("%q", got)
	}
}

// Thousands are set apart, also of a negative number, and nothing below.
func TestThousands(t *testing.T) {
	t.Parallel()

	for n, want := range map[int]string{
		0: "0", 999: "999", 1000: "1,000", 6000: "6,000", -1500: "-1,500", -999: "-999",
		1234567: "1,234,567",
	} {
		if got := prose.Thousands(n); got != want {
			t.Errorf("%d: %q, want %q", n, got, want)
		}
	}
}

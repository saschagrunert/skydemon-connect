// Package prose cuts text to a size, at a character, makes an error a
// sentence or a log entry's one line, and sets a number's thousands
// apart: what names, boxes, balloons, logs and fixed fields of the
// outputs share.
package prose

import (
	"strconv"
	"strings"
	"unicode"
	"unicode/utf8"
)

// Ellipsis ends a text CutEllipsis cut.
const Ellipsis = "…"

// CutBytes is s of at most n bytes, cut at the start of a character, so
// that one of several bytes isn't split: a byte that isn't UTF-8 counts
// as a character of its own.
func CutBytes(s string, n int) string {
	if len(s) <= n {
		return s
	}

	end := 0

	for i := range s {
		if i > n {
			break
		}

		end = i
	}

	return s[:end]
}

// CutRunes is s of at most n characters, without a space at its end
// where it was cut.
func CutRunes(s string, n int) string {
	if utf8.RuneCountInString(s) <= n {
		return s
	}

	return strings.TrimRightFunc(string([]rune(s)[:max(n, 0)]), unicode.IsSpace)
}

// CutEllipsis is s of at most n bytes, cut with Ellipsis if longer, see
// CutBytes; without it where n can't hold it.
func CutEllipsis(s string, n int) string {
	switch {
	case len(s) <= n:
		return s
	case n < len(Ellipsis):
		return CutBytes(s, n)
	}

	return CutBytes(s, n-len(Ellipsis)) + Ellipsis
}

// OneLine is s on one line, without control characters, of at most n
// characters, see CutRunes: e.g. a name, or a server's error. Line breaks
// and tabs are spaces, which keep the words apart, and its spaces are
// single, none at either end.
func OneLine(s string, n int) string { return CutRunes(OneLineAll(s), n) }

// OneLineAll is OneLine of s of any length.
func OneLineAll(s string) string {
	return strings.Join(strings.Fields(strings.Map(func(r rune) rune {
		switch {
		case unicode.IsSpace(r):
			return ' '
		case unicode.IsControl(r) || !unicode.IsPrint(r):
			return -1
		}

		return r
	}, s)), " ")
}

// Sentence is err as a box shows it: a sentence, capitalised, with a full
// stop, where errors have neither.
func Sentence(err error) string {
	s := FullStop(err)
	r, n := utf8.DecodeRuneInString(s)

	return string(unicode.ToUpper(r)) + s[n:]
}

// FullStop is err's text with one full stop at its end, to follow a text
// of its own, e.g. "Couldn't save the plan: " + FullStop(err).
func FullStop(err error) string { return strings.TrimRight(err.Error(), ".") + "." }

// OnOff is "on" or "off", as the app logs a setting.
func OnOff(on bool) string {
	if on {
		return "on"
	}

	return "off"
}

// OneLineErr is err's text on one line, for a log entry. The log writes
// an entry in one piece, so the later lines of a multi-line error would
// have no time or prefix: the lines of errors.Join's errors are "; "
// apart, which keeps them apart, unlike OneLineAll; err must not be nil,
// see appupdate's why. A box shows err.Error() as it is.
func OneLineErr(err error) string { return strings.ReplaceAll(err.Error(), "\n", "; ") }

// thousandsGroup is how many digits Thousands groups.
const thousandsGroup = 3

// Thousands is n with its thousands set apart, e.g. "6,000" or "-1,500",
// as the EFB app's thousands shows masses and altitudes.
func Thousands(n int) string {
	s, sign := strconv.Itoa(n), ""
	if n < 0 {
		s, sign = s[1:], "-"
	}

	for i := len(s) - thousandsGroup; i > 0; i -= thousandsGroup {
		s = s[:i] + "," + s[i:]
	}

	return sign + s
}

// Count is n of what, e.g. "1 passenger" or "3 days".
func Count(n int, what string) string {
	if n == 1 {
		return "1 " + what
	}

	return strconv.Itoa(n) + " " + what + "s"
}

// Listed are texts in a sentence, none for none, e.g. "Rear Left and Rear
// Right".
func Listed(texts []string) string {
	last := len(texts) - 1
	if last <= 0 {
		return strings.Join(texts, "")
	}

	return strings.Join(texts[:last], ", ") + " and " + texts[last]
}

// Package prose cuts text to a size, at a character, and makes an error a
// sentence: what names, boxes, balloons and fixed fields of the outputs
// share.
package prose

import (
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

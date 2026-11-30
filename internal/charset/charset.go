// Package charset reads the two single-byte encodings Windows programs
// declare in their XML files: Windows-1252, the ANSI code page of western
// Windows, and ISO-8859-1. Each byte is one character.
package charset

import (
	"errors"
	"fmt"
	"io"
	"strings"
)

// Windows-1252's bytes from high1252 to below latin1Start have characters
// of their own; the others are the character of the same value.
const (
	high1252    = 0x80
	latin1Start = 0xA0
	maxByte     = 0xFF
)

// from1252 returns the characters of Windows-1252's bytes high1252 to
// latin1Start-1. The five bytes Windows-1252 leaves undefined are the
// character of the same value, so that every byte reads back as it was.
func from1252() [latin1Start - high1252]rune {
	return [...]rune{
		'€', 0x81, '‚', 'ƒ', '„', '…', '†', '‡', 'ˆ', '‰', 'Š', '‹', 'Œ', 0x8D, 'Ž', 0x8F,
		0x90, '‘', '’', '“', '”', '•', '–', '—', '˜', '™', 'š', '›', 'œ', 0x9D, 'ž', 'Ÿ',
	}
}

// Is1252 reports whether label, an XML declaration's encoding, names
// Windows-1252.
func Is1252(label string) bool {
	return strings.EqualFold(label, "windows-1252") || strings.EqualFold(label, "cp1252")
}

// IsLatin1 reports whether label names ISO-8859-1.
func IsLatin1(label string) bool {
	for _, l := range []string{"iso-8859-1", "iso8859-1", "latin1", "latin-1"} {
		if strings.EqualFold(label, l) {
			return true
		}
	}

	return false
}

// Decode1252 reads b as Windows-1252: each byte becomes its character,
// which To1252 maps back.
func Decode1252(b []byte) string {
	high := from1252()
	r := make([]rune, len(b))

	for i, c := range b {
		r[i] = rune(c)
		if c >= high1252 && c < latin1Start {
			r[i] = high[c-high1252]
		}
	}

	return string(r)
}

// DecodeLatin1 reads b as ISO-8859-1: each byte becomes the character of
// the same value.
func DecodeLatin1(b []byte) string {
	r := make([]rune, len(b))
	for i, c := range b {
		r[i] = rune(c)
	}

	return string(r)
}

// InLatin1 reports whether r is a character of ISO-8859-1 other than its
// control characters 0x80 to 0x9F, which Windows-1252 has characters for.
func InLatin1(r rune) bool { return r < high1252 || r >= latin1Start && r <= maxByte }

// To1252 returns r's Windows-1252 byte, if it has one.
func To1252(r rune) (byte, bool) {
	if InLatin1(r) {
		return byte(r), true //nolint:gosec // r <= maxByte, as InLatin1
	}

	for i, c := range from1252() {
		if c == r {
			return byte(high1252 + i), true
		}
	}

	return 0, false
}

// IsUTF8 reports whether label names UTF-8, also spelled "utf8". ASCII
// isn't counted: a file declared so isn't UTF-8 to write back.
func IsUTF8(label string) bool {
	return strings.EqualFold(label, "utf-8") || strings.EqualFold(label, "utf8")
}

// passThrough reports whether label names UTF-8, as Go's own "utf-8"
// spelled otherwise, or ASCII, which is a part of it: encoding/xml reads
// those itself.
func passThrough(label string) bool {
	return IsUTF8(label) || strings.EqualFold(label, "us-ascii") ||
		strings.EqualFold(label, "ascii")
}

// errUnknown is an encoding other than these two.
var errUnknown = errors.New("only UTF-8, Windows-1252 and ISO-8859-1 are read")

// XMLReader is an encoding/xml Decoder's CharsetReader for these two: it
// reads all of input, which the caller bounds, as UTF-8. Input declared as
// UTF-8 in another spelling, e.g. "utf8", or as ASCII, is passed through.
func XMLReader(label string, input io.Reader) (io.Reader, error) {
	var decode func([]byte) string

	switch {
	case passThrough(label):
		return input, nil
	case Is1252(label):
		decode = Decode1252
	case IsLatin1(label):
		decode = DecodeLatin1
	default:
		return nil, fmt.Errorf("encoding %q: %w", label, errUnknown)
	}

	b, err := io.ReadAll(input)
	if err != nil {
		return nil, fmt.Errorf("read %s: %w", label, err)
	}

	return strings.NewReader(decode(b)), nil
}

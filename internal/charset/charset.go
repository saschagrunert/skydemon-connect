// Package charset reads the two single-byte encodings Windows programs
// declare in their XML files: Windows-1252, the ANSI code page of western
// Windows, and ISO-8859-1. Each byte is one character. It also reads text
// in the system's ANSI code page, whatever it is, see DecodeANSI, and text
// a user wrote, in whichever encoding Notepad saved it, see DecodeText.
package charset

import (
	"bytes"
	"encoding/xml"
	"errors"
	"fmt"
	"io"
	"strings"
	"unicode/utf8"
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

// xmlReader is an encoding/xml Decoder's CharsetReader for these two: it
// reads all of input, which the caller bounds, as UTF-8. Input declared as
// UTF-8 in another spelling, e.g. "utf8", or as ASCII, is passed through.
func xmlReader(label string, input io.Reader) (io.Reader, error) {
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

// DecodeXML decodes the XML document b into v, also one declared in
// Windows-1252 or ISO-8859-1, see xmlReader. One that isn't UTF-8 but
// doesn't say it is in another encoding, saying UTF-8, ASCII or nothing,
// e.g. edited by hand or saved by an older program, is read as
// Windows-1252, rather than not at all. v is set only once b decoded, to
// what it holds alone: a try that failed may have filled a T in part.
func DecodeXML[T any](b []byte, v *T) error {
	var doc T

	converted, err := decodeXML(b, &doc)
	if err != nil && !converted && !utf8.Valid(b) {
		doc = *new(T)
		_, err = decodeXML([]byte(Decode1252(b)), &doc)
	}

	if err != nil {
		return err
	}

	*v = doc

	return nil
}

// NewXMLDecoder is a decoder of the XML document r, also one declared in
// Windows-1252 or ISO-8859-1, see xmlReader, for a caller that reads only
// its first tokens: unlike DecodeXML, it doesn't read one that says
// nothing of its encoding as Windows-1252.
func NewXMLDecoder(r io.Reader) *xml.Decoder {
	dec := xml.NewDecoder(r)
	dec.CharsetReader = xmlReader

	return dec
}

// decodeXML decodes b into v, as DecodeXML does at first, and reports
// whether b said it is in another encoding than UTF-8 or ASCII, which are
// read as UTF-8, see passThrough.
func decodeXML(b []byte, v any) (bool, error) {
	converted := false

	dec := xml.NewDecoder(bytes.NewReader(b))
	dec.CharsetReader = func(label string, input io.Reader) (io.Reader, error) {
		converted = !passThrough(label)

		return xmlReader(label, input)
	}

	err := dec.Decode(v)

	return converted, err //nolint:wrapcheck // encoding/xml's say what failed, the callers what was read
}

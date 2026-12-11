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
	"slices"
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
func Is1252(label string) bool { return isLabel(label, "windows-1252", "cp1252") }

// IsLatin1 reports whether label names ISO-8859-1.
func IsLatin1(label string) bool {
	return isLabel(label, "iso-8859-1", "iso8859-1", "latin1", "latin-1")
}

// isLabel reports whether label is one of labels, in any case.
func isLabel(label string, labels ...string) bool {
	return slices.ContainsFunc(labels, func(l string) bool { return strings.EqualFold(label, l) })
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
func IsUTF8(label string) bool { return isLabel(label, "utf-8", "utf8") }

// passThrough reports whether label names UTF-8, as Go's own "utf-8"
// spelled otherwise, or ASCII, which is a part of it: encoding/xml reads
// those itself. UTF-16 is passed through too: DecodeXML has made a file
// of UTF-16 UTF-8 before, and one that says UTF-16 but holds no NUL is
// UTF-8, as a program that wrote the declaration of its strings wrote it.
func passThrough(label string) bool {
	return IsUTF8(label) || isUTF16Label(label) || isLabel(label, "us-ascii", "ascii")
}

// isUTF16Label reports whether label names UTF-16.
func isUTF16Label(label string) bool {
	return isLabel(label, "utf-16", "utf16", "utf-16le", "utf-16be", "unicode")
}

// errUnknown is an encoding other than these two.
var errUnknown = errors.New("only UTF-8, Windows-1252 and ISO-8859-1 are read: " +
	"save the file as UTF-8, e.g. in Notepad")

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
// e.g. edited by hand or saved by an older program, is read in the
// system's ANSI code page, see DecodeANSI, all of it, as Notepad saved it
// as "ANSI", rather than not at all. One in UTF-16, e.g. saved so in
// Notepad, is read as its text, see DecodeText, and one with UTF-8's byte
// order mark as UTF-8, whatever it declares, as XML has the mark go first.
// v is set only once b decoded, to what it holds alone: a try that failed
// may have filled a T in part.
func DecodeXML[T any](b []byte, v *T) error {
	var doc T

	err := ReadXML(b, func(dec *xml.Decoder) error {
		doc = *new(T)

		return dec.Decode(&doc)
	})
	if err != nil {
		return err
	}

	*v = doc

	return nil
}

// ReadXML calls read with a decoder of the XML document b, as DecodeXML
// decodes it, see there, e.g. for a caller that reads only its first
// tokens: once as b says it is encoded, and, should that fail, of b that
// isn't UTF-8 and says nothing else, once more with all of b in the ANSI
// code page, see DecodeANSI. Its error is read's.
func ReadXML(b []byte, read func(dec *xml.Decoder) error) error {
	asUTF8 := false

	switch {
	case IsUTF16(b):
		b = []byte(DecodeText(b))
		asUTF8 = true
	case bytes.HasPrefix(b, []byte(UTF8BOM)):
		b = b[len(UTF8BOM):]
		asUTF8 = true
	}

	converted, err := readXML(b, asUTF8, read)
	if err != nil && !converted && !utf8.Valid(b) {
		_, err = readXML([]byte(DecodeANSI(b)), asUTF8, read)
	}

	return err
}

// NewXMLDecoder is a decoder of the XML document r, also one declared in
// Windows-1252 or ISO-8859-1, see xmlReader, for a caller that reads only
// its first tokens as they come: unlike ReadXML, it doesn't read one in
// UTF-16, or with a byte order mark, see HasXMLMark, nor one that says
// nothing of its encoding in the ANSI code page.
func NewXMLDecoder(r io.Reader) *xml.Decoder {
	dec := xml.NewDecoder(r)
	dec.CharsetReader = xmlReader

	return dec
}

// HasXMLMark reports whether start, the start of an XML document, has a
// byte order mark, or is UTF-16 without one: ReadXML reads such a one
// rather than NewXMLDecoder.
func HasXMLMark(start []byte) bool {
	return bytes.HasPrefix(start, []byte(UTF8BOM)) || IsUTF16(start)
}

// readXML calls read with a decoder of b, as ReadXML does at first, and
// reports whether b said it is in another encoding than UTF-8 or ASCII,
// which are read as UTF-8, see passThrough. With asUTF8 b is UTF-8
// whatever it says, as of a byte order mark.
func readXML(b []byte, asUTF8 bool, read func(dec *xml.Decoder) error) (bool, error) {
	converted := false

	dec := xml.NewDecoder(bytes.NewReader(b))
	dec.CharsetReader = func(label string, input io.Reader) (io.Reader, error) {
		if asUTF8 {
			return input, nil
		}

		converted = !passThrough(label)

		return xmlReader(label, input)
	}

	return converted, read(dec)
}

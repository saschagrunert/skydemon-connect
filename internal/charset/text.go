package charset

import (
	"bytes"
	"encoding/binary"
	"unicode/utf16"
	"unicode/utf8"
)

// Byte order marks Notepad may start a file with: UTF-8's, and UTF-16's,
// little and big endian, which Notepad calls "UTF-16 LE" and "UTF-16 BE".
const (
	UTF8BOM    = "\xEF\xBB\xBF"
	UTF16LEBOM = "\xFF\xFE"
	utf16BEBOM = "\xFE\xFF"
)

// utf16Unit is the bytes of a UTF-16 code unit.
const utf16Unit = 2

// IsUTF16 reports whether the text b is UTF-16: with a byte order mark,
// or without one but with a NUL, which no text of UTF-8 or Windows-1252
// holds.
func IsUTF16(b []byte) bool {
	return bytes.HasPrefix(b, []byte(UTF16LEBOM)) || bytes.HasPrefix(b, []byte(utf16BEBOM)) ||
		bytes.IndexByte(b, 0) >= 0
}

// DecodeText is the text of b, a file a user wrote, e.g. in Notepad,
// without its byte order mark: UTF-16 as IsUTF16 tells it; else UTF-8,
// else, if it isn't valid UTF-8, the system's ANSI code page, as Notepad
// saved "ANSI", e.g. Windows-1250 on a Polish Windows, see DecodeANSI.
func DecodeText(b []byte) string {
	switch {
	case bytes.HasPrefix(b, []byte(UTF8BOM)):
		b = b[len(UTF8BOM):]
	case bytes.HasPrefix(b, []byte(UTF16LEBOM)):
		return utf16Text(b[len(UTF16LEBOM):], binary.LittleEndian)
	case bytes.HasPrefix(b, []byte(utf16BEBOM)):
		return utf16Text(b[len(utf16BEBOM):], binary.BigEndian)
	case IsUTF16(b):
		return utf16Text(b, utf16Order(b))
	}

	if !utf8.Valid(b) {
		return DecodeANSI(b)
	}

	return string(b)
}

// utf16Order is the byte order of b, UTF-16 without a byte order mark:
// big endian where more of its NULs, the high bytes of ASCII, are at even
// positions, else little endian, as Windows writes it.
func utf16Order(b []byte) binary.ByteOrder {
	var even, odd int

	for i, c := range b {
		switch {
		case c != 0:
		case i%utf16Unit == 0:
			even++
		default:
			odd++
		}
	}

	if even > odd {
		return binary.BigEndian
	}

	return binary.LittleEndian
}

// utf16Text is b as UTF-16 of the byte order; an odd byte at the end is
// left out.
func utf16Text(b []byte, order binary.ByteOrder) string {
	units := make([]uint16, len(b)/utf16Unit)
	for i := range units {
		units[i] = order.Uint16(b[utf16Unit*i:])
	}

	return string(utf16.Decode(units))
}

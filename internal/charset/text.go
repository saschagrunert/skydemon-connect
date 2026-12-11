package charset

import (
	"bytes"
	"encoding/binary"
	"strings"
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

// utf16NULShare is the share of the code units of UTF-16 without a byte
// order mark, at least, whose high byte is NUL, as of an ASCII character:
// one in utf16NULShare, so that a stray NUL, e.g. one a save that was cut
// short left at the end of a file of UTF-8, doesn't make it UTF-16.
const utf16NULShare = 4

// IsUTF16 reports whether the text b is UTF-16: with a byte order mark,
// or without one but with NULs at one in utf16NULShare or more of its even
// or of its odd bytes, the high bytes of ASCII characters, which no text
// of UTF-8 or Windows-1252 holds, at twice as many of the one as of the
// other at least. NULs at the end, e.g. a block of them a save cut short
// left, which falls on both, don't count: of b without them, holding no
// NUL, e.g. one character of UTF-16, it isn't UTF-16; nor with one NUL
// only, e.g. "udp=a\x00\r\n", a stray NUL in a short text, which the share
// alone would take in a text of 2*utf16NULShare bytes at most.
func IsUTF16(b []byte) bool {
	if bytes.HasPrefix(b, []byte(UTF16LEBOM)) || bytes.HasPrefix(b, []byte(utf16BEBOM)) {
		return true
	}

	b = bytes.TrimRight(b, "\x00")
	even, odd := nuls(b)
	most, least := max(even, odd), min(even, odd)

	return most >= minUTF16NULs && most*utf16NULShare >= (len(b)+1)/utf16Unit &&
		most >= 2*least
}

// minUTF16NULs is the fewest NULs of UTF-16 without a byte order mark,
// see IsUTF16: a file of settings of one character is longer.
const minUTF16NULs = 2

// nuls are the NULs of b at its even and at its odd positions.
func nuls(b []byte) (int, int) {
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

	return even, odd
}

// DecodeText is the text of b, a file a user wrote, e.g. in Notepad,
// without its byte order mark: UTF-16 as IsUTF16 tells it; else UTF-8,
// without stray NULs, or, if it isn't valid UTF-8, all of it in the
// system's ANSI code page, as Notepad saved "ANSI", e.g. Windows-1250 on
// a Polish Windows, see DecodeANSI.
func DecodeText(b []byte) string { return decodeText(b, DecodeANSI) }

// decodeText is DecodeText with fallback the ANSI code page's decode.
func decodeText(b []byte, fallback func([]byte) string) string {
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

	b = bytes.ReplaceAll(b, []byte{0}, nil)
	if !utf8.Valid(b) {
		return fallback(b)
	}

	return string(b)
}

// utf16Order is the byte order of b, UTF-16 without a byte order mark:
// big endian where more of its NULs, the high bytes of ASCII, are at even
// positions, else little endian, as Windows writes it. NULs at its end
// don't count, see IsUTF16.
func utf16Order(b []byte) binary.ByteOrder {
	if even, odd := nuls(bytes.TrimRight(b, "\x00")); even > odd {
		return binary.BigEndian
	}

	return binary.LittleEndian
}

// utf16Text is b as UTF-16 of the byte order, without NULs at its end,
// e.g. of a save cut short; an odd byte at the end is left out.
func utf16Text(b []byte, order binary.ByteOrder) string {
	units := make([]uint16, len(b)/utf16Unit)
	for i := range units {
		units[i] = order.Uint16(b[utf16Unit*i:])
	}

	return strings.TrimRight(string(utf16.Decode(units)), "\x00")
}

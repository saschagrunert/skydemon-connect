package exexml

import (
	"bytes"
	"fmt"
	"strings"
	"unicode/utf8"

	"github.com/saschagrunert/skydemon-connect/internal/charset"
)

// encoding remembers how exe.xml was stored, to write it back the same way.
type encoding int

const (
	// cp1252 is Windows-1252, one byte per character, the skeleton's
	// encoding.
	cp1252 encoding = iota
	// latin1 is ISO-8859-1, one byte per character, read as the character
	// of the same value. Its bytes 0x80 to 0x9F are control characters,
	// so they are written as character references, unlike Windows-1252's.
	latin1
	// bytewise is a file declared in another encoding, e.g. Windows-1250,
	// or one that is not valid UTF-8: kept byte for byte, but only ASCII
	// is written into it, since what its other bytes mean is unknown.
	bytewise
	utf8Plain
	utf8WithBOM
)

// holds reports whether r can be written into the file as it is; others
// are written as character references.
func (e encoding) holds(r rune) bool {
	switch e {
	case cp1252:
		_, ok := charset.To1252(r)

		return ok
	case latin1:
		return charset.InLatin1(r)
	case bytewise:
		return r < utf8.RuneSelf
	case utf8Plain, utf8WithBOM:
	}

	return true
}

// decode turns the file into a string, with the encoding to write it
// back in. One with UTF-8's byte order mark is UTF-8; else the encoding
// is taken from the XML declaration. Files declared Windows-1252, which
// is MSFS's default, or ISO-8859-1 are read one character per byte, so
// writing them back reproduces every byte of other add-ons' entries, even
// ones a tool wrote in another encoding; so are those declared otherwise,
// e.g. Windows-1250, and those declared UTF-8, or not at all, that aren't
// valid UTF-8, bytewise. One in UTF-16, or with a NUL anywhere, is
// errNotText.
func decode(b []byte) (string, encoding, error) {
	// Also with a NUL anywhere, e.g. a block of them a crash left: no
	// text, which written back would lose them.
	if charset.IsUTF16(b) || bytes.IndexByte(b, 0) >= 0 {
		return "", cp1252, errNotText
	}

	if bytes.HasPrefix(b, []byte(charset.UTF8BOM)) {
		return string(b[len(charset.UTF8BOM):]), utf8WithBOM, nil
	}

	declared := ""
	if m := declRE.FindSubmatch(b); m != nil {
		declared = strings.ToLower(string(m[1]))
	}

	switch {
	case charset.Is1252(declared):
		return charset.Decode1252(b), cp1252, nil
	case charset.IsLatin1(declared):
		return charset.DecodeLatin1(b), latin1, nil
	case declared == "", charset.IsUTF8(declared):
		if utf8.Valid(b) {
			return string(b), utf8Plain, nil
		}
	}

	// Declared otherwise, e.g. Windows-1250, or not valid UTF-8.
	return charset.DecodeLatin1(b), bytewise, nil
}

func (e encoding) encode(doc string) ([]byte, error) {
	switch e {
	case cp1252:
		out := make([]byte, 0, len(doc))

		for _, r := range doc {
			c, ok := charset.To1252(r)
			if !ok {
				return nil, fmt.Errorf("%w: %q", errNotEncodable, r)
			}

			out = append(out, c)
		}

		return out, nil
	case latin1, bytewise:
		out := make([]byte, 0, len(doc))

		for _, r := range doc {
			if r > maxByte {
				return nil, fmt.Errorf("%w: %q", errNotEncodable, r)
			}

			out = append(out, byte(r)) //nolint:gosec // r <= maxByte, checked above
		}

		return out, nil
	case utf8WithBOM:
		return []byte(charset.UTF8BOM + doc), nil
	case utf8Plain:
	}

	return []byte(doc), nil
}

// decodeFile decodes a file's bytes, as readRaw returns them, see decode:
// a missing or blank file is "", to be written in cp1252.
func decodeFile(b []byte) (string, encoding, error) {
	doc, enc, err := decode(b)
	if err != nil {
		return "", cp1252, err
	}

	if strings.TrimSpace(doc) == "" {
		return "", cp1252, nil
	}

	return doc, enc, nil
}

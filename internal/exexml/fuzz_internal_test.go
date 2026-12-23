package exexml

import (
	"bytes"
	"strings"
	"testing"
	"unicode/utf8"

	"github.com/saschagrunert/skydemon-connect/internal/charset"
)

// Adding our entry to any file makes it ours, and removing it gives back
// the file without it, byte for byte.
func FuzzAddRemove(f *testing.F) {
	for _, seed := range []string{
		sample,
		skeleton,
		"<SimBase.Document></SimBase.Document>",
		"<SimBase.Document><Launch.Addon><Name>SkyDemonConnect</Name>\n" +
			"<Launch.Addon ><Name>Other</Name></Launch.Addon></SimBase.Document>",
		"<SimBase.Document><!-- <Launch.Addon><Name>SkyDemonConnect</Name>" +
			"</Launch.Addon> -->\r\n</SimBase.Document>\r\n",
	} {
		f.Add(seed, `C:\Tools\SkyDemonConnect.exe`)
	}

	f.Fuzz(func(t *testing.T, doc, exe string) {
		// A path as Windows has it: no characters XML text can't hold, nor
		// the leading or trailing spaces entryState trims.
		if exe == "" || !utf8.ValidString(exe) || strings.TrimSpace(exe) != exe ||
			strings.ContainsFunc(exe, func(r rune) bool { return xmlRune(r) != r || r == '\r' }) {
			t.Skip("not a path")
		}

		out, err := add(doc, exe)
		if err != nil {
			return // e.g. no </SimBase.Document>
		}

		if got := entryState(out, exe); got != Ours {
			t.Fatalf("after add: %v, want Ours:\n%s", got, out)
		}

		if got, want := remove(out), remove(doc); got != want {
			t.Errorf("remove(add(doc)) = %q, want remove(doc) = %q", got, want)
		}
	})
}

// decodeFile never panics, and a file it reads, but a blank one, writes
// back byte for byte, in the encoding it found.
func FuzzDecodeFile(f *testing.F) {
	for _, seed := range []string{
		sample,
		skeleton,
		charset.UTF8BOM + strings.Replace(sample, "Windows-1252", "utf-8", 1),
		strings.Replace(sample, "Windows-1252", "ISO-8859-1", 1) + "<!-- \x8e\xe9 -->",
		strings.Replace(sample, "Windows-1252", "Windows-1250", 1) + "<!-- \xe8 -->",
		"<SimBase.Document>\xff</SimBase.Document>",
		charset.UTF16LEBOM + "<\x00",
		" \r\n",
		"",
	} {
		f.Add([]byte(seed))
	}

	f.Fuzz(func(t *testing.T, b []byte) {
		doc, enc, err := decodeFile(b)
		if err != nil || doc == "" {
			return
		}

		back, err := enc.encode(doc)
		if err != nil || !bytes.Equal(back, b) {
			t.Errorf("encoding %v: %q, %v, want %q", enc, back, err, b)
		}
	})
}

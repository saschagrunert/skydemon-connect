package charset_test

import (
	"encoding/binary"
	"encoding/xml"
	"io"
	"strings"
	"testing"
	"unicode/utf16"

	"github.com/saschagrunert/skydemon-connect/internal/charset"
)

func TestDecode(t *testing.T) {
	t.Parallel()

	b := []byte{'J', 0x80, 0x8A, 0x9F, 0xE9}

	if got := charset.Decode1252(b); got != "J€ŠŸé" {
		t.Errorf("Windows-1252 %q", got)
	}

	if got := charset.DecodeLatin1(b); got != "J\u0080\u008A\u009Fé" {
		t.Errorf("ISO-8859-1 %q", got)
	}
}

// Every byte reads back as it was, also the five that Windows-1252 leaves
// undefined; a character it lacks has no byte.
func TestTo1252(t *testing.T) {
	t.Parallel()

	for c := range 256 {
		for _, r := range charset.Decode1252([]byte{byte(c)}) {
			if got, ok := charset.To1252(r); !ok || got != byte(c) {
				t.Errorf("%#x: %q back as %#x, %v", c, r, got, ok)
			}
		}
	}

	if _, ok := charset.To1252('Ł'); ok {
		t.Error("Ł in Windows-1252")
	}
}

// UTF-8 is named in either spelling, in any case; ASCII isn't UTF-8 to
// write back.
func TestIsUTF8(t *testing.T) {
	t.Parallel()

	for label, want := range map[string]bool{
		"utf-8": true, "UTF-8": true, "utf8": true, "Utf8": true,
		"us-ascii": false, "ascii": false, "utf-16": false, "": false, "windows-1252": false,
	} {
		if got := charset.IsUTF8(label); got != want {
			t.Errorf("%q: %v, want %v", label, got, want)
		}
	}
}

// encoding/xml reads files declared in either.
func TestXMLReader(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct{ label, want string }{
		{"windows-1252", "J€"},
		{"CP1252", "J€"},
		{"ISO-8859-1", "J\u0080"},
		{"latin1", "J\u0080"},
		{"utf8", "J\u0080"},
		{"UTF8", "J\u0080"},
		{"us-ascii", "J\u0080"},
	} {
		name := "J\x80"
		if !charset.Is1252(tc.label) && !charset.IsLatin1(tc.label) {
			name = "J\u0080" // as UTF-8, passed through
		}

		doc := `<?xml version="1.0" encoding="` + tc.label + `"?><A Name="` + name + `"/>`

		var a struct {
			Name string `xml:"Name,attr"`
		}

		dec := xml.NewDecoder(strings.NewReader(doc))
		dec.CharsetReader = charset.XMLReader

		err := dec.Decode(&a)
		if err != nil || a.Name != tc.want {
			t.Errorf("%s: %q, %v", tc.label, a.Name, err)
		}
	}

	_, err := charset.XMLReader("windows-1250", strings.NewReader(""))
	if err == nil {
		t.Error("Windows-1250 read")
	}

	_, err = charset.XMLReader("latin1", failing{})
	if err == nil {
		t.Error("read despite failing")
	}
}

// utf16LE is s in UTF-16 little endian with its byte order mark.
func utf16LE(s string) string {
	b := []byte(charset.UTF16LEBOM)
	for _, u := range utf16.Encode([]rune(s)) {
		b = binary.LittleEndian.AppendUint16(b, u)
	}

	return string(b)
}

// failing is a reader that fails.
type failing struct{}

func (failing) Read([]byte) (int, error) { return 0, io.ErrUnexpectedEOF }

// DecodeXML reads a document in UTF-8, in the encoding it declares, or,
// not UTF-8 but declaring none other, as Windows-1252; a try that failed
// leaves nothing behind, and a document that doesn't decode leaves v as
// it was.
func TestDecodeXML(t *testing.T) {
	t.Parallel()

	type doc struct {
		Items []string `xml:"item"`
	}

	for _, tc := range []struct {
		name, in string
		want     []string
		fails    bool
	}{
		{"UTF-8", "<doc><item>Mühl</item></doc>", []string{"Mühl"}, false},
		{
			"Windows-1252 declared",
			`<?xml version="1.0" encoding="windows-1252"?><doc><item>M` + "\xfc" + `hl</item></doc>`,
			[]string{"Mühl"},
			false,
		},
		{
			"ISO-8859-1 declared",
			`<?xml version="1.0" encoding="ISO-8859-1"?><doc><item>M` + "\xfc" + `hl</item></doc>`,
			[]string{"Mühl"},
			false,
		},
		{"undeclared", "<doc><item>a</item><item>M\xfchl</item></doc>", []string{"a", "Mühl"}, false},
		{
			"UTF-8 declared, but not",
			`<?xml version="1.0" encoding="UTF-8"?><doc><item>a</item><item>M` + "\xfc" + `hl</item></doc>`,
			[]string{"a", "Mühl"},
			false,
		},
		{
			// As read when undeclared: ASCII is read as UTF-8.
			"ASCII declared, but not",
			`<?xml version="1.0" encoding="US-ASCII"?><doc><item>M` + "\xfc" + `hl</item></doc>`,
			[]string{"Mühl"},
			false,
		},
		{
			"ASCII declared otherwise, but not",
			`<?xml version="1.0" encoding="ascii"?><doc><item>M` + "\xfc" + `hl</item></doc>`,
			[]string{"Mühl"},
			false,
		},
		{"ASCII declared", `<?xml version="1.0" encoding="us-ascii"?><doc><item>a</item></doc>`, []string{"a"}, false},
		{
			"another encoding declared",
			`<?xml version="1.0" encoding="koi8-r"?><doc><item>` + "\xfc" + `</item></doc>`,
			[]string{"old"},
			true,
		},
		{
			// All of it is read as Windows-1252, also what looks like
			// UTF-8, as text of Windows-1252 may.
			"UTF-8 and Windows-1252",
			"<doc><item>Zürich</item><item>K\xf6ln</item></doc>",
			[]string{"ZÃ¼rich", "Köln"},
			false,
		},
		{
			// The byte order mark goes first.
			"UTF-8 BOM, Windows-1252 declared",
			"\xEF\xBB\xBF" + `<?xml version="1.0" encoding="windows-1252"?><doc><item>Zürich</item></doc>`,
			[]string{"Zürich"},
			false,
		},
		{
			"UTF-16 LE, as Notepad saves it",
			utf16LE(`<?xml version="1.0" encoding="utf-16"?><doc><item>Zürich</item></doc>`),
			[]string{"Zürich"},
			false,
		},
		{
			"UTF-16 declared, but UTF-8",
			`<?xml version="1.0" encoding="utf-16"?><doc><item>Zürich</item></doc>`,
			[]string{"Zürich"},
			false,
		},
		{"cut short", "<doc><item>a</item><item>", []string{"old"}, true},
		{"cut short, not UTF-8", "<doc><item>\xfc</item><item>", []string{"old"}, true},
	} {
		v := doc{Items: []string{"old"}}

		err := charset.DecodeXML([]byte(tc.in), &v)
		if (err != nil) != tc.fails || strings.Join(v.Items, "|") != strings.Join(tc.want, "|") {
			t.Errorf("%s: %q, %v", tc.name, v.Items, err)
		}
	}
}

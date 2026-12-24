package webplan

import (
	"encoding/binary"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"testing"
	"unicode/utf16"

	"github.com/saschagrunert/skydemon-connect/internal/charset"
)

// testFile is a file of the tests, its text in UTF-8 without a byte order
// mark.
type testFile struct{ Name, Text string }

// testFiles are SkyDemon's files of the example and of internal/flightplan
// that end with ext.
func testFiles(tb testing.TB, ext string) []testFile {
	tb.Helper()

	var out []testFile

	for _, dir := range []string{exampleDir, "../flightplan/testdata"} {
		names, err := filepath.Glob(filepath.Join(dir, "*"+ext))
		if err != nil || len(names) == 0 {
			tb.Fatal(dir, err)
		}

		for _, name := range names {
			b, err := os.ReadFile(name)
			if err != nil {
				tb.Fatal(err)
			}

			out = append(out, testFile{
				Name: filepath.Base(name),
				Text: strings.TrimPrefix(string(b), charset.UTF8BOM),
			})
		}
	}

	return out
}

// encodings are how a file may be saved, each of a text in UTF-8: nil for
// one it can't have.
func encodings() map[string]func(text string) []byte {
	declare := func(text, label string) string {
		return regexp.MustCompile(`encoding="[^"]*"`).ReplaceAllString(text, `encoding="`+label+`"`)
	}

	units := func(text string, order binary.AppendByteOrder) []byte {
		var out []byte
		for _, u := range utf16.Encode([]rune(declare(text, "utf-16"))) {
			out = order.AppendUint16(out, u)
		}

		return out
	}

	single := func(text string, by func(r rune) (byte, bool)) []byte {
		out := make([]byte, 0, len(text))

		for _, r := range text {
			c, ok := by(r)
			if !ok {
				return nil
			}

			out = append(out, c)
		}

		return out
	}

	ansi := func(text string) []byte {
		return single(text, func(r rune) (byte, bool) {
			if r < 0x80 {
				return byte(r), true
			}

			return charset.To1252(r)
		})
	}

	return map[string]func(text string) []byte{
		"UTF-8":          func(text string) []byte { return []byte(text) },
		"UTF-8 BOM":      func(text string) []byte { return []byte(charset.UTF8BOM + text) },
		"UTF-16 LE":      func(text string) []byte { return units(text, binary.LittleEndian) },
		"UTF-16 LE BOM":  func(text string) []byte { return units("\ufeff"+text, binary.LittleEndian) },
		"UTF-16 BE":      func(text string) []byte { return units(text, binary.BigEndian) },
		"UTF-16 BE BOM":  func(text string) []byte { return units("\ufeff"+text, binary.BigEndian) },
		"Windows-1252":   func(text string) []byte { return ansi(declare(text, "windows-1252")) },
		"not said ANSI":  func(text string) []byte { return ansi(text) },
		"without a head": func(text string) []byte { return []byte(text[strings.Index(text, "?>")+2:]) },
		"ISO-8859-1": func(text string) []byte {
			return single(declare(text, "iso-8859-1"), func(r rune) (byte, bool) {
				return byte(r), charset.InLatin1(r)
			})
		},
	}
}

// decode is data as text, as encodings made it.
func decode(name string, data []byte) string {
	switch name {
	case "Windows-1252", "not said ANSI":
		return charset.Decode1252(data)
	case "ISO-8859-1":
		return charset.DecodeLatin1(data)
	}

	return strings.TrimPrefix(charset.DecodeText(data), charset.UTF8BOM)
}

// decorated is the text of a .flightplan with what no reader here knows:
// attributes, elements and comments, as a newer SkyDemon or another program
// may write them.
func decorated(text string) string {
	for _, one := range [][2]string{
		{`(<DivelementsFlightPlanner[^>]*>)`, "$1\r\n  <!-- Flug für Jörg -->\r\n  " +
			`<Weather Wind='270/15 "gusting"' Level="5000"><Station Name="Köln">né &amp; à</Station></Weather>`},
		{`<(PrimaryRoute|Route) `, `<$1 Colour="red" `},
		{`<(RhumbLineRoute|GreatCircleRoute) `, `<$1 Notes="a &gt; b" `},
		{`<LoadingPoint Name`, `<LoadingPoint Colour = 'blue' Name`},
		{`(<WeightBalance>)`, `$1<!-- weighed --><Scale Kg="1"/>`},
		{`(</DivelementsFlightPlanner>)`, `<Folder><Name>Alt &#228;</Name></Folder><?view zoom="3"?>$1` +
			"\r\n<!-- after -->\r\n"},
	} {
		text = regexp.MustCompile(one[0]).ReplaceAllString(text, one[1])
	}

	return text
}

// A document knows where in the file each value is, however it is encoded,
// and gives back the file as it was.
func TestDocument(t *testing.T) {
	t.Parallel()

	for _, f := range append(testFiles(t, routeExt), testFiles(t, aircraftExt)...) {
		for name, encode := range encodings() {
			data := encode(decorated(f.Text))
			if data == nil {
				t.Fatalf("%s isn't in %s", f.Name, name)
			}

			doc, err := readDocument(data)
			if err != nil {
				t.Errorf("%s in %s: %v", f.Name, name, err)

				continue
			}

			same, err := doc.with(nil)
			if err != nil || !slices.Equal(same, data) {
				t.Errorf("%s in %s isn't the same: %v", f.Name, name, err)
			}

			testPlaces(t, doc, doc.root)
		}
	}
}

// testPlaces checks where doc has the tags and values of an element.
func testPlaces(t *testing.T, doc *document, elem *element) {
	t.Helper()

	if got := string(doc.text[elem.From:elem.NameEnd]); got != "<"+elem.Name {
		t.Fatalf("%q isn't the start of %s", got, elem.Name)
	}

	if last := doc.text[elem.Open-1]; last != '>' {
		t.Fatalf("%s's start tag ends with %q", elem.Name, last)
	}

	if end := string(
		doc.text[elem.Close:elem.To],
	); elem.Close != elem.Open &&
		end != "</"+elem.Name+">" {
		t.Fatalf("%q isn't the end of %s", end, elem.Name)
	}

	for _, a := range elem.Attrs {
		raw := string(doc.text[a.From:a.To])
		if quote := doc.text[a.To]; quote != doc.text[a.From-1] || quote != '"' && quote != '\'' {
			t.Fatalf("%q has no quotes around it", raw)
		}

		value := strings.NewReplacer(
			"&gt;", ">", "&amp;", "&", "&lt;", "<", "&quot;", `"`).Replace(raw)
		if value != a.Value || !strings.HasPrefix(string(doc.text[a.Start:]), a.Name.Local) {
			t.Fatalf("%s's %s is %q, not %q", elem.Name, a.Name.Local, raw, a.Value)
		}
	}

	for _, child := range elem.Children {
		if child.From < elem.Open || child.To > elem.Close {
			t.Fatalf("%s isn't in %s", child.Name, elem.Name)
		}

		testPlaces(t, doc, child)
	}
}

// Edits are written in the file's encoding, and a character it doesn't have
// as a reference to it.
func TestDocumentWith(t *testing.T) {
	t.Parallel()

	const text = `<?xml version="1.0" encoding="utf-8"?><a><b n="é𝄞"/>ü<c n='x'/></a>`

	want := strings.NewReplacer("é𝄞", "Łódź 𝄞 é", "n='x'", "n=''").Replace(text)

	for name, encode := range encodings() {
		data := encode(text)
		if data == nil {
			// No file of a byte for each character has this one.
			data = encode(strings.ReplaceAll(text, "𝄞", ""))
		}

		doc, err := readDocument(data)
		if err != nil {
			t.Fatal(name, err)
		}

		b, c := doc.root.Children[0].attr("n"), doc.root.Children[1].attr("n")

		out, err := doc.with([]edit{
			{From: c.From, To: c.To, Text: ""}, {From: b.From, To: b.To, Text: "Łódź 𝄞 é"},
		})
		if err != nil {
			t.Fatal(name, err)
		}

		again, err := readDocument(out)
		if err != nil {
			t.Fatal(name, err)
		}

		if got := again.root.Children[0].value("n"); got != "Łódź 𝄞 é" {
			t.Errorf("%s: read again it is %q", name, got)
		}

		if strings.HasPrefix(name, "UTF") && decode(name, out) !=
			decode(name, encode(want)) {
			t.Errorf("%s: %q, want %q", name, decode(name, out), want)
		}

		if c := again.root.Children[1]; c.value("n") != "" || c.attr("n") == nil {
			t.Errorf("%s: the value isn't empty", name)
		}
	}
}

// Changes that overlap are refused, as one of them would be lost.
func TestDocumentWithOverlap(t *testing.T) {
	t.Parallel()

	doc, err := readDocument([]byte(`<a><b/><c/></a>`))
	if err != nil {
		t.Fatal(err)
	}

	for _, edits := range [][]edit{
		{{From: 3, To: 7, Text: ""}, {From: 5, To: 8, Text: ""}},
		{{From: 5, To: 3, Text: ""}},
	} {
		out, err := doc.with(edits)
		if err == nil {
			t.Errorf("%v made %s", edits, out)
		}
	}
}

// An element cut out of a file has the namespaces it needs with it.
func TestDocumentCut(t *testing.T) {
	t.Parallel()

	doc, err := readDocument([]byte(
		`<r xmlns:x="urn:x" xmlns="urn:r" n="1"><x:Aircraft xmlns="urn:own" x:Name="A"><x:B/></x:Aircraft></r>`,
	))
	if err != nil {
		t.Fatal(err)
	}

	const want = `<x:Aircraft xmlns:x="urn:x" xmlns="urn:own" x:Name="A"><x:B/></x:Aircraft>`
	if got := string(doc.cut(doc.root.Children[0])); got != want {
		t.Errorf("%s, want %s", got, want)
	}

	if got := string(doc.cut(doc.root)); got != string(doc.text) {
		t.Errorf("the root is %s", got)
	}
}

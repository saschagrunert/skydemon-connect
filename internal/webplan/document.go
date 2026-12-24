package webplan

import (
	"bytes"
	"encoding/binary"
	"encoding/xml"
	"errors"
	"fmt"
	"io"
	"slices"
	"strings"
	"unicode/utf16"
	"unicode/utf8"

	"github.com/saschagrunert/skydemon-connect/internal/charset"
)

// document is a SkyDemon file as text, with where in it its elements and
// their attributes are, so that a value can be replaced and all else of
// the pilot's file stays as it is, byte for byte: also what isn't read
// here, e.g. an attribute of a newer SkyDemon, or a comment.
type document struct {
	raw []byte
	// text is raw in UTF-8, without its byte order mark, which mark is the
	// length of, and enc how raw has its characters.
	text []byte
	mark int
	enc  encoding
	root *element
}

// element is an element of a document. Its places are in the text: From its
// <, NameEnd the end of its name, Open the end of its start tag, Close the
// start of its end tag and To the end of that. One without an end tag,
// <a />, has the last three alike.
type element struct {
	Name                           string
	From, NameEnd, Open, Close, To int
	Attrs                          []attribute
	// Children are the elements right in it, for those down to depthRead.
	Children []*element
}

// attribute is an attribute as read, and where its value is in the text,
// between its quotes.
type attribute struct {
	xml.Attr

	// Start is where its name starts.
	Start, From, To int
}

// depthRead is how deep a document's elements are noted: down to a loading
// point of a route's weight and balance, in the root's third generation.
const depthRead = 3

// encoding is how a file has the characters of its text.
type encoding struct {
	// size is how many bytes of the file text takes, nil for as many as in
	// UTF-8.
	size func(text []byte) int
	// add adds a character to b, nil for as in UTF-8. One the encoding
	// doesn't have is a reference to it, e.g. &#322;, which any reader of
	// XML takes in a value or a text.
	add func(b []byte, r rune) []byte
}

// sizeOf is how many bytes of the file text takes.
func (c *encoding) sizeOf(text []byte) int {
	if c.size == nil {
		return len(text)
	}

	return c.size(text)
}

// append adds text to b.
func (c *encoding) append(b []byte, text string) []byte {
	if c.add == nil {
		return append(b, text...)
	}

	for _, r := range text {
		b = c.add(b, r)
	}

	return b
}

var (
	errAttributes = errors.New("attributes not found again")
	errOverlap    = errors.New("changes that overlap")
)

// readDocument reads the XML file data, as charset.ReadXML decodes it: in
// UTF-8, UTF-16, Windows-1252 or ISO-8859-1, and, where it isn't UTF-8 but
// says nothing else, in Windows-1252, the ANSI code page charset takes
// where there is no Windows to ask.
func readDocument(data []byte) (*document, error) {
	// An encoding not known is told there.
	_, err := rootOf(data)
	if err != nil {
		return nil, err
	}

	d := decoded(data)

	err = d.scan()
	if err == nil || utf8.Valid(d.text) {
		return d, err
	}

	d.text, d.enc = []byte(charset.Decode1252(d.text)), oneByte(charset.To1252)
	err = d.scan()

	return d, err
}

// rootOf is the name of data's root element.
func rootOf(data []byte) (string, error) {
	var name string

	err := charset.ReadXML(data, func(dec *xml.Decoder) error {
		for {
			tok, err := dec.Token()
			if err != nil {
				return fmt.Errorf("read: %w", err)
			}

			if e, ok := tok.(xml.StartElement); ok {
				name = e.Name.Local

				return nil
			}
		}
	})
	if err != nil {
		return "", err
	}

	return name, nil
}

// decoded is data as text in the encoding it says it has, not scanned yet.
func decoded(data []byte) *document {
	d := &document{raw: data, text: data, mark: 0, enc: encoding{size: nil, add: nil}}

	switch label := declared(data); {
	case charset.IsUTF16(data):
		d.text, d.mark, d.enc = []byte(charset.DecodeText(data)), 0, utf16Of(data)
		if data[0] >= utf8.RuneSelf {
			d.mark = len(charset.UTF16LEBOM)
		}
	case bytes.HasPrefix(data, []byte(charset.UTF8BOM)):
		d.mark = len(charset.UTF8BOM)
		d.text = data[d.mark:]
	case charset.Is1252(label):
		d.text, d.enc = []byte(charset.Decode1252(data)), oneByte(charset.To1252)
	case charset.IsLatin1(label):
		d.text, d.enc = []byte(charset.DecodeLatin1(data)), oneByte(func(r rune) (byte, bool) {
			return byte(r), charset.InLatin1(r) //nolint:gosec // of Latin-1 with ok
		})
	case label != "" && !charset.IsUTF8(label):
		// ASCII, or UTF-16 that isn't: only what both have is safe.
		d.enc.add = oneByte(func(rune) (byte, bool) { return 0, false }).add
	}

	return d
}

// declared is the encoding data's XML declaration names, "" for UTF-8 or
// none.
func declared(data []byte) string {
	label := ""
	dec := xml.NewDecoder(bytes.NewReader(data))
	dec.CharsetReader = func(l string, in io.Reader) (io.Reader, error) {
		label = l

		return in, nil
	}

	for {
		tok, err := dec.RawToken()
		if err != nil {
			return label
		}

		switch tok.(type) {
		case xml.ProcInst, xml.StartElement:
			return label
		}
	}
}

// oneByte is an encoding of a byte for each character, byteOf's, which has
// all of ASCII.
func oneByte(byteOf func(r rune) (byte, bool)) encoding {
	return encoding{
		size: utf8.RuneCount,
		add: func(b []byte, r rune) []byte {
			if r < utf8.RuneSelf {
				return append(b, byte(r)) //nolint:gosec // ASCII
			}

			if c, ok := byteOf(r); ok {
				return append(b, c)
			}

			return fmt.Appendf(b, "&#%d;", r)
		},
	}
}

// utf16Of is the encoding of data, in UTF-16: big endian by its byte order
// mark or, as XML starts with a character of ASCII, by a NUL first.
func utf16Of(data []byte) encoding {
	var order binary.AppendByteOrder = binary.LittleEndian
	if data[0] == 0 || data[0] == 0xFE {
		order = binary.BigEndian
	}

	const unit = 2

	return encoding{
		size: func(text []byte) int {
			n := 0
			for _, r := range string(text) {
				n += unit * utf16.RuneLen(r)
			}

			return n
		},
		add: func(b []byte, r rune) []byte {
			for _, u := range utf16.AppendRune(nil, r) {
				b = order.AppendUint16(b, u)
			}

			return b
		},
	}
}

// scan notes d's elements, to the end of its root, as far as encoding/xml
// reads one: what follows is kept, but not looked at.
func (d *document) scan() error {
	dec := xml.NewDecoder(bytes.NewReader(d.text))
	// The text is UTF-8, whatever the file says.
	dec.CharsetReader = func(_ string, in io.Reader) (io.Reader, error) { return in, nil }

	var open []*element

	for {
		from := int(dec.InputOffset())

		tok, err := dec.Token()
		if err != nil {
			return fmt.Errorf("read: %w", err)
		}

		switch t := tok.(type) {
		case xml.StartElement:
			started := &element{
				Name:     t.Name.Local,
				From:     from,
				NameEnd:  0,
				Open:     int(dec.InputOffset()),
				Close:    0,
				To:       0,
				Attrs:    nil,
				Children: nil,
			}

			err = d.started(started, t.Attr, open)
			if err != nil {
				return err
			}

			open = append(open, started)
		case xml.EndElement:
			ended := open[len(open)-1]
			ended.Close, ended.To = from, int(dec.InputOffset())

			open = open[:len(open)-1]
			if len(open) == 0 {
				return nil
			}
		}
	}
}

// started notes elem, an element of attrs in those open, down to depthRead.
func (d *document) started(elem *element, attrs []xml.Attr, open []*element) error {
	if len(open) > depthRead {
		return nil
	}

	if len(open) == 0 {
		d.root = elem
	} else {
		parent := open[len(open)-1]
		parent.Children = append(parent.Children, elem)
	}

	return d.attributes(elem, attrs)
}

// attributes notes where elem's name ends and where its attributes are,
// attrs as encoding/xml read them, which made sure that each has a value in
// quotes, without a < in it.
func (d *document) attributes(elem *element, attrs []xml.Attr) error {
	tag := d.text[:elem.Open]
	next := elem.From + 1 + nameLen(tag[elem.From+1:])
	elem.NameEnd = next

	for _, a := range attrs {
		start := next + blanks(tag[next:])
		end := start + nameLen(tag[start:])

		quote := end + bytes.IndexAny(tag[end:], `"'`)
		if quote < end || end == start {
			return errAttributes
		}

		from := quote + 1

		n := bytes.IndexByte(tag[from:], tag[quote])
		if n < 0 {
			return errAttributes
		}

		elem.Attrs = append(elem.Attrs, attribute{Attr: a, Start: start, From: from, To: from + n})
		next = from + n + 1
	}

	return nil
}

// nameLen is how long the name b starts with is, as encoding/xml ends one:
// at a character of ASCII no name has.
func nameLen(b []byte) int {
	const ofNames = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_:.-"

	n := bytes.IndexFunc(b, func(r rune) bool {
		return r < utf8.RuneSelf && !strings.ContainsRune(ofNames, r)
	})
	if n < 0 {
		return len(b)
	}

	return n
}

// blanks is how many spaces, tabs and line breaks b starts with.
func blanks(b []byte) int { return len(b) - len(bytes.TrimLeft(b, " \t\r\n")) }

// attr is e's attribute of the name, nil without: of several the last, as
// encoding/xml has it.
func (e *element) attr(name string) *attribute {
	for i := range slices.Backward(e.Attrs) {
		if e.Attrs[i].Name.Local == name {
			return &e.Attrs[i]
		}
	}

	return nil
}

// value is the value of e's attribute of the name, "" without.
func (e *element) value(name string) string {
	if a := e.attr(name); a != nil {
		return a.Value
	}

	return ""
}

// all are the elements right in e of one of the names.
func (e *element) all(names ...string) []*element {
	var out []*element

	for _, c := range e.Children {
		if slices.Contains(names, c.Name) {
			out = append(out, c)
		}
	}

	return out
}

// edit replaces the text from From to To, which are alike to only put
// something there.
type edit struct {
	From, To int
	Text     string
}

// with is d's file with edits made, in its own encoding: every other byte
// is as it was. Of edits at one place the first comes first.
func (d *document) with(edits []edit) ([]byte, error) {
	edits = slices.Clone(edits)
	slices.SortStableFunc(edits, func(a, b edit) int { return a.From - b.From })

	text, raw := 0, d.mark
	out := append(make([]byte, 0, len(d.raw)), d.raw[:raw]...)

	for _, one := range edits {
		if one.From < text || one.To < one.From {
			return nil, errOverlap
		}

		kept := raw + d.enc.sizeOf(d.text[text:one.From])
		out = d.enc.append(append(out, d.raw[raw:kept]...), one.Text)
		raw = kept + d.enc.sizeOf(d.text[one.From:one.To])
		text = one.To
	}

	return append(out, d.raw[raw:]...), nil
}

// cut is an element of d as text of its own, with the namespaces the root
// names for all in it.
func (d *document) cut(elem *element) []byte {
	out := bytes.Clone(d.text[elem.From:elem.NameEnd])

	for _, a := range d.root.Attrs {
		if elem == d.root || !isNamespace(a.Attr) ||
			slices.ContainsFunc(
				elem.Attrs,
				func(own attribute) bool { return own.Name == a.Name },
			) {
			continue
		}

		out = append(out, ' ')
		out = append(out, d.text[a.Start:a.To+1]...)
	}

	return append(out, d.text[elem.NameEnd:elem.To]...)
}

// isNamespace reports whether a names a namespace, xmlns="..." or
// xmlns:x="...".
func isNamespace(a xml.Attr) bool { return a.Name.Space == "xmlns" || a.Name.Local == "xmlns" }

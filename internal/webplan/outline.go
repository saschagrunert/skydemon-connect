package webplan

import (
	"bytes"
	"cmp"
	"encoding/xml"
	"errors"
	"fmt"
	"hash/fnv"
	"io"
	"slices"

	"github.com/saschagrunert/skydemon-connect/internal/charset"
)

// outline is all that a program reads of the XML file data, one thing after
// another, to compare it with another file's: its elements by their names
// without a prefix, their attributes by name, the texts and the comments,
// known here or not. How it is laid out and encoded doesn't matter, nor what
// follows its root, as in document.scan.
//
// What leave reports true of is left out: an element by the names from the
// root's to its own, or, with attr, an attribute of it. leave is called of
// each element once with attr "", but not of those in one left out.
func outline(data []byte, leave func(names []string, attr string) bool) ([]byte, error) {
	var out outliner

	err := charset.ReadXML(data, func(dec *xml.Decoder) error {
		out = outliner{leave: leave, names: nil, out: bytes.Buffer{}}

		for {
			tok, err := dec.Token()

			switch {
			case errors.Is(err, io.EOF):
				return nil
			case err != nil:
				return fmt.Errorf("read: %w", err)
			case !out.add(tok):
				err = dec.Skip()
				if err != nil {
					return fmt.Errorf("read: %w", err)
				}
			case out.ended(tok):
				return nil
			}
		}
	})
	if err != nil {
		return nil, err
	}

	return out.out.Bytes(), nil
}

// outliner writes an outline.
type outliner struct {
	leave func(names []string, attr string) bool
	// names are those of the elements it is in.
	names []string
	out   bytes.Buffer
}

// add writes a token, and reports false for the start of an element that
// is left out.
func (o *outliner) add(tok xml.Token) bool {
	switch t := tok.(type) {
	case xml.StartElement:
		o.names = append(o.names, t.Name.Local)

		if o.leave(o.names, "") {
			o.names = o.names[:len(o.names)-1]

			return false
		}

		o.start(&t)
	case xml.EndElement:
		o.names = o.names[:len(o.names)-1]

		o.out.WriteByte('>')
	case xml.CharData:
		if text := bytes.TrimSpace(t); len(text) > 0 {
			fmt.Fprintf(&o.out, "%q", text)
		}
	case xml.Comment:
		fmt.Fprintf(&o.out, "!%q", []byte(t))
	}

	return true
}

// ended reports whether tok is the end of the root.
func (o *outliner) ended(tok xml.Token) bool {
	_, end := tok.(xml.EndElement)

	return end && len(o.names) == 0
}

// start writes a start tag, but for the attributes left out, and without
// the namespaces it names.
func (o *outliner) start(tag *xml.StartElement) {
	name := tag.Name.Local
	if name == primaryElement {
		// Which of a file's routes opens is no other route.
		name = routeElement
	}

	fmt.Fprintf(&o.out, "<%s", name)

	attrs := slices.DeleteFunc(slices.Clone(tag.Attr), func(a xml.Attr) bool {
		return isNamespace(a) || o.leave(o.names, a.Name.Local)
	})
	slices.SortStableFunc(attrs, func(a, b xml.Attr) int {
		return cmp.Compare(a.Name.Local, b.Name.Local)
	})

	for _, a := range attrs {
		fmt.Fprintf(&o.out, " %s=%q", a.Name.Local, a.Value)
	}
}

// all leaves nothing out of an outline.
func all([]string, string) bool { return false }

// digest is a short name for data: alike for the same.
func digest(data []byte) string {
	h := fnv.New64a()
	_, _ = h.Write(data) // never fails

	return fmt.Sprintf("%016x", h.Sum64())
}

// craftID is the ID of the aircraft of the element: the same for one held
// by a route and in its own file.
func craftID(element []byte) string {
	data, err := outline(element, all)
	if err != nil {
		data = element
	}

	return "a" + digest(data)
}

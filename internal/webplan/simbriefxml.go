package webplan

import (
	"encoding/json/v2"
	"encoding/xml"
	"errors"
	"fmt"
	"strings"

	"github.com/saschagrunert/skydemon-connect/internal/charset"
)

// answerElement is the root of SimBrief's answer as XML, which is how it
// answers unless asked for JSON, and what a pilot saves who opens the plan
// by hand.
const answerElement = "OFP"

// answerJSON is data, an answer of SimBrief's, as its JSON, in UTF-8: as it
// is but for its encoding, or made of its XML. SimBrief makes its JSON of
// the same XML: an element with nothing in it is {}, one of text a string,
// several of a name are a list. XML that can't be read, and JSON that is
// tooDeep, is JSON that can't be.
func answerJSON(data []byte) []byte {
	name, err := rootOf(data)
	if err != nil || name != answerElement {
		text := []byte(charset.DecodeText(data))
		if tooDeep(text) {
			return []byte(errTooDeep.Error())
		}

		return text
	}

	var root *answerNode

	err = charset.ReadXML(data, func(dec *xml.Decoder) error {
		root, err = readAnswer(dec)

		return err
	})
	if err != nil {
		return []byte(err.Error())
	}

	out, err := json.Marshal(root.value())
	if err != nil {
		return []byte(err.Error())
	}

	return out
}

// answerNode is an element of SimBrief's XML.
type answerNode struct {
	Name     string
	Text     strings.Builder
	Children []*answerNode
}

// maxDepth is far deeper than any element of SimBrief's, or a value of a
// call's argument, is.
const maxDepth = 100

var errTooDeep = errors.New("too deep in each other")

// tooDeep is whether data, as JSON, has values deeper than maxDepth in each
// other. They are read by calls as deep, and a browser has little room for
// those: it would stop the whole WebAssembly instead of giving an error.
func tooDeep(data []byte) bool {
	depth, text, escaped := 0, false, false

	for _, c := range data {
		switch {
		case escaped:
			escaped = false
		case c == '"':
			text = !text
		case text:
			escaped = c == '\\'
		default:
			depth += deeper(c)
		}

		if depth > maxDepth {
			return true
		}
	}

	return false
}

// deeper is by how much what follows c, outside a text, is deeper.
func deeper(c byte) int {
	switch c {
	case '[', '{':
		return 1
	case ']', '}':
		return -1
	}

	return 0
}

// readAnswer reads the root of dec.
func readAnswer(dec *xml.Decoder) (*answerNode, error) {
	// top is above the root.
	top := &answerNode{}
	open := []*answerNode{top}

	for {
		tok, err := dec.Token()
		if err != nil {
			return nil, fmt.Errorf("read: %w", err)
		}

		inner := open[len(open)-1]

		switch t := tok.(type) {
		case xml.StartElement:
			if len(open) > maxDepth {
				return nil, errTooDeep
			}

			node := &answerNode{Name: t.Name.Local}
			inner.Children = append(inner.Children, node)
			open = append(open, node)
		case xml.EndElement:
			open = open[:len(open)-1]
			if len(open) == 1 {
				return inner, nil
			}
		case xml.CharData:
			inner.Text.Write(t)
		}
	}
}

// value is n as in SimBrief's JSON, see answerJSON.
func (n *answerNode) value() any {
	if len(n.Children) == 0 {
		if text := n.Text.String(); strings.TrimSpace(text) != "" {
			return text
		}

		return map[string]any{}
	}

	out := make(map[string]any, len(n.Children))
	many := map[string][]any{}

	for _, c := range n.Children {
		many[c.Name] = append(many[c.Name], c.value())
	}

	for name, values := range many {
		out[name] = values
		if len(values) == 1 {
			out[name] = values[0]
		}
	}

	return out
}

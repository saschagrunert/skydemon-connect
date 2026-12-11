package pln_test

import (
	"bytes"
	"encoding/xml"
	"errors"
	"fmt"
	"io"
	"slices"
	"testing"

	"github.com/saschagrunert/skydemon-connect/internal/ident"
	"github.com/saschagrunert/skydemon-connect/internal/pln"
	"github.com/saschagrunert/skydemon-connect/internal/position"
	"github.com/saschagrunert/skydemon-connect/internal/prose"
	"github.com/saschagrunert/skydemon-connect/internal/route"
)

// plan is what a .pln says of its waypoints and names.
type plan struct {
	// texts are the elements' texts, by name, in order.
	texts map[string][]string
	// ids are the ATCWaypoints' id attributes.
	ids []string
}

// readPlan reads a .pln after its byte order mark, as XML, to its end.
func readPlan(b []byte) (plan, error) {
	p := plan{texts: map[string][]string{}, ids: nil}

	dec := xml.NewDecoder(bytes.NewReader(bytes.TrimPrefix(b, []byte("\uFEFF"))))

	var open []string

	for {
		tok, err := dec.Token()
		if errors.Is(err, io.EOF) {
			return p, nil
		}

		if err != nil {
			return p, fmt.Errorf("reading the plan: %w", err)
		}

		switch t := tok.(type) {
		case xml.StartElement:
			open = append(open, t.Name.Local)

			if t.Name.Local == "ATCWaypoint" {
				for _, a := range t.Attr {
					p.ids = append(p.ids, a.Value)
				}
			}
		case xml.EndElement:
			open = open[:len(open)-1]
		case xml.CharData:
			if len(open) > 0 && len(bytes.TrimSpace(t)) > 0 {
				name := open[len(open)-1]
				p.texts[name] = append(p.texts[name], string(t))
			}
		}
	}
}

// text is the plan's only text of the element name, "" for none.
func (p plan) text(name string) string {
	if texts := p.texts[name]; len(texts) == 1 {
		return texts[0]
	}

	return ""
}

// Any names and idents a route's points have, and any route name, make a
// plan that is XML, of a waypoint for each point, each by an ident of the
// avionics, once, its names those of the route on one line.
func FuzzWrite(f *testing.F) {
	f.Add(
		"Bonn-Hangelar - Leipzig & <Halle>",
		"Bonn-Hangelar",
		"ECHO (EDKB)",
		"E",
		"Town",
		"Mühlwald",
	)
	f.Add("", "", "", "", "", "")
	f.Add("]]>", `"quoted" & 'single'`, "NOVEMBER 1", "N1", "ReportingPoint", "<tag/>")
	f.Add("line\r\nbreak\ttab", "\x00\x01\x1f", "\xff\xfe", "EDKB", "Aerodrome", "\uFFFE\uFFFF")
	f.Add("\u2028\u0085", "ECHO", "ECHO", "VRP01", "RadioAid", "Ω Ж \u6771\u4eac")

	airports := []position.Airport{{Ident: "EDKB", Lat: 50.768764, Lon: 7.163931}}

	f.Fuzz(func(t *testing.T, title, depName, name, id, typ, destName string) {
		r := &route.Route{
			Name: title,
			Points: []route.Point{
				{
					Lat: 50.768764, Lon: 7.163931, Aerodrome: true, Type: "Aerodrome",
					Name: depName, Ident: id,
				},
				{Lat: 50.56, Lon: 7.17, LevelFt: 2300, Type: typ, Name: name, Ident: id},
				{Lat: 50.6, Lon: 6.75, LevelFt: 2300, Type: typ, Name: name, Ident: ident.Of(name)},
				{
					Lat: 51.42, Lon: 12.24, Aerodrome: true, Type: "Aerodrome",
					Name: destName, Ident: ident.Of(destName),
				},
			},
		}

		b, wps, err := pln.Write(r, 2300, airports)
		if err != nil {
			t.Fatal(err)
		}

		p, err := readPlan(b)
		if err != nil {
			t.Fatalf("not XML: %v\n%s", err, b)
		}

		ids := make([]string, 0, len(wps))
		for _, wp := range wps {
			ids = append(ids, wp.ID)
		}

		if len(wps) != len(r.Points) || !slices.Equal(p.ids, ids) ||
			!slices.Equal(p.texts["ICAOIdent"], ids) {
			t.Fatalf("waypoints %q, ids %q, idents %q", ids, p.ids, p.texts["ICAOIdent"])
		}

		for i, wp := range ids {
			if !ident.Valid(wp) || slices.Contains(ids[:i], wp) {
				t.Errorf("waypoint %d: %q of %q", i, wp, ids)
			}
		}

		for _, tc := range []struct{ element, want, or string }{
			{"Title", prose.OneLineAll(title), ids[0] + " to " + ids[len(ids)-1]},
			{"DepartureName", prose.OneLineAll(depName), ids[0]},
			{"DestinationName", prose.OneLineAll(destName), ids[len(ids)-1]},
		} {
			want := tc.want
			if want == "" {
				want = tc.or
			}

			if got := p.text(tc.element); got != want {
				t.Errorf("%s %q, want %q", tc.element, got, want)
			}
		}
	})
}

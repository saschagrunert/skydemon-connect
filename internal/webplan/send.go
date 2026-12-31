package webplan

import (
	"archive/zip"
	"bytes"
	"cmp"
	"compress/flate"
	"encoding/xml"
	"fmt"
	"io"
	"slices"
	"strconv"
	"strings"

	"github.com/saschagrunert/skydemon-connect/internal/charset"
	"github.com/saschagrunert/skydemon-connect/internal/flightplan"
)

// namesExt is the ending of the file that names a route's points.
const namesExt = ".gpx"

// checklistsMark is what a flight sent has in the place of its aircraft's
// checklists. Opened, a file has it no more, see withChecklists.
const checklistsMark = "<!-- SkyDemonConnect: checklists -->"

// send answers send: a zip of the route as picked, whole and alone, so that it
// opens where neither its aircraft nor its file's other routes are, and of a
// .gpx with the names of its points that another device can't know.
func (p *Planner) send(arg FlightArg) (SentFlight, []byte, error) {
	file, data, err := p.skydemon(arg)
	if err != nil {
		return SentFlight{}, nil, err
	}

	// The same in any air, as in skydemon.
	picked, err := p.pickOf(arg.Flight, arg.Picks, nil)
	if err != nil {
		return SentFlight{}, nil, err
	}

	r := picked.Route
	switch {
	case file.Same && (!file.WholeAircraft || r.File.Head.Routes > 1):
		data, file.WholeAircraft, err = picked.alone()
	case r.File.Direct:
		// Who gets it has to know, too, that nobody looked at its airspace.
		data, err = asDirectLine(data)
	}

	if err != nil {
		return SentFlight{}, nil, err
	}

	out := SentFlight{
		Aboard:        picked.aboard(),
		Registration:  picked.asRoute().Aircraft.Registration,
		WholeAircraft: file.WholeAircraft,
	}

	data, err = withoutChecklists(data)
	if err != nil {
		return SentFlight{}, nil, err
	}

	files := []zipped{{Name: file.Name, Data: data}}
	if names := p.namesToSend(r); len(names) > 0 {
		files = append(files, zipped{
			Name: strings.TrimSuffix(file.Name, routeExt) + namesExt, Data: gpxOf(names),
		})
	}

	data, err = zipOf(files)

	return out, data, err
}

// withoutChecklists is data, a .flightplan, with checklistsMark in the place of
// its aircraft's checklists. The page has no use for them, but they can be most
// of the file, and Safari on an iPhone cuts an address pasted into it after
// 8,192 characters.
func withoutChecklists(data []byte) ([]byte, error) {
	doc, err := readDocument(data)
	if err != nil {
		return nil, err
	}

	held := doc.held()
	if held == nil {
		return data, nil
	}

	var edits []edit
	for _, e := range held.all(checklistsElement) {
		edits = append(edits, edit{From: e.From, To: e.To, Text: checklistsMark})
	}

	return doc.with(edits)
}

// withChecklists is data, a file of the name, as it was before
// withoutChecklists where its aircraft's checklists are here, of the file as
// open before or of any other version of it, else without the mark.
func (p *Planner) withChecklists(name string, data []byte) []byte {
	if !strings.Contains(charset.DecodeText(data), checklistsMark) {
		return data
	}

	doc, err := readDocument(data)
	if err != nil || doc.held() == nil {
		// What is wrong with it is told as it is read.
		return data
	}

	held := doc.held()

	sent, err := doc.craft(held)
	if err != nil {
		return data
	}

	lists := p.checklistsOf(name, sent)

	var edits []edit

	for from := held.Open; ; {
		n := bytes.Index(doc.text[from:max(from, held.Close)], []byte(checklistsMark))
		if n < 0 {
			break
		}

		one := edit{From: from + n, To: from + n + len(checklistsMark), Text: ""}
		if len(edits) < len(lists) {
			one.Text = lists[len(edits)]
		}

		edits = append(edits, one)
		from = one.To
	}

	out, err := doc.with(edits)
	if err != nil {
		return data
	}

	return out
}

// checklistsOf are the checklists' elements of the aircraft c in a version of
// it that is here and has any: first that of an open file of the name.
func (p *Planner) checklistsOf(name string, c *craft) []string {
	var crafts []*craft

	for _, f := range p.files {
		if f.Head.Name == name {
			crafts = append(crafts, f.Craft)
		}
	}

	for _, known := range slices.Concat(crafts, p.crafts()) {
		if !same(known, c) {
			continue
		}

		doc, err := readDocument(known.XML)
		if err != nil {
			continue
		}

		var out []string
		for _, e := range doc.root.all(checklistsElement) {
			out = append(out, string(doc.text[e.From:e.To]))
		}

		if len(out) > 0 {
			return out
		}
	}

	return nil
}

// aboard are the people and the baggage of k, as its file has them.
func (k *pick) aboard() []Load {
	var out []Load

	for _, l := range k.Loads {
		if isPayload(l) {
			out = append(out, Load{Name: l.Name, Kg: whole(l.Amount)})
		}
	}

	return out
}

// alone is the file of k's route, which is as the pilot has it, with this route
// alone and with its aircraft where that is known, and whether it is in it.
func (k *pick) alone() ([]byte, bool, error) {
	file := k.Route.File

	data, isWhole, err := k.Route.handedOver(k.wanted())

	switch {
	case err == nil:
		return data, isWhole, nil
	case file.Head.Routes > 1:
		// As the pilot has it, it would tell of flights the page doesn't.
		return nil, false, about(file.Head.Name, problem(ProblemChanged, err.Error()))
	}

	return k.Route.Data, false, nil
}

// namesToSend are the names of r's points and alternates as shown here, as a
// .gpx of SkyDemon's has them, without those of the airfields, the radio aids
// and the towns every page knows, see everywhere.
func (p *Planner) namesToSend(r *planned) []gpxPoint {
	var (
		out []gpxPoint
		// What a SimBrief plan calls them itself, which its route can't.
		own []string
	)

	if r.File.SimBrief != nil {
		own = p.codesOf(r, r.Route)
	}

	for i, point := range slices.Concat(r.Route.Points, r.Route.Alternates) {
		kind := pointKind(&point)

		one := p.pointOf(&point)
		if i < len(own) && own[i] != "" && own[i] != one.ID {
			one = pointName{ID: own[i], Coded: true, Kind: kind, Name: ""}
		}

		// A mere position says less than its number, see nameIn.
		if nameIn(one.ID) == "" || p.everywhere(&point, kind, one.ID) {
			continue
		}

		out = append(out, sentAs(&point, &one))
	}

	return out
}

// everywhere reports whether every page calls a point by an ID: by its town, or
// by the places read, but for the example's own, which no other page has.
func (p *Planner) everywhere(point *flightplan.Point, kind PointKind, id string) bool {
	if id == p.byTown(point, kind).ID {
		return true
	}

	return (p.places == nil || !p.places.Example) && id == p.byPlace(point, kind).ID
}

// sentAs is a point by its name one as a .gpx of SkyDemon's has it.
func sentAs(point *flightplan.Point, one *pointName) gpxPoint {
	out := gpxPoint{
		Lat: gpxDegrees(point.Lat), Lon: gpxDegrees(point.Lon), Name: one.ID, Sym: "",
	}

	switch {
	case isPlace(pointKind(point)) && identIn(one.ID) != "":
		// An ident of five letters alone would be a fix's.
		out.Name, out.Sym = cmp.Or(one.Name, one.ID), one.ID
	case one.Kind == PointWaypoint && isFix(one.ID):
		out.Name, out.Sym = one.Name, one.ID
	}

	return out
}

// gpxDegrees is a position's half as SkyDemon's .gpx has it.
func gpxDegrees(deg float64) string {
	const decimals = 6

	return strconv.FormatFloat(deg, 'f', decimals, degreesBits)
}

// gpxOf is a .gpx of a route over points, which is read as one of SkyDemon's by
// its creator, see readGPX.
func gpxOf(points []gpxPoint) []byte {
	var b bytes.Buffer

	text := func(s string) {
		// It writes to memory alone.
		_ = xml.EscapeText(&b, []byte(s))
	}

	b.WriteString(xml.Header + `<gpx version="1.1" creator="SkyDemonConnect"` +
		` xmlns="http://www.topografix.com/GPX/1/1"><rte>`)

	for _, point := range points {
		b.WriteString(`<rtept lat="` + point.Lat + `" lon="` + point.Lon + `"><name>`)
		text(point.Name)
		b.WriteString("</name><sym>")
		text(point.Sym)
		b.WriteString("</sym></rtept>")
	}

	b.WriteString("</rte></gpx>")

	return b.Bytes()
}

// zipped is a file in a zip.
type zipped struct {
	Name string
	Data []byte
}

// zipOf is a zip of files, as small as it gets.
func zipOf(files []zipped) ([]byte, error) {
	var b bytes.Buffer

	w := zip.NewWriter(&b)
	w.RegisterCompressor(zip.Deflate, func(out io.Writer) (io.WriteCloser, error) {
		return flate.NewWriter(out, flate.BestCompression)
	})

	for _, f := range files {
		to, err := w.Create(f.Name)
		if err != nil {
			return nil, fmt.Errorf("zip %s: %w", f.Name, err)
		}

		_, err = to.Write(f.Data)
		if err != nil {
			return nil, fmt.Errorf("zip %s: %w", f.Name, err)
		}
	}

	err := w.Close()
	if err != nil {
		return nil, fmt.Errorf("end the zip: %w", err)
	}

	return b.Bytes(), nil
}

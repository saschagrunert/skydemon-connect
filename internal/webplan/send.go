package webplan

import (
	"archive/zip"
	"bytes"
	"cmp"
	"compress/flate"
	"encoding/xml"
	"errors"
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
// .gpx with the names of its points that another device can't know. Of a trip
// it is all its flights, which open there as that trip, see onTheirOwn and
// together. The aircraft's checklists stay out, see withoutChecklists.
func (p *Planner) send(arg SendArg) (SentFlight, []byte, error) {
	return p.sendAs(arg, withoutChecklists)
}

// lessOf is what of a file's data goes along: all but the checklists, see
// withoutChecklists, or all of it, see asItIs.
type lessOf func(data []byte) ([]byte, error)

// asItIs is data, whole.
func asItIs(data []byte) ([]byte, error) { return data, nil }

// sendAs is send, of the files what less leaves of them.
func (p *Planner) sendAs(arg SendArg, less lessOf) (SentFlight, []byte, error) {
	picks, err := p.picksToSend(&arg)
	if err != nil {
		return SentFlight{}, nil, err
	}

	files, whole, err := onTheirOwn(picks, less)
	if err != nil {
		return SentFlight{}, nil, err
	}

	note := ""

	if len(picks) > 1 {
		files, err = together(picks, files, less)
		if err != nil {
			return SentFlight{}, nil, err
		}

		note = shownNote(picks, arg.Flight)
	}

	if names := p.namesToSend(picks); len(names) > 0 {
		files = append(files, zipped{
			Name: strings.TrimSuffix(files[0].Name, routeExt) + namesExt, Data: gpxOf(names),
		})
	}

	out := SentFlight{
		Flights: len(picks), Aboard: nil, Registrations: nil, WholeAircraft: whole,
	}
	for _, one := range picks {
		out.add(one)
	}

	data, err := zipOf(files, note)

	return out, data, err
}

// picksToSend are the flights to send as picked: that of arg, or those of its
// trip in the order flown, one that is there twice as often.
func (p *Planner) picksToSend(arg *SendArg) ([]*pick, error) {
	if arg.Trip == "" {
		// The same in any air, as in skydemon.
		one, err := p.pickOf(arg.Flight, arg.Picks[arg.Flight], nil)

		return []*pick{one}, err
	}

	i := slices.IndexFunc(p.trips, func(j journey) bool {
		return j.Head.ID == arg.Trip && slices.Contains(j.Head.Flights, arg.Flight)
	})
	if i < 0 {
		return nil, problem(ProblemGone, "trip "+arg.Trip)
	}

	stops := p.trips[i].Stops

	out := make([]*pick, 0, len(stops))
	for _, one := range stops {
		out = append(out, one.pick(arg.Picks[one.Flight.Head.ID]))
	}

	return out, nil
}

// onTheirOwn are the files of picks, one of each, as less leaves them, and
// whether all have their aircraft whole.
func onTheirOwn(picks []*pick, less lessOf) ([]zipped, bool, error) {
	files, whole := make([]zipped, 0, len(picks)), true

	for _, one := range picks {
		file, data, err := one.toSend(less)
		if err != nil {
			return nil, false, err
		}

		files = append(files, zipped{Name: file.Name, Data: data})
		whole = whole && file.WholeAircraft
	}

	return files, whole, nil
}

// toSend is the file of k with its route alone, as less leaves it.
func (k *pick) toSend(less lessOf) (SkyDemonFile, []byte, error) {
	file, data, err := k.skydemon()
	if err != nil {
		return SkyDemonFile{}, nil, err
	}

	r := k.Route
	if file.Same && (!file.WholeAircraft || r.File.Head.Routes > 1) {
		data, file.WholeAircraft, err = k.alone()
	} else if _, text := r.File.way(); text != "" {
		// Who gets it has to know, too, that nobody looked at its airspace.
		data, err = marked(data, text)
	}

	if err != nil {
		return SkyDemonFile{}, nil, err
	}

	data, err = less(data)

	return file, data, err
}

// together are the files of a trip of picks, each of one of them: one file of
// them all where they have the same aircraft, as that is most of each. It is an
// error where they wouldn't open as this trip.
func together(picks []*pick, files []zipped, less lessOf) ([]zipped, error) {
	one, err := inOneFile(picks, files, less)
	if err != nil {
		return nil, err
	}

	if one != nil {
		files = []zipped{*one}
	} else {
		files = namedApart(files)
	}

	if !opensAs(files, picks) {
		return nil, problem(ProblemChanged, errNoTrip.Error())
	}

	return files, nil
}

// inOneFile is one file of the files of picks, nil where they have to be files
// of their own.
func inOneFile(picks []*pick, files []zipped, less lessOf) (*zipped, error) {
	if areTheirFile(picks) {
		file := picks[0].Route.File
		data, err := less(file.Data)

		return &zipped{Name: fileName(baseName(file.Head.Name), "", routeExt), Data: data}, err
	}

	name := tripName(picks)
	if name == "" || !areAlike(files) {
		return nil, nil //nolint:nilnil // see above
	}

	last := ""

	for _, mark := range []string{simOnly, readyOnly} {
		if strings.Contains(files[0].Name, mark) {
			last = mark
		}
	}

	data, err := joined(files)

	return &zipped{Name: fileName(name, last, routeExt), Data: data}, err
}

var errNoTrip = errors.New("its flights don't open as a trip")

// areTheirFile reports whether picks are all the routes of their file, whole
// and with nothing picked otherwise: sent as it is, it is the same file where
// it is open or kept.
func areTheirFile(picks []*pick) bool {
	file := picks[0].Route.File
	if file.Craft == nil || file.Head.Routes != len(picks) {
		return false
	}

	for i, one := range picks {
		if one.Route.File != file || one.Route.Route.Number != i+1 || !one.asOpened(one.wanted()) {
			return false
		}
	}

	return true
}

// areAlike reports whether files, each of one route, are the same but for that.
func areAlike(files []zipped) bool {
	var first string

	for i, file := range files {
		doc, err := readDocument(file.Data)
		if err != nil || len(doc.routes()) != 1 {
			return false
		}

		if i == 0 {
			first = doc.aroundRoutes()
		} else if doc.aroundRoutes() != first {
			return false
		}
	}

	return true
}

// joined is a file with the route of each of files, which are alike, in their
// order, as SkyDemon saves several. It opens the first of them.
func joined(files []zipped) ([]byte, error) {
	first, err := readDocument(files[0].Data)
	if err != nil {
		return nil, err
	}

	own := first.routes()[0]

	var edits []edit

	for _, file := range files[1:] {
		doc, err := readDocument(file.Data)
		if err != nil {
			return nil, err
		}

		one := doc.routes()[0]
		text := string(doc.cut(one))

		if one.Name == primaryElement {
			end := strings.LastIndex(text, primaryElement)
			text = text[:end] + routeElement + text[end+len(primaryElement):]
			text = strings.Replace(text, primaryElement, routeElement, 1)
		}

		edits = append(edits, edit{From: own.To, To: own.To, Text: first.before(own) + text})
	}

	return first.with(edits)
}

// aroundRoutes is what all routes of d share: their aircraft, and how the page
// made them, see mark.way.
func (d *document) aroundRoutes() string {
	var b strings.Builder
	for _, e := range d.root.all(aircraftElement, referenceElement) {
		b.Write(d.cut(e))
	}

	is, _ := d.readMark()
	_, text := is.way()
	b.WriteString(text)

	return b.String()
}

// tripName is what to call a file of all flights of picks: by their airfields,
// e.g. "EDKB-EDFE-EDKB", else as the file they are of. It is "" for those of
// several without codes, whose files name them.
func tripName(picks []*pick) string {
	file := picks[0].Route.File
	fields := append(make([]string, 0, 1+len(picks)), picks[0].Flight.Head.From.ID)
	areCoded, areOfOne := true, true

	for _, one := range picks {
		head := &one.Flight.Head
		fields = append(fields, head.To.ID)
		areCoded = areCoded && head.From.Coded && head.To.Coded
		areOfOne = areOfOne && one.Route.File == file
	}

	switch {
	case areCoded:
		return strings.Join(fields, "-")
	case areOfOne:
		return withoutSimOnly(baseName(file.Head.Name))
	}

	return ""
}

// namedApart are files with a number in the names of those called as one before.
func namedApart(files []zipped) []zipped {
	out := make([]zipped, 0, len(files))

	for _, file := range files {
		base := strings.TrimSuffix(file.Name, routeExt)
		isTaken := func(o zipped) bool { return o.Name == file.Name }

		for n := 2; slices.ContainsFunc(out, isTaken); n++ {
			file.Name = base + " " + strconv.Itoa(n) + routeExt
		}

		out = append(out, file)
	}

	return out
}

// opensAs reports whether files open as one trip of picks where nothing else
// is open.
func opensAs(files []zipped, picks []*pick) bool {
	there := New("")

	for _, file := range files {
		_, err := there.openData(file.Name, file.Data)
		if err != nil {
			return false
		}
	}

	return len(there.trips) == 1 &&
		slices.EqualFunc(there.trips[0].Stops, picks, func(s stop, k *pick) bool {
			return slices.Equal(s.Route.Route.Points, k.asRoute().Points)
		})
}

// shownNote is which of picks is of the flight, from 1, for the page that opens
// them to show that first, see shownIn of link.js.
func shownNote(picks []*pick, flight string) string {
	return strconv.Itoa(1 + slices.IndexFunc(picks, func(k *pick) bool {
		return k.Flight.Head.ID == flight
	}))
}

// add has s tell who and what is in picked, as its file has them, each once.
func (s *SentFlight) add(picked *pick) {
	for _, l := range picked.Loads {
		one := Load{Name: l.Name, Kg: whole(l.Amount)}
		if isPayload(l) && !slices.Contains(s.Aboard, one) {
			s.Aboard = append(s.Aboard, one)
		}
	}

	name := picked.asRoute().Aircraft.Registration
	if name != "" && !slices.Contains(s.Registrations, name) {
		s.Registrations = append(s.Registrations, name)
	}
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

// namesToSend are the names of the points of picks, each once, see namesOfRoute.
func (p *Planner) namesToSend(picks []*pick) []gpxPoint {
	var out []gpxPoint

	for _, one := range picks {
		for _, name := range p.namesOfRoute(one.Route) {
			if !slices.Contains(out, name) {
				out = append(out, name)
			}
		}
	}

	return out
}

// namesOfRoute are the names of r's points and alternates as shown here, as a
// .gpx of SkyDemon's has them, without those of the airfields, the radio aids
// and the towns every page knows, see everywhere.
func (p *Planner) namesOfRoute(r *planned) []gpxPoint {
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
// by the places read, but for the example's own, which no other page has, and the
// reporting points, which a page of another day may have otherwise.
func (p *Planner) everywhere(point *flightplan.Point, kind PointKind, id string) bool {
	if id == p.byTown(point, kind).ID {
		return true
	}

	return isPlace(kind) && (p.places == nil || !p.places.Example) &&
		id == p.byPlace(point, kind).ID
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

// zipOf is a zip of files with the note, "" for none, as small as it gets.
func zipOf(files []zipped, note string) ([]byte, error) {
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

	err := w.SetComment(note)
	if err != nil {
		return nil, fmt.Errorf("note of the zip: %w", err)
	}

	err = w.Close()
	if err != nil {
		return nil, fmt.Errorf("end the zip: %w", err)
	}

	return b.Bytes(), nil
}

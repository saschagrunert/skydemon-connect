package webplan

import (
	"bytes"
	"errors"
	"slices"
	"strings"

	"github.com/saschagrunert/skydemon-connect/internal/charset"
	"github.com/saschagrunert/skydemon-connect/internal/flightplan"
	"github.com/saschagrunert/skydemon-connect/internal/simbrief"
)

// open answers open.
func (p *Planner) open(arg OpenArg, data []byte) (Opened, error) {
	return p.openData(arg.Name, data)
}

// openData opens the content data of a file of the name, "" for one that
// has none: for open and simbriefAnswer.
func (p *Planner) openData(name string, data []byte) (Opened, error) {
	f, err := readFile(name, p.withChecklists(name, data))
	if err != nil {
		return Opened{}, about(name, err)
	}

	if f.Head.Kind == FileNames {
		return p.openNames(f)
	}

	i := slices.IndexFunc(p.files, func(o *opened) bool { return o.Head.ID == f.Head.ID })

	if i >= 0 {
		return Opened{
			File: p.files[i].Head, Again: true, Replaced: nil, Names: nil, List: p.listing(),
		}, nil
	}

	if f.SimBrief != nil {
		p.known.addPlan(f.SimBrief)

		f.Powers = p.mine.Powers
	}

	p.files = append(p.files, f)
	p.regroup()

	replaced := p.replace(f)

	return Opened{
		File: f.Head, Again: false, Replaced: replaced, Names: nil, List: p.listing(),
	}, nil
}

// openNames takes the names of points f has. It isn't open after that: what
// it is for is done, with the routes open now and those of another day.
func (p *Planner) openNames(f *opened) (Opened, error) {
	p.known.merge(f.Names)
	p.regroup()

	return Opened{
		File: f.Head, Again: false, Replaced: nil,
		Names: &Named{Points: f.Names.len(), Routes: p.routesOver(f.Names)},
		List:  p.listing(),
	}, nil
}

// replace has f, the file opened last, take the place of the version of it
// open before, which it closes and gives the ID of, nil without one: SkyDemon
// saves a route that was put right under the name it had.
func (p *Planner) replace(f *opened) *string {
	last := len(p.files) - 1

	i := slices.IndexFunc(p.files[:last], f.replaces)
	if i < 0 {
		return nil
	}

	id := p.files[i].Head.ID
	p.files[i] = f
	p.files = p.files[:last]
	p.regroup()

	return &id
}

// replaces reports whether f is another version of an older open file: of the
// same aircraft, or a file of routes of the same name that has a flight of
// its still. One without is another file, as a phone may give each the same
// name.
func (f *opened) replaces(older *opened) bool {
	if f.Head.Kind != older.Head.Kind {
		return false
	}

	if f.Head.Kind == FileAircraft {
		return same(f.Craft, older.Craft)
	}

	return f.Head.Name != "" && f.Head.Name == older.Head.Name &&
		slices.ContainsFunc(f.Head.Flights, func(id string) bool {
			return slices.Contains(older.Head.Flights, id)
		})
}

// about is err with the name of the file it is about, where it is a
// problem.
func about(name string, err error) error {
	e, ok := errors.AsType[*problemError](err)
	if !ok {
		return err
	}

	out := *e
	out.File = name

	return &out
}

// readFile is the file of the name with the content data, not matched with
// the others yet, see regroup. An error is a problemError.
func readFile(name string, data []byte) (*opened, error) {
	kind, err := fileKind(data)
	if err != nil {
		return nil, err
	}

	f := &opened{
		Head: OpenFile{
			ID:        "f" + digest(data),
			Name:      name,
			Kind:      kind,
			Flights:   nil,
			Aircraft:  nil,
			Routes:    0,
			Skipped:   nil,
			Generated: nil,
			SimulatorOnly: kind == FileSimBrief ||
				kind == FileRoute && (ofSimBrief(name) || isSimOnly(name)),
		},
		Data:       data,
		Parsed:     nil,
		ParsedWith: "",
		Routes:     nil,
		Craft:      nil,
		SimBrief:   nil,
		Powers:     nil,
		Mixed:      nil,
		Names:      nil,
		mark:       mark{},
	}

	err = f.read()
	if err != nil {
		return nil, err
	}

	if f.Craft != nil {
		f.Craft.Head.File = &f.Head.ID
		f.Head.Aircraft = &f.Craft.Head.ID
		f.Head.SimulatorOnly = f.Head.SimulatorOnly || f.Craft.Head.SimulatorOnly
	}

	return f, nil
}

// read reads the content of f by its kind.
func (f *opened) read() error {
	var err error

	switch f.Head.Kind {
	case FileAircraft:
		f.Craft, err = readCraft(f.Data)
	case FileRoute:
		err = f.readRoutes()
	case FileSimBrief:
		err = f.readSimBrief()
	case FileNames:
		f.Names, err = readNames(f.Data)
	}

	return err
}

// isMade reports whether the page made f, so that the pilot has it nowhere
// else: a way back, or one that nobody looked at, see isUnseen.
func (f *opened) isMade() bool { return f.Back != nil || f.isUnseen() }

// isUnseen reports whether nobody looked at the airspace on f's way, as the
// page made that: a direct line, a changed route, or one of a text.
func (f *opened) isUnseen() bool { return f.Direct || f.Changed || f.Pasted }

// madeName is what the name of a file made of f has behind the title, "" for
// nothing, and where it is in that already.
func (f *opened) madeName(title string) string {
	switch {
	case f.Direct:
		return quickName
	case f.Changed && !changedRE.MatchString(title):
		return changedName
	case f.Pasted:
		return pastedName
	}

	return ""
}

// ofSimBrief reports whether a .flightplan of the name is one made of a
// SimBrief plan, by the page or by the app's import, which both say so in
// the name, in every version, e.g. SimBrief.flightplan: also of a copy, or
// one a phone or a mail named anew, e.g. "SimBrief (1).flightplan.txt".
// Nothing in the file tells.
func ofSimBrief(name string) bool {
	return strings.Contains(strings.ToLower(name), "simbrief")
}

// fileKind tells what the file data is by its content, as a phone may give
// it another name. An error is a problemError: it is nothing the planner
// opens, or too large for that.
func fileKind(data []byte) (FileKind, error) {
	// A file of any size is told by its start.
	const most = 64 << 10

	head := data[:min(len(data), most)]

	// What a computer that crashed left may be all NULs.
	const nothing = "\x00 \t\r\n" + charset.UTF8BOM

	text := strings.TrimLeft(charset.DecodeText(head), nothing)
	if text == "" && len(bytes.Trim(data[len(head):], nothing)) == 0 {
		return "", problem(ProblemEmpty, "")
	}

	kind, err := kindOfHead(head, text)
	if err != nil {
		return "", err
	}

	if most := mostOf(kind); len(data) > most {
		tooLarge := problem(ProblemTooLarge, "")
		tooLarge.Max = &most

		return "", tooLarge
	}

	return kind, nil
}

// kindOfHead is fileKind's of the start of a file, and that as text.
func kindOfHead(head []byte, text string) (FileKind, error) {
	root, err := rootOf(head)

	switch {
	case root == flightPlanElement:
		return FileRoute, nil
	case root == aircraftElement:
		return FileAircraft, nil
	case root == gpxElement, root == fplElement,
		strings.HasPrefix(strings.ToUpper(text), gfpStart):
		return FileNames, nil
	case root == answerElement, strings.HasPrefix(text, "{") && strings.Contains(text, `"fetch"`):
		return FileSimBrief, nil
	case root != "":
		return "", problem(ProblemNotSkyDemon, "a file of "+root)
	case err != nil && (strings.Contains(text, "<"+flightPlanElement) ||
		strings.Contains(text, "<"+aircraftElement)):
		return "", problem(ProblemDamaged, err.Error())
	}

	return "", problem(ProblemNotSkyDemon, "")
}

// mostOf is the most bytes that are read of a file of the kind.
func mostOf(kind FileKind) int {
	switch kind {
	case FileSimBrief, FileNames:
		// A pilot may have many user waypoints, and userwaypoints reads as
		// much of them.
		return simbrief.MaxAnswer
	case FileRoute, FileAircraft:
	}

	return flightplan.MaxFile
}

// readCraft is the aircraft of data, an .aircraft file.
func readCraft(data []byte) (*craft, error) {
	doc, err := readDocument(data)
	if err != nil {
		return nil, problem(ProblemDamaged, err.Error())
	}

	c, err := doc.craft(doc.root)
	if err != nil {
		return nil, problem(ProblemDamaged, err.Error())
	}

	if c.Plane.Name == "" && c.Plane.Registration == "" {
		// Another program's, e.g. a simulator's: SkyDemon's have a name.
		return nil, problem(ProblemNotSkyDemon, "an aircraft without a name")
	}

	c.Data = data

	return c, nil
}

// craft is the aircraft of e, an Aircraft element of d.
func (d *document) craft(e *element) (*craft, error) {
	text := d.cut(e)

	plane, err := flightplan.ParseAircraft(bytes.NewReader(text))
	if err != nil {
		return nil, err
	}

	return &craft{
		Head: Aircraft{
			ID:            craftID(text),
			Name:          plane.Name,
			Registration:  plane.Registration,
			Type:          plane.Type,
			Kept:          KeptNo,
			File:          nil,
			SimulatorOnly: isSimOnly(plane.Name),
			Flies:         flies(plane),
		},
		Plane: plane, XML: text, Data: nil, Stored: "",
	}, nil
}

// held is the element of the aircraft d, a .flightplan, holds, nil without.
func (d *document) held() *element {
	held := d.root.all(aircraftElement)
	if len(held) == 0 {
		return nil
	}

	return held[len(held)-1]
}

// maxRoutes and maxPoints are the most routes of a .flightplan, and the
// most points of one: far more than a pilot's file has, but with more the
// page would stand still for many seconds, at each tap.
const (
	maxRoutes = 100
	maxPoints = 1000
)

// readRoutes reads the aircraft f, a .flightplan, holds, and which of its
// routes can't be flown.
func (f *opened) readRoutes() error {
	doc, err := readDocument(f.Data)
	if err != nil {
		return problem(ProblemDamaged, err.Error())
	}

	if held := doc.held(); held != nil {
		f.Craft, err = doc.craft(held)
		if err != nil {
			return problem(ProblemDamaged, err.Error())
		}
	}

	f.mark, _ = doc.readMark()

	routes, skipped, err := flightplan.ParseRoutes(bytes.NewReader(f.Data), nil)
	if err != nil {
		return problem(ProblemNoRoute, err.Error())
	}

	if tooMany(routes) {
		return problem(ProblemTooLarge, "")
	}

	f.Head.Routes = routes[0].FileRoutes
	f.Head.Skipped = skippedOf(routes, skipped)

	for i, route := range doc.routes() {
		if strings.EqualFold(route.value("Rules"), "Mixed") {
			f.Mixed = append(f.Mixed, i+1)
		}
	}

	return nil
}

// tooMany reports whether routes, those of a file, are more than maxRoutes
// or one has more than maxPoints.
func tooMany(routes []flightplan.Route) bool {
	return routes[0].FileRoutes > maxRoutes ||
		slices.ContainsFunc(routes, func(r flightplan.Route) bool {
			return len(r.Points) > maxPoints
		})
}

// skippedOf are the routes of a file that can't be flown, by their numbers:
// those that aren't among routes, the others. why says it of each of them,
// in the file's order.
func skippedOf(routes []flightplan.Route, why []error) []Skipped {
	if len(why) == 0 {
		return nil
	}

	flown := make([]int, 0, len(routes))
	for i := range routes {
		flown = append(flown, routes[i].Number)
	}

	out := make([]Skipped, 0, len(why))

	for number := 1; number <= routes[0].FileRoutes && len(out) < len(why); number++ {
		if slices.Contains(flown, number) {
			continue
		}

		reason := why[len(out)]

		inner := errors.Unwrap(reason)
		if inner != nil {
			reason = inner
		}

		out = append(out, Skipped{Number: number, Detail: reason.Error()})
	}

	return out
}

// readSimBrief reads the plan f is, an answer of SimBrief's.
func (f *opened) readSimBrief() error {
	plan, err := savedPlan(f.Data)
	if err != nil {
		return err
	}

	f.SimBrief = plan
	f.Head.Routes = 1

	if !plan.Generated.IsZero() {
		made := plan.Generated.UnixMilli()
		f.Head.Generated = &made

		if plan.ID != "" {
			// Asked again, SimBrief answers with the same plan, but with
			// e.g. how long that took.
			f.Head.ID = "s" + digest([]byte(plan.ID+" "+plan.Generated.String()))
		}
	}

	return nil
}

// closeFile answers close.
func (p *Planner) closeFile(arg FileArg) (Listing, error) {
	f, err := p.fileOf(arg.File)
	if err != nil {
		return Listing{}, err
	}

	p.files = slices.DeleteFunc(p.files, func(o *opened) bool { return o == f })
	p.regroup()

	return p.listing(), nil
}

// list answers list.
func (p *Planner) list(None) (Listing, error) { return p.listing(), nil }

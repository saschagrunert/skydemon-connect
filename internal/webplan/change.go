package webplan

import (
	"bytes"
	"cmp"
	"errors"
	"fmt"
	"reflect"
	"slices"
	"strconv"
	"strings"

	"github.com/saschagrunert/skydemon-connect/internal/flightplan"
	"github.com/saschagrunert/skydemon-connect/internal/route"
)

// SkyDemon's elements and attributes of a .flightplan that a pick changes,
// see internal/flightplan, which reads them.
const (
	flightPlanElement = "DivelementsFlightPlanner"
	aircraftElement   = "Aircraft"
	referenceElement  = "AircraftReference"
	primaryElement    = "PrimaryRoute"
	routeElement      = "Route"
	alternateElement  = "Alternate"
	balanceElement    = "WeightBalance"
	loadElement       = "LoadingPoint"
	checklistsElement = "ChecklistBundle"
	airfieldsElement  = "ReferencedAirfields"

	nameAttr    = "Name"
	levelAttr   = "Level"
	reachedAttr = "LevelChange"
	cruiseAttr  = "CruiseProfile"
	fuelAttr    = "PlannedFuel"
	weightAttr  = "Weight"

	// routeLevel is a leg's Level at the route's, which changes with it.
	routeLevel = "MSL"
	// atEnd and byStart are the LevelChange of a leg, see
	// route.Point.LevelAtEnd.
	atEnd   = "F"
	byStart = "B"
)

var (
	errNoRoute    = errors.New("the route isn't there")
	errNotAsAsked = errors.New("it isn't as picked")
	errNotKept    = errors.New("more than what was picked changed")
)

// wanted is what a route's file is to have instead of what it has.
type wanted struct {
	// Route is the route as picked, of the same points.
	Route *flightplan.Route
	// Craft is the aircraft to put in, nil to leave it as it is.
	Craft *craft
	// Alone is whether the file's other routes are left out.
	Alone bool
}

// change is the making of a route's file into another: edits of doc.
type change struct {
	doc *document
	// route is the route's element, its Number of the file's.
	route *element
	edits []edit
}

// rewrite is r's file with r as w wants it, and all else as it is: read
// again and compared with both.
func (r *planned) rewrite(w *wanted) ([]byte, error) {
	doc, err := readDocument(r.Data)
	if err != nil {
		return nil, err
	}

	c := &change{doc: doc, route: doc.route(r.Route.Number), edits: nil}
	if c.route == nil {
		return nil, errNoRoute
	}

	c.levels(r.Route, w.Route)

	if w.Route.CruiseProfile != r.Route.CruiseProfile {
		c.set(c.route, cruiseAttr, w.Route.CruiseProfile, levelAttr)
	}

	if w.Craft != nil {
		c.aircraft(string(w.Craft.XML))
	}

	if !slices.Equal(w.Route.Loads, r.Route.Loads) {
		c.loads(w.Route.Loads)
	}

	if w.Alone {
		c.alone()
	}

	out, err := doc.with(c.edits)
	if err != nil {
		return nil, err
	}

	return out, r.compare(out, w)
}

// routes are the elements of d's routes, as flightplan counts them.
func (d *document) routes() []*element { return d.root.all(primaryElement, routeElement) }

// route is the element of the number-th of d's routes, from 1, nil without.
func (d *document) route(number int) *element {
	all := d.routes()
	if number < 1 || number > len(all) {
		return nil
	}

	return all[number-1]
}

// legs are the elements of the legs of r, a route's.
func legs(r *element) []*element {
	return slices.DeleteFunc(slices.Clone(r.Children), func(e *element) bool {
		return e.Name == alternateElement || e.Name == balanceElement || e.value("To") == ""
	})
}

// set gives the element's attribute of the name the value: put after the
// attribute called after, else after its last, where it has none.
func (c *change) set(elem *element, name, value, after string) {
	value = flightplan.Attr(value)

	if a := elem.attr(name); a != nil {
		c.edits = append(c.edits, edit{From: a.From, To: a.To, Text: value})

		return
	}

	place := elem.NameEnd
	if n := len(elem.Attrs); n > 0 {
		place = elem.Attrs[n-1].To + 1
	}

	if a := elem.attr(after); a != nil {
		place = a.To + 1
	}

	c.edits = append(c.edits, edit{From: place, To: place, Text: " " + name + `="` + value + `"`})
}

// levels sets the altitudes of want, where they aren't those of was. A leg
// that has none of its own is at the route's, and stays so where it can.
func (c *change) levels(was, want *flightplan.Route) {
	if want.LevelFt != was.LevelFt || want.FlightLevel != was.FlightLevel {
		c.set(c.route, levelAttr, flightplan.LevelAttr(want.LevelFt, want.FlightLevel), "StartType")
	}

	for i, e := range legs(c.route) {
		// The start is point 0.
		if i+1 < len(want.Points) {
			c.leg(e, want, &want.Points[i+1])
		}
	}
}

// leg sets the altitude of leg, that of want to p.
func (c *change) leg(leg *element, want *flightplan.Route, p *flightplan.Point) {
	ft, isFL := legLevel(leg, want)
	if ft != p.LevelFt || isFL != p.FlightLevel {
		level := flightplan.LevelAttr(p.LevelFt, p.FlightLevel)
		if p.LevelFt == 0 || p.LevelFt == want.LevelFt && p.FlightLevel == want.FlightLevel {
			level = routeLevel
		}

		c.set(leg, levelAttr, level, "ToType")
	}

	if p.LevelAtEnd != strings.EqualFold(leg.value(reachedAttr), atEnd) {
		change := byStart
		if p.LevelAtEnd {
			change = atEnd
		}

		c.set(leg, reachedAttr, change, levelAttr)
	}
}

// legLevel is the altitude of the leg e of the route want: its own, else
// the route's.
func legLevel(e *element, want *flightplan.Route) (int, bool) {
	if ft, isFL := flightplan.ParseLevel(e.value(levelAttr)); ft != 0 {
		return ft, isFL
	}

	return want.LevelFt, want.FlightLevel
}

// aircraft puts an aircraft, its element as text, in the place of the
// file's or of the reference to one.
func (c *change) aircraft(text string) {
	places := c.doc.root.all(aircraftElement, referenceElement)
	if len(places) == 0 {
		at := c.doc.root.Open
		c.edits = append(c.edits, edit{From: at, To: at, Text: "\n  " + text})

		return
	}

	c.edits = append(c.edits, edit{From: places[0].From, To: places[0].To, Text: text})
	c.remove(places[1:])
}

// remove takes elements out, each with the space before it.
func (c *change) remove(elements []*element) {
	for _, e := range elements {
		c.edits = append(c.edits, edit{From: e.From - len(c.doc.before(e)), To: e.To, Text: ""})
	}
}

// before is the space before e, its line's indentation.
func (d *document) before(e *element) string {
	text := d.text[:e.From]

	return string(text[len(bytes.TrimRight(text, " \t\r\n")):])
}

// loads makes the route's weight and balance want: only the amounts, where
// its places are the same.
func (c *change) loads(want []route.Load) {
	boxes := c.route.all(balanceElement)

	points := make([]*element, 0, len(want))
	for _, box := range boxes {
		points = append(points, box.all(loadElement)...)
	}

	if slices.EqualFunc(points, want, func(e *element, l route.Load) bool {
		return e.value(nameAttr) == l.Name
	}) {
		for i, e := range points {
			if text := amountAttr(want[i].Amount); !sameAmount(e.value(weightAttr), text) {
				c.set(e, weightAttr, text, nameAttr)
			}
		}
	} else {
		c.places(boxes, points, want)
	}

	for _, l := range want {
		if l.Fuel {
			// The first tank's, as SkyDemon has it.
			const decimals = 6

			c.set(c.route, fuelAttr, strconv.FormatFloat(l.Amount, 'f', decimals, 64), "Rules")

			break
		}
	}
}

// places puts want in the place of points, the loading points of boxes, the
// route's weight and balance, where it has one.
func (c *change) places(boxes, points []*element, want []route.Load) {
	space := "\n      "
	if len(points) > 0 {
		space = cmp.Or(c.doc.before(points[0]), " ")
	}

	var b strings.Builder

	for _, l := range want {
		b.WriteString(space + `<` + loadElement + ` ` + nameAttr + `="` + flightplan.Attr(l.Name) +
			`" ` + weightAttr + `="` + amountAttr(l.Amount) + `" />`)
	}

	text := b.String()

	switch {
	case len(points) > 0:
		at := points[0].From - len(c.doc.before(points[0]))
		c.edits = append(c.edits, edit{From: at, To: at, Text: text})
		c.remove(points)
	case len(boxes) > 0:
		c.fill(boxes[0], text)
	default:
		// Before the airfields, as SkyDemon has it.
		at, after := c.route.Close, "\n  "
		if airfields := c.route.all(airfieldsElement); len(airfields) > 0 {
			at, after = airfields[0].From, "\n    "
		}

		c.edits = append(c.edits, edit{From: at, To: at, Text: `<` + balanceElement + `>` + text +
			"\n    </" + balanceElement + ">" + after})
	}
}

// fill puts text into box, which has no element in it, also where it is one
// without an end tag, <WeightBalance />.
func (c *change) fill(box *element, text string) {
	if box.To > box.Open {
		c.edits = append(c.edits, edit{From: box.Open, To: box.Open, Text: text})

		return
	}

	const end = "/>"

	tag := c.doc.text[box.From : box.Open-len(end)]
	name := c.doc.text[box.From+1 : box.NameEnd]

	c.edits = append(c.edits, edit{
		From: box.From + len(bytes.TrimRight(tag, " \t\r\n")), To: box.Open,
		Text: ">" + text + "\n    </" + string(name) + ">",
	})
}

// amountAttr is an amount as SkyDemon writes it, with two decimals, or more
// for one that has more.
func amountAttr(amount float64) string {
	const decimals = 2

	text := strconv.FormatFloat(amount, 'f', decimals, 64)
	if sameAmount(text, strconv.FormatFloat(amount, 'f', -1, 64)) {
		return text
	}

	return strconv.FormatFloat(amount, 'f', -1, 64)
}

// sameAmount reports whether two amounts as text are the same number.
func sameAmount(a, b string) bool {
	x, errX := strconv.ParseFloat(strings.TrimSpace(a), 64)
	y, errY := strconv.ParseFloat(strings.TrimSpace(b), 64)

	return errX == nil && errY == nil && x == y
}

// alone leaves the file's other routes out, and makes the route the one
// that opens.
func (c *change) alone() {
	c.remove(slices.DeleteFunc(c.doc.routes(), func(e *element) bool { return e == c.route }))

	if c.route.Name == primaryElement {
		return
	}

	// Without a prefix it may have.
	for _, end := range []int{c.route.NameEnd, c.doc.endName(c.route)} {
		c.edits = append(c.edits, edit{
			From: end - len(c.route.Name), To: end, Text: primaryElement,
		})
	}
}

// endName is where the name in e's end tag ends.
func (d *document) endName(e *element) int {
	const start = len("</")

	return e.Close + start + nameLen(d.text[e.Close+start:e.To])
}

// putAircraft is file, a .flightplan, with aircraft, a craft's XML, in the
// place of its aircraft or of the reference to one, all else as it is.
func putAircraft(file, aircraft []byte) ([]byte, error) {
	doc, err := readDocument(file)
	if err != nil {
		return nil, err
	}

	c := &change{doc: doc, route: nil, edits: nil}
	c.aircraft(string(aircraft))

	return doc.with(c.edits)
}

// compare is an error where out, made of r's file as w wants it, isn't so
// when it is read again, or has anything else changed.
func (r *planned) compare(out []byte, w *wanted) error {
	doc, err := readDocument(out)
	if err != nil {
		return err
	}

	routes, _, err := flightplan.ParseRoutes(bytes.NewReader(out), r.folder())
	if err != nil {
		return fmt.Errorf("read again: %w", err)
	}

	i := slices.IndexFunc(
		routes,
		func(one flightplan.Route) bool { return one.Number == w.number(r) },
	)
	if i < 0 {
		return errNoRoute
	}

	want := *w.Route
	want.Alternates = r.alternates(&want)

	if w.Craft != nil {
		want.Aircraft = w.Craft.Plane.Aircraft

		held := doc.held()
		if held == nil || craftID(doc.cut(held)) != w.Craft.Head.ID {
			return fmt.Errorf("aircraft: %w", errNotAsAsked)
		}
	}

	if !reflect.DeepEqual(pickedOf(&routes[i]), pickedOf(&want)) {
		return fmt.Errorf("route: %w", errNotAsAsked)
	}

	return r.kept(out, w)
}

// folder has r's aircraft, to read a file with that only names it.
func (r *planned) folder() hangar {
	if r.Craft == nil {
		return nil
	}

	return hangar{r.Craft}
}

// alternates are r's alternates in the route want: one at the route's
// altitude goes with it.
func (r *planned) alternates(want *flightplan.Route) []flightplan.Point {
	out := slices.Clone(r.Route.Alternates)

	for i := range out {
		if r.goesAlong(i) {
			out[i].LevelFt, out[i].FlightLevel = want.LevelFt, want.FlightLevel
		}
	}

	return out
}

// goesAlong reports whether r's i-th alternate is at the route's altitude,
// whatever that is, as it has none of its own.
func (r *planned) goesAlong(i int) bool {
	was, alternate := r.Route, &r.Route.Alternates[i]

	return alternate.LevelFt == was.LevelFt && alternate.FlightLevel == was.FlightLevel &&
		!r.ownAlternate(i)
}

// ownAlternate reports whether r's i-th alternate has an altitude of its
// own, also one that is the route's.
func (r *planned) ownAlternate(i int) bool {
	doc, err := readDocument(r.Data)
	if err != nil {
		return false
	}

	element := doc.route(r.Route.Number)
	if element == nil {
		return false
	}

	// As flightplan reads them: without one of no position.
	n := 0

	for _, alt := range element.all(alternateElement) {
		_, _, err := flightplan.ParsePosition(alt.value("To"))
		if err != nil {
			continue
		}

		if n == i {
			ft, _ := flightplan.ParseLevel(alt.value(levelAttr))

			return ft != 0
		}

		n++
	}

	return false
}

// pickedOf is r without what isn't the file's own but the reading's, and
// without what follows from the aircraft, which is compared by itself.
func pickedOf(r *flightplan.Route) flightplan.Route {
	out := flightplan.Route{
		Points:        r.Points,
		Alternates:    slices.Concat([]flightplan.Point{}, r.Alternates),
		LevelFt:       r.LevelFt,
		FlightLevel:   r.FlightLevel,
		VFR:           r.VFR,
		Aircraft:      r.Aircraft,
		CruiseProfile: r.CruiseProfile,
		Departure:     r.Departure,
		Loads:         slices.Concat([]route.Load{}, r.Loads),
	}

	return out
}

// kept is an error where out, made of r's file as w wants it, has anything
// else changed than what w has otherwise than r.
func (r *planned) kept(out []byte, w *wanted) error {
	free := changeable{
		Levels:   !sameLevels(w.Route, r.Route),
		Cruise:   w.Route.CruiseProfile != r.Route.CruiseProfile,
		Aircraft: w.Craft != nil,
		Loads:    !slices.Equal(w.Route.Loads, r.Route.Loads),
		Others:   w.Alone,
	}

	before, err := free.rest(r.Data, r.Route.Number)
	if err != nil {
		return err
	}

	after, err := free.rest(out, w.number(r))
	if err != nil {
		return err
	}

	if !bytes.Equal(before, after) {
		return errNotKept
	}

	return nil
}

// changeable is what of a route's file may be another once it is changed:
// of the route its altitudes, its power and its loads, and of the file the
// aircraft and the other routes.
type changeable struct{ Levels, Cruise, Loads, Aircraft, Others bool }

// rest is the outline of data without what may be another, its route the
// number-th.
func (c *changeable) rest(data []byte, number int) ([]byte, error) {
	// A route, or the aircraft, is right in the root.
	const depth = 2

	seen := 0

	return outline(data, func(names []string, attr string) bool {
		if len(names) < depth {
			return false
		}

		switch names[1] {
		case aircraftElement, referenceElement:
			return c.Aircraft
		case primaryElement, routeElement:
		default:
			return false
		}

		if len(names) == depth && attr == "" {
			seen++
		}

		if seen != number {
			return c.Others
		}

		return c.ofRoute(names[depth:], attr)
	})
}

// ofRoute reports whether the attribute attr may be another, "" for all of
// the element: of the route's own, or of the element of names below it.
func (c *changeable) ofRoute(names []string, attr string) bool {
	if len(names) == 0 {
		return map[string]bool{levelAttr: c.Levels, cruiseAttr: c.Cruise, fuelAttr: c.Loads}[attr]
	}

	switch names[0] {
	case alternateElement:
		return false
	case balanceElement:
		return c.Loads && attr == ""
	}

	return c.Levels && len(names) == 1 && (attr == levelAttr || attr == reachedAttr)
}

// number is which of the routes of the file made of r's it is.
func (w *wanted) number(r *planned) int {
	if w.Alone {
		return 1
	}

	return r.Route.Number
}

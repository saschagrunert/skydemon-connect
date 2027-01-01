package webplan

import (
	"bytes"
	"math"
	"slices"
	"strconv"
	"strings"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/flightplan"
	"github.com/saschagrunert/skydemon-connect/internal/position"
)

// regroup makes p's flights and trips, and the heads of its files, routes
// and aircraft, of what is open, kept and read of the airports now: to be
// called after each change of these, also by airports.
func (p *Planner) regroup() {
	p.markKept()

	all := p.crafts()
	crafts := once(all)

	p.flights = nil
	for _, f := range p.files {
		f.Routes = f.routes(all)
		f.Head.Flights = nil

		for _, r := range f.Routes {
			p.group(r)
		}
	}

	ids := map[*planned]string{}

	for _, f := range p.flights {
		p.finish(f, crafts)

		for _, r := range f.Routes {
			ids[r] = f.Head.ID
		}
	}

	for _, f := range p.files {
		for _, r := range f.Routes {
			f.Head.Flights = append(f.Head.Flights, ids[r])
		}
	}

	p.trips = p.tripsOf()

	for _, f := range p.flights {
		f.Head.OffersBack = p.offersBack(f)
		p.tellLoads(f)
	}
}

// crafts are all aircraft open and kept, the version to prefer first: that
// of the .aircraft file opened last, then the kept one, and only then one
// that another route's file holds, which is as old as that route may be: last
// that of a file the page made, a copy of what is here.
func (p *Planner) crafts() []*craft {
	var files, held, copied []*craft

	for _, f := range slices.Backward(p.files) {
		switch {
		case f.Craft == nil:
		case f.Head.Kind == FileAircraft:
			files = append(files, f.Craft)
		case f.isMade():
			copied = append(copied, f.Craft)
		default:
			held = append(held, f.Craft)
		}
	}

	return slices.Concat(files, p.kept, held, copied)
}

// once are the aircraft of all, each name and registration once, the first
// of them.
func once(all []*craft) []*craft {
	var out []*craft

	for _, c := range all {
		if c != nil && !slices.ContainsFunc(out, func(o *craft) bool { return same(o, c) }) {
			out = append(out, c)
		}
	}

	return out
}

// routes are the routes of f that can be flown, with their aircraft of all,
// see crafts, where they don't hold it: just the one named, as SkyDemon
// tells apart two whose registrations differ in their case only.
func (f *opened) routes(all []*craft) []*planned {
	if f.SimBrief != nil {
		return f.simbriefRoutes(once(all))
	}

	if f.Head.Kind != FileRoute {
		return nil
	}

	f.parse(all)

	out := make([]*planned, 0, len(f.Parsed))

	for i := range f.Parsed {
		r := &planned{
			Head: Route{}, File: f, Data: f.Data, Route: &f.Parsed[i], Craft: f.Craft, Notes: nil,
			names: nil,
		}
		if r.Craft == nil {
			r.Craft = hangar(all).craft(r.Route.AircraftFile)
		}

		r.Head = r.head()
		r.Notes = r.notes()
		out = append(out, r)
	}

	return out
}

// parse reads the routes of f, a .flightplan, with the aircraft of all where
// it doesn't hold its own: not again with the same ones, as each file opened
// comes here with all others.
func (f *opened) parse(all []*craft) {
	with := "itself"

	if f.Craft == nil {
		ids := make([]string, 0, len(all))
		for _, c := range all {
			ids = append(ids, c.Head.ID)
		}

		with = strings.Join(ids, " ")
	}

	if f.Parsed != nil && f.ParsedWith == with {
		return
	}

	// They were read before without an aircraft, see readRoutes: that a
	// place can't be a tank then is no reason to fail.
	f.Parsed, _, _ = flightplan.ParseRoutes(bytes.NewReader(f.Data), hangar(all))
	f.ParsedWith = with
}

// simbriefRoutes is the route of the SimBrief plan f is, with its aircraft
// of crafts.
func (f *opened) simbriefRoutes(crafts []*craft) []*planned {
	made, err := simbriefRoute(f.SimBrief, crafts, f.Powers)
	if err != nil {
		// Of points SkyDemon's file can't have: told as any route that
		// can't be flown.
		f.Head.Skipped = []Skipped{{Number: 1, Detail: err.Error()}}

		return nil
	}

	f.Head.Skipped = nil

	r := &planned{
		Head: Route{}, File: f, Data: made.Data, Route: made.Route, Craft: made.Craft,
		Notes: made.Notes, names: nil,
	}

	r.Head = r.head()
	r.Head.Source = SourceSimBrief

	if r.Craft == nil {
		r.Head.Aircraft.Registration = f.SimBrief.Registration
	}

	if made := f.SimBrief.Departure; r.Head.OffBlocks == nil && !made.IsZero() {
		at := made.UnixMilli()
		r.Head.OffBlocks = &at
	}

	return []*planned{r}
}

// head is what the page is told of r, a route of SkyDemon's, but for what
// depends on the flight's others and the airports, see finish.
func (r *planned) head() Route {
	along, _ := r.lengths()

	out := Route{
		ID:        r.File.Head.ID + "." + strconv.Itoa(r.Route.Number),
		File:      r.File.Head.ID,
		Number:    r.Route.Number,
		Source:    SourceSkyDemon,
		Via:       nil,
		NM:        tenth(along[len(along)-1]),
		Rules:     RulesIFR,
		OffBlocks: nil,
		SimBrief:  nil,
		Alternate: nil,
		Onward:    nil,
		Aircraft: RouteAircraft{
			ID: nil, Name: r.Route.Aircraft.Name, Registration: r.Route.Aircraft.Registration,
			From: nil,
		},
	}

	out.WayBack, out.Direct = r.File.Back != nil, r.File.Direct
	out.Changed, out.Pasted = r.File.Changed, r.File.Pasted

	switch {
	case r.Route.VFR:
		out.Rules = RulesVFR
	case slices.Contains(r.File.Mixed, r.Route.Number):
		out.Rules = RulesMixed
	}

	if at := r.Route.Departure; !at.IsZero() {
		ms := at.UnixMilli()
		out.OffBlocks = &ms
	}

	if r.Craft != nil {
		from := r.craftFrom()
		out.Aircraft.ID, out.Aircraft.From = &r.Craft.Head.ID, &from
	}

	return out
}

// craftFrom is where r's aircraft, a known one, is from.
func (r *planned) craftFrom() AircraftFrom {
	switch {
	case r.Craft == r.File.Craft:
		return AircraftFromRoute
	case r.Craft.Head.File != nil:
		return AircraftFromFile
	}

	return AircraftFromKept
}

// notes are what to tell of how r, a route of SkyDemon's, was read.
func (r *planned) notes() []told {
	var out []told

	// What the plan had, nothing in its file tells: only a VFR one has none.
	if r.File.Back == nil && ofSimBrief(r.File.Head.Name) && r.Head.Rules != RulesVFR {
		out = noted("", NoteProcedures, "This route was made of a SimBrief plan: if that had a "+
			"SID or a STAR, their way isn't in it.", false)
	}

	out = append(out, r.unseenNote()...)
	out = append(out, r.backNote()...)

	n := len(r.File.Head.Skipped)
	if n == 0 {
		return out
	}

	text := "A route of this file is left out, as it can't be flown: "
	if n > 1 {
		text = strconv.Itoa(n) + " routes of this file are left out, as they can't be flown: "
	}

	return append(out,
		noted("", NoteRoutes, text+r.File.Head.Skipped[0].Detail+".", true)...)
}

// simulatorOnly reports whether r is for the simulator only, by its file or
// by its aircraft.
func (r *planned) simulatorOnly() bool {
	return r.File.Head.SimulatorOnly || r.Craft != nil && r.Craft.Head.SimulatorOnly
}

// alike reports whether r and other may be choices of one flight, or of one
// trip: what is for the simulator only, as a SimBrief plan is, never is with
// the pilot's own routes.
func (r *planned) alike(other *planned) bool {
	return r.Head.Source == other.Head.Source && r.simulatorOnly() == other.simulatorOnly()
}

// group puts r into the flight it is a choice of, else into one of its own.
// Of several SimBrief plans the newest is the flight's plan, and a direct line
// or a changed route the page made never is where the pilot has one.
func (p *Planner) group(r *planned) {
	i := slices.IndexFunc(p.flights, func(f *flight) bool {
		first := f.Routes[0]

		return first.alike(r) && near(first.start(), r.start()) && near(first.end(), r.end())
	})
	if i < 0 {
		p.flights = append(p.flights, &flight{
			Routes: []*planned{r},
		})

		return
	}

	f := p.flights[i]
	f.Routes = append(f.Routes, r)

	if r.Head.Source == SourceSimBrief {
		slices.SortStableFunc(f.Routes, func(a, b *planned) int {
			return b.File.SimBrief.Generated.Compare(a.File.SimBrief.Generated)
		})
	} else if !r.File.isUnseen() {
		i := slices.IndexFunc(f.Routes, func(o *planned) bool { return o.File.isUnseen() })
		if i >= 0 {
			f.Routes = slices.Insert(f.Routes[:len(f.Routes)-1], i, r)
		}
	}
}

// start is where r starts.
func (r *planned) start() *flightplan.Point { return &r.Route.Points[0] }

// end is where r ends.
func (r *planned) end() *flightplan.Point { return &r.Route.Points[len(r.Route.Points)-1] }

// near reports whether a and b are the same airfield: most aren't, which
// their latitudes tell without the trigonometry.
func near(a, b *flightplan.Point) bool {
	return position.LatDistanceM(a.Lat, b.Lat) <= airfieldWithinM &&
		position.DistanceM(a.Lat, a.Lon, b.Lat, b.Lon) <= airfieldWithinM
}

// finish makes the head of f, its aircraft among crafts, and what the heads
// of its routes have of each other.
func (p *Planner) finish(f *flight, crafts []*craft) {
	first := f.Routes[0]

	f.Crafts = craftsFor(first.Craft, crafts)
	f.via(p)

	for _, r := range f.Routes {
		p.tellAlternate(r)
		r.Notes = append(r.Notes, p.borderNote(r)...)
	}

	f.Head = Flight{
		ID:       "t" + first.Head.ID,
		Title:    "",
		Unit:     LevelFeet,
		FuelUnit: flightplan.FuelShownLitres,
		Known:    false,
		Unknown:  nil,
		Planned: Picks{
			Altitude: AltitudePlanned,
			Power:    "",
			Route:    "",
			Aircraft: "",
		},
		OtherPower:    false,
		Questions:     nil,
		From:          p.airfield(first.start()),
		To:            p.airfield(first.end()),
		Routes:        nil,
		SimulatorOnly: first.simulatorOnly(),
	}

	if plan := first.File.SimBrief; plan != nil {
		f.Head.From.code(plan.Origin)
		f.Head.To.code(plan.Destination)
	}

	f.Head.Title = first.title(&f.Head)

	_, f.Head.Unit = first.level()

	f.plannedBy(first)
	f.PlannedFt = f.plannedAt(first)

	for _, r := range f.Routes {
		r.Head.SimBrief = r.simbriefFigures(f.Head.FuelUnit)
		f.Head.Routes = append(f.Head.Routes, r.Head)
	}

	f.Head.Questions = questionsOf(f)
}

// plannedBy tells in f's head what is as planned, by r, its planned route:
// that, its aircraft and its power, whether these are known, and the unit of
// its fuel, else that of the first aircraft it can be flown in instead.
func (f *flight) plannedBy(r *planned) {
	f.Head.Planned.Route, f.Head.Planned.Aircraft = r.Head.ID, ""
	f.Head.Planned.Power = r.Route.CruiseProfile
	f.Head.Known, f.Head.Unknown, f.Head.OtherPower = false, nil, false

	why := UnknownMissing

	if c := r.Craft; c != nil {
		f.Head.Planned.Aircraft = c.Head.ID
		f.Head.FuelUnit = c.Plane.FuelShown
		f.Head.Known = c.Head.Flies
		why = UnknownCruise
	}

	if !f.Head.Known {
		f.Head.Unknown = &why

		for _, c := range slices.Backward(f.Crafts) {
			if c.Head.Flies {
				f.Head.FuelUnit = c.Plane.FuelShown
			}
		}

		return
	}

	name := r.Route.CruiseProfile
	f.Head.Planned.Power = cruiseOf(r.Craft.Plane, name).Name
	f.Head.OtherPower = name != "" && indexOf(profiles(r.Craft.Plane), name) < 0
}

// simbriefFigures are SimBrief's own way, time and fuel of r, and the time and
// fuel of the way on to its alternate, the fuel in the unit, nil for a route of
// SkyDemon's.
func (r *planned) simbriefFigures(unit string) *SimBriefFigures {
	plan := r.File.SimBrief
	if plan == nil {
		return nil
	}

	plane := &flightplan.Aircraft{}
	if r.Craft != nil {
		plane = r.Craft.Plane
	}

	per := kgPerUnit(plane, unit)
	out := &SimBriefFigures{
		NM: nil, Procedures: r.withoutProcedures(),
		Minutes: minutesOf(plan.Enroute), Trip: fuelIn(plan.EnrouteKg, per),
		AlternateMinutes: nil, Diversion: nil,
	}

	if way, _ := plan.Longer(); way > 0 {
		out.NM = new(way)
	}

	if plan.Alternate != nil {
		out.AlternateMinutes = minutesOf(plan.AlternateTime)
		out.Diversion = fuelIn(plan.AlternateKg, per)
	}

	return out
}

// minutesOf is a time of SimBrief's in whole minutes, nil for none.
func minutesOf(took time.Duration) *int {
	if took <= 0 {
		return nil
	}

	return new(whole(took.Minutes()))
}

// fuelIn is a fuel of SimBrief's in a unit of so many kg, to a tenth: nil for
// none, or where nobody knows how much one weighs.
func fuelIn(kg, per float64) *float64 {
	if kg <= 0 || per <= 0 {
		return nil
	}

	return new(tenth(kg / per))
}

// by is f as another route of it plans it, r, which a trip has it by. The
// altitudes to pick stay f's.
func (f *flight) by(r *planned) *flight {
	if r == f.Routes[0] {
		return f
	}

	out := *f
	out.Routes = slices.Concat([]*planned{r}, slices.DeleteFunc(slices.Clone(f.Routes),
		func(o *planned) bool { return o == r }))
	out.Crafts = craftsFor(r.Craft, f.Crafts)
	out.plannedBy(r)

	return &out
}

// craftsFor are the aircraft a flight can be flown in: planned, where it is
// known, then the others that fly.
func craftsFor(planned *craft, crafts []*craft) []*craft {
	return once(append([]*craft{planned}, slices.DeleteFunc(slices.Clone(crafts),
		func(c *craft) bool { return !c.Head.Flies })...))
}

// title is what to call the flight f, whose planned route r is: by its
// airfields where both have a code, else by the file's name. That it is for
// the simulator only is told beside it, see Flight.SimulatorOnly.
func (r *planned) title(f *Flight) string {
	name := baseName(r.File.Head.Name)
	name = strings.Join(strings.Fields(strings.ReplaceAll(name, simOnly, " ")), " ")

	if f.From.Coded && f.To.Coded || name == "" {
		return f.From.ID + "-" + f.To.ID
	}

	if r.File.Head.Routes > 1 {
		name += ", route " + strconv.Itoa(r.Route.Number)
	}

	return name
}

// tellAlternate has the head of r tell its first alternate, if it has one:
// where nobody has a code or a name for it, by the place it is near.
func (p *Planner) tellAlternate(r *planned) {
	if len(r.Route.Alternates) == 0 {
		return
	}

	point := &r.Route.Alternates[0]

	alternate := p.airfield(point)
	if plan := r.File.SimBrief; plan != nil && plan.Alternate != nil {
		alternate.code(plan.Alternate.Ident)
	}

	if alternate.isNameless() {
		alternate.Near = p.near(point)
	}

	along, _ := r.diversion().lengths()
	r.Head.Alternate, r.Head.Onward = &alternate, new(tenth(along[1]))
}

// isNameless reports whether a is an airfield that has only its position.
func (a *Airfield) isNameless() bool { return a != nil && !a.Coded && a.Name == "" }

// code gives a the code SimBrief has for it, where none is known.
func (a *Airfield) code(code string) {
	if !a.Coded && code != "" {
		a.ID, a.Coded = code, true
	}
}

// airfield is what the page is told of a point that is a route's start, its
// end or its alternate: the airfield there, also of a point that is none
// itself, e.g. a radio aid beside it. An airfield has the code and the name of
// SkyDemon's own files where there are any, see exported.
func (p *Planner) airfield(point *flightplan.Point) Airfield {
	known, one := p.fieldAt(point)

	out := Airfield{
		ID:          flightplan.Position(point.Lat, point.Lon),
		Coded:       false,
		Name:        "",
		Near:        "",
		ElevationFt: nil,
		Runways:     "",
	}
	if known != nil {
		out.ID, out.Coded, out.Name = known.Code, true, known.Name
		out.ElevationFt, out.Runways = known.ElevationFt, known.Runways
	}

	switch {
	case one == nil:
	case one.Ident != "":
		out.ID, out.Coded = one.Ident, true
		out.Name = p.called(point, PointAerodrome, one).Name
	default:
		// The places read have none there.
		out.Name = one.Name
	}

	return out
}

// fieldAt is the airfield the places read have at a point, nil for none, and
// what the files of names have for it, see fieldNamed.
func (p *Planner) fieldAt(point *flightplan.Point) (*place, *NamedPoint) {
	known := p.places.at(point.Lat, point.Lon, PointAerodrome)
	one := p.fieldNamed(point, known)

	if known != nil && one != nil && one.Ident != known.Code && !known.isAt(point) {
		// It is the next one, so what is known of it isn't of this one.
		known = nil
	}

	return known, one
}

// fieldNamed is what the files of names have for an airfield, nil for nothing
// and for any other point: another program's only where the places read have
// none, known.
func (p *Planner) fieldNamed(point *flightplan.Point, known *place) *NamedPoint {
	if !point.Aerodrome {
		return nil
	}

	one := p.exported(point, PointAerodrome)
	if one == nil && known == nil {
		one = p.other(point, PointAerodrome)
	}

	return one
}

// via notes in the heads of f's routes what tells each from the others, see
// Route.Via.
func (f *flight) via(p *Planner) {
	names := make([][]pointName, len(f.Routes))
	// routes are how many of them have a point of the name.
	routes := map[string]int{}

	for i, r := range f.Routes {
		names[i] = p.pointsOf(r)

		here := map[string]bool{}
		for _, name := range names[i] {
			here[name.ID] = true
		}

		for name := range here {
			routes[name]++
		}
	}

	for i, r := range f.Routes {
		r.Head.Via = r.via(names[i], routes)
	}
}

// via is what tells r from its flight's other routes: of its points between
// the ends, of the names, that tell it, see tells, the one nearest to its
// middle, a radio aid before another, and one that is in no other of the
// routes, which has how many of them are by each name, before one they share.
func (r *planned) via(names []pointName, routes map[string]int) *string {
	if len(r.Route.Points) <= minPoints {
		return new("")
	}

	var (
		best  *string
		least []float64
	)

	along, _ := r.lengths()
	way, end := r.way(), along[len(along)-1]

	// A round trip isn't via where it starts.
	ends := []string{names[0].ID, names[len(names)-1].ID}

	for j := range names {
		name := &names[j]
		if !name.tells() || way[j].Extra || slices.Contains(ends, name.ID) {
			continue
		}

		rank := []float64{0, 0, max(along[j], end-along[j])}
		if routes[name.ID] > 1 {
			rank[0] = 1
		}

		if name.Kind != PointRadioAid {
			rank[1] = 1
		}

		if best == nil || slices.Compare(rank, least) < 0 {
			best, least = &name.ID, rank
		}
	}

	return best
}

// minPoints is a start and an end.
const minPoints = 2

// tripsOf are the flights that follow each other: those of a file in its
// order, a flight there twice as often, then of the rest each flight and
// the one that starts next where it ends. Two routes of a file that don't
// follow each other, but go the same way, are one flight to pick from.
func (p *Planner) tripsOf() []journey {
	flights := map[*planned]*flight{}

	for _, f := range p.flights {
		for _, r := range f.Routes {
			flights[r] = f
		}
	}

	var out []journey

	taken := map[*flight]bool{}
	add := func(stops []stop) {
		if len(stops) < minTrip {
			return
		}

		j := journeyOf(stops)
		// Another file may have the same flights.
		if !slices.ContainsFunc(out, func(o journey) bool { return o.Head.ID == j.Head.ID }) {
			out = append(out, j)
		}

		for _, s := range stops {
			taken[s.Flight] = true
		}
	}

	for _, f := range p.files {
		for _, stops := range f.inOrder(flights) {
			add(stops)
		}
	}

	// The ways back only come after them, so that one changes no trip.
	backs, others := p.waysBack()

	for _, f := range fromTheStart(others) {
		if !taken[f] {
			add(f.chain(others, taken))
		}
	}

	return goingBack(out, others, backs, taken)
}

// minTrip is how many flights a trip has at least.
const minTrip = 2

// journeyOf is the trip of stops, a flight that is there once as the page
// shows it: by its planned route, not by the file's at that place.
func journeyOf(stops []stop) journey {
	often := map[*flight]int{}
	for _, s := range stops {
		often[s.Flight]++
	}

	for i, s := range stops {
		if often[s.Flight] == 1 {
			stops[i].Route = s.Flight.Routes[0]
		}
	}

	out := journey{Head: Trip{ID: "", Flights: make([]string, 0, len(stops))}, Stops: stops}
	routes := make([]string, 0, len(stops))

	for _, s := range stops {
		out.Head.Flights = append(out.Head.Flights, s.Flight.Head.ID)
		routes = append(routes, s.Route.Head.ID)
	}

	// Two files may fly the same way twice, by other routes.
	out.Head.ID = "j" + digest([]byte(strings.Join(slices.Concat(out.Head.Flights, routes), " ")))

	return out
}

// inOrder are f's routes, each of the flight it is of, those that follow
// each other in its order together.
func (f *opened) inOrder(flights map[*planned]*flight) [][]stop {
	var out [][]stop

	for i, r := range f.Routes {
		here := stop{Flight: flights[r], Route: r}

		if i > 0 && near(f.Routes[i-1].end(), r.start()) {
			out[len(out)-1] = append(out[len(out)-1], here)
		} else {
			out = append(out, []stop{here})
		}
	}

	return out
}

// fromTheStart are the flights all, those nothing leads to first, then those
// that nothing leads to by the off-block times, so that a trip starts at its
// start.
func fromTheStart(all []*flight) []*flight {
	place := map[*flight]int{}
	for _, f := range all {
		place[f] = f.comesAfter(all)
	}

	return slices.SortedStableFunc(slices.Values(all),
		func(a, b *flight) int { return place[a] - place[b] })
}

// chain is f with those of all that follow, each once, but none that is
// taken.
func (f *flight) chain(all []*flight, taken map[*flight]bool) []stop {
	in := map[*flight]bool{}

	var out []stop

	for ; f != nil; f = f.next(all, func(o *flight) bool { return !taken[o] && !in[o] }) {
		in[f] = true
		out = append(out, stop{Flight: f, Route: f.Routes[0]})
	}

	return out
}

// comesAfter is 0 for a flight no other of all leads to, 1 for one of which
// that isn't so by the off-block times, and 2 for one that starts after
// another has started there.
func (f *flight) comesAfter(all []*flight) int {
	out := 0

	for _, o := range all {
		switch {
		case o == f || !o.leadsTo(f):
		case o.before(f) < never:
			return 2 //nolint:mnd // see above
		default:
			out = 1
		}
	}

	return out
}

// leadsTo reports whether next can be the flight after f, see alike, from
// where f ends. That it is planned later isn't asked for, as SkyDemon saves
// a time in every route, also where the pilot set none.
func (f *flight) leadsTo(next *flight) bool {
	a, b := f.Routes[0], next.Routes[0]

	// The way back of a SimBrief plan is a file for SkyDemon.
	made := (f.isMade() || next.isMade()) && a.simulatorOnly() == b.simulatorOnly()

	return (a.alike(b) || made) && near(a.end(), b.start())
}

// never is before's for a flight that isn't later.
const never = math.MaxInt64

// before is how long after f's off-block time next's is, in ms: never for
// one that isn't later, or where one has none. A trip may take weeks, but a
// route from another season is one to fly again, with the time it had then:
// so never also for more than a month.
func (f *flight) before(next *flight) int64 {
	a, b := f.Routes[0].Head.OffBlocks, next.Routes[0].Head.OffBlocks
	if a == nil || b == nil {
		return never
	}

	const month = 30 * 24 * 60 * 60 * 1000

	if later := *b - *a; later > 0 && later <= month {
		return later
	}

	return never
}

// next is the flight of all that ok allows and f leads to: the soonest
// after it, else the first, nil without.
func (f *flight) next(all []*flight, ok func(*flight) bool) *flight {
	var out *flight

	for _, o := range all {
		if o != f && ok(o) && f.leadsTo(o) && (out == nil || f.before(o) < f.before(out)) {
			out = o
		}
	}

	return out
}

// isMade reports whether f is planned as a way back the page made.
func (f *flight) isMade() bool { return f.Routes[0].File.Back != nil }

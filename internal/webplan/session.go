package webplan

import (
	"strings"

	"github.com/saschagrunert/skydemon-connect/internal/flightplan"
	"github.com/saschagrunert/skydemon-connect/internal/route"
	"github.com/saschagrunert/skydemon-connect/internal/simbrief"
)

// What is open, as the calls take it: all of it is only read once made, but
// for the heads, which regroup makes anew.

// opened is an open file.
type opened struct {
	// What the page noted of it, where it made it.
	mark

	// Head is what the page is told of it.
	Head OpenFile
	// Data is its content as opened, never changed.
	Data []byte
	// Parsed are the routes of a .flightplan as read with the aircraft
	// ParsedWith, see routes: regroup reads them anew only where these are
	// others.
	Parsed     []flightplan.Route
	ParsedWith string
	// Routes are those that can be flown, in the file's order: regroup
	// makes them anew, as they are of the aircraft open and kept then.
	Routes []*planned
	// Craft is the aircraft it holds, of an .aircraft or of its routes,
	// nil without.
	Craft *craft
	// SimBrief is the SimBrief plan it is, nil for SkyDemon's files.
	SimBrief *simbrief.Plan
	// Powers are the pilot's own as such a plan was opened, see Mine: what is
	// picked later doesn't move what it is compared with under the finger.
	Powers []MyPower
	// Mixed are the numbers of its routes that SkyDemon has as VFR and IFR,
	// which flightplan has as IFR.
	Mixed []int
	// Names are those it has of points, nil for any other file.
	Names *knownNames
}

// planned is a route of an open file.
type planned struct {
	// Head is what the page is told of it.
	Head Route
	File *opened
	// Data is the .flightplan it is of, the pilot's, or the one made for
	// SkyDemon of a SimBrief plan, see simbriefRoute, so that the page
	// shows what the pilot gets there.
	Data []byte
	// Route is as flightplan reads it, with Craft also where the file only
	// names that.
	Route *flightplan.Route
	// Craft is its aircraft, wherever its values are from, see
	// RouteAircraft.From, nil for one that isn't here.
	Craft *craft
	// Notes are what to tell of how it was read and matched.
	Notes []told
	// names are those of its points once pointsOf made them.
	names []pointName
	// Seatings are those of its loads in the aircraft it was counted with,
	// see pick.seating.
	Seatings map[sitting]seating
	// Way are the points it is flown by, made the first time they are asked
	// for, see way.
	Way []wayPoint
	// Pieces are its way, cut for the wind the first time they are asked
	// for, see pieces.
	Pieces []piece
	// Airway is the airspace on its way, kept once all files of it are read,
	// see crossedBy.
	Airway *airway
	// Diversion is the way from its end to its alternate, made the first time
	// it is asked for, see diversion.
	Diversion *planned
}

// sitting is who sits where in an aircraft: Payload is what of it is picked, ""
// for the route's.
type sitting struct {
	Craft   *craft
	Payload string
}

// told is a note of how a route was read and matched.
type told struct {
	Note

	// Of is QuestionAircraft for one that is about the route's own aircraft,
	// QuestionPower for one about that with the route's own power, and
	// QuestionAltitude for one about the route's own altitudes: with
	// another picked it isn't true any more. "" always is.
	Of Question
}

// craft is an aircraft of an open file or a kept one.
type craft struct {
	// Head is what the page is told of it.
	Head Aircraft
	// Plane has its values.
	Plane *flightplan.Aircraft
	// XML is its Aircraft element as in the file it is of, but in UTF-8,
	// to put into another file: all of it, also what isn't read here.
	XML []byte
	// Data is its .aircraft file, nil for one a route's file holds, and
	// Stored what the page has it stored under, "" for one not kept.
	Data   []byte
	Stored string
}

// flight is a flight: routes between the same two airfields.
type flight struct {
	// Head is what the page is told of it: its Planned is what a pick
	// left out is taken as.
	Head Flight
	// Routes are its routes, the planned one first.
	Routes []*planned
	// Crafts are the aircraft it can be flown in: the planned one's
	// first, where it is known, then the others that fly, each
	// registration and name once. See flyable.
	Crafts []*craft
	// PlannedFt is the altitude those compared are around, see
	// comparedLevels.
	PlannedFt int
}

// journey is a trip: its flights one after the other, each by the route it
// is flown there, which is the flight's planned one, but for a flight that a
// file's trip has twice the file's at that place.
type journey struct {
	// Head is what the page is told of it.
	Head  Trip
	Stops []stop
}

// stop is a flight of a trip, by a route of it.
type stop struct {
	Flight *flight
	Route  *planned
}

// pick is a flight as picked: what its sums and hand-overs are of.
type pick struct {
	Flight *flight
	// Taken are the picks as taken, all of them, and Changed those that
	// aren't as planned.
	Taken   Picks
	Changed []Question
	Route   *planned
	// Craft is nil where the flight's isn't known.
	Craft *craft
	// Cruise is the cruise profile, of Craft's, nil without one.
	Cruise *flightplan.CruiseProfile
	// LevelFt is the altitude of all legs of a route of one, and ShiftFt how
	// much higher those of one of several are than the route has them, lower
	// below 0. Both are 0 for those of the route.
	LevelFt, ShiftFt int
	// Loads are the people, the baggage and the fuel, by Craft's places,
	// in SkyDemon's units, see route.Load, FuelFrom whose fuel it is, and
	// Crowd who has no place of their own.
	Loads    []route.Load
	FuelFrom FuelFrom
	Crowd    crowd
	// PayloadPicked is whether the people and the baggage are the pilot's pick.
	PayloadPicked bool
	// Burned is what flights before it have taken of that fuel, 0 but for
	// one that goes on without refuelling, see goingOn.
	Burned float64
	// Air is the forecast it is counted in, nil for still air: no pick, as
	// neither SkyDemon's file nor what there is to choose changes with it.
	Air *aloft
}

// place is a place with a name: an airfield, or a point of the example's.
type place struct {
	Kind PointKind
	// Small is whether it is an airfield without runways: a heliport or a
	// water aerodrome.
	Small bool
	// Reports is whether it is likely to have METARs and TAFs: a large or
	// medium airport with an ICAO code.
	Reports bool
	// Served is whether it is a radio aid in service: of the others some have
	// long been closed.
	Served bool
	// Fix is whether it is a waypoint of instrument flight.
	Fix bool
	// Code is e.g. "EDKB", Name e.g. "Bonn-Hangelar".
	Code, Name string
	// Also are other names of it that are typed, see germanNames.
	Also     []string
	Lat, Lon float64
	// ElevationFt is nil where the data has none.
	ElevationFt *int
	// Runways are an airfield's as in the file, "" for none known: runwaysOf
	// reads them once a plan asks, as there are 40,000 airfields.
	Runways string
	// Country is the one an airfield is in, e.g. "DE", "" where not known.
	Country string
	// Fields are the codes of the airfields a reporting point is for, with a
	// space between them, e.g. "EDSB", "" for none.
	Fields string
	// Radio are an airfield's frequencies as in the file, "" for none, which
	// radioOf reads.
	Radio string
	// Facts and Hours are an airfield's as in the file, each "" for none, which
	// factsOf and timesheetsOf read, and Page is that of the AIP, see aipPage.
	Facts, Hours, Page string
}

// flightOf is the flight of the ID.
func (p *Planner) flightOf(id string) (*flight, error) {
	for _, f := range p.flights {
		if f.Head.ID == id {
			return f, nil
		}
	}

	return nil, problem(ProblemGone, "flight "+id)
}

// fileOf is the open file of the ID.
func (p *Planner) fileOf(id string) (*opened, error) {
	for _, f := range p.files {
		if f.Head.ID == id {
			return f, nil
		}
	}

	return nil, problem(ProblemGone, "file "+id)
}

// craftOf is the aircraft of the ID, of an open file or a kept one.
func (p *Planner) craftOf(id string) (*craft, error) {
	for _, f := range p.files {
		if f.Craft != nil && f.Craft.Head.ID == id {
			return f.Craft, nil
		}
	}

	for _, c := range p.kept {
		if c.Head.ID == id {
			return c, nil
		}
	}

	return nil, problem(ProblemGone, "aircraft "+id)
}

// same reports whether a and b are one aircraft, also in two versions, e.g.
// of a file and of a route saved before that was changed: of one name and
// registration. Two with neither are one only where nothing differs.
func same(a, b *craft) bool {
	if a == nil || b == nil {
		return a == b
	}

	return a.Head.ID == b.Head.ID ||
		a.Head.Name+a.Head.Registration != "" && a.Head.Name == b.Head.Name &&
			strings.EqualFold(a.Head.Registration, b.Head.Registration)
}

// listing is what is open and kept now.
func (p *Planner) listing() Listing {
	out := Listing{Files: nil, Flights: nil, Trips: nil, Aircraft: nil}
	seen := map[string]bool{}

	add := func(c *craft) {
		if c != nil && !seen[c.Head.ID] {
			seen[c.Head.ID] = true
			out.Aircraft = append(out.Aircraft, c.Head)
		}
	}

	for _, f := range p.files {
		out.Files = append(out.Files, f.Head)

		add(f.Craft)
	}

	for _, c := range p.kept {
		add(c)
	}

	out.Towns = p.wantsTowns()

	for _, f := range p.flights {
		out.Flights = append(out.Flights, f.Head)
	}

	for _, t := range p.trips {
		out.Trips = append(out.Trips, t.Head)
	}

	return out
}

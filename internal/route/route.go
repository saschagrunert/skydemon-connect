// Package route is a route as the plugins take it, and what names its
// points: the types that the route server, the namers, the GTN's writer
// and the .flightplan reader share. The JSON is what the plugins' scripts
// read: a test checks it against a golden file.
package route

import (
	"context"
	"fmt"
	"strings"
	"time"
)

// SkyDemon's types of a point, Point.Type, which it may write in another
// case.
const (
	TypeAerodrome    = "Aerodrome"
	TypeRadioAid     = "RadioAid"
	TypeReporting    = "ReportingPoint"
	TypeTown         = "Town"
	TypeUserWaypoint = "UserWaypoint"
	TypeUnknown      = "Unknown"
)

// Point is a point of a route as the plugin takes it, and as
// flightplan.Point reads it.
type Point struct {
	Lat float64 `json:"lat"`
	Lon float64 `json:"lon"`
	// LevelFt is the altitude of the leg to the point, in feet, 0 for the
	// start.
	LevelFt int `json:"levelFt"`
	// FlightLevel is whether LevelFt is a flight level, e.g. FL55 as
	// 5500: the avionics take it as one, not as an altitude on QNH.
	FlightLevel bool `json:"flightLevel"`
	// LevelAtEnd is whether the change to it only begins at the leg's
	// start, rather than being done by then.
	LevelAtEnd bool `json:"levelAtEnd"`
	// Aerodrome is whether SkyDemon has the point as an aerodrome.
	Aerodrome bool `json:"aerodrome"`
	// Type is what SkyDemon has the point as, e.g. Aerodrome, RadioAid,
	// ReportingPoint, Town, for a point picked on a town, UserWaypoint or
	// Unknown: the avionics look for a navaid or a waypoint at it, but
	// not at a Town or a UserWaypoint, and name a user waypoint by it.
	Type string `json:"type"`
	// Name is the point's name from openAIP in full, e.g. "ECHO (EDQD)",
	// a town's from GeoNames, a user waypoint's as the pilot named it in
	// SkyDemon, or the ident of the sim's waypoint, VOR or NDB it is, e.g.
	// "UMVEG", and Ident a short one for the avionics, e.g. "E": see
	// Namer. Both are left out until the names came, and for a point
	// without.
	Name  string `json:"name,omitempty"`
	Ident string `json:"ident,omitempty"`
	// NameFrom is whose the name is, FromOpenAIP, FromGeoNames,
	// FromSkyDemon or FromSim, for the EFB app to credit the first two.
	NameFrom string `json:"nameFrom,omitempty"`
	// Code is the point's official code, an airport's ICAO code, a
	// navaid's identifier or an IFR waypoint's five letters, for VATSIM's
	// form and SimBrief's page only: the Ident where that is one, else
	// the sim's code of a point it knows, whoever names it, e.g. VPBRT for
	// a reporting point openAIP names without one; "" for none.
	Code string `json:"-"`
	// Fix is the sim's waypoint, VOR or NDB the point is, by the route
	// plugin's rules, whoever's its name, e.g. VP047 for a reporting point
	// openAIP names MIKE 3: for the GTN's plan, which names the point by
	// it as a waypoint of its own data, and for SimBrief's page, which
	// takes such a number, see ident.VFR. nil for a point that is none.
	Fix *Fix `json:"-"`
}

// IsType reports whether typ is SkyDemon's type want, see TypeAerodrome,
// whatever its case.
func IsType(typ, want string) bool { return strings.EqualFold(typ, want) }

// Is reports whether p is of SkyDemon's type want, see IsType.
func (p *Point) Is(want string) bool { return IsType(p.Type, want) }

// IsOwnType reports whether typ is of a point that stays the pilot's, a
// point picked on a town or one of the pilot's user waypoints: no namer
// looks it up, not even as a reporting point near it.
func IsOwnType(typ string) bool { return IsType(typ, TypeTown) || IsType(typ, TypeUserWaypoint) }

// IsOwn reports whether p stays the pilot's, see IsOwnType.
func (p *Point) IsOwn() bool { return IsOwnType(p.Type) }

// Fix is the sim's waypoint, VOR or NDB a point is: its ident, e.g.
// UMVEG, and where the sim has it.
type Fix struct {
	Ident    string
	Lat, Lon float64
}

// Name is a point's name, ident, code and whose it is, see Point, and
// the sim's fix it is, Fix.Ident "" for none; all "" and 0 for a point
// without. A point's name is the first namer's that names it, its fix
// and its code the first namer's that has one, apart from its name.
type Name struct {
	Name, Ident, Code, From string
	Fix                     Fix
}

// Whose a name is, see Point.NameFrom.
const (
	FromOpenAIP  = "openaip"
	FromGeoNames = "geonames"
	// FromSkyDemon is the pilot's own name of a user waypoint, in
	// SkyDemon's Waypoints folder: no one's data to credit.
	FromSkyDemon = "skydemon"
	// FromSim is the ident of the sim's waypoint, VOR or NDB a point is,
	// of its navigation data: no one's data to credit either.
	FromSim = "sim"
)

// NearM is how far a Nearer looks for the nearest item.
const NearM = 5000

// Namer names a route's points, one Name for each, empty for a point it
// has no name for. One that is a Keeper or a Nearer too names them at
// once from what it holds, or tells of those left without.
type Namer interface {
	// Names names them, and says how long to wait before naming them
	// again: 0 once it named all it can, more when it couldn't ask for
	// all, e.g. offline. It may take long, e.g. asking a server: it
	// should give up once app, the server's, is done, and start nothing
	// new once ctx, the route's, is, which a newer route ends; what it
	// started, e.g. a fetch the newer one likely needs too, may end.
	Names(app, ctx context.Context, points []Point) ([]Name, time.Duration)
}

// Keeper is a Namer that names them from what it holds only, at once,
// e.g. from a cache on disk: a new route is served with these, if any.
type Keeper interface {
	Kept(points []Point) []Name
}

// Peeker is a Namer that names them from what it holds, as a Keeper,
// but without the side effects of naming a route about to be served: it
// keeps nothing more for it nor lets go of anything, and logs nothing of
// its names, nor changes the names logged last. For a route that isn't
// about to be served, e.g. another of its file for a form. One that reads
// what it keeps on disk once, lazily, e.g. the sim's lists of fixes, may
// still do so, with that read's log, if no route asked for it before.
type Peeker interface {
	Peek(points []Point) []Name
}

// Nearer is a Namer that tells, for each of points, the nearest item it
// holds of those it could name the point by, within NearM, e.g. `nearest
// openAIP reporting point "ECHO" 640 m away`, or that there is none: for
// the log of the points left without a name, to tune the radii by. ""
// for a point it doesn't look up.
type Nearer interface {
	Near(points []Point) []string
}

// Aircraft is the aircraft a route is planned for, as named in SkyDemon.
// Type, its ICAO type, is for the forms only: the plugins don't read it.
type Aircraft struct {
	Name         string `json:"name"`
	Registration string `json:"registration"`
	Type         string `json:"-"`
}

// Load is what a loading point of the route's weight and balance holds.
type Load struct {
	Name string `json:"name"`
	// Fuel is whether it is a fuel tank. Fuel is in litres, or in kg for
	// an aircraft that measures it by mass, see Route.FuelUnit and
	// flightplan.Route.FuelMass; anything else in kg. SkyDemon saves
	// these units whatever it shows:
	// 74 + 74 for the 39.1 US gal of a pilot log, an empty weight of
	// 824.6 for a DA40.
	Fuel   bool    `json:"fuel"`
	Amount float64 `json:"amount"`
}

// CruiseEntry is the airspeed and the fuel burn at one level of a cruise
// profile.
type CruiseEntry struct {
	LevelFt int `json:"levelFt"`
	// Kt is the airspeed, true or indicated as the profile says.
	Kt float64 `json:"kt"`
	// Burn is the fuel burned per hour, in the fuel's unit.
	Burn float64 `json:"burn"`
}

// Performance is what the aircraft does as planned in SkyDemon: its
// cruise profile the route is planned with, its climb and its descent,
// see flightplan.Performance. Fuel burns are per hour, in Route.FuelUnit.
type Performance struct {
	// Cruise names the profile, e.g. "55 %".
	Cruise string `json:"cruise"`
	// TrueAirspeed is whether its airspeeds are true, else indicated.
	TrueAirspeed bool `json:"trueAirspeed"`
	// Entries are by level, lowest first, whatever their order in the
	// file; the profile's own airspeed and burn alone without any.
	Entries []CruiseEntry `json:"entries"`
	// ClimbFpm is the rate of climb at sea level, ClimbFpmCeiling at the
	// ceiling, and so the climb's burns.
	ClimbFpm         float64 `json:"climbFpm"`
	ClimbFpmCeiling  float64 `json:"climbFpmCeiling"`
	ClimbKIAS        float64 `json:"climbKias"`
	ClimbBurn        float64 `json:"climbBurn"`
	ClimbBurnCeiling float64 `json:"climbBurnCeiling"`
	// DescentFpm is the rate of descent, positive.
	DescentFpm  float64 `json:"descentFpm"`
	DescentKIAS float64 `json:"descentKias"`
	DescentBurn float64 `json:"descentBurn"`
	CeilingFt   int     `json:"ceilingFt"`
	// TaxiFuel is the fuel planned for taxiing, in the fuel's unit.
	TaxiFuel float64 `json:"taxiFuel"`
	// Others are, for the EFB app, the aircraft's other cruise profiles, in
	// its order: which of them a flight was flown at, where not at the one
	// planned. Nil, left out, for none.
	Others []CruiseProfile `json:"others,omitempty"`
}

// CruiseProfile is a cruise profile of an aircraft's, as Performance has the
// one planned with.
type CruiseProfile struct {
	Cruise       string        `json:"cruise"`
	TrueAirspeed bool          `json:"trueAirspeed"`
	Entries      []CruiseEntry `json:"entries"`
}

// Profile is the route's aircraft as SkyDemon has it, for the EFB app to
// check the sim's aircraft and the fuel left against: its masses in kg, its
// fuel in Route.FuelUnit, each 0 where SkyDemon has none.
type Profile struct {
	EmptyKg float64 `json:"emptyKg"`
	// MaxKg is the maximum take-off mass, EnvelopeMaxKg the highest mass
	// of the weight and balance envelope, which may differ from it.
	MaxKg         float64 `json:"maxKg"`
	EnvelopeMaxKg float64 `json:"envelopeMaxKg"`
	// FuelCapacity is what all its tanks hold, 0 where that of one isn't
	// known, FuelUnusable the part of it that can't be used, also of a
	// tank of no known capacity.
	FuelCapacity float64 `json:"fuelCapacity"`
	FuelUnusable float64 `json:"fuelUnusable"`
	// FuelKgPerL is the density of its fuel, to tell a capacity in kg as
	// a volume: 0 for a fuel of no known density.
	FuelKgPerL float64 `json:"fuelKgPerL"`
	// ReserveMin is how long its reserves last, in minutes: SkyDemon's
	// holding time and final reserve.
	ReserveMin float64 `json:"reserveMin"`
}

// Told is what every answer to the plugins tells of SkyDemonConnect,
// with a route, see Route, or without one.
type Told struct {
	// CockpitSetup is whether the route plugin and the EFB app set up the
	// cockpit at the route's start, and CockpitLoads whether they load the
	// fuel and payload then, CockpitNext whether they put the frequency
	// called next on COM1's standby, CockpitBug whether they set the
	// heading bug and course, and CockpitRefuel whether they load the fuel
	// after a landing too, settings of SkyDemonConnect's, and
	// CockpitSetupDone, for the EFB app, what the route plugin's set-up
	// did, as its page shows it, "" for nothing, CockpitSetupRun the
	// number of that set-up, see routeserver.SetupRunParam, and
	// CockpitSetupPlan that of the fuel and payload it was to load, see
	// routeserver.SetupPlanParam, each 0, left out, for none, and
	// CockpitSetupState what it does meanwhile or has yet to do, e.g. that
	// it waits for the avionics' power, and CockpitBugDone what the route
	// plugin last set the heading bug to at takeoff or on final, "" for
	// nothing: the route server sets them with each answer, as Follows.
	CockpitSetup      bool   `json:"cockpitSetup"`
	CockpitLoads      bool   `json:"cockpitLoads"`
	CockpitNext       bool   `json:"cockpitNext"`
	CockpitBug        bool   `json:"cockpitBug"`
	CockpitRefuel     bool   `json:"cockpitRefuel"`
	CockpitSetupDone  string `json:"cockpitSetupDone,omitempty"`
	CockpitSetupRun   int64  `json:"cockpitSetupRun,omitempty"`
	CockpitSetupPlan  int64  `json:"cockpitSetupPlan,omitempty"`
	CockpitSetupState string `json:"cockpitSetupState,omitempty"`
	CockpitBugDone    string `json:"cockpitBugDone,omitempty"`
	// AvionicsPlan is, for the EFB app, the avionics' flight plan once that
	// is no longer the route as the route plugin loaded it, as that tells
	// it, see routeserver.PlanParam, "" while it is: the pilot log follows
	// it. The route server sets it with each answer, as Follows.
	AvionicsPlan string `json:"avionicsPlan,omitempty"`
	// AvionicsProcedures are, for the EFB app, the SID and the STAR loaded in
	// that flight plan, the limits at their points and the approach's, and
	// that approach, see routeserver.ProceduresParam, "" without any.
	AvionicsProcedures string `json:"avionicsProcedures,omitempty"`
	// Notices are, for the EFB app, what SkyDemonConnect tells the pilot
	// while MSFS runs, in place of its tray's balloons, nil for none: the
	// route server sets them with each answer, as Follows.
	Notices []Notice `json:"notices,omitempty"`
	// SimFlight is the flight the sim runs, as SkyDemonConnect counts
	// them, see feed.Feed.SimFlight, 0, left out, while none runs:
	// a higher one within a flight is a new flight, e.g. one MSFS
	// restarted, which the plugins can't tell otherwise; a lower or the
	// same one is of a new session with MSFS, e.g. of a SkyDemonConnect
	// started anew. The route server sets it with each answer, as
	// Follows.
	SimFlight int `json:"simFlight,omitempty"`
	// Takeoff is, for the EFB app, the takeoff of the flight in the air, nil,
	// left out, for none seen, see feed.Feed.Takeoff: an app that started only
	// in the air, as the pilot opened the tablet, hasn't seen it. The route
	// server sets it with each answer, as Follows.
	Takeoff *Takeoff `json:"takeoff,omitempty"`
	// GDL90Weather is, for the EFB app, whether SkyDemonConnect sends
	// the sim's METARs with GDL90, which it then hands over: 0, left
	// out, while it doesn't, e.g. with GDL90 off, else the set of those
	// it keeps, above 0: another once SkyDemonConnect starts anew, and
	// with each session with MSFS that ends or begins, which drops them,
	// so that the EFB app hands them over anew. The route server sets it
	// with each answer, as Follows.
	GDL90Weather int `json:"gdl90Weather,omitempty"`
	// Wanted is, for the route plugin, what the pilot tapped for it on the
	// EFB app's page, told once, nil for nothing: the route server sets it
	// with each answer, as Follows.
	Wanted *Wanted `json:"wanted,omitempty"`
	// Version is SkyDemonConnect's, e.g. v0.9.1-31-gbcaddc6, as its log's
	// first line and -version say it, for the EFB app to show: "", left
	// out, for none. The route server sets it with each answer, as
	// Follows.
	Version string `json:"version,omitempty"`
	// Window is, for the EFB app, while a window of its page is open in
	// the PC's browser, what its hand-overs of the page are to name, see
	// efbwindow.Window: "", left out, without one. The route server sets
	// it with each answer, as Follows.
	Window string `json:"window,omitempty"`
	// NotConnected is, for the EFB app, what its page shows as the
	// aircraft taxies out while the SkyDemon running on this PC isn't
	// connected: "", left out, for nothing, also where that isn't known.
	// The route server sets it with each answer, as Follows.
	NotConnected string `json:"notConnected,omitempty"`
}

// Takeoff is a takeoff, see Told.Takeoff: how many seconds of the sim's time
// ago it was, where, and how often the aircraft landed and flew on since.
type Takeoff struct {
	AgoSec   float64 `json:"agoSec"`
	Lat      float64 `json:"lat"`
	Lon      float64 `json:"lon"`
	Landings int     `json:"landings"`
}

// Route is a route as the plugin takes it.
type Route struct {
	Told

	// ID changes with what the avionics get, the points, their levels and
	// types and the rules: the plugin loads a route once, also when only
	// its weight and balance changed.
	ID string `json:"id"`
	// Name is the file's name without .flightplan, as SkyDemon names
	// routes, e.g. "Padova - TrevisoS.Angelo".
	Name string `json:"name"`
	// RouteNumber is which of its file's routes this is, from 1, and
	// RouteCount how many the file holds: SkyDemon saves a plan with
	// several landings as several routes in one file, one for each
	// flight. 1 of 1 for most.
	RouteNumber int `json:"routeNumber"`
	RouteCount  int `json:"routeCount"`
	// Follows is the ID of the route before this one in its file when
	// this one is served as the next flight, once the aircraft flew that
	// one and stopped at this one's start: the route plugin then replaces
	// that route, with the procedures the pilot added, by this one
	// without asking. "" otherwise.
	Follows string `json:"follows"`
	// Picked is whether the pilot picked this one of its file's routes to
	// be handed out, in the EFB app or the tray, until it was flown to its
	// end: SavedAt is then when, also of one handed out already. The route
	// server sets it as it does Follows.
	Picked bool    `json:"picked,omitempty"`
	Points []Point `json:"points"`
	// Airports are the codes of the sim's airports at Points, by index,
	// as the route server finds them among the sim's airports, by the
	// plugins' rules, "" for a point that is no aerodrome or has none:
	// for the plugins to look an airport up by, should their own search
	// find none, e.g. as the sim still loads a flight. Nil without the
	// sim's airports.
	Airports []string `json:"airports,omitempty"`
	// SavedAt is when the route was saved, as its file's modification
	// time, in milliseconds since 1970: the plugins tell by it a route
	// saved before the flight from one saved during it.
	SavedAt int64 `json:"savedAt"`
	LevelFt int   `json:"levelFt"`
	// FlightLevel is whether LevelFt is a flight level.
	FlightLevel bool     `json:"flightLevel"`
	VFR         bool     `json:"vfr"`
	Aircraft    Aircraft `json:"aircraft"`
	Loads       []Load   `json:"loads"`
	// FuelUnit is "L" or "kg", the unit of the fuel's amounts.
	FuelUnit string `json:"fuelUnit"`
	// FuelShown is the unit SkyDemon shows the aircraft's fuel in, which
	// the plugins show it in too: "L", "USG" or "IG" of FuelUnit "L",
	// "kg" or "lb" of "kg", see flightplan.Route.FuelShown.
	FuelShown string `json:"fuelShown"`
	// FuelUnitAssumed is whether FuelUnit is "L" only for want of the
	// aircraft, which the route only refers to, and which isn't in
	// SkyDemon's Aircraft folder either.
	FuelUnitAssumed bool `json:"fuelUnitAssumed"`
	// Performance is null without the route's aircraft, in it or in its
	// own file.
	Performance *Performance `json:"performance"`
	// Profile is null without the route's aircraft, in it or in its own
	// file.
	Profile *Profile `json:"profile"`
	// AircraftKey changes with anything of the route's aircraft, also its
	// arms and its envelope: for the EFB app to ask for the balance anew, as
	// SkyDemon may change an aircraft the route only refers to while the
	// route stays as it was saved. "", left out, without the aircraft.
	AircraftKey string `json:"aircraftKey,omitempty"`
	// RouteState is, for the EFB app, what the route plugin did with this
	// route, one of routeserver.RouteStates, e.g. "asked", while it asks
	// LOAD or KEEP, "" for nothing told, and RouteText what the MFD said
	// of it; RouteChosen that the pilot had the plugin load it since the
	// last landing, so that it counts for the flight wherever it starts:
	// the route server sets them with each answer, as Follows.
	RouteState  string `json:"routeState,omitempty"`
	RouteText   string `json:"routeText,omitempty"`
	RouteChosen bool   `json:"routeChosen,omitempty"`
	// Alternate is, for the EFB app's page, the route's alternate in
	// SkyDemon, the first of several, as the forms have it: nil, left out,
	// for none.
	Alternate *Alternate `json:"alternate,omitempty"`
	// Alternates are, for the EFB app, the codes of the sim's airports at
	// the route's alternates in SkyDemon, whose METARs it hands over too:
	// nil, left out, for none and without the sim's airports. The route
	// server sets it with each answer, as Follows.
	Alternates []string `json:"alternates,omitempty"`
	// NoAirfield tells the pilot, on the EFB app's page, that the sim has
	// no airport at the route's start, destination or alternate, by the
	// airports of Airports, e.g. "MSFS has no airfield at the destination,
	// the nearest is EDST, 4.2 NM": "", left out, where it has them all,
	// and without the whole world's list of them.
	NoAirfield string `json:"noAirfield,omitempty"`
	// SavedOver tells the pilot, on the EFB app's page, that the file of
	// the SimBrief import holds the route it held before the import again,
	// as SkyDemon saved it over the plan: "", left out, unless certain.
	SavedOver string `json:"savedOver,omitempty"`
	// Procedures are, for the EFB app's page, the SID and the STAR SimBrief
	// planned for the route, which the route leaves out: nil, left out, for
	// none, and for a route that isn't of a SimBrief plan.
	Procedures *Procedures `json:"procedures,omitempty"`
	// FormRoutes are, for the EFB app, the routes of its file VATSIM's
	// form and SimBrief's page can be filled in with, in its order, each
	// by the number a POST for the forms names: nil, left out, for a file
	// of one. The route server sets it with each answer, as Follows.
	FormRoutes []FormRoute `json:"formRoutes,omitempty"`
	// FormRevision identifies the save that supplied FormRoutes. A form
	// request echoes it so a route number can't refer to a different flight
	// after another save. The route server sets it with each answer that
	// includes FormRoutes.
	FormRevision string `json:"formRevision,omitempty"`
}

// Alternate is where to go instead of a route's destination, see
// Route.Alternate: never a point of the route.
type Alternate struct {
	// Code is its aerodrome's, e.g. EDDF, "" where none is known: the page
	// has its position then.
	Code string  `json:"code"`
	Lat  float64 `json:"lat"`
	Lon  float64 `json:"lon"`
	// LevelFt is the level planned to it, else the route's, 0 where the
	// route has levels for its legs only.
	LevelFt int `json:"levelFt"`
	// FlightLevel is whether LevelFt is a flight level.
	FlightLevel bool `json:"flightLevel"`
}

// Procedures are the SID and the STAR planned for a route, never a
// clearance, see Route.Procedures: "" for each not known.
type Procedures struct {
	// SID is e.g. LAVAA5, SIDVia its first fix, SIDTo its last, where the
	// route goes on, SIDPoints its fixes, to that, see simbrief.Procedures,
	// and Runway the one it is planned from, e.g. 10R.
	SID       string `json:"sid,omitempty"`
	SIDVia    string `json:"sidVia,omitempty"`
	SIDTo     string `json:"sidTo,omitempty"`
	SIDPoints string `json:"sidPoints,omitempty"`
	Runway    string `json:"runway,omitempty"`
	// STAR is e.g. HELNS5, Via the fix it is planned to be joined at, STARTo
	// its last, STARPoints Via and its fixes, and ArrivalRunway the one
	// planned to land on.
	STAR          string `json:"star,omitempty"`
	Via           string `json:"via,omitempty"`
	STARTo        string `json:"starTo,omitempty"`
	STARPoints    string `json:"starPoints,omitempty"`
	ArrivalRunway string `json:"arrivalRunway,omitempty"`
}

// Wanted is what the pilot has the route plugin do from the EFB app's
// page, see routeserver.AskPluginPath: Do is routeserver.DoLoad, of the
// route of ID Route, or routeserver.DoSetup, with Route "".
type Wanted struct {
	Do    string `json:"do"`
	Route string `json:"route,omitempty"`
}

// Notice is something SkyDemonConnect tells the pilot, for the EFB app
// to show once: ID tells it from the others, counted from when
// SkyDemonConnect started, in milliseconds since 1970, so that a copy
// started anew counts on, Text says it, and Warning tells a warning from
// news.
type Notice struct {
	ID      int64  `json:"id"`
	Text    string `json:"text"`
	Warning bool   `json:"warning"`
}

// FormRoute is a route of a file of several, for the forms, see
// Route.FormRoutes: its Number in the file, from 1, as RouteNumber has
// it, and its Name by the sim's airports at its ends, e.g. EDMK-EDNV, ""
// where the sim has either end as none of its airports.
type FormRoute struct {
	Number int    `json:"number"`
	Name   string `json:"name"`
}

// Title is the route's name, with which of its file's routes it is where
// the file holds several, e.g. "Padova - Venezia (route 2 of 3)".
func (r *Route) Title() string {
	if r.RouteCount <= 1 {
		return r.Name
	}

	return fmt.Sprintf("%s (route %d of %d)", r.Name, r.RouteNumber, r.RouteCount)
}

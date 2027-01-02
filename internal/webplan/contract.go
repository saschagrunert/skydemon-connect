package webplan

import (
	"encoding/json/v2"
	"fmt"

	"github.com/saschagrunert/skydemon-connect/internal/balance"
	"github.com/saschagrunert/skydemon-connect/internal/distances"
	"github.com/saschagrunert/skydemon-connect/internal/flightplan"
)

// The types of web/planner.d.ts, which says what each field is, each by the
// same name and with the same keys. A field that may be null there is a
// pointer here. A nil slice is an empty list, as encoding/json/v2 has it.

// None is the argument of a call without one.
type None struct{}

// OpenArg is open's argument.
type OpenArg struct {
	Name string `json:"name"`
}

// FileArg names an open file.
type FileArg struct {
	File string `json:"file"`
}

// AircraftArg names an aircraft.
type AircraftArg struct {
	Aircraft string `json:"aircraft"`
}

// RestoreArg is restore's argument.
type RestoreArg struct {
	Name string `json:"name"`
}

// FlightArg names a flight, with what is picked of it: a pick left out, or
// one it doesn't have, is as planned.
type FlightArg struct {
	Flight string      `json:"flight"`
	Picks  Picks       `json:"picks"`
	Fields *FieldPicks `json:"fields"`
	// GoingOnKg is TripFlight.TakeoffKg, nil for none.
	GoingOnKg *int  `json:"goingOnKg"`
	Air       *Air  `json:"air"`
	Now       int64 `json:"now"`
}

// FieldPick is what is picked for an airfield, "" for nothing: a runway by
// distances.End.Name, and what is on it, a distances.State.
type FieldPick struct {
	End   string `json:"end"`
	State string `json:"state"`
}

// FieldPicks are those of a flight's airfields, nil for nothing.
type FieldPicks struct {
	From      *FieldPick `json:"from"`
	To        *FieldPick `json:"to"`
	Alternate *FieldPick `json:"alternate"`
}

// ChoicesArg names a question of a flight.
type ChoicesArg struct {
	Flight   string   `json:"flight"`
	Question Question `json:"question"`
	Picks    Picks    `json:"picks"`
	Air      *Air     `json:"air"`
}

// GroundArg names a flight, of whose picks only the route counts.
type GroundArg struct {
	Flight string `json:"flight"`
	Picks  Picks  `json:"picks"`
}

// Ground is the highest ground or obstacle along a flight, as its drawing has it:
// each of Ft at one of NM, and Hills is the ground alone, empty where no obstacle
// is higher.
type Ground struct {
	NM    []float64 `json:"nm"`
	Ft    []int     `json:"ft"`
	Hills []int     `json:"hills"`
}

// NotamWay is where to ask for NOTAMs for a flight.
type NotamWay struct {
	Ways      [][]NotamPoint `json:"ways"`
	Alternate *NotamPoint    `json:"alternate"`
}

// NotamPoint is a position, in degrees.
type NotamPoint struct {
	Lat float64 `json:"lat"`
	Lon float64 `json:"lon"`
}

// NotamSpacesArg names a flight as picked, and areas of NOTAMs.
type NotamSpacesArg struct {
	Flight string      `json:"flight"`
	Picks  Picks       `json:"picks"`
	Air    *Air        `json:"air"`
	Areas  []NotamArea `json:"areas"`
}

// NotamArea is an area of a NOTAM: its outline's corners in degrees, latitude
// and longitude, and between which limits it is.
type NotamArea struct {
	Corners [][2]float64 `json:"corners"`
	Low     *NotamLimit  `json:"low"`
	High    *NotamLimit  `json:"high"`
}

// NotamLimit is how high an area begins or ends.
type NotamLimit struct {
	Of LimitOf `json:"of"`
	Ft float64 `json:"ft"`
}

// LimitOf is what a limit is above.
type LimitOf string

// What there is for it: the last is the pressure of the standard atmosphere.
const (
	LimitSea    LimitOf = "sea"
	LimitGround LimitOf = "ground"
	LimitLevel  LimitOf = "level"
)

// NotamSpaces is where the way of a flight goes through areas of NOTAMs, and
// others the page got.
// Lacks are the numbers of those whose ground isn't read.
type NotamSpaces struct {
	Spaces []NotamSpace `json:"spaces"`
	Lacks  []int        `json:"lacks"`
}

// NotamSpace is where the way goes through the area of the number Area, and when:
// Min are the minutes at its ends, nil where nobody knows how the aircraft flies.
type NotamSpace struct {
	Area int          `json:"area"`
	NM   []float64    `json:"nm"`
	Min  *[2]int      `json:"min"`
	Low  []int        `json:"low"`
	High []int        `json:"high"`
	In   [][2]float64 `json:"in"`
}

// PeakNames are the names of the high ground along a flight.
type PeakNames struct {
	Files []string   `json:"files"`
	Peaks []PeakName `json:"peaks"`
}

// PeakName is a mountain near the way of a flight, or a pass on it.
type PeakName struct {
	NM   float64 `json:"nm"`
	Ft   int     `json:"ft"`
	Name string  `json:"name"`
	Pass bool    `json:"pass"`
	// Names is how many it has, a measure of how well known it is.
	Names int `json:"names"`
}

// MapArg names a flight, how wide its map is by its height, and how many times
// as wide as its routes ask for.
type MapArg struct {
	Flight string  `json:"flight"`
	Aspect float64 `json:"aspect"`
	Times  float64 `json:"times"`
}

// RouteMap is a small map of a flight's routes, with all places on it as shares
// of its width and its height.
type RouteMap struct {
	// Files are those of the ground to load, by which it is nil until then.
	Files  []string   `json:"files"`
	NM     float64    `json:"nm"`
	Routes []MapRoute `json:"routes"`
	Fields []MapField `json:"fields"`
	Others []MapField `json:"others"`
	Ground *MapGround `json:"ground"`
	World  MapWorld   `json:"world"`
}

// MapWorld is where a map is on Mercator's map of the world, as wide as high,
// from 180° west and 85° north on: all are shares of that one's width. X may be
// outside of it, for a map across 180°.
type MapWorld struct {
	X      float64 `json:"x"`
	Y      float64 `json:"y"`
	Across float64 `json:"across"`
	Down   float64 `json:"down"`
}

// MapRoute is a route on a map, by the points of its way.
type MapRoute struct {
	ID     string     `json:"id"`
	Points []MapPoint `json:"points"`
}

// MapPoint is a point of a route, NM from its start.
type MapPoint struct {
	X     float64   `json:"x"`
	Y     float64   `json:"y"`
	NM    float64   `json:"nm"`
	ID    string    `json:"id"`
	Coded bool      `json:"coded"`
	Kind  PointKind `json:"kind"`
	Extra bool      `json:"extra"`
}

// MapField is an airfield on a map, with the true courses of its runways.
type MapField struct {
	X  float64 `json:"x"`
	Y  float64 `json:"y"`
	ID string  `json:"id"`
	// Coded is whether ID is a code to be shown.
	Coded   bool  `json:"coded"`
	Courses []int `json:"courses"`
}

// MapGround is how high the ground of a map is, in rows from the north, each of
// Across places from the west.
type MapGround struct {
	Across int   `json:"across"`
	Ft     []int `json:"ft"`
}

// DrawnAirArg names a flight as picked, and how many minutes its drawing has.
type DrawnAirArg struct {
	Flight  string `json:"flight"`
	Picks   Picks  `json:"picks"`
	Air     *Air   `json:"air"`
	Minutes int    `json:"minutes"`
}

// DrawnAir is what the drawing of a flight has behind its line.
type DrawnAir struct {
	Dark   []Dark      `json:"dark"`
	Turns  []SunTurn   `json:"turns"`
	Clouds []CloudBand `json:"clouds"`
	Zero   ZeroLine    `json:"zero"`
}

// Dark are minutes of a flight between sunset and sunrise, Deep those beyond the
// civil twilight.
type Dark struct {
	From int  `json:"from"`
	To   int  `json:"to"`
	Deep bool `json:"deep"`
}

// SunTurn is a sunset, or a sunrise.
type SunTurn struct {
	Min   int   `json:"min"`
	At    int64 `json:"at"`
	Rises bool  `json:"rises"`
}

// CloudBand are clouds on a part of a way, from one altitude to another.
type CloudBand struct {
	From float64 `json:"from"`
	To   float64 `json:"to"`
	Base int     `json:"base"`
	Top  int     `json:"top"`
}

// ZeroLine is where it is 0 °C, each of Ft at one of NM.
type ZeroLine struct {
	NM []float64 `json:"nm"`
	Ft []*int    `json:"ft"`
}

// SpacesArg names a flight as picked.
type SpacesArg struct {
	Flight string `json:"flight"`
	Picks  Picks  `json:"picks"`
	Air    *Air   `json:"air"`
}

// Spaces is the airspace on the way of a flight.
type Spaces struct {
	Files  []string     `json:"files"`
	Known  bool         `json:"known"`
	Gaps   [][2]float64 `json:"gaps"`
	Spaces []Space      `json:"spaces"`
	Worst  *SpaceKind   `json:"worst"`
}

// Space is where a way goes through an airspace, and In where the flight does.
type Space struct {
	Kind    SpaceKind    `json:"kind"`
	Name    string       `json:"name"`
	Floor   string       `json:"floor"`
	Ceiling string       `json:"ceiling"`
	NM      []float64    `json:"nm"`
	Low     []int        `json:"low"`
	High    []int        `json:"high"`
	In      [][2]float64 `json:"in"`
	Asks    bool         `json:"asks"`
}

// SpaceKind is what an airspace is.
type SpaceKind string

// The kinds are those of package airspace, by their names there.
const (
	SpaceProhibited SpaceKind = "P"
	SpaceRestricted SpaceKind = "R"
	SpaceA          SpaceKind = "A"
	SpaceB          SpaceKind = "B"
	SpaceC          SpaceKind = "C"
	SpaceCTR        SpaceKind = "CTR"
	SpaceD          SpaceKind = "D"
	SpaceRMZ        SpaceKind = "RMZ"
	SpaceTMZ        SpaceKind = "TMZ"
	SpaceDanger     SpaceKind = "Q"
	SpaceTRA        SpaceKind = "TRA"
)

// TripArg names a trip, with the picks and the air of its flights by their
// IDs.
type TripArg struct {
	Trip  string           `json:"trip"`
	Picks map[string]Picks `json:"picks"`
	Air   map[string]Air   `json:"air"`
}

// SendArg names the flight shown, with the picks of each by its ID, and the
// trip to send with it, "" for the flight alone.
type SendArg struct {
	Flight string           `json:"flight"`
	Trip   string           `json:"trip"`
	Picks  map[string]Picks `json:"picks"`
}

// Air is the forecast a flight is counted in, and when it leaves.
type Air struct {
	Winds     string `json:"winds"`
	Departure int64  `json:"departure"`
}

// WindsRequestArg is windsRequest's argument: Departures are the pilot's own
// times by the flights' IDs.
type WindsRequestArg struct {
	Flight     string           `json:"flight"`
	Departures map[string]int64 `json:"departures"`
	Now        int64            `json:"now"`
}

// WindsArg is winds' argument.
type WindsArg struct {
	URL    string `json:"url"`
	Status int    `json:"status"`
	Got    int64  `json:"got"`
}

// FieldWindsArg is fieldWinds' argument.
type FieldWindsArg struct {
	Winds  string `json:"winds"`
	URL    string `json:"url"`
	Status int    `json:"status"`
}

// SimBriefUserArg is simbriefRequest's argument.
type SimBriefUserArg struct {
	User string `json:"user"`
}

// SimBriefAnswerArg is simbriefAnswer's argument.
type SimBriefAnswerArg struct {
	Status int `json:"status"`
}

// SimBriefLinkArg is simbriefLink's argument.
type SimBriefLinkArg struct {
	Flight string `json:"flight"`
	Picks  Picks  `json:"picks"`
	Air    *Air   `json:"air"`
	Now    int64  `json:"now"`
}

// AircraftPageArg is aircraft's argument.
type AircraftPageArg struct {
	Aircraft string  `json:"aircraft"`
	File     string  `json:"file"`
	Flight   string  `json:"flight"`
	Picks    Picks   `json:"picks"`
	Beside   *string `json:"beside"`
	LevelFt  *int    `json:"levelFt"`
	Power    string  `json:"power"`
}

// Names are the names of points the page keeps, see NamedPoint: what names
// answers, and remember's argument.
type Names struct {
	Names []NamedPoint `json:"names"`
}

// NameFrom is what a name of a point is of.
type NameFrom string

// What a name of a point is of: a file SkyDemon exports, another program's
// GPX, a file of the pilot's user waypoints, or a SimBrief plan.
const (
	NameGPX      NameFrom = "gpx"
	NameFPL      NameFrom = "fpl"
	NameGFP      NameFrom = "gfp"
	NameOther    NameFrom = "other"
	NameOwn      NameFrom = "own"
	NameSimBrief NameFrom = "simbrief"
)

// NamedPoint is a point with a name.
type NamedPoint struct {
	Lat   float64   `json:"lat"`
	Lon   float64   `json:"lon"`
	Ident string    `json:"ident"`
	Name  string    `json:"name"`
	Kind  PointKind `json:"kind"`
	From  NameFrom  `json:"from"`
	Fix   bool      `json:"fix"`
}

// Mine is what the browser keeps of the pilot's own: mine's argument.
type Mine struct {
	Distances []OwnOf     `json:"distances"`
	Runways   []MyRunway  `json:"runways"`
	Rates     []MyRate    `json:"rates"`
	Prices    []FuelPrice `json:"prices"`
	Powers    []MyPower   `json:"powers"`
	Minima    []Minima    `json:"minima"`
}

// Minima are the least weather the pilot wants at an airfield, 0 for none of
// their own.
type Minima struct {
	CeilingFt   int `json:"ceilingFt"`
	VisibilityM int `json:"visibilityM"`
}

// PlanMinima are those that count for a flight, 0 for none, and whether each
// is the pilot's own.
type PlanMinima struct {
	CeilingFt     int  `json:"ceilingFt"`
	VisibilityM   int  `json:"visibilityM"`
	OwnCeiling    bool `json:"ownCeiling"`
	OwnVisibility bool `json:"ownVisibility"`
}

// OwnOf are the pilot's own figures of an aircraft, 0 for none: its distances,
// as distances.OwnOf has them, and the most crosswind the pilot wants with it,
// which is the page's alone.
type OwnOf struct {
	Name         string `json:"name"`
	Registration string `json:"registration"`
	TakeoffM     int    `json:"takeoffM"`
	LandingM     int    `json:"landingM"`
	CrossLimitKt int    `json:"crossLimitKt"`
}

// MyPower is the cruise profile the pilot picked last for an aircraft.
type MyPower struct {
	Name         string `json:"name"`
	Registration string `json:"registration"`
	Power        string `json:"power"`
}

// MyRate is what an hour of an aircraft costs the pilot.
type MyRate struct {
	Name         string  `json:"name"`
	Registration string  `json:"registration"`
	Hourly       float64 `json:"hourly"`
	WithFuel     bool    `json:"withFuel"`
}

// FuelPrice is what the pilot pays for a kind of fuel, for one of Per,
// flightplan.FuelShownLitres or flightplan.FuelShownUSGallons.
type FuelPrice struct {
	Fuel  flightplan.FuelKind `json:"fuel"`
	Price float64             `json:"price"`
	Per   string              `json:"per"`
}

// Rate is what an aircraft costs: Hourly counts, the pilot's own or
// SkyDemon's, and Price, for one of Per, where that is without fuel.
type Rate struct {
	Hourly           float64             `json:"hourly"`
	WithFuel         bool                `json:"withFuel"`
	Own              bool                `json:"own"`
	SkyDemon         float64             `json:"skydemon"`
	SkyDemonWithFuel bool                `json:"skydemonWithFuel"`
	Fuel             flightplan.FuelKind `json:"fuel"`
	Price            float64             `json:"price"`
	Per              string              `json:"per"`
}

// MyRunway is a runway the pilot has typed in, by the code of its airfield.
type MyRunway struct {
	Code string `json:"code"`
	// Name is its number, e.g. "08", "" for not known.
	Name    string            `json:"name"`
	LengthM int               `json:"lengthM"`
	Surface distances.Surface `json:"surface"`
}

// Question is what a flight can be flown otherwise by.
type Question string

// The questions.
const (
	QuestionAltitude Question = "altitude"
	QuestionPower    Question = "power"
	QuestionRoute    Question = "route"
	QuestionAircraft Question = "aircraft"
)

// AltitudePlanned is the pick of the altitudes the route has.
const AltitudePlanned = "planned"

// Picks are each question's pick, "" for none. Altitude is AltitudePlanned, or
// what the first route's altitude becomes, see comparedLevels.
type Picks struct {
	Altitude string `json:"altitude"`
	Power    string `json:"power"`
	Route    string `json:"route"`
	Aircraft string `json:"aircraft"`
	// Loads is what the pilot loads otherwise than the route, nil for nothing.
	Loads *LoadPicks `json:"loads"`
}

// LoadPicks are the fuel in all tanks, in Flight.FuelUnit, and the people and
// the baggage on the places of the aircraft of the name and the registration:
// nil and none for those of the route.
type LoadPicks struct {
	Name         string   `json:"name"`
	Registration string   `json:"registration"`
	Fuel         *float64 `json:"fuel"`
	Payload      []Load   `json:"payload"`
}

// Loading is what can be loaded into an aircraft, fuel in Flight.FuelUnit: the
// most of it is what the maximum weight leaves, below 0 for none.
type Loading struct {
	Places    []Load   `json:"places"`
	HasTanks  bool     `json:"hasTanks"`
	Tanks     *float64 `json:"tanks"`
	Full      *float64 `json:"full"`
	Least     *float64 `json:"least"`
	Most      *float64 `json:"most"`
	KgPerUnit float64  `json:"kgPerUnit"`
}

// ProblemCode is why a call failed.
type ProblemCode string

// The problems with a file, a flight or an aircraft.
const (
	ProblemEmpty       ProblemCode = "empty"
	ProblemTooLarge    ProblemCode = "too-large"
	ProblemNotSkyDemon ProblemCode = "not-skydemon"
	ProblemDamaged     ProblemCode = "damaged"
	ProblemNoRoute     ProblemCode = "no-route"
	ProblemNoNames     ProblemCode = "no-names"
	ProblemGone        ProblemCode = "gone"
	ProblemChanged     ProblemCode = "changed"
)

// The problems with SimBrief.
const (
	ProblemSimBriefUser        ProblemCode = "simbrief-user"
	ProblemSimBriefUnknownUser ProblemCode = "simbrief-unknown-user"
	ProblemSimBriefNoPlan      ProblemCode = "simbrief-no-plan"
	ProblemSimBriefRefused     ProblemCode = "simbrief-refused"
	ProblemSimBriefAnswer      ProblemCode = "simbrief-answer"
	ProblemLinkTooLong         ProblemCode = "link-too-long"
	ProblemNoFuelFlow          ProblemCode = "no-fuel-flow"
)

// ProblemNoCallsign is one with a flight plan for VATSIM and others.
const (
	ProblemNoCallsign ProblemCode = "no-callsign"
)

// The problems with a forecast.
const (
	ProblemWindLimit   ProblemCode = "wind-limit"
	ProblemWindRefused ProblemCode = "wind-refused"
	ProblemWindAnswer  ProblemCode = "wind-answer"
	ProblemWindGone    ProblemCode = "wind-gone"
	// ProblemReport is one with a METAR or a TAF.
	ProblemReport ProblemCode = "report-answer"
)

// The mistakes of ours.
const (
	ProblemBadCall  ProblemCode = "bad-call"
	ProblemInternal ProblemCode = "internal"
)

// Problem is why a call failed, with the facts of it.
type Problem struct {
	Code   ProblemCode `json:"code"`
	File   string      `json:"file"`
	Max    *int        `json:"max"`
	Detail string      `json:"detail"`
}

// Version is what this planner is.
type Version struct {
	Version string `json:"version"`
}

// Listing is all that is open and kept.
type Listing struct {
	Files    []OpenFile `json:"files"`
	Flights  []Flight   `json:"flights"`
	Trips    []Trip     `json:"trips"`
	Aircraft []Aircraft `json:"aircraft"`
	Towns    bool       `json:"towns"`
}

// Opened is a file opened.
type Opened struct {
	File     OpenFile `json:"file"`
	Again    bool     `json:"again"`
	Replaced *string  `json:"replaced"`
	Names    *Named   `json:"names"`
}

// Named is what a file of names opened did.
type Named struct {
	Points int      `json:"points"`
	Routes []string `json:"routes"`
}

// FileKind is what an open file is.
type FileKind string

// The kinds of files.
const (
	FileRoute    FileKind = "route"
	FileAircraft FileKind = "aircraft"
	FileSimBrief FileKind = "simbrief"
	FileNames    FileKind = "names"
)

// OpenFile is an open file.
type OpenFile struct {
	ID            string    `json:"id"`
	Name          string    `json:"name"`
	Kind          FileKind  `json:"kind"`
	Flights       []string  `json:"flights"`
	Aircraft      *string   `json:"aircraft"`
	Routes        int       `json:"routes"`
	Skipped       []Skipped `json:"skipped"`
	Generated     *int64    `json:"generated"`
	SimulatorOnly bool      `json:"simulatorOnly"`
}

// Skipped is a route of a file that can't be flown.
type Skipped struct {
	Detail string `json:"detail"`
}

// KeptState is whether the page has an aircraft stored.
type KeptState string

// The states of an aircraft.
const (
	KeptNo    KeptState = "no"
	KeptSame  KeptState = "same"
	KeptOther KeptState = "other"
)

// Aircraft is an aircraft of a file or a kept one.
type Aircraft struct {
	ID            string    `json:"id"`
	Name          string    `json:"name"`
	Registration  string    `json:"registration"`
	Type          string    `json:"type"`
	Kept          KeptState `json:"kept"`
	File          *string   `json:"file"`
	SimulatorOnly bool      `json:"simulatorOnly"`
	// Flies is whether it has a cruise to plan with: speeds and burns.
	Flies bool `json:"-"`
}

// Kept is an aircraft kept, for the page to store.
type Kept struct {
	Aircraft Aircraft `json:"aircraft"`
	Name     string   `json:"name"`
	List     Listing  `json:"list"`
}

// BackupArg is backup's argument: what the page alone has, and when it is, in ms.
type BackupArg struct {
	Saved    int64  `json:"saved"`
	Currency string `json:"currency"`
	Mine     Mine   `json:"mine"`
}

// Backup is what a backup holds.
type Backup struct {
	Saved    int64      `json:"saved"`
	Currency string     `json:"currency"`
	Mine     Mine       `json:"mine"`
	Aircraft []BackedUp `json:"aircraft"`
}

// BackedUp is an aircraft of a backup, and whether the page keeps it now.
type BackedUp struct {
	Name         string    `json:"name"`
	Registration string    `json:"registration"`
	Kept         KeptState `json:"kept"`
}

// Restored are the aircraft of a backup, kept again, by Aircraft.ID.
type Restored struct {
	Aircraft []string `json:"aircraft"`
}

// Trip is flights that follow each other.
type Trip struct {
	ID      string   `json:"id"`
	Flights []string `json:"flights"`
}

// Airfield is where a route starts or ends.
type Airfield struct {
	ID    string `json:"id"`
	Coded bool   `json:"coded"`
	Name  string `json:"name"`
	Near  string `json:"near"`
	// ElevationFt is nil where it isn't known.
	ElevationFt *int `json:"-"`
	// Runways are as the file of airports has them, see place.Runways.
	Runways string `json:"-"`
	// Known is what that file has there, nil for nothing.
	Known *place `json:"-"`
}

// Source is whose a route is.
type Source string

// The sources of routes.
const (
	SourceSkyDemon Source = "skydemon"
	SourceSimBrief Source = "simbrief"
)

// Rules are a route's flight rules.
type Rules string

// The flight rules.
const (
	RulesVFR   Rules = "VFR"
	RulesIFR   Rules = "IFR"
	RulesMixed Rules = "VFR + IFR"
)

// Route is a route, one of a flight's choices.
type Route struct {
	ID        string           `json:"id"`
	File      string           `json:"file"`
	Number    int              `json:"number"`
	Source    Source           `json:"source"`
	Via       *string          `json:"via"`
	NM        float64          `json:"nm"`
	Rules     Rules            `json:"rules"`
	OffBlocks *int64           `json:"offBlocks"`
	SimBrief  *SimBriefFigures `json:"simbrief"`
	Alternate *Airfield        `json:"alternate"`
	Onward    *float64         `json:"onward"`
	Aircraft  RouteAircraft    `json:"aircraft"`
	WayBack   bool             `json:"wayBack"`
	Direct    bool             `json:"direct"`
	Changed   bool             `json:"changed"`
	Pasted    bool             `json:"pasted"`
}

// SimBriefFigures are SimBrief's own way, time and fuel of its plan, and the
// time and the fuel of the way on to its alternate.
type SimBriefFigures struct {
	NM               *int     `json:"nm"`
	Procedures       []string `json:"procedures"`
	Minutes          *int     `json:"minutes"`
	Trip             *float64 `json:"trip"`
	AlternateMinutes *int     `json:"alternateMinutes"`
	Diversion        *float64 `json:"diversion"`
}

// AircraftFrom is where the values of a route's aircraft are from.
type AircraftFrom string

// Where a route's aircraft may be from.
const (
	AircraftFromRoute AircraftFrom = "route"
	AircraftFromFile  AircraftFrom = "file"
	AircraftFromKept  AircraftFrom = "kept"
)

// RouteAircraft is the aircraft of a route, also of one that isn't here.
type RouteAircraft struct {
	ID           *string       `json:"id"`
	Name         string        `json:"name"`
	Registration string        `json:"registration"`
	From         *AircraftFrom `json:"from"`
}

// LevelUnit is what a flight's altitudes are shown in.
type LevelUnit string

// The units of altitudes.
const (
	LevelFeet        LevelUnit = "ft"
	LevelFlightLevel LevelUnit = "FL"
)

// UnknownWhy is why a flight's time and fuel aren't known.
type UnknownWhy string

// Why time and fuel may not be known.
const (
	UnknownMissing UnknownWhy = "missing"
	UnknownCruise  UnknownWhy = "cruise"
)

// Flight is a flight between two airfields, in the drawing's form.
type Flight struct {
	ID            string      `json:"id"`
	Title         string      `json:"title"`
	Unit          LevelUnit   `json:"unit"`
	FuelUnit      string      `json:"fuelUnit"`
	Known         bool        `json:"known"`
	Unknown       *UnknownWhy `json:"unknown"`
	Planned       Picks       `json:"planned"`
	OtherPower    bool        `json:"otherPower"`
	Questions     []Question  `json:"questions"`
	From          Airfield    `json:"from"`
	To            Airfield    `json:"to"`
	Routes        []Route     `json:"routes"`
	SimulatorOnly bool        `json:"simulatorOnly"`
	OffersBack    bool        `json:"offersBack"`
}

// HoursArg names a flight, with what is picked of it, to compare departures
// around that of Air, all in its forecast.
type HoursArg struct {
	Flight string      `json:"flight"`
	Picks  Picks       `json:"picks"`
	Fields *FieldPicks `json:"fields"`
	// GoingOnKg is as in FlightArg.
	GoingOnKg *int `json:"goingOnKg"`
	Air       Air  `json:"air"`
	// Departures is as in WindsRequestArg, of use for the others of its trip.
	Departures map[string]int64 `json:"departures"`
	Now        int64            `json:"now"`
}

// Choices are a question's rows.
type Choices struct {
	Choices []Choice `json:"choices"`
}

// Hours are departures to choose from, as rows.
type Hours struct {
	Choices []Choice `json:"choices"`
	// Departures is when the flight and the others of its trip leave with each,
	// by Choice.ID, then by Flight.ID.
	Departures map[string]map[string]int64 `json:"departures"`
}

// Choice is a row of a question, in the drawing's form.
type Choice struct {
	ID         string        `json:"id"`
	Name       string        `json:"name"`
	Short      string        `json:"short"`
	Sub        []string      `json:"sub"`
	Note       [][]string    `json:"note"`
	Planned    bool          `json:"planned"`
	Plan       bool          `json:"plan"`
	Plain      bool          `json:"plain"`
	Points     []ChoicePoint `json:"points"`
	Dist       float64       `json:"dist"`
	Elev       [2]int        `json:"elev"`
	Ground     [2]*FieldWind `json:"ground"`
	Levels     []int         `json:"levels"`
	LevelUnits []LevelUnit   `json:"levelUnits"`
	Heights    []int         `json:"heights"`
	QNH        *int          `json:"qnh"`
	Top        int           `json:"top"`
	Reached    bool          `json:"reached"`
	Limit      *Limit        `json:"limit"`
	Minutes    *int          `json:"minutes"`
	Trip       *float64      `json:"trip"`
	Left       *float64      `json:"left"`
	LeftMin    *int          `json:"leftMin"`
	RuleMin    int           `json:"ruleMin"`
	Usable     *float64      `json:"usable"`
	Kt         *int          `json:"kt"`
	TakeoffKg  *int          `json:"takeoffKg"`
	MaxKg      *int          `json:"maxKg"`
	Balance    *BalanceState `json:"balance"`
	Outside    []Breach      `json:"outside"`
	ClimbEnd   *ClimbEnd     `json:"climbEnd"`
	Descent    *DescentStart `json:"descent"`
	Burns      *Burns        `json:"burns"`
	Path       []PathPoint   `json:"path"`
	Wind       *ChoiceWind   `json:"wind"`
	Uncounted  []Uncounted   `json:"uncounted"`
	Needed     *Needed       `json:"needed"`
	Cost       *float64      `json:"cost"`
	Marks      []Mark        `json:"marks"`
	Weather    []Weather     `json:"weather"`
}

// Weather is what of the forecast's weather a flight runs into, and where: each
// from and to so many NM from its start.
type Weather struct {
	Kind WeatherKind  `json:"kind"`
	In   [][2]float64 `json:"in"`
}

// WeatherKind is what that is.
type WeatherKind string

// The kinds: clouds, such below 0 °C, showers and thunderstorms.
const (
	WeatherCloud   WeatherKind = "cloud"
	WeatherIce     WeatherKind = "ice"
	WeatherShowers WeatherKind = "showers"
	WeatherThunder WeatherKind = "thunder"
)

// Mark is something of the airfields of a Choice to look at, in words, then
// shorter.
type Mark struct {
	Kind  MarkKind `json:"kind"`
	Words []string `json:"words"`
}

// MarkKind is how bad that is.
type MarkKind string

// The kinds: what isn't enough, what to look at, and what is only to know.
const (
	MarkBad     MarkKind = "bad"
	MarkWarning MarkKind = "warning"
	MarkKnown   MarkKind = "known"
)

// Uncounted is a part of a flight that is known to be missing in its figures.
type Uncounted string

// The parts, in the order they are told.
const (
	UncountedProcedures Uncounted = "procedures"
	UncountedSID        Uncounted = "SID"
	UncountedSTAR       Uncounted = "STAR"
	UncountedClimb      Uncounted = "climb"
	UncountedAlternate  Uncounted = "alternate"
)

// Needed is the fuel a flight needs, as SkyDemon's "Minimum Fuel" adds it up.
type Needed struct {
	Total              float64     `json:"total"`
	Taxi               float64     `json:"taxi"`
	Trip               float64     `json:"trip"`
	Diversion          float64     `json:"diversion"`
	Holding            float64     `json:"holding"`
	Landing            float64     `json:"landing"`
	Contingency        float64     `json:"contingency"`
	Final              float64     `json:"final"`
	HoldingMin         int         `json:"holdingMin"`
	FinalMin           int         `json:"finalMin"`
	ContingencyPercent float64     `json:"contingencyPercent"`
	Reserve            bool        `json:"reserve"`
	Spare              *float64    `json:"spare"`
	Short              *NeededPart `json:"short"`
	Alternate          *Diversion  `json:"alternate"`
}

// NeededPart is a line of Needed, by its key.
type NeededPart string

// The lines, in SkyDemon's order.
const (
	NeededTaxi        NeededPart = "taxi"
	NeededTrip        NeededPart = "trip"
	NeededDiversion   NeededPart = "diversion"
	NeededHolding     NeededPart = "holding"
	NeededLanding     NeededPart = "landing"
	NeededContingency NeededPart = "contingency"
	NeededFinal       NeededPart = "final"
)

// Diversion is the way from the destination to the alternate.
type Diversion struct {
	NM          float64 `json:"nm"`
	Track       int     `json:"track"`
	LevelFt     int     `json:"levelFt"`
	FlightLevel bool    `json:"flightLevel"`
	Top         int     `json:"top"`
	Minutes     int     `json:"minutes"`
	Wind        bool    `json:"wind"`
}

// Limit is why a flight doesn't get to the highest of its altitudes, or
// isn't counted.
type Limit string

// What keeps a flight below, or the ground.
const (
	LimitCeiling  Limit = "ceiling"
	LimitDistance Limit = "distance"
	LimitLeg      Limit = "leg"
	LimitWind     Limit = "wind"
)

// ChoiceWind is the wind on the level parts of a flight. At are places of
// it: NM from the start, what the wind there gives, where it is from and its
// speed.
type ChoiceWind struct {
	Tail *int         `json:"tail"`
	At   [][4]float64 `json:"at"`
}

// ChoicePoint is a point of a choice's route.
type ChoicePoint struct {
	ID        string    `json:"id"`
	Coded     bool      `json:"coded"`
	Kind      PointKind `json:"kind"`
	NM        float64   `json:"nm"`
	Leg       float64   `json:"leg"`
	Track     *int      `json:"track"`
	Wind      *LegWind  `json:"wind"`
	Procedure *string   `json:"procedure"`
	Extra     bool      `json:"extra"`
}

// PointKind is what SkyDemon has a point as, in the drawing's words.
type PointKind string

// The kinds of points.
const (
	PointAerodrome      PointKind = "Aerodrome"
	PointRadioAid       PointKind = "Radio aid"
	PointReportingPoint PointKind = "Reporting point"
	PointWaypoint       PointKind = "Waypoint"
	PointTown           PointKind = "Town"
	PointUserWaypoint   PointKind = "User waypoint"
)

// ClimbEnd is where the first climb ends.
type ClimbEnd struct {
	Min int `json:"min"`
}

// DescentStart is where the last descent starts.
type DescentStart struct {
	Min  int     `json:"min"`
	ToGo float64 `json:"toGo"`
}

// Burns are the burns an hour of the phases.
type Burns struct {
	Climb   float64 `json:"climb"`
	Cruise  float64 `json:"cruise"`
	Descent float64 `json:"descent"`
}

// Phase is a part of a flight.
type Phase string

// The phases.
const (
	PhaseClimb   Phase = "climb"
	PhaseCruise  Phase = "cruise"
	PhaseDescent Phase = "descent"
)

// PathPoint is a place on a flight's line: a list in the JSON.
type PathPoint struct {
	NM, Ft, Min, Fuel float64
	Phase             Phase
	// Air is how far it is through the air, in NM: in still air as over the
	// ground. Blown is the wind until there, each times its minutes. Neither
	// is in the JSON.
	Air   float64
	Blown wind
}

// MarshalJSON makes p the list the drawing takes: NM, ft, minutes, fuel
// burned and phase.
func (p PathPoint) MarshalJSON() ([]byte, error) {
	b, err := json.Marshal([]any{p.NM, p.Ft, p.Min, p.Fuel, p.Phase})
	if err != nil {
		return nil, fmt.Errorf("path: %w", err)
	}

	return b, nil
}

// Plan is a flight as picked, with all the page shows of it.
type Plan struct {
	Flight     string          `json:"flight"`
	Picks      Picks           `json:"picks"`
	Changed    []Question      `json:"changed"`
	Flown      Choice          `json:"flown"`
	Planned    *Totals         `json:"planned"`
	Still      *StillAir       `json:"still"`
	Points     []PlanPoint     `json:"points"`
	Procedures []PlanProcedure `json:"procedures"`
	Fuel       *Fuel           `json:"fuel"`
	Weight     *Weight         `json:"weight"`
	Loading    *Loading        `json:"loading"`
	Balance    *Balance        `json:"balance"`
	Fields     []PlanField     `json:"fields"`
	Nearby     []Nearby        `json:"nearby"`
	OnWay      *WayWeather     `json:"onWay"`
	Asks       []ReportAsk     `json:"asks"`
	Known      distances.Known `json:"known"`
	// CrossLimitKt is OwnOf.CrossLimitKt of the aircraft.
	CrossLimitKt int         `json:"crossLimitKt"`
	Minima       PlanMinima  `json:"minima"`
	Rate         *Rate       `json:"rate"`
	Terrain      PlanTerrain `json:"terrain"`
	Notes        []Note      `json:"notes"`
}

// PlanTerrain is the ground and the obstacles below a flight, and what of them
// isn't read yet.
type PlanTerrain struct {
	Files    []string    `json:"files"`
	Highest  *int        `json:"highest"`
	Obstacle bool        `json:"obstacle"`
	Tightest *TerrainLeg `json:"tightest"`
}

// TerrainLeg is how far the altitude of a leg is above its highest ground or
// obstacle.
type TerrainLeg struct {
	To       int  `json:"to"`
	Above    int  `json:"above"`
	Obstacle bool `json:"obstacle"`
}

// FieldRole is what an airfield is to a flight.
type FieldRole string

// The roles.
const (
	RoleFrom      FieldRole = "from"
	RoleTo        FieldRole = "to"
	RoleAlternate FieldRole = "alternate"
)

// PlanField is the takeoff or the landing at an airfield.
type PlanField struct {
	Role     FieldRole      `json:"role"`
	Airfield Airfield       `json:"airfield"`
	Code     string         `json:"code"`
	TempC    *int           `json:"tempC"`
	QNH      *int           `json:"qnh"`
	Hint     string         `json:"hint"`
	Dry      bool           `json:"dry"`
	Sums     distances.Sums `json:"sums"`
	Air      *FieldAir      `json:"air"`
	Course   *int           `json:"course"`
	Best     string         `json:"best"`
	// CrossGustKt is one for each of Sums.Ends.
	CrossGustKt []*int `json:"crossGustKt"`
	// OverCross is one for each of Sums.Ends, too: nil for a crosswind within
	// Plan.CrossLimitKt, "" for more of the wind in Counted, and what to say of
	// another one that has more.
	OverCross []*string `json:"overCross"`
	// At is when the flight is there, in ms.
	At    *int64       `json:"at"`
	METAR *FieldReport `json:"metar"`
	TAF   *FieldReport `json:"taf"`
	// Counted is one for each of Sums.Ends, too.
	Counted  []CountedWind `json:"counted"`
	Changes  string        `json:"changes"`
	Worse    *WorseWind    `json:"worse"`
	ForATime *WorseWind    `json:"forATime"`
	// CrossForATime is that for the crosswind.
	CrossForATime *WorseWind `json:"crossForATime"`
	TempBy        string     `json:"tempBy"`
	Sky           FieldSky   `json:"sky"`
	Day           *FieldDay  `json:"day"`
	Spread        Spread     `json:"spread"`
	// Facts are nil for none.
	Facts *FieldFacts `json:"facts"`
}

// FieldDay is what the models have at an airfield for the hours around the time
// the flight is there: From is when the first of them begins, in ms, and By whose
// they are, one after the other.
type FieldDay struct {
	From  int64       `json:"from"`
	By    []string    `json:"by"`
	Hours []FieldHour `json:"hours"`
}

// FieldHour is an hour of it, each nil for not known.
type FieldHour struct {
	// Low is how much of the sky has low clouds, in percent.
	Low     *int     `json:"low"`
	RainMm  *float64 `json:"rainMm"`
	GustKt  *int     `json:"gustKt"`
	Fog     bool     `json:"fog"`
	Thunder bool     `json:"thunder"`
}

// Spread is where the models of a forecast disagree on the runway taken: Across
// is the least and the most crosswind there, in kt, empty where they are about
// the same.
type Spread struct {
	Across []int    `json:"across"`
	Words  []string `json:"words"`
}

// FieldFacts are what is known of an airfield but its runways, its weather and
// its frequencies.
type FieldFacts struct {
	// Page is the address of its page of the AIP, "" for none.
	Page string `json:"page"`
	// Hours are nil for not known.
	Hours *FieldHours `json:"hours"`
	// PPR is whether one has to ask before coming, where Hours don't say so.
	PPR     bool `json:"ppr"`
	Skydive bool `json:"skydive"`
	Winch   bool `json:"winch"`
	// Fuel is nil for not known, and Burns what the aircraft burns, "" for not
	// known either.
	Fuel  *FieldFuel          `json:"fuel"`
	Burns flightplan.FuelKind `json:"burns"`
	// Right are the ends of runways whose circuit is on the right, by their
	// names, e.g. "08": it is on the left, or not known, at the others.
	Right []string `json:"right"`
	// Lit is whether a runway has lights, and Unlit whether none is known to have
	// any as the flight is there in the dark.
	Lit   bool `json:"lit"`
	Unlit bool `json:"unlit"`
}

// FieldHours are the hours of an airfield on a day, which begins at Day, in ms.
type FieldHours struct {
	Day   int64       `json:"day"`
	Spans []HoursSpan `json:"spans"`
	// At is when the flight is there, in minutes of that day, nil where nobody
	// knows, and State what is so then, "" likewise, which Words say. Look is
	// whether that is to look at.
	At    *int       `json:"at"`
	State HoursState `json:"state"`
	Words string     `json:"words"`
	Look  bool       `json:"look"`
	// More is whether the AIP says more of them.
	More bool `json:"more"`
}

// HoursSpan is a time of a day, in minutes since its start.
type HoursSpan struct {
	From  int        `json:"from"`
	To    int        `json:"to"`
	State HoursState `json:"state"`
}

// HoursState is whether an airfield is open.
type HoursState string

// The states: one may have to ask first, and the last is one nobody here knows.
const (
	HoursOpen    HoursState = "open"
	HoursAsk     HoursState = "ask"
	HoursShut    HoursState = "shut"
	HoursUnclear HoursState = "unclear"
)

// FieldFuel is the fuel an airfield has by its names, and For the one that the
// aircraft burns, "" for none.
type FieldFuel struct {
	For string   `json:"for"`
	All []string `json:"all"`
}

// Nearby is an airfield to go on to from the destination of a flight without an
// alternate.
type Nearby struct {
	Airfield Airfield `json:"airfield"`
	NM       float64  `json:"nm"`
	Track    int      `json:"track"`
	Minutes  int      `json:"minutes"`
	Fuel     float64  `json:"fuel"`
	Wind     bool     `json:"wind"`
	// Spare, Left and LeftMin are nil where nobody knows them.
	Spare   *float64 `json:"spare"`
	Left    *float64 `json:"left"`
	LeftMin *int     `json:"leftMin"`
	RuleMin int      `json:"ruleMin"`
	// LeftM is nil for an aircraft without figures.
	LeftM   *int `json:"leftM"`
	LengthM int  `json:"lengthM"`
	Tight   bool `json:"tight"`
	// Facts are nil for none.
	Facts *FieldFacts `json:"facts"`
	// Weather is nil where there is no report to have.
	Weather *NearbyWeather `json:"weather"`
}

// NearbyWeather is the weather at a Nearby as the flight would be there, at At, in
// ms.
type NearbyWeather struct {
	At    int64        `json:"at"`
	METAR *FieldReport `json:"metar"`
	TAF   *FieldReport `json:"taf"`
	Sky   FieldSky     `json:"sky"`
}

// SkyState is whether there is something to look at in the weather of an
// airfield.
type SkyState string

// The states.
const (
	SkyFine    SkyState = "fine"
	SkyLook    SkyState = "look"
	SkyUnknown SkyState = "unknown"
)

// FieldSky is what the METAR and the TAF that count at an airfield say of its
// ceiling, its visibility and thunderstorms, against Plan.Minima.
type FieldSky struct {
	State SkyState `json:"state"`
	// CeilingFt is above the airfield, nil for none, or not known, and
	// VisibilityM nil for not known, 10,000 for all from there on: the least of
	// what isn't only for a time.
	CeilingFt   *int      `json:"ceilingFt"`
	VisibilityM *int      `json:"visibilityM"`
	Marks       []SkyMark `json:"marks"`
}

// SkyMark is one thing to look at: Than is what it is below, "" for a
// thunderstorm.
type SkyMark struct {
	Words string `json:"words"`
	Than  string `json:"than"`
}

// ReportKind is a METAR or a TAF.
type ReportKind string

// The reports.
const (
	KindMETAR ReportKind = "metar"
	KindTAF   ReportKind = "taf"
)

// ReportAsk is a report to ask metars.eu for.
type ReportAsk struct {
	Kind    ReportKind `json:"kind"`
	Station string     `json:"station"`
	URL     string     `json:"url"`
	For     AskedFor   `json:"for"`
}

// AskedFor is what a report is asked for.
type AskedFor string

// What reports are for: those of the last two are in no figure.
const (
	// ForField is also for one of the others that an airfield may come to take.
	ForField  AskedFor = "field"
	ForWay    AskedFor = "way"
	ForNearby AskedFor = "nearby"
)

// WayWeather is the weather on the way: Reports are from the start on.
type WayWeather struct {
	Reports []WayReport `json:"reports"`
}

// WayReport is the METAR of an airport near the way: where that is as in
// MapWorld, and Off NM from the way, NM from the start, where the flight is at
// At, in ms.
type WayReport struct {
	X     float64     `json:"x"`
	Y     float64     `json:"y"`
	NM    int         `json:"nm"`
	Off   int         `json:"off"`
	At    int64       `json:"at"`
	METAR FieldReport `json:"metar"`
	Sky   FieldSky    `json:"sky"`
}

// ReportArg is report's argument.
type ReportArg struct {
	Kind    ReportKind `json:"kind"`
	Station string     `json:"station"`
	Status  int        `json:"status"`
	Got     int64      `json:"got"`
}

// ReportRead is a report read.
type ReportRead struct {
	Kept string `json:"kept"`
}

// FieldReport is a METAR or a TAF of an airfield, or of a station near it.
type FieldReport struct {
	Station string     `json:"station"`
	Name    string     `json:"name"`
	NM      *int       `json:"nm"`
	Counts  bool       `json:"counts"`
	Head    string     `json:"head"`
	Said    string     `json:"said"`
	Sent    []SentPart `json:"sent"`
}

// SentPart is a part of a report as sent.
type SentPart struct {
	Text string `json:"text"`
	Now  bool   `json:"now"`
}

// CountedWind is the wind that counts on a runway: GustKt is nil for not known,
// and Kt where a report has none.
type CountedWind struct {
	From   *int   `json:"from"`
	Kt     int    `json:"kt"`
	GustKt *int   `json:"gustKt"`
	By     string `json:"by"`
}

// WorseWind is what is said of a wind that is worse than another one.
type WorseWind struct {
	Words string `json:"words"`
	Clear bool   `json:"clear"`
}

// FieldAir is the forecast at an airfield.
type FieldAir struct {
	Model string    `json:"model"`
	By    string    `json:"by"`
	Km    float64   `json:"km"`
	Near  bool      `json:"near"`
	Wind  FieldWind `json:"wind"`
}

// FieldWind is the wind at an airfield.
type FieldWind struct {
	From   int  `json:"from"`
	Kt     int  `json:"kt"`
	GustKt *int `json:"gustKt"`
}

// Totals are the figures of a flight.
type Totals struct {
	Minutes   int      `json:"minutes"`
	Trip      float64  `json:"trip"`
	Left      *float64 `json:"left"`
	LeftMin   *int     `json:"leftMin"`
	TakeoffKg *int     `json:"takeoffKg"`
	Cost      *float64 `json:"cost"`
}

// StillAir is what a flight in a wind takes without it.
type StillAir struct {
	Minutes int     `json:"minutes"`
	Trip    float64 `json:"trip"`
}

// PlanPoint is a point, and the leg to it.
type PlanPoint struct {
	ID        string    `json:"id"`
	Coded     bool      `json:"coded"`
	Kind      PointKind `json:"kind"`
	Name      string    `json:"name"`
	Near      string    `json:"near"`
	Nameless  bool      `json:"nameless"`
	Procedure *string   `json:"procedure"`
	Extra     bool      `json:"extra"`
	Leg       *Leg      `json:"leg"`
	FieldFt   *int      `json:"fieldFt"`
	Ft        *int      `json:"ft"`
	Min       *int      `json:"min"`
	Left      *float64  `json:"left"`
	Radio     []Radio   `json:"radio"`
}

// RadioKind is what a frequency of an airfield is for.
type RadioKind string

// What an airfield's frequencies are for.
const (
	RadioATIS        RadioKind = "ATIS"
	RadioWeather     RadioKind = "Weather"
	RadioGround      RadioKind = "Ground"
	RadioTower       RadioKind = "Tower"
	RadioInformation RadioKind = "Information"
	RadioRadio       RadioKind = "Radio"
	RadioCTAF        RadioKind = "CTAF"
	RadioUnicom      RadioKind = "Unicom"
	RadioMulticom    RadioKind = "Multicom"
)

// Radio is what an airfield is called on, or heard.
type Radio struct {
	Kind RadioKind `json:"kind"`
	MHz  []string  `json:"mhz"`
}

// PlanProcedure is a SID or a STAR of SimBrief's whose points a plan has.
type PlanProcedure struct {
	Kind   string `json:"kind"`
	Name   string `json:"name"`
	Ends   string `json:"ends"`
	Runway string `json:"runway"`
}

// Leg is the line from the point before.
type Leg struct {
	NM          float64  `json:"nm"`
	Track       int      `json:"track"`
	LevelFt     int      `json:"levelFt"`
	FlightLevel bool     `json:"flightLevel"`
	LevelAtEnd  bool     `json:"levelAtEnd"`
	HeightFt    int      `json:"heightFt"`
	LeastFt     *int     `json:"leastFt"`
	Minutes     *int     `json:"minutes"`
	Wind        *LegWind `json:"wind"`
	FIS         []LegFIS `json:"fis"`
}

// LegFIS is a station of a flight information service to call on a leg.
type LegFIS struct {
	Name  string   `json:"name"`
	MHz   []string `json:"mhz"`
	After int      `json:"after"`
}

// LegWind is the wind on a leg, on average.
type LegWind struct {
	Tail int `json:"tail"`
	From int `json:"from"`
	Kt   int `json:"kt"`
}

// FuelFrom is whose amount of fuel a flight starts with.
type FuelFrom string

// Where the fuel may be from.
const (
	FuelFromRoute FuelFrom = "route"
	FuelFromUsual FuelFrom = "usual"
	FuelFromFull  FuelFrom = "full"
	// FuelFromPicked is what the pilot picked, see LoadPicks.
	FuelFromPicked FuelFrom = "picked"
)

// Fuel is a flight's fuel. Its units are flightplan's, see
// flightplan.FuelShownLitres.
type Fuel struct {
	Unit         string   `json:"unit"`
	Other        string   `json:"other"`
	OtherPerUnit float64  `json:"otherPerUnit"`
	From         FuelFrom `json:"from"`
	Tanks        float64  `json:"tanks"`
	Unusable     float64  `json:"unusable"`
	Usable       float64  `json:"usable"`
	Taxi         float64  `json:"taxi"`
	Trip         float64  `json:"trip"`
	Climb        float64  `json:"climb"`
	Cruise       float64  `json:"cruise"`
	Descent      float64  `json:"descent"`
	Left         float64  `json:"left"`
	LeftMin      int      `json:"leftMin"`
	Burn         float64  `json:"burn"`
	Empty        *Empty   `json:"empty"`
}

// Empty is where the usable fuel ends.
type Empty struct {
	Min  int     `json:"min"`
	ToGo float64 `json:"toGo"`
}

// Weight is a flight's weights, in kg.
type Weight struct {
	EmptyKg       int    `json:"emptyKg"`
	Loads         []Load `json:"loads"`
	FuelKg        int    `json:"fuelKg"`
	TakeoffKg     int    `json:"takeoffKg"`
	MaxKg         *int   `json:"maxKg"`
	SimBriefMaxKg *int   `json:"simbriefMaxKg"`
	LandingKg     *int   `json:"landingKg"`
}

// Load is people or baggage.
type Load struct {
	Name string `json:"name"`
	Kg   int    `json:"kg"`
}

// The types of a balance, the package balance's.
type (
	// BalanceState is whether a flight stays within its aircraft's envelope.
	BalanceState = balance.State
	// Balance is where a flight is in its aircraft's envelope as fuel burns.
	Balance = balance.Balance
	// MissingWhat is what a balance can't be worked out without.
	MissingWhat = balance.MissingWhat
	// BalanceMissing is something a balance can't be worked out without.
	BalanceMissing = balance.Missing
	// Envelope is an aircraft's weight and balance envelope.
	Envelope = balance.Envelope
	// ArmAndMass is a place in an envelope, in mm and kg: a list in the JSON.
	ArmAndMass = balance.ArmAndMass
	// BalancePoint is a place in an envelope as it is said.
	BalancePoint = balance.Point
	// BalanceLimit is a limit of an envelope.
	BalanceLimit = balance.Limit
	// Breach is a limit a flight is beyond.
	Breach = balance.Breach
	// Margin is how far a flight stays from a limit.
	Margin = balance.Margin
	// AircraftBalance is an aircraft's envelope with the empty aircraft in it.
	AircraftBalance = balance.AircraftBalance
)

// NoteCode is what a note is about.
type NoteCode string

// The notes.
const ( //nolint:dupl // lists of names are alike, not copies
	NoteAircraft   NoteCode = "aircraft"
	NoteWeight     NoteCode = "weight"
	NoteCruise     NoteCode = "cruise"
	NotePower      NoteCode = "power"
	NoteFuel       NoteCode = "fuel"
	NoteProcedures NoteCode = "procedures"
	NoteAlternate  NoteCode = "alternate"
	NoteAge        NoteCode = "age"
	NoteClimb      NoteCode = "climb"
	NoteLevel      NoteCode = "level"
	NoteElevation  NoteCode = "elevation"
	NoteRoutes     NoteCode = "routes"
	NoteRunway     NoteCode = "runway"
	NoteWayBack    NoteCode = "way-back"
	NoteDaylight   NoteCode = "daylight"
	NoteBorder     NoteCode = "border"
	NoteDirect     NoteCode = "direct"
	NoteWeather    NoteCode = "weather"
)

// Note is something to tell, in the app's words.
type Note struct {
	Code  NoteCode `json:"code"`
	Text  string   `json:"text"`
	Check bool     `json:"check"`
}

// TripTotals are the flights of a trip together.
type TripTotals struct {
	Trip    string       `json:"trip"`
	Flights []TripFlight `json:"flights"`
	Minutes *int         `json:"minutes"`
	Taxi    *float64     `json:"taxi"`
	Burned  *float64     `json:"burned"`
	Left    *float64     `json:"left"`
	LeftMin *int         `json:"leftMin"`
	RuleMin int          `json:"ruleMin"`
	Unit    string       `json:"unit"`
	Wind    bool         `json:"wind"`
	Cost    *float64     `json:"cost"`
}

// TripFlight is a flight of a trip.
type TripFlight struct {
	Flight    string        `json:"flight"`
	Picks     Picks         `json:"picks"`
	Minutes   *int          `json:"minutes"`
	Blown     bool          `json:"blown"`
	Taxi      *float64      `json:"taxi"`
	Burned    *float64      `json:"burned"`
	Left      *float64      `json:"left"`
	After     *string       `json:"after"`
	Spare     *float64      `json:"spare"`
	Short     *NeededPart   `json:"short"`
	TakeoffKg *int          `json:"takeoffKg"`
	MaxKg     *int          `json:"maxKg"`
	Balance   *BalanceState `json:"balance"`
	Outside   []Breach      `json:"outside"`
	Room      []Margin      `json:"room"`
}

// SkyDemonFile is a file made for SkyDemon.
type SkyDemonFile struct {
	Name          string `json:"name"`
	Same          bool   `json:"same"`
	WholeAircraft bool   `json:"wholeAircraft"`
	SimulatorOnly bool   `json:"simulatorOnly"`
}

// WayBackArg names a flight with what is picked of it, and when it leaves, in
// ms, nil for no time.
type WayBackArg struct {
	Flight    string `json:"flight"`
	Picks     Picks  `json:"picks"`
	Departure *int64 `json:"departure"`
}

// WayBackFile is the file made of a flight's way back.
type WayBackFile struct {
	Name string `json:"name"`
}

// RouteTextArg is a route as text, as the pilot typed or pasted it.
type RouteTextArg struct {
	Text string `json:"text"`
}

// RouteText is what such a text says.
type RouteText struct {
	Points  []RoutePoint `json:"points"`
	Unknown []string     `json:"unknown"`
	Whole   bool         `json:"whole"`
	NM      float64      `json:"nm"`
}

// SuggestArg is what is before the cursor and behind it, in a route typed.
type SuggestArg struct {
	Before string `json:"before"`
	After  string `json:"after"`
	// Country is the one the browser is in, as in place, "" for not known.
	Country string `json:"country"`
}

// Suggestions are the points that the word at the cursor may become, the
// likeliest first.
type Suggestions struct {
	Found []Suggestion `json:"found"`
}

// Suggestion is one of them, NM from the point before, with what is before the
// cursor once it is taken.
type Suggestion struct {
	Point  RoutePoint `json:"point"`
	Before string     `json:"before"`
}

// PasteArg asks for the route of a text in an aircraft, or, where that is "",
// in the ready-made one of the name.
type PasteArg struct {
	Text     string `json:"text"`
	Aircraft string `json:"aircraft"`
	Ready    string `json:"ready"`
}

// PastedFile is the file made of it, and the files of the ground it lacks.
type PastedFile struct {
	Name    string   `json:"name"`
	Terrain []string `json:"terrain"`
}

// DestinationsArg asks for airfields to fly to from one, in an aircraft or, where
// that is "", in the ready-made one of the name, as PasteArg has it: within
// Minutes each way, leaving at Departure and from there at Back, both in ms, nil for
// no flight back, with the time Now.
type DestinationsArg struct {
	From      string `json:"from"`
	Aircraft  string `json:"aircraft"`
	Ready     string `json:"ready"`
	Departure int64  `json:"departure"`
	Back      *int64 `json:"back"`
	Minutes   int    `json:"minutes"`
	Now       int64  `json:"now"`
}

// DestinationsRequest is what to ask Open-Meteo for to tell them apart, and the
// files of the ground that the ways there lack.
type DestinationsRequest struct {
	Why       *DestinationsWhy `json:"why"`
	FieldsURL *string          `json:"fieldsUrl"`
	WayURL    *string          `json:"wayUrl"`
	Terrain   []string         `json:"terrain"`
}

// DestinationsWhy is why there is nothing to ask for.
type DestinationsWhy string

// Why not.
const (
	// DestinationsFrom is an airfield to leave from that isn't known.
	DestinationsFrom DestinationsWhy = "from"
	// DestinationsAhead is a departure that no forecast reaches.
	DestinationsAhead DestinationsWhy = "ahead"
	// DestinationsCruise is an aircraft without figures of a cruise.
	DestinationsCruise DestinationsWhy = "cruise"
	// DestinationsNone is that no airfield there is long enough.
	DestinationsNone DestinationsWhy = "none"
)

// DestinationsFindArg has the answers to both, one behind the other, with the
// statuses they came with: FieldsSize is how many bytes the first one is.
type DestinationsFindArg struct {
	Search       DestinationsArg `json:"search"`
	FieldsStatus int             `json:"fieldsStatus"`
	FieldsSize   int             `json:"fieldsSize"`
	WayStatus    int             `json:"wayStatus"`
}

// Destinations are the airfields found, the best first, with the weather at the
// departure and all others that were looked at.
type Destinations struct {
	Home DestinationPlace `json:"home"`
	// Back is the same as the first flight back of Found lands, with the marks that
	// are so for all of them, and BackLast when the last one does, in ms: nil
	// without one.
	Back     *DestinationPlace  `json:"back"`
	BackLast *int64             `json:"backLast"`
	Found    []Destination      `json:"found"`
	Others   []DestinationPlace `json:"others"`
	// Wind is whether the ways there are counted in the wind.
	Wind bool `json:"wind"`
	// By are the models the weather at the airfields is by.
	By []string `json:"by"`
}

// Destination is an airfield to fly to.
type Destination struct {
	Place DestinationPlace `json:"place"`
	// Country is its name, "" in that of the departure, and where nobody knows.
	Country string  `json:"country"`
	NM      float64 `json:"nm"`
	Track   int     `json:"track"`
	Minutes int     `json:"minutes"`
	// LengthM is the runway for it in the wind, and LeftM what the landing
	// leaves of it, nil for an aircraft without figures, Wet whether that is as it
	// is wet by then.
	LengthM int  `json:"lengthM"`
	LeftM   *int `json:"leftM"`
	Wet     bool `json:"wet"`
	// Back is the flight back, nil without one.
	Back *DestinationBack `json:"back"`
}

// DestinationBack is the flight back from a destination: Place is that as it leaves,
// with the marks of the way home, too, and those of its landing that Destinations.Back
// doesn't have.
type DestinationBack struct {
	Place   DestinationPlace `json:"place"`
	Minutes int              `json:"minutes"`
}

// DestinationPlace is an airfield with its weather as the flight is there.
type DestinationPlace struct {
	Airfield Airfield `json:"airfield"`
	Lat      float64  `json:"lat"`
	Lon      float64  `json:"lon"`
	// At is when that is, in ms.
	At      int64               `json:"at"`
	Weather *DestinationWeather `json:"weather"`
	Marks   []Mark              `json:"marks"`
}

// DestinationWeather is the weather there by the model that counts, each nil for
// not known.
type DestinationWeather struct {
	Sky   DestinationSky `json:"sky"`
	TempC *int           `json:"tempC"`
	Wind  FieldWind      `json:"wind"`
}

// DestinationSky is what the sky looks like, "" for not known.
type DestinationSky string

// The skies.
const (
	SkyClear  DestinationSky = "clear"
	SkyPart   DestinationSky = "part"
	SkyCloudy DestinationSky = "cloudy"
	SkyFog    DestinationSky = "fog"
	SkyRain   DestinationSky = "rain"
	SkySnow   DestinationSky = "snow"
	SkyStorm  DestinationSky = "storm"
)

// RerouteArg is a flight as picked whose route goes by other points, none for
// its own.
type RerouteArg struct {
	Flight string       `json:"flight"`
	Picks  Picks        `json:"picks"`
	Points []RoutePoint `json:"points"`
}

// RoutePoint is a point of a route to change, with the altitude of the leg to
// it, as flightplan.Point has that.
type RoutePoint struct {
	// Own is which of the route's points it is, nil for one put in.
	Own         *int      `json:"own"`
	Lat         float64   `json:"lat"`
	Lon         float64   `json:"lon"`
	Kind        PointKind `json:"kind"`
	ID          string    `json:"id"`
	Coded       bool      `json:"coded"`
	Name        string    `json:"name"`
	LevelFt     int       `json:"levelFt"`
	FlightLevel bool      `json:"flightLevel"`
	LevelAtEnd  bool      `json:"levelAtEnd"`
	NM          float64   `json:"nm"`
}

// Sketch is a route by its points, with what it takes in still air: Minutes and
// Trip are nil for a flight not known.
type Sketch struct {
	Points  []RoutePoint `json:"points"`
	NM      float64      `json:"nm"`
	Minutes *int         `json:"minutes"`
	Trip    *float64     `json:"trip"`
	Same    bool         `json:"same"`
}

// RerouteFile is the file made of a changed route.
type RerouteFile struct {
	Name string `json:"name"`
}

// FindPointsArg is what the pilot typed for a point to put into Points.
type FindPointsArg struct {
	Text   string       `json:"text"`
	Points []RoutePoint `json:"points"`
}

// FoundPoints are the points that may be it, the likeliest first.
type FoundPoints struct {
	Found []FoundPoint `json:"found"`
}

// FoundPoint is one of them: put in before the At-th of the points it makes the
// route longer by MoreNM, which is the least. Here is whether that has it there
// already.
type FoundPoint struct {
	Point  RoutePoint `json:"point"`
	At     int        `json:"at"`
	MoreNM float64    `json:"moreNm"`
	Here   bool       `json:"here"`
}

// PointAtArg is a position on a map, and how far from it a point may be.
type PointAtArg struct {
	Lat float64 `json:"lat"`
	Lon float64 `json:"lon"`
	NM  float64 `json:"nm"`
}

// LeftOut is what SimBrief's page can't be told.
type LeftOut string

// What may be left out.
const (
	LeftPower     LeftOut = "power"
	LeftWeights   LeftOut = "weights"
	LeftAircraft  LeftOut = "aircraft"
	LeftAlternate LeftOut = "alternate"
	LeftAirfields LeftOut = "airfields"
)

// SimBriefLink is SimBrief's dispatch page, filled in.
type SimBriefLink struct {
	URL       string    `json:"url"`
	Left      []LeftOut `json:"left"`
	Level     string    `json:"level"`
	Steps     bool      `json:"steps"`
	Departure *int64    `json:"departure"`
	Planned   bool      `json:"planned"`
}

// FlightPlan is a flight as an ICAO flight plan, and VATSIM's form filled in
// with it.
type FlightPlan struct {
	VATSIM           *string  `json:"vatsim"`
	WithoutAlternate bool     `json:"withoutAlternate"`
	Message          string   `json:"message"`
	Missing          []string `json:"missing"`
	Departure        int64    `json:"departure"`
	EnduranceMin     *int     `json:"enduranceMin"`
	Aboard           *int     `json:"aboard"`
}

// ChartsRoute is a flight's route for Navigraph Charts.
type ChartsRoute struct {
	URL   string `json:"url"`
	App   string `json:"app"`
	Coded bool   `json:"coded"`
}

// ShortRoute is a flight's route alone as a text that routeText reads, "" where
// none says it.
type ShortRoute struct {
	Text string `json:"text"`
}

// SentFlight is a flight, or a trip, to send as a link.
type SentFlight struct {
	Flights       int      `json:"flights"`
	Aboard        []Load   `json:"aboard"`
	Registrations []string `json:"registrations"`
	WholeAircraft bool     `json:"wholeAircraft"`
}

// The units of a Value besides those of fuel, see
// flightplan.FuelShownLitres, which have PerHour after them for a burn, and
// PerNM before them for how far the aircraft gets with one.
const (
	UnitText    = ""
	UnitKt      = "kt"
	UnitKg      = "kg"
	UnitFt      = "ft"
	UnitNM      = "NM"
	UnitMinutes = "min"
	PerHour     = "/h"
	// PerNM is before one of fuel for how far that goes.
	PerNM = UnitNM + "/"
)

// Value is a value to show, a number with its unit or a text.
type Value struct {
	Number *float64 `json:"number"`
	Unit   string   `json:"unit"`
	Text   string   `json:"text"`
}

// SimBriefRequest is what to ask SimBrief for.
type SimBriefRequest struct {
	URL  string `json:"url"`
	User string `json:"user"`
}

// WindsRequest is what to ask Open-Meteo for.
type WindsRequest struct {
	Departures map[string]int64 `json:"departures"`
	URL        *string          `json:"url"`
	FieldsURL  *string          `json:"fieldsUrl"`
	Why        *WindsWhy        `json:"why"`
	Places     int              `json:"places"`
	Have       *string          `json:"have"`
	Lacks      bool             `json:"lacks"`
}

// WindsWhy is why there is nothing to ask Open-Meteo for.
type WindsWhy string

// Why not.
const (
	WindsAhead WindsWhy = "ahead"
	WindsFar   WindsWhy = "far"
)

// Winds are a forecast read.
type Winds struct {
	ID     string `json:"id"`
	Got    int64  `json:"got"`
	Places int    `json:"places"`
}

// AirportsRead is what the file of airports has.
type AirportsRead struct {
	Count int `json:"count"`
}

// BesideSimBrief is AircraftPageArg.Beside of SimBrief's plan.
const BesideSimBrief = "simbrief"

// AircraftPage is an aircraft in SkyDemon, alone, beside SimBrief's, or
// beside another one.
type AircraftPage struct {
	SkyDemon    *Aircraft         `json:"skydemon"`
	SimBrief    *SimBriefAircraft `json:"simbrief"`
	Beside      string            `json:"beside"`
	Rows        []AircraftRow     `json:"rows"`
	Copy        []CopyValue       `json:"copy"`
	Balance     *AircraftBalance  `json:"balance"`
	Performance *Performance      `json:"performance"`
	Tanks       *AircraftTanks    `json:"tanks"`
	Weights     *AircraftWeights  `json:"weights"`
	Rate        *Rate             `json:"rate"`
	// Known and CrossLimitKt are as in Plan.
	Known        *distances.Known `json:"known"`
	CrossLimitKt int              `json:"crossLimitKt"`
	Pair         *AircraftPair    `json:"pair"`
}

// Whose is whose an altitude or a power is, "" for nobody's.
type Whose string

// Whose it may be: as the flight's route has it, as the pilot picked it on
// Plan, now or last for the aircraft, or of a SimBrief plan.
const (
	WhoseNobodys  Whose = ""
	WhoseFlight   Whose = "flight"
	WhosePick     Whose = "pick"
	WhoseLast     Whose = "last"
	WhoseSimBrief Whose = "simbrief"
)

// Lack is what SkyDemon has no value for, and the figures are without.
type Lack string

// What may be missing.
const (
	LackClimb       Lack = "climb"
	LackDescent     Lack = "descent"
	LackTaxiFuel    Lack = "taxi-fuel"
	LackCeiling     Lack = "ceiling"
	LackCeilingRate Lack = "ceiling-rate"
)

// Performance is what an aircraft does at an altitude.
type Performance struct {
	LevelFt      int             `json:"levelFt"`
	PlannedFt    *int            `json:"plannedFt"`
	LevelOf      Whose           `json:"levelOf"`
	LowerFt      *int            `json:"lowerFt"`
	HigherFt     *int            `json:"higherFt"`
	LevelsFt     []int           `json:"levelsFt"`
	Unit         string          `json:"unit"`
	Powers       []PowerFigures  `json:"powers"`
	Near         []string        `json:"near"`
	PlannedPower *string         `json:"plannedPower"`
	PowerOf      Whose           `json:"powerOf"`
	Gaps         []PowerGap      `json:"gaps"`
	Lacks        []Lack          `json:"lacks"`
	Climb        *ClimbFigures   `json:"climb"`
	Descent      *DescentFigures `json:"descent"`
	CeilingFt    *int            `json:"ceilingFt"`
	Fastest      *Fastest        `json:"fastest"`
	GlideKt      *int            `json:"glideKt"`
	GlideRatio   *float64        `json:"glideRatio"`
}

// PowerFigures are a power in level cruise at an altitude.
type PowerFigures struct {
	Name        string     `json:"name"`
	Kt          int        `json:"kt"`
	IndicatedKt *int       `json:"indicatedKt"`
	Burn        float64    `json:"burn"`
	PerUnit     float64    `json:"perUnit"`
	Hundred     Hundred    `json:"hundred"`
	Full        *FullTanks `json:"full"`
	FromFt      *int       `json:"fromFt"`
	TopFt       *int       `json:"topFt"`
}

// PowerWithout is what SkyDemon has no value of for a power.
type PowerWithout string

// What a power may be without.
const (
	WithoutAirspeed PowerWithout = "airspeed"
	WithoutBurn     PowerWithout = "burn"
	WithoutBoth     PowerWithout = "both"
)

// PowerGap is a power SkyDemon has too little of to plan with.
type PowerGap struct {
	Name    string       `json:"name"`
	Without PowerWithout `json:"without"`
	LevelFt *int         `json:"levelFt"`
}

// Hundred is what 100 NM take.
type Hundred struct {
	Min  int     `json:"min"`
	Fuel float64 `json:"fuel"`
}

// FullTanks are how long and how far an aircraft flies on full tanks.
type FullTanks struct {
	Min int `json:"min"`
	NM  int `json:"nm"`
}

// ClimbFigures are a climb from sea level.
type ClimbFigures struct {
	Min          int     `json:"min"`
	Fuel         float64 `json:"fuel"`
	NM           int     `json:"nm"`
	RateSeaLevel int     `json:"rateSeaLevel"`
	RateCeiling  *int    `json:"rateCeiling"`
	IndicatedKt  int     `json:"indicatedKt"`
	BurnSeaLevel float64 `json:"burnSeaLevel"`
	BurnCeiling  float64 `json:"burnCeiling"`
}

// DescentFigures are a descent to sea level.
type DescentFigures struct {
	Min         int     `json:"min"`
	Fuel        float64 `json:"fuel"`
	NM          int     `json:"nm"`
	Rate        int     `json:"rate"`
	IndicatedKt int     `json:"indicatedKt"`
	Burn        float64 `json:"burn"`
}

// Fastest is the highest true airspeed of an aircraft in cruise.
type Fastest struct {
	Kt      int    `json:"kt"`
	Power   string `json:"power"`
	LevelFt int    `json:"levelFt"`
}

// AircraftTanks are what an aircraft's fuel is set to in SkyDemon.
type AircraftTanks struct {
	Usable             []Value `json:"usable"`
	Capacity           []Value `json:"capacity"`
	Unusable           []Value `json:"unusable"`
	Taxi               []Value `json:"taxi"`
	Landing            []Value `json:"landing"`
	HoldingMin         int     `json:"holdingMin"`
	FinalMin           int     `json:"finalMin"`
	ContingencyPercent float64 `json:"contingencyPercent"`
}

// AircraftWeights are an aircraft's weights, in kg, and its arms, in mm.
type AircraftWeights struct {
	Empty    *int  `json:"empty"`
	Maximum  *int  `json:"maximum"`
	Payload  *int  `json:"payload"`
	SeatArms []int `json:"seatArms"`
	TankArms []int `json:"tankArms"`
}

// AircraftPair is an aircraft beside another one, at one altitude.
type AircraftPair struct {
	Second       Aircraft       `json:"second"`
	SecondLacks  []Lack         `json:"secondLacks"`
	SecondUnit   string         `json:"secondUnit"`
	SecondPowers []PowerFigures `json:"secondPowers"`
	SecondGaps   []PowerGap     `json:"secondGaps"`
	Power        *string        `json:"power"`
	SecondPower  *string        `json:"secondPower"`
	LowerPower   *string        `json:"lowerPower"`
	HigherPower  *string        `json:"higherPower"`
	Above        []PairAbove    `json:"above"`
	ReachableFt  *int           `json:"reachableFt"`
	Rows         []PairRow      `json:"rows"`
}

// PairOf is one of the two aircraft of a pair.
type PairOf string

// The two of a pair.
const (
	PairFirst  PairOf = "first"
	PairSecond PairOf = "second"
)

// PairAbove is an aircraft of a pair that doesn't climb to the altitude.
type PairAbove struct {
	Of     PairOf `json:"of"`
	MostFt int    `json:"mostFt"`
}

// PairWhat is what a row of a pair is of.
type PairWhat string

// The rows of a pair, in their order.
const (
	PairAirspeed      PairWhat = "airspeed"
	PairBurn          PairWhat = "burn"
	PairHundred       PairWhat = "hundred"
	PairFull          PairWhat = "full"
	PairClimb         PairWhat = "climb"
	PairDescent       PairWhat = "descent"
	PairCeiling       PairWhat = "ceiling"
	PairUsableFuel    PairWhat = "usable-fuel"
	PairPayload       PairWhat = "payload"
	PairEmptyWeight   PairWhat = "empty-weight"
	PairMaximumWeight PairWhat = "maximum-weight"
)

// PairRow is a value of both aircraft of a pair.
type PairRow struct {
	What        PairWhat   `json:"what"`
	First       PairSide   `json:"first"`
	Second      PairSide   `json:"second"`
	Differences []*float64 `json:"differences"`
}

// PairWhy is why an aircraft of a pair has no value.
type PairWhy string

// Why there may be no value.
const (
	PairThere       PairWhy = ""
	PairNotFilledIn PairWhy = "not-filled-in"
	PairTooHigh     PairWhy = "above-ceiling"
	PairNotKnown    PairWhy = "not-known"
	PairNotEnough   PairWhy = "not-enough"
)

// PairSide is what a row of a pair has of one of them.
type PairSide struct {
	Values []Value `json:"values"`
	Why    PairWhy `json:"why"`
}

// SimBriefAircraft is the airframe of a SimBrief plan.
type SimBriefAircraft struct {
	Type         string `json:"type"`
	Registration string `json:"registration"`
	File         string `json:"file"`
}

// AircraftWhat is what a row of the aircraft's page is of.
type AircraftWhat string

// The rows, and what a copied value or a starter's is of.
const ( //nolint:dupl // lists of names are alike, not copies
	WhatType          AircraftWhat = "type"
	WhatRegistration  AircraftWhat = "registration"
	WhatName          AircraftWhat = "name"
	WhatEmptyWeight   AircraftWhat = "empty-weight"
	WhatMaximumWeight AircraftWhat = "maximum-weight"
	WhatUsableFuel    AircraftWhat = "usable-fuel"
	WhatTaxiFuel      AircraftWhat = "taxi-fuel"
	WhatMaximumFuel   AircraftWhat = "maximum-fuel"
	WhatCruise        AircraftWhat = "cruise"
	WhatBurn          AircraftWhat = "burn"
	WhatEquipment     AircraftWhat = "equipment"
	WhatClimb         AircraftWhat = "climb"
	WhatDescent       AircraftWhat = "descent"
	WhatCeiling       AircraftWhat = "ceiling"
	WhatSeatArms      AircraftWhat = "seat-arms"
	WhatTankArms      AircraftWhat = "tank-arms"
	WhatLimits        AircraftWhat = "limits"
	WhatFuelType      AircraftWhat = "fuel-type"
)

// RowState is how the two columns of a row compare.
type RowState string

// The states of a row.
const (
	RowDifferent RowState = "different"
	RowSame      RowState = "same"
	RowAbout     RowState = "about"
	RowUnknown   RowState = "unknown"
)

// AircraftRow is a value in both columns.
type AircraftRow struct {
	What       AircraftWhat `json:"what"`
	LevelFt    *int         `json:"levelFt"`
	SkyDemon   []Value      `json:"skydemon"`
	SimBrief   []Value      `json:"simbrief"`
	State      RowState     `json:"state"`
	Difference *float64     `json:"difference"`
	Note       string       `json:"note"`
}

// CopyValue is a value to copy into SimBrief.
type CopyValue struct {
	What AircraftWhat `json:"what"`
	Text string       `json:"text"`
	Unit string       `json:"unit"`
}

// Starter is an aircraft made of a SimBrief plan.
type Starter struct {
	Name   string         `json:"name"`
	Filled []StarterValue `json:"filled"`
	Empty  []AircraftWhat `json:"empty"`
}

// StarterValue is a value of a Starter.
type StarterValue struct {
	What  AircraftWhat `json:"what"`
	Value Value        `json:"value"`
}

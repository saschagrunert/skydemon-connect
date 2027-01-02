// Package distances works out what an aircraft needs to take off and to
// land, over 50 ft, on the runways of an airfield, by its handbook's
// tables, by its handbook's two basic figures, or by the pilot's own two:
// see docs/distances.md for the rules.
//
// It is the one place that does: the planner's page and the EFB app send
// what they know of the aircraft, the airfield and its air, and draw the
// Sums that come back, with their words, verdicts and the runway picked.
// So it has no network, no files but its own tables, and nothing of its
// callers.
//
// What it doesn't know it counts to the long side, or gives no figure for:
// a distance that is too short is the worst it can tell. Below, cooler and
// lighter than a table's first row counts as that row, above its last one
// there is no figure. What it had to assume, and why there is no figure, is
// in the Sums.
//
// tables.go has the tables and finds an aircraft's, sum.go the sum, runway.go
// the runway to take, sums.go puts these together, and words.go has their
// words. tables/ has a file for each aircraft, a line for each of its
// handbook's.
package distances

import "strings"

// Op is what is done on a runway.
type Op string

// The operations.
const (
	Takeoff Op = "takeoff"
	Landing Op = "landing"
)

// Valid reports whether o is one of the operations.
func (o Op) Valid() bool { return o == Takeoff || o == Landing }

// State is what lies on a runway.
type State string

// The states.
const (
	Dry State = "dry"
	Wet State = "wet"
	// Water is standing water, or slush.
	Water   State = "water"
	WetSnow State = "wetsnow"
	DrySnow State = "drysnow"
)

// Valid reports whether s is one of the states.
func (s State) Valid() bool {
	switch s {
	case Dry, Wet, Water, WetSnow, DrySnow:
		return true
	}

	return false
}

// Surface is what a runway is made of.
type Surface string

// The surfaces, Paved for one that is, but not known with what.
const (
	Asphalt  Surface = "asphalt"
	Concrete Surface = "concrete"
	Paved    Surface = "paved"
	Grass    Surface = "grass"
	Gravel   Surface = "gravel"
	Earth    Surface = "earth"
	Sand     Surface = "sand"
	Snow     Surface = "snow"
	Ice      Surface = "ice"
	// Unknown is a surface that isn't known.
	Unknown Surface = ""
)

// Verdict is how what is needed compares with what is there.
type Verdict string

// The verdicts: enough also for what is advised, enough for less than that,
// not enough, and no figure.
const (
	OK    Verdict = "ok"
	Tight Verdict = "tight"
	Short Verdict = "short"
	None  Verdict = "none"
)

// Why is why a runway is the one taken.
type Why string

// The reasons, in the order they count: the pilot picked it, or typed it in,
// the approach loaded or SimBrief has it, the wind favours it, it is longer
// than each other one, or none has more from ahead of a wind that is too
// little to favour one. NoneOfThem is also for one end as good as another.
const (
	Picked     Why = "picked"
	Typed      Why = "own"
	Planned    Why = "planned"
	ByWind     Why = "wind"
	Longest    Why = "longest"
	FromAhead  Why = "ahead"
	NoneOfThem Why = ""
)

// Aircraft is what a table is found by.
type Aircraft struct {
	// Type is its ICAO type, as simbrief.TypeOf gives it, and Name the one it
	// has in SkyDemon.
	Type, Name string
	// MaxKg is its maximum mass, 0 for not known.
	MaxKg float64
	// FuelKgPerL is its fuel's density, 0 for not known.
	FuelKgPerL float64
}

// The least and the most of the pilot's own figures, in metres.
const (
	ownMinM = 50
	ownMaxM = 5000
)

// Own are the pilot's own figures over 50 ft in metres, 0 for the
// handbook's.
type Own struct {
	TakeoffM int `json:"takeoffM"`
	LandingM int `json:"landingM"`
}

// Valid reports whether each is 0, or a distance an aircraft may need.
func (o Own) Valid() bool { return ownValid(o.TakeoffM) && ownValid(o.LandingM) }

func ownValid(m int) bool { return m == 0 || m >= ownMinM && m <= ownMaxM }

// OwnOf is Own of an aircraft, as the browser and the app keep it.
type OwnOf struct {
	Name         string `json:"name"`
	Registration string `json:"registration"`
	TakeoffM     int    `json:"takeoffM"`
	LandingM     int    `json:"landingM"`
}

// Is reports whether o is of the aircraft of the name and registration, the
// latter in any case. One without both is no one's.
func (o OwnOf) Is(name, registration string) bool {
	return (name != "" || registration != "") &&
		o.Name == name && strings.EqualFold(o.Registration, registration)
}

// Wind is a wind by where it is from, true, and its speed.
type Wind struct {
	Deg int `json:"deg"`
	Kt  int `json:"kt"`
}

// End is a runway in one direction.
type End struct {
	// Name is its number, e.g. "08L", "yours" for an own one without.
	Name string `json:"name"`
	// Course is true, nil for not known.
	Course *float64 `json:"course"`
	// LengthM is all of the runway, and ThresholdM how far its threshold is
	// displaced at this end.
	LengthM    float64 `json:"lengthM"`
	ThresholdM float64 `json:"thresholdM"`
	// TakeoffM and LandingM are how much of it is declared for either, 0 for not
	// known: the planner's page knows some.
	TakeoffM float64 `json:"-"`
	LandingM float64 `json:"-"`
	Surface  Surface `json:"surface"`
	// UpPercent is how much it rises in this direction, nil for not known.
	UpPercent *float64 `json:"upPercent"`
	// Own is one the pilot typed in.
	Own bool `json:"own"`
	// Wind counts here in place of Field.Wind, nil for that one: the planner's
	// page counts the worst of several on each runway.
	Wind *Wind `json:"-"`
}

// Field is an airfield for one takeoff or landing. nil is not known.
type Field struct {
	Op Op `json:"op"`
	// Kg is the aircraft's mass, 0 for not known.
	Kg          float64  `json:"kg"`
	ElevationFt *float64 `json:"elevationFt"`
	QNH         *float64 `json:"qnh"`
	TempC       *float64 `json:"tempC"`
	Wind        *Wind    `json:"wind"`
	State       State    `json:"state"`
	Ends        []End    `json:"ends"`
	// Pick is the pilot's, and Planned the loaded approach's, else
	// SimBrief's, by End.Name.
	Pick    string `json:"pick"`
	Planned string `json:"planned"`
	// LessM is how much of the runway the pilot leaves out.
	LessM int `json:"lessM"`
}

// Step is a line of the sum.
type Step struct {
	Text string `json:"text"`
	M    int    `json:"m"`
	// Total is that M is the distance so far, else it is what is added or
	// taken off.
	Total bool `json:"total"`
}

// EndSums is what is needed on a runway in one direction, and what is there.
type EndSums struct {
	Name    string  `json:"name"`
	Own     bool    `json:"own"`
	Surface Surface `json:"surface"`
	// Course is End.Course, which the simulator's app has no use for.
	Course *float64 `json:"-"`
	// About is what was counted of it, e.g. "asphalt, wet, 0.3 % up", and
	// Ground, "asphalt, wet", and Slope, "0.3 % up", its parts: Slope is ""
	// for not known, which About says.
	About      string `json:"about"`
	Ground     string `json:"ground"`
	Slope      string `json:"slope"`
	LengthM    int    `json:"lengthM"`
	ThresholdM int    `json:"thresholdM"`
	// AvailableM is down to 10 m.
	AvailableM int `json:"availableM"`
	// HeadKt is the headwind as it blows, below 0 from behind, and CrossKt
	// the crosswind, above 0 from the right. nil is not known.
	HeadKt  *int `json:"headKt"`
	CrossKt *int `json:"crossKt"`
	// NeedM is what is needed over 50 ft, up to 10 m, 0 without a figure,
	// RollM the part of it on the ground, 0 for not known.
	NeedM int `json:"needM"`
	// CoolM is what is needed on a cooler day, 0 where that isn't less, and
	// where the temperature is known. All else is by NeedM, a hot day's.
	CoolM    int `json:"coolM"`
	RollM    int `json:"rollM"`
	AdvisedM int `json:"advisedM"`
	// LeftM is AvailableM less NeedM, below 0 for too short.
	LeftM   int     `json:"leftM"`
	Verdict Verdict `json:"verdict"`
	// Reason is why there is no figure.
	Reason string `json:"reason"`
	// Steps are how NeedM comes about, of the first of the ends only.
	Steps []Step `json:"steps"`
}

// Sums are the answer for a Field.
type Sums struct {
	// Why is why the first of the ends is the one taken.
	Why Why `json:"why"`
	// Ends has the one taken first, the others as they were given.
	Ends []EndSums `json:"ends"`
	// Assumed is what wasn't known.
	Assumed []string `json:"assumed"`
	// By is whose figures these are, and Source where they are from.
	By     string `json:"by"`
	Source string `json:"source"`
	// Reason is why there is nothing: no runway, or no figures for the
	// aircraft.
	Reason string `json:"reason"`
}

// Known is what the form for the pilot's own figures starts from.
type Known struct {
	// By is whose Book is, "" for no one's.
	By    string `json:"by"`
	MaxKg int    `json:"maxKg"`
	// Book is what the handbook has at MaxKg, sea level and 15 °C, without
	// wind, paved, dry and level, up to 10 m, 0 for none.
	Book Own `json:"book"`
	Own  Own `json:"own"`
}

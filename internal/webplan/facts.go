package webplan

import (
	"slices"
	"strconv"
	"strings"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/distances"
	"github.com/saschagrunert/skydemon-connect/internal/flightplan"
)

// The facts of an airfield in the file of airports are words with a space between
// them, each a letter and, of some, what follows it: "P" where one has to ask
// before coming, "S" for parachutes, "W" for winches, "F" and the numbers of
// fuelsSold for the fuel it has, and "L" where a runway is known to have lights.
// Behind the others is the name of a runway's end: "R" is one whose circuit is on
// the right, and of "T" and "N" a colon follows and how many metres of it are
// declared for a takeoff and for a landing, where these are less than it has,
// e.g. "F16 P R08 T08:610".
const (
	factPPR     = "P"
	factSkydive = "S"
	factWinch   = "W"
	factFuel    = "F"
	factLit     = "L"
	factRight   = "R"
	factTakeoff = "T"
	factLanding = "N"
	factNameEnd = ":"
)

// aipPage is where DFS has a page of the AIP VFR, which goes on to that of the
// day: the file of airports has what stands between both.
const (
	aipPage    = "https://aip.dfs.de/BasicVFR/pages/"
	aipPageEnd = ".html"
)

// facts are those of an airfield as read.
type facts struct {
	PPR, Skydive, Winch, Lit bool
	Fuel                     string
	// Right are the names of the runways' ends whose circuit is there.
	Right []string
	// Takeoff and Landing are in metres by the name of a runway's end.
	Takeoff, Landing map[string]float64
}

// factsOf reads an airfield's facts. What it doesn't know it leaves out, as a
// newer file may have more.
func factsOf(text string) facts {
	out := facts{Takeoff: map[string]float64{}, Landing: map[string]float64{}}
	alone := map[string]*bool{
		factPPR: &out.PPR, factSkydive: &out.Skydive, factWinch: &out.Winch,
		factLit: &out.Lit,
	}

	for word := range strings.FieldsSeq(text) {
		if one := alone[word]; one != nil {
			*one = true
		}

		letter, rest := word[:1], word[1:]
		name, value, _ := strings.Cut(rest, factNameEnd)

		switch letter {
		case factFuel:
			out.Fuel = rest
		case factRight:
			out.Right = append(out.Right, rest)
		case factTakeoff:
			out.Takeoff[name], _ = strconv.ParseFloat(value, degreesBits)
		case factLanding:
			out.Landing[name], _ = strconv.ParseFloat(value, degreesBits)
		}
	}

	return out
}

// soldFuel is a fuel that airfields have: the number it has in openAIP and here,
// its name, and which aircraft burn it.
type soldFuel struct {
	Number, Name string
	For          []flightplan.FuelKind
}

// fuelsSold are those, in the order they are told. Engines for avgas don't get
// mogas here, as only some may burn it, while those for mogas take avgas, and
// diesels jet fuel, but no jet car diesel.
func fuelsSold() []soldFuel {
	avgas, mogas := flightplan.FuelAvgas, flightplan.FuelMogas
	diesel, jet := flightplan.FuelDiesel, flightplan.FuelJet

	return []soldFuel{
		{"1", "Avgas", []flightplan.FuelKind{avgas, mogas}},
		{"6", "UL91", []flightplan.FuelKind{mogas}},
		{"0", "Super Plus", []flightplan.FuelKind{mogas}},
		{"2", "Jet A", []flightplan.FuelKind{jet, diesel}},
		{"3", "Jet A-1", []flightplan.FuelKind{jet, diesel}},
		{"4", "Jet B", []flightplan.FuelKind{jet}},
		{"5", "Diesel", []flightplan.FuelKind{diesel}},
	}
}

// fuelOf is the fuel of an airfield for an aircraft that burns a kind of it, nil
// where nobody knows what it has.
func (f *facts) fuelOf(burns flightplan.FuelKind) *FieldFuel {
	out := &FieldFuel{For: "", All: nil}

	for _, one := range fuelsSold() {
		if !strings.Contains(f.Fuel, one.Number) {
			continue
		}

		out.All = append(out.All, one.Name)
		if out.For == "" && slices.Contains(one.For, burns) {
			out.For = one.Name
		}
	}

	if out.All == nil {
		return nil
	}

	return out
}

// factsAt are the facts of a field for a flight of an aircraft, nil for one not
// known, that is there at a time, nil for not known, as the page has them: nil
// for none.
func (f *Airfield) factsAt(plane *craft, when *time.Time, now time.Time) *FieldFacts {
	if f.Known == nil {
		return nil
	}

	known, here := f.Known, factsOf(f.Known.Facts)
	hours := timesheetsOf(known.Hours).told(when, now, known.Lat, known.Lon)

	out := &FieldFacts{
		Page: "", Hours: hours, PPR: here.PPR && hours == nil, Skydive: here.Skydive,
		Winch: here.Winch, Fuel: nil, Burns: "", Right: here.Right, Lit: here.Lit,
		Unlit: false,
	}

	if known.Page != "" {
		out.Page = aipPage + known.Page + aipPageEnd
	}

	if plane != nil {
		out.Burns = plane.Plane.Fuel
	}

	out.Fuel = here.fuelOf(out.Burns)
	out.Unlit = !here.Lit && f.Runways != "" && when != nil &&
		!isLight(known.Lat, known.Lon, *when)

	if out.isNothing() {
		return nil
	}

	return out
}

// isNothing reports whether f tells nothing. That there are lights is nothing to
// open a sheet for.
func (f *FieldFacts) isNothing() bool {
	return f.Page == "" && f.Hours == nil && f.Fuel == nil && len(f.Right) == 0 &&
		!f.PPR && !f.Skydive && !f.Winch && !f.Unlit
}

// withDeclared gives the ends of a field's runways what is declared of them.
func (f *Airfield) withDeclared(ends []distances.End) {
	if f.Known == nil {
		return
	}

	here := factsOf(f.Known.Facts)

	for i := range ends {
		ends[i].TakeoffM, ends[i].LandingM = here.Takeoff[ends[i].Name], here.Landing[ends[i].Name]
	}
}

// atFields are when s is at the ends of its route and at its alternate: by its
// wind, and in still air by its route's own time, unlike fieldTimes, each nil for
// not known. A field's hours are told by it, for which that will do.
func (s *sums) atFields() fieldTimes {
	if s.Pick.Air != nil {
		return s.fieldTimes()
	}

	off, ok := s.leaves()
	if !ok {
		return fieldTimes{}
	}

	out := fieldTimes{From: &off}

	if s.Flown != nil {
		out.To = new(off.Add(time.Duration(minutes(s.Flown.end())) * time.Minute))
		if took := s.onwardMin(); took > 0 && s.Pick.Route.diversion() != nil {
			out.Alternate = new(out.To.Add(time.Duration(whole(took)) * time.Minute))
		}
	}

	return out
}

// zulu is a time of a day in UTC as it is told.
func zulu(at time.Time) string { return at.UTC().Format(clockLayout) }

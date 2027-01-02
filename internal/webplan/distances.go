package webplan

import (
	"cmp"
	"encoding/json/jsontext"
	"encoding/json/v2"
	"fmt"
	"math"
	"slices"
	"strings"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/distances"
	"github.com/saschagrunert/skydemon-connect/internal/flightplan"
	"github.com/saschagrunert/skydemon-connect/internal/position"
	"github.com/saschagrunert/skydemon-connect/internal/prose"
	"github.com/saschagrunert/skydemon-connect/internal/simbrief"
)

// The takeoff and the landing of a flight as picked: internal/distances works
// them out, of what is known here of its airfields, its weights and its air.

const (
	// yours is the one end of the pilot's own runway without a number.
	yours = "yours"
	// The least and the most length of an own runway, in metres.
	myMinM = 50
	myMaxM = 5000
	// The most of an own limit for the crosswind, in kt.
	mostLimitKt = 99
	// heavierText is said of a weight without refuelling, as the flight's own
	// file has less fuel.
	heavierText = "heavier without refuelling, %s kg at takeoff counted"
)

// takeMine answers mine.
func (p *Planner) takeMine(mine Mine) (None, error) { //nolint:gocritic // as all calls take theirs
	mine.clean()
	p.mine = mine

	return None{}, nil
}

// clean leaves out what isn't valid, as one kept by another version of the page
// mustn't stop it.
func (m *Mine) clean() {
	m.Distances = slices.DeleteFunc(m.Distances, func(o OwnOf) bool { return !o.valid() })

	valid := make([]MyRunway, 0, len(m.Runways))

	for _, one := range m.Runways {
		number, side, ok := runwayNumber(strings.ToUpper(one.Name))

		switch {
		case one.Name == "":
		case ok:
			one.Name = runwayName(number, side)
		default:
			continue
		}

		if one.Code != "" && one.LengthM >= myMinM && one.LengthM <= myMaxM &&
			slices.Contains([]distances.Surface{
				distances.Paved, distances.Grass, distances.Unknown, distances.Snow,
			}, one.Surface) {
			valid = append(valid, one)
		}
	}

	m.Runways = valid
	m.Rates = slices.DeleteFunc(m.Rates, func(r MyRate) bool { return !r.valid() })
	m.Prices = slices.DeleteFunc(m.Prices, func(f FuelPrice) bool { return !f.valid() })
	m.Powers = slices.DeleteFunc(m.Powers, func(o MyPower) bool { return !o.valid() })
	m.Minima = slices.DeleteFunc(m.Minima, func(o Minima) bool { return !o.valid() })
}

// UnmarshalJSON reads m, but for the entries that aren't of their type, for
// the same reason as clean.
func (m *Mine) UnmarshalJSON(data []byte) error {
	var all struct {
		Distances []jsontext.Value `json:"distances"`
		Runways   []jsontext.Value `json:"runways"`
		Rates     []jsontext.Value `json:"rates"`
		Prices    []jsontext.Value `json:"prices"`
		Powers    []jsontext.Value `json:"powers"`
		Minima    []jsontext.Value `json:"minima"`
	}

	err := json.Unmarshal(data, &all, json.RejectUnknownMembers(true))
	if err != nil {
		return fmt.Errorf("mine: %w", err)
	}

	m.Distances = readable[OwnOf](all.Distances)
	m.Runways = readable[MyRunway](all.Runways)
	m.Rates = readable[MyRate](all.Rates)
	m.Prices = readable[FuelPrice](all.Prices)
	m.Powers = readable[MyPower](all.Powers)
	m.Minima = readable[Minima](all.Minima)

	return nil
}

// readable are those of all that are a T.
func readable[T any](all []jsontext.Value) []T {
	var out []T

	for _, one := range all {
		var read T
		if json.Unmarshal(one, &read) == nil {
			out = append(out, read)
		}
	}

	return out
}

// valid reports whether o are figures of an aircraft that the page takes.
func (o *OwnOf) valid() bool {
	return o.Name+o.Registration != "" && o.distances().Valid() &&
		o.CrossLimitKt >= 0 && o.CrossLimitKt <= mostLimitKt
}

// distances are those of o.
func (o *OwnOf) distances() distances.Own {
	return distances.Own{TakeoffM: o.TakeoffM, LandingM: o.LandingM}
}

// ownOf are the pilot's own figures of the aircraft picked, also of one that
// isn't here but that the route names.
func (p *Planner) ownOf(picked *pick) OwnOf {
	if c := picked.Craft; c != nil {
		return p.ownOfNamed(c.Head.Name, c.Head.Registration)
	}

	head := &picked.Route.Head.Aircraft

	return p.ownOfNamed(head.Name, head.Registration)
}

// ownOfNamed are the pilot's own figures of an aircraft by its name and
// registration.
func (p *Planner) ownOfNamed(name, registration string) OwnOf {
	for _, one := range p.mine.Distances {
		if (distances.OwnOf{Name: one.Name, Registration: one.Registration}).
			Is(name, registration) {
			return one
		}
	}

	return OwnOf{}
}

// craftFigures are the figures of an aircraft, with the pilot's own: its
// distances, and OwnOf.CrossLimitKt.
type craftFigures struct {
	*distances.Figures

	CrossLimitKt int
}

// figuresOf are the figures of the aircraft picked.
func (p *Planner) figuresOf(picked *pick) *craftFigures {
	if picked.Craft != nil {
		return p.figuresOfCraft(picked.Craft)
	}

	craft, own := distances.Aircraft{Name: picked.Route.Head.Aircraft.Name}, p.ownOf(picked)

	return &craftFigures{
		Figures: distances.For(craft, own.distances()), CrossLimitKt: own.CrossLimitKt,
	}
}

// figuresOfCraft are the figures of an aircraft that is here.
func (p *Planner) figuresOfCraft(c *craft) *craftFigures {
	own := p.ownOfNamed(c.Head.Name, c.Head.Registration)
	craft := distances.Aircraft{
		Type: simbrief.TypeOf(c.Plane), Name: c.Head.Name,
		MaxKg: c.Plane.MaxKg, FuelKgPerL: c.Plane.FuelKgPerL,
	}

	return &craftFigures{
		Figures: distances.For(craft, own.distances()), CrossLimitKt: own.CrossLimitKt,
	}
}

// fieldsOf are the takeoff of s and its landings, at the destination and at
// the alternate, where it has one, with what is picked for them. goingOnKg is
// the takeoff's weight without refuelling, for a flight later in a trip: it
// counts where it is more, as nobody knows here whether the pilot refuels.
// METARs and TAFs are those of now, with what found them.
func (p *Planner) fieldsOf(
	s *sums, want *FieldPicks, goingOnKg *int, figures *craftFigures, now time.Time,
) ([]PlanField, *reporter) {
	if want == nil {
		want = &FieldPicks{}
	}

	picked, air := s.Pick, s.groundAir()
	takeoffKg, landingKg, more := s.fieldWeights(goingOnKg)

	var planned simbrief.Procedures
	if plan := picked.Route.File.SimBrief; plan != nil {
		planned = plan.Procedures
	}

	way, times, there := picked.Route, s.fieldTimes(), s.atFields()
	minima := p.minimaOf(way.Head.Rules)
	reporter := &reporter{p: p, now: now, off: times.From, Asks: []ReportAsk{}, Open: nil}
	// Those of each field, in the order of out.
	var seen []*fieldReports

	reports := func(field *Airfield, point *flightplan.Point, at *time.Time) *fieldReports {
		out := reporter.at(field, point.Lat, point.Lon, at)
		seen = append(seen, &out)

		return &out
	}

	from, dest := &picked.Flight.Head.From, &picked.Flight.Head.To
	out := []PlanField{
		p.fieldOf(RoleFrom, from, want.From, planned.Runway, takeoffKg, figures,
			air.From, reports(from, way.start(), times.From)),
		p.fieldOf(RoleTo, dest, want.To, planned.ArrivalRunway, landingKg, figures,
			air.To, reports(dest, way.end(), times.To)),
	}

	// The landing's weight is on the safe side for it.
	if alternate := way.Head.Alternate; alternate != nil {
		out = append(out,
			p.fieldOf(RoleAlternate, alternate, want.Alternate, "", landingKg, figures,
				air.Alternate, reports(alternate, way.diversion().end(), times.Alternate)))
	}

	for i := range out {
		out[i].Sky = seen[i].sky(&out[i].Airfield, &minima)
		out[i].Facts = out[i].Airfield.factsAt(picked.Craft, there.at(out[i].Role), now)
	}

	if more > 0 {
		sayHeavier(out, takeoffKg)
	}

	return out, reporter
}

// fieldWeights are those of the takeoff and the landing, 0 for not known, with
// how much more than s's own they are without refuelling, see fieldsOf.
func (s *sums) fieldWeights(goingOnKg *int) (int, int, int) {
	if s.Weight == nil {
		return 0, 0, 0
	}

	landingKg, more := 0, 0
	if goingOnKg != nil {
		more = max(*goingOnKg-s.Weight.TakeoffKg, 0)
	}

	if s.Weight.LandingKg != nil {
		landingKg = *s.Weight.LandingKg + more
	}

	return s.Weight.TakeoffKg + more, landingKg, more
}

// sayHeavier says at each field with a figure that so many kg at takeoff are
// counted, more than the flight's own file has.
func sayHeavier(fields []PlanField, takeoffKg int) {
	for i := range fields {
		if sums := &fields[i].Sums; sums.By != "" && len(sums.Ends) > 0 {
			sums.Assumed = append(sums.Assumed,
				fmt.Sprintf(heavierText, prose.Thousands(takeoffKg)))
		}
	}
}

// fieldOf is the takeoff or the landing at a field: planned is SimBrief's
// runway, "" for none, weight 0 one that isn't known, and air nil for none.
func (p *Planner) fieldOf(
	role FieldRole, field *Airfield, want *FieldPick, planned string, weight int,
	figures *craftFigures, air *airfieldAir, reports *fieldReports,
) PlanField {
	if want == nil {
		want = &FieldPick{}
	}

	if number, side, ok := runwayNumber(planned); ok {
		planned = runwayName(number, side)
	}

	out := PlanField{
		Role: role, Airfield: *field, Code: "", TempC: nil, QNH: nil, Hint: "", Dry: false,
		Air: air.told(), Course: nil, Best: "", CrossGustKt: nil, OverCross: nil,
		At: nil, METAR: nil, TAF: nil, Counted: nil, Changes: "", Worse: nil, ForATime: nil,
		CrossForATime: nil, TempBy: "", Sky: FieldSky{}, Day: nil,
		Spread: Spread{Across: []int{}, Words: []string{}}, Facts: nil,
	}
	if field.Coded {
		out.Code = field.ID
	}

	ask := &distances.Field{
		Op: distances.Landing, Kg: float64(weight), State: cmp.Or(distances.State(want.State),
			distances.Dry), Ends: p.endsOf(field), Pick: want.End, Planned: planned,
	}
	if role == RoleFrom {
		ask.Op = distances.Takeoff
	}

	if ft := field.ElevationFt; ft != nil {
		ask.ElevationFt = new(float64(*ft))
	}

	worst := worstOf(air, reports)

	if air != nil {
		ask.TempC, ask.QNH, ask.Wind = air.tempAt(field.ElevationFt), air.QNH, air.Wind
		out.Hint = worst.hint(air.hint(ask.TempC))
		model := ask.TempC
		worst.count(ask)

		if ask.TempC != nil && whole(*ask.TempC) > whole(*model) {
			out.TempBy = "METAR"
		}
	}

	out.TempC, out.QNH = wholeAt(ask.TempC), wholeAt(ask.QNH)
	out.Sums = figures.Sums(ask)
	out.Dry = slices.Contains(out.Sums.Assumed, distances.WetNotCounted)
	out.Course, out.Best = courseOf(out.Sums.Ends), bestOf(ask, &out.Sums)
	worst.told(&out, ask, figures)
	out.Spread = worst.spread(air, &out, ask, figures)
	reports.told(&out)

	return out
}

// wholeAt is what v points to as it is shown, nil for not known.
func wholeAt(v *float64) *int {
	if v == nil {
		return nil
	}

	return new(whole(*v))
}

// courseOf is where the first of ends goes, the one taken, nil for none, or not
// known.
func courseOf(ends []distances.EndSums) *int {
	if len(ends) == 0 || ends[0].Course == nil {
		return nil
	}

	return new(trackOf(*ends[0].Course))
}

// bestOf is the end of a field that the wind favours, "" for none: nor is one
// the best that is too short, or that has no figure, e.g. as it is of snow.
func bestOf(field *distances.Field, sums *distances.Sums) string {
	name := distances.Favoured(field)

	if slices.ContainsFunc(sums.Ends, func(end distances.EndSums) bool {
		return end.Name == name && end.Verdict != distances.Short && end.Reason == ""
	}) {
		return name
	}

	return ""
}

// endsOf are the runways of a field, each in both directions, with the
// pilot's own one in the place of that of its number.
func (p *Planner) endsOf(field *Airfield) []distances.End {
	ends := runwaysOf(field.Runways)
	field.withDeclared(ends)

	i := slices.IndexFunc(p.mine.Runways, func(r MyRunway) bool {
		return field.Coded && r.Code == field.ID
	})
	if i < 0 {
		return ends
	}

	own := p.mine.Runways[i].ends()

	// The direction, the slope and the displaced threshold stay, as the pilot
	// has typed in none: the length is then all of the runway, and a landing
	// never gets more of it than what is past the threshold. One of a number
	// that isn't listed is as far off that as the longest listed: a number is
	// magnetic.
	off := courseOff(ends)

	for i := range own {
		if own[i].Course != nil {
			own[i].Course = new(position.Norm360(*own[i].Course + off))
		}

		same := slices.IndexFunc(ends, func(e distances.End) bool { return e.Name == own[i].Name })
		if same >= 0 {
			own[i].UpPercent, own[i].ThresholdM = ends[same].UpPercent, ends[same].ThresholdM
			if ends[same].Course != nil {
				own[i].Course = ends[same].Course
			}

			ends = slices.Delete(ends, same, same+1)
		}
	}

	return append(own, ends...)
}

// courseOff is by how many degrees the course of the first of ends that has one
// is more than its number says, 0 without any.
func courseOff(ends []distances.End) float64 {
	for i := range ends {
		if number, _, ok := runwayNumber(ends[i].Name); ok && ends[i].Course != nil {
			return math.Remainder(*ends[i].Course-float64(number*tenDegrees), position.FullCircle)
		}
	}

	return 0
}

// ends are r's, the one of its number first.
func (r *MyRunway) ends() []distances.End {
	end := distances.End{
		Name: yours, Course: nil, LengthM: float64(r.LengthM), ThresholdM: 0,
		Surface: r.Surface, UpPercent: nil, Own: true,
	}

	number, side, ok := runwayNumber(r.Name)
	if !ok {
		return []distances.End{end}
	}

	other := end
	end.Name, end.Course = runwayName(number, side), new(float64(number*tenDegrees))
	number, side = otherEnd(number, side)
	other.Name, other.Course = runwayName(number, side), new(float64(number*tenDegrees))

	return []distances.End{end, other}
}

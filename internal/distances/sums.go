package distances

import (
	"fmt"
	"math"
	"slices"
)

// What is counted where it isn't known: a hot day, with what a cooler one
// needs beside it, see EndSums.CoolM, and the standard's pressure.
const (
	assumedC     = 30
	assumedCoolC = 15
	assumedQNH   = 1013
)

// Figures are those known of an aircraft.
type Figures struct {
	aircraft Aircraft
	own      Own
	// book is the table of its handbook, nil for none, and named are those
	// that would do, had it one of their words in its name.
	book  *table
	named []*table
}

// For are the figures of a, its own instead of its handbook's: never nil, as
// there is something to say of an aircraft without any too. An own figure
// that can't be one isn't taken.
func For(a Aircraft, own Own) *Figures {
	if !ownValid(own.TakeoffM) {
		own.TakeoffM = 0
	}

	if !ownValid(own.LandingM) {
		own.LandingM = 0
	}

	if !(a.MaxKg > 0) || math.IsInf(a.MaxKg, 0) {
		a.MaxKg = 0
	}

	f := &Figures{aircraft: a, own: own}
	f.book, f.named = find(&a)

	return f
}

// Known is what the form for own figures starts from.
func (f *Figures) Known() Known {
	return Known{
		By: f.book.by(), MaxKg: int(math.Round(f.aircraft.MaxKg)), Own: f.own,
		Book: Own{TakeoffM: f.basis(Takeoff), LandingM: f.basis(Landing)},
	}
}

// Sums are those of field.
func (f *Figures) Sums(field *Field) Sums {
	t := f.table(field.Op)
	out := Sums{Ends: []EndSums{}, Assumed: []string{}, By: t.by(), Source: t.source(field.Op)}

	ends := slices.DeleteFunc(slices.Clone(field.Ends), func(e End) bool {
		return !e.Own && !(e.usable(field.Op) >= runwayMinM)
	})

	switch {
	case len(ends) == 0:
		out.Reason = noRunway

		return out
	case t == nil:
		out.Reason = noFigures(&f.aircraft, f.named)
	}

	for i := range ends {
		out.Ends = append(out.Ends, f.end(t, field, &ends[i]))
	}

	index, why := taken(field, ends, func(i int) (int, bool) {
		return out.Ends[i].NeedM, out.Ends[i].Verdict != None
	})
	out.Why = why

	if t != nil {
		out.Assumed = assumed(field, &ends[index])

		if out.Ends[index].Verdict != None && field.State == Wet &&
			onState(Wet, field.Op == Landing, asGrass(ends[index].Surface)) == 0 {
			out.Assumed = append(out.Assumed, WetNotCounted)
		}
	}

	first := out.Ends[index]
	out.Ends = slices.Insert(slices.Delete(out.Ends, index, index+1), 0, first)

	for i := range out.Ends[1:] {
		out.Ends[i+1].Steps = []Step{}
	}

	return out
}

// basis is what the handbook has for task at the maximum mass, sea level and
// 15 °C, without wind, on a paved, dry and level runway, 0 for none.
func (f *Figures) basis(task Op) int {
	if f.book.of(task) == nil {
		return 0
	}

	c := conditions{Kg: f.aircraft.MaxKg, TempC: isaC, State: Dry}

	s, reason := f.book.needed(task, &c)
	if reason != "" {
		return 0
	}

	return s.NeedM
}

// table is the one f has for task, nil for none.
func (f *Figures) table(task Op) *table {
	own := f.own.LandingM
	if task == Takeoff {
		own = f.own.TakeoffM
	}

	switch {
	case own > 0:
		return ownTable(own, f.aircraft.MaxKg)
	case f.book.of(task) == nil:
		return nil
	}

	return f.book
}

// end is what t, nil for none, needs on way, and what is there.
func (f *Figures) end(t *table, field *Field, way *End) EndSums {
	left := way.usable(field.Op) - float64(max(field.LessM, 0))
	ground, slope := groundText(way, field.State), riseText(way.UpPercent)
	out := EndSums{
		Name: way.Name, Own: way.Own, Surface: way.Surface,
		About: about(ground, slope), Ground: ground, Slope: slope,
		LengthM: metres(math.Floor(way.LengthM)), ThresholdM: metres(math.Ceil(way.ThresholdM)),
		AvailableM: downTen(max(finite(left), 0)), Verdict: None, Steps: []Step{},
	}

	head, cross, ok := way.along(field.Wind)
	if ok {
		headKt, crossKt := int(math.Round(head)), int(math.Round(cross))
		out.HeadKt, out.CrossKt = &headKt, &crossKt
	}

	if t == nil {
		return out
	}

	c, reason := f.conditions(field, way, head)
	if reason == "" {
		var s *need

		s, reason = t.needed(field.Op, c)
		if reason == "" {
			out.NeedM, out.RollM, out.Steps = s.NeedM, s.RollM, s.steps
			out.judge(field.Op)

			if !given(field.TempC) {
				out.CoolM = t.cool(field.Op, *c, s.NeedM)
			}
		}
	}

	out.Reason = reason

	return out
}

// cool is what t needs for task at c, but at assumedCoolC, 0 where that isn't
// less than needM, or there is no figure.
func (t *table) cool(task Op, c conditions, needM int) int {
	c.TempC = assumedCoolC

	s, reason := t.needed(task, &c)
	if reason != "" || s.NeedM >= needM {
		return 0
	}

	return s.NeedM
}

// judge compares what is needed with what is there, and says what is advised.
func (e *EndSums) judge(task Op) {
	times := advisedTakeoff
	if task == Landing {
		times = advisedLanding
	}

	e.AdvisedM = upTen(float64(e.NeedM) * times)
	e.LeftM = e.AvailableM - e.NeedM

	switch {
	case e.LeftM < 0:
		e.Verdict = Short
	case e.AvailableM < e.AdvisedM:
		e.Verdict = Tight
	default:
		e.Verdict = OK
	}

	e.Steps = append(e.Steps,
		Step{Text: clearText(task, e.RollM), M: e.NeedM, Total: true},
		Step{Text: fmt.Sprintf("Advised, %.2f times that", times), M: e.AdvisedM, Total: true})
}

// conditions are those on way of field, with what isn't known as assumed says:
// the text is why there can't be a figure.
func (f *Figures) conditions(field *Field, way *End, head float64) (*conditions, string) {
	switch {
	case way.Surface == Snow || way.Surface == Ice:
		return nil, noSnowSurface
	case !field.State.Valid():
		return nil, noState
	case !given(field.ElevationFt):
		return nil, noElevation
	}

	c := &conditions{
		Kg:     field.Kg,
		HeadKt: head,
		State:  field.State,
		PressureFt: pressureFt(
			*field.ElevationFt,
			orElse(givenQNH(field.QNH), field.QNH, assumedQNH),
		),
		TempC:     orElse(given(field.TempC), field.TempC, assumedC),
		Grass:     asGrass(way.Surface),
		UpPercent: orElse(given(way.UpPercent), way.UpPercent, 0),
	}

	if !givenKg(field.Kg) {
		c.Kg = f.aircraft.MaxKg
	}

	return c, ""
}

// asGrass reports whether s counts as grass: all that isn't paved for sure.
func asGrass(s Surface) bool {
	return !slices.Contains([]Surface{Asphalt, Concrete, Paved}, s)
}

// orElse is what x points to where ok, else other.
func orElse(ok bool, x *float64, other float64) float64 {
	if ok {
		return *x
	}

	return other
}

// assumed is what isn't known of field, and what is counted instead, on taken.
func assumed(field *Field, taken *End) []string {
	out := []string{}

	switch {
	case field.Wind == nil:
		out = append(out, noWind)
	case field.Wind.Kt > 0 && !given(taken.Course):
		out = append(out, noCourse)
	}

	if !given(field.TempC) {
		out = append(out, noTemp)
	}

	if !givenQNH(field.QNH) {
		out = append(out, noPressure)
	}

	if !givenKg(field.Kg) {
		out = append(out, noWeight)
	}

	return out
}

// need is what is needed, up to 10 m.
type need struct {
	NeedM, RollM int
	steps        []Step
}

// needed is what t needs for task at c: the text says why there is no figure.
func (t *table) needed(task Op, c *conditions) (*need, string) {
	s, reason := t.sum(task, c, t.counted(c.HeadKt))
	if reason != "" {
		return nil, reason
	}

	s.add(t.moreStep(), 1+t.of(task).More/percent)

	return &need{NeedM: s.upTen(s.Over), RollM: s.upTen(s.Roll), steps: s.steps}, ""
}

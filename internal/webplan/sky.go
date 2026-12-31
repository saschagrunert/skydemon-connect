package webplan

import (
	"fmt"
	"slices"
	"strconv"
	"strings"

	"github.com/saschagrunert/skydemon-connect/internal/prose"
)

// The weather at the airfields of a flight against the pilot's minima, of the
// METAR and the TAF that count there, see worst.go: the lowest ceiling and the
// least visibility of them, and thunderstorms, which are always told. It says
// what is below, never that a flight can go.

const (
	// vfrCeilingFt and vfrVisibilityM are what a VFR flight needs to take off
	// or to land in a control zone, SERA.5005: for a pilot without own minima.
	vfrCeilingFt   = 1500
	vfrVisibilityM = 5000
	// The most of own minima.
	mostCeilingFt   = 10000
	mostVisibilityM = 10000

	forATimeWords = " for a time"
)

// valid reports whether m are minima that the page takes.
func (m *Minima) valid() bool {
	return m.CeilingFt >= 0 && m.CeilingFt <= mostCeilingFt &&
		m.VisibilityM >= 0 && m.VisibilityM <= mostVisibilityM
}

// minimaOf are those for a flight by some rules: the pilot's own, else the
// rules' for VFR.
func (p *Planner) minimaOf(rules Rules) PlanMinima {
	var out PlanMinima

	if all := p.mine.Minima; len(all) > 0 {
		own := all[len(all)-1]
		out.CeilingFt, out.VisibilityM = own.CeilingFt, own.VisibilityM
	}

	out.OwnCeiling, out.OwnVisibility = out.CeilingFt > 0, out.VisibilityM > 0

	if rules == RulesVFR {
		if !out.OwnCeiling {
			out.CeilingFt = vfrCeilingFt
		}

		if !out.OwnVisibility {
			out.VisibilityM = vfrVisibilityM
		}
	}

	return out
}

// least is the lowest of what reports say of one thing: Sure of what holds,
// AtTimes of what does for a time only, each nil for none. Known is that a
// report says of all the time what it is, be it none, and Hidden that one has
// it without a figure.
type least struct {
	Sure, AtTimes *int
	Known, Hidden bool
}

// lower is the lower of two, of which nil is none.
func lower(a, b *int) *int {
	if a == nil || b != nil && *b < *a {
		return b
	}

	return a
}

// skies are what the reports of an airfield say.
type skies struct {
	Ceiling, Sight least
	// Thunder has the words of each thunderstorm, once.
	Thunder []string
}

// sky is what f says of a field, against minima.
func (f *fieldReports) sky(field *Airfield, minima *PlanMinima) FieldSky {
	var all skies

	if one := f.METAR; one != nil && one.METAR.fits(*f.At) {
		all.take(one, one.METAR.Says, field, true)
	}

	if one := f.TAF; one != nil {
		all.takeTAF(one, one.TAF.at(*f.At), field)
	}

	out := FieldSky{
		State: SkyUnknown, CeilingFt: all.Ceiling.Sure, VisibilityM: all.Sight.Sure,
		Marks: []SkyMark{},
	}

	if words := all.Ceiling.below(minima.CeilingFt, ceilingText); words != "" {
		out.Marks = append(out.Marks, SkyMark{
			Words: "ceiling " + words, Than: than(ceilingText(minima.CeilingFt), minima.OwnCeiling),
		})
	}

	if words := all.Sight.below(minima.VisibilityM, metresText); words != "" {
		out.Marks = append(out.Marks, SkyMark{
			Words: "visibility " + words,
			Than:  than(metresText(minima.VisibilityM), minima.OwnVisibility),
		})
	}

	for _, words := range all.Thunder {
		out.Marks = append(out.Marks, SkyMark{Words: words, Than: ""})
	}

	switch {
	case len(out.Marks) > 0:
		out.State = SkyLook
	case all.known():
		out.State = SkyFine
	}

	return out
}

// known reports whether both are known.
func (s *skies) known() bool {
	return s.Ceiling.Known && !s.Ceiling.Hidden && s.Sight.Known
}

// than is what is said of a minimum: whose it is where it isn't the pilot's.
func than(minimum string, isOwn bool) string {
	if isOwn {
		return "below your " + minimum
	}

	return "below " + minimum + " for VFR"
}

// takeTAF takes what a TAF says of the time it is asked for.
func (s *skies) takeTAF(from *shownReport, now *tafAt, field *Airfield) {
	if now.Steady == nil {
		return
	}

	s.take(from, now.Steady, field, true)

	for _, one := range now.Becoming {
		s.take(from, one.Says, field, true)
	}

	for _, one := range now.AtTimes {
		s.take(from, one.Says, field, false)
	}
}

// take takes a reading of a report: isSure is that it isn't only for a time. Of
// a station too far away for its weather to count only a thunderstorm is told.
func (s *skies) take(from *shownReport, says *reading, field *Airfield, isSure bool) {
	s.thunder(from, says, isSure)

	if !from.Counts {
		return
	}

	ceiling := says.ceilingFt()

	// Of a station below the airfield the clouds are nearer to that.
	if own, its := field.ElevationFt, from.Of.ElevationFt; ceiling != nil &&
		own != nil && its != nil && *own > *its {
		ceiling = new(max(*ceiling-(*own-*its), 0) / ftPerLevel * ftPerLevel)
	}

	s.Ceiling.take(ceiling, says.saysSky(), isSure)
	s.Ceiling.Hidden = s.Ceiling.Hidden || isSure && says.hidesCeiling()
	s.Sight.take(says.SightM, says.SightM != nil, isSure)
}

func (l *least) take(value *int, isKnown, isSure bool) {
	if !isSure {
		l.AtTimes = lower(l.AtTimes, value)

		return
	}

	l.Sure, l.Known = lower(l.Sure, value), l.Known || isKnown
}

// ceilingFt is the lowest of r, in feet above its station, nil for none, or of
// no known height.
func (r *reading) ceilingFt() *int {
	var out *int

	for i := range r.Clouds {
		if one := &r.Clouds[i]; one.ceils() {
			out = lower(out, one.Ft)
		}
	}

	return out
}

// saysSky reports whether r says how much of the sky is covered.
func (r *reading) saysSky() bool {
	return r.Sky != "" ||
		slices.ContainsFunc(r.Clouds, func(one layer) bool { return one.Amount != "" })
}

// hidesCeiling reports whether r has a ceiling whose height wasn't measured.
func (r *reading) hidesCeiling() bool {
	return slices.ContainsFunc(
		r.Clouds,
		func(one layer) bool { return one.ceils() && one.Ft == nil },
	)
}

// thunder notes the thunderstorms of a report.
func (s *skies) thunder(from *shownReport, says *reading, isSure bool) {
	const storm = "thunderstorm"

	for _, one := range says.Weather {
		if !strings.HasPrefix(one.Text, storm) {
			continue
		}

		words := storm
		if strings.HasSuffix(one.Text, "nearby") {
			words += " nearby"
		}

		if !from.Counts {
			words = fmt.Sprintf("%s at %s, %d%sNM away", storm, from.Of.Code, from.Of.nm(), nbsp)
		}

		s.storm(words, isSure)
	}
}

// storm adds a thunderstorm in words, once, and not for a time where it is
// there anyway.
func (s *skies) storm(words string, isSure bool) {
	if !isSure {
		words += forATimeWords
	}

	for _, one := range s.Thunder {
		if one == words || one+forATimeWords == words {
			return
		}
	}

	s.Thunder = append(s.Thunder, words)
}

// below is l in words where some of it is below a minimum, 0 for none, "" for
// not: e.g. "900 ft, 400 ft for a time".
func (l *least) below(minimum int, text func(int) string) string {
	isBelow := func(v *int) bool { return v != nil && *v < minimum }
	isLess := isBelow(l.AtTimes) && (l.Sure == nil || *l.AtTimes < *l.Sure)

	switch {
	case isBelow(l.Sure) && isLess:
		return text(*l.Sure) + ", " + text(*l.AtTimes) + forATimeWords
	case isBelow(l.Sure):
		return text(*l.Sure)
	case isLess:
		return text(*l.AtTimes) + forATimeWords
	}

	return ""
}

// ceilingText is a ceiling in words.
func ceilingText(ft int) string {
	if ft < ftPerLevel {
		return "under" + nbsp + strconv.Itoa(ftPerLevel) + nbsp + "ft"
	}

	return prose.Thousands(ft) + nbsp + "ft"
}

// weatherNote tells what is to be looked at in the weather of the airfields,
// each once.
func weatherNote(fields []PlanField, add adder) {
	var sentences []string

	seen := map[string]bool{}

	for i := range fields {
		one := &fields[i]
		if one.Sky.State != SkyLook {
			continue
		}

		words := make([]string, len(one.Sky.Marks))
		for k, mark := range one.Sky.Marks {
			words[k] = mark.Words
		}

		text := begun(called(one.Role, &one.Airfield)) + ": " + strings.Join(words, ", ") + "."
		if !seen[text] {
			seen[text] = true

			sentences = append(sentences, text)
		}
	}

	if len(sentences) > 0 {
		add(NoteWeather, true, "%s", strings.Join(sentences, " "))
	}
}

package webplan

import (
	"fmt"
	"math"
	"slices"
	"strings"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/distances"
	"github.com/saschagrunert/skydemon-connect/internal/position"
	"github.com/saschagrunert/skydemon-connect/internal/prose"
)

// The weather that counts for the takeoff and the landing at an airfield: of
// the model's, the TAF's and the METAR's the worst, for each runway by itself.
// So no figure is better than by any of them, whatever runway is picked. What
// is only for a time isn't counted, but told where it needs more.

const (
	// metarFits is how far from the time at the airfield a METAR may be
	// observed to count for it.
	metarFits = 90 * time.Minute
	// countsWithinM and countsWithinFt are how far away, and how much higher
	// or lower, a station's weather counts: beyond it is another valley's.
	countsWithinM  float64 = 15 * position.MetersPerNM
	countsWithinFt         = 500
	// clearlyKt is what differs clearly in a wind.
	clearlyKt = 5
	// tinyKt is less than any wind differs by, but for its floating point.
	tinyKt = 1e-6
)

// near reports whether s is near enough to an airfield for its weather to
// count there.
func (s *station) near(field *Airfield) bool {
	if s.Own {
		return true
	}

	return s.AwayM <= countsWithinM && s.ElevationFt != nil && field.ElevationFt != nil &&
		max(*s.ElevationFt-*field.ElevationFt, *field.ElevationFt-*s.ElevationFt) <= countsWithinFt
}

// blows is a wind that may count, and whose it is.
type blows struct {
	Wind distances.Wind
	// Any is that it is from any side: Kt is its speed then, as Wind is none.
	Any bool
	Kt  int
	// Gust is nil for not known, and Kt for a report without any.
	Gust *int
	// Between is as in blowing: it counts for the crosswind only.
	Between *[2]int
	// By is its name beside the compass, and Whose that in a sentence.
	By, Whose string
	// Becomes is by when a TAF's wind has become it, zero for another one.
	Becomes time.Time
}

// worst is the weather that counts at an airfield.
type worst struct {
	// Winds has the model's first, empty where that isn't known.
	Winds []blows
	// AtTimes are those of the TAF for a time only.
	AtTimes []blows
	// METAR is the one that counts, nil for none.
	METAR *metar
	// TAF is what counts of the TAF, nil for none.
	TAF *tafAt
}

// fits reports whether m was observed near enough to a time to count then.
func (m *metar) fits(at time.Time) bool { return at.Sub(m.Observed).Abs() <= metarFits }

// worstOf is that of an airfield in the model's air, nil for none.
func worstOf(air *airfieldAir, reports *fieldReports) *worst {
	out := &worst{Winds: nil, AtTimes: nil, METAR: nil, TAF: nil}
	if air == nil {
		return out
	}

	if one := reports.TAF; one != nil && one.Counts {
		out.TAF = one.TAF.at(*reports.At)
	}

	if one := reports.METAR; one != nil && one.Counts && one.METAR.fits(*reports.At) {
		out.METAR = one.METAR
	}

	if air.Wind == nil {
		return out
	}

	out.Winds = []blows{{
		Wind: *air.Wind, Any: false, Kt: air.Wind.Kt, Gust: air.gustKt(),
		Between: nil, By: air.Of.Name, Whose: air.Of.Name, Becomes: time.Time{},
	}}

	if out.TAF != nil {
		out.addTAF("TAF " + reports.TAF.Of.Code)
	}

	if out.METAR != nil {
		out.Winds = append(out.Winds,
			blowsOf(out.METAR.Says.Wind, "METAR "+reports.METAR.Of.Code, "the METAR")...)
	}

	return out
}

func (w *worst) addTAF(name string) {
	if w.TAF.Steady != nil {
		w.Winds = append(w.Winds, blowsOf(w.TAF.Steady.Wind, name, "the TAF")...)
	}

	for _, part := range w.TAF.Becoming {
		for _, one := range blowsOf(part.Says.Wind, name, "the TAF") {
			one.Becomes = part.To
			w.Winds = append(w.Winds, one)
		}
	}

	for _, one := range w.TAF.AtTimes {
		w.AtTimes = append(w.AtTimes, blowsOf(one.Says.Wind, name, "the TAF")...)
	}
}

// blowsOf is a report's wind, none for one that can't count.
func blowsOf(one *blowing, name, whose string) []blows {
	wind := one.counted()
	if wind == nil {
		return nil
	}

	return []blows{{
		Wind:    *wind,
		Any:     one.Any && *one.Kt > 0,
		Kt:      *one.Kt,
		Gust:    one.mostKt(),
		Between: one.Between,
		By:      name,
		Whose:   whose,
		Becomes: time.Time{},
	}}
}

// on is the wind that counts on a runway of a true course: that with the least
// from ahead, the model's of several, and where nobody knows the course.
func (w *worst) on(course *float64) *blows {
	if len(w.Winds) == 0 {
		return nil
	}

	out := &w.Winds[0]
	least, ok := out.Wind.Ahead(course)

	for i := range w.Winds {
		if head, _ := w.Winds[i].Wind.Ahead(course); ok && head < least-tinyKt {
			out, least = &w.Winds[i], head
		}
	}

	return out
}

// count puts w into what is asked for an airfield: the wind of each runway, the
// higher temperature and the lower pressure.
func (w *worst) count(ask *distances.Field) {
	if len(w.Winds) > 1 {
		for i := range ask.Ends {
			if one := w.on(ask.Ends[i].Course); one != &w.Winds[0] {
				ask.Ends[i].Wind = &one.Wind
			}
		}
	}

	if w.METAR == nil {
		return
	}

	if deg := w.METAR.Says.TempC; deg != nil && ask.TempC != nil {
		ask.TempC = new(max(*ask.TempC, float64(*deg)))
	}

	if hPa := w.METAR.Says.QNH; hPa != nil && ask.QNH != nil {
		ask.QNH = new(min(*ask.QNH, float64(*hPa)))
	}
}

// hint is what falls by the model, whose own words these are, or by a report
// that counts.
func (w *worst) hint(model string) string {
	const snow, rain = "Snow", "Rain"

	sure := fallsNothing

	switch {
	case strings.HasPrefix(model, snow):
		sure = fallsSnow
	case model != "":
		sure = fallsRain
	}

	if w.TAF != nil {
		sure = max(sure, w.TAF.falls())
	}

	verb, most := " is forecast.", sure

	if w.METAR != nil {
		most = max(sure, falls(w.METAR.Says.Weather), falls(w.METAR.Says.Recent))
	}

	if most > sure {
		verb = " is reported."
	}

	switch most {
	case fallsSnow:
		return snow + verb
	case fallsRain:
		return rain + verb
	case fallsNothing:
	}

	return ""
}

// told fills in what the page tells of w at a field, whose sums are those of
// ask.
func (w *worst) told(out *PlanField, ask *distances.Field, figures *craftFigures) {
	out.Counted, out.CrossGustKt = w.counted(out.Sums.Ends)
	out.Changes = w.changes(out.Sums.Ends)
	w.toldCross(out, figures.CrossLimitKt)

	if len(w.Winds) == 0 || len(out.Sums.Ends) == 0 {
		return
	}

	taken := &out.Sums.Ends[0]

	// Without its course no wind makes a difference on it.
	if taken.Course == nil {
		return
	}

	sumsIn := func(wind *distances.Wind) *distances.EndSums {
		one := *ask
		one.Ends = slices.DeleteFunc(slices.Clone(ask.Ends), func(e distances.End) bool {
			return e.Name != taken.Name || e.Course == nil || *e.Course != *taken.Course
		})
		one.Ends[0].Wind = wind

		return &figures.Sums(&one).Ends[0]
	}

	out.Worse = w.opposite(out.Sums.Ends, ask)
	if one := w.on(taken.Course); out.Worse == nil && one != &w.Winds[0] {
		out.Worse = worseThan(taken, sumsIn(&w.Winds[0].Wind), &w.Winds[0])
	}

	out.ForATime = w.forATime(taken, sumsIn)
}

// counted are the winds that count on each of ends, and the crosswind there in
// their gusts, nil where none has any, or in a calm, which has no direction.
func (w *worst) counted(ends []distances.EndSums) ([]CountedWind, []*int) {
	if len(w.Winds) == 0 {
		return []CountedWind{}, nil
	}

	all, across, gusty := make([]CountedWind, len(ends)), make([]*int, len(ends)), false

	for i := range ends {
		one := w.on(ends[i].Course)
		all[i] = CountedWind{From: &one.Wind.Deg, Kt: one.Kt, GustKt: one.Gust, By: one.By}

		if one.Any {
			all[i].From = nil
		}

		if one.Gust != nil && one.Kt > 0 && !one.Any {
			gusty = true
			_, across[i] = one.across(&ends[i])
		}
	}

	if !gusty {
		return all, nil
	}

	return all, across
}

// changes is what is said where the TAF's wind changes meanwhile, and another
// runway counts that before or after it than the one taken: "" for nothing.
func (w *worst) changes(ends []distances.EndSums) string {
	if len(w.Winds) == 0 || len(ends) == 0 {
		return ""
	}

	taken := w.on(ends[0].Course)

	for i := range ends {
		was, next := taken, w.on(ends[i].Course)
		if next.Becomes.IsZero() {
			was, next = next, was
		}

		if was.By == next.By && was.Becomes.IsZero() && !next.Becomes.IsZero() {
			return "Changes from " + was.text() + " to " + next.text() +
				" by " + next.Becomes.Format(clockLayout)
		}
	}

	return ""
}

// across is the crosswind that b is on a runway, and that in its gusts, nil for
// not known, or in a calm, which has no direction. Of a wind from any side all of
// it may be across.
func (b *blows) across(end *distances.EndSums) (*int, *int) {
	switch {
	case b.Any:
		return &b.Kt, b.Gust
	case b.Gust == nil || b.Kt == 0:
		return end.Across(&b.Wind), nil
	}

	return end.Across(&b.Wind), end.Across(&distances.Wind{Deg: b.Wind.Deg, Kt: *b.Gust})
}

// mostAcross is the more of these two, from whatever side, 0 for not known.
func (b *blows) mostAcross(end *distances.EndSums) int {
	most := 0

	kt, gust := b.across(end)
	for _, one := range []*int{kt, gust} {
		if one != nil {
			most = max(most, *one, -*one)
		}
	}

	return most
}

// turnedAcross is the most that b may be across a runway while it turns between
// the directions a report has, in its gusts, 0 for none told.
func (b *blows) turnedAcross(end *distances.EndSums) int {
	if b.Between == nil || b.Any || end.Course == nil {
		return 0
	}

	most, strongest := 0, b.Kt
	if b.Gust != nil {
		strongest = max(strongest, *b.Gust)
	}

	from := b.Between[0]
	turn := (b.Between[1] - from + position.FullCircle) % position.FullCircle

	for by := range turn + 1 {
		if one := end.Across(&distances.Wind{Deg: from + by, Kt: strongest}); one != nil {
			most = max(most, *one, -*one)
		}
	}

	return most
}

// acrossWords are b's where mostAcross isn't 0, e.g. "METAR EDDK: 14 kt from the
// left, 21 in gusts".
func (b *blows) acrossWords(end *distances.EndSums) string {
	side, gust := b.across(end)
	from := "the left"

	switch {
	case b.Any:
		from = "any side"
	case *side > 0 || *side == 0 && *gust > 0:
		from = "the right"
	}

	steady := max(*side, -*side)
	out := b.By + ": " + knots(steady) + " from " + from

	if most := b.mostAcross(end); most > steady {
		out += fmt.Sprintf(", %d in gusts", most)
	}

	return out
}

// toldCross fills in where the crosswind is over the pilot's own limit, 0 for
// none. Unlike the length it goes by each wind that may count: one with more
// from ahead often has more from the side, too.
func (w *worst) toldCross(out *PlanField, limitKt int) {
	if limitKt == 0 {
		return
	}

	ends := out.Sums.Ends
	out.OverCross = make([]*string, len(ends))

	for i := range ends {
		if one := w.on(ends[i].Course); one != nil && one.mostAcross(&ends[i]) > limitKt {
			out.OverCross[i] = new("")

			continue
		}

		out.OverCross[i] = w.otherAcross(&ends[i], limitKt)
	}

	if len(ends) > 0 && out.OverCross[0] == nil && slices.ContainsFunc(w.AtTimes,
		func(b blows) bool {
			return max(b.mostAcross(&ends[0]), b.turnedAcross(&ends[0])) > limitKt
		}) {
		out.CrossForATime = &WorseWind{
			Words: "For a time crosswind may be over your " + knots(limitKt) + ", by the TAF",
			Clear: true,
		}
	}
}

// otherAcross are the words of the wind that is the most across a runway, or may
// be as it turns, nil for none over limitKt.
func (w *worst) otherAcross(end *distances.EndSums, limitKt int) *string {
	var out *string

	most := limitKt

	for i := range w.Winds {
		one := &w.Winds[i]

		if kt := one.mostAcross(end); kt > most {
			out, most = new(one.acrossWords(end)), kt
		}

		if kt := one.turnedAcross(end); kt > most {
			out, most = new(one.By+": up to "+knots(kt)+" across, as it turns "+
				turnsText(one.Between[0], one.Between[1])), kt
		}
	}

	return out
}

// opposite is what is said where the runway taken has the wind from behind and
// none has it from ahead, as those of two sources are against each other: nil
// for another one, or where both are almost straight across, which only a few
// degrees turn from ahead to behind.
func (w *worst) opposite(ends []distances.EndSums, ask *distances.Field) *WorseWind {
	behind := func(e distances.EndSums) bool { return e.HeadKt != nil && *e.HeadKt <= 0 }
	if !behind(ends[0]) || *ends[0].HeadKt == 0 || slices.ContainsFunc(ends,
		func(e distances.EndSums) bool { return !behind(e) }) {
		return nil
	}

	var (
		other *blows
		most  float64
	)

	for i := range w.Winds {
		one := &w.Winds[i]

		alone := *ask
		alone.Wind, alone.Ends = &one.Wind, slices.Clone(ask.Ends)

		for k := range alone.Ends {
			alone.Ends[k].Wind = nil
		}

		head, _ := one.Wind.Ahead(ends[0].Course)
		if head > most && distances.Favoured(&alone) != "" {
			other, most = one, head
		}
	}

	if other == nil {
		return nil
	}

	return w.on(ends[0].Course).against(other, int(math.Round(most))-*ends[0].HeadKt)
}

// against is what is said where the runway taken has b from behind and other
// from ahead, by so many knots in all, nil for nothing.
func (b *blows) against(other *blows, byKt int) *WorseWind {
	// As in worseThan.
	isFar := byKt >= clearlyKt

	switch {
	case b.isOpposite(other):
		return &WorseWind{Words: "Opposite to " + other.of(), Clear: isFar}
	case isFar:
		return &WorseWind{Words: "Headwind in " + other.of(), Clear: true}
	}

	return nil
}

// isOpposite reports whether b blows against other, more than across it.
func (b *blows) isOpposite(other *blows) bool {
	apart := math.Remainder(float64(b.Wind.Deg-other.Wind.Deg), position.FullCircle)

	return math.Abs(apart) > position.FullCircle/4
}

// of is b in a sentence, e.g. "ICON-D2's 270° 12 kt".
func (b *blows) of() string {
	if b.Kt == 0 {
		return "the calm of " + b.Whose
	}

	return b.Whose + "'s " + b.text()
}

// text is b alone, e.g. "270° 12 kt".
func (b *blows) text() string {
	switch {
	case b.Kt == 0:
		return "calm"
	case b.Any:
		return knots(b.Kt) + " from any side"
	}

	// To ten degrees, as the page has a wind.
	deg := (b.Wind.Deg + tenDegrees/2) / tenDegrees * tenDegrees % position.FullCircle
	if deg == 0 {
		deg = position.FullCircle
	}

	return degreesOfWind(deg) + nbsp + knots(b.Kt)
}

// worseThan is what is said of a runway that needs more than in the model's
// wind, in which it is before: nil where it doesn't.
func worseThan(now, before *distances.EndSums, model *blows) *WorseWind {
	worse := rank(now.Verdict) > rank(before.Verdict)
	if !worse && now.NeedM <= before.NeedM {
		return nil
	}

	far := func(a, b *int) bool {
		return a != nil && b != nil && max(*a-*b, *b-*a) >= clearlyKt
	}

	return &WorseWind{
		Words: "Worse than " + model.of(),
		Clear: worse || far(now.HeadKt, before.HeadKt) || far(now.CrossKt, before.CrossKt),
	}
}

// rank is how bad a verdict is.
func rank(v distances.Verdict) int {
	return slices.Index([]distances.Verdict{
		distances.OK, distances.Tight, distances.Short, distances.None,
	}, v)
}

// forATime is what is said where the TAF has a wind for a time only that makes
// the runway taken need more than counted, nil for none: sumsIn gives its sums
// in a wind.
func (w *worst) forATime(
	taken *distances.EndSums, sumsIn func(*distances.Wind) *distances.EndSums,
) *WorseWind {
	if taken.Verdict == distances.None {
		return nil
	}

	most := taken

	for i := range w.AtTimes {
		one := sumsIn(&w.AtTimes[i].Wind)
		if one.Verdict == distances.None {
			return &WorseWind{
				Words: "For a time tailwind beyond the handbook, by the TAF", Clear: true,
			}
		}

		if one.NeedM > most.NeedM {
			most = one
		}
	}

	if most == taken {
		return nil
	}

	words := "For a time it may need " + prose.Thousands(most.NeedM) + nbsp + "m, "
	if most.LeftM < 0 {
		words += "more than there is, "
	}

	return &WorseWind{
		Words: words + "by the TAF", Clear: rank(most.Verdict) > rank(taken.Verdict),
	}
}

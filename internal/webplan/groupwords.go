package webplan

import (
	"math"
	"slices"
	"strconv"
	"strings"

	"github.com/saschagrunert/skydemon-connect/internal/prose"
)

// What is said of the groups of a report, see groups.go: in the order of what
// matters to a pilot.

// telling is what is said of a reading.
type telling struct {
	// Above is that its wind is beside the compass already.
	Above bool
	// All is that what is missing is told: else only what is named is.
	All bool
	// Unread is that the words nobody knows are told.
	Unread bool
}

// words are r's in the order of what matters.
func (r *reading) words(how telling) string {
	var out []string

	for at, tell := range r.tellers() {
		out = append(out, tell(how)...)

		for _, one := range r.Unread {
			if how.Unread && one.At == slot(at) {
				out = append(out, "“"+one.Word+"”")
			}
		}
	}

	return strings.Join(out, ", ")
}

// spoken is a reading in a line: Before is what stands before it, e.g. "At
// times ".
type spoken struct {
	Before string
	Of     *reading
	How    telling
}

// lineOf is a line of readings, and what more is in their text.
func lineOf(all []spoken) string {
	var (
		left   []unread
		rest   reading
		unseen []string
		out    []string
	)

	for _, one := range all {
		left = append(left, one.Of.Unread...)

		for _, name := range one.Of.More {
			rest.also(name)
		}

		unseen = append(unseen, one.Of.unseen()...)
	}

	tell := len(left) <= mostUnread && !slices.ContainsFunc(left, func(u unread) bool {
		return len(u.Word) > longestUnread
	})
	if !tell {
		rest.also("words not read")
	}

	for _, one := range all {
		one.How.Unread = tell

		if text := one.Of.words(one.How); text != "" {
			out = append(out, one.Before+text)
		}
	}

	if len(unseen) > 0 {
		out = append(out, "Not measured: "+strings.Join(unseen, ", "))
	}

	if len(rest.More) > 0 {
		out = append(out, "More: "+strings.Join(rest.More, ", "))
	}

	return strings.Join(out, ". ")
}

// tellers are what say what is known at each slot.
func (r *reading) tellers() []func(telling) []string {
	const shear = "wind shear"

	return []func(telling) []string{
		slotWind:    r.windTold,
		slotSight:   r.sightTold,
		slotWeather: r.weatherTold,
		slotRecent:  func(telling) []string { return weatherTexts(r.Recent, "recently ") },
		slotClouds:  r.cloudsTold,
		slotShear: func(telling) []string {
			if r.Shear {
				return []string{shear}
			}

			return nil
		},
		slotTemp:     func(telling) []string { return named(r.Temp) },
		slotPressure: func(telling) []string { return named(r.Pressure) },
	}
}

func (r *reading) sightTold(how telling) []string {
	switch {
	case r.CAVOK:
		return []string{"CAVOK"}
	case r.Sight == nil && how.All:
		return []string{"visibility not read"}
	}

	return r.Sight
}

func named(text string) []string {
	if text == "" {
		return nil
	}

	return []string{text}
}

func (r *reading) windTold(how telling) []string {
	switch {
	case r.Wind == nil && how.All:
		return []string{"wind not read"}
	case r.Wind == nil:
		return nil
	case how.Above && r.Wind.shown():
		return append([]string{"wind as above"}, named(r.Turns)...)
	}

	return append([]string{r.Wind.words()}, named(r.Turns)...)
}

func (r *reading) weatherTold(how telling) []string {
	if !how.All && !r.CAVOK && r.Weather != nil && len(r.Weather) == 0 {
		return []string{"weather ends"}
	}

	return weatherTexts(slices.DeleteFunc(slices.Clone(r.Weather), func(one phenomenon) bool {
		return one.Text == weatherUnseen
	}), "")
}

// weatherUnseen is the weather of a station that can't tell any.
const weatherUnseen = "weather not known"

// unseen is what an automatic station says that it has no sensor for: no fact
// of its own, as it says so each time.
func (r *reading) unseen() []string {
	var out []string

	if slices.ContainsFunc(r.Weather, func(one phenomenon) bool {
		return one.Text == weatherUnseen
	}) {
		out = append(out, "weather")
	}

	if slices.ContainsFunc(r.Clouds, func(one layer) bool { return one.Unsure }) {
		out = append(out, "CB")
	}

	return out
}

// cloudsTold are the clouds up to the ceiling, and all of thunderstorms.
func (r *reading) cloudsTold(how telling) []string {
	switch {
	case r.CAVOK:
		return nil
	case r.Sky != "":
		return []string{r.Sky}
	case r.Clouds == nil && how.All:
		return []string{"clouds not read"}
	}

	return r.cloudsTo(r.ceiling())
}

// cloudsTo are those up to a height, in feet, and those that go on above it.
func (r *reading) cloudsTo(ceiling int) []string {
	var out []string

	for i := range r.Clouds {
		one := &r.Clouds[i]

		if one.Kind != "" || one.Ft == nil || *one.Ft <= ceiling {
			out = append(out, one.words())
		}
	}

	return out
}

// ceiling is how high r's is, in feet, far above all for none.
func (r *reading) ceiling() int {
	out := math.MaxInt

	for i := range r.Clouds {
		if one := &r.Clouds[i]; one.ceils() && one.Ft != nil {
			out = min(out, *one.Ft)
		}
	}

	return out
}

// weatherTexts are those of all, each behind what stands before it.
func weatherTexts(all []phenomenon, before string) []string {
	out := make([]string, 0, len(all))
	for _, one := range all {
		out = append(out, before+one.Text)
	}

	return out
}

// falls is what falls of all that matters most.
func falls(all []phenomenon) falling {
	out := fallsNothing
	for _, one := range all {
		out = max(out, one.Falls)
	}

	return out
}

// words are w's, e.g. "240° 18 kt, gusts 35".
func (w *blowing) words() string {
	var out string

	switch {
	case w.Kt == nil:
		return "wind not known"
	case *w.Kt == 0:
		out = "calm"
	case w.Any:
		out = "variable" + nbsp + w.speed()
	case w.From == nil:
		out = w.speed() + ", direction not known"
	default:
		out = degreesOfWind(*w.From) + nbsp + w.speed()
	}

	if w.Gust == nil {
		return out
	}

	return out + ", gusts" + nbsp + overText(w.GustOver) + strconv.Itoa(*w.Gust)
}

func (w *blowing) speed() string { return overText(w.Over) + knots(*w.Kt) }

func knots(kt int) string { return strconv.Itoa(kt) + nbsp + "kt" }

// shown reports whether the page has all of w beside the compass where it
// counts there: it leaves out gusts of little more than their wind.
func (w *blowing) shown() bool {
	return w.Gust == nil || *w.Gust-*w.Kt >= gustyKt && *w.Kt > 0 && !w.GustOver
}

func overText(over bool) string {
	if over {
		return "over" + nbsp
	}

	return ""
}

func degreesOfWind(deg int) string {
	text := strconv.Itoa(deg)

	return strings.Repeat("0", max(3-len(text), 0)) + text + "°" //nolint:mnd // of three digits
}

// name is what l is, e.g. "few clouds" or "broken CB".
func (l *layer) name() string {
	switch {
	case l.Kind != "":
		return strings.TrimSpace(l.Amount + " " + l.Kind)
	case l.Amount == overcast || l.Amount == vertical:
		return l.Amount
	}

	return strings.TrimSpace(l.Amount + " clouds")
}

func (l *layer) words() string {
	name, unknown := l.name(), l.Amount+l.Kind == ""

	switch {
	case l.Ft == nil && (unknown || l.Amount == vertical):
		return name + " not known"
	case l.Ft == nil:
		return name + ", height not known"
	case *l.Ft == 0:
		return name + " below" + nbsp + "100" + nbsp + "ft"
	}

	name += " " + prose.Thousands(*l.Ft) + nbsp + "ft"
	if unknown {
		return name + ", amount not known"
	}

	return name
}

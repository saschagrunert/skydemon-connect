package webplan

import (
	"regexp"
	"slices"
	"strings"
	"time"
)

// A TAF, and what of it applies at a time, see reports.go.

const (
	// mostTAF is the longest text of a TAF taken, and mostParts how many parts
	// it has at most: far more than a real one.
	mostTAF   = 1600
	mostParts = 24
	// longestTAF is how long one is for at most.
	longestTAF = 2 * oneDay
	// tafEarly is how long before its start a TAF counts, by its first part:
	// it is made that long before.
	tafEarly = 2 * time.Hour

	oneDay = 24 * time.Hour

	clockLayout = "15:04Z"

	groupTempo = "TEMPO"
)

// partKind is what a part of a TAF does to what is before it.
type partKind int

const (
	// partFrom begins anew, as the first part does, partBecoming changes it by
	// its end for good, and partAtTimes for a time only.
	partFrom partKind = iota
	partBecoming
	partAtTimes
	partRemarks
)

// tafPart is a part of a TAF.
type tafPart struct {
	Kind partKind
	// Text is it as sent.
	Text     string
	From, To time.Time
	// Before is what the page says before a partAtTimes, e.g. "At times ".
	Before string
	Says   *reading
}

// taf is a TAF.
type taf struct {
	From, To time.Time
	Parts    []tafPart
	// Unsure is that not all of its times could be read: then only its text is
	// shown, as nobody knows what of it applies when.
	Unsure bool
}

var (
	hoursRE  = regexp.MustCompile(`^(\d{2})(\d{2})/(\d{2})(\d{2})$`)
	issuedRE = regexp.MustCompile(`^\d{6}Z$`)
	beginsRE = regexp.MustCompile(`^(?:FM\d.*|BECMG|TEMPO|INTER|PROB.*|RMK)$`)
	fromRE   = regexp.MustCompile(`^FM(\d{2})(\d{2})(\d{2})$`)
	chanceRE = regexp.MustCompile(`^PROB([34]0)$`)
)

// readTAF is the TAF of a station that came at got, false for a text that
// isn't one of it, or that says there is none.
func readTAF(station, text string, got time.Time) (*taf, bool) {
	words, ok := reportWords(text, mostTAF)
	if !ok {
		return nil, false
	}

	head := 0
	for head < len(words) && slices.Contains([]string{"TAF", "AMD", "COR"}, words[head]) {
		head++
	}

	// Its station, when it was made, and for when it is: those of the United
	// States may come without the word before.
	if !isHead(words[head:], station) || isNone(words) {
		return nil, false
	}

	const more = 3

	out := &taf{}

	out.From, out.To, ok = hoursOf(words[head+more-1], got)
	starts := partStarts(words, head+more)

	if !ok || len(starts) > mostParts {
		return nil, false
	}

	out.read(words, head+more, starts)

	return out, true
}

// isHead reports whether words begin a TAF of the station, and go on.
func isHead(words []string, station string) bool {
	const more = 3

	return len(words) > more && words[0] == station && issuedRE.MatchString(words[1])
}

// isNone reports whether a report says that there is none.
func isNone(words []string) bool {
	return slices.Contains(words, "NIL") || slices.Contains(words, "CNL")
}

// reportWords are those of a report, false where it is longer or has other
// characters than one.
func reportWords(text string, most int) ([]string, bool) {
	if len(text) > most || strings.ContainsFunc(text, func(c rune) bool {
		return (c < ' ' || c > '~') && c != '\n' && c != '\r'
	}) {
		return nil, false
	}

	return strings.Fields(strings.TrimRight(strings.ToUpper(text), "= \r\n")), true
}

// partStarts is where each part of a TAF begins whose head has so many words: the
// first has that, too.
func partStarts(words []string, head int) []int {
	out := []int{0}

	for i := head; i < len(words); i++ {
		if !beginsRE.MatchString(words[i]) {
			continue
		}

		// "PROB30 TEMPO" is one.
		if last := out[len(out)-1]; last == i-1 && words[i] == groupTempo &&
			chanceRE.MatchString(words[last]) {
			continue
		}

		out = append(out, i)

		if words[i] == remarks {
			break
		}
	}

	return out
}

// read reads the parts that begin at starts, the first of which has the head.
func (t *taf) read(words []string, head int, starts []int) {
	for i, start := range starts {
		end := len(words)
		if i+1 < len(starts) {
			end = starts[i+1]
		}

		part, says, ok := tafPart{Kind: partFrom, From: t.From, To: t.To}, words[head:end], true
		if i > 0 {
			part, says, ok = t.partOf(words[start:end])
		}

		// Times within its groups are those of a part that nobody knows.
		t.Unsure = t.Unsure || !ok || slices.ContainsFunc(says, hoursRE.MatchString)

		part.Text = strings.Join(words[start:end], " ")
		part.Says = readGroups(says)
		t.Parts = append(t.Parts, part)
	}
}

// partOf is a part by the words it begins with, with those behind them, and
// reports whether its times could be read. Of remarks there are none.
func (t *taf) partOf(words []string) (tafPart, []string, bool) {
	if m := fromRE.FindStringSubmatch(words[0]); m != nil {
		return t.fromOf(m), words[1:], t.has(m)
	}

	kind, before, count := beginOf(words)

	out := tafPart{Kind: kind, From: t.From, To: t.To, Before: before}
	if kind == partRemarks {
		return out, nil, true
	}

	words = words[count:]
	if count == 0 || len(words) == 0 {
		return out, words, false
	}

	var ok bool

	out.From, out.To, ok = hoursOf(words[0], t.From)

	return out, words[1:], ok && t.overlaps(&out)
}

// beginOf is what the first words of a part make of it, but for FM's, what the
// page says before it, and how many words these are, 0 for ones not known.
func beginOf(words []string) (partKind, string, int) {
	switch words[0] {
	case remarks:
		return partRemarks, "", 1
	case "BECMG":
		return partBecoming, "", 1
	case groupTempo, "INTER":
		return partAtTimes, "At times ", 1
	}

	chance := chanceRE.FindStringSubmatch(words[0])
	if chance == nil {
		return partAtTimes, "", 0
	}

	before, both := chance[1]+nbsp+"% chance", []string{words[0], groupTempo}
	if len(words) > len(both) && words[1] == groupTempo {
		return partAtTimes, before + " at times ", len(both)
	}

	return partAtTimes, before, 1
}

// overlaps reports whether a part is for a time of t.
func (t *taf) overlaps(part *tafPart) bool {
	return part.From.Before(t.To) && part.To.After(t.From)
}

// fromOf is the part of a group like FM201500 by its day, hour and minute, and
// has reports whether there is that time in t.
func (t *taf) fromOf(m []string) tafPart {
	from, _ := dayNear(numberOf(m[1]), numberOf(m[2]), t.From)

	return tafPart{
		Kind: partFrom, From: from.Add(time.Duration(numberOf(m[3])) * time.Minute), To: t.To,
	}
}

func (t *taf) has(m []string) bool {
	_, ok := dayNear(numberOf(m[1]), numberOf(m[2]), t.From)
	from := t.fromOf(m).From

	return ok && isMinute(numberOf(m[3])) && !from.Before(t.From) && from.Before(t.To)
}

func isMinute(n int) bool { return n < int(time.Hour/time.Minute) }

// hoursOf are the times of a group like 2012/2118, the nearest ones to a time.
func hoursOf(word string, near time.Time) (time.Time, time.Time, bool) {
	parts := hoursRE.FindStringSubmatch(word)
	if parts == nil {
		return time.Time{}, time.Time{}, false
	}

	from, ok := dayNear(numberOf(parts[1]), numberOf(parts[2]), near)
	// The first such one after its start: a month has 28 days at least.
	to, too := dayNear(numberOf(parts[3]), numberOf(parts[4]), from.Add(oneDay))

	return from, to, ok && too && to.After(from) && to.Sub(from) <= longestTAF
}

// dayNear is the hour of a day of a month that is nearest to a time: hour 24 is
// the end of it. false is none, e.g. on 31 February.
func dayNear(day, hour int, near time.Time) (time.Time, bool) {
	var (
		out   time.Time
		found bool
	)

	near = near.UTC()

	for months := -1; months <= 1; months++ {
		one := time.Date(near.Year(), near.Month()+time.Month(months), day, 0, 0, 0, 0, time.UTC)
		if one.Day() != day {
			continue
		}

		one = one.Add(time.Duration(hour) * time.Hour)
		if !found || one.Sub(near).Abs() < out.Sub(near).Abs() {
			out, found = one, true
		}
	}

	return out, found && time.Duration(hour)*time.Hour <= oneDay
}

// reaches reports whether t says something of a time.
func (t *taf) reaches(at time.Time) bool {
	return !at.Before(t.From.Add(-tafEarly)) && !at.After(t.To)
}

// tafAt is what a TAF says of a time.
type tafAt struct {
	// Steady is what holds then, Becoming what it becomes meanwhile, and
	// AtTimes what is only temporary.
	Steady            *reading
	Becoming, AtTimes []*tafPart
	// Marked are the parts all of that is of.
	Marked []bool
}

// at is what t says of a time, which it reaches: nothing where its times
// aren't sure.
func (t *taf) at(when time.Time) *tafAt {
	out := &tafAt{Marked: make([]bool, len(t.Parts))}
	if t.Unsure {
		return out
	}

	base := 0

	for i := range t.Parts {
		if one := &t.Parts[i]; one.Kind == partFrom && !one.From.After(when) {
			base = i
		}
	}

	out.Marked[base] = true
	out.Steady = t.Parts[base].Says.clone()

	for i := base + 1; i < len(t.Parts); i++ {
		out.Marked[i] = out.take(&t.Parts[i], when)
	}

	// What is never read is said to be there.
	if t.Parts[len(t.Parts)-1].Kind == partRemarks {
		out.Steady.also("remarks")
	}

	return out
}

// take puts a part behind the one that a time is in into a, and reports whether
// it applies then.
func (a *tafAt) take(part *tafPart, when time.Time) bool {
	during := !when.Before(part.From) && when.Before(part.To)

	switch {
	case part.Kind == partAtTimes && during:
		a.AtTimes = append(a.AtTimes, part)
	case part.Kind == partBecoming && during:
		a.Becoming = append(a.Becoming, part)
	case part.Kind == partBecoming && !when.Before(part.To):
		a.Steady.change(part.Says)
	default:
		return false
	}

	return true
}

// words are a's: above is that its steady wind is beside the compass.
func (a *tafAt) words(above bool) string {
	if a.Steady == nil {
		return "not all of its times read, see the text"
	}

	all := []spoken{{Of: a.Steady, How: telling{All: true, Above: above}}}

	for _, one := range a.Becoming {
		all = append(all, spoken{Before: "By " + one.To.Format(clockLayout) + " ", Of: one.Says})
	}

	for _, one := range a.AtTimes {
		all = append(all, spoken{Before: one.before(), Of: one.Says})
	}

	return lineOf(all)
}

// before is what stands before p's words, "30 % chance of rain".
func (p *tafPart) before() string {
	switch {
	case !strings.HasSuffix(p.Before, "chance"):
		return p.Before
	case p.Says.Wind == nil && p.Says.Sight == nil && len(p.Says.Weather) > 0 &&
		(len(p.Says.Unread) == 0 || p.Says.Unread[0].At != slotWind):
		return p.Before + " of "
	}

	return p.Before + ": "
}

// winds are those that a flight may have for sure: the steady one, and what it
// becomes meanwhile.
func (a *tafAt) winds() []*blowing {
	if a.Steady == nil {
		return nil
	}

	out := []*blowing{a.Steady.Wind}
	for _, one := range a.Becoming {
		out = append(out, one.Says.Wind)
	}

	return slices.DeleteFunc(out, func(w *blowing) bool { return w == nil })
}

// falls is what falls by a, also at times.
func (a *tafAt) falls() falling {
	if a.Steady == nil {
		return fallsNothing
	}

	out := falls(a.Steady.Weather)
	for _, one := range slices.Concat(a.Becoming, a.AtTimes) {
		out = max(out, falls(one.Says.Weather))
	}

	return out
}

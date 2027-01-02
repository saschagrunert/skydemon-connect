package webplan

import (
	"cmp"
	"math"
	"slices"
	"strconv"
	"strings"
	"time"
)

// The hours of an airfield in the file of airports are its times with a comma
// between them, and behind a semicolon what is so at all others: "?" where one
// has to ask first then, and "+" where the AIP has more to say than is here. Each
// time is, with a space between them: its season, "-" for all year or from a day
// to another one, e.g. "0401-E", of which "S" and "E" are the start and the end of
// summer time; its days, "*" for all, or those of the week, 1 for Monday, with "W"
// for those but holidays up to Friday and "H" for holidays; its start and its end,
// in UTC, e.g. "0800/SS+30", "1830<SS" for the earlier of both or "1700>SS" for
// the later one; and its mark, if it has any: "?" where one has to ask first, "~"
// where nobody here knows what is so then, and before either "L" where a clock's
// time is an hour less in summer.
const (
	anyDay      = "*"
	allYear     = "-"
	holidayMark = "H"
	workdayMark = "W"
	askMark     = "?"
	unclearMark = "~"
	summerMark  = "L"
	moreMark    = "+"
	afterAll    = ";"
	sheetParts  = 3
	daysPerWeek = 7
	day         = 24 * time.Hour
)

// timesheet is a time of an airfield's hours.
type timesheet struct {
	// From and Until are the days of its season, both of it, as in the file,
	// each "" for all year.
	From, Until string
	Days        string
	Start, End  string
	State       HoursState
	// Summer is whether its clock times are an hour less in summer.
	Summer bool
}

// timesheets are an airfield's hours: Others is whether one may ask at all other
// times, and More whether the AIP says more.
type timesheets struct {
	All          []timesheet
	Others, More bool
}

// timesheetsOf reads an airfield's hours, nil for none or some that can't be read.
func timesheetsOf(text string) *timesheets {
	if text == "" {
		return nil
	}

	all, after, _ := strings.Cut(text, afterAll)
	out := &timesheets{
		All: nil, Others: strings.Contains(after, askMark), More: strings.Contains(after, moreMark),
	}

	for one := range strings.SplitSeq(all, ",") {
		read, ok := timesheetOf(one)
		if !ok {
			return nil
		}

		out.All = append(out.All, read)
	}

	return out
}

// timesheetOf reads one of its times.
func timesheetOf(text string) (timesheet, bool) {
	parts := strings.Split(text, " ")
	if len(parts) < sheetParts || len(parts) > sheetParts+1 {
		return timesheet{}, false
	}

	out := timesheet{
		From: "", Until: "", Days: parts[1], Start: "", End: "", State: HoursOpen, Summer: false,
	}

	var fromTo, startEnd bool

	out.Start, out.End, startEnd = strings.Cut(parts[2], "/")
	if parts[0] == allYear {
		fromTo = true
	} else {
		out.From, out.Until, fromTo = strings.Cut(parts[0], "-")
	}

	if len(parts) > sheetParts {
		mark, isSummer := strings.CutPrefix(parts[sheetParts], summerMark)
		out.Summer = isSummer

		switch mark {
		case askMark:
			out.State = HoursAsk
		case unclearMark:
			out.State = HoursUnclear
		}
	}

	return out, startEnd && fromTo
}

// opens reports whether a is open in the season of a day without asking.
func (a *timesheets) opens(date time.Time) bool {
	return slices.ContainsFunc(a.All, func(o timesheet) bool {
		return o.State == HoursOpen && o.inSeason(date)
	})
}

// others is what is so at all times that a has none for.
func (a *timesheets) others() HoursState {
	if a.Others {
		return HoursAsk
	}

	return HoursShut
}

// hoursPart is a time of a day with what is so then.
type hoursPart struct {
	From, To time.Time
	State    HoursState
}

// has reports whether at is in s, whose end isn't.
func (s *hoursPart) has(at time.Time) bool { return !at.Before(s.From) && at.Before(s.To) }

// on are the spans of a day, by UTC, at a place, one after the other from its
// start to its end: of several times at once the shortest counts, as one of all
// day is told beside what is otherwise in a part of it.
func (a *timesheets) on(date time.Time, lat, lon float64) []hoursPart {
	date = date.UTC().Truncate(day)
	until := date.Add(day)

	var times []hoursPart

	// One of the day before may last until after midnight.
	for _, from := range []time.Time{date.Add(-day), date} {
		for _, one := range a.in(from) {
			if its, ok := one.at(from, lat, lon); ok {
				times = append(times, its)
			}
		}
	}

	edges := edgesOf(times, date, until)

	var out []hoursPart

	for i := range len(edges) - 1 {
		one := hoursPart{From: edges[i], To: edges[i+1], State: a.stateAt(times, edges[i])}
		if last := len(out) - 1; last >= 0 && out[last].State == one.State {
			out[last].To = one.To
		} else {
			out = append(out, one)
		}
	}

	return out
}

// edgesOf are a time and a later one with all starts and ends between them.
func edgesOf(times []hoursPart, from, until time.Time) []time.Time {
	out := []time.Time{from, until}

	for _, one := range times {
		for _, edge := range []time.Time{one.From, one.To} {
			if edge.After(from) && edge.Before(until) {
				out = append(out, edge)
			}
		}
	}

	slices.SortFunc(out, time.Time.Compare)

	return slices.Compact(out)
}

// stateAt is what is so at a time by the shortest of times that has it, and where
// two are as long by the one that says less.
func (a *timesheets) stateAt(times []hoursPart, when time.Time) HoursState {
	best := a.others()
	shortest := time.Duration(math.MaxInt64)
	// The one that says less first.
	order := []HoursState{HoursUnclear, HoursAsk, HoursOpen}

	for _, one := range times {
		long := one.To.Sub(one.From)
		if one.has(when) && (long < shortest || long == shortest &&
			slices.Index(order, one.State) < slices.Index(order, best)) {
			best, shortest = one.State, long
		}
	}

	return best
}

// in are the times of a that are of a day: on a holiday those for holidays, where
// there are any, and not those of its day of the week.
func (a *timesheets) in(date time.Time) []timesheet {
	var out []timesheet

	holiday := isHoliday(date)
	hasOwn := false

	for _, one := range a.All {
		if one.inSeason(date) {
			out = append(out, one)
			hasOwn = hasOwn || strings.Contains(one.Days, holidayMark)
		}
	}

	return slices.DeleteFunc(out, func(one timesheet) bool {
		if holiday && hasOwn {
			return one.Days != anyDay && !strings.Contains(one.Days, holidayMark)
		}

		return !one.isOn(date.Weekday(), holiday)
	})
}

// isOn reports whether s is of a day of the week, a holiday or not.
func (s *timesheet) isOn(weekday time.Weekday, isHoliday bool) bool {
	// Monday is 1 and Sunday 7.
	number := int(weekday+daysPerWeek-1)%daysPerWeek + 1
	isWork := number <= int(time.Friday) && !isHoliday

	return s.Days == anyDay || strings.Contains(s.Days, strconv.Itoa(number)) ||
		isWork && strings.Contains(s.Days, workdayMark)
}

// inSeason reports whether a day is in o's: of one until the change of the clocks
// that isn't, as it is the first of the next one.
func (s *timesheet) inSeason(date time.Time) bool {
	if s.From == "" {
		return true
	}

	from, until := seasonDay(s.From, date.Year()), seasonDay(s.Until, date.Year())
	day := date.Format(monthDay)
	before := day <= until

	if s.Until == "S" || s.Until == "E" {
		before = day < until
	}

	if from <= until {
		return day >= from && before
	}

	return day >= from || before
}

// monthDay is how the file has a day of the year.
const monthDay = "0102"

// seasonDay is a day of a season in a year as monthDay has it.
func seasonDay(text string, year int) string {
	switch text {
	case "S":
		return lastSunday(year, time.March).Format(monthDay)
	case "E":
		return lastSunday(year, time.October).Format(monthDay)
	}

	return text
}

// lastSunday is that of a month of 31 days, on which Europe changes its clocks.
func lastSunday(year int, month time.Month) time.Time {
	const last = 31

	at := time.Date(year, month, last, 0, 0, 0, 0, time.UTC)

	return at.AddDate(0, 0, -int(at.Weekday()))
}

// isSummer reports whether Europe has summer time on a day.
func isSummer(date time.Time) bool {
	return !date.Before(lastSunday(date.Year(), time.March)) &&
		date.Before(lastSunday(date.Year(), time.October))
}

// at is o on a day at a place, not ok where it can't be told, e.g. as the sun
// doesn't set there.
func (s *timesheet) at(date time.Time, lat, lon float64) (hoursPart, bool) {
	from, hasFrom := s.edge(s.Start, date, lat, lon)
	until, hasUntil := s.edge(s.End, date, lat, lon)

	if !until.After(from) && !strings.Contains(s.End, "S") {
		until = until.Add(day)
	}

	return hoursPart{From: from, To: until, State: s.State},
		hasFrom && hasUntil && until.After(from)
}

// edge is the start or the end of o on a day.
func (s *timesheet) edge(text string, date time.Time, lat, lon float64) (time.Time, bool) {
	i := strings.IndexAny(text, "<>")
	if i < 0 {
		if strings.HasPrefix(text, "S") {
			return sunEdge(text, date, lat, lon)
		}

		return s.clock(text, date)
	}

	clock, hasClock := s.clock(text[:i], date)
	sun, hasSun := sunEdge(text[i+1:], date, lat, lon)

	if clock.Before(sun) == (text[i] == '<') {
		return clock, hasClock && hasSun
	}

	return sun, hasClock && hasSun
}

// clock is a time of a day by the clock.
func (s *timesheet) clock(text string, date time.Time) (time.Time, bool) {
	const digits = 2

	if len(text) != digits+digits {
		return date, false
	}

	hours, hoursErr := strconv.Atoi(text[:digits])
	mins, minsErr := strconv.Atoi(text[digits:])

	if s.Summer && isSummer(date) {
		hours--
	}

	return date.Add(time.Duration(hours)*time.Hour + time.Duration(mins)*time.Minute),
		cmp.Or(hoursErr, minsErr) == nil
}

// sunEdge is a time of a day by the sun, e.g. "SS+30" or "SR".
func sunEdge(text string, date time.Time, lat, lon float64) (time.Time, bool) {
	const event = 2

	// It is dark at either midnight where the file has hours, in Germany.
	midnight, isRise := date.Add(day), strings.HasPrefix(text, "SR")
	if isRise {
		midnight = date
	}

	mins := 0

	if len(text) > event {
		var err error

		mins, err = strconv.Atoi(text[event:])
		if err != nil {
			return date, false
		}
	}

	dark, ok := nightAt(lat, lon, midnight)

	turn := dark.Sunset
	if isRise {
		turn = dark.Sunrise
	}

	return turn.Add(time.Duration(mins) * time.Minute), ok && !turn.IsZero()
}

// isHoliday reports whether a day is a holiday in all of Germany, whose airfields
// alone have hours here. Those of a state are in no data.
func isHoliday(date time.Time) bool {
	switch date.Format(monthDay) {
	case "0101", "0501", "1003", "1225", "1226":
		return true
	}

	// Good Friday, Easter Monday, Ascension Day and Whit Monday.
	since := int(date.Sub(easter(date.Year())) / day)

	return slices.Contains([]int{-2, 1, 39, 50}, since)
}

// easter is Easter Sunday of a year, by the anonymous Gregorian algorithm.
//
//nolint:mnd // its own numbers, each once
func easter(year int) time.Time {
	a, b, c := year%19, year/100, year%100
	d := (19*a + b - b/4 - (b-(b+8)/25+1)/3 + 15) % 30
	e := (32 + 2*(b%4) + 2*(c/4) - d - c%4) % 7
	sum := d + e - 7*((a+11*d+22*e)/451) + 114

	return time.Date(year, time.Month(sum/31), sum%31+1, 0, 0, 0, 0, time.UTC)
}

// told are the hours of an airfield at a place as the page has them, on the day a
// flight is there, at, or for a nil one today. It is nil for none known.
func (a *timesheets) told(when *time.Time, today time.Time, lat, lon float64) *FieldHours {
	if a == nil {
		return nil
	}

	date := today
	if when != nil {
		date = *when
	}

	spans := a.on(date, lat, lon)
	start := spans[0].From
	out := &FieldHours{
		Day: start.UnixMilli(), Spans: []HoursSpan{}, At: nil, State: "", Look: false, Words: "",
		More: a.More,
	}

	for _, one := range spans {
		out.Spans = append(out.Spans, HoursSpan{
			From: minuteOf(one.From, start), To: minuteOf(one.To, start), State: one.State,
		})
	}

	if when == nil {
		return out
	}

	// One of them has it, as they are all of its day.
	i := slices.IndexFunc(spans, func(s hoursPart) bool { return s.has(*when) })

	out.At = new(minuteOf(*when, start))
	out.State, out.Words = spans[i].State, hoursWords(spans, i)
	out.Look = out.State == HoursShut || out.State == HoursAsk && a.opens(start)

	return out
}

// minuteOf is a time in minutes from the start of its day.
func minuteOf(at, start time.Time) int { return int(at.Sub(start) / time.Minute) }

// hoursWords are those of the span i of a day's.
func hoursWords(spans []hoursPart, i int) string {
	opens, shuts, all := "Opens", "Closed from", "Closed"

	switch spans[i].State {
	case HoursUnclear:
		return "Hours in the AIP"
	case HoursOpen:
		if i == len(spans)-1 {
			return "Open"
		}

		return "Open to " + zulu(spans[i].To)
	case HoursAsk:
		opens, shuts, all = "PPR before", "PPR from", "PPR"
	case HoursShut:
	}

	for _, one := range slices.Backward(spans[:i]) {
		if one.State == HoursOpen {
			return shuts + " " + zulu(one.To)
		}
	}

	for _, one := range spans[i:] {
		if one.State == HoursOpen {
			return opens + " " + zulu(one.From)
		}
	}

	return all
}

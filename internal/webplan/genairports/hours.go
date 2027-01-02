package main

import (
	"cmp"
	"regexp"
	"slices"
	"strconv"
	"strings"
)

// The hours of DFS's airfields as the file has them, see webplan's hoursOf, a
// comma between two times, each of the season, the days and the time of day, and
// of a mark where it isn't simply open then.
const (
	allYear = "-"
	anyDay  = "*"
	// whole is all of a day, in DFS's hours also as noDay.
	whole = "0000/2400"
	noDay = "0000/0000"
	// markAsk is for a time at which one has to ask first, and markUnclear for
	// one that DFS has in words that nothing here reads.
	markAsk     = "?"
	markUnclear = "~"
	// markSummer is for one whose clock times are an hour less in summer, as UTC
	// has them. It stands before the others.
	markSummer = "L"
	// afterAll begins what is so at all other times: markAsk, and markMore
	// where DFS has more to say than is here.
	afterAll = ";"
	markMore = "+"
)

// aixmNote is a text of AIXM's.
type aixmNote struct {
	About string `xml:"propertyName"`
	Text  string `xml:"translatedNote>LinguisticNote>note"`
}

// aixmSheet is a time of an airfield's as AIXM has it: from a day of the year to
// another one, on a day of the week, or from one to another one.
type aixmSheet struct {
	From     string     `xml:"startDate"`
	To       string     `xml:"endDate"`
	Day      string     `xml:"day"`
	DayTo    string     `xml:"dayTil"`
	Starts   string     `xml:"startTime"`
	StartsAt string     `xml:"startEvent"`
	StartsBy string     `xml:"startTimeRelativeEvent"`
	StartIs  string     `xml:"startEventInterpretation"`
	Ends     string     `xml:"endTime"`
	EndsAt   string     `xml:"endEvent"`
	EndsBy   string     `xml:"endTimeRelativeEvent"`
	EndIs    string     `xml:"endEventInterpretation"`
	Summer   string     `xml:"daylightSavingAdjust"`
	Notes    []aixmNote `xml:"annotation>Note"`
}

// aixmAirfield is an airfield of DFS's.
type aixmAirfield struct {
	Code   string      `xml:"locationIndicatorICAO"`
	Type   string      `xml:"type"`
	Sheets []aixmSheet `xml:"availability>AirportHeliportAvailability>timeInterval>Timesheet"`
	Notes  []aixmNote  `xml:"availability>AirportHeliportAvailability>annotation>Note"`
}

// What DFS's notes say beside a time: that one has to ask first then, or so at
// all others, or on a day that it isn't of. PPR is "prior permission required",
// O/R "on request" and O/T "other times".
var (
	askRE   = regexp.MustCompile(`^\(?(?:(?:un)?attended )?(?:PPR|O/R)(?: \d+ *HR?)?\)?[;,.]?$`)
	otherRE = regexp.MustCompile(`(?i)^(?:(?:und/and|attended,|Sun and) )?` +
		`(?:O/T|other times:?)(?: \d+ HR)? (?:PPR|O/R)(?: \d+ HR)?[;,.]?$`)
	dayRE     = regexp.MustCompile(`^(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun)(?:–\pL{3})? PPR[;,.]?$`)
	nothingRE = regexp.MustCompile(`^(?:attended|GLD \(P\))$`)
	bothRE    = regexp.MustCompile(`^PPR, (?:und/and )?O/T PPR$`)
	// asksRE begins a longer one that is of its own time, but not where that of
	// another one follows, and restRE is in one that tells of the others, too.
	asksRE    = regexp.MustCompile(`^(?:PPR|O/R)(?:\W|$)`)
	elsewhere = regexp.MustCompile(`^PPR (?:\d{4}\b|vor\b|nach\b)`)
	restRE    = regexp.MustCompile(`(?i)\b(?:O/T|other times)\b.*\b(?:PPR|O/R)\b`)
	// wordsRE begins one that has the time itself, in place of all of a day: until
	// the sunset, or the end of the twilight, and then mostly "MAX" a clock's time,
	// each of those with that in summer in brackets, or without.
	wordsRE = regexp.MustCompile(`^(\d{4})(?: (\()\d{4}\))? – (SS\+30|SS|ECET)` +
		`(?: MAX (\d{4})(?: \(\d{4}\))?)?(?:$|\n)`)
	generalRE  = regexp.MustCompile(`^PPR(?: unattended)?\s*(?:$|[;.(\n])`)
	sheetDayRE = regexp.MustCompile(`^(\d\d)-(\d\d)$`)
	clockRE    = regexp.MustCompile(`^(\d\d):(\d\d)$`)
)

// sheet is a time as the file has it.
type sheet struct{ Season, Days, Window, Mark string }

// hoursOf are the hours of a as the file has them, "" for none.
func (a *aixmAirfield) hoursOf() string {
	sheets, rest := a.sheets()

	for _, text := range a.notes() {
		isAll := askRE.MatchString(text) || otherRE.MatchString(text)
		rest.More = rest.More || !isAll

		if len(a.Sheets) > 0 {
			rest.Others = rest.Others || isAll || restRE.MatchString(text)

			continue
		}

		mark := markUnclear
		if isAll || generalRE.MatchString(text) {
			mark = markAsk
		}

		sheets = append(sheets, sheet{allYear, anyDay, whole, mark})
	}

	if len(sheets) == 0 {
		return ""
	}

	return strings.Join(joinedDays(sheets), ",") + rest.text()
}

// notes are those on its times: the others are of the aircraft that may come.
func (a *aixmAirfield) notes() []string {
	var out []string

	for _, note := range a.Notes {
		if note.About == "timeInterval" {
			out = append(out, strings.TrimSpace(note.Text))
		}
	}

	return out
}

// sheets are a's times, with what the notes of all of them say.
func (a *aixmAirfield) sheets() ([]sheet, says) {
	out, rest := make([]sheet, 0, len(a.Sheets)), says{Others: false, More: false}

	for i := range a.Sheets {
		one, more := a.Sheets[i].read()
		out = append(out, one)
		rest = says{Others: rest.Others || more.Others, More: rest.More || more.More}
	}

	return out, rest
}

// says is what a note has for more than its own time: whether one has to ask at
// all others, and whether there is more to it than that.
type says struct{ Others, More bool }

// text is s as the file has it, "" for neither.
func (s says) text() string {
	out := ""
	if s.Others {
		out += markAsk
	}

	if s.More {
		out += markMore
	}

	if out == "" {
		return ""
	}

	return afterAll + out
}

// read is s as the file has it, with what its notes say.
func (s *aixmSheet) read() (sheet, says) {
	out := sheet{
		Season: season(s.From, s.To), Days: daysOf(s.Day, s.DayTo),
		Window: edge(s.Starts, s.StartsAt, s.StartsBy, s.StartIs) + "/" +
			edge(s.Ends, s.EndsAt, s.EndsBy, s.EndIs),
		Mark: "",
	}

	texts := make([]string, len(s.Notes))
	for i := range s.Notes {
		texts[i] = s.Notes[i].Text
	}

	if !out.isWhole() {
		// A time without an end, or of a day nobody has heard of.
		return sheet{allYear, anyDay, whole, markUnclear}, says{Others: false, More: true}
	}

	isDay := out.Window == whole || out.Window == noDay
	text := strings.TrimSpace(strings.Join(texts, "\n"))

	if isDay && wordsRE.MatchString(text) {
		out.Window, out.Mark = inWords(wordsRE.FindStringSubmatch(text))

		return out, says{Others: strings.Contains(text, "PPR"), More: true}
	}

	mark, more := noteOf(text, isDay)

	if out.Window == noDay {
		out.Window = whole
		// Without a word it may as well be closed.
		if mark == "" {
			mark, more.More = markUnclear, true
		}
	}

	if s.Summer == "YES" {
		out.Mark = markSummer
	}

	out.Mark += mark

	return out, more
}

// isWhole reports whether s has a season, days, a start and an end.
func (s *sheet) isWhole() bool {
	return s.Season != "" && s.Days != "" &&
		!strings.HasPrefix(s.Window, "/") && !strings.HasSuffix(s.Window, "/")
}

// inWords is the time of day that a match of wordsRE has, and its mark. The
// twilight ends half an hour after the sunset, or a little later.
func inWords(match []string) (string, string) {
	from, isSummer, sun, most := match[1], match[2] != "", match[3], match[4]
	if sun == "ECET" {
		sun = "SS+30"
	}

	if most != "" {
		sun = most + "<" + sun
	}

	if isSummer {
		return from + "/" + sun, markSummer
	}

	return from + "/" + sun, ""
}

// noteOf is the mark of a time with the note, and what else that says; isDay is
// whether the time is all of a day.
func noteOf(text string, isDay bool) (string, says) {
	switch {
	case text == "" || nothingRE.MatchString(text):
		return "", says{Others: false, More: false}
	case askRE.MatchString(text) || isDay && dayRE.MatchString(text):
		return markAsk, says{Others: false, More: false}
	case bothRE.MatchString(text):
		return markAsk, says{Others: true, More: false}
	case otherRE.MatchString(text) || dayRE.MatchString(text):
		return "", says{Others: true, More: false}
	}

	return longNoteOf(text, isDay)
}

// longNoteOf is noteOf of a text that says more than one of those.
func longNoteOf(text string, isDay bool) (string, says) {
	rest := says{Others: restRE.MatchString(text), More: true}

	switch {
	case asksRE.MatchString(text) && !elsewhere.MatchString(text):
		return markAsk, rest
	case isDay:
		return markUnclear, rest
	}

	return "", rest
}

// season is from a day of the year to another one: "S" and "E" are the start and
// the end of summer time. It is "" for one that can't be read.
func season(from, until string) string {
	day := func(text string) string {
		switch parts := sheetDayRE.FindStringSubmatch(text); {
		case text == "SDLST":
			return "S"
		case text == "EDLST":
			return "E"
		case parts == nil:
			return ""
		default:
			return parts[2] + parts[1]
		}
	}

	first, last := day(from), day(until)

	switch {
	case first == "" || last == "":
		return ""
	case first == "0101" && last == "1231":
		return allYear
	}

	return first + "-" + last
}

// daysOf are the days of the week that AIXM's are: 1 to 7 from Monday on, "W" for
// those but holidays up to Friday and "H" for holidays. It is "" for others.
func daysOf(first, last string) string {
	week := []string{"MON", "TUE", "WED", "THU", "FRI", "SAT", "SUN"}

	switch first {
	case "ANY":
		return anyDay
	case "WORK_DAY":
		return "W"
	case "HOL":
		return "H"
	}

	from, until := slices.Index(week, first), slices.Index(week, cmp.Or(last, first))
	if from < 0 || until < 0 {
		return ""
	}

	var out strings.Builder

	for i := from; ; i = (i + 1) % len(week) {
		_, _ = out.WriteString(strconv.Itoa(i + 1))

		if i == until {
			return out.String()
		}
	}
}

// edge is the start or the end of a time: of a clock, by the sun, as "SS+30", or
// the earlier or the later one of both, as "1830<SS+30" and "1700>SS". It is ""
// for none.
func edge(clock, event, minutes, which string) string {
	hour := ""
	if match := clockRE.FindStringSubmatch(clock); match != nil {
		hour = match[1] + match[2]
	}

	if event != "SR" && event != "SS" {
		return hour
	}

	sun := event
	if strings.HasPrefix(minutes, "-") {
		sun += minutes
	} else if minutes != "" && minutes != "0" {
		sun += "+" + minutes
	}

	switch {
	case hour == "":
		return sun
	case which == "LATEST":
		return hour + ">" + sun
	}

	return hour + "<" + sun
}

// joinedDays are the sheets as the file has them, those that differ in their days
// alone as one.
func joinedDays(sheets []sheet) []string {
	var order []sheet

	days := map[sheet][]string{}

	for _, one := range sheets {
		key := one
		key.Days = ""

		if len(days[key]) == 0 {
			order = append(order, key)
		}

		days[key] = append(days[key], strings.Split(one.Days, "")...)
	}

	out := make([]string, len(order))

	for i, key := range order {
		all := days[key]
		slices.Sort(all)

		text := strings.Join(slices.Compact(all), "")
		if strings.Contains(text, anyDay) {
			text = anyDay
		}

		out[i] = strings.TrimSpace(
			strings.Join([]string{key.Season, text, key.Window, key.Mark}, " "))
	}

	return out
}

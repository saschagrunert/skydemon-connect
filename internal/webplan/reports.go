package webplan

import (
	"cmp"
	"encoding/json/v2"
	"maps"
	"math"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/fisb"
	"github.com/saschagrunert/skydemon-connect/internal/position"
)

// METAR and TAF at the airfields of a flight in a forecast: which station's,
// when they are asked for, and what is said of them. groups.go and taf.go read
// them, worst.go counts them. All of it is another's text: only what is wholly
// a group is read, and what the page shows it sets as text.

const (
	// metarsHost and tafsHost have a station's code behind them.
	metarsHost = "https://metars.eu/api/metars/"
	tafsHost   = "https://metars.eu/api/tafs/"
	// mostReport is the largest answer read: the real ones have a few KB.
	mostReport = 128 << 10
	// mostReports is how many reports are kept.
	mostReports = 96

	// metarAhead and tafAhead are how long before a flight its METARs, and
	// before it is at an airfield that one's TAF, are of use, and reportsAfter
	// how long afterwards.
	metarAhead   = 3 * time.Hour
	tafAhead     = 30 * time.Hour
	reportsAfter = 30 * time.Minute
	// metarOld is how old a METAR may be: of a closed field one may be of the
	// evening before. One as far ahead is of a month ago, as it has only its
	// day, and what is less is the device's clock.
	metarOld = 2 * time.Hour
	// A report is asked for again after these: METARs are made every half
	// hour, and a station that has none hardly gets one.
	metarFresh = 10 * time.Minute
	tafFresh   = 30 * time.Minute
	noneFresh  = time.Hour

	// mostStations is how many are tried for an airfield, and stationWithinM
	// how far away: farther is another weather.
	mostStations           = 3
	stationWithinM float64 = 30 * position.MetersPerNM

	http404 = 404
)

// reportKey is whose a report is.
type reportKey struct {
	Kind    ReportKind
	Station string
}

// report is what came for a station: neither for none.
type report struct {
	Got   time.Time
	METAR *metar
	TAF   *taf
}

// metar is a METAR.
type metar struct {
	Observed time.Time
	// Sent is its text as sent.
	Sent string
	Says *reading
}

// station is one whose reports an airfield may show.
type station struct {
	Code, Name  string
	AwayM       float64
	ElevationFt *int
	// Known is whether it is likely to have reports, and Own whether it is the
	// airfield itself.
	Known, Own bool
}

// nm is how far away s is, as told.
func (s *station) nm() int { return max(int(math.Round(s.AwayM/position.MetersPerNM)), 1) }

var stationRE = regexp.MustCompile(`^[A-Z0-9]*[A-Z][A-Z0-9]*$`)

// isStation reports whether a code may be a station's.
func isStation(code string) bool {
	const length = 4

	return len(code) == length && stationRE.MatchString(code)
}

// report answers report: it reads what metars.eu answered for a station, and
// keeps it, also that it has none.
func (p *Planner) report(arg ReportArg, data []byte) (ReportRead, error) {
	if !isStation(arg.Station) || arg.Kind != KindMETAR && arg.Kind != KindTAF {
		return ReportRead{}, problem(ProblemBadCall, "report "+strconv.Quote(arg.Station))
	}

	text, err := reportText(&arg, data)
	if err != nil {
		return ReportRead{}, err
	}

	got := time.UnixMilli(arg.Got).UTC()
	one := &report{Got: got, METAR: nil, TAF: nil}

	if arg.Kind == KindMETAR {
		one.METAR = readMETAR(arg.Station, text, got)
	} else if read, ok := readTAF(arg.Station, text, got); ok {
		one.TAF = read
	}

	p.reports[reportKey{arg.Kind, arg.Station}] = one
	p.forgetReports()

	if one.METAR == nil && one.TAF == nil {
		return ReportRead{Kept: ""}, nil
	}

	kept, err := marshal([]rawReport{{Station: arg.Station, RawText: text}})
	if err != nil {
		return ReportRead{}, err
	}

	return ReportRead{Kept: string(kept)}, nil
}

// forgetReports leaves the newest ones.
func (p *Planner) forgetReports() {
	for len(p.reports) > mostReports {
		delete(p.reports, slices.MinFunc(slices.Collect(maps.Keys(p.reports)),
			func(a, b reportKey) int {
				return cmp.Or(p.reports[a].Got.Compare(p.reports[b].Got),
					cmp.Compare(a.Kind+ReportKind(a.Station), b.Kind+ReportKind(b.Station)))
			}))
	}
}

// rawReport is what is read of a report of metars.eu: its text. Its groups as
// the service reads them aren't: what is said must be of the text shown.
type rawReport struct {
	Station string `json:"station"`
	RawText string `json:"rawText"`
}

// reportText is the text of the first report of an answer, "" for none.
func reportText(arg *ReportArg, data []byte) (string, error) {
	switch {
	case arg.Status == http404:
		return "", nil
	case arg.Status != http200:
		return "", problem(ProblemReport, "HTTP "+strconv.Itoa(arg.Status))
	case len(data) > mostReport:
		tooLarge := problem(ProblemTooLarge, "a report")
		tooLarge.Max = new(mostReport)

		return "", tooLarge
	case tooDeep(data):
		return "", problem(ProblemReport, errTooDeep.Error())
	}

	var all []rawReport

	err := json.Unmarshal(data, &all)

	switch {
	case err != nil:
		return "", problem(ProblemReport, err.Error())
	case len(all) == 0:
		return "", nil
	case all[0].Station != arg.Station:
		return "", problem(ProblemReport, "of "+strconv.Quote(all[0].Station))
	}

	return all[0].RawText, nil
}

var observedRE = regexp.MustCompile(`^(\d{2})(\d{2})(\d{2})Z$`)

// readMETAR is a station's METAR that came at got, nil for a text that isn't
// one of it, or that says there is none.
func readMETAR(code, text string, got time.Time) *metar {
	words, ok := reportWords(text, fisb.MaxText)
	if !ok {
		return nil
	}

	sent := strings.Join(words, " ")

	// "METAR COR EDXA …" is what some send for "METAR EDXA … COR".
	if i := slices.Index(words, "COR"); i >= 0 && i < slices.Index(words, code) {
		words = slices.Delete(words, i, i+1)
	}

	read, err := fisb.NewMETAR(code, strings.Join(words, " "))
	if err != nil {
		return nil
	}

	const behind = 2

	words = strings.Fields(read.Text)
	if len(words) <= behind || isNone(words) {
		return nil
	}

	parts := observedRE.FindStringSubmatch(words[1])
	if parts == nil {
		return nil
	}

	observed, ok := dayNear(numberOf(parts[1]), numberOf(parts[2]), got)
	minute := numberOf(parts[3])

	if !ok || !isMinute(minute) {
		return nil
	}

	return &metar{
		Observed: observed.Add(time.Duration(minute) * time.Minute), Sent: sent,
		Says: readGroups(words[behind:]),
	}
}

// fieldReports are the reports to show at an airfield, each nil for none.
type fieldReports struct {
	METAR, TAF *shownReport
	// At is when the flight is there, nil for nobody knows.
	At *time.Time
}

// shownReport is one of a station.
type shownReport struct {
	*report

	Of station
	// Counts is whether the station is near enough for its weather to be the
	// airfield's.
	Counts bool
}

// reporter finds the reports of a flight's airfields, and what is to ask for.
type reporter struct {
	p    *Planner
	now  time.Time
	off  *time.Time
	Asks []ReportAsk
	// Open are the reports that the airfields of the flight without one may take.
	Open []reportKey
}

// at are the reports of an airfield at a position, at a time.
func (r *reporter) at(field *Airfield, lat, lon float64, when *time.Time) fieldReports {
	if when == nil || r.now.After(when.Add(reportsAfter)) {
		return fieldReports{METAR: nil, TAF: nil, At: when}
	}

	all := r.p.stationsOf(field, lat, lon)
	out := r.of(field, all, *when)

	for _, one := range all {
		if out.METAR == nil {
			r.Open = append(r.Open, reportKey{KindMETAR, one.Code})
		}

		if out.TAF == nil {
			r.Open = append(r.Open, reportKey{KindTAF, one.Code})
		}
	}

	return out
}

// of are the reports of an airfield at a time that isn't over, by the first of
// stations that have some.
func (r *reporter) of(field *Airfield, all []station, when time.Time) fieldReports {
	out := fieldReports{METAR: nil, TAF: nil, At: &when}
	soon := !r.off.After(r.now.Add(metarAhead))

	if soon {
		out.METAR = r.first(KindMETAR, all, r.isNew)
	}

	if !when.After(r.now.Add(tafAhead)) {
		out.TAF = r.first(KindTAF, r.withTAF(all, soon), func(one *report) bool {
			return one.TAF != nil && one.TAF.reaches(when)
		})
	}

	for _, one := range []*shownReport{out.METAR, out.TAF} {
		if one != nil {
			one.Counts = one.Of.near(field)
		}
	}

	return out
}

// isNew reports whether one has a METAR that isn't too old.
func (r *reporter) isNew(one *report) bool {
	return one.METAR != nil && r.now.Sub(one.METAR.Observed).Abs() <= metarOld
}

// withTAF are those of stations to try for a TAF: a small airfield that has no
// METAR has none either, so it waits for that where one is asked for.
func (r *reporter) withTAF(all []station, isAsked bool) []station {
	if len(all) == 0 || !all[0].Own || all[0].Known {
		return all
	}

	switch own := r.p.reports[reportKey{KindMETAR, all[0].Code}]; {
	case own == nil && isAsked:
		return nil
	case own == nil:
		return all
	case own.METAR == nil:
		return all[1:]
	}

	return all
}

// first is the report of the first of stations that has one of use, nil until
// it is known. The first one that isn't known yet is to be asked for, and so
// are those before it once they are old.
func (r *reporter) first(kind ReportKind, all []station, use func(*report) bool) *shownReport {
	for _, one := range all {
		have := r.p.reports[reportKey{kind, one.Code}]
		if have == nil || !have.fresh(kind, r.now) {
			r.ask(kind, one.Code)
		}

		if have == nil {
			return nil
		}

		if use(have) {
			return &shownReport{report: have, Of: one, Counts: false}
		}
	}

	return nil
}

// fresh reports whether r needn't be asked for again.
func (r *report) fresh(kind ReportKind, now time.Time) bool {
	lasts := metarFresh

	switch {
	case r.METAR == nil && r.TAF == nil:
		lasts = noneFresh
	case kind == KindTAF:
		lasts = tafFresh
	}

	return now.Sub(r.Got) < lasts
}

func (r *reporter) ask(kind ReportKind, code string) {
	host := metarsHost
	if kind == KindTAF {
		host = tafsHost
	}

	one := ReportAsk{Kind: kind, Station: code, URL: host + code, For: ForField}
	if !slices.ContainsFunc(r.Asks, func(other ReportAsk) bool { return other.URL == one.URL }) {
		r.Asks = append(r.Asks, one)
	}
}

// stationsOf are those to try for an airfield, the first of stationsAround.
func (p *Planner) stationsOf(field *Airfield, lat, lon float64) []station {
	all := p.stationsAround(field, lat, lon)

	return all[:min(len(all), mostStations)]
}

// stationsAround are those around an airfield, its own code first, then the
// nearest that are likely to have reports.
func (p *Planner) stationsAround(field *Airfield, lat, lon float64) []station {
	near := p.places.reporting(lat, lon, stationWithinM)

	out := make([]station, 0, len(near)+1)

	if field.Coded && isStation(field.ID) {
		own := station{
			Code: field.ID, Name: field.Name, AwayM: 0, ElevationFt: field.ElevationFt,
			Known: false, Own: true,
		}

		near = slices.DeleteFunc(near, func(one station) bool {
			own.Known = own.Known || one.Code == own.Code

			return one.Code == own.Code
		})

		out = append(out, own)
	}

	return append(out, near...)
}

// told fills in the reports of a field whose sums are known: the one whose wind
// is beside the compass doesn't say it again.
func (f *fieldReports) told(out *PlanField) {
	if f.At == nil {
		return
	}

	out.At = new(f.At.UnixMilli())

	var counts CountedWind
	if len(out.Counted) > 0 {
		counts = out.Counted[0]
	}

	out.METAR = f.METAR.shown(*f.At, &counts)
	out.TAF = f.TAF.shown(*f.At, &counts)
}

// above reports whether the wind of r, a part of it, is the one that counts.
func (r *shownReport) above(kind string, says *reading, counts *CountedWind) bool {
	if says == nil || says.Wind.counted() == nil || counts.By != kind+" "+r.Of.Code {
		return false
	}

	one, same := says.Wind, func(a, b *int) bool { return a == b || a != nil && b != nil && *a == *b }

	return *one.Kt == counts.Kt && (counts.Kt == 0 || same(one.From, counts.From)) &&
		same(one.mostKt(), counts.GustKt)
}

// shown is r for the page: counts is the wind beside the compass.
func (r *shownReport) shown(when time.Time, counts *CountedWind) *FieldReport {
	if r == nil {
		return nil
	}

	out := &FieldReport{
		Station: r.Of.Code, Name: r.Of.Name, NM: nil, Counts: r.Counts, Head: "TAF", Said: "",
		Sent: nil,
	}

	if !r.Of.Own {
		out.NM = new(r.Of.nm())
	}

	if one := r.METAR; one != nil {
		out.Head = "METAR " + one.Observed.Format(clockLayout)
		out.Said = lineOf([]spoken{{
			Before: "", Of: one.Says, How: telling{
				All: true, Above: r.above("METAR", one.Says, counts), Unread: false,
			},
		}})
		out.Sent = []SentPart{{Text: one.Sent, Now: false}}

		return out
	}

	now := r.TAF.at(when)
	out.Said = now.words(r.above("TAF", now.Steady, counts))

	for i := range r.TAF.Parts {
		out.Sent = append(out.Sent, SentPart{Text: r.TAF.Parts[i].Text, Now: now.Marked[i]})
	}

	return out
}

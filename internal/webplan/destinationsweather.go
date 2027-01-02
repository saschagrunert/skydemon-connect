package webplan

import (
	"cmp"
	"fmt"
	"slices"
	"strings"
	"time"
	"unicode"

	"github.com/saschagrunert/skydemon-connect/internal/distances"
	"github.com/saschagrunert/skydemon-connect/internal/flightplan"
	"github.com/saschagrunert/skydemon-connect/internal/position"
	"github.com/saschagrunert/skydemon-connect/internal/prose"
)

// The weather at the destinations of destinations.go, and which are the best by it.
// All of it is by the models alone, which have no ceiling and miss much of the fog:
// so it says what to look at, and never that a flight can go, as in fieldday.go. The
// reports come once one of them is opened.

const (
	// mostFound is how many destinations the page gets, the best of all.
	mostFound = 12
	// besideNM is how near two destinations are one idea more than two.
	besideNM = 25
	// roughKt is from which gusts on a pilot is told of them.
	roughKt = 30
)

// What counts against a destination, in points of which only the order matters: a
// thunderstorm more than anything else, then fog, and what is only on the way less
// than what is at the airfield.
const (
	badStorm = 100
	badFog   = 80
	badSnow  = 50
	badCross = 60
	badShort = 60
	badFuel  = 40
	// badRefuel is for a trip there and back that the fuel isn't enough for.
	badRefuel   = 5
	badDark     = 30
	badHigh     = 30
	badTight    = 25
	badWayStorm = 60
	badWayFog   = 10
	// badCloud is for a sky full of low clouds, and badWayCloud on the way.
	badCloud, badWayCloud = 40, 30
	// Rain counts from badRain on, badMm for each mm in an hour and badMostRain at
	// most.
	badRain, badMm, badMostRain = 8, 10, 40
	// A knot across counts from easyAcrossKt on, and one of a gust from easyGustKt.
	badAcross, easyAcrossKt = 3, 8
	badGust, easyGustKt     = 2, 20
	// badShorter is for a flight that takes none of the time there is.
	badShorter = 30
	badBeside  = 25
	// badShut is for an airfield that is closed then, and badAsk for one to ask
	// before coming.
	badShut, badAsk = 60, 5
	// badLarge is for an airport with a runway of largeM or more, which takes small
	// aircraft by the slot and the handling, where it does at all.
	badLarge, largeM = 20, 3000
)

// WMO's code 4677, as Open-Meteo has it, beside those of fieldday.go.
const (
	codePart    = 2
	codeCloudy  = 3
	codeDrizzle = 51
	codeSnow    = 71
	codeGrains  = 77
	codeBlizz   = 86
)

// scored is a destination with what counts against it.
type scored struct {
	Destination

	Score float64
	// Home is the departure as the flight back lands there, nil without one.
	Home *DestinationPlace
	// IsBeside is whether a better one is beside it.
	IsBeside bool
}

// destinations answers destinations.
func (p *Planner) destinations(arg DestinationsFindArg, data []byte) (Destinations, error) {
	search, why, err := p.outingOf(&arg.Search)
	if err != nil {
		return Destinations{}, err
	}

	if why != nil || arg.FieldsSize < 0 || arg.FieldsSize > len(data) {
		return Destinations{}, problem(ProblemBadCall, "nothing was to be asked for")
	}

	fields, way := data[:arg.FieldsSize], data[arg.FieldsSize:]

	err = answeredBy(arg.FieldsStatus, fields)
	if err != nil {
		return Destinations{}, err
	}

	search.fly()

	sky, err := search.sky(fields)
	if err != nil {
		return Destinations{}, problem(ProblemWindAnswer, err.Error())
	}

	// Without the ways there they are counted in still air.
	if answeredBy(arg.WayStatus, way) == nil {
		sky.Way = search.wayAir(way)
	}

	return search.found(sky)
}

// outingSky is the forecast of a search.
type outingSky struct {
	// Fields has the air at the airfields alone.
	Fields *winds
	Way    *wayAir
}

// sky reads the answer about the airfields.
func (o *outing) sky(data []byte) (*outingSky, error) {
	first, last := o.hours()
	out := &winds{
		Head:  Winds{ID: "", Got: o.Now.UnixMilli(), Places: 0},
		Asked: &request{Corners: nil, Levels: nil, First: first, Last: last},
	}

	var err error

	out.Fields, err = (&fieldsRequest{Spots: o.spots(), First: first, Last: last}).read(data, out)

	return &outingSky{Fields: out, Way: nil}, err
}

// wayAir is the air on the ways to the destinations.
type wayAir struct {
	Asked *wayRequest
	// Winds and Sky are by the corners of Asked.
	Winds map[corner][]profile
	Sky   map[corner]*ground
}

// wayAir reads the answer about the ways there, nil for one that isn't about them.
func (o *outing) wayAir(data []byte) *wayAir {
	if tooDeep(data) {
		return nil
	}

	out := &wayAir{Asked: o.way(), Winds: map[corner][]profile{}, Sky: map[corner]*ground{}}

	all, err := forecastsOf(data)
	if err != nil || len(all) != len(out.Asked.Of.Corners) {
		return nil
	}

	for i, c := range out.Asked.Of.Corners {
		out.Winds[c], err = out.Asked.Of.profiles(c, &all[i])
		if err != nil {
			return nil
		}

		out.Sky[c], err = all[i].ground(out.Asked.Of.hours(), "")
		if err != nil {
			return nil
		}
	}

	return out
}

// aloft is what a flight by r that leaves at off is counted in: each piece of it has
// the wind of its cell.
func (w *wayAir) aloft(r *planned, off time.Time) *aloft {
	if w == nil {
		return nil
	}

	out := &winds{Asked: &w.Asked.Of, Corners: map[corner][]profile{}}
	for _, one := range r.pieces() {
		out.Corners[one.At] = w.Winds[w.Asked.cellOf(one.At)]
	}

	return &aloft{Winds: out, Off: off}
}

// waySky is the sky on a way: how much of it has low clouds on average, in percent,
// and whether there is fog or a thunderstorm anywhere.
type waySky struct {
	Low        float64
	Fog, Storm bool
}

// along is the sky on the way of s, without its first and its last part, which are
// the airfields'.
func (w *wayAir) along(s *sums, off time.Time) waySky {
	const ends = 5

	var (
		out   waySky
		known float64
	)

	if w == nil {
		return out
	}

	forecast, moments := &winds{Asked: &w.Asked.Of}, s.Flown.moments()
	pieces := s.Pick.Route.pieces()
	dist := pieces[len(pieces)-1].End

	for i := range pieces {
		one := &pieces[i]
		if one.Middle < ends || one.Middle > dist-ends {
			continue
		}

		when := float64(off.Unix()) + minuteAt(moments, one.Middle)*secondsPerMinute
		hour, part := forecast.hour(when)
		air := w.Sky[w.Asked.cellOf(one.At)].at(hour, part)
		out.Fog, out.Storm = out.Fog || air.isFog(), out.Storm || air.isThunder()

		if air.Low != nil {
			out.Low += *air.Low
			known++
		}
	}

	if known > 0 {
		out.Low /= known
	}

	return out
}

// found are the best destinations, and the others.
func (o *outing) found(sky *outingSky) (Destinations, error) {
	home, _ := o.homeAt(distances.Takeoff, o.TakeoffKg, o.Off, sky.Fields)
	out := Destinations{
		Home: home, Back: nil, BackLast: nil,
		Found: []Destination{}, Others: []DestinationPlace{},
		Wind: sky.Way != nil, By: o.by(sky.Fields),
	}

	var all []scored

	for i := range o.Goals {
		one, err := o.scored(&o.Goals[i], sky)
		if err != nil {
			return out, err
		}

		if one != nil {
			all = append(all, *one)
		}
	}

	inTurn(all)

	for i := range all {
		if i < mostFound {
			out.Found = append(out.Found, all[i].Destination)
		} else {
			out.Others = append(out.Others, all[i].Place)
		}
	}

	if o.Back != nil && len(out.Found) > 0 {
		out.Back, out.BackLast = backHome(out.Found, all)
	}

	return out, nil
}

// backHome is the departure as the first of the flights back of found lands there,
// with the marks that it has for each of them, and when the last one lands. What it
// has for some alone is told at these. The first of all are those of found.
func backHome(found []Destination, all []scored) (*DestinationPlace, *int64) {
	first, last := all[0].Home, all[0].Home
	same := map[string][]Mark{}

	for i := range found {
		one := all[i].Home
		if one.At < first.At {
			first = one
		}

		if one.At > last.At {
			last = one
		}

		for _, mark := range one.Marks {
			same[markKey(mark)] = append(same[markKey(mark)], mark)
		}
	}

	out := *first
	out.Marks = []Mark{}

	for _, mark := range first.Marks {
		if like := same[markKey(mark)]; len(like) == len(found) {
			out.Marks = append(out.Marks, slices.MaxFunc(like, byFigure))
		}
	}

	for i := range found {
		place := &found[i].Back.Place

		for _, mark := range all[i].Home.Marks {
			if len(same[markKey(mark)]) < len(found) {
				place.Marks = append(place.Marks, Mark{
					Kind: mark.Kind, Words: append([]string{"home:"}, mark.Words...),
				})
			}
		}
	}

	return &out, &last.At
}

// markKey is the same for marks that differ in a figure alone, as in how many knots
// are across some minutes later, and byFigure orders these.
func markKey(mark Mark) string {
	return string(mark.Kind) + strings.Map(func(r rune) rune {
		if unicode.IsDigit(r) {
			return -1
		}

		return r
	}, strings.Join(mark.Words, " "))
}

func byFigure(a, b Mark) int {
	one, other := strings.Join(a.Words, " "), strings.Join(b.Words, " ")

	return cmp.Or(cmp.Compare(len(one), len(other)), strings.Compare(one, other))
}

// inTurn orders them, the best first: one beside another that is before it counts
// less, once however many these are.
func inTurn(all []scored) {
	for len(all) > 1 {
		best := 0
		for i := range all {
			if byScore(&all[i], &all[best]) < 0 {
				best = i
			}
		}

		all[0], all[best] = all[best], all[0]
		first := &all[0]
		all = all[1:]

		for i := range all {
			if !all[i].IsBeside && all[i].isBeside(first) {
				all[i].IsBeside = true
				all[i].Score += badBeside
			}
		}
	}
}

func (s *scored) isBeside(other *scored) bool {
	return position.DistanceM(s.Place.Lat, s.Place.Lon, other.Place.Lat, other.Place.Lon) <=
		besideNM*position.MetersPerNM
}

// by are the names of the models that count at the airfields at the departure, each
// once, the finest first.
func (o *outing) by(fields *winds) []string {
	out := []string{}
	points := slices.Grow([]*flightplan.Point{o.Point}, len(o.Goals))

	for i := range o.Goals {
		points = append(points, o.Goals[i].Point)
	}

	for _, one := range models() {
		if slices.ContainsFunc(points, func(p *flightplan.Point) bool {
			air := fields.groundAt(p, o.Off)

			return air != nil && air.Of.Name == one.Name
		}) {
			out = append(out, one.Name)
		}
	}

	return out
}

// scored is the flight to a goal and the weather as it is there, and the same of the
// flight home: nil where one takes too long, or even the longer one too short, doesn't
// get over the ground, or has no runway in the weather, and where nobody knows that.
func (o *outing) scored(one *goal, sky *outingSky) (*scored, error) {
	there, err := o.flown(one.There, o.Off, sky)
	if err != nil || there == nil {
		return nil, err
	}

	lands := o.Off.Add(time.Duration(there.Minutes) * time.Minute)
	_, landingKg, _ := there.fieldWeights(nil)
	look := o.judge()

	air, runway := o.runwayAt(distances.Landing, one, landingKg, lands, sky)
	if runway == nil {
		return nil, nil //nolint:nilnil // no destination, as said
	}

	look.field(air, runway)
	look.way(sky.Way.along(there, o.Off))
	look.flight(there, runway)
	look.dark(one.Point, &one.Field, lands)
	look.size(o.endsOf(&one.Field))
	look.hours(one.Field.factsAt(o.Craft, &lands, o.Now))

	out := &scored{
		Place:   outPlace(&one.Field, one.Point, lands, air, look.Marks),
		Country: o.abroad(one.Point),
		NM:      tenth(there.NM[1]), Track: trackOf(there.Tracks[1]),
		Minutes: there.Minutes, LengthM: runway.AvailableM, LeftM: nil, Wet: runway.Wet,
		Back: nil, Score: look.Score,
	}
	if runway.NeedM > 0 {
		out.LeftM = &runway.LeftM
	}

	longest := there.Minutes

	if o.Back != nil {
		back, err := o.back(one, there, sky)
		if err != nil || back == nil {
			return nil, err
		}

		out.Back, out.Home = back.Back, back.Home
		out.Score += back.Score
		longest = max(longest, back.Back.Minutes)
	}

	part := float64(longest) / o.Most.Minutes()
	if part < leastPart {
		return nil, nil //nolint:nilnil // no destination, as said
	}

	out.Score += badShorter * (1 - part)

	return out, nil
}

// back is the flight home of a goal, where there is the one that got there, nil as
// for scored.
func (o *outing) back(one *goal, there *sums, sky *outingSky) (*scored, error) {
	home, err := o.flown(one.Home, *o.Back, sky)
	if err != nil || home == nil {
		return nil, err
	}

	takeoffKg, landingKg, _ := home.fieldWeights(nil)

	air, runway := o.runwayAt(distances.Takeoff, one, takeoffKg, *o.Back, sky)
	if runway == nil {
		return nil, nil //nolint:nilnil // no destination, as said
	}

	look := o.judge()
	look.field(air, runway)
	look.way(sky.Way.along(home, *o.Back))
	look.flight(home, runway)
	look.dark(one.Point, &one.Field, *o.Back)
	look.hours(one.Field.factsAt(o.Craft, o.Back, o.Now))

	if fuelLack(there) == "" && fuelLack(home) == "" && !isEnoughFor(there, home) {
		look.mark(MarkWarning, badRefuel, "refuel there")
	}

	lands := o.Back.Add(time.Duration(home.Minutes) * time.Minute)
	place, bad := o.homeAt(distances.Landing, landingKg, lands, sky.Fields)

	return &scored{
		Back: &DestinationBack{
			Place:   outPlace(&one.Field, one.Point, *o.Back, air, look.Marks),
			Minutes: home.Minutes,
		},
		Score: look.Score + bad, Home: &place,
	}, nil
}

// flown is a flight that leaves at off in the air of a forecast, nil for one that
// takes longer than there is time, and that doesn't get there at all.
func (o *outing) flown(by *line, off time.Time, sky *outingSky) (*sums, error) {
	if by.TooHigh {
		return nil, nil //nolint:nilnil // as said
	}

	s, err := sumsOf(by.pick(Picks{}).in(sky.Way.aloft(by.way(), off)))
	if err != nil || s.Flown == nil || float64(s.Minutes) > o.Most.Minutes() {
		return nil, err
	}

	return s, nil
}

// runwayAt is the air at a goal at a time and the paved runway for that, nil where
// nobody knows the air, or none of the runways is long enough in it.
func (o *outing) runwayAt(
	use distances.Op, one *goal, weightKg int, when time.Time, sky *outingSky,
) (*airfieldAir, *takenEnd) {
	air := sky.Fields.groundAt(one.Point, when)
	if air == nil {
		return nil, nil
	}

	out := o.runwayIn(use, pavedOf(o.endsOf(&one.Field)), &one.Field, weightKg, air)
	if out == nil || out.Verdict == distances.Short || out.Reason != "" {
		return nil, nil
	}

	return air, out
}

// abroad is the name of the country a point is in, "" in that of the departure.
func (o *outing) abroad(to *flightplan.Point) string {
	home, _ := o.countryAt(o.Point)

	code, name := o.countryAt(to)
	if home == "" || code == home {
		return ""
	}

	return name
}

// homeAt is the departure at a time, to take off or to land at a weight, 0 for not
// known, and what counts against it then.
func (o *outing) homeAt(
	use distances.Op, weightKg int, when time.Time, fields *winds,
) (DestinationPlace, float64) {
	air, look := fields.groundAt(o.Point, when), o.judge()

	if air != nil {
		runway := o.runwayIn(use, o.endsOf(&o.Home), &o.Home, weightKg, air)
		look.field(air, runway)
		look.runway(runway)
	}

	look.dark(o.Point, &o.Home, when)
	look.hours(o.Home.factsAt(o.Craft, &when, o.Now))

	return outPlace(&o.Home, o.Point, when, air, look.Marks), look.Score
}

// takenEnd is the runway taken of an airfield: Wet is whether it counts as that.
type takenEnd struct {
	distances.EndSums

	Wet bool
}

// runwayIn is the runway of ends for an air, as Sums takes it, nil without any.
func (o *outing) runwayIn(
	op distances.Op, ends []distances.End, field *Airfield, kg int, air *airfieldAir,
) *takenEnd {
	ask := &distances.Field{
		Op: op, Kg: float64(kg), State: distances.Dry, Ends: ends,
		ElevationFt: new(float64(field.elevation())),
		TempC:       air.tempAt(field.ElevationFt), QNH: air.QNH, Wind: air.Wind,
	}
	if air.Rain != nil && *air.Rain >= leastRainMm {
		ask.State = distances.Wet
	}

	sums := o.Figures.Sums(ask)
	if len(sums.Ends) == 0 {
		return nil
	}

	return &takenEnd{EndSums: sums.Ends[0], Wet: ask.State == distances.Wet &&
		sums.Ends[0].NeedM > 0 && !slices.Contains(sums.Assumed, distances.WetNotCounted)}
}

// outPlace is an airfield with its weather as the flight is there, air nil for not
// known.
func outPlace(
	field *Airfield, at *flightplan.Point, when time.Time,
	air *airfieldAir, marks []Mark,
) DestinationPlace {
	out := DestinationPlace{
		Airfield: *field, Lat: at.Lat, Lon: at.Lon, At: when.UnixMilli(),
		Weather: nil, Marks: marks,
	}
	if air == nil {
		return out
	}

	out.Weather = &DestinationWeather{
		Sky: air.looks(), TempC: wholeAt(air.tempAt(field.ElevationFt)), Wind: *air.wind(),
	}

	return out
}

// looks is what the sky of a looks like, by the model's code.
func (a *airfieldAir) looks() DestinationSky {
	if a.Code == nil {
		return ""
	}

	switch code := int(*a.Code); {
	case code >= codeThunder:
		return SkyStorm
	case a.isFog():
		return SkyFog
	case a.isSnow():
		return SkySnow
	case code >= codeDrizzle:
		return SkyRain
	case code >= codeCloudy:
		return SkyCloudy
	case code >= codePart:
		return SkyPart
	}

	return SkyClear
}

// isSnow reports whether the model has snow.
func (a *airfieldAir) isSnow() bool {
	return a.Code != nil && (*a.Code >= codeSnow && *a.Code <= codeGrains ||
		*a.Code >= codeSnowShowers && *a.Code <= codeBlizz)
}

// isFreezing reports whether it has drizzle or rain that freezes as it falls.
func (a *airfieldAir) isFreezing() bool {
	return a.Code != nil && slices.Contains([]int{56, 57, 66, 67}, int(*a.Code))
}

// judged is what counts against a destination, and what is told of that.
type judged struct {
	Marks []Mark
	Score float64
	// LimitKt is the pilot's own for the crosswind, 0 for none.
	LimitKt int
}

func (o *outing) judge() *judged {
	return &judged{Marks: []Mark{}, Score: 0, LimitKt: o.Figures.CrossLimitKt}
}

func (j *judged) mark(kind MarkKind, bad float64, words string) {
	j.Marks = append(j.Marks, Mark{Kind: kind, Words: []string{words}})
	j.Score += bad
}

// field judges the weather at an airfield by all models that have it there: what any
// of them has is told, and by which where that isn't the one that counts.
func (j *judged) field(air *airfieldAir, runway *takenEnd) {
	all := append([]*airfieldAir{air}, air.Others...)

	for _, one := range []struct {
		words string
		bad   float64
		is    func(*airfieldAir) bool
	}{
		{"thunderstorms", badStorm, (*airfieldAir).isThunder},
		{"freezing rain", badStorm, (*airfieldAir).isFreezing},
		{foggy, badFog, (*airfieldAir).isFog},
		{"snow", badSnow, (*airfieldAir).isSnow},
		{"low cloud", 0, func(a *airfieldAir) bool {
			return a.Low != nil && *a.Low >= overcastPercent
		}},
	} {
		if i := slices.IndexFunc(all, one.is); i >= 0 {
			j.mark(MarkKnown, one.bad, one.words+byOther(all, i))
		}
	}

	low, rain := 0.0, 0.0

	for _, one := range all {
		if one.Low != nil {
			low = max(low, *one.Low)
		}

		if one.Rain != nil {
			rain = max(rain, *one.Rain)
		}
	}

	j.Score += badCloud * low / percents * low / percents
	if rain >= leastRainMm {
		j.Score += min(badRain+badMm*rain, badMostRain)
	}

	j.wind(all, runway)
}

// byOther names the model i of all where that isn't the first, which counts.
func byOther(all []*airfieldAir, i int) string {
	if i == 0 {
		return ""
	}

	return " by " + all[i].Of.Name
}

// wind judges the wind on a runway, nil for not known, by the model that has the
// most of it across.
func (j *judged) wind(all []*airfieldAir, runway *takenEnd) {
	gust, gusty, across, most := 0, 0, 0, 0

	for i, one := range all {
		blows := one.blows()

		speed := blows.Kt
		if blows.Gust != nil {
			speed = *blows.Gust
		}

		if speed > gust {
			gust, gusty = speed, i
		}

		if runway == nil || runway.Course == nil {
			continue
		}

		if kt := blows.mostAcross(&runway.EndSums); kt > across {
			across, most = kt, i
		}
	}

	if j.LimitKt > 0 && across > j.LimitKt {
		j.mark(MarkWarning, badCross, knots(across)+" across"+byOther(all, most)+
			", over your "+knots(j.LimitKt))
	}

	if gust >= roughKt {
		j.mark(MarkKnown, 0, "gusts "+knots(gust)+byOther(all, gusty))
	}

	j.Score += badAcross*float64(max(across-easyAcrossKt, 0)) +
		badGust*float64(max(gust-easyGustKt, 0))
}

// way judges the sky on the way there.
func (j *judged) way(sky waySky) {
	if sky.Storm {
		j.mark(MarkKnown, badWayStorm, "thunderstorms on the way")
	}

	if sky.Fog {
		j.Score += badWayFog
	}

	if sky.Low >= overcastPercent {
		j.mark(MarkKnown, 0, "low cloud on the way")
	}

	j.Score += badWayCloud * sky.Low / percents * sky.Low / percents
}

// runway judges the runway taken, nil for none.
func (j *judged) runway(one *takenEnd) {
	if one == nil {
		return
	}

	wet := ""
	if one.Wet {
		wet = " when wet"
	}

	switch one.Verdict {
	case distances.Short:
		j.mark(MarkBad, badShort, "runway "+prose.Thousands(-one.LeftM)+nbsp+"m too short"+wet)
	case distances.Tight:
		j.mark(MarkWarning, badTight, "runway tight"+wet)
	case distances.OK, distances.None:
	}
}

// flight judges the flight s, which a runway of a goal is for.
func (j *judged) flight(s *sums, runway *takenEnd) {
	j.runway(runway)

	if lack := fuelLack(s); lack != "" {
		j.mark(MarkWarning, badFuel, lack)
	}

	if level := slices.Max(s.Levels); level > highVFRFt {
		j.mark(MarkKnown, badHigh, "high ground, at "+prose.Thousands(level)+nbsp+"ft")
	}
}

// fuelLack is why the fuel s has, the usual, isn't enough, "" where it is, or nobody
// knows: by the aircraft's own reserves and by the rule, as the flight's page has it.
func fuelLack(s *sums) string {
	switch {
	case !s.Fueled:
	case s.Left < 0 || s.Needed != nil && s.Needed.Spare != nil && *s.Needed.Spare < 0:
		return "needs more fuel than usual"
	case s.LeftMin < s.ruleMin():
		return fmt.Sprintf("lands with %d%smin of fuel, the rule is %d%smin",
			s.LeftMin, nbsp, s.ruleMin(), nbsp)
	}

	return ""
}

// isEnoughFor reports whether the fuel for two flights, one after the other, is there
// without refuelling, as the page of their trip has it, also where nobody knows.
func isEnoughFor(there, home *sums) bool {
	trip := tripOf("", []*sums{there, home})
	last := trip.Flights[len(trip.Flights)-1]

	return trip.Left == nil || trip.LeftMin == nil ||
		*trip.Left >= 0 && *trip.LeftMin >= trip.RuleMin && (last.Spare == nil || *last.Spare >= 0)
}

// hours judges whether an airfield is open by its facts, nil for none.
func (j *judged) hours(facts *FieldFacts) {
	switch {
	case facts == nil:
	case facts.PPR:
		j.mark(MarkKnown, badAsk, "PPR")
	case facts.Hours == nil:
	case facts.Hours.State == HoursShut:
		j.mark(MarkWarning, badShut, facts.Hours.Words)
	case facts.Hours.State == HoursAsk:
		j.mark(MarkKnown, badAsk, facts.Hours.Words)
	}
}

// size judges how large an airfield is, which only orders them.
func (j *judged) size(ends []distances.End) {
	if slices.ContainsFunc(ends, func(e distances.End) bool { return e.LengthM >= largeM }) {
		j.Score += badLarge
	}
}

// dark judges a time at an airfield between sunset and sunrise.
func (j *judged) dark(at *flightplan.Point, field *Airfield, when time.Time) {
	night := darkAt(at, field.ID, when)
	if night == nil {
		return
	}

	words := "in the dark"
	if side, ok := nearerSide(night, night); ok {
		words = string(side)
	}

	j.mark(MarkKnown, badDark, words)
}

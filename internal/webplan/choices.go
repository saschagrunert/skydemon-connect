package webplan

import (
	"cmp"
	"fmt"
	"slices"
	"strconv"
	"strings"

	"github.com/saschagrunert/skydemon-connect/internal/balance"
	"github.com/saschagrunert/skydemon-connect/internal/prose"
)

// choices answers choices.
func (p *Planner) choices(arg ChoicesArg) (Choices, error) {
	f, err := p.flightOf(arg.Flight)
	if err != nil {
		return Choices{}, err
	}

	air, err := p.aloft(f, arg.Air)
	if err != nil {
		return Choices{}, err
	}

	rows, err := p.rowsOf(f, arg.Picks, arg.Question, air)
	if err != nil {
		return Choices{}, err
	}

	return Choices{Choices: rows}, nil
}

// questionsOf are the questions of f with two choices or more, in the order
// altitude, power, route, aircraft: for Flight.Questions, which regroup
// fills in. One aircraft is a choice already where the flight's own isn't
// known.
func questionsOf(f *flight) []Question {
	var out []Question

	picked := f.pick(Picks{})

	for _, question := range []Question{
		QuestionAltitude, QuestionPower, QuestionRoute, QuestionAircraft,
	} {
		least := 2
		if question == QuestionAircraft && !f.Head.Known {
			least = 1
		}

		if len(idsOf(picked, question)) >= least {
			out = append(out, question)
		}
	}

	return out
}

// idsOf are what a question can be picked by in place of its pick, in the
// order shown, no power without an aircraft to have it.
func idsOf(picked *pick, q Question) []string {
	var out []string

	f := picked.Flight

	switch q {
	case QuestionAltitude:
		return altitudeIDs(picked)
	case QuestionPower:
		if picked.Cruise != nil {
			list, _ := powers(f, picked.Craft)
			for _, c := range list {
				out = append(out, c.Name)
			}
		}
	case QuestionRoute:
		for _, r := range f.Routes {
			out = append(out, r.Head.ID)
		}
	case QuestionAircraft:
		for _, c := range flyable(f) {
			out = append(out, c.Head.ID)
		}
	}

	return out
}

// altitudeIDs are idsOf's altitudes, from the lowest up: the route's own is
// AltitudePlanned, at its place, see placeOf.
func altitudeIDs(picked *pick) []string {
	levels := comparedLevels(picked.Flight, picked.Route, picked.Craft)

	index, there := slices.BinarySearch(levels, picked.Flight.placeOf(picked.Route))
	after := levels[index:]

	if there {
		after = after[1:]
	}

	return slices.Concat(texts(levels[:index]), []string{AltitudePlanned}, texts(after))
}

// texts are numbers as text.
func texts(list []int) []string {
	out := make([]string, len(list))
	for i, v := range list {
		out[i] = strconv.Itoa(v)
	}

	return out
}

// with is want with id for q.
func (want Picks) with(q Question, id string) Picks {
	out := want

	switch q {
	case QuestionAltitude:
		out.Altitude = id
	case QuestionPower:
		out.Power = id
	case QuestionRoute:
		out.Route = id
	case QuestionAircraft:
		out.Aircraft = id
	}

	return out
}

// rowsOf are the rows of a question of f, all in one air, with the other
// picks of want: as asked for, not as taken, as an altitude that is one
// route's own is still a pick for the others. An error is a mistake of ours,
// or a question there is none of.
func (p *Planner) rowsOf(
	f *flight,
	want Picks,
	question Question,
	air *aloft,
) ([]Choice, error) {
	// What the question is taken as without a pick, which another aircraft
	// may have another power for.
	usual := f.pick(want.with(question, ""))

	ids := idsOf(usual, question)
	if ids == nil && !slices.Contains([]Question{QuestionPower, QuestionAircraft}, question) {
		return nil, problem(ProblemBadCall, "no question "+string(question))
	}

	out := make([]Choice, 0, len(ids))
	rows := make([]*sums, 0, len(ids))

	for _, id := range ids {
		s, err := sumsOf(f.pick(want.with(question, id)).in(air))
		if err != nil {
			return nil, err
		}

		one := p.choiceOf(s)
		one.ID, one.Planned = id, id == usual.id(question)
		out, rows = append(out, one), append(rows, s)
	}

	nameRows(out, rows, question)

	return out, nil
}

// id is what k picks q by.
func (k *pick) id(q Question) string {
	switch q {
	case QuestionPower:
		return k.Taken.Power
	case QuestionRoute:
		return k.Taken.Route
	case QuestionAircraft:
		return k.Taken.Aircraft
	case QuestionAltitude:
	}

	return k.Taken.Altitude
}

// choiceOf is s as a row, but for what tells it from the others of its
// question: see nameRows.
func (p *Planner) choiceOf(s *sums) Choice {
	picked := s.Pick
	last := len(s.NM) - 1
	from, to := elevations(picked.Flight)

	out := Choice{
		Plan:       picked.asPlanned() && !picked.Flight.Head.OtherPower,
		Dist:       tenth(s.NM[last]),
		Elev:       [2]int{from, to},
		Levels:     s.Levels,
		LevelUnits: s.Units,
		Heights:    s.Heights,
		QNH:        s.QNH,
		Top:        whole(s.topFt()),
		Reached:    true,
		Limit:      s.Limit, RuleMin: s.ruleMin(),
	}

	air := s.groundAir()
	out.Ground = [2]*FieldWind{air.From.wind(), air.To.wind()}
	out.Points = p.choicePoints(s)

	if s.Weight != nil {
		out.TakeoffKg = &s.Weight.TakeoffKg
	}

	if picked.Cruise != nil {
		out.MaxKg = positive(picked.Craft.Plane.MaxKg)
	}

	if s.Flown == nil {
		out.Reached = s.Limit == nil

		return out
	}

	f := s.Flown
	out.Reached = f.Reached
	out.Minutes, out.Trip, out.Kt = &s.Minutes, &s.Trip, &s.Kt

	if s.Fueled {
		out.Left, out.LeftMin, out.Usable = &s.Left, &s.LeftMin, new(s.atTakeoff())
	}

	out.Balance = &s.Balance.State
	if s.Balance.State == balance.Outside {
		out.Outside = s.Balance.Outside
	}

	if f.Climb != nil {
		out.ClimbEnd = &ClimbEnd{Min: minutes(*f.Climb)}
	}

	out.Descent = &DescentStart{
		Min: minutes(f.Descent), ToGo: tenth(f.end().NM - f.Descent.NM),
	}
	out.Burns, out.Path, out.Wind = s.burns(), s.path(), s.wind()
	out.Uncounted, out.Needed, out.Cost = s.uncounted(), s.Needed, p.costOf(s)
	out.Weather = s.weather()

	return out
}

// choicePoints are s's points, each but the first with its leg.
func (p *Planner) choicePoints(s *sums) []ChoicePoint {
	points := p.pointsOf(s.Pick.Route)
	out := make([]ChoicePoint, len(points))

	for i, one := range points {
		out[i] = ChoicePoint{
			ID: one.ID, Coded: one.Coded, Kind: one.Kind, NM: tenth(s.NM[i]),
			Leg: tenth(s.NM[i] - s.NM[max(i-1, 0)]), Track: nil, Wind: nil,
			Procedure: s.procedureAt(i), Extra: s.Way[i].Extra,
		}

		if i > 0 {
			out[i].Track = new(trackOf(s.Tracks[i]))
			if s.Flown != nil {
				out[i].Wind = s.legWind(i)
			}
		}
	}

	return out
}

// uncounted is what belongs to s's flight, but isn't in its figures, each of
// which a note tells, too: without it, fuel isn't just enough.
func (s *sums) uncounted() []Uncounted {
	var out []Uncounted

	r, perf := s.Pick.Route, s.Pick.performance()
	tells := func(code NoteCode) bool {
		return slices.ContainsFunc(r.Notes, func(one told) bool { return one.Code == code })
	}

	// Of a plan's own the note tells them, too, where they are counted.
	switch without := r.withoutProcedures(); {
	case len(without) == 1:
		out = append(out, Uncounted(without[0]))
	case len(without) > 1 || r.File.SimBrief == nil && tells(NoteProcedures):
		out = append(out, UncountedProcedures)
	}

	if !climbs(&perf) {
		out = append(out, UncountedClimb)
	}

	// Of others that can't be read the first is counted all the same. One of
	// SimBrief's that can't be is only in a note.
	if len(r.Route.Alternates) == 0 && (r.Route.AlternatesLost > 0 || tells(NoteAlternate)) {
		out = append(out, UncountedAlternate)
	}

	return out
}

// burns are the burns an hour of the phases: on average, as a climb's may
// change with the altitude, and the cruise's at the top.
func (s *sums) burns() *Burns {
	perf := s.Pick.performance()
	out := &Burns{Climb: 0, Cruise: tenth(s.Burn), Descent: 0}

	hourly := func(phase Phase, usual float64) float64 {
		if w := s.Flown.Parts[phase]; w.Min > 0 {
			usual = w.Fuel / w.Min * minutesPerHour
		}

		return tenth(usual * s.PerSaved)
	}

	if climbs(&perf) {
		out.Climb = hourly(PhaseClimb, climbBurn(&perf, 0))
	}

	if descends(&perf) {
		out.Descent = hourly(PhaseDescent, perf.DescentBurn)
	}

	return out
}

// nameRows gives the rows of a question their names and their second
// lines: each of as many forms as the others, as the drawing takes the same
// one of all.
func nameRows(rows []Choice, all []*sums, question Question) {
	var names []string

	if question == QuestionRoute && len(all) > 0 {
		names = routeNames(all[0].Pick.Flight.Routes)
	}

	for i, s := range all {
		c := &rows[i]

		switch question {
		case QuestionAltitude:
			c.Name = levelsName(s)
			c.Plain = c.Name == steps
			c.Short = strings.TrimSuffix(c.Name, " ft")

			if !even(s.Levels) {
				c.Sub = levelsSub(s)
			}
		case QuestionPower:
			c.Name, c.Short = c.ID, c.ID
			c.Sub = powerSub(s)
		case QuestionRoute:
			c.Name, c.Short = names[i], names[i]
			c.Sub = routeSub(s)
		case QuestionAircraft:
			c.Name = s.Pick.craftName()
			c.Short = c.Name
			c.Sub = craftSub(&s.Pick.Craft.Head, c.Name)
			c.Note = [][]string{leftNote(s), spareNote(s)}
		}
	}
}

// steps is what a route's own altitudes are called, where it has several.
const steps = "Steps"

// levelsName is what s's altitudes are called: the one there is, else how
// much higher or lower than the route's own they are, e.g. "+1,000 ft".
func levelsName(s *sums) string {
	shift := s.Pick.ShiftFt

	switch {
	case even(s.Levels):
		return levelText(s.Levels[0], s.Units[0])
	case shift > 0:
		return "+" + feetText(shift)
	case shift < 0:
		return "−" + feetText(-shift)
	}

	return steps
}

// levelsSub is from the lowest to the highest of s's altitudes, e.g.
// "3,500–5,500 ft" or "4,000 ft–FL60", then shorter.
func levelsSub(s *sums) []string {
	const feet, dash = " ft", "–"

	ft := slices.Min(s.Levels)
	lowUnit := s.Units[slices.Index(s.Levels, ft)]
	low := levelText(ft, lowUnit)
	top, highUnit := s.highest()
	high := levelText(top, highUnit)
	long, short := low+dash+high, strings.TrimSuffix(low, feet)+dash+strings.TrimSuffix(high, feet)

	switch {
	case lowUnit != highUnit:
	case lowUnit == LevelFlightLevel:
		short = low + dash + strings.TrimPrefix(high, "FL")
	default:
		long = strings.TrimSuffix(low, feet) + dash + high
	}

	return []string{long, short}
}

// craftName is what to call k's aircraft: its registration, or its name
// where another one of its flight has that registration too.
func (k *pick) craftName() string {
	head := &k.Craft.Head

	shared := slices.ContainsFunc(k.Flight.Crafts, func(c *craft) bool {
		return !same(c, k.Craft) && strings.EqualFold(c.Head.Registration, head.Registration)
	})
	if shared && head.Name != "" {
		return head.Name
	}

	return cmp.Or(head.Registration, head.Name, head.Type, "Aircraft")
}

// craftSub is what else tells the aircraft called name: what it isn't called
// by, then its type.
func craftSub(head *Aircraft, name string) []string {
	other := head.Name
	if name == head.Name {
		other = head.Registration
	}

	return []string{cmp.Or(other, head.Type, name), cmp.Or(head.Type, other, name)}
}

// powerSub is e.g. "115 kt, 16.7 L/h", then "16.7 L/h".
func powerSub(s *sums) []string {
	burn := fuelText(s.Burn, s.Pick.Flight.Head.FuelUnit) + PerHour

	return []string{fmt.Sprintf("%d kt, %s", s.Kt, burn), burn}
}

// routeSub is e.g. "86 NM, up to 3,500 ft", then shorter.
func routeSub(s *sums) []string {
	dist := strconv.Itoa(whole(s.NM[len(s.NM)-1])) + " NM"
	level := levelText(s.highest())

	long, short := "up to ", "to "
	if even(s.Levels) {
		long, short = "at ", "at "
	}

	return []string{
		dist + ", " + long + level,
		dist + ", " + short + level,
		dist + ", " + level,
		dist,
	}
}

// highest is the highest altitude of s's legs and what it is shown in.
func (s *sums) highest() (int, LevelUnit) {
	ft := slices.Max(s.Levels)

	return ft, s.Units[slices.Index(s.Levels, ft)]
}

// leftNote is e.g. "57.3 L, 3 h 26 min left", then shorter.
func leftNote(s *sums) []string {
	if s.Limit != nil && *s.Limit == LimitWind {
		return slices.Repeat([]string{"wind too strong"}, 3) //nolint:mnd // as below
	}

	if !s.Fueled {
		return []string{"fuel not known", "fuel not known", "fuel unknown"}
	}

	word, amount, minutes := " left", s.Left, s.LeftMin
	if s.Left < 0 {
		word, amount, minutes = " missing", -s.Left, -s.LeftMin
	}

	fuel := fuelText(amount, s.Pick.Flight.Head.FuelUnit) + ", "
	long, short := timeTexts(minutes)

	return []string{fuel + long + word, fuel + short + word, short + word}
}

// timeTexts are a time as "45 min", twice, or as "3 h 26 min" and "3 h 26".
func timeTexts(minutes int) (string, string) {
	if minutes < minutesPerHour {
		text := strconv.Itoa(minutes) + " min"

		return text, text
	}

	text := fmt.Sprintf("%d h %02d", minutes/minutesPerHour, minutes%minutesPerHour)

	return text + " min", text
}

// spareNote is e.g. "93 kg below maximum", then shorter, or that there are
// too few places, unless it is too heavy already.
func spareNote(s *sums) []string {
	spare, known := 0, s.Weight != nil && s.Weight.MaxKg != nil
	if known {
		spare = *s.Weight.MaxKg - s.Weight.TakeoffKg
	}

	switch {
	case spare < 0:
		over := prose.Thousands(-spare) + " kg "

		return []string{over + "above maximum", over + "too much"}
	case len(s.Pick.Crowd.Names) > 0:
		return []string{"too few places", "too few places"}
	case !known:
		return []string{"weight not known", "no weight"}
	}

	text := prose.Thousands(spare) + " kg "

	return []string{text + "below maximum", text + "to spare"}
}

// routeNames are what tells routes apart: "via SGB" by the point each goes
// by, "direct" for one of a single leg, and by its file where its points
// have none. Two alike have what tells their files apart, too, see fileWords,
// or are numbered. Of alike SimBrief plans all but the first are older, see
// group.
func routeNames(routes []*planned) []string {
	files := fileWords(routes)
	out := make([]string, len(routes))
	seen := map[string]int{}

	for i, r := range routes {
		switch via := r.Head.Via; {
		case via == nil:
			out[i] = cmp.Or(
				files[i], strings.Join(strings.Fields(baseName(r.File.Head.Name)), " "), "Route")
		case *via == "":
			out[i] = "direct"
		default:
			out[i] = "via " + *via
		}

		if seen[out[i]] > 0 {
			switch {
			case files[i] != "" && out[i] != files[i]:
				out[i] += ", " + files[i]
			case r.Head.Source == SourceSimBrief:
				out[i] += ", older"
			}
		}

		seen[out[i]]++
		if n := seen[out[i]]; n > 1 {
			out[i] = fmt.Sprintf("%s (%d)", out[i], n)
		}
	}

	return out
}

// fileWords tell routes apart by their files: by the names of these, without
// their extension and the words they all start with, and by its number, e.g.
// "route 2", one of a file of several. The shortest may have nothing else,
// "".
func fileWords(routes []*planned) []string {
	words := make([][]string, len(routes))
	for i, r := range routes {
		words[i] = strings.Fields(baseName(r.File.Head.Name))
	}

	common := 0
	for !slices.ContainsFunc(words, func(w []string) bool {
		return len(w) <= common || w[common] != words[0][common]
	}) {
		common++
	}

	out := make([]string, len(routes))

	for i, w := range words {
		rest := strings.Join(w[common:], " ")
		if routes[i].File.Head.Routes > 1 {
			rest = strings.TrimSpace(rest + " route " + strconv.Itoa(routes[i].Head.Number))
		}

		out[i] = rest
	}

	return out
}

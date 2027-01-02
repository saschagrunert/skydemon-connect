package webplan

import (
	"maps"
	"slices"
	"strconv"
	"strings"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/distances"
	"github.com/saschagrunert/skydemon-connect/internal/prose"
)

const (
	// leastHours and mostHoursShown are how many departures are compared: as
	// many as there are altitudes in between, so that the drawing is no higher
	// for them. The latter are as many altitudes as there ever are.
	leastHours     = 4
	mostHoursShown = levelsBelow + 1 + levelsAbove
	// hoursBefore is how many of them are earlier, where the later ones are
	// enough.
	hoursBefore = 2
	// hoursApart is how near a whole hour may be to another departure: a nearer
	// one tells nothing new.
	hoursApart = 30 * time.Minute
	// ownApart is how far the route's own departure may be from the others: as
	// all have a time but no day, none may be taken for another day's.
	ownApart = 12 * time.Hour
)

// hours answers hours.
func (p *Planner) hours(arg *HoursArg) (Hours, error) {
	f, err := p.flightOf(arg.Flight)
	if err != nil {
		return Hours{}, err
	}

	air, err := p.aloft(f, &arg.Air)
	if err != nil {
		return Hours{}, err
	}

	usual, now := f.pick(arg.Picks), time.UnixMilli(arg.Now)
	figures, minima := p.figuresOf(usual), p.minimaOf(usual.Route.Head.Rules)

	all, err := p.hoursAround(usual, air, arg.Departures, now)
	if err != nil {
		return Hours{}, err
	}

	out := Hours{Choices: []Choice{}, Departures: map[string]map[string]int64{}}
	own := usual.Route.Head.OffBlocks
	isOwn := func(one hour) bool { return own != nil && one.Off.UnixMilli() == *own }
	hasOwn := slices.ContainsFunc(all, isOwn)

	for _, one := range all {
		s, err := sumsOf(f.pick(arg.Picks).in(&aloft{Winds: air.Winds, Off: one.Off}))
		if err != nil {
			return Hours{}, err
		}

		fields, _ := p.fieldsOf(s, arg.Fields, arg.GoingOnKg, figures, now)

		row := p.choiceOf(s)
		row.ID = strconv.FormatInt(one.Off.UnixMilli(), 10)
		row.Short = one.Off.UTC().Format("15:04")
		row.Name = row.Short + "Z"
		row.Planned = isOwn(one) || !hasOwn && one.Off.Equal(air.Off)
		row.Plan = row.Plan && isOwn(one)
		row.Marks = marksOf(s, fields, &minima)

		out.Choices = append(out.Choices, row)
		out.Departures[row.ID] = one.Departures
	}

	return out, nil
}

// hour is a departure to compare, with when the flight and the others of its
// trip leave then, by their IDs.
type hour struct {
	Off        time.Time
	Departures map[string]int64
}

// hoursAround are the departures to compare for a flight that leaves as air has
// it, in their order: that one, the route's own, and whole hours before and
// after them. But for the first, which may be past, all are ahead of now, the
// forecast is for all of the flight then, and for the others of its trip where
// it is now, and the one before has landed.
func (p *Planner) hoursAround(
	usual *pick, air *aloft, own map[string]int64, now time.Time,
) ([]hour, error) {
	t := &tripHours{
		Stops: p.stopsWith(usual.Flight), Flight: usual.Flight, Winds: air.Winds,
		Own: own, Now: now, Alone: false,
	}

	here, covered, _, err := t.at(air.Off)
	if err != nil {
		return nil, err
	}

	if !covered {
		t.Alone = true
		here.Departures = map[string]int64{usual.Flight.Head.ID: air.Off.UnixMilli()}
	}

	out := []hour{here}
	first := roundedUp(now.Add(soonest))

	var further []time.Time

	if at := usual.Route.Head.OffBlocks; at != nil {
		off := time.UnixMilli(*at)
		if !off.Before(now) && off.Sub(air.Off).Abs() <= ownApart {
			further = append(further, off)
		}
	}

	if air.Off.Before(now) {
		further = append(further, first)
	}

	for _, off := range further {
		out, err = t.with(out, off, 1)
		if err != nil {
			return nil, err
		}
	}

	altitudes := len(idsOf(usual.Flight.pick(Picks{}), QuestionAltitude))
	count := min(max(altitudes, leastHours), mostHoursShown)

	before, after, err := t.wholeHours(out, air.Off, first, count)
	if err != nil {
		return nil, err
	}

	free := max(count-len(out), 0)
	early := min(len(before), free, max(hoursBefore, free-len(after)))
	out = slices.Concat(out, before[:early], after[:min(len(after), free-early)])

	slices.SortFunc(out, func(a, b hour) int { return a.Off.Compare(b.Off) })

	return out, nil
}

// tripHours tells when the flights of a trip leave with each departure of one
// of them, in one forecast.
type tripHours struct {
	Stops  []stop
	Flight *flight
	Winds  *winds
	Own    map[string]int64
	Now    time.Time
	// Alone is whether the others of the trip don't count, as the forecast isn't
	// for them.
	Alone bool
}

// at is the departure at off, whether the forecast is for all flights then, and
// whether they are in the order flown.
func (t *tripHours) at(off time.Time) (hour, bool, bool, error) {
	own := maps.Clone(t.Own)
	if own == nil {
		own = map[string]int64{}
	}

	own[t.Flight.Head.ID] = off.UnixMilli()

	all, inOrder, err := leaving(t.Stops, t.Flight, own, t.Now)
	if err != nil {
		return hour{}, false, false, err
	}

	out, covered := hour{Off: off, Departures: map[string]int64{}}, true

	for _, one := range all {
		// A past departure isn't the flight's any more for what is ahead.
		if one.Flight == t.Flight {
			one.Off = off
		} else if t.Alone {
			continue
		}

		covered = covered && t.Winds.covers(one.Flight.area(), one.Off)
		out.Departures[one.Flight.Head.ID] = one.Off.UnixMilli()
	}

	return out, covered, inOrder, nil
}

// with is list and the departure at off, where that is possible and none of list
// is nearer to it than apart.
func (t *tripHours) with(list []hour, off time.Time, apart time.Duration) ([]hour, error) {
	if slices.ContainsFunc(list, func(one hour) bool {
		return one.Off.Sub(off).Abs() < apart
	}) {
		return list, nil
	}

	one, covered, inOrder, err := t.at(off)
	if err != nil || !covered || !inOrder {
		return list, err
	}

	return append(list, one), nil
}

// wholeHours are up to most whole hours before around, but none before first,
// and as many after it, each from the nearest on, which aren't in list nor near
// to one of it.
func (t *tripHours) wholeHours(
	list []hour, around, first time.Time, most int,
) ([]hour, []hour, error) {
	var sides [2][]hour

	whole := around.Truncate(time.Hour)
	// Those near to one of list leave room for as many more.
	reach := most + len(list)

	for n := 1 - reach; n <= reach; n++ {
		side, step := 1, n
		if n <= 0 {
			// From around back.
			side, step = 0, 1-reach-n
		}

		off := whole.Add(time.Duration(step) * time.Hour)
		if off.Before(first) || len(sides[side]) == most {
			continue
		}

		more, err := t.with(list, off, hoursApart)
		if err != nil {
			return nil, nil, err
		}

		sides[side] = append(sides[side], more[len(list):]...)
	}

	return sides[0], sides[1], nil
}

// marksOf is what of the airfields of s, which fields are, to look at as it
// takes off and lands then: the runways, the crosswind and the weather as
// runwayNote and weatherNote tell them, where no report tells it that by the
// forecast, and VFR between sunset and sunrise. Each with words for a narrow key
// last.
func marksOf(s *sums, fields []PlanField, minima *PlanMinima) []Mark {
	out := []Mark{}
	add := func(kind MarkKind, words ...string) {
		out = append(out, Mark{Kind: kind, Words: words})
	}

	short, _ := fieldsWith(fields, distances.Short)
	if len(short) > 0 {
		add(MarkBad, prose.Listed(short)+" too short", "too short", "rwy")
	}

	if over := crossed(fields); len(over) > 0 {
		add(MarkWarning, "crosswind at "+prose.Listed(over), "crosswind", "cross")
	}

	if rough := rough(fields); len(rough) > 0 {
		add(MarkWarning, "weather at "+prose.Listed(rough), "weather", "wx")
	}

	tight, _ := fieldsWith(fields, distances.Tight)
	if len(tight) > 0 && len(short) == 0 {
		add(MarkWarning, prose.Listed(tight)+" tight", "tight", "tight")
	}

	if words := s.foreseen(fields, minima); words != nil {
		add(MarkKnown, words...)
	}

	off, ok := s.leaves()
	if !ok || s.Pick.Route.Head.Rules != RulesVFR {
		return out
	}

	if words := s.nightEnds(off).words(); words != "" {
		add(MarkKnown, words, "in the dark", "dark")
	}

	return out
}

// rough are the fields whose weather is to be looked at, see weatherNote, as
// within a sentence, each once.
func rough(fields []PlanField) []string {
	var names []string

	for i := range fields {
		f := &fields[i]
		if name := called(f.Role, &f.Airfield); f.Sky.State == SkyLook &&
			!slices.Contains(names, name) {
			names = append(names, name)
		}
	}

	return names
}

// words are which of n are in the dark, and since or until when, "" for none:
// e.g. "lands after sunset".
func (n nightEnds) words() string {
	if n.Start == nil && n.End == nil {
		return ""
	}

	var verbs []string

	one := n.End

	if n.Start != nil {
		verbs, one = append(verbs, "leaves"), n.Start
	}

	if n.End != nil {
		verbs = append(verbs, "lands")
	}

	// Both ends of a flight through the night have no side in common.
	side, ok := nearerSide(one, one)
	if n.Start != nil && n.End != nil {
		side, ok = nearerSide(n.Start, n.End)
	}

	when := "in the dark"
	if ok {
		when = string(side)
	}

	return strings.Join(verbs, " and ") + " " + when
}

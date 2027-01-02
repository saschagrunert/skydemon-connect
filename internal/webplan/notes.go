package webplan

import (
	"fmt"
	"slices"
	"strings"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/distances"
	"github.com/saschagrunert/skydemon-connect/internal/flightplan"
	"github.com/saschagrunert/skydemon-connect/internal/prose"
	"github.com/saschagrunert/skydemon-connect/internal/simbrief"
)

// notesOf is what to tell beside the figures of s at the time now: how its
// route was read and matched, and what couldn't be counted, those to check
// first.
func notesOf(s *sums, now time.Time) []Note {
	picked := s.Pick
	out := picked.told()

	add := func(code NoteCode, check bool, format string, args ...any) {
		out = append(out, Note{Code: code, Text: fmt.Sprintf(format, args...), Check: check})
	}

	runwayNote(s.Fields, s.CrossLimitKt, add)
	weatherNote(s.Fields, add)
	ageNote(picked.Route.File.SimBrief, now, add)
	daylightNote(s, add)

	if s.Flown != nil {
		powerNote(picked, add)
		slopeNotes(picked, add)
		crowdNote(&picked.Crowd, add)
		loadNote(s, add)
		elevationNotes(picked.Flight, add)
		alternateNotes(s, add)
	}

	levelNotes(s, add)

	slices.SortStableFunc(out, func(a, b Note) int {
		switch {
		case a.Check == b.Check:
			return 0
		case a.Check:
			return -1
		}

		return 1
	})

	return out
}

// told are the notes of k's route that are true as picked, see told.Of.
func (k *pick) told() []Note {
	var out []Note

	for _, one := range k.Route.Notes {
		if k.has(one.Of) {
			out = append(out, one.Note)
		}
	}

	return out
}

// has reports whether k has what a note of its route is of as the route
// has it, see told.Of.
func (k *pick) has(what Question) bool {
	if what == "" {
		return true
	}

	if what == QuestionAltitude {
		return k.ownLevels()
	}

	return k.ownCraft() && (what != QuestionPower || k.ownPower())
}

// ownPower reports whether k, in the route's own aircraft, flies with the
// power that is taken for the route's, see cruiseOf, or with none.
func (k *pick) ownPower() bool {
	return k.Cruise == nil ||
		k.Cruise.Name == cruiseOf(k.Craft.Plane, k.Route.Route.CruiseProfile).Name
}

// adder adds a note.
type adder func(code NoteCode, check bool, format string, args ...any)

// runwayNote tells which runways are too short, and which are long enough but
// not for what is advised, each airfield once: one that a flight starts and
// ends at by what it lacks most. Then it tells where the crosswind is over the
// pilot's own limit, limitKt.
func runwayNote(fields []PlanField, limitKt int, add adder) {
	short, lacks := fieldsWith(fields, distances.Short)
	tight, _ := fieldsWith(fields, distances.Tight)
	tight = slices.DeleteFunc(tight, func(name string) bool {
		return slices.Contains(short, strings.TrimPrefix(name, alternatePrefix))
	})

	var sentences []string
	for _, name := range short {
		sentences = append(sentences,
			fmt.Sprintf("%s is %s m too short.", begun(name), prose.Thousands(lacks[name])))
	}

	switch len(tight) {
	case 0:
	case 1:
		sentences = append(sentences, begun(tight[0])+" is tight.")
	default:
		sentences = append(sentences, begun(prose.Listed(tight))+" are tight.")
	}

	if over := crossed(fields); len(over) > 0 {
		sentences = append(sentences,
			fmt.Sprintf("Crosswind at %s is over your %d kt.", prose.Listed(over), limitKt))
	}

	if len(sentences) > 0 {
		add(NoteRunway, true, "%s", strings.Join(sentences, " "))
	}
}

// alternatePrefix is what an alternate that has a name is called with: it may be
// where the flight starts, too, with a runway that is long enough to do so.
const alternatePrefix = "alternate "

// fieldsWith are the fields whose runway taken has a verdict, as within a
// sentence, each once, and the most each lacks.
func fieldsWith(fields []PlanField, verdict distances.Verdict) ([]string, map[string]int) {
	var names []string

	lacks := map[string]int{}

	for i := range fields {
		ends := fields[i].Sums.Ends
		if len(ends) == 0 || ends[0].Verdict != verdict {
			continue
		}

		name := called(fields[i].Role, &fields[i].Airfield)
		if fields[i].Role == RoleAlternate && name != called(RoleAlternate, &Airfield{}) &&
			!slices.Contains(names, name) {
			name = alternatePrefix + name
		}

		if _, ok := lacks[name]; !ok {
			names = append(names, name)
		}

		lacks[name] = max(lacks[name], -ends[0].LeftM)
	}

	return names, lacks
}

// crossed are the fields whose runway taken has more crosswind than the pilot
// wants, as within a sentence, each once.
func crossed(fields []PlanField) []string {
	var names []string

	for i := range fields {
		f := &fields[i]
		if len(f.OverCross) == 0 || f.OverCross[0] == nil {
			continue
		}

		if name := called(f.Role, &f.Airfield); !slices.Contains(names, name) {
			names = append(names, name)
		}
	}

	return names
}

// begun is what a sentence begins with, of what called and fieldsWith give: a
// code or a name stays as it is.
func begun(name string) string {
	for _, word := range []string{"the ", alternatePrefix} {
		if strings.HasPrefix(name, word) {
			return strings.ToUpper(name[:1]) + name[1:]
		}
	}

	return name
}

// called is what a sentence calls an airfield of a flight: a position is none
// to read.
func called(role FieldRole, field *Airfield) string {
	switch {
	case field.Coded:
		return field.ID
	case field.Name != "":
		return field.Name
	case role == RoleFrom:
		return "the departure"
	case role == RoleTo:
		return "the destination"
	}

	return "the alternate"
}

// ageNote tells of a SimBrief plan, nil for none, that is likely another
// day's. The page may be open that long, so it is of the time of the call.
func ageNote(plan *simbrief.Plan, now time.Time, add adder) {
	if plan != nil && plan.Stale(now) {
		add(NoteAge, true, "SimBrief made this plan more than 12 hours ago: "+
			"check that it is the one you fly.")
	}
}

// powerNote tells of a route planned with a power its own aircraft doesn't
// have, nor one of the same percentage, as long as it is flown with the one
// taken for that.
func powerNote(picked *pick, add adder) {
	profile, taken := picked.Route.Route.CruiseProfile, picked.Cruise.Name
	if profile == "" || indexOf(profiles(picked.Craft.Plane), profile) >= 0 ||
		!picked.ownCraft() || !picked.ownPower() {
		return
	}

	add(NoteCruise, true, "The route is planned with the power %s, which the aircraft doesn't"+
		" have: %s is taken instead.", quoted(profile), quoted(taken))
}

// quoted is a name of the pilot's in a sentence.
func quoted(name string) string { return "\u201c" + strings.TrimSpace(name) + "\u201d" }

// slopeNotes tell of a climb or a descent without figures.
func slopeNotes(picked *pick, add adder) {
	perf := picked.performance()
	climb, descent := climbs(&perf), descends(&perf)

	switch {
	case !climb && !descent:
		add(NoteClimb, true, "This aircraft has no climb and descent figures in SkyDemon,"+
			" so all of the way is counted as cruise. The flight takes more time and fuel.")
	case !climb:
		add(NoteClimb, true, "This aircraft has no climb figures in SkyDemon, so its climb"+
			" isn't counted. The flight takes more time and fuel.")
	case !descent:
		add(NoteClimb, false, "This aircraft has no descent figures in SkyDemon, so cruise is"+
			" counted up to the destination.")
	}

	if climb && perf.CeilingFt <= 0 {
		add(NoteClimb, true, "This aircraft has no ceiling in SkyDemon, so its climb rate at sea"+
			" level is counted all the way up. The climb takes longer.")
	}
}

// crowdNote tells who has no place in another aircraft.
func crowdNote(over *crowd, add adder) {
	if len(over.Names) == 0 {
		return
	}

	weight := "its weight is"
	if len(over.Names) > 1 {
		weight = "their weight is"
	}

	add(NoteFuel, true, "This aircraft has no place for %s: %s on %s.",
		prose.Listed(over.Names), weight, over.On)
}

// loadNote tells whose fuel and loads are taken where the route has none.
func loadNote(s *sums, add adder) {
	picked := s.Pick

	if !s.Fueled {
		add(NoteFuel, true, "SkyDemon has no fuel for this aircraft, neither in the route nor in"+
			" its tanks, so what is left isn't known.")

		return
	}

	noFuel, noLoads := picked.withoutFuel(), picked.withoutLoads()

	if picked.Route.File.SimBrief != nil {
		// Of its own aircraft that is told already, see loadNotes.
		if noLoads && !picked.ownCraft() {
			add(NoteFuel, true, "Counted with SkyDemon's usual loads for this aircraft, not with"+
				" SimBrief's.")
		}

		return
	}

	usual := usualText(s)

	if picked.Route.File.isUnseen() {
		usualNote(noFuel, noLoads, usual, add)

		return
	}

	switch {
	case noFuel && noLoads:
		add(NoteFuel, true, "The route has no fuel and no loads. Counted with %s, and its usual"+
			" loads.", usual)
	case noFuel:
		add(NoteFuel, true, "The route has no fuel. Counted with %s.", usual)
	case noLoads:
		add(NoteFuel, true, "The route has no people or baggage. Counted with SkyDemon's usual"+
			" loads for this aircraft.")
	}
}

// usualText is the fuel counted where the route has none. A ready-made
// aircraft's usual is full tanks.
func usualText(s *sums) string {
	from := "SkyDemon's usual fuel for this aircraft"
	if s.Pick.FuelFrom == FuelFromFull || s.Pick.Craft.simMark() == readyOnly {
		from = "full tanks"
	}

	return from + ", " + fuelText(s.Tanks, s.Pick.Flight.Head.FuelUnit)
}

// usualNote is the same for a direct line the page made: it never has any, so
// that there is nothing to check.
func usualNote(noFuel, noLoads bool, usual string, add adder) {
	switch {
	case noFuel && noLoads:
		add(NoteFuel, false, "Counted with %s, and its usual loads.", usual)
	case noFuel:
		add(NoteFuel, false, "Counted with %s.", usual)
	}
}

// withoutFuel reports whether k's route has no fuel, though it is flown in
// its own aircraft, and withoutLoads whether it has no people or baggage, but
// the aircraft has usual ones.
func (k *pick) withoutFuel() bool {
	return !k.Route.has(true) && k.FuelFrom != FuelFromRoute &&
		k.FuelFrom != FuelFromPicked && k.ownCraft()
}

func (k *pick) withoutLoads() bool {
	return !k.Route.has(false) && !k.PayloadPicked &&
		slices.ContainsFunc(k.Craft.Plane.Defaults, isPayload)
}

// elevationNotes tell of a field whose elevation isn't known.
func elevationNotes(f *flight, add adder) {
	from, dest := f.Head.From.ElevationFt == nil, f.Head.To.ElevationFt == nil

	switch {
	case from && dest:
		add(NoteElevation, true, "The elevations of both airfields aren't known, so the climb"+
			" and the descent are counted from and to sea level.")
	case from:
		add(NoteElevation, true, "The elevation of the departure isn't known, so the climb is"+
			" counted from sea level.")
	case dest:
		add(NoteElevation, true, "The elevation of the destination isn't known, so the descent"+
			" is counted to 1,000 ft above sea level.")
	}
}

// alternateNotes tell what of the way to the alternate can't be counted, or
// isn't as it may be. A plan of SimBrief's has notes of its own on that, and
// needs no fuel here for it, see sums.need.
func alternateNotes(s *sums, add adder) {
	r := s.Pick.Route
	if r.File.SimBrief != nil {
		return
	}

	switch n := len(r.Route.Alternates); {
	case r.Route.AlternatesLost == 0:
	case n == 0:
		add(NoteAlternate, true, "The alternate of the route can't be read, so the way to it isn't"+
			" counted.")
	default:
		add(NoteAlternate, true, "Another alternate of the route can't be read, so the way to it"+
			" isn't counted.")
	}

	if n := len(r.Route.Alternates); n > 1 {
		add(NoteAlternate, true, "The route has %d alternates, but only the way to %s, the first,"+
			" is counted.", n, r.Head.Alternate.ID)
	}

	switch {
	case s.Onward == nil:
	case s.Onward.Flown.Slow:
		add(NoteAlternate, true, "The wind on the way to the alternate is too strong, so the"+
			" fuel the flight needs isn't counted.")
	case near(r.end(), &r.Route.Alternates[0]):
		add(
			NoteAlternate,
			true,
			"The alternate is the destination itself, so no fuel is counted to"+
				" fly to another airfield.",
		)
	default:
		onwardNotes(s, add)
	}
}

// onwardNotes tell of altitudes on the way to the alternate as levelNotes and
// elevationNotes do of the flight's: where it can't get up or down to where
// the counting ends, the fuel for that is missing.
func onwardNotes(s *sums, add adder) {
	field, way := s.Pick.Route.Head.Alternate, s.Onward
	_, dest := elevations(s.Pick.Flight)
	level, final := levelText(way.LevelFt, way.Unit), field.elevation()+clearFt

	if field.ElevationFt == nil {
		add(NoteElevation, true, "The elevation of the alternate isn't known, so the descent"+
			" there is counted to 1,000 ft above sea level.")
	}

	if way.LevelFt < dest+clearFt {
		add(NoteLevel, true, "%s on the way to the alternate is less than %s above the"+
			" destination.", level, feetText(clearFt))
	}

	switch end := way.Flown.end().Ft; {
	case end > float64(final):
		add(NoteLevel, true, "The way to the alternate is too short to get down to %s above it.",
			feetText(clearFt))
	case way.LevelFt < final:
		add(NoteLevel, true, "%s on the way to the alternate is less than %s above it.",
			level, feetText(clearFt))
	case end < float64(final-stepFt):
		add(NoteLevel, true, "The flight to the alternate doesn't get up to %s above it.",
			feetText(clearFt))
	}

	// The flight's own altitudes are told by levelNotes.
	ceiling := s.Pick.Craft.Plane.Flown.CeilingFt
	if ceiling > 0 && way.LevelFt > ceiling && slices.Max(s.Levels) <= ceiling {
		add(NoteLevel, true, "%s on the way to the alternate is above this aircraft's ceiling of"+
			" %s in SkyDemon.", level, feetText(ceiling))
	}
}

// levelNotes tell of altitudes that are missing, too low by the airfields,
// above the aircraft's ceiling, or never flown. Terrain on the way isn't
// known here.
func levelNotes(s *sums, add adder) {
	picked := s.Pick
	from, dest := elevations(picked.Flight)
	last := len(s.Levels) - 1

	if picked.LevelFt == 0 && !hasLevel(picked.Route) {
		add(NoteLevel, true, "The route has no altitude. Counted at %s.",
			levelText(s.Levels[0], s.Units[0]))
	}

	if s.Heights[0] < from+clearFt {
		add(NoteLevel, true, "%s on the first leg is less than %s above the departure.",
			levelText(s.Levels[0], s.Units[0]), feetText(clearFt))
	}

	if s.Heights[last] < dest+clearFt {
		add(NoteLevel, true, "%s on the last leg is less than %s above the destination.",
			levelText(s.Levels[last], s.Units[last]), feetText(clearFt))
	}

	if s.Flown == nil {
		return
	}

	if s.Flown.end().Ft > float64(dest+clearFt) {
		add(NoteLevel, true, "The way is too short to get down to %s above the destination.",
			feetText(clearFt))
	}

	ceiling := picked.Craft.Plane.Flown.CeilingFt
	if ceiling > 0 && slices.Max(s.Levels) > ceiling {
		add(NoteLevel, true, "%s is above this aircraft's ceiling of %s in SkyDemon.",
			levelText(s.highest()), feetText(ceiling))
	}

	shortNotes(s, from, dest, add)
}

// aboutFt is what an altitude that a flight turns round at is rounded to.
const aboutFt = 100

// stretch is the legs of one altitude after each other, between two points, and
// HeightFt where that really is, see sink.
type stretch struct {
	First, Last int
	LevelFt     int
	HeightFt    int
	Unit        LevelUnit
}

// stretches are s's legs, those of one altitude together.
func (s *sums) stretches() []stretch {
	var out []stretch

	for i, ft := range s.Levels {
		if last := len(out) - 1; last >= 0 && out[last].LevelFt == ft {
			out[last].Last = i + 1
		} else {
			out = append(out, stretch{
				First: i, Last: i + 1, LevelFt: ft, HeightFt: s.Heights[i], Unit: s.Units[i],
			})
		}
	}

	return out
}

// shortNotes tell of altitudes the flight never gets to, as the legs at them
// are too short, between lower or between higher ones.
func shortNotes(s *sums, from, dest int, add adder) {
	all := s.stretches()

	for i, one := range all {
		before, after := from, dest+clearFt
		if i > 0 {
			before = all[i-1].LevelFt
		}

		if i < len(all)-1 {
			after = all[i+1].LevelFt
		}

		low, high := s.between(s.NM[one.First], s.NM[one.Last])
		text := levelText(one.LevelFt, one.Unit)

		switch {
		case one.LevelFt > max(before, after) && high < one.HeightFt-1 && s.within(one.LevelFt):
			add(NoteLevel, true, "The way at %s is too short to get that high: the flight gets"+
				" up to about %s.", text, feetText(high/aboutFt*aboutFt))
		case one.LevelFt < min(before, after) && low > one.HeightFt+1:
			add(NoteLevel, true, "The way at %s is too short to get that low: the flight gets"+
				" down to about %s.", text, feetText((low+aboutFt-1)/aboutFt*aboutFt))
		}
	}
}

// within reports whether the aircraft and the whole way let the flight get
// up to an altitude: else Choice.Limit tells why it doesn't.
func (s *sums) within(ft int) bool {
	return float64(ft) <= s.Flown.MostFt &&
		(ft < slices.Max(s.Levels) || s.Limit == nil || *s.Limit == LimitLeg)
}

// between are the lowest and the highest s really is between two places,
// in NM from the start, both with them.
func (s *sums) between(from, to float64) (int, int) {
	low, high := flightplan.MaxLevelFt, 0

	for _, p := range s.heights() {
		if p.NM >= from-lostNM && p.NM <= to+lostNM {
			low, high = min(low, whole(p.Ft)), max(high, whole(p.Ft))
		}
	}

	return low, high
}

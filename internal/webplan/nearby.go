package webplan

import (
	"cmp"
	"regexp"
	"slices"
	"strings"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/distances"
	"github.com/saschagrunert/skydemon-connect/internal/flightplan"
	"github.com/saschagrunert/skydemon-connect/internal/position"
)

// The airfields near the destination of a flight that has no alternate: where
// it could go on to with the fuel aboard. They are in no sum and no file, as
// the alternate is SkyDemon's to plan.

const (
	// mostNearby is how many of them there are, and nearbyWithinM how far
	// from the destination they are at most.
	mostNearby            = 3
	nearbyWithinM float64 = 50 * position.MetersPerNM
	// plentyM is a runway long enough to be told for an aircraft without
	// figures, whatever the flight's own two are.
	plentyM = 2000
	// tenM is what the length to land on is rounded down to, as in
	// distances.EndSums.
	tenM = 10
)

// militaryRE matches a name that only the military gives to an airfield, see
// isMilitary.
var militaryRE = regexp.MustCompile(`(?i)\b(air ?base|air force|air station|air reserve|` +
	`space force|marine corps|army|naval|military|fuerza a[eé]rea|aeronaval|joint base|` +
	`national guard|coast guard|nolf|lrrs)\b|` +
	`\b(RAF|RAAF|RNZAF|RNAS|CFB|AFB|AAF|NAS|MCAS)\b`)

// isMilitary reports whether a says by its name that it is no field for others.
// Nothing else in the file of airports does. One that is shared has a name for
// each, e.g. "Scott AFB/Midamerica", while one that ends in "Field" is the
// military's own.
func (a *place) isMilitary() bool {
	for name := range strings.SplitSeq(a.Name, "/") {
		if strings.Contains(name, "Airport") ||
			!militaryRE.MatchString(name) && !strings.HasSuffix(name, "Field") {
			return false
		}
	}

	return militaryRE.MatchString(a.Name)
}

// privateRE matches the codes the United States give to private airstrips, two
// letters and two digits, e.g. "TX64". Public ones have three characters, or a
// "K" before them, e.g. "KS50", and "MM" and "MX" are Mexico's.
var privateRE = regexp.MustCompile(
	`^([A-JLN-Z][A-Z]\d\d|M[A-LN-WYZ]\d\d|\d\d[A-Z]{2}|\d[A-Z]{2}\d)$`)

// isPrivate reports whether a is a private airstrip of the United States, which
// are the only ones told by their codes. Other countries have codes like these,
// too, but none as far north and west.
func (a *place) isPrivate() bool {
	const southernmost, easternmost = 18, -65

	return a.Lat > southernmost && a.Lon < easternmost && privateRE.MatchString(a.Code)
}

// isOpen reports whether a is an airfield with runways for all, as far as the
// file of airports tells, and with an elevation, without which nobody knows the
// descent there.
func (a *place) isOpen() bool {
	return a.Kind == PointAerodrome && !a.Small && a.Runways != "" && a.ElevationFt != nil &&
		!a.isMilitary() && !a.isPrivate()
}

// nearby are the airfields to go on to from the destination of s, which is
// counted, the nearest first: none with an alternate, or one that can't be read,
// and where the fuel doesn't get there. Each has a runway that is long enough for
// the landing, with goingOnKg as in fieldsOf: one that leaves less than advised is
// there only where there are too few others. r asks for their reports.
func (p *Planner) nearby(
	s *sums, figures *craftFigures, goingOnKg *int, r *reporter, minima *PlanMinima,
) ([]Nearby, error) {
	if s.Fueled && s.Left < 0 || !s.Pick.Route.withoutAlternate() {
		return nil, nil
	}

	_, weightKg, _ := s.fieldWeights(goingOnKg)
	least := p.leastRunway(s)

	var fine, tight []Nearby

	places := map[string]*flightplan.Point{}

	for _, one := range p.around(s.Pick.Route) {
		if len(fine) == mostNearby {
			break
		}

		field := p.airfield(one)
		places[field.ID] = one

		out, err := s.nearbyAt(one, &field,
			figures.runwayAt(distances.Landing, p.endsOf(&field), &field, weightKg, least))

		switch {
		case err != nil:
			return nil, err
		case out == nil:
		case out.Tight:
			tight = append(tight, *out)
		default:
			fine = append(fine, *out)
		}
	}

	out := s.withFacts(nearest(fine, tight), r.now)
	r.tellNear(out, places, s.fieldTimes().To, minima)

	return out, nil
}

// tellNear gives each of some airfields near the destination its weather, for a
// flight that lands there at a time, until that is over. places is where they are.
func (r *reporter) tellNear(
	all []Nearby, places map[string]*flightplan.Point, lands *time.Time, minima *PlanMinima,
) {
	if lands == nil || r.now.After(lands.Add(reportsAfter)) {
		return
	}

	for i := range all {
		field := &all[i].Airfield
		there := lands.Add(time.Duration(all[i].Minutes) * time.Minute)
		all[i].Weather = r.near(field, places[field.ID], there, minima)
	}
}

// near is the weather at an airfield near the destination, against the same minima
// as elsewhere. Only one station is asked for each, the nearest whose weather
// counts there, as they are no more than ideas: nil without one, and where no
// report reaches the time.
func (r *reporter) near(
	field *Airfield, place *flightplan.Point, when time.Time, minima *PlanMinima,
) *NearbyWeather {
	if when.After(r.now.Add(tafAhead)) {
		return nil
	}

	all := r.p.stationsAround(field, place.Lat, place.Lon)

	first := slices.IndexFunc(all, func(one station) bool { return one.Known && one.near(field) })
	if first < 0 {
		return nil
	}

	from := len(r.Asks)
	reports := r.of(field, all[first:first+1], when)

	// One that an airfield of the flight may take changes the figures there.
	for i := range r.Asks[from:] {
		if ask := &r.Asks[from+i]; !slices.Contains(r.Open, reportKey{ask.Kind, ask.Station}) {
			ask.For = ForNearby
		}
	}

	return &NearbyWeather{
		At:    when.UnixMilli(),
		METAR: reports.METAR.shown(when, &CountedWind{}),
		TAF:   reports.TAF.shown(when, &CountedWind{}),
		Sky:   reports.sky(field, minima),
	}
}

// withFacts gives airfields near the destination their facts as s gets there.
func (s *sums) withFacts(all []Nearby, now time.Time) []Nearby {
	lands := s.atFields().To

	for i := range all {
		var at *time.Time
		if lands != nil {
			at = new(lands.Add(time.Duration(all[i].Minutes) * time.Minute))
		}

		all[i].Facts = all[i].Airfield.factsAt(s.Pick.Craft, at, now)
	}

	return all
}

// nearest are mostNearby airfields at most, the nearest first, of tight ones only
// as many as fine ones are too few.
func nearest(fine, tight []Nearby) []Nearby {
	out := slices.Concat(fine, tight[:min(len(tight), mostNearby-len(fine))])
	slices.SortStableFunc(out, func(a, b Nearby) int { return cmp.Compare(a.NM, b.NM) })

	return out
}

// withoutAlternate reports whether r has none, rather than one that can't be
// read, which a note tells.
func (r *planned) withoutAlternate() bool {
	return len(r.Route.Alternates) == 0 && r.Route.AlternatesLost == 0 &&
		!slices.ContainsFunc(r.Notes, func(n told) bool { return n.Code == NoteAlternate })
}

// around are the airfields around the end of r, the nearest first, but for it
// itself: with runways and not the military's, and for a flight by IFR only the
// larger airports, as nothing here knows of approaches.
func (p *Planner) around(r *planned) []*flightplan.Point {
	if p.places == nil {
		return nil
	}

	type away struct {
		*place

		M float64
	}

	var all []away

	end := r.end()
	band := p.places.band(end.Lat, nearbyWithinM)

	for i := range band {
		one := &band[i]
		if !one.isOpen() || r.Head.Rules != RulesVFR && !one.Reports {
			continue
		}

		m := position.DistanceM(end.Lat, end.Lon, one.Lat, one.Lon)
		if m > airfieldWithinM && m <= nearbyWithinM {
			all = append(all, away{place: one, M: m})
		}
	}

	slices.SortStableFunc(all, func(a, b away) int { return cmp.Compare(a.M, b.M) })

	out := make([]*flightplan.Point, len(all))
	for i := range all {
		out[i] = &flightplan.Point{Lat: all[i].Lat, Lon: all[i].Lon, Aerodrome: true}
	}

	return out
}

// strip is what a runway has to be at least for an aircraft without figures:
// LengthM of it to land on, and paved or not.
type strip struct {
	LengthM int
	Paved   bool
}

// isPaved reports whether a surface is known to be.
func isPaved(s distances.Surface) bool {
	return s == distances.Asphalt || s == distances.Concrete || s == distances.Paved
}

// leastRunway is the strip for s's flight: as the lesser one of the longest at
// its two ends, as the aircraft gets off and down there.
func (p *Planner) leastRunway(s *sums) strip {
	head, out := &s.Pick.Flight.Head, strip{LengthM: plentyM, Paved: true}

	for _, field := range []*Airfield{&head.From, &head.To} {
		longest, paved := 0, false

		for _, end := range p.endsOf(field) {
			if m := int(end.Usable(distances.Landing)); m > longest {
				longest, paved = m, isPaved(end.Surface)
			}
		}

		// Nobody knows it there.
		if longest > 0 {
			out.LengthM = min(out.LengthM, longest/tenM*tenM)
		}

		out.Paved = out.Paved && paved
	}

	return out
}

// runwayAt is the best runway of a field to land on, or to take off from, by what it
// leaves, nil without one that is long enough, by the aircraft's figures, or, without any, at
// least as least has it. It is counted dry and without a wind, as no forecast is
// asked for there, and so as on a hot day and in the direction that needs more.
func (f *craftFigures) runwayAt(
	use distances.Op, ends []distances.End, field *Airfield, weightKg int, least strip,
) *distances.EndSums {
	var best *distances.EndSums

	for _, runway := range runwaysIn(ends) {
		sums := f.Sums(&distances.Field{
			Op: use, Kg: float64(weightKg), State: distances.Dry, Ends: runway,
			ElevationFt: new(float64(field.elevation())),
		})
		if len(sums.Ends) == 0 {
			continue
		}

		end := &sums.Ends[0]

		fits := end.NeedM > 0 && end.Verdict != distances.Short
		if sums.By == "" {
			fits = least.fits(end)
		}

		// Without figures nothing is needed, and all of it left.
		if fits && (best == nil || end.AvailableM-end.NeedM > best.AvailableM-best.NeedM) {
			best = end
		}
	}

	return best
}

// runwaysIn are the runways of ends, each by its one or two, the one with less to
// land on first: only the pilot's own where there is one, as it is taken before
// any other.
func runwaysIn(ends []distances.End) [][]distances.End {
	if own := slices.DeleteFunc(slices.Clone(ends), func(e distances.End) bool {
		return !e.Own
	}); len(own) > 0 {
		ends = own
	}

	var out [][]distances.End

	for _, end := range ends {
		i := slices.IndexFunc(out, func(runway []distances.End) bool {
			number, side, ok := runwayNumber(runway[0].Name)

			return ok && len(runway) == 1 && runwayName(otherEnd(number, side)) == end.Name
		})
		if i < 0 {
			out = append(out, []distances.End{end})

			continue
		}

		out[i] = append(out[i], end)
		slices.SortStableFunc(out[i], func(a, b distances.End) int {
			return cmp.Compare(a.Usable(distances.Landing), b.Usable(distances.Landing))
		})
	}

	return out
}

// fits reports whether a runway is as much as s, and of neither snow nor ice.
func (s strip) fits(end *distances.EndSums) bool {
	return end.AvailableM >= s.LengthM && (isPaved(end.Surface) || !s.Paved) &&
		end.Surface != distances.Snow && end.Surface != distances.Ice
}

// nearbyAt is the way of s on to an airfield at a point, nil without a runway,
// where the fuel doesn't last that far or the wind is too strong, and where a part of the climb or the
// descent there isn't counted, of which onwardNotes tells for an alternate.
func (s *sums) nearbyAt(
	point *flightplan.Point, field *Airfield, runway *distances.EndSums,
) (*Nearby, error) {
	if runway == nil {
		return nil, nil //nolint:nilnil // none to land on, as said
	}

	perf := s.Pick.performance()
	way := &planned{Route: &flightplan.Route{
		Points: []flightplan.Point{*s.Pick.Route.end(), *point},
	}}

	onto, err := s.onwardTo(way, field, &perf)
	if err != nil || onto.Flown.Slow || !onto.getsTo(field) {
		return nil, err
	}

	out := &Nearby{
		Airfield: *field, NM: tenth(onto.NM), Track: trackOf(onto.Track),
		Minutes: minutes(onto.Flown.end()), Fuel: s.burned(onto.Flown.end()), Wind: onto.InWind,
		Spare: nil, Left: nil, LeftMin: nil, RuleMin: s.ruleMinAt(point, minutes(onto.Flown.end())),
		LeftM: nil, LengthM: runway.AvailableM,
		Tight: runway.Verdict == distances.Tight, Facts: nil, Weather: nil,
	}

	if runway.NeedM > 0 {
		out.LeftM = &runway.LeftM
	}

	if !s.Fueled {
		return out, nil
	}

	out.Left = new(tenth(s.Left - out.Fuel))
	if *out.Left < 0 {
		return nil, nil //nolint:nilnil // out of reach, as said
	}

	out.LeftMin = new(lasting(*out.Left, *out.Left, s.Burn))

	// As its card would have it with this one as the alternate.
	if s.Needed != nil {
		there := *s
		there.Onward = onto
		out.Spare = there.needed(s.Taxi, s.Trip, s.PerSaved, &s.Usable).Spare
	}

	return out, nil
}

// getsTo reports whether the way o ends where the counting does, clearFt above a
// field, and at an altitude that is no lower.
func (o *onward) getsTo(field *Airfield) bool {
	final, end := field.elevation()+clearFt, o.Flown.end().Ft

	return o.LevelFt >= final && end <= float64(final) && end >= float64(final-stepFt)
}

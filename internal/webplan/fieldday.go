package webplan

import (
	"slices"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/flightplan"
	"github.com/saschagrunert/skydemon-connect/internal/prose"
)

// The weather at an airfield by the models alone, hour by hour, also where no
// report tells of it. A model has no ceiling and misses much of the fog, so it is
// never compared with the pilot's minima, as the reports are, see sky.go.

const (
	// dayHours is how many hours are told, and hoursAfter how many of them are
	// after the one the flight is there.
	dayHours   = 24
	hoursAfter = 6
	// overcastPercent is how much low cloud is told beside a departure: eight
	// eighths, rounded.
	overcastPercent = 94

	// What WMO's code 4677 has for fog, and from which on for thunderstorms.
	codeFog     = 45
	codeRimeFog = 48
	codeThunder = 95

	foggy = "fog"
)

// isFog and isThunder report what the model's code says of a.
func (a *airfieldAir) isFog() bool {
	return a.Code != nil && (*a.Code == codeFog || *a.Code == codeRimeFog)
}

func (a *airfieldAir) isThunder() bool { return a.Code != nil && *a.Code >= codeThunder }

// withDays is fields, which are those of s, each with its hours.
func (s *sums) withDays(fields []PlanField, now time.Time) []PlanField {
	way, times := s.Pick.Route, s.fieldTimes()

	for i := range fields {
		switch fields[i].Role {
		case RoleFrom:
			fields[i].Day = s.dayAt(way.start(), times.From, now)
		case RoleTo:
			fields[i].Day = s.dayAt(way.end(), times.To, now)
		case RoleAlternate:
			fields[i].Day = s.dayAt(way.diversion().end(), times.Alternate, now)
		}
	}

	return fields
}

// dayAt are the hours at a place around the time that the flight is there, nil
// where no model has it: from now on as far as that time leaves room, so that no
// pick moves them, each by the model that counts then.
func (s *sums) dayAt(place *flightplan.Point, there *time.Time, now time.Time) *FieldDay {
	if s.Pick.Air == nil || there == nil {
		return nil
	}

	w := s.Pick.Air.Winds
	first, all := w.Asked.First, w.Asked.hours()-1
	hourOf := func(t time.Time) int { return min(max(int(t.Sub(first)/time.Hour), 0), all-1) }

	from := min(hourOf(now), hourOf(*there))
	from = max(from, hourOf(*there)+1+hoursAfter-dayHours)
	from = max(min(from, all-dayHours), 0)

	out := &FieldDay{
		From: first.Add(time.Duration(from) * time.Hour).UnixMilli(),
		By:   []string{}, Hours: []FieldHour{},
	}

	for hour := from; hour < min(from+dayHours, all); hour++ {
		out.add(w.fieldAirs(place, hour, 1))
	}

	if len(out.By) == 0 {
		return nil
	}

	return out
}

// add adds an hour by the first of the models that have it, without any an empty
// one.
func (d *FieldDay) add(all []*airfieldAir) {
	if len(all) == 0 {
		d.Hours = append(d.Hours, FieldHour{})

		return
	}

	air := all[0]
	if !slices.Contains(d.By, air.Of.Name) {
		d.By = append(d.By, air.Of.Name)
	}

	one := FieldHour{
		Low: wholeAt(air.Low), RainMm: nil, GustKt: air.gustKt(),
		Fog: air.isFog(), Thunder: air.isThunder(),
	}
	if air.Rain != nil {
		one.RainMm = new(tenth(*air.Rain))
	}

	d.Hours = append(d.Hours, one)
}

// foreseen is what the models have at the airfields of s for which no report tells
// the weather, as said beside a departure, nil for nothing: the worst alone, and
// only what the minima are about.
func (s *sums) foreseen(fields []PlanField, minima *PlanMinima) []string {
	for _, one := range []struct {
		words, short string
		is           func(*airfieldAir) bool
	}{
		{"thunderstorms", "storm", (*airfieldAir).isThunder},
		{foggy, foggy, func(a *airfieldAir) bool { return minima.VisibilityM > 0 && a.isFog() }},
		{"low cloud", "cloud", func(a *airfieldAir) bool {
			return minima.CeilingFt > 0 && a.Low != nil && *a.Low >= overcastPercent
		}},
	} {
		if names := s.unreported(fields, one.is); len(names) > 0 {
			return []string{
				one.words + " forecast at " + prose.Listed(names), one.words, one.short,
			}
		}
	}

	return nil
}

// unreported are the names of those of fields, each once, for which no report
// tells the weather and whose air is so.
func (s *sums) unreported(fields []PlanField, isSo func(*airfieldAir) bool) []string {
	var names []string

	airs := s.groundAir()

	// As fieldsOf has them.
	for i, air := range []*airfieldAir{airs.From, airs.To, airs.Alternate}[:len(fields)] {
		name := called(fields[i].Role, &fields[i].Airfield)
		if air != nil && isSo(air) && fields[i].Sky.State == SkyUnknown &&
			!slices.Contains(names, name) {
			names = append(names, name)
		}
	}

	return names
}
